// @ts-nocheck
'use client'

// Shared pieces of the Payroll module, in the Accounting module's look: cards, KPI tiles, chips,
// money formats and the late-rule arithmetic (a copy of the API's payroll-calc lateDock, for the live example).

import { P } from '@/lib/palette'
import { F, NAVY, TEAL, money, whole, Chip } from '@/components/accounting/arShared'

export { F, NAVY, TEAL, money, whole, Chip }

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthLabel = (m) => (m ? `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : '')
export const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date()).slice(0, 7)
export const shortDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
export const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][n % 100 >> 3 ^ 1 && n % 10] || 'th'}`
export const amount = (v) => Math.round(Number(v || 0)).toLocaleString('en-US')

/** The payroll month's dates for a cycle start day (same rule as the API's periodOf). */
export function periodOf(month, startDay) {
  const [y, m] = month.split('-').map(Number)
  const pad = (n) => String(n).padStart(2, '0')
  if (startDay <= 1) return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` }
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1
  return { from: `${py}-${pad(pm)}-${pad(startDay)}`, to: `${y}-${pad(m)}-${pad(startDay - 1)}` }
}

export const SLAB_TYPES = [
  { value: 'per_minute', label: 'PKR per minute' },
  { value: 'per_minute_salary', label: 'Per-minute salary x factor' },
  { value: 'fixed', label: 'Fixed PKR per late day' },
  { value: 'day_fraction', label: "Part of a day's basic" },
]
export function lateDock(minutes, perDay, late) {
  if (minutes <= late.spareMinutes) return 0
  const slab = late.slabs.find(s => minutes >= Number(s.from) && (s.to === '' || s.to == null || minutes <= Number(s.to)))
  if (!slab) return 0
  const counted = minutes - late.spareMinutes, v = Number(slab.value) || 0
  if (slab.type === 'per_minute') return counted * v
  if (slab.type === 'per_minute_salary') return counted * (perDay / (Math.max(Number(late.shiftHours) || 8, 1) * 60)) * (v || 1)
  if (slab.type === 'fixed') return v
  return perDay * v
}

export const METHOD_LABEL = { manual: 'Entered each month', fixed: 'Fixed amount', percent_basic: 'Percent of basic', percent_gross: 'Percent of gross' }
export const ROLE_OPTS = [['AGENT', 'Agents'], ['MANAGER', 'Managers'], ['DIRECTOR', 'Directors'], ['ADMIN', 'Admin']]
export const PAY_METHODS = [['online_transfer', 'Online transfer'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['pay_order', 'Pay order']]
export const STATUS = {
  draft:     { label: 'Draft', tone: ['#475569', '#F1F5F9'] },
  submitted: { label: 'Waiting for director', tone: ['#92400E', '#FEF3C7'] },
  approved:  { label: 'Approved', tone: ['#166534', '#DCFCE7'] },
}
export const EARN = ['#166534', '#DCFCE7'], DEDUCT = ['#B91C1C', '#FEE2E2']

export const ICON = {
  sheet:   'M3 5h18M3 10h18M3 15h18M3 20h18M8 5v15M15 5v15',
  gift:    'M20 12v9H4v-9M2 7h20v5H2V7zm10 14V7m0 0H7.5a2.5 2.5 0 110-5C11 2 12 7 12 7zm0 0h4.5a2.5 2.5 0 100-5C13 2 12 7 12 7z',
  pay:     'M3 7h18v10H3V7zm9 7a2 2 0 100-4 2 2 0 000 4zM6 10v.01M18 14v.01',
  columns: 'M4 4h5v16H4zM10 4h5v16h-5zM16 4h4v16h-4z',
  rules:   'M10.3 4.3c.4-1.8 3-1.8 3.4 0a1.7 1.7 0 002.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 001 2.5c1.8.5 1.8 3 0 3.4a1.7 1.7 0 00-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 00-2.6 1c-.4 1.8-2.9 1.8-3.4 0a1.7 1.7 0 00-2.5-1c-1.6.9-3.3-.9-2.4-2.4a1.7 1.7 0 00-1.1-2.6c-1.8-.4-1.8-2.9 0-3.4a1.7 1.7 0 001.1-2.5c-.9-1.6.8-3.3 2.4-2.4a1.7 1.7 0 002.5-1.1zM15 12a3 3 0 11-6 0 3 3 0 016 0z',
  people:  'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1m13-15a3 3 0 010 6m5 9v-1a4 4 0 00-3-3.9M9.5 10a3 3 0 100-6 3 3 0 000 6z',
  wallet:  'M3 7a2 2 0 012-2h13v4M3 7v10a2 2 0 002 2h15V9H5a2 2 0 01-2-2zm14 6h.01',
  minus:   'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 9h6',
  check:   'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  clock:   'M12 7v5l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z',
  alert:   'M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  download:'M12 4v12m0 0l-5-5m5 5l5-5M4 20h16',
  plus:    'M12 5v14M5 12h14',
  close:   'M6 6l12 12M18 6L6 18',
}
export const Icon = ({ d, size = 20, color = 'currentColor', stroke = 1.8 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={{ width: size, height: size, flexShrink: 0 }}><path d={d} /></svg>
)

/** White card, as on the Accounting home. */
export function Card({ title, sub = null, action = null, children, style = {}, pad = 16 }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: pad, fontFamily: F, minWidth: 0, ...style }}>
      {(title || action) && (
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: NAVY }}>{title}</h3>
            {sub && <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>{sub}</div>}
          </div>
          {action}
        </div>
      )}
      {children}
    </div>
  )
}

export function Kpi({ label, value, note = null, icon, tone }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: '14px 16px', display: 'flex', gap: 14, alignItems: 'center', fontFamily: F, minWidth: 0 }}>
      <div style={{ width: 46, height: 46, borderRadius: 13, background: tone[1], color: tone[0], display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon d={icon} size={22} /></div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 11.5, color: '#64748B', fontWeight: 600 }}>{label}</div>
        <div style={{ fontSize: 20, fontWeight: 900, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
        {note && <div style={{ fontSize: 11, fontWeight: 700, color: '#94A3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</div>}
      </div>
    </div>
  )
}

/** Teal button (primary), white with a border (secondary), or a solid colour. */
export function Btn({ children, onClick, kind = 'primary', disabled = false, icon = null, color = null, style = {}, title = undefined }) {
  const look = kind === 'primary' ? { background: color ?? `linear-gradient(135deg, ${TEAL} 0%, #0E5F6E 100%)`, color: '#fff', border: 'none', boxShadow: '0 2px 8px rgba(30,132,150,0.25)' }
    : kind === 'danger' ? { background: '#fff', color: '#B91C1C', border: '1px solid #FECACA' }
    : { background: '#fff', color: NAVY, border: `1px solid ${P.border}` }
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, fontFamily: F, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1, whiteSpace: 'nowrap', ...look, ...style }}>
      {icon && <Icon d={icon} size={15} stroke={2} />}{children}
    </button>
  )
}

/** A row of choice pills (small, light), for picks like earning or deduction. */
export function Choice({ value, onChange, options, disabled = false }) {
  return (
    <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([v, label]) => {
        const on = value === v
        return (
          <button key={v} type="button" disabled={disabled} onClick={() => onChange(v)}
            style={{ padding: '6px 13px', borderRadius: 99, fontSize: 12, fontWeight: 700, fontFamily: F, cursor: disabled ? 'default' : 'pointer', border: on ? 'none' : `1px solid ${P.border}`, background: on ? `linear-gradient(135deg, ${TEAL} 0%, #0E5F6E 100%)` : '#fff', color: on ? '#fff' : NAVY }}>
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** Tick-box chips for picking several (roles, campaigns). */
export function MultiChips({ value, onChange, options }) {
  const toggle = (v) => onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v])
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([v, label]) => {
        const on = value.includes(v)
        return (
          <button key={v} type="button" onClick={() => toggle(v)}
            style={{ padding: '5px 11px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, fontFamily: F, cursor: 'pointer', border: `1px solid ${on ? TEAL : P.border}`, background: on ? P.fillTeal : '#fff', color: on ? TEAL : '#475569' }}>
            {on ? '✓ ' : ''}{label}
          </button>
        )
      })}
    </div>
  )
}

export function Switch({ checked, onChange, disabled = false, label = null }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 9, cursor: disabled ? 'default' : 'pointer', fontSize: 12.5, fontWeight: 600, color: NAVY, fontFamily: F }}>
      <button type="button" disabled={disabled} onClick={() => onChange(!checked)}
        style={{ width: 38, height: 21, borderRadius: 11, border: 'none', padding: 0, position: 'relative', flexShrink: 0, cursor: 'inherit', background: checked ? TEAL : '#CBD5E1', transition: 'background .2s', opacity: disabled ? 0.6 : 1 }}>
        <span style={{ position: 'absolute', top: 2, left: checked ? 19 : 2, width: 17, height: 17, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.2)', transition: 'left .2s' }} />
      </button>
      {label}
    </label>
  )
}

export function Toast({ toast }) {
  if (!toast) return null
  return (
    <div style={{ position: 'fixed', top: 20, right: 24, zIndex: 9999, background: toast.ok ? '#D1FAE5' : '#FEE2E2', border: `1px solid ${toast.ok ? '#6EE7B7' : '#FECACA'}`, color: toast.ok ? '#065F46' : '#B91C1C', padding: '9px 16px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, fontFamily: F, boxShadow: '0 4px 16px rgba(0,0,0,0.12)', maxWidth: 420 }}>
      {toast.msg}
    </div>
  )
}

/** Centred pop-up with a teal title bar, like Accounting's pop-up panels. */
export function Modal({ title, onClose, children, width = 520 }) {
  return (
    <div onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: '100%', maxWidth: width, maxHeight: '92vh', overflow: 'auto', background: '#fff', borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.25)', fontFamily: F }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 1, background: `linear-gradient(135deg, ${TEAL} 0%, #0E5F6E 100%)`, color: '#fff', padding: '12px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'rgba(255,255,255,0.18)', border: 'none', color: '#fff', borderRadius: 8, width: 28, height: 28, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={ICON.close} size={15} stroke={2.2} /></button>
        </div>
        <div style={{ padding: 18 }}>{children}</div>
      </div>
    </div>
  )
}

export const inputCss = { width: '100%', height: 38, padding: '0 11px', borderRadius: 9, border: `1.5px solid #CBD5E1`, fontSize: 13, fontFamily: F, color: NAVY, background: '#fff', outline: 'none', boxSizing: 'border-box' }
export const labelCss = { display: 'block', fontSize: 11, fontWeight: 800, color: '#64748B', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 5, fontFamily: F }
export function Field({ label, children, hint = null, style = {} }) {
  return (
    <div style={style}>
      <label style={labelCss}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 4, fontFamily: F }}>{hint}</div>}
    </div>
  )
}
