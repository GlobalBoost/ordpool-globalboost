import type { FastifyInstance } from 'fastify';
import { query, one } from '../../db/index.js';
import { txSummaries } from '../summaries.js';
import { indexedTip, notFound, badRequest, intParam, RE_HASH, RE_INT } from '../context.js';

export function blockJson(b: any, tipHeight: number, nextHash: string | null = null) {
  return {
    height: b.height,
    hash: b.hash,
    previousHash: b.prev_hash,
    nextHash,
    time: b.time,
    medianTime: b.median_time,
    version: b.version,
    bits: b.bits,
    nonce: b.nonce,
    difficulty: b.difficulty,
    chainwork: b.chainwork,
    merkleRoot: b.merkle_root,
    size: b.size,
    strippedSize: b.stripped_size,
    weight: b.weight,
    txCount: b.tx_count,
    subsidy: b.subsidy,
    fees: b.fees,
    reward: b.reward,
    totalOut: b.total_out,
    firstSat: b.first_sat,
    coinbaseHex: b.coinbase_hex,
    coinbaseTag: b.coinbase_tag,
    feeRange: b.min_fee_rate === null ? null : { min: b.min_fee_rate, median: b.median_fee_rate, max: b.max_fee_rate },
    inscriptionCount: b.inscription_count,
    runestoneCount: b.runestone_count,
    confirmations: tipHeight - b.height + 1,
  };
}

export async function latestBlocks(limit: number, before?: number) {
  const tip = await indexedTip();
  if (!tip) return [];
  const start = before === undefined ? tip.height : before - 1;
  const rows = await query('SELECT * FROM blocks WHERE height <= $1 ORDER BY height DESC LIMIT $2', [start, limit]);
  return rows.map((b) => blockJson(b, tip.height));
}

async function findBlock(id: string) {
  if (RE_INT.test(id)) return one('SELECT * FROM blocks WHERE height = $1', [Number(id)]);
  if (RE_HASH.test(id)) return one('SELECT * FROM blocks WHERE hash = $1', [id.toLowerCase()]);
  throw badRequest('Block id must be a height or a 64-character hash');
}

export default async function blockRoutes(app: FastifyInstance) {
  app.get('/api/v1/blocks', async (req) => {
    const q = req.query as { before?: string; limit?: string };
    const limit = intParam(q.limit, 15, 1, 100);
    const before = q.before !== undefined ? intParam(q.before, 0) : undefined;
    return latestBlocks(limit, before);
  });

  app.get('/api/v1/block/:id', async (req) => {
    const { id } = req.params as { id: string };
    const b = await findBlock(id);
    if (!b) throw notFound('Block');
    const tip = await indexedTip();
    const next = await one<{ hash: string }>('SELECT hash FROM blocks WHERE height = $1', [b.height + 1]);
    return blockJson(b, tip!.height, next?.hash ?? null);
  });

  app.get('/api/v1/block/:id/txs', async (req) => {
    const { id } = req.params as { id: string };
    const q = req.query as { page?: string; limit?: string };
    const limit = intParam(q.limit, 25, 1, 100);
    const page = intParam(q.page, 0);
    const b = await findBlock(id);
    if (!b) throw notFound('Block');
    const rows = await query<{ txid: string }>(
      'SELECT txid FROM txs WHERE block_height = $1 ORDER BY block_index LIMIT $2 OFFSET $3',
      [b.height, limit, page * limit],
    );
    return { total: b.tx_count, page, limit, txs: await txSummaries(rows.map((r) => r.txid)) };
  });

  app.get('/api/v1/block/:id/txids', async (req) => {
    const { id } = req.params as { id: string };
    const b = await findBlock(id);
    if (!b) throw notFound('Block');
    const rows = await query<{ txid: string }>('SELECT txid FROM txs WHERE block_height = $1 ORDER BY block_index', [b.height]);
    return rows.map((r) => r.txid);
  });

  app.get('/api/v1/blocks/tip', async () => {
    const tip = await indexedTip();
    if (!tip) throw notFound('Indexed block');
    return tip;
  });
}
