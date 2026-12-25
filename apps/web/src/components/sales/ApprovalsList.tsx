'use client'

// Sales Approval, List View (user, 2026-12-25): the Sales Dashboard's cards, one filter bar and a table, with no side panel.
// The cards count the sales inside the filters, so a card and the rows it lists always agree. A row opens the sale.

import { useCallback, useEffect, useState } from 'react'
import { CustomerStatus, fullName } from '@crm/shared'
import { useAuth } from '@/contexts/AuthContext'
import { useLayout } from '@/components/layout/AppLayout'
import DataTable, { type Column } from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import PeriodSelect from '@/components/ui/PeriodSelect'
import { PageShell, PageTitle, StatCard, FilterBar, FilterSep, FilterSearch, FilterButton, FilterCount, Pager } from '@/components/ui/PageChrome'
import { PERIODS, useReportLists } from '@/components/reports/reportLists'
import { buildCols, cell } from '@/components/reports/saleColumns'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import type { SaleViewer } from '@/hooks/useSaleViewers'
import { apiGet } from '@/lib/api'
import { ALL_REJECTED, BY_AGENT, useUrlState } from '@/lib/drill'
import { periodDates, type PeriodKey } from '@/lib/format'
import { P } from '@/lib/palette'
import { isFinalApprover } from '@/lib/roles'
import { useVerticals } from '@/lib/verticals'
import type { Customer, Page } from '@/types'
import { AWAITING, EyeIcon, StagePills, STATUS_COLOR, VIEWED } from './saleUi'

const { PENDING, APPROVED, DISAPPROVED, FINAL_APPROVED, FINAL_DISAPPROVED, AGENT_REJECTED } = CustomerStatus
const WAITING = `${PENDING},${APPROVED}`
const STAGES = [
  { value: '', label: 'All Stages' }, { value: WAITING, label: 'All Waiting' },
  { value: PENDING, label: 'Manager Approval' }, { value: APPROVED, label: 'Final Approval' }, { value: FINAL_APPROVED, label: 'Final Approved' },
  { value: ALL_REJECTED, label: 'All Rejected' }, { value: BY_AGENT, label: 'Rejected by Agent' }, { value: DISAPPROVED, label: 'Rejected by Manager' }, { value: FINAL_DISAPPROVED, label: 'Final Rejected' },
]

export default function ApprovalsList({ viewSwitch, actions, onOpen, othersOn }: {
  viewSwitch: React.ReactNode; actions: React.ReactNode; onOpen: (c: Customer) => void; othersOn: (id: string) => SaleViewer[]
}) {
  const { user } = useAuth()
  const { sidebarCollapsed } = useLayout()
  const { verticals } = useVerticals()
  const final = isFinalApprover(user)
  const { agents, dids, companies, owners } = useReportLists(true, final)

  // Opens on the viewer's own queue, this week's sales (user, 2026-12-25). Names of its own in the address: the Default view keeps page, status, q and did there
  const base = { stage: final ? APPROVED : PENDING as string, find: '', period: 'week', dateFrom: '', dateTo: '', agentId: '', clientId: '', companyId: '', companyName: '', verticalType: '', listPage: '1' }
  const [f, setF] = useUrlState<Record<keyof typeof base, string>>(base)
  const { stage, find, period, listPage, ...rest } = f
  const page = Number(listPage) || 1
  const set = (v: Partial<typeof f>) => setF(p => ({ ...p, listPage: '1', ...v }))
  const [typed, setTyped] = useState(find)
  const [data, setData] = useState<Page<Customer> | null>(null)
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    // The period's dates as of now, so a list left open past midnight still shows today's sales
    const q = { ...rest, ...periodDates(period as PeriodKey), search: find }
    try {
      const [rows, n] = await Promise.all([apiGet<Page<Customer>>('/reports', { ...q, status: stage, page }), apiGet<Record<string, number>>('/reports/counts', q)])
      setData(rows); setCounts(n); setError('')
    } catch {
      if (!silent) setError('The sales could not be loaded. Please refresh.')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [JSON.stringify(f)]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true), { sales: true })

  // The search applies a moment after typing stops, not on every key
  useEffect(() => {
    const t = setTimeout(() => { if (typed.trim() !== find) set({ find: typed.trim() }) }, 350)
    return () => clearTimeout(t)
  }, [typed]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = (statuses: string) => (statuses ? statuses.split(',') : Object.keys(counts ?? {})).reduce((t, s) => t + (counts?.[s] ?? 0), 0)
  // A small figure on a card lists its own sales
  const line = (label: string, s: string) => ({ label, value: <span className="mv-drill" title="List these sales" onClick={e => { e.stopPropagation(); set({ stage: s }) }}>{n(s)}</span> })
  const cards = [
    { label: 'TOTAL SALES', color: P.navy, s: '', lines: [line('Waiting', WAITING), line('Decided', `${FINAL_APPROVED},${ALL_REJECTED}`)] },
    { label: 'MANAGER APPROVAL', color: P.gold, s: PENDING },
    { label: 'FINAL APPROVAL', color: P.teal, s: APPROVED },
    { label: 'FINAL APPROVED', color: P.forest, s: FINAL_APPROVED },
    { label: 'REJECTED', color: P.brick, s: ALL_REJECTED, lines: [line('By Agent', AGENT_REJECTED), line('By Manager', DISAPPROVED), line('By Director', FINAL_DISAPPROVED)] },
  ]

  const rows = data?.data ?? []
  // The rejection reason only when the stage shown can hold a rejected sale
  const hidden = ['recording', 'rateType', ...([PENDING, APPROVED, WAITING, FINAL_APPROVED].includes(stage) ? ['rejReason'] : [])]
  const columns: Column<Customer>[] = [
    { key: 'n', label: '#', width: 52, resizable: false, render: (_, i) => (page - 1) * (data?.perPage ?? 20) + i + 1 },
    ...buildCols(true, final).filter(c => !hidden.includes(c.key)).map(c => ({
      key: c.key, label: c.label, width: c.w,
      render: (row: Customer) => {
        const others = c.key === 'name' ? othersOn(row.id) : []
        return others.length
          ? <span title={`${others.map(o => o.fullName).join(', ')} ${others.length === 1 ? 'has' : 'have'} this sale open`} style={{ display: 'flex', alignItems: 'center', gap: 5, color: VIEWED }}><EyeIcon />{cell(c, row)}</span>
          : cell(c, row)
      },
    })),
  ]
  const shown = periodDates(period as PeriodKey) ?? f
  const all = (label: string) => ({ value: '', label })
  const dirty = Object.entries(f).some(([k, v]) => k !== 'listPage' && v !== base[k as keyof typeof base])

  return (
    <PageShell>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 14px', minHeight: 52, marginBottom: 8, paddingLeft: sidebarCollapsed ? 34 : 0 }}>
        <PageTitle>Sales Approval</PageTitle>
        {viewSwitch}
        {/* The Default view's pills (user, 2026-12-26), counting the sales inside the filters as the cards do */}
        <div style={{ marginLeft: 'auto' }}>
          <StagePills value={stage} onChange={s => set({ stage: s })} items={[
            { key: PENDING, label: 'Manager Approval', count: n(PENDING), color: STATUS_COLOR[PENDING] },
            { key: APPROVED, label: 'Final Approval', count: n(APPROVED), color: STATUS_COLOR[APPROVED] },
            { key: WAITING, label: 'All', count: n(WAITING), color: STATUS_COLOR[AWAITING] },
          ]} />
        </div>
        <div style={{ marginLeft: 'auto' }}>{actions}</div>
      </div>

      {error && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, padding: '8px 12px', fontSize: 12, color: '#991B1B', marginBottom: 10 }}>{error}</div>}

      <div className="grid grid-cols-2 xl:grid-cols-5" style={{ gap: 10, marginBottom: 10 }}>
        {cards.map(c => <StatCard key={c.label} label={c.label} color={c.color} value={n(c.s)} lines={c.lines} slim loading={!counts}
          on={stage === c.s} title="List these sales" onClick={() => set({ stage: c.s })} />)}
      </div>

      <FilterBar>
        <FilterSearch value={typed} onChange={setTyped} placeholder="Search name or phone..." width={210} />
        <FilterSep />
        <PeriodSelect value={period} dimValue="all" minWidth={130} options={[{ value: 'all', label: 'All Dates' }, ...PERIODS.map(p => ({ value: p.key, label: p.label }))]}
          onChange={v => set({ period: v, dateFrom: '', dateTo: '' })} from={shown.dateFrom} to={shown.dateTo} onDates={(dateFrom, dateTo) => set({ period: 'custom', dateFrom, dateTo })} />
        <FilterSep />
        <PillSelect value={stage} onChange={v => set({ stage: v })} dimValue="" minWidth={160} searchable={false} options={STAGES} />
        <PillSelect value={f.verticalType} onChange={v => set({ verticalType: v })} dimValue="" minWidth={130} searchable options={[all('All Verticals'), ...verticals.map(v => ({ value: v.name, label: v.name }))]} />
        <PillSelect value={f.agentId} onChange={v => set({ agentId: v })} dimValue="" minWidth={140} searchable options={[all('All Agents'), ...agents.map(a => ({ value: a.id, label: fullName(a) }))]} />
        <PillSelect value={f.clientId} onChange={v => set({ clientId: v })} dimValue="" minWidth={110} searchable options={[all('All DIDs'), ...dids.map(d => ({ value: d.id, label: d.didCode }))]} />
        {final && (<>
          <PillSelect value={f.companyId} onChange={v => set({ companyId: v })} dimValue="" minWidth={140} searchable options={[all('All Clients'), ...owners.map(([id, name]) => ({ value: id, label: name }))]} />
          <PillSelect value={f.companyName} onChange={v => set({ companyName: v })} dimValue="" minWidth={150} searchable options={[all('All Lines'), ...companies.map(c => ({ value: c, label: c }))]} />
        </>)}
        {dirty && <FilterButton onClick={() => { setTyped(''); setF(base) }}>Reset</FilterButton>}
        {data && <FilterCount>{data.total} {data.total === 1 ? 'sale' : 'sales'}</FilterCount>}
      </FilterBar>

      <DataTable<Customer> id={`approvals-list-${user?.role ?? ''}`} rows={rows} columns={columns} rowKey={c => c.id} loading={loading} skeletonRows={10}
        emptyText="No sales for the selected filters." onRowClick={onOpen} />
      {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="sales" onPage={p => set({ listPage: String(p) })} />}
    </PageShell>
  )
}
