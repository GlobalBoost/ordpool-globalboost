/**
 * BRC-20 style token inscriptions (detection only). Balances are not tracked;
 * the explorer shows which inscriptions are deploy, mint or transfer operations.
 */
export interface Brc20Op {
  p: 'brc-20';
  op: 'deploy' | 'mint' | 'transfer';
  tick: string;
  max?: string;
  lim?: string;
  dec?: string;
  amt?: string;
}

const MAX_BODY = 1024;

export function detectBrc20(contentType: string | null, body: Buffer | null): Brc20Op | null {
  if (!body || body.length === 0 || body.length > MAX_BODY) return null;
  const ct = (contentType ?? '').toLowerCase();
  if (!(ct.startsWith('text/plain') || ct.startsWith('application/json'))) return null;
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (typeof o.p !== 'string' || o.p.toLowerCase() !== 'brc-20') return null;
  if (typeof o.op !== 'string' || typeof o.tick !== 'string') return null;
  const op = o.op.toLowerCase();
  if (op !== 'deploy' && op !== 'mint' && op !== 'transfer') return null;
  const tickBytes = Buffer.byteLength(o.tick, 'utf8');
  if (tickBytes < 4 || tickBytes > 5) return null;
  const num = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    return /^\d+(\.\d+)?$/.test(v) ? v : undefined;
  };
  const result: Brc20Op = { p: 'brc-20', op, tick: o.tick.toLowerCase() };
  if (op === 'deploy') {
    result.max = num(o.max);
    if (!result.max) return null;
    result.lim = num(o.lim);
    result.dec = typeof o.dec === 'string' && /^\d+$/.test(o.dec) ? o.dec : undefined;
  } else {
    result.amt = num(o.amt);
    if (!result.amt) return null;
  }
  return result;
}
