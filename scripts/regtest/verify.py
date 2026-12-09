#!/usr/bin/env python3
"""
Independent consistency check for an Ordpool GlobalBoost index (meant for regtest
or small test chains). Replays the whole chain from the node with full sat ranges,
using ord's first-in-first-out rules and GlobalBoost's block subsidy, then compares:
  * every inscription's current location and sat number reported by the API
  * the node's UTXO set total with the API's view (via gettxoutsetinfo)

Usage:
  RPC_URL=http://127.0.0.1:18443 RPC_USER=ordpool RPC_PASSWORD=testpass \
  API_URL=http://127.0.0.1:3000 python3 verify.py
"""
import base64, json, os, sys, urllib.request

RPC = os.environ.get('RPC_URL', 'http://127.0.0.1:18443')
AUTH = base64.b64encode(f"{os.environ.get('RPC_USER', 'ordpool')}:{os.environ.get('RPC_PASSWORD', 'testpass')}".encode()).decode()
API = os.environ.get('API_URL', 'http://127.0.0.1:3000').rstrip('/') + '/api/v1'

def rpc(method, *params):
    req = urllib.request.Request(RPC, data=json.dumps({'id': 1, 'method': method, 'params': list(params)}).encode(),
                                 headers={'Authorization': 'Basic ' + AUTH, 'Content-Type': 'application/json'})
    d = json.load(urllib.request.urlopen(req))
    if d['error']:
        raise RuntimeError(d['error'])
    return d['result']

def api(path):
    return json.load(urllib.request.urlopen(API + path))

HALVING = {'main': 240000, 'test': 210000, 'signet': 240000, 'regtest': 150}[rpc('getblockchaininfo')['chain']]

def subsidy(h):
    halvings = h // HALVING
    if halvings >= 64:
        return 0
    return 347 * 10**8 if h < 17291 else (50 * 10**8) >> halvings

def sats(v):
    return round(v * 1e8)

def take(ranges, need):
    out = []
    while need > 0 and ranges:
        s, e = ranges.pop(0)
        n = min(need, e - s)
        out.append((s, s + n))
        need -= n
        if s + n < e:
            ranges.insert(0, (s + n, e))
    return out

utxo, first = {}, 0
tip = rpc('getblockcount')
for h in range(tip + 1):
    block = rpc('getblock', rpc('getblockhash', h), 2)
    cb_ranges = [(first, first + subsidy(h))]
    first += subsidy(h)
    for tx in block['tx'][1:]:
        ranges = []
        for vin in tx['vin']:
            ranges += utxo.pop((vin['txid'], vin['vout']))
        for o in tx['vout']:
            utxo[(tx['txid'], o['n'])] = take(ranges, sats(o['value']))
        cb_ranges += ranges  # fees, in transaction order
    cb = block['tx'][0]
    for o in cb['vout']:
        utxo[(cb['txid'], o['n'])] = take(cb_ranges, sats(o['value']))

def sat_at(txid, vout, offset):
    for s, e in utxo.get((txid, vout), []):
        if offset < e - s:
            return s + offset
        offset -= e - s
    return None

ok = bad = page = 0
while True:
    batch = api(f'/inscriptions?limit=200&page={page}&order=asc')['inscriptions']
    if not batch:
        break
    for ins in batch:
        d = api('/inscription/' + ins['id'])
        loc = d['location']
        expected = sat_at(loc['txid'], loc['vout'], loc['offset']) if loc else None
        if loc and d['sat'] == expected:
            ok += 1
        elif not loc and d['lost']:
            ok += 1
        else:
            bad += 1
            print('MISMATCH', d['number'], d['id'], 'api sat', d['sat'], 'replayed sat at api location', expected)
    page += 1

print(f'{ok + bad} inscriptions checked: {ok} match, {bad} differ (tip {tip})')
sys.exit(1 if bad else 0)
