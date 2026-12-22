'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import DataTable from '@/components/ui/DataTable'
import { formatTime12h } from '@/lib/utils'
import { fullName } from '@crm/shared'
import { staffRole, rolePill, hasHrDesk } from '@/lib/roles'
import { useAuth } from '@/contexts/AuthContext'
import PillSelect from '@/components/ui/PillSelect'
import { FilterDate, CARD_LABEL, CARD_VALUE, BackButton } from '@/components/ui/PageChrome'
import AttTabs from './AttTabs'
import AttendanceApplicabilitySettings from '@/components/settings/AttendanceApplicabilitySettings'
import { periodDates, pktToday, type PeriodKey } from '@/lib/format'
import { PersonLink } from '@/components/profile/ProfilePage'
import { useKept } from '@/lib/drill'

const STATUS_TABS = [
  { key: 'all',      label: 'All'      },
  { key: 'pending',  label: 'Pending'  },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
]

// ── Stat Card ─────────────────────────────────────────────────────────────────
function StatCard({ label, value, border, fill, textColor, on, onClick }: { label: string; value: number; border: string; fill: string; textColor: string; on?: boolean; onClick?: () => void }) {
  return (
    <div onClick={onClick} title={`Show ${label.toLowerCase()}`} style={{ flex: 1, minWidth: 100, background: fill, border: on ? `2px solid ${border}` : `1px solid ${border}30`, padding: on ? 13 : 14, borderRadius: 10, cursor: 'pointer' }}>
      <p style={{ margin: 0, ...CARD_LABEL }}>{label}</p>
      <p style={{ margin: 0, ...CARD_VALUE, color: textColor }}>{value ?? 0}</p>
    </div>
  )
}

// ── Inline login-time edit ─────────────────────────────────────────────────────
function EditTimeCell({ rec, onSaved }: { rec: any; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [time,    setTime]    = useState(rec.loginTime ?? '')
  const [saving,  setSaving]  = useState(false)

  async function save() {
    setSaving(true)
    try {
      await api.patch(`/attendance/${rec.id}`, { loginTime: time })
      onSaved()
      setEditing(false)
    } catch { /* ignore */ } finally { setSaving(false) }
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2">
        {saving ? (
          <span className="text-xs text-gray-400">Saving…</span>
        ) : (
          <>
            <input type="time" value={time} onChange={e => setTime(e.target.value)}
              className="rounded border border-gray-300 px-1.5 py-0.5 text-xs outline-none focus:border-teal-400" />
            <button onClick={save}
              className="px-2 py-0.5 rounded bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 transition-colors">
              Save
            </button>
            <button onClick={() => setEditing(false)} className="text-xs text-gray-400 hover:text-gray-600">✕</button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-bold text-gray-700" style={{ fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em' }}>
        {formatTime12h(rec.loginTime) ?? 'N/A'}
      </span>
      {rec.approvalStatus === 'pending' && (
        <button onClick={() => setEditing(true)}
          className="px-2 py-0.5 rounded border border-gray-300 text-xs text-gray-500 hover:border-blue-400 hover:text-blue-600 transition-colors">
          Edit
        </button>
      )}
    </div>
  )
}

// The date filter: a dropdown, Today first and by default (user, 2026-12-13); dates are Pakistan dates
const PERIODS: { value: PeriodKey; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' }, { value: 'custom', label: 'Custom Dates' },
]

// ── Main ──────────────────────────────────────────────────────────────────────
export default function AttendanceApprovalPage() {
  // Attendance approval is the HR desk's job; Floor and QA managers only review their agents' leaves here.
  const { user } = useAuth()
  const hrDesk = hasHrDesk(user)
  const [period,    setPeriod]    = useKept<PeriodKey>('period', 'today')
  const [range,     setRange]     = useKept('range', periodDates('today', pktToday())!)
  const pickPeriod = (p: PeriodKey) => { setPeriod(p); const d = periodDates(p, pktToday()); if (d) setRange(d) }
  const rangeLabel = range.dateFrom === range.dateTo ? range.dateFrom : `${range.dateFrom} to ${range.dateTo}`
  const [search,    setSearch]    = useKept('q', '')
  const [statusTab, setStatusTab] = useKept('status', 'all')
  const [records,   setRecords]   = useState<any[]>([])
  const [loading,   setLoading]   = useState(true)
  const [confirm,   setConfirm]   = useState<{ id: string; name: string } | null>(null)
  const [acting,    setActing]    = useState(false)
  const [bulkConfirm, setBulkConfirm] = useState(false)
  const [bulkActing,  setBulkActing]  = useState(false)

  // ── Leave approval state ───────────────────────────────────────────────────
  const [moduleTab,    setModuleTab]    = useKept<'attendance' | 'leaves' | 'apply'>('module', hrDesk ? 'attendance' : 'leaves')
  const [leaveRecords, setLeaveRecords] = useState<any[]>([])
  const [leaveLoading, setLeaveLoading] = useState(false)
  const [leaveSTab,    setLeaveSTab]    = useKept('leaveStatus', 'pending')
  const [leaveSearch,  setLeaveSearch]  = useKept('leaveQ', '')
  const [leaveConfirm, setLeaveConfirm] = useState<{ id: string; action: 'approve' | 'reject'; name: string } | null>(null)
  const [leaveReason,  setLeaveReason]  = useState('')
  const [leaveActing,  setLeaveActing]  = useState(false)

  const fetchData = useCallback(async (silent = false) => {
    if (!hrDesk) { setLoading(false); return }
    if (!silent) setLoading(true)
    try {
      if (!range.dateFrom || !range.dateTo) { setRecords([]); return }
      const { data } = await api.get('/attendance/report', { params: { dateFrom: range.dateFrom, dateTo: range.dateTo } })
      // The report shows unapproved days as PENDING; approval works on what was marked (Present or Late)
      const all: any[] = (data.data ?? []).map((r: any) => ({ ...r, status: r.markedStatus ?? r.status }))
      // Approval is only for people who actually logged in that day (PRESENT or
      // LATE). Absent rows are system-generated no-shows with nothing to approve,
      // and they get locked at 6pm on their own, so they do not belong here. A rejected login is
      // saved as Absent and stays listed, under Rejected.
      // Support staff are present by default and edited from the Attendance Report, not approved here (user, 2026-12-14)
      setRecords(all.filter(r => r.userRole !== 'SUPPORT' && r.date >= range.dateFrom && r.date <= range.dateTo && (r.status === 'PRESENT' || r.status === 'LATE' || r.approvalStatus === 'rejected')))
    } catch { /* ignore */ } finally { if (!silent) setLoading(false) }
  }, [range, hrDesk])

  useEffect(() => { fetchData() }, [fetchData])

  const fetchLeaves = useCallback(async (silent = false) => {
    if (!silent) setLeaveLoading(true)
    try {
      const { data } = await api.get('/leaves/all')
      setLeaveRecords(data.data ?? [])
    } catch { /* ignore */ } finally { if (!silent) setLeaveLoading(false) }
  }, [])

  useEffect(() => { if (moduleTab === 'leaves') fetchLeaves() }, [moduleTab, fetchLeaves])

  useAutoRefresh(() => Promise.all([fetchData(true), moduleTab === 'leaves' && fetchLeaves(true)]))

  // Client-side filter
  const filtered = useMemo(() => {
    let list = records
    if (statusTab === 'late') list = list.filter(r => r.isLate)   // the Late card
    else if (statusTab !== 'all') list = list.filter(r => r.approvalStatus === statusTab)
    if (search.trim()) {
      const q = search.toLowerCase()
      list = list.filter(r => r.userName?.toLowerCase().includes(q))
    }
    return list
  }, [records, statusTab, search])

  // Summary counts
  const summary = useMemo(() => ({
    total:    records.length,
    pending:  records.filter(r => r.approvalStatus === 'pending').length,
    approved: records.filter(r => r.approvalStatus === 'approved').length,
    rejected: records.filter(r => r.approvalStatus === 'rejected').length,
    late:     records.filter(r => r.isLate).length,
  }), [records])

  async function doAction() {
    if (!confirm) return
    setActing(true)
    try {
      await api.patch(`/attendance/${confirm.id}/reject`)
      setRecords(prev => prev.map(r => r.id === confirm.id
        ? { ...r, approvalStatus: 'rejected', status: 'ABSENT', loginTime: null, isLate: false, lateMinutes: null }
        : r
      ))
      setConfirm(null)
    } catch { setConfirm(null) } finally { setActing(false) }
  }

  // Approve is a one-click action, no confirmation popup (unlike Mark Absent, which still overrides the logged-in status)
  async function approveDirect(id: string) {
    try {
      await api.patch(`/attendance/${id}/approve`)
      setRecords(prev => prev.map(r => r.id === id ? { ...r, approvalStatus: 'approved' } : r))
    } catch { /* ignore */ }
  }

  async function doLeaveAction() {
    if (!leaveConfirm) return
    setLeaveActing(true)
    try {
      if (leaveConfirm.action === 'approve') {
        await api.patch(`/leaves/${leaveConfirm.id}/approve`)
      } else {
        await api.patch(`/leaves/${leaveConfirm.id}/reject`, { reason: leaveReason || undefined })
      }
      setLeaveRecords(prev => prev.map(l => l.id === leaveConfirm.id
        ? { ...l, status: leaveConfirm.action === 'approve' ? 'approved' : 'rejected' }
        : l
      ))
      setLeaveConfirm(null)
      setLeaveReason('')
    } catch { /* ignore */ } finally { setLeaveActing(false) }
  }

  const leaveFiltered = leaveRecords.filter(l => {
    if (leaveSTab !== 'all' && l.status !== leaveSTab) return false
    if (leaveSearch.trim()) {
      const q = leaveSearch.toLowerCase()
      return fullName(l.applicant).toLowerCase().includes(q)
        || (l.applicant?.userCode?.toLowerCase() ?? '').includes(q)
    }
    return true
  })

  const leaveSummary = {
    total:    leaveRecords.length,
    pending:  leaveRecords.filter(l => l.status === 'pending').length,
    approved: leaveRecords.filter(l => l.status === 'approved').length,
    rejected: leaveRecords.filter(l => l.status === 'rejected').length,
  }

  const pendingRecords = useMemo(() => records.filter(r => r.approvalStatus === 'pending'), [records])

  async function doBulkApprove() {
    setBulkActing(true)
    try {
      await Promise.all(pendingRecords.map(r => api.patch(`/attendance/${r.id}/approve`)))
      setRecords(prev => prev.map(r =>
        r.approvalStatus === 'pending' ? { ...r, approvalStatus: 'approved' } : r
      ))
      setBulkConfirm(false)
    } catch { /* ignore */ } finally { setBulkActing(false) }
  }

  return (
    <div className="flex flex-col" style={{ background: P.bgMain, minHeight: '100vh', padding: '0 20px 20px' }}>

      {/* Header */}
      <div style={{ height: 52, display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0, marginBottom: 8 }}>
        <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', fontSize: 26, display: 'inline-block', color: '#1E8496' }}>
          {moduleTab === 'attendance' ? 'Attendance Approval' : moduleTab === 'leaves' ? 'Leave Approvals' : 'Applicability'}
        </h1>
        {/* Module tabs; Applicability (who attendance applies to) is the admin's, moved from CRM Management */}
        <AttTabs value={moduleTab} onChange={setModuleTab} tabs={[
          ...(hrDesk ? [{ key: 'attendance' as const, label: 'Attendance' }, { key: 'leaves' as const, label: 'Leave Approvals' }] : []),
          ...(user?.role === 'ADMIN' ? [{ key: 'apply' as const, label: 'Applicability' }] : []),
        ]} />
        <span style={{ marginLeft: 'auto' }}><BackButton /></span>
      </div>

      {moduleTab === 'apply' && <AttendanceApplicabilitySettings />}

      {moduleTab === 'attendance' && (<>

      {/* Stat cards */}
      <div style={{ display: 'flex', gap: 12, flexShrink: 0, marginBottom: 16 }}>
        <StatCard label="Total Records" value={summary.total}    border="#0891B2" fill="#A5D8DD" textColor="#111827" on={statusTab === 'all'} onClick={() => setStatusTab('all')} />
        <StatCard label="Pending"       value={summary.pending}  border="#1565C0" fill="#BDDAF8" textColor="#111827" on={statusTab === 'pending'} onClick={() => setStatusTab('pending')} />
        <StatCard label="Late"          value={summary.late}     border="#64748B" fill="#D4DAE3" textColor="#111827" on={statusTab === 'late'} onClick={() => setStatusTab('late')} />
        <StatCard label="Approved"      value={summary.approved} border="#16A34A" fill="#BBF0D6" textColor="#111827" on={statusTab === 'approved'} onClick={() => setStatusTab('approved')} />
        <StatCard label="Rejected"      value={summary.rejected} border="#DC2626" fill="#FECACA" textColor="#111827" on={statusTab === 'rejected'} onClick={() => setStatusTab('rejected')} />
      </div>

      {/* Filters */}
      <div style={{ flexShrink: 0, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: P.teal, borderRadius: 40, padding: '5px 8px', flexWrap: 'nowrap' }}>

          {/* Date */}
          <PillSelect value={period} onChange={v => pickPeriod(v as PeriodKey)} dimValue="today" minWidth={140} searchable={false} options={PERIODS} />
          {period === 'custom' && (
            <>
              <FilterDate value={range.dateFrom} onChange={v => setRange(r => ({ ...r, dateFrom: v }))} title="From" />
              <FilterDate value={range.dateTo} onChange={v => setRange(r => ({ ...r, dateTo: v }))} title="To" />
            </>
          )}

          {/* Separator */}
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />

          {/* Status pills */}
          {STATUS_TABS.map(({ key, label }) => (
            <button key={key} type="button" onClick={() => setStatusTab(key)}
              style={{ flexShrink: 0, padding: '4px 12px', borderRadius: 40, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: '"Aptos", sans-serif', transition: 'all .15s', whiteSpace: 'nowrap', background: statusTab === key ? P.navy : 'transparent', color: statusTab === key ? '#fff' : 'rgba(255,255,255,0.85)' }}>
              {label}
            </button>
          ))}

          {/* Separator */}
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />

          {/* Search */}
          <div style={{ position: 'relative', flex: 1, minWidth: 160, maxWidth: 220 }}>
            <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="rgba(255,255,255,0.8)" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
            </svg>
            <input type="text" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', paddingLeft: 28, paddingRight: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 30, border: '1.5px solid rgba(255,255,255,0.35)', fontSize: 12, outline: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff', fontFamily: '"Aptos", sans-serif' }} />
          </div>

          {/* Bulk Approve, right corner */}
          <button
            onClick={() => pendingRecords.length > 0 && setBulkConfirm(true)}
            disabled={pendingRecords.length === 0 || loading}
            style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 14px', borderRadius: 30, border: 'none', cursor: pendingRecords.length > 0 ? 'pointer' : 'not-allowed', fontSize: 12, fontWeight: 700, fontFamily: '"Aptos", sans-serif', background: pendingRecords.length > 0 ? '#F2AC18' : 'rgba(0,0,0,0.2)', color: '#ffffff', opacity: pendingRecords.length === 0 ? 0.5 : 1 }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" style={{ width: 13, height: 13 }}>
              <polyline points="20 6 9 17 4 12"/>
            </svg>
            Approve All Pending
            {pendingRecords.length > 0 && (
              <span style={{ background: 'rgba(0,0,0,0.15)', borderRadius: 99, padding: '1px 7px', fontSize: 11, fontWeight: 900 }}>
                {pendingRecords.length}
              </span>
            )}
          </button>

        </div>
      </div>


      {/* Table */}
      <div style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <DataTable
            id="attApproval" minWidth={820} rows={filtered} loading={loading} skeletonRows={8}
            stickyHeader containerStyle={{ border: 'none', borderRadius: 0 }}
            rowKey={(rec: any) => rec.id}
            emptyText="No records found."
            columns={[
              { key: 'n', label: '#', width: 52, resizable: false,
                cellStyle: { fontWeight: 700, color: '#94A3B8' }, render: (_r: any, i: number) => i + 1 },
              { key: 'userName', label: 'Name', width: 170, cellStyle: { fontWeight: 700, color: P.navy }, render: (rec: any) => <PersonLink id={rec.userId}>{rec.userName}</PersonLink> },
              { key: 'userRole', label: 'Role', width: 170, render: (rec: any) => {
                const s = rolePill(rec.userRole)
                return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: s.bg, color: s.color }}>{staffRole(rec.userRole, rec.userType)}</span>
              } },
              { key: 'date', label: 'Date', width: 104, cellStyle: { color: P.navy } },
              { key: 'loginTime', label: 'Login Time', width: 130, cellStyle: { overflow: 'visible' },
                render: (rec: any) => <EditTimeCell rec={rec} onSaved={() => fetchData(true)} /> },
              { key: 'status', label: 'Status', width: 100, render: (rec: any) => {
                const s = rec.status === 'PRESENT' ? { bg: '#E6F4F6', color: '#0E7490' }
                  : rec.status === 'LATE'   ? { bg: '#FEF3C7', color: '#B45309' }
                  : rec.status === 'ABSENT' ? { bg: '#FEE2E2', color: '#DC2626' }
                  : rec.status === 'LEAVE'  ? { bg: '#DBEAFE', color: '#1565C0' } : { bg: '#F3F4F6', color: '#6B7280' }
                return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: s.bg, color: s.color }}>{rec.status}</span>
              } },
              { key: 'isLate', label: 'Late', width: 76, render: (rec: any) => rec.isLate
                ? <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: P.brick + '18', color: P.brick, border: `1px solid ${P.brick}40` }}>{rec.lateMinutes}m</span>
                : <span style={{ fontSize: 12, color: '#94A3B8' }}>No</span> },
              { key: 'approvalStatus', label: 'Approval', width: 104, render: (rec: any) => {
                const s = rec.approvalStatus === 'approved' ? { bg: '#F0FDF4', color: '#16A34A' }
                  : rec.approvalStatus === 'rejected' ? { bg: '#FEF2F2', color: '#DC2626' } : { bg: '#F1F5F9', color: '#64748B' }
                return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: s.bg, color: s.color }}>{rec.approvalStatus}</span>
              } },
              { key: 'actions', label: 'Actions', width: 190, resizable: false, render: (rec: any) => rec.approvalStatus !== 'pending' ? null : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button onClick={() => approveDirect(rec.id)}
                    style={{ padding: '3px 10px', borderRadius: 6, background: '#16A34A', color: '#fff', border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>
                    Approve
                  </button>
                  <button onClick={() => setConfirm({ id: rec.id, name: rec.userName })}
                    style={{ padding: '3px 10px', borderRadius: 6, background: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>
                    Mark Absent
                  </button>
                </div>
              ) },
            ]}
          />
        </div>
      </div>

      </>)} {/* end attendance section */}

      {moduleTab === 'leaves' && (<>

        {/* Leave Stat cards */}
        <div style={{ display: 'flex', gap: 12, flexShrink: 0, marginBottom: 16 }}>
          <StatCard label="Total"    value={leaveSummary.total}    border="#0891B2" fill="#A5D8DD" textColor="#111827" on={leaveSTab === 'all'} onClick={() => setLeaveSTab('all')} />
          <StatCard label="Pending"  value={leaveSummary.pending}  border="#1565C0" fill="#BDDAF8" textColor="#111827" on={leaveSTab === 'pending'} onClick={() => setLeaveSTab('pending')} />
          <StatCard label="Approved" value={leaveSummary.approved} border="#16A34A" fill="#BBF0D6" textColor="#111827" on={leaveSTab === 'approved'} onClick={() => setLeaveSTab('approved')} />
          <StatCard label="Rejected" value={leaveSummary.rejected} border="#DC2626" fill="#FECACA" textColor="#111827" on={leaveSTab === 'rejected'} onClick={() => setLeaveSTab('rejected')} />
        </div>

        {/* Leave Filters */}
        <div style={{ flexShrink: 0, marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: P.teal, borderRadius: 40, padding: '5px 8px', flexWrap: 'nowrap' }}>
            {STATUS_TABS.map(({ key, label }) => (
              <button key={key} type="button" onClick={() => setLeaveSTab(key)}
                style={{ flexShrink: 0, padding: '4px 12px', borderRadius: 40, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: '"Aptos", sans-serif', transition: 'all .15s', whiteSpace: 'nowrap', background: leaveSTab === key ? P.navy : 'transparent', color: leaveSTab === key ? '#fff' : 'rgba(255,255,255,0.85)' }}>
                {label}
              </button>
            ))}
            <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />
            <div style={{ position: 'relative', flex: 1, minWidth: 160, maxWidth: 220 }}>
              <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="rgba(255,255,255,0.8)" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
              <input type="text" placeholder="Search…" value={leaveSearch} onChange={e => setLeaveSearch(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', paddingLeft: 28, paddingRight: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 30, border: '1.5px solid rgba(255,255,255,0.35)', fontSize: 12, outline: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff', fontFamily: '"Aptos", sans-serif' }} />
            </div>
            <button onClick={() => fetchLeaves()} disabled={leaveLoading}
              style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 14px', borderRadius: 30, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, fontFamily: '"Aptos", sans-serif', background: 'rgba(255,255,255,0.2)', color: '#fff', opacity: leaveLoading ? 0.6 : 1 }}>
              {leaveLoading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Leave Table */}
        <div style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ overflowX: 'auto' }}>
            <DataTable
              id="leaveApproval" minWidth={860} rows={leaveFiltered} loading={leaveLoading}
              stickyHeader containerStyle={{ border: 'none', borderRadius: 0 }}
              rowKey={(l: any) => l.id}
              emptyText="No leave applications found."
              columns={[
                { key: 'n', label: '#', width: 48, resizable: false,
                  cellStyle: { color: '#94A3B8' }, render: (_l: any, i: number) => i + 1 },
                { key: 'applicant', label: 'Applicant', width: 160,
                  cellStyle: { fontWeight: 700, color: P.navy }, render: (l: any) => <PersonLink id={l.applicant?.id}>{fullName(l.applicant)}</PersonLink> },
                { key: 'role', label: 'Role', width: 170, render: (l: any) => {
                  const s = rolePill(l.applicant?.role)
                  return <span style={{ display: 'inline-flex', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: s.bg, color: s.color }}>{staffRole(l.applicant?.role, l.applicant?.managerType ?? l.applicant?.agentType)}</span>
                } },
                { key: 'leaveType', label: 'Type', width: 100, cellStyle: { textTransform: 'capitalize', color: P.navy } },
                { key: 'fromDate', label: 'From', width: 100, cellStyle: { color: P.navy }, render: (l: any) => l.fromDate?.split('T')[0] },
                { key: 'toDate',   label: 'To',   width: 100, cellStyle: { color: P.navy }, render: (l: any) => l.toDate?.split('T')[0] },
                { key: 'days', label: 'Days', width: 64, cellStyle: { fontWeight: 700, color: P.navy } },
                { key: 'reason', label: 'Reason', width: 190, cellStyle: { color: P.navy } },
                { key: 'status', label: 'Status', width: 104, render: (l: any) => {
                  const s = l.status === 'approved' ? { bg: '#F0FDF4', color: '#16A34A' }
                    : l.status === 'rejected' ? { bg: '#FEF2F2', color: '#DC2626' } : { bg: '#F1F5F9', color: '#64748B' }
                  return <span style={{ display: 'inline-flex', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 700, background: s.bg, color: s.color, textTransform: 'capitalize' }}>{l.status}</span>
                } },
                { key: 'actions', label: 'Actions', width: 170, resizable: false, render: (l: any) => l.status !== 'pending' ? null : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button onClick={() => setLeaveConfirm({ id: l.id, action: 'approve', name: fullName(l.applicant) })}
                      style={{ padding: '3px 10px', borderRadius: 6, background: '#16A34A', color: '#fff', border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>
                      Approve
                    </button>
                    <button onClick={() => { setLeaveConfirm({ id: l.id, action: 'reject', name: fullName(l.applicant) }); setLeaveReason('') }}
                      style={{ padding: '3px 10px', borderRadius: 6, background: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>
                      Reject
                    </button>
                  </div>
                ) },
              ]}
            />
          </div>
        </div>

      </>)} {/* end leaves section */}

      {/* Bulk Approve confirm dialog */}
      {bulkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !bulkActing && setBulkConfirm(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full text-center border border-gray-200">
            <div className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4"
              style={{ background: 'linear-gradient(135deg, #15803d, #16a34a)' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" style={{ width: 28, height: 28 }}>
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            </div>
            <h3 className="text-base font-bold text-gray-800 mb-2" style={{ fontFamily: '"Aptos", sans-serif' }}>
              Approve All Pending
            </h3>
            <p className="text-sm text-gray-500 mb-1">
              You are about to approve
            </p>
            <p className="text-2xl font-black mb-1" style={{ color: '#15803d', fontFamily: '"Aptos", sans-serif' }}>
              {pendingRecords.length} record{pendingRecords.length !== 1 ? 's' : ''}
            </p>
            <p className="text-xs text-gray-400 mb-5">for {rangeLabel}</p>
            <div className="flex gap-3 justify-center">
              <button onClick={() => setBulkConfirm(false)} disabled={bulkActing}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50">
                Cancel
              </button>
              <button onClick={doBulkApprove} disabled={bulkActing}
                className="px-5 py-2 rounded-lg text-sm font-semibold text-white transition-colors disabled:opacity-50"
                style={{ background: 'linear-gradient(90deg, #15803d, #16a34a)' }}>
                {bulkActing ? 'Approving…' : 'Approve All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm dialog. Mark Absent only; Approve is now a direct one-click action */}
      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !acting && setConfirm(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full text-center border border-gray-200">
            <div className="text-4xl mb-3">🚫</div>
            <h3 className="text-base font-bold text-gray-800 mb-2">Mark as Absent</h3>
            <p className="text-sm text-gray-500 mb-5">
              Mark {confirm.name} as Absent? This will override their logged-in attendance.
            </p>
            <div className="flex gap-3 justify-center">
              <button onClick={() => setConfirm(null)} disabled={acting}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50">
                Cancel
              </button>
              <button onClick={doAction} disabled={acting}
                className="px-5 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 bg-red-600 text-white hover:bg-red-700">
                {acting ? 'Processing…' : 'Mark Absent'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave confirm dialog */}
      {leaveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !leaveActing && setLeaveConfirm(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full border border-gray-200">
            <div className="text-3xl mb-3 text-center">{leaveConfirm.action === 'approve' ? '✅' : '🚫'}</div>
            <h3 className="text-base font-bold text-gray-800 mb-2 text-center" style={{ fontFamily: '"Aptos", sans-serif' }}>
              {leaveConfirm.action === 'approve' ? 'Approve Leave' : 'Reject Leave'}
            </h3>
            <p className="text-sm text-gray-500 mb-4 text-center">
              {leaveConfirm.action === 'approve'
                ? `Approve leave application for ${leaveConfirm.name}?`
                : `Reject leave application for ${leaveConfirm.name}?`}
            </p>
            {leaveConfirm.action === 'reject' && (
              <div className="mb-4">
                <label className="block text-xs font-bold uppercase tracking-widest text-gray-500 mb-1">Rejection Reason (optional)</label>
                <textarea
                  rows={2}
                  value={leaveReason}
                  onChange={e => setLeaveReason(e.target.value)}
                  placeholder="Enter reason…"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none resize-none focus:border-red-400"
                  style={{ fontFamily: '"Aptos", sans-serif' }}
                />
              </div>
            )}
            <div className="flex gap-3 justify-center">
              <button onClick={() => setLeaveConfirm(null)} disabled={leaveActing}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50">
                Cancel
              </button>
              <button onClick={doLeaveAction} disabled={leaveActing}
                className={`px-5 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 text-white ${leaveConfirm.action === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}>
                {leaveActing ? 'Processing…' : leaveConfirm.action === 'approve' ? 'Approve' : 'Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

