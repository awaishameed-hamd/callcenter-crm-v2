'use client'

// Sales Report, summed up for a period (user, 2026-12-19): Agent Wise (every agent against the DIDs they sent sales on),
// and DID Wise for managers or Line Wise for directors and admins. Each shows the sales sent and how many were approved.
// Directors and admins may also see Agent Wise by line, and get the client and DID beside each line.

import { useCallback, useEffect, useState } from 'react'
import { Role, fullName } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { PageShell, PageHeader, HeadPills, FilterBar, FilterSep, FilterSearch, FilterDate, FilterButton, FilterCount } from '@/components/ui/PageChrome'
import { ExportBtn, makePDF, makeXLSX } from '@/components/accounting/shared'
import { P } from '@/lib/palette'
import { useAuth } from '@/contexts/AuthContext'
import { apiGet, errMsg } from '@/lib/api'
import { periodDates, fmtDay, type PeriodKey } from '@/lib/format'
import { isFinalApprover } from '@/lib/roles'
import { useVerticals } from '@/lib/verticals'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { PERIODS, SOURCES, useReportLists } from './reportLists'
import { ALL_APPROVED, ALL_SENT, SalesLink, salesUrl, useUrlParam, useUrlState } from '@/lib/drill'

type By = 'agent' | 'did' | 'line'
type Row = { key: string; name: string; vertical?: string | null; client?: string | null; codes?: string[]; sent: number; approved: number; dids?: Record<string, [number, number]> }
type Summary = { dids: string[]   // the column groups: DIDs, or lines
  rows: Row[]; total?: Row }

const TITLE: Record<By, string> = { agent: 'Agent Wise Report', did: 'DID Wise Report', line: 'Line Wise Report' }
const FIRST: Record<By, string> = { agent: 'Agent', did: 'DID', line: 'Line' }
const GREEN = '#15803D'
/** A soft colour for each DID, on its headings only: data rows have no fill (user, 2026-12-24). */
const TINTS = ['#CFE3FA', '#CBEBD3', '#E0D3FA', '#FCDDC0', '#F9D0DE', '#C3E9EA', '#DFEDB0', '#D8DFE8']
const TOTAL_TINT = '#FBE3A6', GAP = '2px solid #fff'
const foot: React.CSSProperties = { padding: '8px 4px', fontSize: 12.5, fontWeight: 900, fontFamily: "'Aptos', sans-serif", background: '#FEF6E0', borderTop: '2px solid #F2AC18', whiteSpace: 'nowrap', textAlign: 'center' }
const count = (n: number, color: string) => <span style={{ fontWeight: n ? 700 : 400, color: n ? color : '#AAB6C4' }}>{n}</span>

export default function SalesSummaryPage({ by }: { by: By }) {
  const { user } = useAuth()
  const canSeeCompany = isFinalApprover(user)
  const { verticals } = useVerticals()
  const { agents, dids, companies, owners } = useReportLists(!!user && user.role !== Role.AGENT, canSeeCompany)
  const base = { source: '', verticalType: '', agentId: '', did: '', companyId: '', companyName: '', ...periodDates('week')! }
  // In the address, so Back from the sales a count opened comes back to the report as it was left
  const [cols, setCols]       = useUrlParam<'did' | 'line'>('cols', 'did')   // Agent Wise, what its columns are
  const [period, setPeriod]   = useUrlParam<PeriodKey>('period', 'week')
  const [filters, setFilters] = useUrlState(base)
  const [search, setSearch]   = useUrlParam<string>('search', '')   // on the rows already here, so it shows as you type
  const [data, setData]       = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try { setData(await apiGet<Summary>('/reports/summary', { by, cols, ...filters })) }
    catch (e) { if (!silent) setError(errMsg(e, 'Failed to load the report.')) }
    finally { if (!silent) setLoading(false) }
  }, [by, cols, filters])
  useEffect(() => { fetchData() }, [fetchData])
  useAutoRefresh(() => fetchData(true), { sales: true })

  const setF = (name: keyof typeof base, value: string) => setFilters(p => ({ ...p, [name]: value }))
  const pickPeriod = (p: PeriodKey) => { setPeriod(p); const d = periodDates(p); if (d) setFilters(f => ({ ...f, ...d })) }
  const dirty = search || period !== 'week' || filters.source || filters.verticalType || filters.agentId || filters.did || filters.companyId || filters.companyName

  const find = search.trim().toLowerCase(), rows = (data?.rows ?? []).filter(r => `${r.client ?? ''} ${r.name} ${r.codes?.join(' ') ?? ''} ${r.vertical ?? ''}`.toLowerCase().includes(find)), heads = data?.dids ?? []
  // Agent Wise: a fronter's sale is on two rows, so its total comes counted once; a search totals the rows it shows
  const sum = (get: (r: Row) => number) => (data?.total && !find ? get(data.total) : rows.reduce((t, r) => t + get(r), 0))
  const of = (r: Row, did: string, i: 0 | 1) => r.dids?.[did]?.[i] ?? 0

  // By its place among all DIDs or lines, so each keeps its colour whatever the period or filter
  const known = cols === 'line' ? companies : dids.map(d => d.didCode)
  const tint = (head: string) => { const i = known.indexOf(head); return TINTS[(i < 0 ? known.length + heads.indexOf(head) : i) % TINTS.length] }
  /** The sales behind a count: this page's filters, plus the row's agent, DID or line and the column's DID or line. */
  const drill = (r: Row | null, head: string | null, approved: boolean) => salesUrl(user, {
    ...filters, period, status: approved ? ALL_APPROVED : ALL_SENT,
    ...(r ? { [by === 'agent' ? 'agentId' : by === 'did' ? 'did' : 'companyName']: r.key } : {}),
    ...(head ? { [by === 'agent' && cols === 'line' ? 'companyName' : 'did']: head } : {}),
  })
  const open = (n: number, content: React.ReactNode, r: Row | null, head: string | null, approved: boolean) =>
    [r?.key, head].some(k => k === 'No DID' || k === 'No line') ? content : <SalesLink n={n} href={drill(r, head, approved)}>{content}</SalesLink>
  /** A Sent and Approved pair of columns; with a tint, coloured and just wide enough for the DID or line name above. */
  const pair = (key: string, sent: (r: Row) => number, approved: (r: Row) => number, t = ''): Column<Row>[] => {
    const w = Math.max(122, key.length * 10 + 20), left = Math.round(w * 0.43), head = key === 'total' ? null : key
    const heading = (color: string): React.CSSProperties | undefined => (t ? { padding: '5px 4px', fontSize: 10.5, letterSpacing: '0.03em', background: t, color } : undefined)
    const cell = t ? { padding: '6px 4px' } : undefined
    return [
      { key: `${key}:sent`, label: 'Sent', width: t ? left : 130, align: 'center', headerStyle: t ? { ...heading(P.navy), borderLeft: GAP } : undefined, cellStyle: cell && { ...cell, borderLeft: GAP }, render: r => open(sent(r), count(sent(r), P.navy), r, head, false) },
      { key: `${key}:approved`, label: 'Approved', width: t ? w - left : 130, align: 'center', headerStyle: heading('#166534'), cellStyle: cell, render: r => open(approved(r), count(approved(r), GREEN), r, head, true) },
    ]
  }
  // On a wide Agent Wise report the names stay in view while the DIDs scroll
  const pinned: React.CSSProperties = by === 'agent' ? { position: 'sticky', left: 0, zIndex: 2, background: 'inherit' } : {}
  /** Who or what a row is, before its numbers; the exports have the same. */
  const info: { key: string; label: string; width: number; get: (r: Row) => string }[] = [
    ...(by === 'line' ? [{ key: 'client', label: 'Client', width: 190, get: (r: Row) => r.client ?? 'N/A' }] : []),
    { key: 'name', label: FIRST[by], width: by === 'agent' ? 170 : 260, get: r => r.name },
    ...(by === 'line' ? [{ key: 'did', label: 'DID', width: 120, get: (r: Row) => r.codes?.join(', ') || 'N/A' }] : []),
    ...(by === 'agent' ? [] : [{ key: 'vertical', label: 'Vertical', width: 160, get: (r: Row) => r.vertical ?? 'N/A' }]),
  ]
  const columns: Column<Row>[] = [
    { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
    ...info.map(({ key, label, width, get }): Column<Row> => (key === 'name' || key === 'client'
      ? { key, label, width, headerStyle: pinned, cellStyle: pinned, render: r => <span title={get(r)} style={key === 'name' ? { fontWeight: 700, color: P.navy } : undefined}>{get(r)}</span> }
      : { key, label, width, align: 'center', render: get })),
    ...heads.flatMap(d => pair(d, r => of(r, d, 0), r => of(r, d, 1), tint(d))),
    ...pair('total', r => r.sent, r => r.approved, by === 'agent' ? TOTAL_TINT : undefined),
  ]
  const groups = by === 'agent' ? [{ label: '', span: 2 }, ...[...heads, 'Total'].map((label, i) => ({ label, span: 2, tint: i < heads.length ? tint(label) : TOTAL_TINT, style: { borderLeft: GAP, fontSize: 13 } }))] : undefined
  const totals = [...heads.flatMap(d => [sum(r => of(r, d, 0)), sum(r => of(r, d, 1))]), sum(r => r.sent), sum(r => r.approved)]

  const title = TITLE[by] + (cols === 'line' ? ' by Line' : '')
  const exportAs = async (pdf: boolean) => {
    try {
      const agent = agents.find(a => a.id === filters.agentId)
      const shown = [filters.source && SOURCES.find(s => s.value === filters.source)?.label, agent && fullName(agent), filters.verticalType, filters.did, owners.find(o => o[0] === filters.companyId)?.[1], filters.companyName, search.trim() && `"${search.trim()}"`].filter(Boolean)
      const name = `${title} ${filters.dateFrom || 'start'} to ${filters.dateTo || 'today'}`
      const subtitle = `${filters.dateFrom ? fmtDay(filters.dateFrom) : 'From the start'} to ${filters.dateTo ? fmtDay(filters.dateTo) : 'today'}${shown.length ? `, filtered: ${shown.join(', ')}` : ''}`
      // The headings as on the screen: each DID or line over its own Sent and Approved
      const headers = ['#', ...info.map(c => c.label), ...totals.map((_, i) => (i % 2 ? 'Approved' : 'Sent'))]
      const body = rows.map((r, i) => [i + 1, ...info.map(c => c.get(r)), ...heads.flatMap(d => [of(r, d, 0), of(r, d, 1)]), r.sent, r.approved])
      const footerRow = ['', 'Total', ...info.slice(1).map(() => ''), ...totals]
      await (pdf
        ? makePDF({ title, subtitle, filename: `${name}.pdf`, orientation: by === 'agent' ? 'landscape' : 'portrait', wide: true, groups, body, footerRow, cols: headers.map((label, i) => ({ label, center: i > info.length })) })
        : makeXLSX({ title, subtitle, filename: `${name}.xlsx`, sheetName: title, groups, headers, rows: body, footerRow, moneyCols: [], colWidths: [6, ...info.map(c => Math.round(c.width / 7)), ...totals.map((_, i) => Math.max(11, Math.ceil((heads[i >> 1] ?? '').length * 0.65)))] }))
    } catch (e) { setError(errMsg(e, 'Export failed. Please try again.')) }
  }

  return (
    <>
      {error && <Toast message={error} type="error" onClose={() => setError('')} />}
      <PageShell>
        <PageHeader title={TITLE[by]} actions={<>
          {by === 'agent' && canSeeCompany && <HeadPills value={cols} onChange={setCols} options={[['did', 'By DID'], ['line', 'By Line']] as const} />}
          <ExportBtn head onPDF={() => exportAs(true)} onXLSX={() => exportAs(false)} disabled={!rows.length} />
        </>} />
        <FilterBar>
          <FilterSearch value={search} onChange={setSearch} placeholder={`Search ${by === 'did' ? 'DID' : FIRST[by].toLowerCase()}...`} width={210} />
          <FilterSep />
          <PillSelect value={period} onChange={v => pickPeriod(v as PeriodKey)} dimValue="week" minWidth={150} searchable={false} options={PERIODS.map(p => ({ value: p.key, label: p.label }))} />
          {period === 'custom' && (<>
            <FilterDate value={filters.dateFrom} onChange={v => setF('dateFrom', v)} title="From" />
            <FilterDate value={filters.dateTo} onChange={v => setF('dateTo', v)} title="To" />
          </>)}
          <FilterSep />
          <PillSelect value={filters.verticalType} onChange={v => setF('verticalType', v)} dimValue="" minWidth={130} searchable
            options={[{ value: '', label: 'All Verticals' }, ...verticals.map(v => ({ value: v.name, label: v.name }))]} />
          <PillSelect value={filters.source} onChange={v => setF('source', v)} dimValue="" minWidth={110} searchable={false} options={SOURCES} />
          <PillSelect value={filters.agentId} onChange={v => setF('agentId', v)} dimValue="" minWidth={140} searchable
            options={[{ value: '', label: 'All Agents' }, ...agents.map(a => ({ value: a.id, label: fullName(a) }))]} />
          <PillSelect value={filters.did} onChange={v => setF('did', v)} dimValue="" minWidth={110} searchable
            options={[{ value: '', label: 'All DIDs' }, ...dids.map(d => ({ value: d.didCode, label: d.didCode }))]} />
          {canSeeCompany && (<>
            <PillSelect value={filters.companyId} onChange={v => setF('companyId', v)} dimValue="" minWidth={140} searchable
              options={[{ value: '', label: 'All Clients' }, ...owners.map(([id, name]) => ({ value: id, label: name }))]} />
            <PillSelect value={filters.companyName} onChange={v => setF('companyName', v)} dimValue="" minWidth={150} searchable
              options={[{ value: '', label: 'All Lines' }, ...companies.map(c => ({ value: c, label: c }))]} />
          </>)}
          {dirty && <FilterButton onClick={() => { setFilters(base); setPeriod('week'); setSearch('') }}>Reset</FilterButton>}
          {data && <FilterCount>{rows.length} {FIRST[by]}{rows.length === 1 ? '' : 's'}</FilterCount>}
        </FilterBar>

        <DataTable<Row> id={`sales-${by}-wise`} rows={rows} loading={loading && !data} skeletonRows={10} rowKey={r => r.key} emptyText="Nothing to show for the selected filters."
          columns={columns} groups={groups} minWidth={by === 'agent' ? columns.reduce((t, c) => t + (c.width ?? 0), 0) : undefined}
          footer={rows.length > 0 && (
            <tfoot>
              <tr>
                <td style={foot} />
                <td style={{ ...foot, ...pinned, background: '#FEF6E0', textAlign: 'left', padding: '8px 12px', color: P.navy }}>Total</td>
                {info.slice(1).map(c => <td key={c.key} style={foot} />)}
                {totals.map((n, i) => <td key={i} style={{ ...foot, color: i % 2 ? GREEN : P.navy, ...(by === 'agent' ? { borderLeft: i % 2 ? undefined : GAP } : {}) }}>{open(n, n, null, heads[i >> 1] ?? null, i % 2 === 1)}</td>)}
              </tr>
            </tfoot>
          )} />
        <p style={{ margin: '8px 2px 0', fontSize: 11.5, color: P.textMuted }}>Sent: the sales submitted in the period, without the ones the agent rejected. Approved: approved by the manager or final approved.{by === 'agent' && " A fronter's sale shows for the fronter and for the verifier who completed it; the Total counts it once."}</p>
      </PageShell>
    </>
  )
}
