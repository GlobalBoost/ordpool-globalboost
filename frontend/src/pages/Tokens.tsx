import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Card, ErrorBox, Loading, Badge, TimeAgo, KV, Hash, Pager } from '../components/ui';
import { InscriptionGrid } from '../components/Inscription';
import { useApi, useTitle } from '../lib/hooks';
import type { InscriptionCard } from '../lib/api';
import { num } from '../lib/format';

interface Brc20Token {
  tick: string;
  deploy: { id: string; number: number; max: string; lim: string | null; dec: string } | null;
  mintInscriptions: number;
  transferInscriptions: number;
  firstHeight: number;
}

interface RunestoneRow {
  txid: string;
  height: number;
  time: number;
  cenotaph: boolean;
  rune: string | null;
  spacedRune: string | null;
  symbol: string | null;
  isEtching: boolean;
  runestone: any;
}

export function Tokens() {
  useTitle('Tokens');
  const [tab, setTab] = useState<'brc20' | 'runes'>('brc20');
  const [page, setPage] = useState(0);
  const brc = useApi<Brc20Token[]>(tab === 'brc20' ? '/brc20?limit=100' : null);
  const runes = useApi<RunestoneRow[]>(tab === 'runes' ? `/runestones?limit=50&page=${page}` : null);
  return (
    <>
      <div className="page-head">
        <div className="title"><span className="eyebrow">Tokens</span><h1>BRC-20 and Runes on GlobalBoost</h1></div>
      </div>
      <div className="notice">Token data here is detected from inscriptions and runestones and shown as written on chain. Balances are not computed or validated, so always check a token with its issuer before trading.</div>
      <Card>
        <div className="tabs">
          <button className={tab === 'brc20' ? 'active' : ''} onClick={() => setTab('brc20')}>BRC-20</button>
          <button className={tab === 'runes' ? 'active' : ''} onClick={() => { setTab('runes'); setPage(0); }}>Runestones</button>
        </div>
        {tab === 'brc20' && (brc.error ? <ErrorBox error={brc.error} /> : !brc.data ? <Loading /> : brc.data.length === 0 ? <div className="center-msg">No BRC-20 inscriptions yet.</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Ticker</th><th>Deploy</th><th className="r">Max supply</th><th className="r">Mint limit</th><th className="r">Mint inscriptions</th><th className="r">Transfers</th></tr></thead>
              <tbody>
                {brc.data.map((t) => (
                  <tr key={t.tick}>
                    <td><Link to={`/tokens/brc20/${encodeURIComponent(t.tick)}`}><strong>{t.tick.toUpperCase()}</strong></Link></td>
                    <td>{t.deploy ? <Link to={`/inscription/${t.deploy.id}`}>#{t.deploy.number}</Link> : <Badge tone="amber">no deploy</Badge>}</td>
                    <td className="r mono">{t.deploy ? Number(t.deploy.max).toLocaleString() : '–'}</td>
                    <td className="r mono">{t.deploy?.lim ? Number(t.deploy.lim).toLocaleString() : '–'}</td>
                    <td className="r">{num(t.mintInscriptions)}</td>
                    <td className="r">{num(t.transferInscriptions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {tab === 'runes' && (runes.error ? <ErrorBox error={runes.error} /> : !runes.data ? <Loading /> : runes.data.length === 0 ? <div className="center-msg">No runestones yet.</div> : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Rune</th><th>Kind</th><th>Transaction</th><th className="r">Block</th><th className="r">When</th></tr></thead>
                <tbody>
                  {runes.data.map((r) => (
                    <tr key={r.txid}>
                      <td>{r.spacedRune ? <Link to={`/rune/${r.rune}`}><strong>{r.spacedRune}</strong> {r.symbol}</Link> : r.runestone.mint ? <span className="mono">mint {r.runestone.mint}</span> : <span className="dim">transfer</span>}</td>
                      <td>{r.cenotaph ? <Badge tone="red">cenotaph</Badge> : r.isEtching ? <Badge tone="purple">etching</Badge> : r.runestone.mint ? <Badge tone="green">mint</Badge> : <Badge>edicts</Badge>}</td>
                      <td><Hash value={r.txid} to={`/tx/${r.txid}`} shorten={8} copy={false} /></td>
                      <td className="r"><Link to={`/block/${r.height}`}>{r.height.toLocaleString()}</Link></td>
                      <td className="r muted"><TimeAgo time={r.time} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} hasNext={runes.data.length === 50} onPage={setPage} />
          </>
        ))}
      </Card>
    </>
  );
}

export function Brc20Token() {
  const { tick = '' } = useParams();
  useTitle(`BRC-20 ${tick.toUpperCase()}`);
  const { data, error } = useApi<InscriptionCard[]>(`/brc20/${encodeURIComponent(tick)}?limit=200`);
  return (
    <Card title={<>BRC-20 <span className="red">{tick.toUpperCase()}</span></>} more={<Link to="/tokens">All tokens ›</Link>}>
      {error ? <ErrorBox error={error} /> : !data ? <Loading /> : <InscriptionGrid items={data} />}
    </Card>
  );
}

export function RunePage() {
  const { name = '' } = useParams();
  const { data, error } = useApi<{ rune: string; spacedRune: string; symbol: string | null; etchingTx: string; height: number; id: string; time: number; cenotaph: boolean; runestone: any }>(`/rune/${encodeURIComponent(name)}`);
  useTitle(`Rune ${name}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Card><Loading /></Card>;
  const e = data.runestone.etching ?? {};
  return (
    <>
      <div className="page-head">
        <div className="title"><span className="eyebrow">Rune</span><h1>{data.spacedRune} {data.symbol}</h1></div>
      </div>
      <Card title="Etching">
        <KV rows={[
          ['Rune id', <span key="i" className="mono">{data.id}</span>],
          ['Etched in', <span key="t"><Link to={`/block/${data.height}`}>block {data.height.toLocaleString()}</Link> · <TimeAgo time={data.time} /></span>],
          ['Transaction', <Hash key="tx" value={data.etchingTx} to={`/tx/${data.etchingTx}`} shorten={10} />],
          ['Divisibility', e.divisibility ?? 0],
          ['Premine', e.premine ?? '0'],
          ['Mint amount', e.terms?.amount ?? '–'],
          ['Mint cap', e.terms?.cap ?? '–'],
          ['Turbo', e.turbo ? 'yes' : 'no'],
          ['Status', data.cenotaph ? <Badge key="s" tone="red">cenotaph (burned)</Badge> : <Badge key="s" tone="green">valid etching</Badge>],
        ]} />
      </Card>
    </>
  );
}
