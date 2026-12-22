'use client'

import { useState, useEffect, useCallback } from 'react'
import { CustomerStatus, Role, FRONTER, UNVERIFIED_STATUSES, fullName } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterSearch, FilterDate, FilterButton, FilterCount, SecondaryButton, DownloadIcon, ColumnPicker, Pager } from '@/components/ui/PageChrome'
import { P } from '@/lib/palette'
import { useAuth } from '@/contexts/AuthContext'
import { apiGet } from '@/lib/api'
import { makeXLSX } from '@/components/accounting/shared'
import { STATUS_BADGE, STATUS_LABEL, periodDates, stampTime, fmtDay, fmtWithPKT, transferredFrom, BUSINESS_TZ, type PeriodKey } from '@/lib/format'
import { isFinalApprover, canChangeSale } from '@/lib/roles'
import type { Customer, Page } from '@/types'
import { PERIODS, SOURCES, useReportLists } from './reportLists'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useVerticals } from '@/lib/verticals'
import { EditSaleModal, DeleteSaleModal } from '@/components/sales/EditSaleModal'
import { Field, SectionCard, ICONS, INFO_GRID, RecordingLink } from '@/components/sales/saleUi'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { FormManagementTab } from '@/components/crm/FormManagementTab'
import { STATUS_GROUPS, useUrlState, useUrlParam } from '@/lib/drill'

const STATUS_OPTIONS = Object.keys(STATUS_LABEL) as CustomerStatus[]
const LINK_STATUSES: string[] = [CustomerStatus.APPROVED, CustomerStatus.FINAL_APPROVED, CustomerStatus.FINAL_DISAPPROVED]   // past the manager
const FROZEN: string[] = [CustomerStatus.FINAL_APPROVED, CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED]
type Col = { key: string; label: string; w: number; show: boolean; minW?: number }
type Filters = { search: string; status: string; agentId: string; clientId: string; companyName: string; companyId: string; verticalType: string; link: string; source: string; dateFrom: string; dateTo: string; did: string; saleType: string; reason: string }
// Set only by a figure clicked elsewhere (a DID Wise cell, a dashboard slice); shown as a chip that clears it
const FIGURE_FILTERS = [['did', 'DID'], ['saleType', 'Sale Type'], ['reason', 'Reason']] as const

const snapDid     = (c: Customer) => (FROZEN.includes(c.status) && c.saleDidCode ? c.saleDidCode : c.client?.didCode) ?? null
const snapCompany = (c: Customer) => (FROZEN.includes(c.status) && c.saleCompanyName ? c.saleCompanyName : c.client?.companyName) ?? null
const snapRateType = (c: Customer) => (FROZEN.includes(c.status) && c.saleRateType ? c.saleRateType : c.client?.rateType) ?? null
function snapRate(c: Customer) {
  if (FROZEN.includes(c.status) && c.saleRateType) return c.saleRateAmount != null ? `$${Number(c.saleRateAmount).toLocaleString()}` : 'N/A'
  if (!c.client) return 'N/A'
  if (c.client.rateType === 'variable') return 'Variable'
  return c.client.rateOfSaleAmount ? `$${Number(c.client.rateOfSaleAmount).toLocaleString()}` : 'N/A'
}
function rejectionReason(c: Customer) {
  if (c.status === CustomerStatus.AGENT_REJECTED || c.status === CustomerStatus.VERIFIER_REJECTED) return c.reason ?? 'N/A'
  if (c.status === CustomerStatus.DISAPPROVED)       return c.managerNote ?? 'N/A'
  if (c.status === CustomerStatus.FINAL_DISAPPROVED) return c.finalNote ?? 'N/A'
  return 'N/A'
}

/** The Recording Links report: what a client is sent when they ask for their recordings; the line for final approvers only. */
const linkCols = (canSeeCompany: boolean): Col[] => [
  { key: 'name', label: 'Customer Name', w: 230, show: true },
  { key: 'phone', label: 'Phone', w: 150, show: true },
  { key: 'did', label: 'DID', w: 110, show: true },
  ...(canSeeCompany ? [{ key: 'client', label: 'Line', w: 200, show: true }] : []),
  { key: 'recording', label: 'Recording Link', w: canSeeCompany ? 420 : 620, show: true },
]

function buildCols(canSeeAgent: boolean, canSeeCompany: boolean): Col[] {
  const cols: Col[] = [
    { key: 'name', label: 'Name', w: 165, show: true },
    { key: 'phone', label: 'Phone', w: 120, show: true },
    { key: 'status', label: 'Status', w: 158, show: true },
    { key: 'vertical', label: 'Vertical', w: 115, show: true },
  ]
  if (canSeeAgent) cols.push({ key: 'agent', label: 'Agent', w: 165, show: true })
  cols.push({ key: 'did', label: 'DID', w: 78, show: true }, { key: 'saleType', label: 'Sale Type', w: 80, show: true })
  if (canSeeCompany) cols.push({ key: 'client', label: 'Line', w: 140, show: true }, { key: 'rateType', label: 'Rate Type', w: 88, show: true }, { key: 'rate', label: 'Rate', w: 88, show: true })
  cols.push(
    { key: 'rejReason', label: 'Rejection Reason', w: 155, show: true },
    { key: 'pakTime', label: 'Pak Time', w: 88, show: true },
    { key: 'estTime', label: 'USA Time', w: 88, show: true },
    { key: 'date', label: 'Date', w: 90, show: true, minW: 90 },
  )
  if (canSeeAgent) cols.push({ key: 'recording', label: 'Recording Link', w: 170, show: true })   // not for agents
  return cols
}

function SaleTypePill({ v }: { v?: string | null }) {
  if (!v) return <span className="text-gray-400 text-xs">N/A</span>
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${v === 'CPA' ? 'bg-violet-100 text-violet-700' : 'bg-teal-100 text-teal-700'}`}>{v}</span>
}
function RateTypePill({ v }: { v?: string | null }) {
  if (!v) return <span className="text-gray-400 text-xs">N/A</span>
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${v === 'fixed' ? 'bg-slate-100 text-slate-700' : 'bg-orange-100 text-orange-700'}`}>{v === 'fixed' ? 'Fixed' : 'Variable'}</span>
}

function cell(col: Col, c: Customer) {
  switch (col.key) {
    case 'name':     return <span style={{ fontWeight: 600, color: P.textHeading }}>{c.firstName} {c.lastName}</span>
    case 'phone':    return <span className="text-xs text-gray-700 whitespace-nowrap">{c.phone || 'N/A'}</span>
    case 'status':   return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${STATUS_BADGE[c.status] ?? 'bg-gray-100 text-gray-600'}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
    case 'vertical': return <span className="truncate block text-xs text-gray-600">{c.verticalType ?? 'N/A'}</span>
    case 'agent':    return <span className="truncate block text-xs font-bold text-gray-700" title={fullName(c.agent)}>{fullName(c.agent) || 'N/A'}</span>
    case 'did':      return <span className="text-xs text-gray-700">{snapDid(c) ?? 'N/A'}</span>
    case 'saleType': return <SaleTypePill v={c.client?.saleType} />
    case 'client':   return <span className="truncate block text-xs text-gray-700">{snapCompany(c) ?? 'N/A'}</span>
    case 'rateType': return <RateTypePill v={snapRateType(c)} />
    case 'rate':     return <span className="text-xs text-gray-700">{snapRate(c)}</span>
    case 'rejReason': {
      const r = rejectionReason(c)
      return <span className={`truncate block text-xs font-medium ${r !== 'N/A' ? 'text-red-600' : 'text-gray-400'}`}>{r}</span>
    }
    case 'pakTime':  return <span className="text-xs text-gray-600 whitespace-nowrap">{stampTime(c.submittedAtPak)}</span>
    case 'estTime':  return <span className="text-xs text-gray-600 whitespace-nowrap">{stampTime(c.submittedAtEst)}</span>
    case 'date':     return <span className="text-xs text-gray-600 whitespace-nowrap">{new Date(c.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: BUSINESS_TZ })}</span>
    case 'recording': return c.recordingLink ? <span className="text-xs"><RecordingLink href={c.recordingLink} /></span> : <span className="text-xs text-gray-400">N/A</span>
    default:         return null
  }
}

/** A read-only field, drawn like the Edit Sale inputs. */
function DR({ label, value, span }: { label: string; value: React.ReactNode; span?: number | 'all' }) {
  const empty = value === null || value === undefined || value === ''
  return (
    <div style={span ? { gridColumn: span === 'all' ? '1 / -1' : `span ${span}` } : undefined}>
      <Field label={label}>
        <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" style={{ minHeight: 38, color: empty ? '#94A3B8' : '#1F2937', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{empty ? 'N/A' : value}</div>
      </Field>
    </div>
  )
}

function SaleDetailModal({ c, onClose, canSeeCompany, mine, viewerId, onEdit, onDelete }: { c: Customer; onClose: () => void; canSeeCompany: boolean; mine: boolean; viewerId?: string; onEdit?: () => void; onDelete?: () => void }) {
  const extras = Object.entries(c.extraFields ?? {}).filter(([, v]) => v !== null && v !== '')
  const name = [c.firstName, c.midName, c.lastName].filter(Boolean).join(' ')
  // Same cards and grid as Edit Sale (user, 2026-12-15), read only
  return (
    <DialogShell width={980}>
      <DialogHead color={P.teal} eyebrow={mine ? 'MY SALES' : 'SALES REPORT'} title="Sale Details" sub={name} onClose={onClose}
        right={<span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${STATUS_BADGE[c.status] ?? 'bg-gray-100 text-gray-600'}`}>{STATUS_LABEL[c.status] ?? c.status}</span>} />
      <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, background: P.bgMain }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <SectionCard title="Personal Information" icon={ICONS.person} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <DR label="First Name" value={c.firstName} /><DR label="Middle Name" value={c.midName} /><DR label="Last Name" value={c.lastName} />
              <DR label="Date of Birth" value={c.dateOfBirth ? fmtDay(c.dateOfBirth.slice(0, 10)) : null} /><DR label="Age" value={c.age} /><DR label="Phone" value={c.phone} />
            </div>
          </SectionCard>
          <SectionCard title="Address" icon={ICONS.address} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <DR label="City" value={c.city} /><DR label="State" value={c.state} /><DR label="ZIP" value={c.postalCode} />
              <DR label="Street Address" value={c.address} span="all" />
            </div>
          </SectionCard>
          <SectionCard title="Sale Details" icon={ICONS.tag} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <DR label="Vertical Type" value={c.verticalType} /><DR label="DID" value={snapDid(c)} />
              <DR label="Sale Type" value={c.client?.saleType ? <SaleTypePill v={c.client.saleType} /> : null} />
              {canSeeCompany && <DR label="Line" value={snapCompany(c)} />}
              {canSeeCompany && <DR label="Rate Type" value={snapRateType(c) ? <RateTypePill v={snapRateType(c)} /> : null} />}
              {canSeeCompany && <DR label="Rate" value={snapRate(c)} />}
            </div>
          </SectionCard>
          <SectionCard title="Additional Information" icon={ICONS.notes} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              {/* A fronter sees who took their sale instead: the call started with them */}
              {viewerId !== c.fronterId ? <DR label="Transferred From" value={transferredFrom(c)} />
                : c.agentId !== c.fronterId && <DR label="Verifier" value={fullName(c.agent)} />}
              <DR label="Reason of Cancellation" value={c.reason} span={2} />
              {extras.map(([k, v]) => <DR key={k} label={k.replace(/_/g, ' ')} value={String(v)} />)}
            </div>
          </SectionCard>
          <SectionCard title="Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
            <DR label="Comments" value={c.didComments} />
          </SectionCard>
          <SectionCard title="QA Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
            <div style={{ ...INFO_GRID, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <DR label="QA Comments" value={c.qaComments} />
              {mine ? <DR label="Rejection Reason" value={rejectionReason(c)} />
                : <DR label="Recording Link" value={c.recordingLink && <RecordingLink href={c.recordingLink} />} />}
            </div>
          </SectionCard>
          <SectionCard title="Timestamps" icon={ICONS.calendar} done={0} total={0} complete={false} style={{ gridColumn: '1 / -1' }}>
            <div style={{ ...INFO_GRID, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
              <DR label="Pak Time" value={stampTime(c.submittedAtPak)} /><DR label="USA Time" value={stampTime(c.submittedAtEst)} />
              <DR label="Date (EST)" value={fmtDay(c.createdAt, BUSINESS_TZ)} />
              {mine ? <DR label="Approved At" value={fmtWithPKT(c.finalApprovedAt ?? c.approvedAt)} /> : <DR label="Agent" value={c.agent ? fullName(c.agent) : null} />}
            </div>
          </SectionCard>
        </div>
      </div>
      {(onEdit || onDelete) && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: `1px solid ${P.border}`, background: '#FAFBFC' }}>
          {onDelete && <button type="button" onClick={onDelete} style={dialogBtn('#fff', '#DC2626', '#FCA5A5')}>Delete</button>}
          {onEdit && <button type="button" onClick={onEdit} style={dialogBtn(`linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`)}>Edit Sale</button>}
        </div>
      )}
    </DialogShell>
  )
}

/**
 * The General Report; with `links`, the Recording Links report: the same filters, the sales the manager approved, with or without a link.
 * An agent gets it as My Sales: own sales only, no agent, client, rate or recording link, no Excel (user, 2026-12-19).
 */
export default function ReportsPage({ links = false }: { links?: boolean }) {
  const { user } = useAuth()
  const mine = user?.role === Role.AGENT, fronter = user?.agentType === FRONTER
  const TITLE = mine ? 'My Sales' : links ? 'Recording Links' : 'General Report'
  const canSeeAgent   = !!user && user.role !== Role.AGENT
  const canSeeCompany = isFinalApprover(user)
  // Edit and delete: managers and above only, never agents (the API checks the same)
  const canManage = !!user && [Role.ADMIN, Role.DIRECTOR, Role.MANAGER].includes(user.role as Role)
  const { verticals } = useVerticals()
  const { agents, dids, companies, owners } = useReportLists(canSeeAgent, canSeeCompany)
  // v7: the Recording Link column was added, so saved column choices from before start fresh
  const LS_KEY = `reports_cols_v7_${user?.role ?? ''}`

  // Opens on This Week (user, 2026-11-14)
  // In the address, so a figure elsewhere opens this report filtered, and Back comes back to it as it was left
  const [period, setPeriod]   = useUrlParam<PeriodKey>('period', 'week')
  // A link giving only a period (Today, This Month) gets that period's dates
  const base: Filters = { search: '', status: '', agentId: '', clientId: '', companyName: '', companyId: '', verticalType: '', link: '', source: '', did: '', saleType: '', reason: '', ...(periodDates(period) ?? periodDates('week'))! }
  const [filters, setFilters] = useUrlState<Filters>(base)
  const [searchInput, setSearchInput] = useState(filters.search)
  const [data, setData]       = useState<Page<Customer> | null>(null)
  const [pg, setPg]           = useUrlParam<string>('page', '1')
  const page = Number(pg) || 1, setPage = (n: number) => setPg(String(n))
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  // The New Sale form's fields; moved here from CRM Management (Sale Form), admin only
  const [showSaleForm, setShowSaleForm] = useState(false)
  const [toast, setToast]     = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [selected, setSelected] = useState<Customer | null>(null)
  const [editing, setEditing]   = useState<Customer | null>(null)
  const [deleting, setDeleting] = useState<Customer | null>(null)

  const allCols = links ? linkCols(canSeeCompany) : buildCols(canSeeAgent, canSeeCompany)
  const [shown, setShown] = useState<string[]>(allCols.map(c => c.key))

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) ?? 'null')
      setShown(Array.isArray(saved) && saved.length ? saved : allCols.map(c => c.key))
    } catch { setShown(allCols.map(c => c.key)) }
  }, [user?.role]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeShown = (keys: string[]) => {
    setShown(keys)
    try { localStorage.setItem(LS_KEY, JSON.stringify(keys)) } catch { /* ignore */ }
  }

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      setData(await apiGet<Page<Customer>>('/reports', { ...filters, page, ...(links && { links: 1 }) }))
    } catch {
      if (!silent) setToast({ message: 'Failed to load report data.', type: 'error' })
    } finally {
      if (!silent) setLoading(false)
    }
  }, [filters, page, links])

  useEffect(() => { fetchData() }, [fetchData])
  useAutoRefresh(() => fetchData(true), { sales: true })

  // Every filter applies as soon as it changes, the way argroup's filter bars work.
  const setF = (name: keyof Filters, value: string) => { setFilters(p => ({ ...p, [name]: value })); setPage(1) }
  // The search box applies a moment after typing stops, not on every key
  useEffect(() => {
    const t = setTimeout(() => { if (searchInput.trim() !== filters.search) setF('search', searchInput.trim()) }, 350)
    return () => clearTimeout(t)
  }, [searchInput]) // eslint-disable-line react-hooks/exhaustive-deps
  const handlePeriod = (p: PeriodKey) => {
    setPeriod(p)
    const dates = periodDates(p)
    if (dates) { setFilters(prev => ({ ...prev, ...dates })); setPage(1) }
  }
  const handleReset = () => { setFilters({ ...base, ...periodDates('week')! }); setPeriod('week'); setSearchInput(''); setPage(1) }
  const dirty = period !== 'week' || filters.search || filters.status || filters.agentId || filters.clientId || filters.companyName || filters.companyId || filters.verticalType || filters.link || filters.source || filters.did || filters.saleType || filters.reason

  const handleExport = async () => {
    setExporting(true)
    try {
      // Every sale the filters match, all pages; the search as typed even if it has not applied yet
      const f = { ...filters, search: searchInput.trim() }
      const { headers, rows: all } = await apiGet<{ headers: string[]; rows: (string | number)[][] }>('/reports/export', { ...f, ...(links && { links: 1 }) })
      const dates = `${f.dateFrom ? fmtDay(f.dateFrom) : 'From the start'} to ${f.dateTo ? fmtDay(f.dateTo) : 'today'}`, filename = `${TITLE} ${f.dateFrom || 'start'} to ${f.dateTo || 'today'}.xlsx`
      if (links) {   // goes to the client, so it names no agent, filter or rate
        const at = (r: (string | number)[], h: string) => r[headers.indexOf(h)]
        await makeXLSX({
          filename, sheetName: TITLE, title: TITLE, subtitle: `${dates}, ${all.length} ${all.length === 1 ? 'sale' : 'sales'}`,
          headers: ['#', 'Customer Name', 'Phone', 'DID', ...(canSeeCompany ? ['Line'] : []), 'Recording Link'],
          rows: all.map((r, i) => [i + 1, ['First Name', 'Mid Name', 'Last Name'].map(h => at(r, h)).filter(Boolean).join(' '), at(r, 'Phone'), at(r, 'DID Code'), ...(canSeeCompany ? [at(r, 'Line')] : []), at(r, 'Recording Link')]),
          moneyCols: [], colWidths: [6, 28, 18, 12, ...(canSeeCompany ? [30] : []), 90],
        })
        return
      }
      const st = headers.indexOf('Status')
      const agent = agents.find(a => a.id === f.agentId)
      const shownFilters = [
        f.status && (STATUS_LABEL[f.status as CustomerStatus] ?? STATUS_GROUPS.find(g => g.value === f.status)?.label ?? f.status), f.did && `DID ${f.did}`, f.saleType, f.reason, f.source && SOURCES.find(s => s.value === f.source)?.label, agent && fullName(agent),
        f.verticalType, dids.find(d => d.id === f.clientId)?.didCode, owners.find(o => o[0] === f.companyId)?.[1], f.companyName, f.search && `"${f.search}"`,
      ].filter(Boolean)
      const wide: Record<string, number> = { Agent: 22, Address: 30, Comments: 30, 'QA Comments': 30, 'Rejection Reason': 26, Reason: 18, Company: 22, 'Recording Link': 60 }
      await makeXLSX({
        filename, sheetName: TITLE, title: TITLE,
        subtitle: `${dates}, ${all.length} ${all.length === 1 ? 'sale' : 'sales'}${shownFilters.length ? `, filtered: ${shownFilters.join(', ')}` : ''}`,
        headers: ['#', ...headers],
        rows: all.map((r, i) => [i + 1, ...r.map((v, j) => (j === st ? STATUS_LABEL[v as CustomerStatus] ?? v : v))]),
        moneyCols: headers.includes('Rate') ? [headers.indexOf('Rate') + 1] : [],
        colWidths: [6, ...headers.map(h => wide[h] ?? Math.max(12, h.length + 4))],
      })
    } catch {
      setToast({ message: 'Export failed. Please try again.', type: 'error' })
    } finally {
      setExporting(false)
    }
  }

  const rows = data?.data ?? []
  const columns: Column<Customer>[] = [
    ...allCols
      .filter(c => links || shown.includes(c.key))
      .map(c => ({ key: c.key, label: c.label, width: c.w, render: (row: Customer) => cell(c, row) })),
  ]
  // Edit and Delete on right-click (user, 2026-12-17); a click still opens the sale
  const menu = useRowMenu<Customer>()

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <PageShell>
        <PageHeader title={TITLE} actions={<>
          {!links && user?.role === Role.ADMIN && <SecondaryButton onClick={() => setShowSaleForm(true)}>Sale Form</SecondaryButton>}
          {!mine && <SecondaryButton onClick={handleExport} disabled={exporting}><DownloadIcon /> {exporting ? 'Exporting' : 'Export Excel'}</SecondaryButton>}
        </>} />

        <FilterBar>
          <FilterSearch value={searchInput} onChange={setSearchInput} placeholder="Search name or phone..." width={210} />
          <FilterSep />
          <PillSelect value={period} onChange={v => handlePeriod(v as PeriodKey)} dimValue="week" minWidth={150} searchable={false}
            options={PERIODS.map(p => ({ value: p.key, label: p.label }))} />
          {period === 'custom' && (
            <>
              <FilterDate value={filters.dateFrom} onChange={v => setF('dateFrom', v)} title="From" />
              <FilterDate value={filters.dateTo} onChange={v => setF('dateTo', v)} title="To" />
            </>
          )}
          <FilterSep />
          {links && <PillSelect value={filters.link} onChange={v => setF('link', v)} dimValue="" minWidth={140} searchable={false}
            options={[{ value: '', label: 'All Links' }, { value: 'yes', label: 'With Link' }, { value: 'no', label: 'Without Link' }]} />}
          <PillSelect value={filters.status} onChange={v => setF('status', v)} dimValue="" minWidth={160} searchable
            options={[{ value: '', label: 'All Statuses' }, ...(links ? [] : STATUS_GROUPS), ...STATUS_OPTIONS.filter(s => (links ? LINK_STATUSES.includes(s) : fronter ? s !== CustomerStatus.AGENT_REJECTED : !UNVERIFIED_STATUSES.includes(s))).map(s => ({ value: s, label: STATUS_LABEL[s] }))]} />
          <PillSelect value={filters.verticalType} onChange={v => setF('verticalType', v)} dimValue="" minWidth={130} searchable
            options={[{ value: '', label: 'All Verticals' }, ...verticals.map(v => ({ value: v.name, label: v.name }))]} />
          {canSeeAgent && <PillSelect value={filters.source} onChange={v => setF('source', v)} dimValue="" minWidth={110} searchable={false} options={SOURCES} />}
          {canSeeAgent && (
            <PillSelect value={filters.agentId} onChange={v => setF('agentId', v)} dimValue="" minWidth={140} searchable
              options={[{ value: '', label: 'All Agents' }, ...agents.map(a => ({ value: a.id, label: fullName(a) }))]} />
          )}
          <PillSelect value={filters.clientId} onChange={v => setF('clientId', v)} dimValue="" minWidth={110} searchable
            options={[{ value: '', label: 'All DIDs' }, ...dids.map(d => ({ value: d.id, label: d.didCode }))]} />
          {canSeeCompany && (<>
            <PillSelect value={filters.companyId} onChange={v => setF('companyId', v)} dimValue="" minWidth={140} searchable
              options={[{ value: '', label: 'All Clients' }, ...owners.map(([id, name]) => ({ value: id, label: name }))]} />
            <PillSelect value={filters.companyName} onChange={v => setF('companyName', v)} dimValue="" minWidth={150} searchable
              options={[{ value: '', label: 'All Lines' }, ...companies.map(c => ({ value: c, label: c }))]} />
          </>)}
          {FIGURE_FILTERS.map(([k, label]) => filters[k] && <FilterButton key={k} onClick={() => setF(k, '')}>{label}: {filters[k]} ✕</FilterButton>)}
          {!links && <><FilterSep /><ColumnPicker columns={allCols} visible={shown} onChange={changeShown} /></>}
          {dirty && <FilterButton onClick={handleReset}>Reset</FilterButton>}
          {data && <FilterCount>{data.total} record{data.total !== 1 ? 's' : ''}</FilterCount>}
        </FilterBar>

        <DataTable<Customer>
          id={`${links ? 'recording-links' : 'reports'}-${user?.role ?? ''}`}
          rows={rows}
          loading={loading}
          skeletonRows={10}
          rowKey={c => c.id}
          emptyText="No records found for the selected filters."
          onRowClick={c => setSelected(c)}
          onRowContextMenu={canManage ? (e, c) => menu.open(e, c) : undefined}
          columns={columns}
        />
        {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
          { label: 'Open', onClick: () => setSelected(menu.menu!.row) },
          ...(canChangeSale(user, menu.menu.row) ? [
            { label: 'Edit sale', onClick: () => setEditing(menu.menu!.row) },
            { label: 'Delete sale', tone: 'danger' as const, onClick: () => setDeleting(menu.menu!.row) },
          ] : []),
        ]} />}
        {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="records" onPage={setPage} />}
      </PageShell>

      {selected && <SaleDetailModal c={selected} onClose={() => setSelected(null)} canSeeCompany={canSeeCompany} mine={mine} viewerId={user?.id}
        onEdit={canChangeSale(user, selected) ? () => { setEditing(selected); setSelected(null) } : undefined}
        onDelete={canChangeSale(user, selected) ? () => { setDeleting(selected); setSelected(null) } : undefined} />}
      {showSaleForm && (
        <DialogShell width={1080}>
          <DialogHead color={P.teal} eyebrow="SALES REPORT" title="Sale Form" sub="The fields of the New Sale page" onClose={() => setShowSaleForm(false)} />
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
            <FormManagementTab formType="sale" formLabel="Sale Form" setToast={setToast} saveButton={({ onClick, saving }) => (
              <button type="button" onClick={onClick} disabled={saving} style={{ ...dialogBtn(`linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`), opacity: saving ? 0.6 : 1 }}>
                {saving ? 'Saving' : 'Save Changes'}
              </button>
            )} />
          </div>
        </DialogShell>
      )}
      {editing && <EditSaleModal customer={editing} onClose={() => setEditing(null)}
        onSaved={saved => {
          const rejectedNow = saved.status === CustomerStatus.DISAPPROVED && editing.status !== CustomerStatus.DISAPPROVED
          setEditing(null); fetchData(true)
          setToast({ message: rejectedNow ? 'Sale updated and marked Rejected by Manager.' : 'Sale updated.', type: 'success' })
        }} />}
      {deleting && <DeleteSaleModal customer={deleting} onClose={() => setDeleting(null)}
        onDeleted={() => { setDeleting(null); fetchData(true); setToast({ message: 'Sale deleted.', type: 'success' }) }} />}
    </>
  )
}
