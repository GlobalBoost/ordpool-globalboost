import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { config } from '../config.js';

export class RpcError extends Error {
  constructor(public code: number, message: string, public method?: string) {
    super(message);
    this.name = 'RpcError';
  }
}

type RpcCall = [method: string, params?: unknown[]];

interface RpcResponse {
  result: unknown;
  error: { code: number; message: string } | null;
  id: number | string;
}

/**
 * Minimal JSON-RPC 1.0 client for globalboostd with keep-alive, batching and
 * cookie or user/password authentication. The cookie file is re-read when the
 * node answers 401 (it changes every time globalboostd restarts).
 */
export class Rpc {
  private agent: http.Agent;
  private url: URL;
  private auth = '';
  private nextId = 1;

  constructor(
    private opts = config.rpc,
  ) {
    this.url = new URL(opts.url);
    const Agent = this.url.protocol === 'https:' ? https.Agent : http.Agent;
    this.agent = new Agent({ keepAlive: true, maxSockets: 16 });
    this.loadAuth();
  }

  private loadAuth(): void {
    if (this.opts.cookieFile) {
      try {
        this.auth = readFileSync(this.opts.cookieFile, 'utf8').trim();
        return;
      } catch (err) {
        // The node may not have written its cookie yet; fall back to user/password and retry on 401.
        if (!this.opts.user) {
          this.auth = '';
          console.warn(`Cannot read RPC cookie file ${this.opts.cookieFile} yet: ${(err as Error).message}`);
          return;
        }
      }
    }
    if (this.opts.user) this.auth = `${this.opts.user}:${this.opts.password}`;
    else if (this.url.username) this.auth = `${decodeURIComponent(this.url.username)}:${decodeURIComponent(this.url.password)}`;
  }

  private post(body: string, retryAuth = true): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const mod = this.url.protocol === 'https:' ? https : http;
      const req = mod.request(
        {
          protocol: this.url.protocol,
          hostname: this.url.hostname,
          port: this.url.port || (this.url.protocol === 'https:' ? 443 : 80),
          path: this.url.pathname || '/',
          method: 'POST',
          agent: this.agent,
          timeout: this.opts.timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            ...(this.auth ? { Authorization: 'Basic ' + Buffer.from(this.auth).toString('base64') } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode === 401 || (res.statusCode === 403 && !this.auth)) {
              if (retryAuth && this.opts.cookieFile) {
                this.loadAuth();
                this.post(body, false).then(resolve, reject);
                return;
              }
              reject(new RpcError(-401, 'RPC authentication failed (check BSTY_RPC_USER/PASSWORD or BSTY_RPC_COOKIE_FILE)'));
              return;
            }
            if (res.statusCode === 403) {
              reject(new RpcError(-403, 'RPC access forbidden (check rpcallowip in globalboost.conf)'));
              return;
            }
            try {
              resolve(JSON.parse(text));
            } catch {
              reject(new RpcError(-32700, `Invalid JSON from node (HTTP ${res.statusCode}): ${text.slice(0, 200)}`));
            }
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error(`RPC request timed out after ${this.opts.timeoutMs} ms`)));
      req.on('error', reject);
      req.end(body);
    });
  }

  async call<T = any>(method: string, ...params: unknown[]): Promise<T> {
    const id = this.nextId++;
    const res = (await this.post(JSON.stringify({ jsonrpc: '1.0', id, method, params }))) as RpcResponse;
    if (res.error) throw new RpcError(res.error.code, res.error.message, method);
    return res.result as T;
  }

  /** Sends several calls in one HTTP request. Results come back in call order; failed calls throw. */
  async batch<T = any>(calls: RpcCall[]): Promise<T[]> {
    if (calls.length === 0) return [];
    const base = this.nextId;
    this.nextId += calls.length;
    const payload = calls.map(([method, params], i) => ({ jsonrpc: '1.0', id: base + i, method, params: params ?? [] }));
    const res = (await this.post(JSON.stringify(payload))) as RpcResponse[] | RpcResponse;
    if (!Array.isArray(res)) {
      throw new RpcError(res.error?.code ?? -1, res.error?.message ?? 'Unexpected batch response');
    }
    const byId = new Map(res.map((r) => [Number(r.id), r]));
    return calls.map(([method], i) => {
      const r = byId.get(base + i);
      if (!r) throw new RpcError(-1, `Missing batch response for ${method}`, method);
      if (r.error) throw new RpcError(r.error.code, r.error.message, method);
      return r.result as T;
    });
  }

  /** Like batch(), but returns null for calls that failed instead of throwing. */
  async batchSettled<T = any>(calls: RpcCall[]): Promise<(T | null)[]> {
    if (calls.length === 0) return [];
    const base = this.nextId;
    this.nextId += calls.length;
    const payload = calls.map(([method, params], i) => ({ jsonrpc: '1.0', id: base + i, method, params: params ?? [] }));
    const res = (await this.post(JSON.stringify(payload))) as RpcResponse[];
    const byId = new Map((Array.isArray(res) ? res : []).map((r) => [Number(r.id), r]));
    return calls.map((_, i) => {
      const r = byId.get(base + i);
      return r && !r.error ? (r.result as T) : null;
    });
  }
}

export const rpc = new Rpc();

// ---- Types for the parts of globalboostd responses we use ----

export interface RpcScriptPubKey {
  asm: string;
  hex: string;
  type: string;
  address?: string;
  desc?: string;
}

export interface RpcVin {
  txid?: string;
  vout?: number;
  coinbase?: string;
  scriptSig?: { asm: string; hex: string };
  txinwitness?: string[];
  sequence: number;
}

export interface RpcVout {
  value: number;
  n: number;
  scriptPubKey: RpcScriptPubKey;
}

export interface RpcTx {
  txid: string;
  hash: string;
  version: number;
  size: number;
  vsize: number;
  weight: number;
  locktime: number;
  vin: RpcVin[];
  vout: RpcVout[];
  hex: string;
  blockhash?: string;
  confirmations?: number;
  time?: number;
  blocktime?: number;
}

export interface RpcBlock {
  hash: string;
  confirmations: number;
  height: number;
  version: number;
  merkleroot: string;
  time: number;
  mediantime: number;
  nonce: number;
  bits: string;
  difficulty: number;
  chainwork: string;
  nTx: number;
  previousblockhash?: string;
  nextblockhash?: string;
  strippedsize: number;
  size: number;
  weight: number;
  tx: RpcTx[];
}

/** Converts a BSTY amount as returned by RPC (8 decimals) to sats without float drift. */
export function toSats(amount: number): number {
  return Math.round(amount * 1e8);
}
