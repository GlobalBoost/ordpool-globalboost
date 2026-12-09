import { one, getMeta } from '../db/index.js';
import { rpc } from '../lib/rpc.js';
import type { ChainName } from '../lib/chain.js';
import type { Indexer } from '../indexer/sync.js';
import type { MempoolMonitor } from '../mempool/monitor.js';

export interface ApiContext {
  indexer: Indexer | null;
  mempool: MempoolMonitor;
}

let chainCache: ChainName | null = null;

export async function chainName(): Promise<ChainName> {
  if (chainCache) return chainCache;
  const stored = (await getMeta('chain')) as ChainName | null;
  if (stored) return (chainCache = stored);
  const info = await rpc.call<{ chain: ChainName }>('getblockchaininfo');
  return (chainCache = info.chain);
}

export async function indexedTip(): Promise<{ height: number; hash: string; time: number } | null> {
  return one('SELECT height, hash, time FROM blocks ORDER BY height DESC LIMIT 1');
}

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`);
export const badRequest = (msg: string) => new HttpError(400, msg);

export const RE_HASH = /^[0-9a-fA-F]{64}$/;
export const RE_INSCRIPTION_ID = /^[0-9a-fA-F]{64}i\d+$/;
export const RE_INT = /^\d+$/;

export function intParam(value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`Invalid number: ${String(value)}`);
  return n;
}
