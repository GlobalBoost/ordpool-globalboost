import pg from 'pg';
import { config } from './config.js';
import { migrate, pool } from './db/index.js';
import { log } from './lib/log.js';
import { rpc } from './lib/rpc.js';
import { Indexer } from './indexer/sync.js';
import { MempoolMonitor } from './mempool/monitor.js';
import { buildServer } from './api/server.js';

async function waitForNode(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const info = await rpc.call<{ chain: string; blocks: number; initialblockdownload: boolean }>('getblockchaininfo');
      log.info({ chain: info.chain, blocks: info.blocks, ibd: info.initialblockdownload }, 'connected to globalboostd');
      return;
    } catch (err) {
      const msg = (err as Error).message;
      // -28: node is still loading (block index, wallet...).
      log.warn({ attempt, error: msg }, 'waiting for globalboostd RPC');
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * attempt)));
    }
  }
}

async function waitForDatabase(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      log.warn({ attempt, error: (err as Error).message }, 'waiting for PostgreSQL');
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * attempt)));
    }
  }
}

async function main(): Promise<void> {
  log.info({ role: config.role, rpc: config.rpc.url }, `${config.site.name} starting`);
  await waitForDatabase();
  await migrate();
  await waitForNode();

  const runIndexer = config.role === 'all' || config.role === 'indexer';
  const runApi = config.role === 'all' || config.role === 'api';

  const indexer = runIndexer ? new Indexer() : null;
  if (indexer) await indexer.start();

  if (!runApi) {
    const stop = async (signal: string) => {
      log.info(`${signal} received, shutting down`);
      await indexer?.stop();
      await pool.end().catch(() => undefined);
      process.exit(0);
    };
    process.on('SIGTERM', () => void stop('SIGTERM'));
    process.on('SIGINT', () => void stop('SIGINT'));
    return;
  }

  const mempool = new MempoolMonitor();
  mempool.start();

  // New-block notifications: from the indexer in this process, or from Postgres NOTIFY when it runs elsewhere.
  const listeners: (() => void)[] = [];
  const onBlock = (cb: () => void) => listeners.push(cb);
  const fire = () => listeners.forEach((cb) => cb());
  if (indexer) {
    indexer.on('block', fire);
    indexer.on('reorg', fire);
  } else {
    const listen = async () => {
      const client = new pg.Client({ connectionString: config.db.url });
      client.on('notification', fire);
      client.on('error', (err) => {
        log.warn({ err: err.message }, 'notification listener lost; reconnecting');
        setTimeout(() => void listen(), 5000);
      });
      await client.connect();
      await client.query('LISTEN ordpool_block');
    };
    await listen();
  }

  const app = await buildServer({ indexer, mempool }, onBlock);
  await app.listen({ host: config.api.host, port: config.api.port });
  log.info(`API listening on http://${config.api.host}:${config.api.port}`);

  const shutdown = async (signal: string) => {
    log.info(`${signal} received, shutting down`);
    mempool.stop();
    await app.close().catch(() => undefined);
    await indexer?.stop();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  log.error({ err }, 'fatal error');
  process.exit(1);
});
