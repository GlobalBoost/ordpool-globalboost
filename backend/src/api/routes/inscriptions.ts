import type { FastifyInstance } from 'fastify';
import { query, one } from '../../db/index.js';
import { ensureInscriptionSat, satInfo } from '../../indexer/sat.js';
import { inscriptionCard } from './address.js';
import { chainName, notFound, badRequest, intParam, RE_INSCRIPTION_ID, RE_INT } from '../context.js';

const KINDS = new Set(['image', 'text', 'html', 'svg', 'json', 'audio', 'video', 'model', 'pdf', 'other']);
const CARD_COLUMNS = 'id, number, content_type, content_kind, content_length, genesis_height, genesis_time, location_txid, location_vout, location_offset, output_value, address, brc20';

// Everything except the body, which can be large.
const DETAIL_COLUMNS = `id, number, genesis_txid, genesis_height, genesis_index, genesis_time, genesis_fee, input_index,
  content_type, content_encoding, content_length, content_kind, body IS NOT NULL AS has_body, body_truncated, metaprotocol,
  metadata, parents, delegate, pointer, rune, flags, brc20, location_txid, location_vout, location_offset, location_height,
  address, output_value, lost, sat, transfer_count`;

export async function findInscription(idOrNumber: string) {
  if (RE_INSCRIPTION_ID.test(idOrNumber)) return one(`SELECT ${DETAIL_COLUMNS} FROM inscriptions WHERE id = $1`, [idOrNumber.toLowerCase()]);
  if (/^-?\d+$/.test(idOrNumber)) return one(`SELECT ${DETAIL_COLUMNS} FROM inscriptions WHERE number = $1`, [Number(idOrNumber)]);
  throw badRequest('Inscription id must look like <txid>i<index>, or be an inscription number');
}

export default async function inscriptionRoutes(app: FastifyInstance) {
  app.get('/api/v1/inscriptions', async (req) => {
    const q = req.query as { page?: string; limit?: string; kind?: string; order?: string; brc20?: string };
    const limit = intParam(q.limit, 48, 1, 200);
    const page = intParam(q.page, 0);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.kind) {
      if (!KINDS.has(q.kind)) throw badRequest(`kind must be one of ${[...KINDS].join(', ')}`);
      params.push(q.kind);
      where.push(`content_kind = $${params.length}`);
    }
    if (q.brc20 === '1' || q.brc20 === 'true') where.push('brc20 IS NOT NULL');
    const order = q.order === 'asc' ? 'ASC' : 'DESC';
    params.push(limit, page * limit);
    const rows = await query(
      `SELECT ${CARD_COLUMNS} FROM inscriptions ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY number ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const total = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM inscriptions ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params.slice(0, params.length - 2),
    );
    return { total: total?.n ?? 0, page, limit, inscriptions: rows.map(inscriptionCard) };
  });

  app.get('/api/v1/inscription/:id', async (req) => {
    const { id } = req.params as { id: string };
    const r = await findInscription(id);
    if (!r) throw notFound('Inscription');
    const sat = r.sat ?? (await ensureInscriptionSat(r.id).catch(() => null));
    const chain = await chainName();
    const info = sat !== null ? await satInfo(sat, chain) : null;
    const prev = await one<{ id: string }>('SELECT id FROM inscriptions WHERE number = $1', [r.number - 1]);
    const next = await one<{ id: string }>('SELECT id FROM inscriptions WHERE number = $1', [r.number + 1]);
    const children = await query<{ id: string; number: number }>(
      'SELECT id, number FROM inscriptions WHERE parents @> ARRAY[$1]::text[] ORDER BY number LIMIT 100',
      [r.id],
    );
    const parents = r.parents.length
      ? await query<{ id: string; number: number }>('SELECT id, number FROM inscriptions WHERE id = ANY($1::text[])', [r.parents])
      : [];
    const parentNumbers = new Map(parents.map((p) => [p.id, p.number]));
    const tip = await one<{ height: number }>('SELECT max(height) AS height FROM blocks');
    return {
      id: r.id,
      number: r.number,
      contentType: r.content_type,
      contentEncoding: r.content_encoding,
      contentLength: r.content_length,
      kind: r.content_kind,
      contentAvailable: r.has_body || !!r.delegate,
      contentTruncated: r.body_truncated,
      genesis: { txid: r.genesis_txid, height: r.genesis_height, time: r.genesis_time, fee: r.genesis_fee, input: r.input_index },
      location: r.lost ? null : { txid: r.location_txid, vout: r.location_vout, offset: r.location_offset, satpoint: `${r.location_txid}:${r.location_vout}:${r.location_offset}` },
      lost: r.lost,
      address: r.address,
      outputValue: r.output_value,
      sat,
      satInfo: info,
      metaprotocol: r.metaprotocol,
      metadataHex: r.metadata ? Buffer.from(r.metadata).toString('hex') : null,
      parents: r.parents.map((p: string) => ({ id: p, number: parentNumbers.get(p) ?? null })),
      children,
      delegate: r.delegate,
      pointer: r.pointer,
      rune: r.rune,
      flags: r.flags,
      brc20: r.brc20,
      transferCount: r.transfer_count,
      confirmations: tip ? tip.height - r.genesis_height + 1 : null,
      previous: prev?.id ?? null,
      next: next?.id ?? null,
    };
  });

  app.get('/api/v1/inscription/:id/transfers', async (req) => {
    const { id } = req.params as { id: string };
    const r = await findInscription(id);
    if (!r) throw notFound('Inscription');
    const rows = await query(
      `SELECT t.txid, t.block_height, t.vout, t."offset", t.address, t.value, t.lost, b.time
         FROM inscription_transfers t JOIN blocks b ON b.height = t.block_height
        WHERE t.inscription_id = $1 ORDER BY t.seq`,
      [r.id],
    );
    return rows.map((t, i) => ({
      kind: i === 0 ? 'genesis' : 'transfer',
      txid: t.txid,
      height: t.block_height,
      time: t.time,
      satpoint: t.lost ? null : `${t.txid}:${t.vout}:${t.offset}`,
      address: t.address,
      value: t.value,
      lost: t.lost,
    }));
  });

  app.get('/api/v1/inscriptions/latest', async (req) => {
    const q = req.query as { limit?: string };
    const limit = intParam(q.limit, 12, 1, 60);
    const rows = await query(`SELECT ${CARD_COLUMNS} FROM inscriptions ORDER BY number DESC LIMIT $1`, [limit]);
    return rows.map(inscriptionCard);
  });

  app.get('/api/v1/block/:height/inscriptions', async (req) => {
    const { height } = req.params as { height: string };
    if (!RE_INT.test(height)) throw badRequest('Use a block height');
    const rows = await query(`SELECT ${CARD_COLUMNS} FROM inscriptions WHERE genesis_height = $1 ORDER BY number LIMIT 500`, [Number(height)]);
    return rows.map(inscriptionCard);
  });

  app.get('/api/v1/sat/:sat', async (req) => {
    const { sat } = req.params as { sat: string };
    if (!RE_INT.test(sat)) throw badRequest('Sat must be a whole number');
    const info = await satInfo(Number(sat), await chainName());
    if (!info) throw notFound('Sat (it has not been mined yet)');
    const inscriptions = await query('SELECT id, number FROM inscriptions WHERE sat = $1 ORDER BY number', [Number(sat)]);
    return { ...info, inscriptions };
  });

  // ---- BRC-20 (detection only) ----
  app.get('/api/v1/brc20', async (req) => {
    const q = req.query as { page?: string; limit?: string };
    const limit = intParam(q.limit, 50, 1, 200);
    const page = intParam(q.page, 0);
    const rows = await query(
      `SELECT tick,
              min(number) FILTER (WHERE op = 'deploy') AS deploy_number,
              (array_agg(id ORDER BY number) FILTER (WHERE op = 'deploy'))[1] AS deploy_id,
              (array_agg(brc20 ORDER BY number) FILTER (WHERE op = 'deploy'))[1] AS deploy,
              count(*) FILTER (WHERE op = 'mint')::int AS mints,
              count(*) FILTER (WHERE op = 'transfer')::int AS transfers,
              min(genesis_height) AS first_height
         FROM (SELECT id, number, genesis_height, brc20, brc20->>'tick' AS tick, brc20->>'op' AS op FROM inscriptions WHERE brc20 IS NOT NULL) x
        GROUP BY tick
        ORDER BY min(number) FILTER (WHERE op = 'deploy') ASC NULLS LAST
        LIMIT $1 OFFSET $2`,
      [limit, page * limit],
    );
    return rows.map((r) => ({
      tick: r.tick,
      deploy: r.deploy_id ? { id: r.deploy_id, number: r.deploy_number, max: r.deploy.max, lim: r.deploy.lim ?? null, dec: r.deploy.dec ?? '18' } : null,
      mintInscriptions: r.mints,
      transferInscriptions: r.transfers,
      firstHeight: r.first_height,
    }));
  });

  app.get('/api/v1/brc20/:tick', async (req) => {
    const { tick } = req.params as { tick: string };
    const q = req.query as { page?: string; limit?: string };
    const limit = intParam(q.limit, 50, 1, 200);
    const page = intParam(q.page, 0);
    const rows = await query(
      `SELECT ${CARD_COLUMNS} FROM inscriptions WHERE brc20 IS NOT NULL AND brc20->>'tick' = $1 ORDER BY number LIMIT $2 OFFSET $3`,
      [tick.toLowerCase(), limit, page * limit],
    );
    return rows.map(inscriptionCard);
  });

  // ---- Runestones (decoded, no balances) ----
  app.get('/api/v1/runestones', async (req) => {
    const q = req.query as { page?: string; limit?: string; etchings?: string };
    const limit = intParam(q.limit, 50, 1, 200);
    const page = intParam(q.page, 0);
    const onlyEtchings = q.etchings === '1' || q.etchings === 'true';
    const rows = await query(
      `SELECT r.*, b.time FROM runestones r JOIN blocks b ON b.height = r.block_height
        ${onlyEtchings ? 'WHERE r.is_etching' : ''}
        ORDER BY r.block_height DESC, r.block_index DESC LIMIT $1 OFFSET $2`,
      [limit, page * limit],
    );
    return rows.map((r) => ({
      txid: r.txid,
      height: r.block_height,
      time: r.time,
      cenotaph: r.cenotaph,
      rune: r.rune,
      spacedRune: r.spaced_rune,
      symbol: r.symbol,
      isEtching: r.is_etching,
      runestone: r.data,
    }));
  });

  app.get('/api/v1/rune/:name', async (req) => {
    const { name } = req.params as { name: string };
    const rune = name.toUpperCase().replace(/[•.]/g, '');
    if (!/^[A-Z]{1,28}$/.test(rune)) throw badRequest('Rune names are letters A-Z, optionally with • spacers');
    const etching = await one(
      `SELECT r.*, b.time FROM runestones r JOIN blocks b ON b.height = r.block_height
        WHERE r.rune = $1 AND r.is_etching ORDER BY r.block_height, r.block_index LIMIT 1`,
      [rune],
    );
    if (!etching) throw notFound('Rune etching');
    return {
      rune,
      spacedRune: etching.spaced_rune,
      symbol: etching.symbol,
      etchingTx: etching.txid,
      height: etching.block_height,
      id: `${etching.block_height}:${etching.block_index}`,
      time: etching.time,
      cenotaph: etching.cenotaph,
      runestone: etching.data,
    };
  });
}
