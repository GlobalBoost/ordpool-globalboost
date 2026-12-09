import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { Card, ErrorBox, Hash, KV, Loading, Pager, Badge, Amount, TimeAgo, AddressLink } from '../components/ui';
import { InscriptionGrid, InscriptionMedia, Brc20Badge } from '../components/Inscription';
import { useApi, useTitle } from '../lib/hooks';
import { useLive } from '../lib/live';
import { contentUrl, type Brc20, type ContentKind, type InscriptionCard } from '../lib/api';
import { bytes, dateTime, num } from '../lib/format';

const FILTERS: [string, string][] = [
  ['', 'All'],
  ['image', 'Images'],
  ['svg', 'SVG'],
  ['html', 'HTML'],
  ['text', 'Text'],
  ['json', 'JSON'],
  ['video', 'Video'],
  ['audio', 'Audio'],
  ['other', 'Other'],
];

export function Inscriptions() {
  useTitle('Inscriptions');
  const { blockTick } = useLive();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') ?? '';
  const brc20 = params.get('brc20') === '1';
  const order = params.get('order') === 'asc' ? 'asc' : 'desc';
  const page = Number(params.get('page') ?? 0);
  const q = new URLSearchParams({ page: String(page), limit: '48', order });
  if (kind) q.set('kind', kind);
  if (brc20) q.set('brc20', '1');
  const { data, error, loading } = useApi<{ total: number; inscriptions: InscriptionCard[] }>(`/inscriptions?${q}`, [page === 0 ? blockTick : 0]);
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) v === null || v === '' ? p.delete(k) : p.set(k, v);
    if (!('page' in next)) p.delete('page');
    setParams(p);
  };

  return (
    <Card title={<>Inscriptions {data && <span className="muted small">{num(data.total)}</span>}</>}>
      <div className="row" style={{ marginBottom: 16 }}>
        <div className="chips">
          {FILTERS.map(([k, label]) => (
            <button key={k} className={`chip ${kind === k && !brc20 ? 'active' : ''}`} onClick={() => set({ kind: k, brc20: null })}>{label}</button>
          ))}
          <button className={`chip ${brc20 ? 'active' : ''}`} onClick={() => set({ brc20: brc20 ? null : '1', kind: null })}>BRC-20</button>
        </div>
        <span className="spacer" />
        <button className="chip" onClick={() => set({ order: order === 'desc' ? 'asc' : null })}>{order === 'desc' ? 'Newest first' : 'Oldest first'}</button>
      </div>
      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading lines={6} /> : <InscriptionGrid items={data?.inscriptions ?? []} />}
      {data && data.total > 48 && <Pager page={page} total={data.total} perPage={48} hasNext={(page + 1) * 48 < data.total} onPage={(p) => set({ page: String(p) })} />}
    </Card>
  );
}

interface InscriptionDetail {
  id: string;
  number: number;
  contentType: string | null;
  contentEncoding: string | null;
  contentLength: number;
  kind: ContentKind;
  contentAvailable: boolean;
  contentTruncated: boolean;
  genesis: { txid: string; height: number; time: number; fee: number; input: number };
  location: { txid: string; vout: number; offset: number; satpoint: string } | null;
  lost: boolean;
  address: string | null;
  outputValue: number | null;
  sat: number | null;
  satInfo: { sat: number; height: number; offset: number; decimal: string; rarity: string; percentile: string } | null;
  metaprotocol: string | null;
  metadataHex: string | null;
  parents: { id: string; number: number | null }[];
  children: { id: string; number: number }[];
  delegate: string | null;
  pointer: string | null;
  rune: string | null;
  flags: string[];
  brc20: Brc20 | null;
  transferCount: number;
  confirmations: number | null;
  previous: string | null;
  next: string | null;
}

interface Transfer {
  kind: 'genesis' | 'transfer';
  txid: string | null;
  height: number;
  time: number;
  satpoint: string | null;
  address: string | null;
  value: number | null;
  lost: boolean;
}

const RARITY_TONE: Record<string, 'green' | 'navy' | 'amber' | 'purple' | 'red' | ''> = {
  uncommon: 'green', rare: 'navy', epic: 'purple', legendary: 'amber', mythic: 'red', common: '',
};

export function InscriptionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { blockTick } = useLive();
  const { data: d, error } = useApi<InscriptionDetail>(`/inscription/${id}`, [blockTick]);
  const transfers = useApi<Transfer[]>(d ? `/inscription/${d.id}/transfers` : null, [blockTick]);
  useTitle(d ? `Inscription #${d.number.toLocaleString()}` : 'Inscription');

  if (error) return <ErrorBox error={error} />;
  if (!d) return <Card><Loading lines={8} /></Card>;

  return (
    <>
      <div className="page-head">
        <div className="title">
          <span className="eyebrow">Inscription</span>
          <h1>#{d.number.toLocaleString()}</h1>
          <div className="row">
            {d.brc20 && <Brc20Badge op={d.brc20} />}
            {d.metaprotocol && <Badge tone="purple">{d.metaprotocol}</Badge>}
            {d.satInfo && d.satInfo.rarity !== 'common' && <Badge tone={RARITY_TONE[d.satInfo.rarity]}>{d.satInfo.rarity} sat</Badge>}
            {d.lost && <Badge tone="red">lost to fees</Badge>}
            {d.delegate && <Badge tone="navy">delegate</Badge>}
            {d.children.length > 0 && <Badge tone="green">{d.children.length} children</Badge>}
          </div>
        </div>
        <div className="nav-arrows">
          <button className="btn sm" disabled={!d.previous} onClick={() => navigate(`/inscription/${d.previous}`)}>‹ #{(d.number - 1).toLocaleString()}</button>
          <button className="btn sm" disabled={!d.next} onClick={() => navigate(`/inscription/${d.next}`)}>#{(d.number + 1).toLocaleString()} ›</button>
        </div>
      </div>

      <div className="grid grid-2">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ins-viewer">
            {d.contentAvailable ? <InscriptionMedia id={d.id} kind={d.kind} mode="full" /> : <div className="center-msg">{d.contentTruncated ? 'Content too large to store in this explorer.' : 'This inscription has no content.'}</div>}
          </div>
          <div className="row small">
            <a className="btn sm" href={contentUrl(d.id)} target="_blank" rel="noopener">Open content</a>
            <span className="muted">{d.contentType ?? 'no content type'}{d.contentEncoding ? ` · ${d.contentEncoding}` : ''} · {bytes(d.contentLength)}</span>
          </div>
        </div>
        <Card title="Details">
          <KV rows={[
            ['Id', <Hash key="id" value={d.id} shorten={10} />],
            ['Owner', d.address ? <AddressLink key="o" address={d.address} shorten={12} /> : d.lost ? 'nobody (lost)' : '–'],
            ['Output value', <Amount key="v" sats={d.outputValue} />],
            ['Location', d.location ? <Link key="l" to={`/tx/${d.location.txid}`} className="mono">{d.location.txid.slice(0, 10)}…:{d.location.vout}:{d.location.offset}</Link> : '–'],
            ['Sat', d.sat !== null ? <Link key="s" to={`/sat/${d.sat}`} className="mono">{d.sat.toLocaleString()}</Link> : <span key="s" className="dim">not computed yet</span>],
            ['Sat (decimal)', d.satInfo ? <span key="sd" className="mono">{d.satInfo.decimal}</span> : '–'],
            ['Created', <span key="c">{dateTime(d.genesis.time)} (<TimeAgo time={d.genesis.time} />)</span>],
            ['Genesis block', <Link key="gb" to={`/block/${d.genesis.height}`}>{d.genesis.height.toLocaleString()}</Link>],
            ['Genesis transaction', <Hash key="gt" value={d.genesis.txid} to={`/tx/${d.genesis.txid}`} shorten={10} />],
            ['Genesis fee', <Amount key="gf" sats={d.genesis.fee} />],
            ['Transfers', num(d.transferCount)],
            ...(d.parents.length ? [['Parents', <span key="p" className="row" style={{ justifyContent: 'flex-end' }}>{d.parents.map((p) => <Link key={p.id} to={`/inscription/${p.id}`} className="badge navy">{p.number !== null ? `#${p.number}` : p.id.slice(0, 8)}</Link>)}</span>] as [string, React.ReactNode]] : []),
            ...(d.delegate ? [['Delegate', <Link key="dl" to={`/inscription/${d.delegate}`} className="mono">{d.delegate.slice(0, 12)}…</Link>] as [string, React.ReactNode]] : []),
            ...(d.pointer ? [['Pointer', d.pointer] as [string, React.ReactNode]] : []),
            ...(d.rune ? [['Rune', d.rune] as [string, React.ReactNode]] : []),
            ...(d.metadataHex ? [['Metadata (CBOR)', <span key="m" className="mono break small">{d.metadataHex.slice(0, 120)}{d.metadataHex.length > 120 ? '…' : ''}</span>] as [string, React.ReactNode]] : []),
          ]} />
        </Card>
      </div>

      {d.children.length > 0 && (
        <Card title={`Children (${d.children.length})`}>
          <div className="row">{d.children.map((c) => <Link key={c.id} to={`/inscription/${c.id}`} className="badge green">#{c.number}</Link>)}</div>
        </Card>
      )}

      <Card title="History">
        {!transfers.data ? <Loading /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Event</th><th>Block</th><th>Transaction</th><th>To</th><th className="r">When</th></tr></thead>
              <tbody>
                {transfers.data.map((t, i) => (
                  <tr key={i}>
                    <td>{t.kind === 'genesis' ? <Badge tone="red">inscribed</Badge> : t.lost ? <Badge tone="amber">lost</Badge> : <Badge>transferred</Badge>}</td>
                    <td><Link to={`/block/${t.height}`}>{t.height.toLocaleString()}</Link></td>
                    <td>{t.satpoint ? <Link to={`/tx/${t.satpoint.split(':')[0]}`} className="mono">{t.satpoint.slice(0, 12)}…</Link> : '–'}</td>
                    <td>{t.address ? <AddressLink address={t.address} shorten={10} /> : <span className="dim">fees</span>}</td>
                    <td className="r muted"><TimeAgo time={t.time} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

export function SatPage() {
  const { sat = '' } = useParams();
  const { data, error } = useApi<{ sat: number; height: number; offset: number; decimal: string; rarity: string; blockHash: string; blockTime: number; percentile: string; inscriptions: { id: string; number: number }[] }>(`/sat/${sat}`);
  useTitle(`Sat ${sat}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Card><Loading /></Card>;
  return (
    <>
      <div className="page-head">
        <div className="title">
          <span className="eyebrow">Sat</span>
          <h1 className="mono">{data.sat.toLocaleString()}</h1>
          <div className="row"><Badge tone={RARITY_TONE[data.rarity]}>{data.rarity}</Badge></div>
        </div>
      </div>
      <Card title="Ordinal details">
        <KV rows={[
          ['Decimal', <span key="d" className="mono">{data.decimal}</span>],
          ['Mined in block', <Link key="b" to={`/block/${data.height}`}>{data.height.toLocaleString()}</Link>],
          ['Offset in block subsidy', data.offset.toLocaleString()],
          ['Mined', dateTime(data.blockTime)],
          ['Percentile of issued supply', data.percentile],
          ['Inscriptions on this sat', data.inscriptions.length ? <span key="i">{data.inscriptions.map((i) => <Link key={i.id} to={`/inscription/${i.id}`} className="badge red" style={{ marginLeft: 4 }}>#{i.number}</Link>)}</span> : 'none known'],
        ]} />
        <p className="small dim" style={{ marginBottom: 0 }}>Sat numbers follow ord&apos;s first-in-first-out rules with GlobalBoost&apos;s block subsidy (347 BSTY per block until height 17,291, then 50 BSTY halving every 240,000 blocks).</p>
      </Card>
    </>
  );
}
