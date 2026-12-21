'use client'

import { useState, useEffect } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import { GRAD, Toggle } from '@/components/crm/shared'
import { FilterBar, FilterPills } from '@/components/ui/PageChrome'
import StyledSelect from '@/components/ui/StyledSelect'

const NAVY = P.navy
const TEAL = P.teal

// Shown on the attendance pages (Daily Attendance, Working Days), so it wears their look: the Working Days
// page's Save Changes button, white shadowed cards, and the gold header of the attendance tables.
const saveBtn = (saving: boolean): React.CSSProperties => ({
  padding: '9px 20px', border: 0, borderRadius: 8, background: `linear-gradient(135deg, ${P.teal} 0%, ${P.deepTeal} 100%)`, color: '#fff',
  fontFamily: '"Aptos", sans-serif', fontSize: 13, fontWeight: 700, letterSpacing: '0.04em',
  cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
})
const ATT_CARD: React.CSSProperties = { background: '#fff', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.08)', overflow: 'hidden' }

/** White attendance card; its header is the gold band of the attendance tables, with a navy icon tile. */
function CardShell({ icon, title, subtitle, right, children, style }: {
  icon: React.ReactNode; title: string; subtitle: string; right?: React.ReactNode; children?: React.ReactNode; style?: React.CSSProperties
}) {
  return (
    <div style={{ ...ATT_CARD, ...style }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 18px', background: '#F2AC18' }}>
        <div style={{ width: 32, height: 32, borderRadius: 9, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: NAVY }}>
          {icon}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontFamily: '"Aptos", sans-serif', fontSize: 12, fontWeight: 800, color: '#1a1a1a', textTransform: 'uppercase', letterSpacing: '0.07em' }}>{title}</h2>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: '#4A3A0A' }}>{subtitle}</p>
        </div>
        {right}
      </div>
      {children}
    </div>
  )
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function to12hr(val: string) {
  if (!val) return ''
  const [h, m] = val.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12  = h % 12 || 12
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`
}

function to24hr(val: string) {
  const match = val.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i)
  if (!match) return null
  let h = parseInt(match[1])
  const m = parseInt(match[2])
  const ampm = match[3].toUpperCase()
  if (ampm === 'PM' && h !== 12) h += 12
  if (ampm === 'AM' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// ── Inline toast ───────────────────────────────────────────────────────────────
function Toast({ msg, ok, onDone }: { msg: string; ok: boolean; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2800)
    return () => clearTimeout(t)
  }, [onDone])

  return (
    <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 px-5 py-3 rounded-xl shadow-xl text-sm font-semibold"
      style={{ background: ok ? '#15803d' : '#dc2626', color: '#fff', fontFamily: '"Aptos", sans-serif' }}>
      <span>{ok ? '✓' : '✕'}</span>
      {msg}
    </div>
  )
}

// ── Time Picker card ──────────────────────────────────────────────────────────
function TimeCard({
  icon, title, subtitle, settingKey, initVal, onSave,
}: {
  icon: React.ReactNode
  title: string
  subtitle: string
  settingKey: string
  initVal: string
  onSave: (key: string, val: string) => Promise<void>
}) {
  // Hour and minute are typed; to12hr gives "HH:MM AM"
  const start = to12hr(initVal) || '09:00 AM'
  const [h,  setH]  = useState(start.slice(0, 2))
  const [m,  setM]  = useState(start.slice(3, 5))
  const [ap, setAp] = useState(start.slice(6, 8))
  const [err, setErr]       = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!initVal) return
    const t = to12hr(initVal)
    setH(t.slice(0, 2)); setM(t.slice(3, 5)); setAp(t.slice(6, 8))
  }, [initVal])

  async function handleSave() {
    const hh = parseInt(h, 10), mm = parseInt(m, 10)
    if (!(hh >= 1 && hh <= 12 && mm >= 0 && mm <= 59)) { setErr('Enter an hour from 1 to 12 and minutes from 0 to 59.'); return }
    setErr('')
    const val = to24hr(`${hh}:${String(mm).padStart(2, '0')} ${ap}`)
    if (!val) return
    setSaving(true)
    try { await onSave(settingKey, val) }
    finally { setSaving(false) }
  }

  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 2)
  const pad = (v: string) => (v ? v.padStart(2, '0') : v)
  const box: React.CSSProperties = { width: 74, height: 40, borderRadius: 8, border: '1.5px solid #CBD5E1', background: '#fff', color: NAVY, fontFamily: '"Aptos", sans-serif', fontSize: '1.05rem', fontWeight: 700, textAlign: 'center', outline: 'none' }

  return (
    <CardShell icon={icon} title={title} subtitle={subtitle}>
      <div className="px-5 py-5 space-y-5">
        {/* Current value */}
        <div className="rounded-xl px-4 py-3 flex items-center gap-3"
          style={{ background: P.fillTeal, border: `1px solid ${TEAL}33` }}>
          <svg viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 16, height: 16, flexShrink: 0 }}>
            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
          </svg>
          <span className="text-sm" style={{ color: NAVY }}>
            Current: <strong style={{ fontFamily: '"Aptos", sans-serif', fontSize: '1rem' }}>{to12hr(initVal) || ''}</strong>
          </span>
        </div>

        {/* Picker */}
        <div>
          <label className="block text-xs font-bold mb-3 uppercase tracking-wide" style={{ color: TEAL }}>
            New Time
          </label>
          <div className="flex items-center gap-3 flex-wrap">
            {/* Hour */}
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold" style={{ color: '#94A3B8' }}>Hour</span>
              <input value={h} onChange={e => setH(digits(e.target.value))} onBlur={() => setH(pad(h))} onKeyDown={e => e.key === 'Enter' && handleSave()}
                inputMode="numeric" placeholder="HH" aria-label="Hour" style={box} />
            </div>

            <span className="font-black text-2xl pb-0.5" style={{ color: NAVY }}>:</span>

            {/* Minute */}
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold" style={{ color: '#94A3B8' }}>Minute</span>
              <input value={m} onChange={e => setM(digits(e.target.value))} onBlur={() => setM(pad(m))} onKeyDown={e => e.key === 'Enter' && handleSave()}
                inputMode="numeric" placeholder="MM" aria-label="Minute" style={box} />
            </div>

            {/* AM/PM */}
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold" style={{ color: '#94A3B8' }}>AM/PM</span>
              <div className="flex rounded-lg overflow-hidden" style={{ border: '1.5px solid #CBD5E1' }}>
                {['AM', 'PM'].map(x => {
                  const active = ap === x
                  return (
                    <button key={x} type="button"
                      onClick={() => setAp(x)}
                      className="px-4 py-2.5 text-sm font-bold transition-all"
                      style={{
                        background: active ? GRAD : '#fff',
                        color: active ? '#fff' : '#94A3B8',
                        fontFamily: '"Aptos", sans-serif', letterSpacing: '0.05em',
                        border: 'none', cursor: 'pointer', minWidth: 52,
                      }}>
                      {x}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Save */}
            <div className="flex flex-col items-center gap-1">
              <span className="text-xs font-semibold opacity-0">Save</span>
              <button onClick={handleSave} disabled={saving} style={saveBtn(saving)}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
          {err && <p style={{ margin: '8px 0 0', fontSize: 12, color: '#DC2626' }}>{err}</p>}
        </div>
      </div>
    </CardShell>
  )
}

// ── Grace period (minutes) card ────────────────────────────────────────────────
function GraceCard({
  initVal, onSave, settingKey = 'grace_period_minutes',
}: {
  initVal: string
  onSave: (key: string, val: string) => Promise<void>
  settingKey?: string
}) {
  const [minutes, setMinutes] = useState(initVal || '15')
  const [saving,  setSaving]  = useState(false)

  useEffect(() => { if (initVal) setMinutes(initVal) }, [initVal])

  const dec = () => setMinutes(v => String(Math.max(1,   parseInt(v || '15', 10) - 1)))
  const inc = () => setMinutes(v => String(Math.min(120, parseInt(v || '15', 10) + 1)))

  async function handleSave() {
    const val = parseInt(minutes, 10)
    if (isNaN(val) || val < 1 || val > 120) return
    setSaving(true)
    try { await onSave(settingKey, String(val)) }
    finally { setSaving(false) }
  }

  return (
    <CardShell style={{ marginTop: 16 }} title="Grace Period (Late Margin)" subtitle="Minutes after reporting time before marking attendance as late"
      icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
          <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
      }>
      <div className="px-5 py-5">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex flex-col items-center gap-1">
            <span className="text-xs font-semibold" style={{ color: '#94A3B8' }}>Minutes</span>
            <div className="flex items-center gap-1 rounded-lg overflow-hidden" style={{ border: '1.5px solid #CBD5E1' }}>
              <button type="button" onClick={dec}
                className="px-3 py-2.5 font-bold text-lg transition-colors"
                style={{ background: '#F8FAFC', color: NAVY, border: 'none', cursor: 'pointer', lineHeight: 1 }}>−</button>
              <input type="number" min={1} max={120} value={minutes}
                onChange={e => setMinutes(e.target.value)}
                className="text-center font-bold outline-none"
                style={{ width: 52, border: 'none', color: NAVY, fontFamily: '"Aptos", sans-serif', fontSize: '1.1rem', padding: '10px 0' }} />
              <button type="button" onClick={inc}
                className="px-3 py-2.5 font-bold text-lg transition-colors"
                style={{ background: '#F8FAFC', color: NAVY, border: 'none', cursor: 'pointer', lineHeight: 1 }}>+</button>
            </div>
          </div>
          <div className="flex flex-col items-center gap-1">
            <span className="text-xs font-semibold opacity-0">Save</span>
            <button onClick={handleSave} disabled={saving} style={saveBtn(saving)}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </CardShell>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
// Who may add or edit a day's attendance, and how many days back (0 = cannot). Admin and director decide.
const EDIT_ROLES: [string, string][] = [['ADMIN', 'Admin'], ['DIRECTOR', 'Director'], ['HR_MANAGER', 'HR Manager'], ['MANAGER', 'Manager']]
const EDIT_DEFAULTS: Record<string, number> = { ADMIN: 30, DIRECTOR: 30, HR_MANAGER: 7, MANAGER: 7 }

function EditDaysCard({ initVal, icon, onSave }: { initVal?: string; icon: React.ReactNode; onSave: (key: string, value: string) => Promise<void> }) {
  const read = () => { try { return { ...EDIT_DEFAULTS, ...JSON.parse(initVal ?? '{}') } } catch { return { ...EDIT_DEFAULTS } } }
  const [days, setDays] = useState<Record<string, number>>(read)
  const [saving, setSaving] = useState(false)
  const set = (r: string, n: number) => setDays(d => ({ ...d, [r]: Math.max(0, Math.min(365, Math.round(n) || 0)) }))
  async function save() { setSaving(true); try { await onSave('edit_days', JSON.stringify(days)) } finally { setSaving(false) } }
  return (
    <CardShell icon={icon} title="Attendance Editing" subtitle="Who can add or edit attendance, and how many days back">
      <div style={{ padding: '6px 20px 16px' }}>
        {EDIT_ROLES.map(([r, label]) => {
          const on = days[r] > 0
          return (
            <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '11px 0', borderBottom: `1px solid ${P.border}80` }}>
              <Toggle checked={on} onChange={v => set(r, v ? (EDIT_DEFAULTS[r] || 7) : 0)} />
              <span style={{ flex: 1, fontSize: 13.5, fontWeight: 700, color: on ? NAVY : '#94A3B8' }}>{label}</span>
              {on ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#64748B' }}>
                <input type="number" min={1} max={365} value={days[r]} onChange={e => set(r, Number(e.target.value))}
                  style={{ width: 70, height: 34, padding: '0 10px', borderRadius: 8, border: `1.5px solid ${P.border}`, fontSize: 13, fontWeight: 700, color: NAVY, textAlign: 'center', outline: 'none' }} />
                days back
              </span> : <span style={{ fontSize: 12.5, color: '#94A3B8' }}>Cannot edit</span>}
            </div>
          )
        })}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
          <button onClick={save} disabled={saving} style={saveBtn(saving)}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </CardShell>
  )
}

// The hours the floor works. Saved by the day they start from, so the latest entry is the one in force
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` }))
function ShiftCard({ initVal, icon, onSave }: { initVal?: string; icon: React.ReactNode; onSave: (key: string, value: string) => Promise<void> }) {
  const now = (): string[] => { try { const s = JSON.parse(initVal ?? ''); return s[Object.keys(s).sort().pop()!].split('-') } catch { return ['19', '4'] } }
  const [[start, end], setShift] = useState(now)
  const [saving, setSaving] = useState(false)
  async function save() { setSaving(true); try { await onSave('shift_hours', `${start}-${end}`) } finally { setSaving(false) } }
  return (
    <CardShell icon={icon} title="Shift Time" subtitle="The shift on the Sales Dashboard and Performance, and the hours a day's target is spread over" style={{ marginBottom: 22, overflow: 'visible' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '14px 20px', fontSize: 13, color: '#64748B' }}>
        <span>From</span><div style={{ width: 130 }}><StyledSelect value={start} onChange={v => setShift([v, end])} options={HOURS} /></div>
        <span>to</span><div style={{ width: 130 }}><StyledSelect value={end} onChange={v => setShift([start, v])} options={HOURS} /></div>
        <button onClick={save} disabled={saving || now().join('-') === `${start}-${end}`} style={saveBtn(saving || now().join('-') === `${start}-${end}`)}>{saving ? 'Saving…' : 'Save'}</button>
        <span style={{ fontSize: 12 }}>Pakistan time. Applies from today; earlier days keep their hours. Late marking follows the Login Time below.</span>
      </div>
    </CardShell>
  )
}

function AttLoading() {
  return (
    <div style={{ ...ATT_CARD, padding: '48px 16px', textAlign: 'center' }}>
      <div style={{ display: 'inline-block', width: 32, height: 32, border: `4px solid ${P.teal}33`, borderTop: `4px solid ${P.teal}`, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      <p style={{ fontSize: 13, color: '#94A3B8', marginTop: 12, fontFamily: '"Aptos", sans-serif' }}>Loading settings…</p>
    </div>
  )
}

// Who may change working days, and how many past and upcoming days each (today always, when on). Per role since
// 2026-12-14 (user); a saved single window counts for every role. Same parsing as the API's workingDaysRules.
type DaysWin = { past: number; future: number } | null
const WD_ROLES: [string, string][] = [['ADMIN', 'Admin'], ['DIRECTOR', 'Director'], ['HR_MANAGER', 'HR Manager']]
const WD_DEFAULT = { past: 1, future: 365 }
export function workingDaysRules(raw?: string): Record<string, DaysWin> {
  let w: any = {}
  try { w = JSON.parse(raw ?? '{}') ?? {} } catch { /* defaults */ }
  const one = (x: any): DaysWin => (x === null ? null : { ...WD_DEFAULT, ...x })
  const single = 'past' in w || 'future' in w
  return Object.fromEntries(WD_ROLES.map(([r]) => [r, single ? one(w) : r in w ? one(w[r]) : { ...WD_DEFAULT }]))
}
export const workingDaysKey = (u: any) => (u?.role === 'MANAGER' ? 'HR_MANAGER' : u?.role)

export function WorkingDaysSettings({ onSaved }: { onSaved?: (rules: Record<string, DaysWin>) => void }) {
  const [win,     setWin]     = useState<Record<string, DaysWin>>(() => workingDaysRules())
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [toast,   setToast]   = useState<{ msg: string; ok: boolean } | null>(null)

  useEffect(() => {
    api.get('/attendance/settings')
      .then(({ data }) => setWin(workingDaysRules((data.data ?? data).working_days_edit)))
      .catch(() => setToast({ msg: 'Failed to load attendance settings.', ok: false }))
      .finally(() => setLoading(false))
  }, [])

  const set = (r: string, k: 'past' | 'future', n: number) => setWin(w => ({ ...w, [r]: { ...(w[r] ?? WD_DEFAULT), [k]: Math.max(0, Math.min(365, Math.round(n) || 0)) } }))
  const turn = (r: string, on: boolean) => setWin(w => ({ ...w, [r]: on ? { ...WD_DEFAULT } : null }))
  async function save() {
    setSaving(true)
    try {
      await api.patch('/attendance/settings/working_days_edit', { value: JSON.stringify(win) })
      onSaved?.(win)   // the Working Days tab locks rows by the new window straight away
      setToast({ msg: 'Setting saved successfully.', ok: true })
    } catch (e: any) {
      setToast({ msg: e?.response?.data?.message ?? 'Failed to save. Please try again.', ok: false })
    } finally { setSaving(false) }
  }

  if (loading) return <AttLoading />

  const num = (r: string, k: 'past' | 'future', unit: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: '#64748B' }}>
      <input type="number" min={0} max={365} value={win[r]![k]} onChange={e => set(r, k, Number(e.target.value))} aria-label={unit}
        style={{ width: 64, height: 34, padding: '0 8px', borderRadius: 8, border: `1.5px solid ${P.border}`, fontSize: 13, fontWeight: 700, color: NAVY, textAlign: 'center', outline: 'none' }} />
      {unit}
    </span>
  )
  return (
    <div style={{ maxWidth: 620 }}>
      {toast && <Toast msg={toast.msg} ok={toast.ok} onDone={() => setToast(null)} />}
      <CardShell title="Working Days Editing" subtitle="Who can change working days, and how many past and upcoming days"
        icon={
          <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
        }>
        <div style={{ padding: '6px 20px 16px' }}>
          {WD_ROLES.map(([r, label]) => {
            const on = !!win[r]
            return (
              <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '11px 0', borderBottom: `1px solid ${P.border}80` }}>
                <Toggle checked={on} onChange={v => turn(r, v)} />
                <span style={{ flex: 1, fontSize: 13.5, fontWeight: 700, color: on ? NAVY : '#94A3B8' }}>{label}</span>
                {on ? <>{num(r, 'past', 'days back')}{num(r, 'future', 'days ahead')}</> : <span style={{ fontSize: 12.5, color: '#94A3B8' }}>Cannot edit</span>}
              </div>
            )
          })}
          <p style={{ margin: '10px 0 0', fontSize: 12, color: '#64748B' }}>A role turned on can always change today. 0 days back means nothing before today.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button onClick={save} disabled={saving} style={saveBtn(saving)}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </CardShell>
    </div>
  )
}

export default function AttendanceSettings() {
  const [settings,    setSettings]    = useState<Record<string, string>>({})
  const [loading,     setLoading]     = useState(true)
  const [toast,       setToast]       = useState<{ msg: string; ok: boolean } | null>(null)
  const [weekendDay,  setWeekendDay]  = useState<'saturday' | 'sunday'>('saturday')

  useEffect(() => {
    api.get('/attendance/settings')
      .then(({ data }) => setSettings(data.data ?? data))
      .catch(() => setToast({ msg: 'Failed to load attendance settings.', ok: false }))
      .finally(() => setLoading(false))
  }, [])

  async function handleSave(key: string, value: string) {
    try {
      const { data } = await api.patch(`/attendance/settings/${key}`, { value })
      setSettings(prev => ({ ...prev, [key]: (data.data ?? data)?.value ?? value }))   // as saved: the shift comes back with its earlier hours
      setToast({ msg: 'Setting saved successfully.', ok: true })
    } catch (e: any) {
      setToast({ msg: e?.response?.data?.message ?? 'Failed to save. Please try again.', ok: false })
    }
  }

  if (loading) return <AttLoading />

  const dayPrefix = weekendDay

  const clockIcon = (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
      <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
    </svg>
  )
  const calIcon = (
    <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 18, height: 18 }}>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
      <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
    </svg>
  )

  const SectionLabel = ({ children }: { children: string }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
      <div style={{ flex: 1, height: 1, background: `${TEAL}40` }} />
      <span style={{ fontFamily: '"Aptos", sans-serif', fontSize: 11.5, fontWeight: 800, letterSpacing: '0.12em', color: TEAL, textTransform: 'uppercase', whiteSpace: 'nowrap', padding: '4px 12px', borderRadius: 20, background: P.fillTeal }}>
        {children}
      </span>
      <div style={{ flex: 1, height: 1, background: `${TEAL}40` }} />
    </div>
  )

  const enableKey = `${dayPrefix}_attendance_enabled`
  const isEnabled = settings[enableKey] === 'true'
  const dayLabel  = weekendDay === 'saturday' ? 'Saturday' : 'Sunday'

  return (
    <div style={{ width: '100%' }}>
      {toast && <Toast msg={toast.msg} ok={toast.ok} onDone={() => setToast(null)} />}

      <ShiftCard initVal={settings.shift_hours} icon={clockIcon} onSave={handleSave} />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1px 1fr', gap: '0 28px', alignItems: 'start' }}>

        {/* ── LEFT: Weekday Settings ── */}
        <div>
          <SectionLabel>Weekday Settings</SectionLabel>

          <TimeCard
            settingKey="reporting_time"
            initVal={settings.reporting_time ?? '09:00'}
            title="Attendance Time"
            subtitle="Attendance is only marked on logins at or after this time (window start)"
            icon={clockIcon}
            onSave={handleSave}
          />
          <div className="mt-4">
            <TimeCard
              settingKey="login_time"
              initVal={settings.login_time ?? '10:00'}
              title="Login Time"
              subtitle="Official office hours start, late minutes are calculated from this time"
              icon={calIcon}
              onSave={handleSave}
            />
          </div>
          <GraceCard initVal={settings.grace_period_minutes ?? '15'} onSave={handleSave} />
        </div>

        {/* ── Vertical divider ── */}
        <div style={{ background: '#E2E8F0', alignSelf: 'stretch', marginTop: 28 }} />

        {/* ── RIGHT: Weekend Settings ── */}
        <div>
          <SectionLabel>Weekend Settings</SectionLabel>

          {/* Day selector: the CRM's teal pill bar */}
          <FilterBar style={{ display: 'inline-flex', marginBottom: 16 }}>
            <FilterPills value={weekendDay} onChange={setWeekendDay} options={[['saturday', 'Saturday'], ['sunday', 'Sunday']]} />
          </FilterBar>

          {/* Enable/disable toggle card */}
          <CardShell style={{ marginBottom: 16 }} icon={calIcon} title={`${dayLabel} Attendance`}
            subtitle={isEnabled ? `Tracked on ${dayLabel}s, login time and late marking active` : `${dayLabel} is a day off, no attendance marked`}
            right={<Toggle checked={isEnabled} onChange={v => handleSave(enableKey, v ? 'true' : 'false')} />} />

          {/* Time settings, only when enabled */}
          {isEnabled && (
            <>
              <TimeCard
                key={`${dayPrefix}_reporting_time`}
                settingKey={`${dayPrefix}_reporting_time`}
                initVal={settings[`${dayPrefix}_reporting_time`] ?? settings.reporting_time ?? '09:00'}
                title="Attendance Time"
                subtitle={`Window start for ${dayLabel}s`}
                icon={clockIcon}
                onSave={handleSave}
              />
              <div className="mt-4">
                <TimeCard
                  key={`${dayPrefix}_login_time`}
                  settingKey={`${dayPrefix}_login_time`}
                  initVal={settings[`${dayPrefix}_login_time`] ?? settings.login_time ?? '10:00'}
                  title="Login Time"
                  subtitle={`Official start for ${dayLabel}s, late calculated from here`}
                  icon={calIcon}
                  onSave={handleSave}
                />
              </div>
              <GraceCard
                key={`${dayPrefix}_grace`}
                settingKey={`${dayPrefix}_grace_period_minutes`}
                initVal={settings[`${dayPrefix}_grace_period_minutes`] ?? settings.grace_period_minutes ?? '15'}
                onSave={handleSave}
              />
            </>
          )}

          <div style={{ marginTop: 28 }}>
            <SectionLabel>Attendance Editing</SectionLabel>
            <EditDaysCard initVal={settings.edit_days} icon={calIcon} onSave={handleSave} />
          </div>
        </div>

      </div>{/* end grid */}
    </div>
  )
}
