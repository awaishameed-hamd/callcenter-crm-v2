'use client'

// Performance for management (user, 2026-12-18): every agent's target, sales and status for the day, week, month,
// 15 days or a custom range. A row opens that agent's own Performance screen. The CPA to CPL number is set here, from the current month on.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiGet, apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { fmtDay } from '@/lib/format'
import { isFinalApprover } from '@/lib/roles'
import { useAuth } from '@/contexts/AuthContext'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import DataTable from '@/components/ui/DataTable'
import { ExportBtn, makePDF, makeXLSX } from '@/components/accounting/shared'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterSearch, FilterCount, PrimaryButton, SecondaryButton, HEAD_BTN, CARD_LABEL, CARD_VALUE } from '@/components/ui/PageChrome'
import { Modal, iStyle, labelStyle } from '@/components/admin/userFormUi'
import PerformanceView, { F, PeriodPills, Progress, STATUS, StatusChip, StatusNote, num, periodOf, rangeOf, type AgentRow, type Period, type Status, type View } from './PerformanceView'
import { useKept, SalesLink, salesUrl, ALL_APPROVED, ALL_REJECTED } from '@/lib/drill'
import Link from 'next/link'

interface Team { cpaToCpl: number; rows: AgentRow[] }
type Row = AgentRow & { p: Period }
const campaignOf = (r: Row) => [r.agent.department, r.agent.agentType].filter(Boolean).join(', ')
const JUDGED: Status[] = ['EXCELLENT', 'GOOD', 'MODERATE', 'POOR']

export default function TeamPerformancePage() {
  const { user } = useAuth()
  const [view, setView]         = useKept<View>('view', { key: 'month' })
  const { from, to } = rangeOf(view)
  const [campaign, setCampaign] = useKept('campaign', '')
  const [status, setStatus]     = useKept('status', '')
  const [order, setOrder]       = useKept('order', 'staff')
  const [search, setSearch]     = useKept('q', '')
  const [d, setD]               = useState<Team | null>(null)
  const [open, setOpen]         = useState<{ id: string; targets?: boolean } | null>(null)   // targets: straight to their Targets screen
  const [rate, setRate]         = useState<string | null>(null)   // the CPA to CPL popup, while it is open
  const [saving, setSaving]     = useState(false)
  const [toast, setToast]       = useState<{ message: string; type: 'success' | 'error' } | null>(null)

  const load = useCallback(() => apiGet<Team>('/performance', { from, to }).then(setD)
    .catch(e => setToast({ message: errMsg(e, 'Could not load the performance.'), type: 'error' })), [from, to])
  useEffect(() => { load() }, [load])
  useAutoRefresh(load, { sales: true })

  const all: Row[] = useMemo(() => (d?.rows ?? []).map(r => ({ ...r, p: periodOf(r.periods, view) })), [d, view])
  const campaigns = [...new Set(all.map(r => r.agent.department).filter((x): x is string => !!x))]
  const team = all.filter(r => (!campaign || r.agent.department === campaign) && `${r.agent.userCode} ${r.agent.name}`.toLowerCase().includes(search.trim().toLowerCase()))
  const rows = team.filter(r => !status || r.p.status === status)
  // Those without a target stay last either way
  if (order !== 'staff') rows.sort((a, b) => Number(!a.p.target) - Number(!b.p.target) || (b.p.pct - a.p.pct || b.p.achieved - a.p.achieved) * (order === 'best' ? 1 : -1))
  const sum = (k: 'target' | 'due' | 'submitted' | 'approved' | 'pending' | 'rejected' | 'achieved', list = rows) => list.reduce((t, r) => t + r.p[k], 0)
  const aimed = (list: Row[]) => list.filter(r => r.p.target > 0)   // the team's percent leaves out those without a target
  // The sales behind a figure, submitted in the chosen days, as the figures count them
  const span = all[0]?.p, sales = (q: Record<string, string>) => salesUrl(user, { dateFrom: span?.from, dateTo: span?.to, ...q })

  const totals = [sum('target'), sum('due'), sum('submitted'), sum('approved'), sum('pending'), sum('rejected'), sum('achieved')]
  const totalPct = sum('due') ? `${Math.round((sum('achieved', aimed(rows)) / sum('due')) * 100)}%` : ''

  /** The employees and the order on the screen, for the chosen days. */
  const exportAs = async (pdf: boolean) => {
    if (!d || !span) return
    try {
      const title = 'Performance Report', filename = `${title} ${span.from} to ${span.to}`
      const shown = [campaign, status && STATUS[status as Status].label, search.trim() && `"${search.trim()}"`].filter(Boolean)
      const subtitle = `${span.from === span.to ? fmtDay(span.from) : `${fmtDay(span.from)} to ${fmtDay(span.to)}`}, 1 CPA = ${num(d.cpaToCpl)} CPL${shown.length ? `, filtered: ${shown.join(', ')}` : ''}`
      const n = (v: number) => Math.round(v * 10) / 10
      const headers = ['#', 'ID', 'Employee', 'Campaign', 'Target CPL', 'Due by Now', 'Submitted', 'Approved', 'Pending', 'Rejected', 'CPL Done', 'Achieved', 'Status']
      const body = rows.map((r, i) => {
        const { p } = r, none = p.status === 'NONE'
        return [i + 1, r.agent.userCode, r.agent.name, campaignOf(r), none ? '' : n(p.target), none ? '' : n(p.due), p.submitted, p.approved, p.pending, p.rejected, n(p.achieved), p.due > 0 ? `${p.pct}%` : '', STATUS[p.status].label]
      })
      const footerRow = ['', 'Total', '', '', ...totals.map(n), totalPct, '']
      await (pdf
        ? makePDF({ title, subtitle, filename: `${filename}.pdf`, orientation: 'landscape', wide: true, body, footerRow, cols: headers.map((label, i) => ({ label, center: i !== 2 })) })
        : makeXLSX({ title, subtitle, filename: `${filename}.xlsx`, sheetName: title, headers, rows: body, footerRow, moneyCols: [], colWidths: [6, 10, 26, 22, 12, 13, 12, 12, 11, 11, 11, 11, 14] }))
    } catch (e) { setToast({ message: errMsg(e, 'Export failed. Please try again.'), type: 'error' }) }
  }

  const saveRate = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiPut('/performance/rate', { cpaToCpl: rate })
      setRate(null)
      setToast({ message: 'Saved. It counts from this month on.', type: 'success' })
      load()
    } catch (err) {
      setToast({ message: errMsg(err, 'Could not save.'), type: 'error' })
    } finally { setSaving(false) }
  }

  if (open) return <PerformanceView agentId={open.id} toTargets={open.targets} start={view} onBack={() => { setOpen(null); if (open.targets) load() }} />

  const totalTd: React.CSSProperties = { padding: '8px 12px', fontSize: 12, fontWeight: 700, color: P.navy, textAlign: 'center', background: '#F1F6F8', borderTop: `1px solid ${P.border}`, fontFamily: F }
  return (
    <PageShell>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {rate !== null && (
        <Modal title="CPA to CPL" width={420} onClose={() => setRate(null)}>
          <form onSubmit={saveRate} style={{ padding: '20px 28px' }}>
            <label style={labelStyle} htmlFor="cpa-rate">1 CPA counts as (CPL)</label>
            <input id="cpa-rate" type="number" min={1} max={1000} step="any" required autoFocus value={rate} onChange={e => setRate(e.target.value)} style={iStyle} />
            <p style={{ margin: '8px 0 18px', fontSize: 12, color: P.textMuted }}>Counts from this month on. Earlier months keep the number they had.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <SecondaryButton onClick={() => setRate(null)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={saving}>{saving ? 'Saving' : 'Save'}</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}

      <PageHeader title="Performance" actions={<>
        {d && (isFinalApprover(user) && view.key !== 'custom'
          ? (
            <button type="button" title="Change how many CPL one CPA counts as" onClick={() => setRate(String(d.cpaToCpl))}
              style={{ ...HEAD_BTN, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, cursor: 'pointer', fontFamily: F }}>
              1 CPA = {num(d.cpaToCpl)} CPL <span style={{ color: P.teal, marginLeft: 6 }}>Change</span>
            </button>
          )
          : <span style={{ fontSize: 11.5, color: P.textMuted }}>1 CPA = {num(d.cpaToCpl)} CPL</span>)}
        <PeriodPills view={view} onChange={setView} />
      </>} />

      <div className="grid grid-cols-2 lg:grid-cols-5" style={{ gap: 10, marginBottom: 10 }}>
        <Link prefetch={false} href={sales({ status: ALL_APPROVED })} title="Open the approved sales" style={{ display: 'block', background: P.fillNavy, border: `1px solid ${P.navy}26`, borderRadius: 8, padding: 14, color: 'inherit', textDecoration: 'none' }}>
          <div style={CARD_LABEL}>Team Against Target</div>
          <div style={{ ...CARD_VALUE, color: P.navy }}>{num(sum('achieved', aimed(team)))}<span style={{ fontSize: 13, fontWeight: 500, color: P.textMuted }}> / {num(sum('due', team))} due by now</span></div>
        </Link>
        {JUDGED.map(s => {
          const on = status === s
          return (
            <button key={s} type="button" aria-pressed={on} title={on ? 'Show everyone' : `Show only ${STATUS[s].label}`} onClick={() => setStatus(on ? '' : s)}
              style={{ background: STATUS[s].fill, border: `1px solid ${on ? STATUS[s].ink : `${STATUS[s].ink}26`}`, borderRadius: 8, padding: 14, textAlign: 'left', cursor: 'pointer', fontFamily: F }}>
              <div style={CARD_LABEL}>{STATUS[s].label}</div>
              <div style={{ ...CARD_VALUE, color: STATUS[s].ink }}>{team.filter(r => r.p.status === s).length}</div>
            </button>
          )
        })}
      </div>

      <FilterBar>
        <PillSelect value={campaign} onChange={setCampaign} dimValue="" options={[{ value: '', label: 'All Campaigns' }, ...campaigns.map(c => ({ value: c, label: c }))]} />
        <PillSelect value={status} onChange={setStatus} dimValue="" searchable={false} options={[{ value: '', label: 'All Statuses' }, ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))]} />
        <PillSelect value={order} onChange={setOrder} dimValue="staff" options={[{ value: 'staff', label: 'By Employee ID' }, { value: 'best', label: 'Best First' }, { value: 'low', label: 'Lowest First' }]} />
        <FilterSep />
        <FilterSearch value={search} onChange={setSearch} />
        <FilterCount>{rows.length} employee{rows.length === 1 ? '' : 's'}</FilterCount>
        <ExportBtn onPDF={() => exportAs(true)} onXLSX={() => exportAs(false)} disabled={!rows.length} />
      </FilterBar>

      <DataTable<Row> id="team-performance" rows={rows} loading={!d} rowKey={r => r.agent.id} onRowClick={r => setOpen({ id: r.agent.id })} emptyText="No employees match." minWidth={1130}
        columns={[
          { key: 'n', label: '#', width: 40, resizable: false, render: (_, i) => i + 1 },
          { key: 'code', label: 'ID', width: 74, align: 'center', render: r => <b style={{ color: P.teal }}>{r.agent.userCode}</b> },
          { key: 'name', label: 'Employee', width: 150, render: r => <span style={{ fontWeight: 600, color: P.navy }}>{r.agent.name}</span> },
          { key: 'campaign', label: 'Campaign', width: 140, align: 'center', render: campaignOf },
          { key: 'target', label: 'Target CPL', width: 94, align: 'center', render: r => (
            <span role="button" tabIndex={0} title="Open their targets" style={{ cursor: 'pointer', display: 'block' }}
              onClick={e => { e.stopPropagation(); setOpen({ id: r.agent.id, targets: true }) }} onKeyDown={e => { if (e.key === 'Enter') setOpen({ id: r.agent.id, targets: true }) }}>{r.p.status === 'NONE' ? 'Set' : num(r.p.target)}</span>
          ) },
          { key: 'due', label: 'Due by Now', width: 94, align: 'center', render: r => (r.p.status === 'NONE' ? '' : num(r.p.due)) },
          { key: 'submitted', label: 'Submitted', width: 88, align: 'center', render: r => <SalesLink n={r.p.submitted} href={sales({ agentId: r.agent.id })} /> },
          { key: 'approved', label: 'Approved', width: 84, align: 'center', render: r => <SalesLink n={r.p.approved} href={sales({ agentId: r.agent.id, status: ALL_APPROVED })} /> },
          { key: 'pending', label: 'Pending', width: 76, align: 'center', render: r => <SalesLink n={r.p.pending} href={sales({ agentId: r.agent.id, status: 'PENDING' })} /> },
          { key: 'rejected', label: 'Rejected', width: 80, align: 'center', render: r => <SalesLink n={r.p.rejected} href={sales({ agentId: r.agent.id, status: ALL_REJECTED })} /> },
          { key: 'achieved', label: 'CPL Done', width: 84, align: 'center', render: r => <b>{num(r.p.achieved)}</b> },
          { key: 'progress', label: 'Achieved', width: 116, align: 'center', render: r => r.p.due > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1 }}><Progress p={r.p} height={6} /></div>
              <span style={{ width: 36, textAlign: 'right', fontWeight: 600 }}>{r.p.pct}%</span>
            </div>
          ) },
          { key: 'status', label: 'Status', width: 102, align: 'center', render: r => <StatusChip status={r.p.status} /> },
        ]}
        footer={rows.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={4} style={{ ...totalTd, textAlign: 'left' }}>Total</td>
              {totals.map((v, i) => <td key={i} style={totalTd}>{num(v)}</td>)}
              <td style={totalTd}>{totalPct}</td>
              <td style={totalTd} />
            </tr>
          </tfoot>
        )} />
      <StatusNote />
      <p style={{ margin: '4px 2px 0', fontSize: 11.5, color: P.textMuted }}>A fronter's sale counts for the fronter and for the verifier who completed it.</p>
    </PageShell>
  )
}
