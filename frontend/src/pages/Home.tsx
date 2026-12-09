import { Link } from 'react-router-dom';
import { BlockStrip } from '../components/BlockStrip';
import { FeeCards } from '../components/FeeCards';
import { SearchBar } from '../components/SearchBar';
import { InscriptionGrid } from '../components/Inscription';
import { Card, Stat, TimeAgo, Amount, FeeRate, Hash, Loading } from '../components/ui';
import { useLive } from '../lib/live';
import { useApi, useTitle } from '../lib/hooks';
import type { InscriptionCard } from '../lib/api';
import { bsty, bytes, compact, difficulty, duration, hashrate, num, vbytes } from '../lib/format';
import type { Stats } from './Stats';

export function Home() {
  useTitle(null);
  const { blocks, mempool, recent, blockTick } = useLive();
  const stats = useApi<Stats>('/stats', [blockTick]);
  const latest = useApi<InscriptionCard[]>('/inscriptions/latest?limit=12', [blockTick]);
  const s = stats.data;

  return (
    <>
      <section className="hero">
        <div>
          <span className="badge red" style={{ marginBottom: 10 }}>BSTY · Ordinals · Runes</span>
          <h1>The GlobalBoost block explorer with inscriptions built in</h1>
          <p>Blocks, transactions, addresses of every type, the live mempool, and every inscription ever written to the GlobalBoost chain.</p>
          <div className="hero-search"><SearchBar big /></div>
        </div>
        <Card title="Transaction fees" more={<Link to="/mempool">Mempool ›</Link>}>
          <FeeCards fees={mempool?.recommended} />
          <div className="row small muted" style={{ marginTop: 12 }}>
            <span>{num(mempool?.count)} unconfirmed txs</span>
            <span>·</span>
            <span>{mempool ? vbytes(mempool.vsize) : '–'}</span>
            <span className="spacer" />
            <span>min {mempool ? mempool.minFeeRate : '–'} sat/vB</span>
          </div>
        </Card>
      </section>

      <BlockStrip />

      <div className="grid grid-4">
        <Stat label="Block height" value={s?.indexedHeight?.toLocaleString() ?? '–'} sub={blocks[0] ? <TimeAgo time={blocks[0].time} /> : null} />
        <Stat label="Difficulty" value={difficulty(s?.difficulty)} sub={s?.avgBlockTime ? `avg block ${duration(s.avgBlockTime)}` : null} />
        <Stat label="Network hashrate" value={hashrate(s?.networkHashps)} sub="yescrypt · estimated" />
        <Stat label="Inscriptions" value={num(s?.counts.inscriptions)} sub={s?.last24h ? `${num(s.last24h.inscriptions)} in the last 24 h` : null} />
        <Stat label="Supply issued" value={<>{bsty(s?.issuedSupply ?? null, { decimals: 0 })} <span className="dim small">BSTY</span></>} sub={s?.currentSubsidy !== undefined ? `block reward ${bsty(s.currentSubsidy)} BSTY` : null} />
        <Stat label="Next halving" value={s?.nextHalving ? `${compact(s.nextHalving.blocksLeft, 1)} blocks` : '–'} sub={s?.nextHalving ? `at height ${s.nextHalving.height.toLocaleString()}` : null} />
        <Stat label="Transactions (24 h)" value={num(s?.last24h?.txs)} sub={s?.last24h ? `fees ${bsty(s.last24h.fees)} BSTY` : null} />
        <Stat label="Taproot" value={s?.taprootActive === null || s?.taprootActive === undefined ? '–' : s.taprootActive ? 'Active' : 'Not active'} sub={s?.taprootActive === false ? 'inscriptions need Taproot' : 'enables inscriptions'} />
      </div>

      <div className="grid grid-2">
        <Card title="Latest inscriptions" more={<Link to="/inscriptions">View all ›</Link>}>
          {latest.loading && !latest.data ? <Loading /> : <InscriptionGrid items={latest.data ?? []} small />}
        </Card>
        <div className="grid" style={{ alignContent: 'start' }}>
          <Card title="Latest blocks" more={<Link to="/blocks">View all ›</Link>}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Height</th><th>Mined</th><th className="r">Txs</th><th className="r">Size</th><th className="r">◈</th></tr>
                </thead>
                <tbody>
                  {blocks.slice(0, 6).map((b) => (
                    <tr key={b.hash}>
                      <td><Link to={`/block/${b.height}`}>{b.height.toLocaleString()}</Link></td>
                      <td className="muted"><TimeAgo time={b.time} /></td>
                      <td className="r">{b.txCount.toLocaleString()}</td>
                      <td className="r">{bytes(b.size)}</td>
                      <td className="r">{b.inscriptionCount || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Recent transactions" more={<Link to="/mempool">Mempool ›</Link>}>
            {recent.length === 0 ? (
              <div className="center-msg">No unconfirmed transactions right now.</div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Transaction</th><th className="r">Amount</th><th className="r">Fee rate</th></tr>
                  </thead>
                  <tbody>
                    {recent.slice(0, 6).map((t) => (
                      <tr key={t.txid}>
                        <td>
                          <Hash value={t.txid} to={`/tx/${t.txid}`} shorten={8} copy={false} /> {t.inscriptions > 0 && <span className="badge red">◈</span>}
                        </td>
                        <td className="r"><Amount sats={t.value} /></td>
                        <td className="r"><FeeRate rate={t.effectiveFeeRate} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
