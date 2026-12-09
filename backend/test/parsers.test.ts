import { describe, it, expect } from 'vitest';
import { parseInscriptions, decodeInscriptionIdField, contentKind } from '../src/lib/inscription.js';
import { decodeRunestone, runeName } from '../src/lib/runes.js';
import { detectBrc20 } from '../src/lib/brc20.js';
import { blockSubsidy, rarity, COIN } from '../src/lib/chain.js';
import { parseScript, scriptToAsm, tapscriptFromWitness } from '../src/lib/script.js';

const push = (data: Buffer): Buffer => {
  if (data.length === 0) return Buffer.from([0x00]);
  if (data.length < 0x4c) return Buffer.concat([Buffer.from([data.length]), data]);
  if (data.length <= 0xff) return Buffer.concat([Buffer.from([0x4c, data.length]), data]);
  const len = Buffer.alloc(2);
  len.writeUInt16LE(data.length);
  return Buffer.concat([Buffer.from([0x4d]), len, data]);
};
const OP_0 = Buffer.from([0x00]);
const OP_IF = Buffer.from([0x63]);
const OP_ENDIF = Buffer.from([0x68]);
const OP_CHECKSIG = Buffer.from([0xac]);
const ORD = push(Buffer.from('ord'));

function witnessFor(script: Buffer): string[] {
  const sig = Buffer.alloc(64, 1).toString('hex');
  const control = Buffer.concat([Buffer.from([0xc1]), Buffer.alloc(32, 2)]).toString('hex');
  return [sig, script.toString('hex'), control];
}

function envelope(fields: Buffer[], body: Buffer[] | null): Buffer {
  const parts = [OP_0, OP_IF, ORD, ...fields];
  if (body) parts.push(OP_0, ...body.map(push));
  parts.push(OP_ENDIF);
  return Buffer.concat(parts);
}

const pubkey = push(Buffer.alloc(32, 9));

describe('inscription envelopes', () => {
  it('parses a text inscription', () => {
    const script = Buffer.concat([pubkey, OP_CHECKSIG, envelope([push(Buffer.from([1])), push(Buffer.from('text/plain;charset=utf-8'))], [Buffer.from('Hello, BSTY!')])]);
    const [ins] = parseInscriptions([witnessFor(script)]);
    expect(ins.contentType).toBe('text/plain;charset=utf-8');
    expect(ins.body?.toString()).toBe('Hello, BSTY!');
    expect(ins.input).toBe(0);
    expect(ins.flags).toEqual([]);
  });

  it('accepts OP_1 as a tag and joins body chunks', () => {
    const big = Buffer.alloc(1000, 0x41);
    const script = Buffer.concat([pubkey, OP_CHECKSIG, envelope([Buffer.from([0x51]), push(Buffer.from('image/png'))], [big.subarray(0, 520), big.subarray(520)])]);
    const [ins] = parseInscriptions([witnessFor(script)]);
    expect(ins.contentType).toBe('image/png');
    expect(ins.body?.length).toBe(1000);
    expect(ins.flags).toContain('pushnum');
  });

  it('numbers envelopes across inputs and reads pointer, parent, delegate, metaprotocol', () => {
    const parentTxid = 'aa'.repeat(31) + 'bb';
    const parentField = Buffer.concat([Buffer.from(parentTxid, 'hex').reverse(), Buffer.from([2])]);
    const first = envelope(
      [push(Buffer.from([2])), push(Buffer.from([0x10, 0x27])), push(Buffer.from([3])), push(parentField), push(Buffer.from([7])), push(Buffer.from('brc-20'))],
      [Buffer.from('{}')],
    );
    const second = envelope([push(Buffer.from([11])), push(Buffer.from(parentTxid, 'hex').reverse())], null);
    const parsed = parseInscriptions([
      witnessFor(Buffer.concat([pubkey, OP_CHECKSIG, first])),
      undefined,
      witnessFor(Buffer.concat([pubkey, OP_CHECKSIG, second])),
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].pointer).toBe(10000n);
    expect(parsed[0].parents).toEqual([`${parentTxid}i2`]);
    expect(parsed[0].metaprotocol).toBe('brc-20');
    expect(parsed[1].input).toBe(2);
    expect(parsed[1].delegate).toBe(`${parentTxid}i0`);
    expect(parsed[1].body).toBeNull();
  });

  it('flags unknown even tags and handles an annex', () => {
    const script = Buffer.concat([pubkey, OP_CHECKSIG, envelope([push(Buffer.from([22])), push(Buffer.from('x'))], [Buffer.from('a')])]);
    const w = witnessFor(script);
    w.push('50' + 'ff');
    const [ins] = parseInscriptions([w]);
    expect(ins.flags).toContain('unrecognized_even_field');
    expect(tapscriptFromWitness(w)?.toString('hex')).toBe(script.toString('hex'));
  });

  it('ignores scripts without an envelope and malformed scripts', () => {
    expect(parseInscriptions([witnessFor(Buffer.concat([pubkey, OP_CHECKSIG]))])).toEqual([]);
    expect(parseInscriptions([['00', '0063036f72644c']])).toEqual([]);
    // Unclosed envelope
    expect(parseInscriptions([witnessFor(Buffer.concat([OP_0, OP_IF, ORD, OP_0, push(Buffer.from('x'))]))])).toEqual([]);
  });

  it('decodes inscription id fields', () => {
    const txid = '0123456789abcdef'.repeat(4);
    expect(decodeInscriptionIdField(Buffer.from(txid, 'hex').reverse())).toBe(`${txid}i0`);
    expect(decodeInscriptionIdField(Buffer.concat([Buffer.from(txid, 'hex').reverse(), Buffer.from([0x00, 0x01])]))).toBe(`${txid}i256`);
    expect(decodeInscriptionIdField(Buffer.concat([Buffer.from(txid, 'hex').reverse(), Buffer.from([0x05, 0x00])]))).toBeNull();
  });

  it('classifies content types', () => {
    expect(contentKind('image/webp')).toBe('image');
    expect(contentKind('image/svg+xml')).toBe('svg');
    expect(contentKind('text/html;charset=utf-8')).toBe('html');
    expect(contentKind('application/json')).toBe('json');
    expect(contentKind('text/plain')).toBe('text');
    expect(contentKind(null)).toBe('other');
  });
});

function leb(n: bigint): number[] {
  const out: number[] = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    out.push(byte);
  } while (n > 0n);
  return out;
}

describe('runestones', () => {
  it('names runes like ord', () => {
    expect(runeName(0n)).toBe('A');
    expect(runeName(25n)).toBe('Z');
    expect(runeName(26n)).toBe('AA');
    expect(runeName(27n)).toBe('AB');
  });

  it('decodes an etching with terms and an edict', () => {
    // "BSTY" as a rune number: B=1,S=18,T=19,Y=24 -> bijective base 26
    let n = 0n;
    for (const ch of 'BSTY') n = n * 26n + BigInt(ch.charCodeAt(0) - 64);
    n -= 1n;
    const ints = [
      2n, 3n, // flags: etching + terms
      4n, n, // rune
      3n, 2n, // spacers: after 2nd letter
      1n, 2n, // divisibility
      5n, BigInt('B'.charCodeAt(0)), // symbol
      6n, 1000n, // premine
      10n, 500n, // amount per mint
      8n, 21000n, // cap
      22n, 1n, // pointer
      0n, 840000n, 1n, 25n, 1n, // body: one edict
    ];
    const payload = Buffer.from(ints.flatMap(leb));
    const script = Buffer.concat([Buffer.from([0x6a, 0x5d]), push(payload)]).toString('hex');
    const rs = decodeRunestone(['0014' + '11'.repeat(20), script, '5120' + '22'.repeat(32)])!;
    expect(rs.cenotaph).toBe(false);
    expect(rs.etching?.rune).toBe('BSTY');
    expect(rs.etching?.spacedRune).toBe('BS•TY');
    expect(rs.etching?.divisibility).toBe(2);
    expect(rs.etching?.premine).toBe('1000');
    expect(rs.etching?.terms?.amount).toBe('500');
    expect(rs.etching?.terms?.cap).toBe('21000');
    expect(rs.pointer).toBe(1);
    expect(rs.edicts).toEqual([{ id: '840000:1', amount: '25', output: 1 }]);
  });

  it('marks bad runestones as cenotaphs', () => {
    const script = Buffer.concat([Buffer.from([0x6a, 0x5d]), push(Buffer.from([...leb(30n), ...leb(1n)]))]).toString('hex');
    const rs = decodeRunestone([script])!;
    expect(rs.cenotaph).toBe(true);
    expect(rs.cenotaphReasons).toContain('unrecognized_even_tag');
    expect(decodeRunestone(['6a0401020304'])).toBeNull();
  });
});

describe('brc-20', () => {
  it('detects deploy and mint', () => {
    expect(detectBrc20('text/plain;charset=utf-8', Buffer.from('{"p":"brc-20","op":"deploy","tick":"bsty","max":"21000000","lim":"1000"}'))).toMatchObject({ op: 'deploy', tick: 'bsty', max: '21000000' });
    expect(detectBrc20('application/json', Buffer.from('{"p":"brc-20","op":"mint","tick":"BSTY","amt":"1000"}'))).toMatchObject({ op: 'mint', tick: 'bsty', amt: '1000' });
    expect(detectBrc20('text/plain', Buffer.from('{"p":"brc-20","op":"mint","tick":"bs","amt":"1"}'))).toBeNull();
    expect(detectBrc20('image/png', Buffer.from('{"p":"brc-20"}'))).toBeNull();
  });
});

describe('chain rules', () => {
  it('matches GetBlockSubsidy in GlobalBoost Core', () => {
    expect(blockSubsidy(0, 'main')).toBe(347 * COIN);
    expect(blockSubsidy(17290, 'main')).toBe(347 * COIN);
    expect(blockSubsidy(17291, 'main')).toBe(50 * COIN);
    expect(blockSubsidy(240000, 'main')).toBe(25 * COIN);
    expect(blockSubsidy(480000, 'main')).toBe(12.5 * COIN);
    expect(blockSubsidy(100, 'regtest')).toBe(347 * COIN);
    expect(blockSubsidy(150 * 64, 'regtest')).toBe(0);
  });

  it('assigns rarity', () => {
    expect(rarity(0, 0, 0, 'main')).toBe('mythic');
    expect(rarity(5, 10, 5, 'main')).toBe('common');
    expect(rarity(1, 10, 0, 'main')).toBe('uncommon');
    expect(rarity(1, 2016, 0, 'main')).toBe('rare');
    expect(rarity(1, 240000, 0, 'main')).toBe('epic');
  });
});

describe('script helpers', () => {
  it('renders asm', () => {
    const s = Buffer.concat([pubkey, OP_CHECKSIG, envelope([push(Buffer.from([1])), push(Buffer.from('text/plain'))], [Buffer.from('hi')])]);
    expect(scriptToAsm(s)).toContain('OP_CHECKSIG OP_0 OP_IF OP_PUSHBYTES_3 6f7264');
    expect(parseScript(Buffer.from('4c05aa', 'hex'))).toBeNull();
  });
});
