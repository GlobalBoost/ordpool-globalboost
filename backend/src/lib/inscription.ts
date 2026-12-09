/**
 * Ordinals inscription envelope parser, following ord's rules:
 *
 *   OP_FALSE OP_IF "ord" <tag> <value> <tag> <value> ... OP_0 <body chunk> <body chunk> ... OP_ENDIF
 *
 * The envelope lives in the tapscript of a taproot script-path spend. Tags may
 * be written as data pushes or as OP_1..OP_16. Envelopes are numbered across all
 * inputs of a transaction; the inscription id is `<txid>i<index>`.
 */
import { OP, parseScript, tapscriptFromWitness, leUint, type Instruction } from './script.js';

export const PROTOCOL_ID = Buffer.from('ord');

export const TAG = {
  BODY: 0,
  CONTENT_TYPE: 1,
  POINTER: 2,
  PARENT: 3,
  METADATA: 5,
  METAPROTOCOL: 7,
  CONTENT_ENCODING: 9,
  DELEGATE: 11,
  RUNE: 13,
  NOTE: 15,
  PROPERTIES: 17,
  PROPERTY_ENCODING: 19,
} as const;

/** Tags whose values are concatenated when repeated (long values split across pushes). */
const CHUNKED_TAGS = new Set<number>([TAG.METADATA, TAG.PROPERTIES]);
/** Tags that may legitimately appear more than once. */
const MULTI_TAGS = new Set<number>([TAG.PARENT]);
const KNOWN_TAGS = new Set<number>(Object.values(TAG));

export interface ParsedInscription {
  /** Index of the input whose witness holds the envelope. */
  input: number;
  /** Position of the envelope within that input's tapscript. */
  offset: number;
  contentType: string | null;
  contentEncoding: string | null;
  body: Buffer | null;
  pointer: bigint | null;
  parents: string[];
  delegate: string | null;
  metadata: Buffer | null;
  metaprotocol: string | null;
  rune: Buffer | null;
  /** Reasons ord would have "cursed" this inscription before the jubilee. Informational only. */
  flags: string[];
}

interface RawEnvelope {
  payload: Buffer[];
  pushnum: boolean;
}

function asPayloadItem(ins: Instruction): { data: Buffer; pushnum: boolean } | null {
  if (ins.kind === 'push') return { data: ins.data, pushnum: false };
  if (ins.opcode === OP.OP_1NEGATE) return { data: Buffer.from([0x81]), pushnum: true };
  if (ins.opcode >= OP.OP_1 && ins.opcode <= OP.OP_16) return { data: Buffer.from([ins.opcode - 0x50]), pushnum: true };
  return null;
}

/**
 * Finds every envelope in a script. Like ord, a malformed push anywhere in the
 * script means the input carries no envelopes at all.
 */
function rawEnvelopes(script: Buffer): RawEnvelope[] {
  const ins = parseScript(script);
  return ins ? scan(ins) : [];
}

function scan(ins: Instruction[]): RawEnvelope[] {
  const out: RawEnvelope[] = [];
  for (let i = 0; i + 2 < ins.length; i++) {
    const a = ins[i];
    const b = ins[i + 1];
    const c = ins[i + 2];
    if (!(a.kind === 'push' && a.data.length === 0)) continue;
    if (!(b.kind === 'op' && b.opcode === OP.OP_IF)) continue;
    if (!(c.kind === 'push' && c.data.equals(PROTOCOL_ID))) continue;
    const payload: Buffer[] = [];
    let pushnum = false;
    let closed = false;
    let j = i + 3;
    for (; j < ins.length; j++) {
      const x = ins[j];
      if (x.kind === 'op' && x.opcode === OP.OP_ENDIF) {
        closed = true;
        break;
      }
      const item = asPayloadItem(x);
      if (!item) break; // any other opcode invalidates the envelope
      if (item.pushnum) pushnum = true;
      payload.push(item.data);
    }
    if (closed) {
      out.push({ payload, pushnum });
      i = j;
    }
  }
  return out;
}

/** Decodes an inscription id encoded as a parent/delegate field value. */
export function decodeInscriptionIdField(value: Buffer): string | null {
  if (value.length < 32 || value.length > 36) return null;
  const txid = Buffer.from(value.subarray(0, 32)).reverse().toString('hex');
  const idxBytes = value.subarray(32);
  if (idxBytes.length > 0 && idxBytes[idxBytes.length - 1] === 0) return null; // trailing zeros must be stripped
  let index = 0;
  for (let k = idxBytes.length - 1; k >= 0; k--) index = index * 256 + idxBytes[k];
  return `${txid}i${index}`;
}

function tagNumber(tag: Buffer): number | null {
  if (tag.length === 0) return 0;
  if (tag.length > 4) return null;
  const n = Number(leUint(tag));
  // Non-minimal encodings like [1, 0] are different tags in ord; treat them as unknown.
  if (tag.length > 1 && tag[tag.length - 1] === 0) return null;
  return n;
}

function parseEnvelope(raw: RawEnvelope, input: number, offset: number): ParsedInscription {
  const flags: string[] = [];
  if (raw.pushnum) flags.push('pushnum');

  // The body starts after the first empty push found in a tag position.
  let bodyAt = -1;
  for (let k = 0; k < raw.payload.length; k += 2) {
    if (raw.payload[k].length === 0) {
      bodyAt = k;
      break;
    }
  }
  const fieldItems = bodyAt >= 0 ? raw.payload.slice(0, bodyAt) : raw.payload;
  const body = bodyAt >= 0 ? Buffer.concat(raw.payload.slice(bodyAt + 1)) : null;
  if (fieldItems.length % 2 === 1) flags.push('incomplete_field');

  const fields = new Map<number, Buffer[]>();
  for (let k = 0; k + 1 < fieldItems.length; k += 2) {
    const n = tagNumber(fieldItems[k]);
    if (n === null) {
      if (fieldItems[k][0] % 2 === 0) flags.push('unrecognized_even_field');
      continue;
    }
    const list = fields.get(n) ?? [];
    list.push(fieldItems[k + 1]);
    fields.set(n, list);
  }

  for (const [tag, values] of fields) {
    if (!KNOWN_TAGS.has(tag) && tag % 2 === 0) flags.push('unrecognized_even_field');
    if (values.length > 1 && !CHUNKED_TAGS.has(tag) && !MULTI_TAGS.has(tag)) flags.push('duplicate_field');
  }

  const first = (tag: number): Buffer | null => fields.get(tag)?.[0] ?? null;
  const text = (tag: number): string | null => {
    const v = first(tag);
    return v ? v.toString('utf8') : null;
  };
  const chunked = (tag: number): Buffer | null => {
    const v = fields.get(tag);
    return v ? Buffer.concat(v) : null;
  };

  const pointerBuf = first(TAG.POINTER);
  let pointer: bigint | null = null;
  if (pointerBuf && pointerBuf.length <= 8 && !(pointerBuf.length > 0 && pointerBuf[pointerBuf.length - 1] === 0)) {
    pointer = leUint(pointerBuf);
  }

  const parents = (fields.get(TAG.PARENT) ?? [])
    .map(decodeInscriptionIdField)
    .filter((x): x is string => x !== null);
  const delegateBuf = first(TAG.DELEGATE);

  return {
    input,
    offset,
    contentType: text(TAG.CONTENT_TYPE),
    contentEncoding: text(TAG.CONTENT_ENCODING),
    body,
    pointer,
    parents,
    delegate: delegateBuf ? decodeInscriptionIdField(delegateBuf) : null,
    metadata: chunked(TAG.METADATA),
    metaprotocol: text(TAG.METAPROTOCOL),
    rune: first(TAG.RUNE),
    flags: [...new Set(flags)],
  };
}

/** Parses all inscription envelopes in a transaction (given the hex witness stacks of its inputs). */
export function parseInscriptions(witnesses: (string[] | undefined)[]): ParsedInscription[] {
  const out: ParsedInscription[] = [];
  witnesses.forEach((w, input) => {
    const script = tapscriptFromWitness(w);
    if (!script || script.length < 6) return;
    // Fast reject: the script must contain the "ord" push.
    if (script.indexOf(PROTOCOL_ID) < 0) return;
    rawEnvelopes(script).forEach((raw, offset) => out.push(parseEnvelope(raw, input, offset)));
  });
  return out;
}

/** Cheap check used while indexing: could this witness contain an envelope? */
export function witnessMayHaveEnvelope(w: string[] | undefined): boolean {
  if (!w || w.length < 2) return false;
  // "0063036f7264": OP_FALSE OP_IF OP_PUSHBYTES_3 "ord"
  for (const item of w) if (item.includes('0063036f7264')) return true;
  return false;
}

export type ContentKind = 'image' | 'text' | 'html' | 'svg' | 'json' | 'audio' | 'video' | 'model' | 'pdf' | 'other';

export function contentKind(contentType: string | null): ContentKind {
  const ct = (contentType ?? '').toLowerCase().split(';')[0].trim();
  if (ct === 'image/svg+xml') return 'svg';
  if (ct.startsWith('image/')) return 'image';
  if (ct === 'text/html') return 'html';
  if (ct === 'application/json' || ct.endsWith('+json')) return 'json';
  if (ct.startsWith('text/') || ct === 'application/javascript' || ct === 'application/x-javascript' || ct === 'application/yaml') return 'text';
  if (ct.startsWith('audio/')) return 'audio';
  if (ct.startsWith('video/')) return 'video';
  if (ct.startsWith('model/')) return 'model';
  if (ct === 'application/pdf') return 'pdf';
  return 'other';
}
