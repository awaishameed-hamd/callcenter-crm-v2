'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import type ExcelJS from 'exceljs'
import { fitXLSX } from '@/components/accounting/shared'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import { useColumnWidths } from '@/components/ui/useColumnWidths'
import { useAuth } from '@/contexts/AuthContext'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { formatTime12h } from '@/lib/utils'
import { fullName } from '@crm/shared'
import { pktToday, addDaysStr, periodDates } from '@/lib/format'
import { staffRole, rolePill, hasHrDesk, isHrManager, canManageAttendance } from '@/lib/roles'
import { FilterDate } from '@/components/ui/PageChrome'
import { errText } from '@/components/accounting/arShared'

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December']
const MODULE_START_YEAR  = 2026
const MODULE_START_MONTH = 1



/** A half day is kept as a present day with halfDay set (user, 2026-12-17); shown as its own status. */
const shownStatus = (r: any) => r.halfDay && (r.status === 'PRESENT' || r.status === 'LATE') ? 'HALF_DAY' : r.status

function statusLabel(s: string) {
  if (s === 'PRESENT') return 'Present'
  if (s === 'LATE')    return 'Late'
  if (s === 'HALF_DAY') return 'Half Day'
  if (s === 'ABSENT')  return 'Absent'
  if (s === 'LEAVE')   return 'Leave'
  if (s === 'HOLIDAY') return 'Holiday'
  if (s === 'PENDING') return 'Pending'
  return s
}

const STATUS_STYLE: Record<string, { bg: string; color: string }> = {
  PRESENT: { bg: '#D1FAE5', color: '#065F46' },
  LATE:    { bg: '#FEF3C7', color: '#92400E' },
  HALF_DAY: { bg: '#CCFBF1', color: '#115E59' },
  ABSENT:  { bg: '#FEE2E2', color: '#991B1B' },
  LEAVE:   { bg: '#DBEAFE', color: '#1E40AF' },
  HOLIDAY: { bg: '#EDE9FE', color: '#5B21B6' },
  PENDING: { bg: '#E0E7FF', color: '#3730A3' },
}

// ── Per-employee aggregated summary ───────────────────────────────────────────
interface EmpSummary {
  userId:    string
  userName:  string
  userRole:  string
  userType?: string | null
  isActive:  boolean
  joinDate?: string
  present:   number
  late:      number
  absent:    number
  leave:     number
  holiday:   number
  records:   any[]
}

function buildSummaries(records: any[]): EmpSummary[] {
  const map = new Map<string, EmpSummary>()
  for (const r of records) {
    if (!map.has(r.userId)) {
      map.set(r.userId, { userId: r.userId, userName: r.userName, userRole: r.userRole, userType: r.userType, isActive: r.isActive ?? true, joinDate: r.joinDate, present: 0, late: 0, absent: 0, leave: 0, holiday: 0, records: [] })
    }
    const s = map.get(r.userId)!
    s.records.push(r)
    if (r.status === 'PRESENT')  s.present++
    if (r.status === 'LATE')   { s.late++;  s.present++ }
    if (r.status === 'ABSENT')   s.absent++
    if (r.status === 'LEAVE')    s.leave++
    if (r.status === 'HOLIDAY')  s.holiday++
  }
  return Array.from(map.values())   // already in the staff order: records come by date, then directors, managers, support, agents by ID
}

// ── Opening Balance Modal ─────────────────────────────────────────────────────
interface OpeningRow { userId: string; userName: string; userRole: string; userType?: string | null; presents: number; late: number; absents: number; leaves: number; workingDays: number }

function OpeningBalanceModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [rows,    setRows]    = useState<OpeningRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [toast,   setToast]   = useState('')

  useEffect(() => {
    Promise.all([
      api.get('/users', { params: { status: 'active', perPage: 'all' } }),
      api.get('/attendance/opening'),
    ]).then(([usersRes, openingsRes]) => {
      const users    = (usersRes.data?.data ?? usersRes.data ?? []).filter((u: any) => u.attendanceApplicable)
      const openings: Record<string, any> = {}
      ;(openingsRes.data?.data ?? openingsRes.data ?? []).forEach((o: any) => { openings[o.userId] = o })
      setRows(users.map((u: any) => ({
        userId:     u.id,
        userName:   fullName(u),
        userRole:   u.role,
        userType:   u.managerType ?? u.agentType ?? null,
        presents:   openings[u.id]?.presents    ?? 0,
        late:       openings[u.id]?.late        ?? 0,
        absents:    openings[u.id]?.absents     ?? 0,
        leaves:     openings[u.id]?.leaves      ?? 0,
        workingDays:openings[u.id]?.workingDays ?? 0,
      })))
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  function update(userId: string, field: keyof OpeningRow, val: string) {
    const num = Math.max(0, parseInt(val, 10) || 0)
    setRows(prev => prev.map(r => r.userId === userId ? { ...r, [field]: num } : r))
  }

  async function save() {
    setSaving(true)
    try {
      await Promise.all(rows.map(r =>
        api.put(`/attendance/opening/${r.userId}`, {
          presents: r.presents, late: r.late, absents: r.absents, leaves: r.leaves, workingDays: r.workingDays,
        })
      ))
      setToast('Opening balances saved.')
      setTimeout(() => { onSaved(); onClose() }, 800)
    } catch { setToast('Failed to save.') }
    finally { setSaving(false) }
  }

  const numInput = (row: OpeningRow, field: keyof OpeningRow) => (
    <input
      type="number" min={0} value={row[field] as number}
      onChange={e => update(row.userId, field, e.target.value)}
      style={{ width: 64, padding: '4px 8px', borderRadius: 6, border: `1px solid ${P.border}`, fontSize: 12, textAlign: 'center', fontFamily: '"Aptos", sans-serif', color: P.navy, outline: 'none' }}
    />
  )

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(19,46,87,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 16px', overflowY: 'auto' }}>
      <div style={{ background: '#F8FAFC', borderRadius: 18, width: '100%', maxWidth: 860, boxShadow: '0 32px 80px rgba(0,0,0,0.28)', marginBottom: 24 }}>
        {/* Header */}
        <div style={{ padding: '16px 24px', background: 'linear-gradient(135deg, #DDE3EC 0%, #D0D8E4 100%)', borderRadius: '18px 18px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${P.border}` }}>
          <div>
            <h2 style={{ margin: 0, fontFamily: '"Aptos", sans-serif', fontSize: 17, fontWeight: 900, color: P.navy }}>Opening Details</h2>
          </div>
          <button onClick={onClose} style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 22, color: P.textMuted, lineHeight: 1 }}>×</button>
        </div>

        {/* Table */}
        <div style={{ overflowY: 'auto', maxHeight: '60vh' }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: P.textMuted, fontSize: 13 }}>Loading…</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: '"Aptos", sans-serif' }}>
              <thead>
                <tr style={{ background: '#F2AC18', position: 'sticky', top: 0, zIndex: 1 }}>
                  {['Name', 'Role', 'Present', 'Late', 'Absent', 'Leave', 'Working Days'].map(h => (
                    <th key={h} style={{ padding: '8px 14px', textAlign: h === 'Name' || h === 'Role' ? 'left' : 'center', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#1a1a1a', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.userId} style={{ background: i % 2 === 0 ? '#fff' : '#FAFCFC', borderBottom: `1px solid ${P.border}30` }}>
                    <td style={{ padding: '6px 12px', fontWeight: 700, color: P.navy }}>{r.userName}</td>
                    <td style={{ padding: '6px 12px' }}>
                      <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 9999, background: '#E8EAED', color: P.textMuted }}>{staffRole(r.userRole, r.userType)}</span>
                    </td>
                    <td style={{ padding: '6px 12px', textAlign: 'center' }}>{numInput(r, 'presents')}</td>
                    <td style={{ padding: '6px 12px', textAlign: 'center' }}>{numInput(r, 'late')}</td>
                    <td style={{ padding: '6px 12px', textAlign: 'center' }}>{numInput(r, 'absents')}</td>
                    <td style={{ padding: '6px 12px', textAlign: 'center' }}>{numInput(r, 'leaves')}</td>
                    <td style={{ padding: '6px 12px', textAlign: 'center' }}>{numInput(r, 'workingDays')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '14px 24px', borderTop: `1px solid ${P.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#fff', borderRadius: '0 0 18px 18px' }}>
          <span style={{ fontSize: 12, color: toast.includes('Failed') ? '#DC2626' : '#16A34A', fontFamily: '"Aptos", sans-serif', fontWeight: 600 }}>{toast}</span>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={onClose} style={{ padding: '8px 18px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.textMuted, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>Cancel</button>
            <button onClick={save} disabled={saving || loading} style={{ padding: '8px 22px', borderRadius: 8, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontSize: 13, fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1, fontFamily: '"Aptos", sans-serif' }}>
              {saving ? 'Saving…' : 'Save All'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Date-range Detail Modal (table view, can span months) ─────────────────────
function RangeDetailModal({ emp, label, onClose }: { emp: EmpSummary; label: string; onClose: () => void }) {
  // Group records by month label
  const grouped = useMemo(() => {
    const map = new Map<string, any[]>()
    const sorted = [...emp.records].sort((a, b) => a.date.localeCompare(b.date))
    for (const r of sorted) {
      const [y, m] = r.date.split('-')
      const key = `${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(r)
    }
    return Array.from(map.entries())
  }, [emp.records])

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

  return (
    <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>
      {/* Header */}
      <div style={{ background: '#64748B', padding: '10px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ fontFamily: "'Aptos', sans-serif", fontSize: 22, fontWeight: 800, display: 'inline-block', color: '#F1F5F9', letterSpacing: '0.04em', margin: 0 }}>
            {emp.userName}
          </h2>
          <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 700, fontFamily: '"Aptos", sans-serif' }}>
            {staffRole(emp.userRole, emp.userType)}
          </span>
          <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 600, fontFamily: '"Aptos", sans-serif' }}>
            {label}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 12 }}>
          {[
            { label: 'Present', val: emp.present },
            { label: 'Absent',  val: emp.absent  },
            { label: 'Late',    val: emp.late    },
            { label: 'Leave',   val: emp.leave   },
            { label: 'Holiday', val: emp.holiday ?? 0 },
          ].map(({ label, val }) => (
            <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 14, fontFamily: '"Aptos", sans-serif' }}>{val}</span>
              <span style={{ color: '#CBD5E1', fontWeight: 600, fontFamily: '"Aptos", sans-serif' }}>{label}</span>
            </span>
          ))}
          <button onClick={onClose} style={{
            marginLeft: 8, cursor: 'pointer', color: '#E2E8F0', fontWeight: 700,
            background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)',
            borderRadius: 8, padding: '4px 12px', fontSize: 12,
            fontFamily: '"Aptos", sans-serif', display: 'flex', alignItems: 'center', gap: 5,
          }}>
            ← Back
          </button>
        </div>
      </div>

      {/* Records table grouped by month */}
      <div style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 280px)', padding: '16px 20px' }}>
        {grouped.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 0', color: P.textMuted, fontSize: 13, fontFamily: '"Aptos", sans-serif' }}>
            No records found.
          </div>
        ) : grouped.map(([monthLabel, recs]) => (
          <div key={monthLabel} style={{ marginBottom: 20 }}>
            {/* Month header */}
            <div style={{
              padding: '5px 12px', background: P.navy, borderRadius: 8, marginBottom: 8,
              fontFamily: '"Aptos", sans-serif', fontSize: 12, fontWeight: 700,
              color: '#F2AC18', letterSpacing: '0.07em', textTransform: 'uppercase',
              display: 'inline-block',
            }}>
              {monthLabel}
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: '"Aptos", sans-serif' }}>
              <thead>
                <tr style={{ background: '#F8FAFC' }}>
                  {['Date', 'Day', 'Status', 'Login Time', 'Late Min.', 'Notes'].map(h => (
                    <th key={h} style={{ padding: '6px 12px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: P.textMuted, textTransform: 'uppercase', letterSpacing: '0.07em', borderBottom: `1px solid ${P.border}` }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recs.map((r, i) => {
                  const st = STATUS_STYLE[shownStatus(r)] ?? { bg: '#F3F4F6', color: '#6B7280' }
                  const dayName = DAY_NAMES[new Date(r.date + 'T00:00:00').getDay()]
                  return (
                    <tr key={r.id} style={{ background: i % 2 === 0 ? '#fff' : '#FAFCFC', borderBottom: `1px solid ${P.border}30` }}>
                      <td style={{ padding: '6px 12px', color: P.navy, fontWeight: 600 }}>{r.date}</td>
                      <td style={{ padding: '6px 12px', color: P.textMuted, fontSize: 12 }}>{dayName}</td>
                      <td style={{ padding: '6px 12px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 700, background: st.bg, color: st.color }}>
                          {statusLabel(shownStatus(r))}
                        </span>
                      </td>
                      <td style={{ padding: '6px 12px', color: P.textMuted, fontSize: 12 }}>{formatTime12h(r.loginTime) ?? ''}</td>
                      <td style={{ padding: '6px 12px', color: r.lateMinutes ? '#d97706' : P.textMuted, fontSize: 12, fontWeight: r.lateMinutes ? 700 : 400 }}>
                        {r.lateMinutes ? `${r.lateMinutes}m` : ''}
                      </td>
                      <td style={{ padding: '6px 12px', color: P.textMuted, fontSize: 12 }}>{r.notes ?? ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Monthly Detail Modal (calendar view) ──────────────────────────────────────
function DetailModal({ emp, month, year, onClose }: { emp: EmpSummary; month: number; year: number; onClose: () => void }) {
  const { user: authUser } = useAuth()
  // Call-center rule: only the HR desk edits attendance, and never their own
  const canEdit   = canManageAttendance(authUser, { id: emp.userId, role: emp.userRole })
  const canCreate = canEdit
  const [records, setRecords] = useState<any[]>(emp.records)
  const [editId,      setEditId]      = useState<string | null | 'NEW'>(null)
  const [editDate,    setEditDate]    = useState<string>('')
  const [editForm,    setEditForm]    = useState({ status: 'PRESENT', loginTime: '', notes: '' })
  const [saving,      setSaving]      = useState(false)
  const [editErr,     setEditErr]     = useState('')

  const daysInMonth = new Date(year, month, 0).getDate()
  const firstDay    = new Date(year, month - 1, 1).getDay()

  // Days that can be added or edited: Attendance Editing (Daily Attendance, Attendance Time tab) for this role, the same rule the
  // server checks (editDaysOf in attendance.service); Pakistan dates, as on the server
  const [editDays, setEditDays] = useState(0)
  useEffect(() => {
    api.get('/attendance/settings').then(r => {
      let map: Record<string, number> = { ADMIN: 30, DIRECTOR: 30, HR_MANAGER: 7, MANAGER: 7 }
      try { map = { ...map, ...JSON.parse((r.data?.data ?? r.data)?.edit_days ?? '{}') } } catch { /* bad value: defaults */ }
      setEditDays(map[isHrManager(authUser) ? 'HR_MANAGER' : authUser?.role ?? ''] ?? 0)
    }).catch(() => {})
  }, [authUser?.role, authUser?.managerType])
  const todayStr2 = pktToday()
  const sevenDaysAgo = editDays > 0 ? addDaysStr(todayStr2, -editDays) : '9999-12-31'   // 0 days: nothing editable

  const dayMap = useMemo(() => {
    const m: Record<number, any> = {}
    records.forEach(r => { m[parseInt(r.date.split('-')[2], 10)] = r })
    return m
  }, [records])

  const CAL_MAP: Record<string, { bg: string; pill: string; pillText: string; dayColor: string; label: string }> = {
    PRESENT:    { bg: '#bbf7d0', pill: '#16a34a', pillText: '#fff', dayColor: '#14532d', label: 'Present'    },
    LATE:       { bg: '#fde68a', pill: '#d97706', pillText: '#fff', dayColor: '#78350f', label: 'Late'       },
    HALF_DAY:   { bg: '#99f6e4', pill: '#0d9488', pillText: '#fff', dayColor: '#134e4a', label: 'Half Day'   },
    ABSENT:     { bg: '#fecaca', pill: '#dc2626', pillText: '#fff', dayColor: '#7f1d1d', label: 'Absent'     },
    LEAVE:      { bg: '#bfdbfe', pill: '#2563eb', pillText: '#fff', dayColor: '#1e3a8a', label: 'Leave'      },
    HOLIDAY:    { bg: '#ddd6fe', pill: '#7c3aed', pillText: '#fff', dayColor: '#4c1d95', label: 'Holiday'    },
    WEEKEND:    { bg: '#e2e8f0', pill: '#64748b', pillText: '#fff', dayColor: '#475569', label: 'Off'        },
    NOT_JOINED: { bg: '#fef3c7', pill: '#b45309', pillText: '#fff', dayColor: '#78350f', label: 'Not Joined' },
    PENDING:    { bg: '#e0e7ff', pill: '#4f46e5', pillText: '#fff', dayColor: '#312e81', label: 'Pending'    },   // not approved yet: counted nowhere
  }
  const todayStr = todayStr2   // Pakistan date (the UTC one marked yesterday as today until 5 AM)

  function openEdit(rec: any) {
    setEditId(rec.id)
    setEditDate(rec.date)
    setEditErr('')
    // Late is not picked: the server works it out from the login time, as payroll charges it
    const marked = shownStatus({ ...rec, status: rec.markedStatus ?? rec.status })
    setEditForm({ status: marked === 'LATE' ? 'PRESENT' : marked, loginTime: rec.loginTime ?? rec.savedLogin ?? '', notes: rec.notes ?? '' })   // a rejected day's real login time comes back
  }

  function openCreate(dateStr: string) {
    setEditId('NEW')
    setEditDate(dateStr)
    setEditErr('')
    // Only ever used for gap-filling days with no record (Absent/Not Joined), default to 10 AM
    setEditForm({ status: 'PRESENT', loginTime: '10:00', notes: '' })
  }

  async function saveEdit() {
    if (!editId) return
    const came = editForm.status === 'PRESENT' || editForm.status === 'HALF_DAY'
    if (came && !editForm.loginTime) { setEditErr('Pick the login time.'); return }
    setSaving(true)
    setEditErr('')
    try {
      // Absent or leave clears the login time; a cleared note is saved cleared
      const payload = { status: came ? 'PRESENT' : editForm.status, halfDay: editForm.status === 'HALF_DAY', loginTime: came ? editForm.loginTime : '', notes: editForm.notes }
      if (editId === 'NEW') await api.post('/attendance/create', { userId: emp.userId, date: editDate, ...payload })
      else await api.patch(`/attendance/${editId}`, payload)
      // Show the server's day (status, late minutes), not a guess from the form
      const { data } = await api.get('/attendance/report', { params: { month, year, userId: emp.userId } })
      setRecords(data.data ?? [])
      setEditId(null)
    } catch (e) { setEditErr(errText(e, 'Could not save. Try again.')) } finally { setSaving(false) }
  }

  const isWeekendDay = (dateStr: string) => {
    const day = new Date(dateStr + 'T00:00:00').getDay()
    return day === 0 || day === 6
  }

  const summary = useMemo(() => {
    let present = 0, late = 0, absent = 0, leave = 0, holiday = 0, half = 0
    records.forEach(r => {
      if (shownStatus(r) === 'HALF_DAY') half++
      if (r.status === 'PRESENT') present++
      if (r.status === 'LATE')  { late++; present++ }
      if (r.status === 'ABSENT')  absent++
      if (r.status === 'LEAVE')   leave++
      if (r.status === 'HOLIDAY') holiday++
    })
    return { present, late, absent, leave, holiday, half }
  }, [records])

  return (
    <>
    <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>
        <div style={{ background: '#64748B', padding: '10px 20px', borderBottom: `1px solid ${P.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <h2 style={{ fontFamily: "'Aptos', sans-serif", fontSize: 22, fontWeight: 800, display: 'inline-block', color: '#F1F5F9', letterSpacing: '0.04em', margin: 0 }}>
              {emp.userName}
            </h2>
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 700, fontFamily: '"Aptos", sans-serif' }}>
              {staffRole(emp.userRole, emp.userType)}
            </span>
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 600, fontFamily: '"Aptos", sans-serif' }}>
              {MONTH_NAMES[month - 1]} {year}
            </span>
            {canEdit && (
              <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.15)', color: '#E2E8F0', fontWeight: 700, border: '1px solid rgba(255,255,255,0.25)', fontFamily: '"Aptos", sans-serif' }}>
                ✎ Edit Mode
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 12 }}>
            {[
              { label: 'Present', val: summary.present },
              { label: 'Absent',  val: summary.absent  },
              { label: 'Late',    val: summary.late    },
              { label: 'Half Day', val: summary.half   },
              { label: 'Leave',   val: summary.leave   },
              { label: 'Holiday', val: summary.holiday },
            ].map(({ label, val }) => (
              <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 14, fontFamily: '"Aptos", sans-serif' }}>{val}</span>
                <span style={{ color: '#CBD5E1', fontWeight: 600, fontFamily: '"Aptos", sans-serif' }}>{label}</span>
              </span>
            ))}
            <button onClick={onClose} style={{
              marginLeft: 8, cursor: 'pointer', color: '#E2E8F0', fontWeight: 700,
              background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)',
              borderRadius: 8, padding: '4px 12px', fontSize: 12,
              fontFamily: '"Aptos", sans-serif', display: 'flex', alignItems: 'center', gap: 5,
            }}>
              ← Back
            </button>
          </div>
        </div>

        <div style={{ overflowY: 'auto', flex: 1, padding: '16px 20px 24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5, marginBottom: 8 }}>
            {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
              <div key={d} style={{ textAlign: 'center', padding: '7px 0', fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', color: P.navy, fontFamily: '"Aptos", sans-serif', borderBottom: `2px solid ${P.gold}` }}>{d}</div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5 }}>
            {Array.from({ length: firstDay }).map((_, i) => <div key={`e${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(d => {
              const dateStr    = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`
              const rec        = dayMap[d]
              const isNotJoined = !rec && !!emp.joinDate && dateStr < emp.joinDate
              const weekend    = !rec && !isNotJoined && isWeekendDay(dateStr)
              const status     = isNotJoined ? 'NOT_JOINED' : rec ? shownStatus(rec) : weekend ? 'WEEKEND' : null
              const cs         = status ? (CAL_MAP[status] ?? null) : null
              const isToday    = dateStr === todayStr
              const inEditWin = canEdit && dateStr >= sevenDaysAgo && dateStr <= todayStr2

              return (
                <div key={d} style={{ minHeight: 86, borderRadius: 10, background: cs ? cs.bg : '#F8FAFC', border: isToday ? `2px solid ${P.teal}` : '1.5px solid #E2E8F0', boxShadow: isToday ? `0 0 0 3px ${P.teal}18` : '0 1px 2px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '7px 8px 8px', position: 'relative' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 13, fontWeight: 800, color: isToday ? P.teal : (cs?.dayColor ?? '#cbd5e1'), fontFamily: '"Aptos", sans-serif', lineHeight: 1 }}>
                      {isToday
                        ? <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: '50%', background: P.teal, color: '#fff', fontSize: 11, fontWeight: 900 }}>{d}</span>
                        : d}
                    </span>
                    {cs?.pill && (
                      <span style={{ padding: '2px 7px', borderRadius: 6, background: cs.pill, color: cs.pillText, fontSize: 9, fontWeight: 800, fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                        {cs.label}
                      </span>
                    )}
                  </div>
                  <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {rec?.loginTime && (
                      <span style={{ fontSize: 16, fontWeight: 900, color: cs?.dayColor ?? P.navy, fontFamily: '"Aptos", sans-serif', letterSpacing: '0.05em' }}>
                        {formatTime12h(rec.loginTime)}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'center', minHeight: 18 }}>
                    {rec?.isLate && (
                      <span style={{ padding: '1px 7px', borderRadius: 5, background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a', fontSize: 9, fontWeight: 800, fontFamily: '"Aptos", sans-serif' }}>
                        {rec.lateMinutes}m
                      </span>
                    )}
                  </div>
                  {rec?.editedById && (
                    <span style={{ position: 'absolute', top: 7, right: 7, width: 6, height: 6, borderRadius: '50%', background: P.gold }} title="Edited" />
                  )}
                  {inEditWin && rec && !String(rec.id).startsWith('holiday:') && (
                    <button onClick={() => openEdit(rec)} style={{ position: 'absolute', bottom: 5, right: 5, display: 'flex', alignItems: 'center', gap: 3, padding: '2px 7px', borderRadius: 5, fontSize: 10, fontWeight: 700, background: 'rgba(30,132,150,0.12)', color: P.teal, border: `1px solid ${P.teal}55`, cursor: 'pointer', fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em', lineHeight: 1.4 }}
                      onMouseEnter={e => { e.currentTarget.style.background = P.teal; e.currentTarget.style.color = '#fff' }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'rgba(30,132,150,0.12)'; e.currentTarget.style.color = P.teal }}>
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                        <path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
                      </svg>
                      Edit
                    </button>
                  )}
                  {canCreate && dateStr >= sevenDaysAgo && dateStr <= todayStr2 && !rec && (
                    <button onClick={() => openCreate(dateStr)} style={{ position: 'absolute', bottom: 5, right: 5, display: 'flex', alignItems: 'center', gap: 3, padding: '2px 7px', borderRadius: 5, fontSize: 10, fontWeight: 700, background: 'rgba(242,172,24,0.12)', color: '#b45309', border: '1px solid rgba(242,172,24,0.4)', cursor: 'pointer', fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em', lineHeight: 1.4 }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#F2AC18'; e.currentTarget.style.color = '#fff' }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'rgba(242,172,24,0.12)'; e.currentTarget.style.color = '#b45309' }}>
                      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                      Add
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {editId && (() => {
        const OPTIONS = [
          { key: 'PRESENT',  label: 'Present',  color: '#16a34a', tint: '#f0fdf4', hint: 'Late is worked out from the login time.' },
          { key: 'HALF_DAY', label: 'Half Day', color: '#0d9488', tint: '#f0fdfa', hint: "Half a day's basic is cut in payroll. Late is not charged." },
          { key: 'ABSENT',   label: 'Absent',   color: '#dc2626', tint: '#fef2f2', hint: 'This day is not paid.' },
          { key: 'LEAVE',    label: 'Leave',    color: '#2563eb', tint: '#eff6ff', hint: 'Paid while within the paid leaves allowed.' },
        ]
        const came = editForm.status === 'PRESENT' || editForm.status === 'HALF_DAY'
        const pick = OPTIONS.find(o => o.key === editForm.status) ?? OPTIONS[0]
        const when = new Date(`${editDate}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        const lbl = { display: 'block', fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: P.textMuted, marginBottom: 8 } as const
        const box = { boxSizing: 'border-box', border: `1.5px solid ${P.border}`, borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 600, outline: 'none', fontFamily: 'inherit', color: P.textHeading, background: '#F8FAFC' } as const
        const close = () => { if (!saving) setEditId(null) }
        return (
          <div onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(3px)' }}>
            <div role="dialog" aria-label={editId === 'NEW' ? 'Add attendance' : 'Edit attendance'} onClick={e => e.stopPropagation()}
              style={{ background: '#fff', borderRadius: 18, width: 460, maxWidth: 'calc(100vw - 32px)', boxShadow: '0 24px 64px rgba(15,23,42,0.3)', overflow: 'hidden', fontFamily: '"Aptos", sans-serif' }}>
              <div style={{ background: `linear-gradient(135deg, ${P.navy} 0%, ${P.deepTeal} 100%)`, padding: '18px 20px 18px 22px', display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 42, height: 42, borderRadius: 12, background: 'rgba(255,255,255,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /><path d="m9 16 2 2 4-4" />
                  </svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 17, fontWeight: 800, color: '#fff', letterSpacing: '0.02em' }}>{editId === 'NEW' ? 'Add Attendance' : 'Edit Attendance'}</div>
                  <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.78)', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{emp.userName}, {when}</div>
                </div>
                <button onClick={close} aria-label="Close" style={{ width: 32, height: 32, borderRadius: 10, border: 'none', background: 'rgba(255,255,255,0.14)', color: '#fff', fontSize: 18, lineHeight: 1, cursor: 'pointer', flexShrink: 0 }}>×</button>
              </div>

              <div style={{ padding: '20px 22px 6px' }}>
                <div style={lbl}>Status</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  {OPTIONS.map(o => {
                    const on = editForm.status === o.key
                    return (
                      <button key={o.key} type="button" aria-pressed={on} onClick={() => setEditForm(f => ({
                        ...f, status: o.key,
                        // Switching to a day they came in from one with no login time (Absent, Not Joined): 10 AM
                        loginTime: (o.key === 'PRESENT' || o.key === 'HALF_DAY') && !f.loginTime ? '10:00' : f.loginTime,
                      }))} style={{ padding: '13px 4px 11px', borderRadius: 12, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, fontFamily: 'inherit', transition: 'all 0.15s', background: on ? o.tint : '#fff', border: `1.5px solid ${on ? o.color : P.border}`, boxShadow: on ? `0 4px 14px ${o.color}2e` : 'none' }}>
                        <span style={{ width: 14, height: 14, borderRadius: '50%', border: `2px solid ${o.color}`, boxSizing: 'border-box', background: o.key === 'HALF_DAY' ? `linear-gradient(90deg, ${o.color} 50%, #fff 50%)` : o.color }} />
                        <span style={{ fontSize: 12.5, fontWeight: 800, color: on ? o.color : P.textMuted }}>{o.label}</span>
                      </button>
                    )
                  })}
                </div>
                <div style={{ fontSize: 11.5, color: P.textMuted, marginTop: 9 }}>{pick.hint}</div>

                <div style={{ display: 'grid', gridTemplateColumns: came ? '150px 1fr' : '1fr', gap: 12, marginTop: 18 }}>
                  {came && (
                    <div>
                      <label htmlFor="att-login" style={lbl}>Login Time</label>
                      <input id="att-login" type="time" value={editForm.loginTime} onChange={e => setEditForm(f => ({ ...f, loginTime: e.target.value }))} style={{ ...box, width: '100%' }} />
                    </div>
                  )}
                  <div>
                    <label htmlFor="att-note" style={lbl}>Note <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>(optional)</span></label>
                    <input id="att-note" type="text" value={editForm.notes} placeholder="Why it was changed" onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))} style={{ ...box, width: '100%', fontWeight: 500 }} />
                  </div>
                </div>

                {editErr && <div role="alert" style={{ marginTop: 14, padding: '9px 12px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 12.5, fontWeight: 600 }}>{editErr}</div>}
              </div>

              <div style={{ padding: '16px 22px 20px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button onClick={close} style={{ padding: '10px 20px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, border: `1.5px solid ${P.border}`, background: '#fff', color: P.textMuted, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
                <button onClick={saveEdit} disabled={saving} style={{ padding: '10px 24px', borderRadius: 10, fontSize: 12.5, fontWeight: 800, border: 'none', cursor: saving ? 'default' : 'pointer', background: `linear-gradient(135deg, ${P.teal} 0%, ${P.deepTeal} 100%)`, color: '#fff', fontFamily: 'inherit', opacity: saving ? 0.6 : 1, boxShadow: '0 4px 12px rgba(30,132,150,0.3)' }}>
                  {saving ? 'Saving…' : editId === 'NEW' ? 'Add Attendance' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </>
  )
}

// ── Excel export ───────────────────────────────────────────────────────────────
async function exportExcel(summaries: EmpSummary[], periodLabel: string, fileTag: string) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Call Center CRM'
  const ws = wb.addWorksheet('Attendance Report')

  const NAVY_HEX   = '132E57'
  const GOLD_HEX   = 'F2AC18'
  const LIGHT_GOLD = 'FEF3C7'

  const cols = [
    { header: '#',                  key: 'no',        width: 6,  isNum: true  },
    { header: 'Name',               key: 'name',      width: 28, isNum: false },
    { header: 'Role',               key: 'role',      width: 18, isNum: false },
    { header: 'Present',            key: 'present',   width: 12, isNum: true  },
    { header: 'Late',               key: 'late',      width: 10, isNum: true  },
    { header: 'Absent',             key: 'absent',    width: 10, isNum: true  },
    { header: 'Leave',              key: 'leave',     width: 10, isNum: true  },
    { header: 'Holiday',            key: 'holiday',   width: 10, isNum: true  },
    { header: 'Total Working Days', key: 'totalDays', width: 20, isNum: true  },
  ]

  ws.columns = cols.map(c => ({ key: c.key, width: c.width }))

  ws.mergeCells(1, 1, 1, cols.length)
  const titleCell = ws.getCell('A1')
  titleCell.value = `Attendance Report  |  ${periodLabel}`
  titleCell.font  = { name: 'Amasis MT Pro', bold: true, size: 14, color: { argb: 'FF' + NAVY_HEX } }
  titleCell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + GOLD_HEX } }
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 28

  ws.mergeCells(2, 1, 2, cols.length)
  const dateCell = ws.getCell('A2')
  dateCell.value = `Exported: ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
  dateCell.font  = { name: 'Aptos', size: 10, italic: true, color: { argb: 'FF' + NAVY_HEX } }
  dateCell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9EC' } }
  dateCell.alignment = { horizontal: 'center' }
  ws.getRow(2).height = 18

  const headerRow = ws.getRow(3)
  cols.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1)
    cell.value = c.header
    cell.font  = { name: 'Amasis MT Pro', bold: true, size: 10, color: { argb: 'FF' + NAVY_HEX } }
    cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + GOLD_HEX } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = { bottom: { style: 'medium', color: { argb: 'FF' + NAVY_HEX } } }
  })
  headerRow.height = 32

  summaries.forEach((s, idx) => {
    const row  = ws.addRow([])
    const total = s.present + s.absent + s.leave
    const rowData: (string | number)[] = [idx + 1, s.userName, staffRole(s.userRole, s.userType), s.present, s.late, s.absent, s.leave, s.holiday, total]
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1)
      cell.value = rowData[i] as ExcelJS.CellValue
      cell.font  = { name: 'Aptos', size: 10, color: { argb: 'FF' + NAVY_HEX } }
      cell.alignment = { horizontal: c.isNum ? 'center' : 'left', vertical: 'middle' }
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } } }
    })
    row.height = 18
  })

  const totalRow = ws.addRow([])
  const dataStart = 4, dataEnd = 3 + summaries.length
  cols.forEach((c, i) => {
    const cell = totalRow.getCell(i + 1)
    const colLetter = ws.getColumn(i + 1).letter
    if (i === 0)        cell.value = ''
    else if (i === 1)   cell.value = 'TOTAL'
    else if (c.isNum)   cell.value = { formula: `SUM(${colLetter}${dataStart}:${colLetter}${dataEnd})` }
    cell.font   = { name: 'Aptos', bold: true, size: 10, color: { argb: 'FF' + NAVY_HEX } }
    cell.fill   = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT_GOLD } }
    cell.alignment = { horizontal: c.isNum ? 'center' : 'left', vertical: 'middle' }
    cell.border = { top: { style: 'medium', color: { argb: 'FF' + GOLD_HEX } } }
  })
  totalRow.height = 20

  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 3, activeCell: 'A4' }]

  fitXLSX(wb)
  const buf  = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `Attendance Report ${fileTag}.xlsx`
  a.click()
  URL.revokeObjectURL(url)
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function AttendanceReportPage() {
  const cw = useColumnWidths('attendance-report', [50, 230, 160, 90, 80, 90, 80, 90, 130, 90])
  const now      = new Date()
  const nowYear  = now.getFullYear()
  const nowMonth = now.getMonth() + 1

  const { user: authUser } = useAuth()
  const canEditOpening = hasHrDesk(authUser)

  // Monthly or custom dates; no "All Time", it would load every record ever (user, 2026-12-14)
  const [viewMode,      setViewMode]      = useState<'monthly' | 'custom'>('monthly')
  const [range,         setRange]         = useState(() => periodDates('month', pktToday())!)
  const [month,         setMonth]         = useState(nowMonth)
  const [year,          setYear]          = useState(nowYear)
  const [search,        setSearch]        = useState('')
  const [showOpening,   setShowOpening]   = useState(false)
  const [statusFilter,  setStatusFilter]  = useState<'all' | 'active' | 'inactive'>('active')
  const [records,       setRecords]       = useState<any[]>([])
  const [loading,       setLoading]       = useState(true)
  const [selected,      setSelected]      = useState<EmpSummary | null>(null)

  const availableYears = useMemo(() => {
    const arr = []
    for (let y = MODULE_START_YEAR; y <= nowYear; y++) arr.push(y)
    return arr
  }, [nowYear])

  const availableMonths = useMemo(() => {
    const minM = year === MODULE_START_YEAR ? MODULE_START_MONTH : 1
    const maxM = year === nowYear ? nowMonth : 12
    const arr = []
    for (let m = minM; m <= maxM; m++) arr.push(m)
    return arr
  }, [year, nowYear, nowMonth])

  useEffect(() => {
    const minM = year === MODULE_START_YEAR ? MODULE_START_MONTH : 1
    const maxM = year === nowYear ? nowMonth : 12
    if (month < minM) setMonth(minM)
    else if (month > maxM) setMonth(maxM)
  }, [year]) // eslint-disable-line

  const rangeLabel = range.dateFrom === range.dateTo ? range.dateFrom : `${range.dateFrom} to ${range.dateTo}`

  const fetchReport = useCallback(async (silent = false) => {
    const custom = viewMode === 'custom'
    if (custom && (!range.dateFrom || !range.dateTo)) return
    if (!silent) { setLoading(true); setSelected(null) }
    try {
      const params = custom ? range : { month, year }
      const { data } = await api.get('/attendance/report', { params })
      setRecords(data.data ?? [])
    } catch { /* ignore */ } finally { if (!silent) setLoading(false) }
  }, [viewMode, month, year, range])

  useEffect(() => { fetchReport() }, [fetchReport])
  useAutoRefresh(() => fetchReport(true))

  const summaries = useMemo(() => {
    const merged = buildSummaries(records)
    const filtered = statusFilter === 'active'   ? merged.filter(s => s.isActive)
                   : statusFilter === 'inactive' ? merged.filter(s => !s.isActive)
                   : merged
    if (!search.trim()) return filtered
    const q = search.toLowerCase()
    return filtered.filter(s => s.userName.toLowerCase().includes(q) || staffRole(s.userRole, s.userType).toLowerCase().includes(q))
  }, [records, search, statusFilter])

  const pillBtn = (label: string, active: boolean, onClick: () => void) => (
    <button onClick={onClick} style={{
      flexShrink: 0, padding: '4px 14px', borderRadius: 40, border: 'none', cursor: 'pointer',
      fontSize: 12, fontWeight: 700, fontFamily: '"Aptos", sans-serif',
      transition: 'all .15s', whiteSpace: 'nowrap',
      background: active ? P.navy : 'transparent',
      color: active ? '#fff' : 'rgba(255,255,255,0.85)',
    }}>
      {label}
    </button>
  )

  return (
    <div className="flex flex-col" style={{ background: P.bgMain, minHeight: '100vh', padding: '0 20px 20px' }}>

      {/* Header */}
      <div style={{ height: 52, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', fontSize: 26, display: 'inline-block', color: '#1E8496' }}>
          Attendance Report
        </h1>
        <button onClick={() => (viewMode === 'custom'
          ? exportExcel(summaries, rangeLabel, `${range.dateFrom} to ${range.dateTo}`)
          : exportExcel(summaries, `${MONTH_NAMES[month - 1]} ${year}`, `${year}-${String(month).padStart(2, '0')}`))} disabled={loading || summaries.length === 0}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white shadow-sm transition-colors disabled:opacity-60"
          style={{ background: '#16a34a' }}
          onMouseEnter={e => { if (!loading) (e.currentTarget as HTMLButtonElement).style.background = '#15803d' }}
          onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = '#16a34a'}>
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
          </svg>
          Export Excel
        </button>
      </div>

      {/* Filters */}
      <div style={{ flexShrink: 0, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: P.teal, borderRadius: 40, padding: '5px 8px' }}>

          {/* View mode toggle */}
          {pillBtn('Monthly',  viewMode === 'monthly', () => setViewMode('monthly'))}
          {pillBtn('Custom Dates', viewMode === 'custom', () => setViewMode('custom'))}

          {/* Separator */}
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />

          {/* Status filter pills */}
          {(['all', 'active', 'inactive'] as const).map(v => (
            <button key={v} onClick={() => setStatusFilter(v)} style={{
              flexShrink: 0, padding: '4px 12px', borderRadius: 40, border: 'none', cursor: 'pointer',
              fontSize: 12, fontWeight: 600, fontFamily: '"Aptos", sans-serif', whiteSpace: 'nowrap',
              background: statusFilter === v ? P.navy : 'transparent',
              color: statusFilter === v ? '#fff' : 'rgba(255,255,255,0.85)',
            }}>
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}

          {/* Separator */}
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />

          {/* Month + Year, only in monthly mode */}
          {viewMode === 'monthly' && (<>
            <PillSelect value={String(month)} onChange={v => setMonth(Number(v))} minWidth={140}
            options={availableMonths.map(m => ({ value: String(m), label: MONTH_NAMES[m - 1] }))} />
          <PillSelect value={String(year)} onChange={v => setYear(Number(v))} minWidth={100}
            options={availableYears.map(y => ({ value: String(y), label: String(y) }))} />

            {/* Separator */}
            <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />
          </>)}
          {viewMode === 'custom' && (<>
            <FilterDate value={range.dateFrom} onChange={v => setRange(r => ({ ...r, dateFrom: v }))} title="From" />
            <FilterDate value={range.dateTo} onChange={v => setRange(r => ({ ...r, dateTo: v }))} title="To" />
            <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />
          </>)}

          {/* Opening Balance button. HR desk only */}
          {canEditOpening && (
            <button onClick={() => setShowOpening(true)} style={{
              flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5,
              padding: '4px 12px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.4)',
              background: 'rgba(255,255,255,0.15)', color: '#fff',
              fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif',
            }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
              Opening Details
            </button>
          )}

          {/* Search */}
          <div style={{ position: 'relative', flex: 1, minWidth: 160, maxWidth: 220 }}>
            <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="rgba(255,255,255,0.8)" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
            </svg>
            <input type="text" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', paddingLeft: 28, paddingRight: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 30, border: '1.5px solid rgba(255,255,255,0.35)', fontSize: 12, outline: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff', fontFamily: '"Aptos", sans-serif' }} />
          </div>

          {/* Record count */}
          <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.85)', whiteSpace: 'nowrap', paddingRight: 4 }}>
            {summaries.length} employee{summaries.length !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {/* Opening Balance Modal */}
      {showOpening && <OpeningBalanceModal onClose={() => setShowOpening(false)} onSaved={() => {}} />}

      {/* Detail view */}
      {selected && viewMode === 'monthly' && (
        <DetailModal emp={selected} month={month} year={year} onClose={() => { setSelected(null); fetchReport(true) }} />
      )}
      {selected && viewMode === 'custom' && (
        <RangeDetailModal emp={selected} label={rangeLabel} onClose={() => setSelected(null)} />
      )}

      {/* Summary table */}
      {!selected && (
        <div style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: cw.total, tableLayout: 'fixed' }}>
              {cw.cols}
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr style={{ background: '#F2AC18' }}>
                  {['#','Name','Role','Present','Late','Absent','Leave','Holiday','Working Days',''].map((h, i) => (
                    <th key={h || i} style={{ padding: '7px 12px', textAlign: 'center', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#1a1a1a', fontFamily: '"Aptos", sans-serif', letterSpacing: '0.07em', whiteSpace: 'nowrap', background: 'transparent', position: 'relative', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {h}{cw.handle(i)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#F8FAFC' }}>
                      {Array.from({ length: 10 }).map((_, c) => (
                        <td key={c} style={{ padding: '6px 12px', borderBottom: '1px solid #F1F5F9' }}>
                          <div style={{ height: 12, background: '#F1F5F9', borderRadius: 4, width: '75%' }} />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : summaries.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ padding: '48px 14px', textAlign: 'center', color: '#94A3B8', fontSize: 13, fontFamily: '"Aptos", sans-serif' }}>
                      {viewMode === 'custom'
                        ? `No attendance records found for ${rangeLabel}.`
                        : `No attendance records found for ${MONTH_NAMES[month - 1]} ${year}.`}
                    </td>
                  </tr>
                ) : summaries.map((s, idx) => {
                  const roleStyle = rolePill(s.userRole)
                  const workingDays = s.present + s.absent + s.leave
                  const tdBase: React.CSSProperties = { padding: '6px 12px', borderBottom: '1px solid #F1F5F9', fontSize: 12, fontFamily: '"Aptos", sans-serif', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
                  const num: React.CSSProperties = { ...tdBase, fontWeight: 700, textAlign: 'center' }
                  return (
                    <tr key={s.userId} style={{ background: '#fff', transition: 'background .15s' }}
                      onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = '#F8FAFC'}
                      onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = '#fff'}>
                      <td style={{ ...tdBase, fontWeight: 700, color: '#94A3B8', width: 40, textAlign: 'center' }}>{idx + 1}</td>
                      <td style={{ ...tdBase, fontWeight: 700, color: P.navy }}>{s.userName}</td>
                      <td style={tdBase}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: roleStyle.bg, color: roleStyle.color }}>{staffRole(s.userRole, s.userType)}</span>
                      </td>
                      <td style={{ ...num, color: P.teal }}>{s.present}</td>
                      <td style={{ ...num, color: P.brick }}>{s.late}</td>
                      <td style={{ ...num, color: '#DC2626' }}>{s.absent}</td>
                      <td style={{ ...num, color: '#1565C0' }}>{s.leave}</td>
                      <td style={{ ...num, color: '#6A1B9A' }}>{s.holiday}</td>
                      <td style={{ ...num, color: '#475569' }}>{workingDays}</td>
                      <td style={{ ...tdBase, textAlign: 'center' }}>
                        <button onClick={() => setSelected(s)}
                          style={{ padding: '3px 12px', borderRadius: 6, border: `1px solid ${P.teal}`, background: 'transparent', color: P.teal, fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: '"Aptos", sans-serif' }}>
                          View
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
