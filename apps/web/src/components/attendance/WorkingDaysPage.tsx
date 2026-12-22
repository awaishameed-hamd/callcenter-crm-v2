'use client'

import { useState, useEffect, useMemo } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import { useColumnWidths } from '@/components/ui/useColumnWidths'
import { useVerticals } from '@/lib/verticals'
import MultiSelect from '@/components/ui/MultiSelect'
import { HEAD_BTN, CARD_LABEL, CARD_VALUE, BackButton } from '@/components/ui/PageChrome'
import { useAuth } from '@/contexts/AuthContext'
import AttTabs from './AttTabs'
import { WorkingDaysSettings, workingDaysRules, workingDaysKey } from '@/components/settings/AttendanceSettings'
import { useKept } from '@/lib/drill'

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December']
const DAY_NAMES   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const MODULE_START_YEAR = 2026
const MODULE_START_MONTH = 1

const STATUS_OPTIONS = [
  { value: 'WORKING_DAY', label: 'Working Day' },
  { value: 'WEEKEND',     label: 'Weekend'     },
  { value: 'HOLIDAY',     label: 'Holiday'     },
]

function pktToday(offset = 0): string {
  const now = new Date()
  const pkt = new Date(now.getTime() + 5 * 60 * 60 * 1000)
  if (offset) pkt.setUTCDate(pkt.getUTCDate() + offset)
  return pkt.toISOString().split('T')[0]
}

// One height for every in-row control, so the type dropdown, the reason box and
// the login time sit level instead of each taking its own browser default.
const CTRL: React.CSSProperties = {
  height: 20, boxSizing: 'border-box', borderRadius: 6,
  padding: '0 8px', fontSize: 12, outline: 'none', lineHeight: '24px',
}
const CELL: React.CSSProperties = { padding: '6px 12px' }

function Toast({ msg, type, onClose }: { msg: string; type: string; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 4000); return () => clearTimeout(t) }, [onClose])
  return (
    <div style={{
      position: 'fixed', top: 20, right: 20, zIndex: 9999,
      background: type === 'success' ? '#E6F4F6' : '#FFEBEE',
      border: `1px solid ${type === 'success' ? P.teal : '#f87171'}`,
      borderRadius: 10, padding: '12px 18px', fontSize: 13,
      color: type === 'success' ? P.deepTeal : '#C62828',
      boxShadow: '0 4px 16px rgba(0,0,0,0.1)',
      display: 'flex', alignItems: 'center', gap: 8,
    }}>
      {msg}
      <button onClick={onClose} style={{ background: 0, border: 0, cursor: 'pointer', color: 'inherit', marginLeft: 8, fontWeight: 700 }}>×</button>
    </div>
  )
}

export default function WorkingDaysPage() {
  const now      = new Date()
  const nowYear  = now.getFullYear()
  const nowMonth = now.getMonth() + 1

  const maxYear  = nowMonth === 12 ? nowYear + 1 : nowYear
  const maxMonth = nowMonth === 12 ? 1 : nowMonth + 1

  const [month,    setMonth]    = useKept('month', nowMonth)
  const [year,     setYear]     = useKept('year', nowYear)
  const [days,      setDays]      = useState<any[]>([])
  const [loading,   setLoading]   = useState(true)
  const [saving,    setSaving]    = useState(false)
  const [toast,     setToast]     = useState<{ msg: string; type: string } | null>(null)
  const { user } = useAuth()
  // How many past and upcoming days can be changed: moved here from CRM Management, admin only
  const [view, setView] = useKept<'days' | 'window'>('view', 'days')
  const [only, setOnly] = useKept('only', '')   // the card picked
  const [loginTime, setLoginTime] = useState('10:00')
  const [satEnabled,   setSatEnabled]   = useState(false)
  const [editWin,      setEditWin]      = useState<{ past: number; future: number } | null>({ past: 1, future: 365 })   // null: my role cannot edit
  const [sunEnabled,   setSunEnabled]   = useState(false)
  const [satLoginTime, setSatLoginTime] = useState('10:00')
  const [sunLoginTime, setSunLoginTime] = useState('10:00')
  const cw = useColumnWidths('working-days', [120, 110, 160, 260, 220, 130])
  // Who a holiday is for: every department, or only some (the rest come to the office as usual)
  const { verticals } = useVerticals()
  const departments = useMemo(() => [...verticals.filter(v => v.isActive && !v.isOther).map(v => v.name), 'Management'], [verticals])

  const availableYears = useMemo(() => {
    const arr = []
    for (let y = MODULE_START_YEAR; y <= maxYear; y++) arr.push(y)
    return arr
  }, [maxYear])

  const availableMonths = useMemo(() => {
    const minM = year === MODULE_START_YEAR ? MODULE_START_MONTH : 1
    const mxM  = year === maxYear ? maxMonth : 12
    const arr = []
    for (let m = minM; m <= mxM; m++) arr.push(m)
    return arr
  }, [year, maxYear, maxMonth])

  useEffect(() => {
    const minM = year === MODULE_START_YEAR ? MODULE_START_MONTH : 1
    const mxM  = year === maxYear ? maxMonth : 12
    if (month < minM) setMonth(minM)
    else if (month > mxM) setMonth(mxM)
  }, [year]) // eslint-disable-line

  useEffect(() => { fetchData() }, [month, year]) // eslint-disable-line

  async function fetchData() {
    setLoading(true)
    try {
      const [wdRes, settingsRes] = await Promise.all([
        api.get('/working-days', { params: { month, year } }),
        api.get('/attendance/settings'),
      ])
      const s = settingsRes.data.data ?? settingsRes.data
      const globalLoginTime = s?.login_time ?? '10:00'
      if (s?.login_time) setLoginTime(s.login_time)
      setSatEnabled(s?.saturday_attendance_enabled === 'true')
      setSunEnabled(s?.sunday_attendance_enabled   === 'true')
      setSatLoginTime(s?.saturday_login_time ?? globalLoginTime)
      setSunLoginTime(s?.sunday_login_time   ?? globalLoginTime)
      setEditWin(workingDaysRules(s?.working_days_edit)[workingDaysKey(user)] ?? null)

      const today    = pktToday()
      const rawDays  = wdRes.data.data?.days ?? []
      // Future days auto-reflect the current global login_time setting
      const mergedDays = rawDays.map((d: any) =>
        d.date > today ? { ...d, login_time_formatted: globalLoginTime } : d
      )
      setDays(mergedDays)
    } catch { /* ignore */ } finally { setLoading(false) }
  }

  function setDayField(idx: number, field: string, value: any) {
    setDays(prev => prev.map((d, i) => i === idx ? { ...d, [field]: value } : d))
  }

  async function handleSave() {
    const missing = days.find(d => d.dayType === 'HOLIDAY' && !d.leave_reason?.trim())
    if (missing) {
      setToast({ msg: `Holiday reason is required for ${missing.date}.`, type: 'error' })
      return
    }
    setSaving(true)
    try {
      await api.post('/working-days/setup', {
        month, year,
        days: days.map(d => ({
          date:                 d.date,
          dayType:              d.dayType ?? d.status?.toUpperCase().replace('_', '_'),
          leaveReason:          d.leave_reason ?? null,
          holidayFor:           (d.dayType === 'HOLIDAY' && d.holiday_for) || [],
          reportingTimeOverride: d.login_time_formatted ?? null,
        })),
      })
      setToast({ msg: `Working days for ${MONTH_NAMES[month - 1]} ${year} saved.`, type: 'success' })
    } catch (err: any) {
      setToast({ msg: err.response?.data?.message ?? 'Save failed.', type: 'error' })
    } finally { setSaving(false) }
  }

  const summary = useMemo(() => ({
    working:  days.filter(d => d.dayType === 'WORKING_DAY' || d.status === 'working_day').length,
    weekends: days.filter(d => d.dayType === 'WEEKEND'     || d.status === 'weekend').length,
    holidays: days.filter(d => d.dayType === 'HOLIDAY'     || d.status === 'leave').length,
    total:    days.length,
  }), [days])

  return (
    <div style={{ padding: '0 20px 20px', height: '100vh', background: P.bgMain, display: 'flex', flexDirection: 'column' }}>
      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52, marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <h1 style={{ fontFamily: "'Faster One', cursive", textTransform: 'uppercase', fontSize: 26, display: 'inline-block', color: '#1E8496', margin: 0 }}>
            {view === 'window' ? 'Editing Window' : 'Working Days'}
          </h1>
          <AttTabs value={view} onChange={setView}
            tabs={user?.role === 'ADMIN' ? [{ key: 'days', label: 'Working Days' }, { key: 'window', label: 'Editing Window' }] : []} />
        </div>
        <span style={{ marginLeft: 'auto', marginRight: 8 }}><BackButton /></span>
        {view === 'days' && editWin && <button onClick={handleSave} disabled={saving || loading}
          style={{
            ...HEAD_BTN, border: 0, cursor: 'pointer',
            background: `linear-gradient(135deg, ${P.teal} 0%, ${P.deepTeal} 100%)`,
            color: '#fff', fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em', opacity: saving || loading ? 0.6 : 1,
          }}
        >
          {saving ? 'Saving…' : 'Save Changes'}
        </button>}
      </div>

      {view === 'window' ? <WorkingDaysSettings onSaved={rules => setEditWin(rules[workingDaysKey(user)] ?? null)} /> : <>

      {/* Stat cards */}
      <div style={{ display: 'flex', gap: 12, flexShrink: 0, marginBottom: 16 }}>
        {[
          { label: 'Working',  val: summary.working,  border: '#16A34A', fill: '#BBF0D6', textColor: '#111827', key: 'WORKING_DAY' },
          { label: 'Weekends', val: summary.weekends, border: '#64748B', fill: '#D4DAE3', textColor: '#111827', key: 'WEEKEND' },
          { label: 'Holidays', val: summary.holidays, border: '#1565C0', fill: '#BDDAF8', textColor: '#111827', key: 'HOLIDAY' },
          { label: 'Total',    val: summary.total,    border: P.teal,    fill: '#C8E9EE', textColor: '#111827', key: '' },
        ].map(({ label, val, border, fill, textColor, key }) => (
          <div key={label} onClick={() => setOnly(only === key ? '' : key)} title={`Show ${label.toLowerCase()}`}
            style={{ flex: 1, minWidth: 100, background: fill, border: only === key ? `2px solid ${border}` : `1px solid ${border}30`, borderRadius: 10, padding: only === key ? 13 : 14, cursor: 'pointer' }}>
            <p style={{ margin: 0, ...CARD_LABEL }}>{label}</p>
            <p style={{ margin: 0, ...CARD_VALUE, color: textColor }}>{val ?? 0}</p>
          </div>
        ))}
      </div>

      {/* Filter bar */}
      <div style={{ flexShrink: 0, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: P.teal, borderRadius: 40, padding: '5px 8px' }}>
          <PillSelect value={String(month)} onChange={v => setMonth(Number(v))} minWidth={140}
            options={availableMonths.map(m => ({ value: String(m), label: MONTH_NAMES[m - 1] }))} />
          <PillSelect value={String(year)} onChange={v => setYear(Number(v))} minWidth={100}
            options={availableYears.map(y => ({ value: String(y), label: String(y) }))} />
          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />
          <span style={{ fontSize: 12, fontWeight: 600, color: '#fff', fontFamily: '"Aptos", sans-serif' }}>{MONTH_NAMES[month - 1]} {year}</span>
        </div>
      </div>

      {/* Table card */}
      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflow: 'hidden', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>


        {/* Table */}
        <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
          <table style={{ width: '100%', minWidth: cw.total, tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
            {cw.cols}
            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
              <tr style={{ background: '#F2AC18' }}>
                {['Date', 'Day', 'Type', 'Reason / Note', 'Holiday For', 'Login Time'].map((h, i) => (
                  <th key={h} style={{
                    padding: '7px 16px', textAlign: 'center', fontSize: 11, fontWeight: 700,
                    textTransform: 'uppercase', color: P.navy,
                    fontFamily: '"Aptos", sans-serif', letterSpacing: '0.07em',
                    position: 'relative', overflow: 'hidden', whiteSpace: 'nowrap',
                  }}>{h}{cw.handle(i)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 10 }).map((_, i) => (
                  <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#F9FAFB' }}>
                    {[1,2,3,4,5,6].map(c => (
                      <td key={c} style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}` }}>
                        <div style={{ height: 12, borderRadius: 4, background: P.gridLine }} />
                      </td>
                    ))}
                  </tr>
                ))
                : days.length === 0
                  ? <tr><td colSpan={6} style={{ padding: '48px 16px', textAlign: 'center', color: P.textMuted }}>No data.</td></tr>
                  : days.map((row, idx) => {
                    // Editable window: set on this page's Editing Window tab (admin)
                    const isLocked = !editWin || row.date < pktToday(-editWin.past) || row.date > pktToday(editWin.future)
                    const dayType  = row.dayType ?? (row.status === 'working_day' ? 'WORKING_DAY' : row.status === 'weekend' ? 'WEEKEND' : 'HOLIDAY')
                    if (only && dayType !== only) return null   // a card picked: other days hidden, edits keep their place

                    const rowBg = dayType === 'HOLIDAY' ? 'rgba(73,49,30,0.06)' : dayType === 'WEEKEND' ? '#F8FAFC' : idx % 2 === 0 ? '#fff' : '#F9FAFB'

                    return (
                      <tr key={row.date} style={{ background: rowBg, opacity: isLocked ? 0.65 : 1 }}>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}`, fontWeight: 600, color: P.textHeading }}>
                          {row.date}
                        </td>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}`, color: P.textMuted, fontFamily: '"Aptos", sans-serif', letterSpacing: '0.02em' }}>
                          {DAY_NAMES[new Date(row.date).getDay()]}
                        </td>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}` }}>
                          {isLocked
                            ? <span style={{
                                ...CTRL, display: 'inline-flex', alignItems: 'center',
                                fontSize: 11, fontWeight: 600,
                                background: dayType === 'HOLIDAY' ? '#FFF3E0' : dayType === 'WEEKEND' ? '#F5F5F5' : '#E6F4F6',
                                color: dayType === 'HOLIDAY' ? P.brick : dayType === 'WEEKEND' ? P.textMuted : P.deepTeal,
                              }}>
                                {STATUS_OPTIONS.find(o => o.value === dayType)?.label ?? dayType}
                              </span>
                            : <PillSelect
                                value={dayType}
                                onChange={v => setDayField(idx, 'dayType', v)}
                                options={STATUS_OPTIONS}
                                minWidth={132}
                                triggerStyle={{
                                  ...CTRL, fontWeight: 600, width: 132,
                                  border: `1px solid ${P.border}`,
                                  background: dayType === 'HOLIDAY' ? '#FFF3E0' : dayType === 'WEEKEND' ? '#F5F5F5' : '#fff',
                                  color: dayType === 'HOLIDAY' ? P.brick : dayType === 'WEEKEND' ? P.textMuted : P.textHeading,
                                }}
                              />
                          }
                        </td>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}`, minWidth: 180 }}>
                          {dayType === 'HOLIDAY'
                            ? isLocked
                              ? <span style={{ fontSize: 12, color: '#49311E' }}>{row.leave_reason ?? 'N/A'}</span>
                              : <input
                                  type="text"
                                  placeholder="Holiday reason (required)"
                                  value={row.leave_reason ?? ''}
                                  onChange={e => setDayField(idx, 'leave_reason', e.target.value)}
                                  style={{
                                    ...CTRL, width: '100%',
                                    border: `1px solid ${!row.leave_reason?.trim() ? '#f87171' : '#AA7F56'}`,
                                    background: 'rgba(73,49,30,0.04)', color: P.textHeading,
                                  }}
                                />
                            : <span style={{ color: P.textMuted, fontSize: 12 }}>N/A</span>
                          }
                        </td>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}` }}>
                          {dayType !== 'HOLIDAY'
                            ? <span style={{ color: P.textMuted, fontSize: 12 }}>N/A</span>
                            : (() => {
                                const forList: string[] = row.holiday_for ?? []
                                const opts = [...departments, ...forList.filter(d => !departments.includes(d))]
                                if (isLocked) return <span style={{ fontSize: 12, color: '#49311E', fontWeight: 600 }}>{forList.length ? forList.join(', ') : 'Everyone'}</span>
                                return <MultiSelect compact value={forList} onChange={v => setDayField(idx, 'holiday_for', v)} allLabel="Everyone" options={opts.map(d => ({ value: d, label: d }))} />
                              })()}
                        </td>
                        <td style={{ ...CELL, borderBottom: `1px solid ${P.gridLine}` }}>
                          {(() => {
                            const dow = new Date(row.date).getDay()
                            const isEnabledWeekend = dayType === 'WEEKEND' && (
                              (dow === 6 && satEnabled) || (dow === 0 && sunEnabled)
                            )
                            const weekendDefault = dow === 6 ? satLoginTime : sunLoginTime

                            if (dayType === 'WORKING_DAY' || isEnabledWeekend) {
                              const val = row.login_time_formatted ?? (isEnabledWeekend ? weekendDefault : loginTime)
                              return isLocked
                                ? <span style={{ fontFamily: '"Aptos", sans-serif', fontWeight: 700, color: P.textHeading, letterSpacing: '0.04em' }}>
                                    {val}
                                  </span>
                                : <input
                                    type="time"
                                    value={val}
                                    onChange={e => setDayField(idx, 'login_time_formatted', e.target.value)}
                                    style={{ ...CTRL, border: `1px solid ${P.border}`, color: P.textHeading }}
                                  />
                            }
                            return <span style={{ color: P.textMuted, fontSize: 12, fontWeight: 600 }}>N/A</span>
                          })()}
                        </td>
                      </tr>
                    )
                  })
              }
            </tbody>
          </table>
        </div>
      </div>
      </>}
    </div>
  )
}
