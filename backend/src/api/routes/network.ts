import type { FastifyInstance } from 'fastify';
import { query, one } from '../../db/index.js';
import { rpc } from '../../lib/rpc.js';
import { halvingInterval, blockSubsidy, COIN } from '../../lib/chain.js';
import { addressKind } from './address.js';
import { chainName, indexedTip, badRequest, intParam, type ApiContext } from '../context.js';

let statsCache: { at: number; data: unknown } | null = null;

async function nodeStats() {
  const [chainInfo, mining, net, deploy] = await rpc.batchSettled<any>([
    ['getblockchaininfo', []],
    ['getmininginfo', []],
    ['getnetworkinfo', []],
    ['getdeploymentinfo', []],
  ]);
  return { chainInfo, mining, net, deploy };
}

export default async function networkRoutes(app: FastifyInstance, ctx: ApiContext) {
  app.get('/api/v1/status', async () => {
    const tip = await indexedTip();
    let nodeHeight: number | null = null;
    let nodeError: string | null = null;
    try {
      nodeHeight = await rpc.call<number>('getblockcount');
    } catch (err) {
      nodeError = (err as Error).message;
    }
    const s = ctx.indexer?.status;
    return {
      chain: await chainName().catch(() => null),
      nodeHeight,
      nodeError,
      indexedHeight: tip?.height ?? null,
      indexedHash: tip?.hash ?? null,
      syncing: nodeHeight !== null && tip !== null ? nodeHeight - tip.height > 2 : true,
      progress: nodeHeight ? Math.min(1, (tip?.height ?? 0) / nodeHeight) : 0,
      indexer: s ? { blocksPerSecond: s.blocksPerSecond, lastError: s.lastError } : null,
    };
  });

  app.get('/api/v1/stats', async () => {
    if (statsCache && Date.now() - statsCache.at < 10_000) return statsCache.data;
    const chain = await chainName();
    const { chainInfo, mining, net, deploy } = await nodeStats();
    const tip = await one('SELECT height, hash, time, difficulty, first_sat, subsidy FROM blocks ORDER BY height DESC LIMIT 1');
    const counts = await one(
      `SELECT (SELECT count(*) FROM inscriptions)::int AS inscriptions,
              (SELECT count(*) FROM runestones)::int AS runestones,
              (SELECT count(*) FROM inscriptions WHERE brc20 IS NOT NULL)::int AS brc20,
              (SELECT reltuples::bigint FROM pg_class WHERE relname = 'txs') AS txs_estimate,
              (SELECT reltuples::bigint FROM pg_class WHERE relname = 'addresses') AS addresses_estimate`,
    );
    const day = tip ? await one(
      `SELECT count(*)::int AS blocks, COALESCE(sum(tx_count), 0)::int AS txs, COALESCE(sum(fees), 0) AS fees,
              COALESCE(sum(inscription_count), 0)::int AS inscriptions, avg(size) AS avg_size
         FROM blocks WHERE time > $1`,
      [tip.time - 86400],
    ) : null;
    // Average block time over the last 144 blocks.
    const window = tip ? await one<{ t0: number; n: number }>(
      'SELECT min(time) AS t0, count(*)::int AS n FROM (SELECT time FROM blocks WHERE height > 0 ORDER BY height DESC LIMIT 145) x',
    ) : null;
    const avgBlockTime = tip && window && window.n > 1 ? (tip.time - window.t0) / (window.n - 1) : null;
    const interval = halvingInterval(chain);
    const nextHalving = tip ? (Math.floor(tip.height / interval) + 1) * interval : null;
    const issued = tip ? tip.first_sat + tip.subsidy : 0;
    const deployments = deploy?.deployments ?? {};
    const data = {
      chain,
      node: net ? { version: net.version, subversion: net.subversion, connections: net.connections, relayFee: net.relayfee } : null,
      blocks: chainInfo?.blocks ?? null,
      headers: chainInfo?.headers ?? null,
      indexedHeight: tip?.height ?? null,
      bestBlockHash: tip?.hash ?? null,
      difficulty: mining?.difficulty ?? tip?.difficulty ?? null,
      networkHashps: mining?.networkhashps ?? null,
      chainSizeBytes: chainInfo?.size_on_disk ?? null,
      pruned: chainInfo?.pruned ?? null,
      verificationProgress: chainInfo?.verificationprogress ?? null,
      avgBlockTime,
      issuedSupply: issued,
      currentSubsidy: tip ? blockSubsidy(tip.height + 1, chain) : null,
      nextHalving: nextHalving !== null ? { height: nextHalving, blocksLeft: nextHalving - (tip?.height ?? 0), subsidyAfter: blockSubsidy(nextHalving, chain) } : null,
      segwitActive: deployments.segwit?.active ?? null,
      taprootActive: deployments.taproot?.active ?? null,
      taprootStatus: deployments.taproot?.bip9?.status ?? (deployments.taproot?.active ? 'active' : null),
      counts: {
        inscriptions: counts?.inscriptions ?? 0,
        runestones: counts?.runestones ?? 0,
        brc20Inscriptions: counts?.brc20 ?? 0,
        transactionsEstimate: Math.max(0, counts?.txs_estimate ?? 0),
        addressesEstimate: Math.max(0, counts?.addresses_estimate ?? 0),
      },
      last24h: day ? { blocks: day.blocks, txs: day.txs, fees: day.fees, inscriptions: day.inscriptions, avgBlockSize: day.avg_size } : null,
      mempool: {
        count: ctx.mempool.summary.count,
        vsize: ctx.mempool.summary.vsize,
        totalFees: ctx.mempool.summary.totalFees,
        minFeeRate: ctx.mempool.summary.minFeeRate,
      },
      coin: COIN,
    };
    statsCache = { at: Date.now(), data };
    return data;
  });

  const PERIODS: Record<string, number> = { '1w': 7, '1m': 30, '3m': 90, '6m': 182, '1y': 365, '3y': 1095, all: 100_000 };
  const METRICS: Record<string, string> = {
    difficulty: 'avg(difficulty)',
    hashrate: 'avg(difficulty) * 4294967296 / 600',
    'block-size': 'avg(size)',
    'block-weight': 'avg(weight)',
    'tx-count': 'sum(tx_count)',
    fees: 'sum(fees)',
    'fee-rate': 'avg(median_fee_rate)',
    inscriptions: 'sum(inscription_count)',
    'block-time': '(max(time) - min(time))::float / greatest(count(*) - 1, 1)',
  };

  app.get('/api/v1/charts/:metric', async (req) => {
    const { metric } = req.params as { metric: string };
    const period = ((req.query as { period?: string }).period ?? '1y').toLowerCase();
    const expr = METRICS[metric];
    if (!expr) throw badRequest(`metric must be one of ${Object.keys(METRICS).join(', ')}`);
    const days = PERIODS[period];
    if (!days) throw badRequest(`period must be one of ${Object.keys(PERIODS).join(', ')}`);
    const tip = await indexedTip();
    if (!tip) return [];
    // Daily buckets, or weekly for long ranges.
    const bucket = days > 400 ? 7 * 86400 : 86400;
    const rows = await query(
      `SELECT (time / $2) * $2 AS t, ${expr} AS v FROM blocks WHERE time > $1 GROUP BY 1 ORDER BY 1`,
      [tip.time - days * 86400, bucket],
    );
    return rows.map((r) => [Number(r.t), r.v === null ? null : Number(r.v)]);
  });

  app.get('/api/v1/richlist', async (req) => {
    const limit = intParam((req.query as { limit?: string }).limit, 100, 1, 500);
    const rows = await query(
      'SELECT address, script_type, received - sent AS balance, tx_count FROM addresses ORDER BY (received - sent) DESC LIMIT $1',
      [limit],
    );
    return rows.map((r) => ({ address: r.address, type: r.script_type, typeName: addressKind(r.script_type), balance: r.balance, txCount: r.tx_count }));
  });

  // ---- Mempool ----
  app.get('/api/v1/mempool', async () => ctx.mempool.summary);
  app.get('/api/v1/mempool/recent', async () => ctx.mempool.recent(10));
  app.get('/api/v1/fees/recommended', async () => ctx.mempool.summary.recommended);
  app.get('/api/v1/mempool/blocks', async () => ctx.mempool.summary.projectedBlocks);
}
