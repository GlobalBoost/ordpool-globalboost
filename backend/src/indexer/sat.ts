/**
 * Ordinal (sat) numbers computed on demand.
 *
 * Instead of keeping a full sat-range index (very large), the explorer traces a
 * sat backwards: from an output position, through the inputs of each
 * transaction (first in, first out), until it reaches the coinbase that
 * created it. Inside a coinbase the first `subsidy` sats are new; later ones
 * are fees, which lead into the inputs of the fee-paying transaction.
 */
import { config } from '../config.js';
import { query, one } from '../db/index.js';
import { rarity, type ChainName, type Rarity } from '../lib/chain.js';

export interface SatTrace {
  sat: number | null;
  hops: number;
  reason?: string;
}

export async function traceSat(txid: string, vout: number, offset: number, budgetMs = 4000): Promise<SatTrace> {
  const deadline = Date.now() + budgetMs;
  let hops = 0;
  let curTxid = txid;
  // Position of the sat counted from the first sat of the transaction's outputs.
  let position: number;
  {
    const before = await one<{ s: number }>('SELECT COALESCE(sum(value), 0) AS s FROM outputs WHERE txid = $1 AND vout < $2', [txid, vout]);
    position = (before?.s ?? 0) + offset;
  }

  while (hops < config.indexer.satTraceMaxHops) {
    if (Date.now() > deadline) return { sat: null, hops, reason: 'time budget exceeded' };
    hops++;
    const tx = await one<{ block_height: number; is_coinbase: boolean }>('SELECT block_height, is_coinbase FROM txs WHERE txid = $1', [curTxid]);
    if (!tx) return { sat: null, hops, reason: `transaction ${curTxid} is not indexed` };

    if (tx.is_coinbase) {
      const block = await one<{ subsidy: number; first_sat: number }>('SELECT subsidy, first_sat FROM blocks WHERE height = $1', [tx.block_height]);
      if (!block) return { sat: null, hops, reason: 'block not indexed' };
      if (position < block.subsidy) return { sat: block.first_sat + position, hops };
      // A fee sat: find the transaction in this block that paid it.
      const feeOffset = position - block.subsidy;
      const payer = await one<{ txid: string; total_out: number; fee: number; cum: number }>(
        `SELECT txid, total_out, fee, cum FROM (
           SELECT txid, total_out, fee, sum(fee) OVER (ORDER BY block_index) AS cum
             FROM txs WHERE block_height = $1 AND NOT is_coinbase
         ) t WHERE cum > $2 ORDER BY cum LIMIT 1`,
        [tx.block_height, feeOffset],
      );
      if (!payer) return { sat: null, hops, reason: 'sat was not created (coinbase claimed more than subsidy and fees)' };
      curTxid = payer.txid;
      position = payer.total_out + (feeOffset - (payer.cum - payer.fee));
    }

    // Find the input holding this position.
    const input = await one<{ txid: string; vout: number; value: number; cum: number }>(
      `SELECT txid, vout, value, cum FROM (
         SELECT txid, vout, value, sum(value) OVER (ORDER BY spent_vin) AS cum
           FROM outputs WHERE spent_txid = $1
       ) t WHERE cum > $2 ORDER BY cum LIMIT 1`,
      [curTxid, position],
    );
    if (!input) return { sat: null, hops, reason: `input data missing for ${curTxid}` };
    position = position - (input.cum - input.value);
    curTxid = input.txid;
    // Convert "position inside output vout" into "position inside the tx's outputs".
    const before = await one<{ s: number }>('SELECT COALESCE(sum(value), 0) AS s FROM outputs WHERE txid = $1 AND vout < $2', [input.txid, input.vout]);
    position += before?.s ?? 0;
  }
  return { sat: null, hops, reason: 'too many hops' };
}

export interface SatInfo {
  sat: number;
  height: number;
  offset: number;
  decimal: string;
  rarity: Rarity;
  blockHash: string;
  blockTime: number;
  percentile: string;
}

/** Where a sat was mined. Returns null if the sat lies beyond the indexed chain. */
export async function satInfo(sat: number, chain: ChainName): Promise<SatInfo | null> {
  const b = await one<{ height: number; hash: string; time: number; first_sat: number; subsidy: number }>(
    'SELECT height, hash, time, first_sat, subsidy FROM blocks WHERE first_sat <= $1 ORDER BY first_sat DESC, height DESC LIMIT 1',
    [sat],
  );
  if (!b || sat >= b.first_sat + b.subsidy) return null;
  const offset = sat - b.first_sat;
  const supply = await one<{ s: number }>('SELECT first_sat + subsidy AS s FROM blocks ORDER BY height DESC LIMIT 1');
  return {
    sat,
    height: b.height,
    offset,
    decimal: `${b.height}.${offset}`,
    rarity: rarity(sat, b.height, offset, chain),
    blockHash: b.hash,
    blockTime: b.time,
    percentile: supply?.s ? `${((sat / supply.s) * 100).toFixed(6)}%` : '',
  };
}

/** Fills in the cached sat number of an inscription (traced from its genesis location). */
export async function ensureInscriptionSat(id: string): Promise<number | null> {
  const ins = await one<{ sat: number | null; genesis_txid: string }>('SELECT sat, genesis_txid FROM inscriptions WHERE id = $1', [id]);
  if (!ins) return null;
  if (ins.sat !== null) return ins.sat;
  const genesis = await one<{ txid: string | null; vout: number | null; offset: number | null; lost: boolean }>(
    'SELECT txid, vout, "offset", lost FROM inscription_transfers WHERE inscription_id = $1 ORDER BY seq LIMIT 1',
    [id],
  );
  if (!genesis || genesis.lost || genesis.txid === null || genesis.vout === null || genesis.offset === null) return null;
  const result = await traceSat(genesis.txid, genesis.vout, genesis.offset);
  if (result.sat !== null) await query('UPDATE inscriptions SET sat = $2 WHERE id = $1', [id, result.sat]);
  return result.sat;
}
