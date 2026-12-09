/** Builds compact transaction summaries (inputs, outputs, inscriptions) straight from the index. */
import { query } from '../db/index.js';

export interface IoSummary {
  txid?: string;
  vout?: number;
  value: number;
  address: string | null;
  type: string;
  spent?: boolean;
  inscriptions?: { id: string; number: number }[];
}

export interface TxSummary {
  txid: string;
  blockHeight: number | null;
  blockIndex: number | null;
  blockTime: number | null;
  fee: number;
  vsize: number;
  weight: number;
  feeRate: number;
  isCoinbase: boolean;
  flags: number;
  totalOut: number;
  inputCount: number;
  outputCount: number;
  inputs: IoSummary[];
  outputs: IoSummary[];
  inscriptionsCreated: { id: string; number: number; contentType: string | null; kind: string }[];
}

const MAX_IO = 12;

/** Summaries for the given confirmed transactions, in the order given. Shows up to 12 inputs and outputs each. */
export async function txSummaries(txids: string[]): Promise<TxSummary[]> {
  if (txids.length === 0) return [];
  const txs = await query(
    `SELECT t.*, b.time AS block_time FROM txs t JOIN blocks b ON b.height = t.block_height WHERE t.txid = ANY($1::text[])`,
    [txids],
  );
  const outs = await query(
    `SELECT txid, vout, value, address, script_type, spent_txid FROM outputs
      WHERE txid = ANY($1::text[]) AND vout < $2 ORDER BY txid, vout`,
    [txids, MAX_IO],
  );
  const ins = await query(
    `SELECT spent_txid, spent_vin, txid, vout, value, address, script_type FROM outputs
      WHERE spent_txid = ANY($1::text[]) AND spent_vin < $2 ORDER BY spent_txid, spent_vin`,
    [txids, MAX_IO],
  );
  const insc = await query(
    `SELECT id, number, location_txid, location_vout FROM inscriptions WHERE location_txid = ANY($1::text[]) ORDER BY number`,
    [txids],
  );
  const created = await query(
    `SELECT id, number, genesis_txid, content_type, content_kind FROM inscriptions WHERE genesis_txid = ANY($1::text[]) ORDER BY number`,
    [txids],
  );

  const byTx = new Map<string, TxSummary>();
  for (const t of txs) {
    byTx.set(t.txid, {
      txid: t.txid,
      blockHeight: t.block_height,
      blockIndex: t.block_index,
      blockTime: t.block_time,
      fee: t.fee,
      vsize: t.vsize,
      weight: t.weight,
      feeRate: t.vsize ? t.fee / t.vsize : 0,
      isCoinbase: t.is_coinbase,
      flags: t.flags,
      totalOut: t.total_out,
      inputCount: t.input_count,
      outputCount: t.output_count,
      inputs: [],
      outputs: [],
      inscriptionsCreated: [],
    });
  }
  const located = new Map<string, { id: string; number: number }[]>();
  for (const i of insc) {
    const k = `${i.location_txid}:${i.location_vout}`;
    const l = located.get(k) ?? [];
    l.push({ id: i.id, number: i.number });
    located.set(k, l);
  }
  for (const o of outs) {
    byTx.get(o.txid)?.outputs.push({
      vout: o.vout,
      value: o.value,
      address: o.address,
      type: o.script_type,
      spent: o.spent_txid !== null,
      inscriptions: located.get(`${o.txid}:${o.vout}`),
    });
  }
  for (const i of ins) {
    byTx.get(i.spent_txid)?.inputs.push({ txid: i.txid, vout: i.vout, value: i.value, address: i.address, type: i.script_type });
  }
  for (const c of created) {
    byTx.get(c.genesis_txid)?.inscriptionsCreated.push({ id: c.id, number: c.number, contentType: c.content_type, kind: c.content_kind });
  }
  return txids.map((id) => byTx.get(id)).filter((x): x is TxSummary => !!x);
}
