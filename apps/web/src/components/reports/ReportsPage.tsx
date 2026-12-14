'use client'

import { useState, useEffect, useCallback } from 'react'
import { CustomerStatus, Role, fullName } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterSearch, FilterDate, FilterButton, FilterCount, SecondaryButton, DownloadIcon, ColumnPicker, Pager } from '@/components/ui/PageChrome'
import { P } from '@/lib/palette'
import { useAuth } from '@/contexts/AuthContext'
import { apiGet } from '@/lib/api'
import { makeXLSX } from '@/components/accounting/shared'
import { STATUS_BADGE, STATUS_LABEL, periodDates, stampTime, fmtDay, BUSINESS_TZ, type PeriodKey } from '@/lib/format'
import { isFinalApprover } from '@/lib/roles'
import type { Customer, Page, Client } from '@/types'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useVerticals } from '@/lib/verticals'
import { EditSaleModal, DeleteSaleModal } from '@/components/sales/EditSaleModal'
import { Field, SectionCard, ICONS, INFO_GRID } from '@/components/sales/saleUi'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { FormManagementTab } from '@/components/crm/FormManagementTab'

const STATUS_OPTIONS = Object.keys(STATUS_LABEL) as CustomerStatus[]
const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'week', label: 'This Week' }, { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom' },
]
const FROZEN: string[] = [CustomerStatus.FINAL_APPROVED, CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED]
type Col = { key: string; label: string; w: number; show: boolean; minW?: number }
type Filters = { search: string; status: string; agentId: string; clientId: string; companyName: string; companyId: string; verticalType: string; dateFrom: string; dateTo: string }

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
  if (c.status === CustomerStatus.AGENT_REJECTED)    return c.reason ?? 'N/A'
  if (c.status === CustomerStatus.DISAPPROVED)       return c.managerNote ?? 'N/A'
  if (c.status === CustomerStatus.FINAL_DISAPPROVED) return c.finalNote ?? 'N/A'
  return 'N/A'
}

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

const ICON_EDIT  = 'M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487z'
const ICON_TRASH = 'M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0'

/** Small icon button in a table row; never opens the row's detail. */
function RowBtn({ title, icon, danger, onClick }: { title: string; icon: string; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={e => { e.stopPropagation(); onClick() }}
      style={{ width: 28, height: 26, borderRadius: 6, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        border: `1px solid ${danger ? '#FCA5A5' : P.border}`, background: '#fff', color: danger ? '#DC2626' : P.navy }}>
      <svg width={14} height={14} fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d={icon} /></svg>
    </button>
  )
}

function SaleDetailModal({ c, onClose, canSeeCompany, onEdit, onDelete }: { c: Customer; onClose: () => void; canSeeCompany: boolean; onEdit?: () => void; onDelete?: () => void }) {
  const extras = Object.entries(c.extraFields ?? {}).filter(([, v]) => v !== null && v !== '')
  const name = [c.firstName, c.midName, c.lastName].filter(Boolean).join(' ')
  // Same cards and grid as Edit Sale (user, 2026-12-15), read only
  return (
    <DialogShell width={980}>
      <DialogHead color={P.teal} eyebrow="SALES REPORT" title="Sale Details" sub={name} onClose={onClose}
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
              <DR label="Transferred From" value={c.transferredFrom} />
              <DR label="Reason of Cancellation" value={c.reason} span={2} />
              {extras.map(([k, v]) => <DR key={k} label={k.replace(/_/g, ' ')} value={String(v)} />)}
            </div>
          </SectionCard>
          <SectionCard title="Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
            <DR label="Comments" value={c.didComments} />
          </SectionCard>
          <SectionCard title="QA Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
            <DR label="QA Comments" value={c.qaComments} />
          </SectionCard>
          <SectionCard title="Timestamps" icon={ICONS.calendar} done={0} total={0} complete={false} style={{ gridColumn: '1 / -1' }}>
            <div style={{ ...INFO_GRID, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
              <DR label="Pak Time" value={stampTime(c.submittedAtPak)} /><DR label="USA Time" value={stampTime(c.submittedAtEst)} />
              <DR label="Date (EST)" value={fmtDay(c.createdAt, BUSINESS_TZ)} /><DR label="Agent" value={c.agent ? fullName(c.agent) : null} />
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

export default function ReportsPage() {
  const { user } = useAuth()
  const canSeeAgent   = !!user && user.role !== Role.AGENT
  const canSeeCompany = isFinalApprover(user)
  // Edit and delete: managers and above only, never agents (the API checks the same)
  const canManage = !!user && [Role.ADMIN, Role.DIRECTOR, Role.MANAGER].includes(user.role as Role)
  const { verticals } = useVerticals()
  // v6: the Phone column was added, so saved column choices from before start fresh
  const LS_KEY = `reports_cols_v6_${user?.role ?? ''}`

  // Opens on This Week (user, 2026-11-14)
  const base: Filters = { search: '', status: '', agentId: '', clientId: '', companyName: '', companyId: '', verticalType: '', ...periodDates('week')! }
  const [period, setPeriod]   = useState<PeriodKey>('week')
  const [searchInput, setSearchInput] = useState('')
  const [filters, setFilters] = useState<Filters>(base)
  const [agents, setAgents]   = useState<{ id: string; displayName: string; firstName?: string | null; midName?: string | null; lastName?: string | null }[]>([])
  const [dids, setDids]       = useState<{ id: string; didCode: string }[]>([])
  const [companies, setCompanies] = useState<string[]>([])
  const [owners, setOwners] = useState<[string, string][]>([])   // [client id, client name]
  const [data, setData]       = useState<Page<Customer> | null>(null)
  const [page, setPage]       = useState(1)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  // The New Sale form's fields; moved here from CRM Management (Sale Form), admin only
  const [showSaleForm, setShowSaleForm] = useState(false)
  const [toast, setToast]     = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [selected, setSelected] = useState<Customer | null>(null)
  const [editing, setEditing]   = useState<Customer | null>(null)
  const [deleting, setDeleting] = useState<Customer | null>(null)

  const allCols = buildCols(canSeeAgent, canSeeCompany)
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

  useEffect(() => {
    if (canSeeAgent) apiGet<typeof agents>('/users/agents').then(setAgents).catch(() => {})
    apiGet<{ id: string; didCode: string }[]>('/clients/dropdown').then(setDids).catch(() => {})
    if (canSeeCompany) {
      apiGet<Client[]>('/clients', { perPage: 'all' })
        .then(list => {
          setCompanies(Array.from(new Set(list.map(c => c.companyName))).sort())   // the lines
          setOwners([...new Map(list.filter(c => c.company).map(c => [c.company!.id, c.company!.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])))   // their clients
        })
        .catch(() => {})
    }
  }, [canSeeAgent, canSeeCompany])

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      setData(await apiGet<Page<Customer>>('/reports', { ...filters, page }))
    } catch {
      if (!silent) setToast({ message: 'Failed to load report data.', type: 'error' })
    } finally {
      if (!silent) setLoading(false)
    }
  }, [filters, page])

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
  const dirty = period !== 'week' || filters.search || filters.status || filters.agentId || filters.clientId || filters.companyName || filters.companyId || filters.verticalType

  const handleExport = async () => {
    setExporting(true)
    try {
      // Every sale the filters match, all pages; the search as typed even if it has not applied yet
      const f = { ...filters, search: searchInput.trim() }
      const { headers, rows: all } = await apiGet<{ headers: string[]; rows: (string | number)[][] }>('/reports/export', f)
      const st = headers.indexOf('Status')
      const agent = agents.find(a => a.id === f.agentId)
      const shownFilters = [
        f.status && (STATUS_LABEL[f.status as CustomerStatus] ?? f.status), agent && fullName(agent),
        f.verticalType, dids.find(d => d.id === f.clientId)?.didCode, owners.find(o => o[0] === f.companyId)?.[1], f.companyName, f.search && `"${f.search}"`,
      ].filter(Boolean)
      const wide: Record<string, number> = { Agent: 22, Address: 30, Comments: 30, 'QA Comments': 30, 'Rejection Reason': 26, Reason: 18, Company: 22 }
      await makeXLSX({
        filename: `Sales Report ${f.dateFrom || 'start'} to ${f.dateTo || 'today'}.xlsx`, sheetName: 'Sales Report', title: 'Sales Report',
        subtitle: `${f.dateFrom ? fmtDay(f.dateFrom) : 'From the start'} to ${f.dateTo ? fmtDay(f.dateTo) : 'today'}, ${all.length} ${all.length === 1 ? 'sale' : 'sales'}${shownFilters.length ? `, filtered: ${shownFilters.join(', ')}` : ''}`,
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
      .filter(c => shown.includes(c.key))
      .map(c => ({ key: c.key, label: c.label, width: c.w, render: (row: Customer) => cell(c, row) })),
    ...(canManage ? [{
      key: 'actions', label: 'Actions', width: 84, resizable: false,
      render: (row: Customer) => (
        <div style={{ display: 'flex', gap: 5 }}>
          <RowBtn title="Edit sale" icon={ICON_EDIT} onClick={() => setEditing(row)} />
          <RowBtn title="Delete sale" icon={ICON_TRASH} danger onClick={() => setDeleting(row)} />
        </div>
      ),
    }] : []),
  ]

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <PageShell>
        <PageHeader title="Sales Report" actions={<>
          {user?.role === Role.ADMIN && <SecondaryButton onClick={() => setShowSaleForm(true)}>Sale Form</SecondaryButton>}
          <SecondaryButton onClick={handleExport} disabled={exporting}><DownloadIcon /> {exporting ? 'Exporting' : 'Export Excel'}</SecondaryButton>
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
          <PillSelect value={filters.status} onChange={v => setF('status', v)} dimValue="" minWidth={160} searchable
            options={[{ value: '', label: 'All Statuses' }, ...STATUS_OPTIONS.map(s => ({ value: s, label: STATUS_LABEL[s] }))]} />
          <PillSelect value={filters.verticalType} onChange={v => setF('verticalType', v)} dimValue="" minWidth={130} searchable
            options={[{ value: '', label: 'All Verticals' }, ...verticals.map(v => ({ value: v.name, label: v.name }))]} />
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
          <FilterSep />
          <ColumnPicker columns={allCols} visible={shown} onChange={changeShown} />
          {dirty && <FilterButton onClick={handleReset}>Reset</FilterButton>}
          {data && <FilterCount>{data.total} record{data.total !== 1 ? 's' : ''}</FilterCount>}
        </FilterBar>

        <DataTable<Customer>
          id={`reports-${user?.role ?? ''}`}
          rows={rows}
          loading={loading}
          skeletonRows={10}
          rowKey={c => c.id}
          emptyText="No records found for the selected filters."
          onRowClick={c => setSelected(c)}
          columns={columns}
        />
        {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="records" onPage={setPage} />}
      </PageShell>

      {selected && <SaleDetailModal c={selected} onClose={() => setSelected(null)} canSeeCompany={canSeeCompany}
        onEdit={canManage ? () => { setEditing(selected); setSelected(null) } : undefined}
        onDelete={canManage ? () => { setDeleting(selected); setSelected(null) } : undefined} />}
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
