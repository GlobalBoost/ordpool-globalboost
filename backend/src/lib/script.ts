/** Bitcoin-style script helpers shared by the inscription and runestone parsers. */

export const OP = {
  OP_0: 0x00,
  OP_PUSHDATA1: 0x4c,
  OP_PUSHDATA2: 0x4d,
  OP_PUSHDATA4: 0x4e,
  OP_1NEGATE: 0x4f,
  OP_RESERVED: 0x50,
  OP_1: 0x51,
  OP_16: 0x60,
  OP_IF: 0x63,
  OP_ENDIF: 0x68,
  OP_RETURN: 0x6a,
  OP_13: 0x5d,
  OP_CHECKSIG: 0xac,
} as const;

export type Instruction =
  | { kind: 'push'; data: Buffer; opcode: number }
  | { kind: 'op'; opcode: number };

/**
 * Splits a script into instructions. Returns null if a push runs past the end
 * of the script (the script is malformed from that point on).
 */
export function parseScript(script: Buffer): Instruction[] | null {
  const out: Instruction[] = [];
  let i = 0;
  while (i < script.length) {
    const op = script[i++];
    if (op > OP.OP_0 && op < OP.OP_PUSHDATA1) {
      if (i + op > script.length) return null;
      out.push({ kind: 'push', data: script.subarray(i, i + op), opcode: op });
      i += op;
    } else if (op === OP.OP_PUSHDATA1 || op === OP.OP_PUSHDATA2 || op === OP.OP_PUSHDATA4) {
      const width = op === OP.OP_PUSHDATA1 ? 1 : op === OP.OP_PUSHDATA2 ? 2 : 4;
      if (i + width > script.length) return null;
      const len = width === 1 ? script[i] : width === 2 ? script.readUInt16LE(i) : script.readUInt32LE(i);
      i += width;
      if (i + len > script.length) return null;
      out.push({ kind: 'push', data: script.subarray(i, i + len), opcode: op });
      i += len;
    } else if (op === OP.OP_0) {
      out.push({ kind: 'push', data: Buffer.alloc(0), opcode: op });
    } else {
      out.push({ kind: 'op', opcode: op });
    }
  }
  return out;
}

const OPCODE_NAMES: Record<number, string> = {
  0x00: 'OP_0', 0x4c: 'OP_PUSHDATA1', 0x4d: 'OP_PUSHDATA2', 0x4e: 'OP_PUSHDATA4', 0x4f: 'OP_1NEGATE',
  0x50: 'OP_RESERVED', 0x61: 'OP_NOP', 0x62: 'OP_VER', 0x63: 'OP_IF', 0x64: 'OP_NOTIF', 0x65: 'OP_VERIF',
  0x66: 'OP_VERNOTIF', 0x67: 'OP_ELSE', 0x68: 'OP_ENDIF', 0x69: 'OP_VERIFY', 0x6a: 'OP_RETURN',
  0x6b: 'OP_TOALTSTACK', 0x6c: 'OP_FROMALTSTACK', 0x6d: 'OP_2DROP', 0x6e: 'OP_2DUP', 0x6f: 'OP_3DUP',
  0x70: 'OP_2OVER', 0x71: 'OP_2ROT', 0x72: 'OP_2SWAP', 0x73: 'OP_IFDUP', 0x74: 'OP_DEPTH', 0x75: 'OP_DROP',
  0x76: 'OP_DUP', 0x77: 'OP_NIP', 0x78: 'OP_OVER', 0x79: 'OP_PICK', 0x7a: 'OP_ROLL', 0x7b: 'OP_ROT',
  0x7c: 'OP_SWAP', 0x7d: 'OP_TUCK', 0x7e: 'OP_CAT', 0x7f: 'OP_SUBSTR', 0x80: 'OP_LEFT', 0x81: 'OP_RIGHT',
  0x82: 'OP_SIZE', 0x83: 'OP_INVERT', 0x84: 'OP_AND', 0x85: 'OP_OR', 0x86: 'OP_XOR', 0x87: 'OP_EQUAL',
  0x88: 'OP_EQUALVERIFY', 0x89: 'OP_RESERVED1', 0x8a: 'OP_RESERVED2', 0x8b: 'OP_1ADD', 0x8c: 'OP_1SUB',
  0x8d: 'OP_2MUL', 0x8e: 'OP_2DIV', 0x8f: 'OP_NEGATE', 0x90: 'OP_ABS', 0x91: 'OP_NOT', 0x92: 'OP_0NOTEQUAL',
  0x93: 'OP_ADD', 0x94: 'OP_SUB', 0x95: 'OP_MUL', 0x96: 'OP_DIV', 0x97: 'OP_MOD', 0x98: 'OP_LSHIFT',
  0x99: 'OP_RSHIFT', 0x9a: 'OP_BOOLAND', 0x9b: 'OP_BOOLOR', 0x9c: 'OP_NUMEQUAL', 0x9d: 'OP_NUMEQUALVERIFY',
  0x9e: 'OP_NUMNOTEQUAL', 0x9f: 'OP_LESSTHAN', 0xa0: 'OP_GREATERTHAN', 0xa1: 'OP_LESSTHANOREQUAL',
  0xa2: 'OP_GREATERTHANOREQUAL', 0xa3: 'OP_MIN', 0xa4: 'OP_MAX', 0xa5: 'OP_WITHIN', 0xa6: 'OP_RIPEMD160',
  0xa7: 'OP_SHA1', 0xa8: 'OP_SHA256', 0xa9: 'OP_HASH160', 0xaa: 'OP_HASH256', 0xab: 'OP_CODESEPARATOR',
  0xac: 'OP_CHECKSIG', 0xad: 'OP_CHECKSIGVERIFY', 0xae: 'OP_CHECKMULTISIG', 0xaf: 'OP_CHECKMULTISIGVERIFY',
  0xb0: 'OP_NOP1', 0xb1: 'OP_CHECKLOCKTIMEVERIFY', 0xb2: 'OP_CHECKSEQUENCEVERIFY', 0xb3: 'OP_NOP4',
  0xb4: 'OP_NOP5', 0xb5: 'OP_NOP6', 0xb6: 'OP_NOP7', 0xb7: 'OP_NOP8', 0xb8: 'OP_NOP9', 0xb9: 'OP_NOP10',
  0xba: 'OP_CHECKSIGADD',
};

export function opcodeName(op: number): string {
  if (op >= OP.OP_1 && op <= OP.OP_16) return `OP_${op - 0x50}`;
  return OPCODE_NAMES[op] ?? `OP_UNKNOWN_${op.toString(16)}`;
}

/** Human-readable script, in the style of the node's "asm" field. Long pushes are shortened. */
export function scriptToAsm(script: Buffer, maxPushHex = 160): string {
  const ins = parseScript(script);
  if (!ins) return `[error] ${script.toString('hex').slice(0, maxPushHex)}`;
  return ins
    .map((x) => {
      if (x.kind === 'op') return opcodeName(x.opcode);
      if (x.data.length === 0) return 'OP_0';
      const hex = x.data.toString('hex');
      const name = x.opcode >= OP.OP_PUSHDATA1 ? `${opcodeName(x.opcode)} ` : `OP_PUSHBYTES_${x.data.length} `;
      return name + (hex.length > maxPushHex ? `${hex.slice(0, maxPushHex)}…(${x.data.length} bytes)` : hex);
    })
    .join(' ');
}

/**
 * Returns the script that a taproot script-path spend would execute: the
 * second-to-last witness element, or the third-to-last when the last one is
 * an annex (starts with 0x50). Like ord, this does not check that the input
 * really spends a taproot output, so inscriptions are found exactly where ord
 * finds them.
 */
export function tapscriptFromWitness(witnessHex: string[] | undefined): Buffer | null {
  if (!witnessHex || witnessHex.length < 2) return null;
  const last = witnessHex[witnessHex.length - 1];
  const hasAnnex = last.startsWith('50');
  const idx = witnessHex.length - (hasAnnex ? 3 : 2);
  if (idx < 0) return null;
  return Buffer.from(witnessHex[idx], 'hex');
}

/** True when a witness looks like a taproot script-path spend (valid control block). */
export function isScriptPathSpend(witnessHex: string[] | undefined): boolean {
  if (!witnessHex || witnessHex.length < 2) return false;
  let stack = witnessHex;
  if (stack[stack.length - 1].startsWith('50')) stack = stack.slice(0, -1);
  if (stack.length < 2) return false;
  const control = Buffer.from(stack[stack.length - 1], 'hex');
  return control.length >= 33 && (control.length - 33) % 32 === 0 && (control[0] & 0xfe) === 0xc0;
}

/** Little-endian unsigned integer of up to 8 bytes (as used by ord's pointer field). */
export function leUint(buf: Buffer): bigint {
  let v = 0n;
  for (let i = buf.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(buf[i]);
  return v;
}
