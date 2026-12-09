/**
 * Fills a GlobalBoost regtest node with test data for the explorer:
 * coins on all four address types, inscriptions of many content types
 * (image, SVG, text, JSON, HTML, Brotli-compressed HTML, BRC-20, delegate,
 * child with parent, metadata), an inscription transfer, an inscription lost
 * to fees, a runestone etching, and a few unconfirmed transactions.
 *
 * Usage (regtest only):
 *   RPC_URL=http://127.0.0.1:18443 RPC_USER=... RPC_PASSWORD=... WALLET=miner IMAGE=path/to/logo.png npx tsx seed.ts
 */
import * as bitcoin from 'bitcoinjs-lib';
import { ECPairFactory, type ECPairInterface } from 'ecpair';
import * as ecc from 'tiny-secp256k1';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';

bitcoin.initEccLib(ecc);
const ECPair = ECPairFactory(ecc);

const network: bitcoin.Network = {
  messagePrefix: '\x18GlobalBoost Signed Message:\n',
  bech32: 'gbrt',
  bip32: { public: 0x043587cf, private: 0x04358394 },
  pubKeyHash: 111,
  scriptHash: 196,
  wif: 239,
};

const RPC_URL = process.env.RPC_URL ?? 'http://127.0.0.1:18443';
const AUTH = Buffer.from(`${process.env.RPC_USER ?? 'ordpool'}:${process.env.RPC_PASSWORD ?? 'testpass'}`).toString('base64');
const WALLET = process.env.WALLET ?? 'miner';

async function rpc<T = any>(method: string, ...params: unknown[]): Promise<T> {
  const res = await fetch(`${RPC_URL}/wallet/${WALLET}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${AUTH}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }),
  });
  const json = (await res.json()) as { result: T; error: { message: string } | null };
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

// ---- Script building (explicit pushes, like ord writes them) ----
function push(data: Buffer): Buffer {
  if (data.length === 0) return Buffer.from([0x00]);
  if (data.length < 0x4c) return Buffer.concat([Buffer.from([data.length]), data]);
  if (data.length <= 0xff) return Buffer.concat([Buffer.from([0x4c, data.length]), data]);
  const len = Buffer.alloc(2);
  len.writeUInt16LE(data.length);
  return Buffer.concat([Buffer.from([0x4d]), len, data]);
}

function idField(id: string): Buffer {
  const [txid, index] = id.split('i');
  const out = [Buffer.from(txid, 'hex').reverse()];
  let n = Number(index);
  const idx: number[] = [];
  while (n > 0) {
    idx.push(n & 0xff);
    n >>= 8;
  }
  out.push(Buffer.from(idx));
  return Buffer.concat(out);
}

interface InscribeOpts {
  contentType?: string;
  body?: Buffer;
  encoding?: string;
  parent?: string;
  delegate?: string;
  metadata?: Buffer;
  metaprotocol?: string;
  pointer?: number;
  postage?: number;
}

function envelopeScript(xonly: Buffer, o: InscribeOpts): Buffer {
  const parts: Buffer[] = [push(xonly), Buffer.from([0xac]), Buffer.from([0x00, 0x63]), push(Buffer.from('ord'))];
  const field = (tag: number, value: Buffer) => parts.push(push(Buffer.from([tag])), push(value));
  if (o.contentType) field(1, Buffer.from(o.contentType));
  if (o.pointer !== undefined) {
    const b: number[] = [];
    let n = o.pointer;
    while (n > 0) {
      b.push(n & 0xff);
      n = Math.floor(n / 256);
    }
    field(2, Buffer.from(b));
  }
  if (o.parent) field(3, idField(o.parent));
  if (o.metadata) field(5, o.metadata);
  if (o.metaprotocol) field(7, Buffer.from(o.metaprotocol));
  if (o.encoding) field(9, Buffer.from(o.encoding));
  if (o.delegate) field(11, idField(o.delegate));
  if (o.body) {
    parts.push(Buffer.from([0x00]));
    for (let i = 0; i < o.body.length; i += 520) parts.push(push(o.body.subarray(i, i + 520)));
  }
  parts.push(Buffer.from([0x68]));
  return Buffer.concat(parts);
}

let minerAddress = '';
const mine = (n = 1) => rpc<string[]>('generatetoaddress', n, minerAddress);
const sats = (bsty: number) => Math.round(bsty * 1e8);
const bsty = (s: number) => Number((s / 1e8).toFixed(8));

async function voutTo(txid: string, address: string): Promise<{ vout: number; value: number; script: Buffer }> {
  const tx = await rpc<any>('getrawtransaction', txid, true);
  const o = tx.vout.find((x: any) => x.scriptPubKey.address === address);
  return { vout: o.n, value: sats(o.value), script: Buffer.from(o.scriptPubKey.hex, 'hex') };
}

/** Commit + reveal. The reveal pays the inscription to `dest` (a wallet address) with `postage` sats. */
async function inscribe(o: InscribeOpts, dest: string, mineIt = true): Promise<string> {
  const key: ECPairInterface = ECPair.makeRandom({ network });
  const xonly = Buffer.from(key.publicKey.subarray(1, 33));
  const script = envelopeScript(xonly, o);
  const leaf = { output: script };
  const p2tr = bitcoin.payments.p2tr({ internalPubkey: xonly, scriptTree: leaf, redeem: { output: script, redeemVersion: 0xc0 }, network });
  const postage = o.postage ?? 10_000;
  const fee = Math.ceil((script.length / 4 + 200) * 2) + 1000;
  const commitTxid = await rpc<string>('sendtoaddress', p2tr.address!, bsty(postage + fee));
  const commit = await voutTo(commitTxid, p2tr.address!);

  const psbt = new bitcoin.Psbt({ network });
  psbt.addInput({
    hash: commitTxid,
    index: commit.vout,
    witnessUtxo: { script: p2tr.output!, value: commit.value },
    tapLeafScript: [{ leafVersion: 0xc0, script, controlBlock: p2tr.witness![p2tr.witness!.length - 1] }],
  });
  psbt.addOutput({ address: dest, value: postage });
  psbt.signInput(0, key);
  psbt.finalizeInput(0);
  const reveal = psbt.extractTransaction(true);
  const revealTxid = await rpc<string>('sendrawtransaction', reveal.toHex());
  // Keep the wallet from spending inscribed coins by accident.
  await rpc('lockunspent', false, [{ txid: revealTxid, vout: 0 }]);
  if (mineIt) await mine(1);
  return `${revealTxid}i0`;
}

async function main() {
  const info = await rpc<any>('getblockchaininfo');
  if (info.chain !== 'regtest') throw new Error('This script only runs against regtest');
  // Load (or create) the wallet; a restarted node does not load it by itself.
  const loaded = await rpc<string[]>('listwallets');
  if (!loaded.includes(WALLET)) {
    try {
      await rpc('loadwallet', WALLET);
    } catch {
      await rpc('createwallet', WALLET);
    }
  }
  minerAddress = await rpc<string>('getnewaddress', 'miner', 'bech32');
  if ((await rpc<number>('getbalance')) < 100) await mine(110);

  // Coins on every address type the wallet makes.
  const addrs: Record<string, string> = {};
  for (const t of ['legacy', 'p2sh-segwit', 'bech32', 'bech32m']) {
    addrs[t] = await rpc<string>('getnewaddress', `test-${t}`, t);
    await rpc('sendtoaddress', addrs[t], 12.5);
  }
  await mine(1);
  // Spend from each so they have history in both directions.
  for (const t of Object.keys(addrs)) {
    const unspent = await rpc<any[]>('listunspent', 1, 9999999, [addrs[t]]);
    const u = unspent[0];
    const raw = await rpc<string>('createrawtransaction', [{ txid: u.txid, vout: u.vout }], [{ [minerAddress]: 2.0 }, { [addrs[t]]: Number((u.amount - 2.0 - 0.0005).toFixed(8)) }]);
    const signed = await rpc<any>('signrawtransactionwithwallet', raw);
    await rpc('sendrawtransaction', signed.hex);
  }
  await mine(1);

  const owner = await rpc<string>('getnewaddress', 'collector', 'bech32m');
  const logo = readFileSync(process.env.IMAGE ?? '../../frontend/public/logo-64.png');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#003180"/><circle cx="60" cy="60" r="38" fill="none" stroke="#E0041C" stroke-width="14"/><text x="60" y="70" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="28" fill="#fff">BSTY</text></svg>`;
  const html = `<!doctype html><html><body style="margin:0;background:#003180;color:#fff;font:bold 24px sans-serif;display:flex;align-items:center;justify-content:center;height:100vh"><div id="h">GlobalBoost</div><script>fetch('/r/blockheight').then(r=>r.json()).then(h=>{document.getElementById('h').textContent='GlobalBoost block '+h})</script></body></html>`;

  const ids: Record<string, string> = {};
  ids.image = await inscribe({ contentType: 'image/png', body: logo }, owner);
  ids.svg = await inscribe({ contentType: 'image/svg+xml', body: Buffer.from(svg) }, owner);
  ids.text = await inscribe({ contentType: 'text/plain;charset=utf-8', body: Buffer.from('Ownership · Liberty · Privacy') }, addrs['bech32m']);
  ids.json = await inscribe({ contentType: 'application/json', body: Buffer.from(JSON.stringify({ name: 'GlobalBoost', ticker: 'BSTY', since: 2014 })) }, owner);
  ids.html = await inscribe({ contentType: 'text/html;charset=utf-8', body: Buffer.from(html) }, owner);
  ids.htmlBr = await inscribe({ contentType: 'text/html;charset=utf-8', encoding: 'br', body: zlib.brotliCompressSync(Buffer.from(html.replace('GlobalBoost', 'Compressed GlobalBoost'))) }, owner);
  ids.deploy = await inscribe({ contentType: 'text/plain;charset=utf-8', body: Buffer.from('{"p":"brc-20","op":"deploy","tick":"bsty","max":"21000000","lim":"1000"}') }, owner);
  ids.mint = await inscribe({ contentType: 'text/plain;charset=utf-8', body: Buffer.from('{"p":"brc-20","op":"mint","tick":"bsty","amt":"1000"}') }, owner);
  ids.delegate = await inscribe({ delegate: ids.image }, owner);
  // CBOR {"name": "BSTY child"}
  const cbor = Buffer.concat([Buffer.from([0xa1, 0x64]), Buffer.from('name'), Buffer.from([0x6a]), Buffer.from('BSTY child')]);
  ids.child = await inscribe({ contentType: 'text/plain;charset=utf-8', body: Buffer.from('I am a child inscription'), parent: ids.image, metadata: cbor, metaprotocol: 'test' }, owner);

  // Transfer: send the text inscription from the bech32m test address to a legacy address.
  const legacyOwner = await rpc<string>('getnewaddress', 'legacy-owner', 'legacy');
  const textReveal = ids.text.split('i')[0];
  await rpc('lockunspent', true, [{ txid: textReveal, vout: 0 }]);
  const funded = await rpc<any>('fundrawtransaction',
    await rpc<string>('createrawtransaction', [{ txid: textReveal, vout: 0 }], [{ [legacyOwner]: 0.0001 }]),
    { add_inputs: true, changePosition: 1, fee_rate: 3 });
  const transfer = await rpc<any>('signrawtransactionwithwallet', funded.hex);
  const transferTxid = await rpc<string>('sendrawtransaction', transfer.hex);
  await rpc('lockunspent', false, [{ txid: transferTxid, vout: 0 }]);
  await mine(1);

  // Lose the JSON inscription to fees: put it after a bigger input and pay out less than that input.
  const jsonReveal = ids.json.split('i')[0];
  await rpc('lockunspent', true, [{ txid: jsonReveal, vout: 0 }]);
  const big = (await rpc<any[]>('listunspent', 1)).find((u) => u.amount >= 1 && !u.address?.startsWith('gbrt1p'));
  const burnRaw = await rpc<string>('createrawtransaction',
    [{ txid: big.txid, vout: big.vout }, { txid: jsonReveal, vout: 0 }],
    [{ [minerAddress]: Number((big.amount - 0.001).toFixed(8)) }]);
  const burn = await rpc<any>('signrawtransactionwithwallet', burnRaw);
  const burnTxid = await rpc<string>('sendrawtransaction', burn.hex);
  const burnBlock = await mine(1);

  // Runestone etching from a key we control.
  const key = ECPair.makeRandom({ network });
  const p2wpkh = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(key.publicKey), network });
  const fundTxid = await rpc<string>('sendtoaddress', p2wpkh.address!, 0.01);
  const fund = await voutTo(fundTxid, p2wpkh.address!);
  const leb = (n: bigint) => {
    const out: number[] = [];
    do {
      let b = Number(n & 0x7fn);
      n >>= 7n;
      if (n > 0n) b |= 0x80;
      out.push(b);
    } while (n > 0n);
    return out;
  };
  let rune = 0n;
  for (const ch of 'GLOBALBOOSTRUNE') rune = rune * 26n + BigInt(ch.charCodeAt(0) - 64);
  rune -= 1n;
  const ints = [2n, 3n, 4n, rune, 3n, 1n << 10n, 1n, 2n, 5n, 0x26a1n, 6n, 1_000_000n, 10n, 1000n, 8n, 21_000n, 22n, 1n];
  const payload = Buffer.from(ints.flatMap(leb));
  const runeScript = Buffer.concat([Buffer.from([0x6a, 0x5d]), push(payload)]);
  const runeTx = new bitcoin.Psbt({ network });
  runeTx.addInput({ hash: fundTxid, index: fund.vout, witnessUtxo: { script: fund.script, value: fund.value } });
  runeTx.addOutput({ script: runeScript, value: 0 });
  runeTx.addOutput({ address: await rpc<string>('getnewaddress', 'rune', 'bech32m'), value: fund.value - 2000 });
  runeTx.signInput(0, key);
  runeTx.finalizeAllInputs();
  const runeTxid = await rpc<string>('sendrawtransaction', runeTx.extractTransaction().toHex());
  await mine(1);

  // Leave some activity unconfirmed for the mempool views.
  for (let i = 0; i < 6; i++) {
    await rpc('settxfee', [0.00001, 0.00003, 0.0001, 0.0002, 0.0005, 0.001][i]);
    await rpc('sendtoaddress', Object.values(addrs)[i % 4], 0.5 + i);
  }
  await rpc('settxfee', 0);
  ids.unconfirmed = await inscribe({ contentType: 'text/plain;charset=utf-8', body: Buffer.from('Waiting in the mempool') }, owner, false);

  console.log(JSON.stringify({ addresses: { ...addrs, owner, legacyOwner }, inscriptions: ids, transferTxid, burnTxid, burnBlock: burnBlock[0], runeTxid }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
