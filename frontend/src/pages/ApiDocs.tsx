import { Link } from 'react-router-dom';
import { Card } from '../components/ui';
import { useTitle } from '../lib/hooks';
import { API_BASE } from '../lib/api';

const base = API_BASE || (typeof location !== 'undefined' ? location.origin : '');

const GROUPS: [string, [string, string][]][] = [
  ['Network', [
    ['/api/v1/status', 'Node and indexer status (heights, sync progress).'],
    ['/api/v1/stats', 'Difficulty, hashrate, supply, halving, Taproot status, counts, last 24 h.'],
    ['/api/v1/charts/:metric?period=1m|3m|6m|1y|3y|all', 'Daily series: hashrate, difficulty, tx-count, fees, fee-rate, inscriptions, block-size, block-weight, block-time.'],
    ['/api/v1/richlist?limit=100', 'Addresses with the largest balances.'],
  ]],
  ['Blocks', [
    ['/api/v1/blocks?before=:height&limit=15', 'Latest blocks, newest first.'],
    ['/api/v1/blocks/tip', 'Height, hash and time of the last indexed block.'],
    ['/api/v1/block/:heightOrHash', 'Block header, size, fees, fee span, miner tag, first sat.'],
    ['/api/v1/block/:heightOrHash/txs?page=0&limit=25', 'Transactions with inputs, outputs and inscriptions.'],
    ['/api/v1/block/:heightOrHash/txids', 'All transaction ids in block order.'],
    ['/api/v1/block/:height/inscriptions', 'Inscriptions created in the block.'],
  ]],
  ['Transactions', [
    ['/api/v1/tx/:txid', 'Full transaction: prevouts, witness, scripts, envelopes, runestone, spends.'],
    ['/api/v1/tx/:txid/hex', 'Raw transaction hex.'],
    ['/api/v1/tx/:txid/outspends', 'Which transaction spent each output.'],
  ]],
  ['Addresses (P2PKH, P2SH, P2WPKH, P2WSH, P2TR, P2PK)', [
    ['/api/v1/address/:address', 'Balance, totals, tx count, UTXO count, unconfirmed change.'],
    ['/api/v1/address/:address/txs?before=:height-:index&limit=25', 'History, newest first, plus unconfirmed transactions.'],
    ['/api/v1/address/:address/utxo?page=0&limit=50', 'Unspent outputs with the inscriptions they hold.'],
    ['/api/v1/address/:address/inscriptions?page=0', 'Inscriptions owned by the address.'],
  ]],
  ['Mempool and fees', [
    ['/api/v1/mempool', 'Summary, projected blocks, fee histogram, recommended fees.'],
    ['/api/v1/mempool/recent', 'Ten most recent unconfirmed transactions.'],
    ['/api/v1/mempool/blocks', 'Projected blocks only.'],
    ['/api/v1/fees/recommended', 'Recommended fee rates in sat/vB.'],
  ]],
  ['Inscriptions and sats', [
    ['/api/v1/inscriptions?kind=image&brc20=1&order=desc&page=0&limit=48', 'Gallery listing with filters.'],
    ['/api/v1/inscriptions/latest?limit=12', 'Newest inscriptions.'],
    ['/api/v1/inscription/:idOrNumber', 'Details, owner, satpoint, sat and rarity, parents, children.'],
    ['/api/v1/inscription/:id/transfers', 'Genesis and every transfer.'],
    ['/api/v1/sat/:sat', 'Block, offset, rarity and inscriptions of a sat.'],
    ['/content/:id', 'Raw content (sandboxed, immutable cache).'],
    ['/preview/:id', 'Safe HTML preview page for embedding.'],
  ]],
  ['Tokens', [
    ['/api/v1/brc20', 'BRC-20 tickers with deploy and mint inscription counts (not validated).'],
    ['/api/v1/brc20/:tick', 'Inscriptions for one ticker.'],
    ['/api/v1/runestones?etchings=1', 'Decoded runestones, newest first.'],
    ['/api/v1/rune/:name', 'Etching details of a rune.'],
  ]],
  ['Search and recursion', [
    ['/api/v1/search?q=', 'Resolves a txid, block, address, inscription id or #number, sat, or rune.'],
    ['/r/blockheight · /r/blockhash · /r/blockhash/:height · /r/blocktime', 'Recursive endpoints for inscriptions (ord compatible).'],
    ['/r/inscription/:id · /r/metadata/:id · /r/children/:id · /r/sat/:sat', 'Recursive inscription data.'],
  ]],
];

export function ApiDocs() {
  useTitle('API');
  return (
    <>
      <div className="page-head"><div className="title"><span className="eyebrow">Developers</span><h1>REST API</h1></div></div>
      <Card>
        <p style={{ marginTop: 0 }}>All endpoints are public, read-only and return JSON. Amounts are in sats (1 BSTY = 100,000,000 sats); times are Unix seconds. Live updates are pushed over a WebSocket at <code>/api/v1/ws</code> (messages of type <code>blocks</code> and <code>mempool</code>).</p>
        <pre className="code">{`curl ${base}/api/v1/blocks/tip
curl ${base}/api/v1/address/<address>/utxo
curl ${base}/api/v1/inscription/0`}</pre>
      </Card>
      {GROUPS.map(([title, eps]) => (
        <Card key={title} title={title}>
          {eps.map(([path, desc]) => (
            <div className="endpoint" key={path}>
              <span className="method">GET</span>
              <div>
                <code className="break">{path}</code>
                <div className="small muted">{desc}</div>
              </div>
            </div>
          ))}
        </Card>
      ))}
      <p className="small dim">Looking for something else? <Link to="/">Back to the explorer</Link>.</p>
    </>
  );
}
