'use client'

// Sales Report, summed up for a period (user, 2026-12-19): Agent Wise (every agent against the DIDs they sent sales on),
// and DID Wise for managers or Line Wise for directors and admins. Each shows the sales sent and how many were approved.

import { useCallback, useEffect, useState } from 'react'
import { Role, fullName } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterSearch, FilterDate, FilterButton, FilterCount, SecondaryButton, DownloadIcon } from '@/components/ui/PageChrome'
import { makeXLSX } from '@/components/accounting/shared'
import { P } from '@/lib/palette'
import { useAuth } from '@/contexts/AuthContext'
import { apiGet, errMsg } from '@/lib/api'
import { periodDates, fmtDay, type PeriodKey } from '@/lib/format'
import { isFinalApprover } from '@/lib/roles'
import { useVerticals } from '@/lib/verticals'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { PERIODS, SOURCES, useReportLists } from './reportLists'

type By = 'agent' | 'did' | 'line'
type Row = { key: string; name: string; vertical?: string | null; sent: number; approved: number; dids?: Record<string, [number, number]> }
type Summary = { dids: string[]; rows: Row[]; total?: Row }

const TITLE: Record<By, string> = { agent: 'Agent Wise Report', did: 'DID Wise Report', line: 'Line Wise Report' }
const FIRST: Record<By, string> = { agent: 'Agent', did: 'DID', line: 'Line' }
const GREEN = '#15803D'
/** A soft colour for each DID: its cells, then its headings and total. Told apart by colour and a white gap, not lines (user, 2026-12-19). */
const TINTS = [['#EAF3FD', '#CFE3FA'], ['#EAF7ED', '#CBEBD3'], ['#F3EDFD', '#E0D3FA'], ['#FEF1E4', '#FCDDC0'], ['#FDECF2', '#F9D0DE'], ['#E5F6F6', '#C3E9EA'], ['#F2F8DC', '#DFEDB0'], ['#EFF2F6', '#D8DFE8']]
const TOTAL_TINT = ['#FEF3D3', '#FBE3A6'], GAP = '2px solid #fff'
const foot: React.CSSProperties = { padding: '8px 4px', fontSize: 12.5, fontWeight: 900, fontFamily: "'Aptos', sans-serif", background: '#FEF6E0', borderTop: '2px solid #F2AC18', whiteSpace: 'nowrap', textAlign: 'center' }
const count = (n: number, color: string) => <span style={{ fontWeight: n ? 700 : 400, color: n ? color : '#AAB6C4' }}>{n}</span>

export default function SalesSummaryPage({ by }: { by: By }) {
  const { user } = useAuth()
  const canSeeCompany = isFinalApprover(user)
  const { verticals } = useVerticals()
  const { agents, dids, companies, owners } = useReportLists(!!user && user.role !== Role.AGENT, canSeeCompany)
  const base = { source: '', verticalType: '', agentId: '', did: '', companyId: '', companyName: '', ...periodDates('week')! }
  const [period, setPeriod]   = useState<PeriodKey>('week')
  const [filters, setFilters] = useState(base)
  const [search, setSearch]   = useState('')   // on the rows already here, so it shows as you type
  const [data, setData]       = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [error, setError]     = useState('')

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try { setData(await apiGet<Summary>('/reports/summary', { by, ...filters })) }
    catch (e) { if (!silent) setError(errMsg(e, 'Failed to load the report.')) }
    finally { if (!silent) setLoading(false) }
  }, [by, filters])
  useEffect(() => { fetchData() }, [fetchData])
  useAutoRefresh(() => fetchData(true), { sales: true })

  const setF = (name: keyof typeof base, value: string) => setFilters(p => ({ ...p, [name]: value }))
  const pickPeriod = (p: PeriodKey) => { setPeriod(p); const d = periodDates(p); if (d) setFilters(f => ({ ...f, ...d })) }
  const dirty = search || period !== 'week' || filters.source || filters.verticalType || filters.agentId || filters.did || filters.companyId || filters.companyName

  const find = search.trim().toLowerCase(), rows = (data?.rows ?? []).filter(r => `${r.name} ${r.vertical ?? ''}`.toLowerCase().includes(find)), cols = data?.dids ?? []
  // Agent Wise: a fronter's sale is on two rows, so its total comes counted once; a search totals the rows it shows
  const sum = (get: (r: Row) => number) => (data?.total && !find ? get(data.total) : rows.reduce((t, r) => t + get(r), 0))
  const of = (r: Row, did: string, i: 0 | 1) => r.dids?.[did]?.[i] ?? 0

  // By its place among all DIDs, so a DID keeps its colour whatever the period or filter
  const tint = (did: string) => { const i = dids.findIndex(d => d.didCode === did); return TINTS[(i < 0 ? dids.length + cols.indexOf(did) : i) % TINTS.length] }
  /** A Sent and Approved pair of columns; with a tint, narrow and coloured under its DID. */
  const pair = (key: string, sent: (r: Row) => number, approved: (r: Row) => number, t?: string[]): Column<Row>[] => {
    const heading = (color: string): React.CSSProperties | undefined => t && { padding: '5px 4px', fontSize: 10.5, letterSpacing: '0.03em', background: t[1], color }
    const cell = t && { padding: '6px 4px', background: t[0] }
    return [
      { key: `${key}:sent`, label: 'Sent', width: t ? 52 : 130, align: 'center', headerStyle: t && { ...heading(P.navy), borderLeft: GAP }, cellStyle: cell && { ...cell, borderLeft: GAP }, render: r => count(sent(r), P.navy) },
      { key: `${key}:approved`, label: 'Approved', width: t ? 70 : 130, align: 'center', headerStyle: heading('#166534'), cellStyle: cell, render: r => count(approved(r), GREEN) },
    ]
  }
  // On a wide Agent Wise report the names stay in view while the DIDs scroll
  const pinned: React.CSSProperties = by === 'agent' ? { position: 'sticky', left: 0, zIndex: 2, background: 'inherit' } : {}
  const columns: Column<Row>[] = [
    { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
    { key: 'name', label: FIRST[by], width: by === 'agent' ? 170 : 260, headerStyle: pinned, cellStyle: pinned, render: r => <span title={r.name} style={{ fontWeight: 700, color: P.navy }}>{r.name}</span> },
    ...(by === 'agent' ? [] : [{ key: 'vertical', label: 'Vertical', width: 170, align: 'center' as const, render: (r: Row) => r.vertical ?? 'N/A' }]),
    ...cols.flatMap(d => pair(d, r => of(r, d, 0), r => of(r, d, 1), tint(d))),
    ...pair('total', r => r.sent, r => r.approved, by === 'agent' ? TOTAL_TINT : undefined),
  ]
  const groups = by === 'agent' ? [{ label: '', span: 2 }, ...[...cols, 'Total'].map(label => ({ label, span: 2, style: { borderLeft: GAP, fontSize: 13 } }))] : undefined
  const totals = [...cols.flatMap(d => [sum(r => of(r, d, 0)), sum(r => of(r, d, 1))]), sum(r => r.sent), sum(r => r.approved)]

  const exportXlsx = async () => {
    setExporting(true)
    try {
      const agent = agents.find(a => a.id === filters.agentId)
      const shown = [filters.source && SOURCES.find(s => s.value === filters.source)?.label, agent && fullName(agent), filters.verticalType, filters.did, owners.find(o => o[0] === filters.companyId)?.[1], filters.companyName, search.trim() && `"${search.trim()}"`].filter(Boolean)
      await makeXLSX({
        filename: `${TITLE[by]} ${filters.dateFrom || 'start'} to ${filters.dateTo || 'today'}.xlsx`, sheetName: TITLE[by], title: TITLE[by],
        subtitle: `${filters.dateFrom ? fmtDay(filters.dateFrom) : 'From the start'} to ${filters.dateTo ? fmtDay(filters.dateTo) : 'today'}${shown.length ? `, filtered: ${shown.join(', ')}` : ''}`,
        headers: ['#', FIRST[by], ...(by === 'agent' ? [] : ['Vertical']), ...cols.flatMap(d => [`${d} Sent`, `${d} Approved`]), 'Total Sent', 'Total Approved'],
        rows: rows.map((r, i) => [i + 1, r.name, ...(by === 'agent' ? [] : [r.vertical ?? 'N/A']), ...cols.flatMap(d => [of(r, d, 0), of(r, d, 1)]), r.sent, r.approved]),
        footerRow: ['', 'Total', ...(by === 'agent' ? [] : ['']), ...totals], moneyCols: [],
        colWidths: [6, 28, ...(by === 'agent' ? [] : [20]), ...totals.map((_, i) => (i % 2 ? 15 : 12))],
      })
    } catch (e) { setError(errMsg(e, 'Export failed. Please try again.')) } finally { setExporting(false) }
  }

  return (
    <>
      {error && <Toast message={error} type="error" onClose={() => setError('')} />}
      <PageShell>
        <PageHeader title={TITLE[by]} actions={<SecondaryButton onClick={exportXlsx} disabled={exporting || !rows.length}><DownloadIcon /> {exporting ? 'Exporting' : 'Export Excel'}</SecondaryButton>} />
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
                {by !== 'agent' && <td style={foot} />}
                {totals.map((n, i) => <td key={i} style={{ ...foot, color: i % 2 ? GREEN : P.navy, ...(by === 'agent' ? { background: (cols[i >> 1] ? tint(cols[i >> 1]) : TOTAL_TINT)[1], borderLeft: i % 2 ? undefined : GAP } : {}) }}>{n}</td>)}
              </tr>
            </tfoot>
          )} />
        <p style={{ margin: '8px 2px 0', fontSize: 11.5, color: P.textMuted }}>Sent: every sale submitted in the period. Approved: approved by the manager or final approved.{by === 'agent' && " A fronter's sale shows for the fronter and for the verifier who completed it; the Total counts it once."}</p>
      </PageShell>
    </>
  )
}
