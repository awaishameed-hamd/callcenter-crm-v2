'use client'
import { CARD_LABEL, CARD_VALUE, BackButton } from '@/components/ui/PageChrome'
import { PersonLink } from '@/components/profile/ProfilePage'

import { useState, useEffect, useCallback, Fragment } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { formatTime12h } from '@/lib/utils'
import { staffRole, rolePill } from '@/lib/roles'
import { useColumnWidths } from '@/components/ui/useColumnWidths'
import { useAuth } from '@/contexts/AuthContext'
import AttTabs from './AttTabs'
import AttendanceSettings from '@/components/settings/AttendanceSettings'
import { useKept } from '@/lib/drill'

function todayStr() {
  return new Date().toISOString().split('T')[0]
}

// ── Stat card ──────────────────────────────────────────────────────────────────
function StatCard({ label, value, border, fill, textColor, on, onClick }: { label: string; value: number; border: string; fill: string; textColor: string; on?: boolean; onClick?: () => void }) {
  return (
    <div onClick={onClick} title={`Show ${label.toLowerCase()}`} style={{ flex: 1, minWidth: 100, background: fill, border: on ? `2px solid ${border}` : `1px solid ${border}30`, padding: on ? 13 : 14, borderRadius: 10, cursor: 'pointer' }}>
      <p style={{ margin: 0, ...CARD_LABEL }}>{label}</p>
      <p style={{ margin: 0, ...CARD_VALUE, color: textColor }}>{value ?? 0}</p>
    </div>
  )
}

// ── Unified attendance table ──────────────────────────────────────────────────
function AttendanceTable({ present, pending, absent, leave }: { present: any[]; pending: any[]; absent: any[]; leave: any[] }) {
  const roleStyle = rolePill
  const cw = useColumnWidths('daily-attendance', [50, 240, 170, 130, 180])

  const statusStyle = (status: string) =>
    status === 'PRESENT' ? { bg: '#E6F4F6', color: P.teal,    label: 'Present' } :
    status === 'LATE'    ? { bg: '#FFF3E0', color: P.brick,   label: 'Late'    } :
    status === 'ABSENT'  ? { bg: '#FFEBEE', color: '#C62828', label: 'Absent'  } :
    status === 'LEAVE'   ? { bg: '#E3F2FD', color: '#1565C0', label: 'Leave'   } :
    status === 'HOLIDAY' ? { bg: '#F3E5F5', color: '#6A1B9A', label: 'Holiday' } :
    status === 'PENDING' ? { bg: '#E0E7FF', color: '#3730A3', label: 'Pending' } :
    { bg: '#F5F5F5', color: '#9E9E9E', label: status }

  const tdBase: React.CSSProperties = {
    padding: '6px 12px', borderBottom: '1px solid #F1F5F9',
    fontSize: 12, fontFamily: '"Aptos", sans-serif', color: P.navy,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  }

  const sections = [
    { users: present, label: 'Present', count: present.length, borderColor: P.teal,  bgColor: '#EAF5F7' },
    { users: pending, label: 'Pending approval', count: pending.length, borderColor: '#4F46E5', bgColor: '#EEF2FF' },
    { users: absent,  label: 'Absent',  count: absent.length,  borderColor: '#DC2626', bgColor: '#FEF2F2' },
    { users: leave,   label: 'Leave / Holiday', count: leave.length, borderColor: '#1565C0', bgColor: '#EBF3FD' },
  ].filter(s => s.count > 0)

  if (sections.length === 0) return null

  let globalIdx = 0

  return (
    <div style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: cw.total, tableLayout: 'fixed' }}>
        {cw.cols}
        {/* Single column header */}
        <thead>
          <tr style={{ background: '#F2AC18' }}>
            {['#', 'Name', 'Role', 'Login Time', 'Status'].map((h, i) => (
              <th key={h} style={{ padding: '7px 12px', textAlign: 'center', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#1a1a1a', fontFamily: '"Aptos", sans-serif', letterSpacing: '0.07em', whiteSpace: 'nowrap', position: 'relative', overflow: 'hidden' }}>
                {h}{cw.handle(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sections.map(sec => (
            <Fragment key={sec.label}>
              {/* Sub-heading row */}
              <tr key={`sh-${sec.label}`}>
                <td colSpan={5} style={{ padding: '6px 14px', background: sec.bgColor, borderTop: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: sec.borderColor, fontFamily: '"Aptos", sans-serif' }}>{sec.label}</span>
                  <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: sec.borderColor, background: 'rgba(255,255,255,0.7)', padding: '1px 7px', borderRadius: 99 }}>{sec.count}</span>
                </td>
              </tr>
              {/* Data rows */}
              {sec.users.map(u => {
                const rs = roleStyle(u.role)
                const ss = statusStyle(u.status)
                globalIdx++
                const rowNum = globalIdx
                return (
                  <tr key={u.userId} style={{ background: '#fff', transition: 'background .15s' }}
                    onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = '#F8FAFC'}
                    onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = '#fff'}>
                    <td style={{ ...tdBase, fontWeight: 700, color: '#94A3B8', width: 40, textAlign: 'center' }}>{rowNum}</td>
                    <td style={{ ...tdBase, fontWeight: 700 }}><PersonLink id={u.userId}>{u.displayName}</PersonLink></td>
                    <td style={tdBase}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: rs.bg, color: rs.color }}>{staffRole(u.role, u.roleType)}</span>
                    </td>
                    <td style={tdBase}>{formatTime12h(u.loginTime) ?? <span style={{ color: '#94A3B8' }}>N/A</span>}</td>
                    <td style={tdBase}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: ss.bg, color: ss.color }}>{ss.label}</span>
                        {u.isLate && u.lateMinutes && (
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: P.brick + '18', color: P.brick, border: `1px solid ${P.brick}40` }}>+{u.lateMinutes}m</span>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function DailyAttendancePage() {
  const { user } = useAuth()
  // Attendance Time (office times, weekends, editing days) moved here from CRM Management, admin only
  const [view,    setView]    = useKept<'daily' | 'time'>('view', 'daily')
  const [date,    setDate]    = useKept('date', todayStr())
  const [show,    setShow]    = useKept('show', '')   // the card picked: only those people in the list
  const pick = (k: string) => setShow(s => (s === k ? '' : k))
  const [data,    setData]    = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const { data: res } = await api.get('/attendance/daily', { params: { date } })
      setData(res.data ?? res)
    } catch { if (!silent) setData(null) } finally { if (!silent) setLoading(false) }
  }, [date])

  useEffect(() => { fetchData() }, [fetchData])
  useAutoRefresh(() => fetchData(true))

  const present: any[] = data?.users?.filter((u: any) => u.status === 'PRESENT' || u.status === 'LATE') ?? []
  const pending: any[] = data?.users?.filter((u: any) => u.status === 'PENDING') ?? []   // logged in, not approved yet
  const absent:  any[] = data?.users?.filter((u: any) => u.status === 'ABSENT')  ?? []
  const leave:   any[] = data?.users?.filter((u: any) => u.status === 'LEAVE' || u.status === 'HOLIDAY') ?? []

  const summary = {
    total:   data?.users?.length ?? 0,
    present: present.length,
    absent:  absent.length,
    leave:   leave.length,
    pending: pending.length,
    late:    data?.users?.filter((u: any) => u.isLate && u.status !== 'PENDING').length ?? 0,
  }

  const dateLabel = (() => {
    try { return new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }
    catch { return date }
  })()

  const isWeekend = data && data.dayType === 'WEEKEND'
  const isHoliday = data && data.dayType === 'HOLIDAY'

  return (
    <div style={{ background: P.bgMain, minHeight: '100vh', padding: '0 20px 20px', display: 'flex', flexDirection: 'column' }}>

      {/* Header */}
      <div style={{ height: 52, display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0, marginBottom: 8 }}>
        <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', fontSize: 26, display: 'inline-block', color: '#1E8496' }}>
          {view === 'time' ? 'Attendance Time' : 'Daily Attendance'}
        </h1>
        <AttTabs value={view} onChange={setView}
          tabs={user?.role === 'ADMIN' ? [{ key: 'daily', label: 'Daily Attendance' }, { key: 'time', label: 'Attendance Time' }] : []} />
        <span style={{ marginLeft: 'auto' }}><BackButton /></span>
      </div>

      {view === 'time' ? <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}><AttendanceSettings /></div> : <>

      {/* Stat cards */}
      <div style={{ display: 'flex', gap: 12, flexShrink: 0, marginBottom: 16 }}>
        <StatCard label="Total"   value={summary.total}   border="#0891B2" fill="#A5D8DD" textColor="#111827" on={!show} onClick={() => setShow('')} />
        <StatCard label="Present" value={summary.present} border="#16A34A" fill="#BBF0D6" textColor="#111827" on={show === 'present'} onClick={() => pick('present')} />
        <StatCard label="Pending" value={summary.pending} border="#4F46E5" fill="#C7D2FE" textColor="#111827" on={show === 'pending'} onClick={() => pick('pending')} />
        <StatCard label="Absent"  value={summary.absent}  border="#DC2626" fill="#FECACA" textColor="#111827" on={show === 'absent'} onClick={() => pick('absent')} />
        <StatCard label="Leave"   value={summary.leave}   border="#1565C0" fill="#BDDAF8" textColor="#111827" on={show === 'leave'} onClick={() => pick('leave')} />
        <StatCard label="Late"    value={summary.late}    border="#64748B" fill="#D4DAE3" textColor="#111827" on={show === 'late'} onClick={() => pick('late')} />
      </div>

      {/* Filter bar */}
      <div style={{ flexShrink: 0, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: P.teal, borderRadius: 40, padding: '5px 14px' }}>
          <input type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value)}
            style={{ flexShrink: 0, padding: '4px 10px', borderRadius: 30, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: '"Aptos", sans-serif', background: 'rgba(255,255,255,0.18)', color: '#fff', outline: 'none', colorScheme: 'dark' }} />
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0 }} />
          <span style={{ fontSize: 12, fontWeight: 600, color: '#fff', fontFamily: '"Aptos", sans-serif', whiteSpace: 'nowrap' }}>{dateLabel}</span>
        </div>
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
        {loading ? (
          <div style={{ background: '#fff', borderRadius: 12, padding: '48px 16px', textAlign: 'center', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
            <div style={{ display: 'inline-block', width: 32, height: 32, border: `4px solid ${P.teal}33`, borderTop: `4px solid ${P.teal}`, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
            <p style={{ fontSize: 13, color: '#94A3B8', marginTop: 12, fontFamily: '"Aptos", sans-serif' }}>Loading attendance…</p>
          </div>
        ) : !data ? (
          <div style={{ background: '#fff', borderRadius: 12, padding: '48px 16px', textAlign: 'center', color: '#94A3B8', fontSize: 13, boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>Failed to load data.</div>
        ) : isHoliday ? (
          <div style={{ background: '#F3E5F5', borderRadius: 12, border: '1px solid #CE93D8', padding: '32px 16px', textAlign: 'center' }}>
            <p style={{ fontSize: 36, margin: '0 0 8px' }}>🎉</p>
            <p style={{ fontSize: 14, fontWeight: 700, color: '#6A1B9A', margin: 0 }}>Company Holiday</p>
            <p style={{ fontSize: 12, color: '#9C4BAF', marginTop: 4 }}>No attendance on this day</p>
          </div>
        ) : isWeekend ? (
          <div style={{ background: '#F8FAFC', borderRadius: 12, border: '1px solid #E2E8F0', padding: '32px 16px', textAlign: 'center' }}>
            <p style={{ fontSize: 36, margin: '0 0 8px' }}>🏖️</p>
            <p style={{ fontSize: 14, fontWeight: 700, color: '#64748B', margin: 0 }}>Weekend</p>
            <p style={{ fontSize: 12, color: '#94A3B8', marginTop: 4 }}>No attendance on weekends</p>
          </div>
        ) : (
          <>
            <AttendanceTable present={!show || show === 'present' ? present : show === 'late' ? present.filter((u: any) => u.isLate) : []}
              pending={!show || show === 'pending' ? pending : []} absent={!show || show === 'absent' ? absent : []} leave={!show || show === 'leave' ? leave : []} />
            {present.length === 0 && pending.length === 0 && absent.length === 0 && leave.length === 0 && (
              <div style={{ background: '#fff', borderRadius: 12, padding: '48px 16px', textAlign: 'center', color: '#94A3B8', fontSize: 13, fontFamily: '"Aptos", sans-serif', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
                {data.isWorkingDay ? 'No attendance data recorded for this date yet.' : 'This date is not configured as a working day.'}
              </div>
            )}
          </>
        )}
      </div>
      </>}
    </div>
  )
}
