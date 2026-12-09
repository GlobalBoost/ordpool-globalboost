/**
 * Inscription content server, preview pages and ord-compatible recursive endpoints.
 *
 * Safety: content is served with nosniff and a sandboxing Content-Security-Policy,
 * so an HTML or SVG inscription opened directly runs in an opaque origin and
 * cannot read anything belonging to the explorer. The explorer itself only
 * embeds HTML/SVG through <iframe sandbox="allow-scripts">.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import zlib from 'node:zlib';
import { query, one } from '../../db/index.js';
import { contentKind, parseInscriptions } from '../../lib/inscription.js';
import { rpc, type RpcTx } from '../../lib/rpc.js';
import { satInfo } from '../../indexer/sat.js';
import { chainName, notFound, badRequest, intParam, RE_INSCRIPTION_ID, RE_INT } from '../context.js';

const CONTENT_CSP =
  "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:; sandbox allow-scripts allow-popups allow-downloads allow-pointer-lock";

function safeContentType(ct: string | null): string {
  if (!ct || !/^[\x20-\x7e]{1,200}$/.test(ct)) return 'application/octet-stream';
  return ct;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Content {
  id: string;
  body: Buffer;
  contentType: string | null;
  encoding: string | null;
  /** True when read from an unconfirmed transaction (not yet in the index). */
  pending?: boolean;
}

/** Content of an inscription that is not indexed yet (an unconfirmed reveal in the mempool). */
async function loadPendingContent(id: string, depth = 0): Promise<Content | null> {
  const [txid, idx] = id.split('i');
  let tx: RpcTx;
  try {
    tx = await rpc.call<RpcTx>('getrawtransaction', txid, true);
  } catch {
    return null;
  }
  // Only the mempool or the active chain (a transaction from a stale block is not served).
  if (tx.blockhash && !((tx.confirmations ?? 0) > 0)) return null;
  const env = parseInscriptions(tx.vin.map((v) => v.txinwitness))[Number(idx)];
  if (!env) return null;
  if (!env.body && env.delegate && depth === 0) {
    const d = (await loadContent(env.delegate, 1)) ?? null;
    return d ? { ...d, pending: true } : null;
  }
  if (!env.body) return null;
  return { id, body: env.body, contentType: env.contentType, encoding: env.contentEncoding, pending: true };
}

/** Body of an inscription, following its delegate (one level, like ord) if it has no body of its own. */
async function loadContent(id: string, depth = 0): Promise<Content | null> {
  const r = await one<{ id: string; body: Buffer | null; content_type: string | null; content_encoding: string | null; delegate: string | null }>(
    'SELECT id, body, content_type, content_encoding, delegate FROM inscriptions WHERE id = $1',
    [id],
  );
  if (!r) return loadPendingContent(id, depth);
  if (r.delegate) {
    const d = await one<{ id: string; body: Buffer | null; content_type: string | null; content_encoding: string | null }>(
      'SELECT id, body, content_type, content_encoding FROM inscriptions WHERE id = $1',
      [r.delegate],
    );
    if (d?.body) return { id: d.id, body: d.body, contentType: d.content_type, encoding: d.content_encoding };
  }
  if (!r.body) return null;
  return { id: r.id, body: r.body, contentType: r.content_type, encoding: r.content_encoding };
}

function decode(body: Buffer, encoding: string | null): Buffer | null {
  try {
    switch ((encoding ?? '').toLowerCase()) {
      case '':
      case 'identity':
        return body;
      case 'br':
        return zlib.brotliDecompressSync(body, { maxOutputLength: 64 * 1024 * 1024 });
      case 'gzip':
        return zlib.gunzipSync(body, { maxOutputLength: 64 * 1024 * 1024 });
      case 'deflate':
        return zlib.inflateSync(body, { maxOutputLength: 64 * 1024 * 1024 });
      default:
        return null;
    }
  } catch {
    return null;
  }
}

function contentHeaders(reply: FastifyReply): FastifyReply {
  return reply
    .header('Content-Security-Policy', CONTENT_CSP)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Access-Control-Allow-Origin', '*')
    .header('Cross-Origin-Resource-Policy', 'cross-origin')
    .header('Cache-Control', 'public, max-age=31536000, immutable');
}

export default async function contentRoutes(app: FastifyInstance) {
  app.get('/content/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!RE_INSCRIPTION_ID.test(id)) throw badRequest('Invalid inscription id');
    const c = await loadContent(id.toLowerCase());
    if (!c) throw notFound('Inscription content');
    contentHeaders(reply).type(safeContentType(c.contentType));
    // Unconfirmed content can still change (or vanish) until it is mined.
    if (c.pending) reply.header('Cache-Control', 'public, max-age=30');
    const enc = (c.encoding ?? '').toLowerCase();
    if (enc && enc !== 'identity') {
      const accepted = String(req.headers['accept-encoding'] ?? '').toLowerCase();
      if (['br', 'gzip', 'deflate'].includes(enc) && accepted.includes(enc)) {
        reply.header('Content-Encoding', enc).header('Vary', 'Accept-Encoding');
        return reply.send(c.body);
      }
      const plain = decode(c.body, enc);
      if (!plain) throw notFound('Decodable content (unsupported content encoding)');
      return reply.send(plain);
    }
    return reply.send(c.body);
  });

  app.get('/preview/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!RE_INSCRIPTION_ID.test(id)) throw badRequest('Invalid inscription id');
    const c = await loadContent(id.toLowerCase());
    if (!c) throw notFound('Inscription content');
    const kind = contentKind(c.contentType);
    const src = `/content/${id.toLowerCase()}`;
    let inner: string;
    switch (kind) {
      case 'image':
      case 'svg':
        inner = `<img src="${src}" alt="Inscription ${escapeHtml(id)}">`;
        break;
      case 'html':
        inner = `<iframe sandbox="allow-scripts" src="${src}" loading="lazy" title="Inscription"></iframe>`;
        break;
      case 'audio':
        inner = `<audio controls src="${src}"></audio>`;
        break;
      case 'video':
        inner = `<video controls loop muted autoplay playsinline src="${src}"></video>`;
        break;
      case 'pdf':
        inner = `<iframe src="${src}" title="PDF"></iframe>`;
        break;
      case 'text':
      case 'json': {
        const plain = decode(c.body, c.encoding);
        let text = plain ? plain.subarray(0, 200_000).toString('utf8') : '(content uses an unsupported encoding)';
        if (kind === 'json') {
          try {
            text = JSON.stringify(JSON.parse(text), null, 2);
          } catch {
            /* show as-is */
          }
        }
        inner = `<pre class="${text.length < 40 ? 'big' : ''}">${escapeHtml(text)}</pre>`;
        break;
      }
      default:
        inner = `<div class="na">${escapeHtml(c.contentType ?? 'unknown type')}<br><a href="${src}" download>download</a></div>`;
    }
    return reply
      .header(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'; style-src 'unsafe-inline'; font-src 'self'",
      )
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'public, max-age=86400')
      .type('text/html; charset=utf-8')
      .send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html,body{margin:0;height:100%;background:#0b1530;color:#e6ecff;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
body{display:flex;align-items:center;justify-content:center;overflow:hidden}
img,video{width:100%;height:100%;object-fit:contain;image-rendering:pixelated}
iframe{border:0;width:100%;height:100%}
pre{margin:0;padding:12px;width:100%;height:100%;box-sizing:border-box;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:13px}
pre.big{display:flex;align-items:center;justify-content:center;font-size:min(12vw,48px);text-align:center}
.na{text-align:center;opacity:.7} a{color:#ff5a6e}
</style></head><body>${inner}</body></html>`);
  });

  // ---- Recursive endpoints (ord compatible, used by recursive inscriptions) ----
  const json = (reply: FastifyReply) => reply.header('Access-Control-Allow-Origin', '*').header('Cache-Control', 'no-cache');

  app.get('/r/blockheight', async (_req, reply) => {
    const r = await one<{ h: number }>('SELECT max(height) AS h FROM blocks');
    return json(reply).send(r?.h ?? 0);
  });
  app.get('/r/blockhash', async (_req, reply) => {
    const r = await one<{ hash: string }>('SELECT hash FROM blocks ORDER BY height DESC LIMIT 1');
    return json(reply).send(r?.hash ?? null);
  });
  app.get('/r/blockhash/:height', async (req, reply) => {
    const { height } = req.params as { height: string };
    if (!RE_INT.test(height)) throw badRequest('Invalid height');
    const r = await one<{ hash: string }>('SELECT hash FROM blocks WHERE height = $1', [Number(height)]);
    if (!r) throw notFound('Block');
    return json(reply).send(r.hash);
  });
  app.get('/r/blocktime', async (_req, reply) => {
    const r = await one<{ time: number }>('SELECT time FROM blocks ORDER BY height DESC LIMIT 1');
    return json(reply).send(r?.time ?? 0);
  });
  app.get('/r/inscription/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!RE_INSCRIPTION_ID.test(id)) throw badRequest('Invalid inscription id');
    const r = await one(
      `SELECT id, number, content_type, content_length, genesis_height, genesis_fee, genesis_time, location_txid, location_vout,
              location_offset, address, output_value, sat FROM inscriptions WHERE id = $1`,
      [id.toLowerCase()],
    );
    if (!r) throw notFound('Inscription');
    return json(reply).send({
      id: r.id,
      number: r.number,
      content_type: r.content_type,
      content_length: r.content_length,
      height: r.genesis_height,
      fee: r.genesis_fee,
      timestamp: r.genesis_time,
      satpoint: r.location_txid ? `${r.location_txid}:${r.location_vout}:${r.location_offset}` : null,
      address: r.address,
      value: r.output_value,
      sat: r.sat,
    });
  });
  app.get('/r/metadata/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!RE_INSCRIPTION_ID.test(id)) throw badRequest('Invalid inscription id');
    const r = await one<{ metadata: Buffer | null }>('SELECT metadata FROM inscriptions WHERE id = $1', [id.toLowerCase()]);
    if (!r?.metadata) throw notFound('Metadata');
    return json(reply).send(JSON.stringify(Buffer.from(r.metadata).toString('hex')));
  });
  app.get('/r/children/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!RE_INSCRIPTION_ID.test(id)) throw badRequest('Invalid inscription id');
    const page = intParam((req.query as { page?: string }).page, 0);
    const rows = await query<{ id: string }>(
      'SELECT id FROM inscriptions WHERE parents @> ARRAY[$1]::text[] ORDER BY number LIMIT 101 OFFSET $2',
      [id.toLowerCase(), page * 100],
    );
    return json(reply).send({ ids: rows.slice(0, 100).map((r) => r.id), more: rows.length > 100, page });
  });
  app.get('/r/sat/:sat', async (req, reply) => {
    const { sat } = req.params as { sat: string };
    if (!RE_INT.test(sat)) throw badRequest('Invalid sat');
    const page = intParam((req.query as { page?: string }).page, 0);
    const rows = await query<{ id: string }>('SELECT id FROM inscriptions WHERE sat = $1 ORDER BY number LIMIT 101 OFFSET $2', [Number(sat), page * 100]);
    const info = await satInfo(Number(sat), await chainName());
    return json(reply).send({ ids: rows.slice(0, 100).map((r) => r.id), more: rows.length > 100, page, sat: info });
  });
}
