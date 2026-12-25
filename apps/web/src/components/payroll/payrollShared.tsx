// @ts-nocheck
'use client'

// Shared pieces of the Payroll module, in the look of Accounting's Vendors page: white cards, KPI tiles,
// teal and white buttons, chips, money formats and the late-rule arithmetic (a copy of the API's lateDock,
// for the live example under Settings).

import { P } from '@/lib/palette'
import { F, NAVY, TEAL, Chip } from '@/components/accounting/arShared'

export { F, NAVY, TEAL, Chip, P }
/** Payroll is whole rupees: PKR 1,000, never .00 (user, 2026-12-21) */
export const whole = (v) => `PKR ${Math.round(Number(v || 0)).toLocaleString('en-US')}`

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthLabel = (m) => (m ? `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : '')
export const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date()).slice(0, 7)
export const shortDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
export const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][n % 100 >> 3 ^ 1 && n % 10] || 'th'}`
export const amount = (v) => Math.round(Number(v || 0)).toLocaleString('en-US')
export const monthOptions = MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, '0'), label: m }))
export const yearOptions = (month) => {
  const now = Number(thisMonth().slice(0, 4)), y = Number(month.slice(0, 4))
  return Array.from({ length: Math.max(now + 1, y) - 2026 + 1 }, (_, i) => ({ value: String(2026 + i), label: String(2026 + i) }))
}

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

/** Information columns that hold rupees, shown as amounts. */
export const MONEY_INFO = ['paid', 'balance', 'per_day', 'total_package']
/** A built-in column's name: as renamed in Settings, else its own. */
export const colName = (settings, key, fallback) => settings?.labels?.[key] || fallback
export const METHOD_LABEL = { manual: 'Entered each month', fixed: 'Fixed amount', percent_basic: 'Percent of basic', percent_gross: 'Percent of gross' }
export const ROLE_OPTS = [['AGENT', 'Agents'], ['MANAGER', 'Managers'], ['DIRECTOR', 'Directors'], ['ADMIN', 'Admin'], ['IT', 'IT Team'], ['SUPPORT', 'Support Staff']]
export const STATUS = {
  draft:     { label: 'Draft', tone: ['#475569', '#F1F5F9'] },
  submitted: { label: 'Waiting for director', tone: ['#92400E', '#FEF3C7'] },
  approved:  { label: 'Approved', tone: ['#166534', '#DCFCE7'] },
}
export const EARN = ['#166534', '#DCFCE7'], DEDUCT = ['#B91C1C', '#FEE2E2']

export const ICON = {
  people:  'M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z',
  wallet:  'M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3',
  minus:   'M15 12H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z',
  check:   'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  cash:    'M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z',
  gift:    'M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H5.25a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z',
  cog:     'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281zM15 12a3 3 0 11-6 0 3 3 0 016 0z',
  send:    'M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5',
  undo:    'M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3',
  download:'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
  plus:    'M12 4.5v15m7.5-7.5h-15',
  close:   'M6 18L18 6M6 6l12 12',
  alert:   'M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z',
  clock:   'M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z',
  lock:    'M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z',
  bank:    'M12 21v-8.25M15.75 21v-8.25M8.25 21v-8.25M3 9l9-6 9 6m-1.5 12V10.332A48.36 48.36 0 0012 9.75c-2.551 0-5.056.2-7.5.582V21M3 21h18M12 6.75h.008v.008H12V6.75z',
}
export const Icon = ({ d, size = 18, stroke = 1.8 }) => (
  <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={stroke} style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
)

export const card = { background: '#fff', borderRadius: 16, border: '1px solid #E6EAF0', boxShadow: '0 4px 16px rgba(19,46,87,0.06)' }

/** White card, as on Accounting's Vendors page. */
export function Card({ title = null, sub = null, right = null, children, style = {} }) {
  return (
    <section style={{ ...card, padding: 18, minWidth: 0, fontFamily: F, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 140 }}>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: NAVY }}>{title}</h3>
            {sub && <p style={{ margin: '2px 0 0', fontSize: 11.5, color: '#64748B' }}>{sub}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

// The card's own fonts, no icon, a slightly bigger heading and smaller figures, on a flat fill of its light colour (user, 2026-12-21)
export function Kpi({ label, value, note = null, tone, hint = null, onClick = null }: { label: string; value: React.ReactNode; note?: React.ReactNode; tone: readonly string[]; hint?: string | null; onClick?: (() => void) | null }) {
  const [fg, bg] = tone
  return (
    <div onClick={onClick ?? undefined} style={{ ...card, background: bg, border: `1px solid ${fg}55`, padding: '14px 16px', fontFamily: F, minWidth: 0, cursor: onClick ? 'pointer' : 'default' }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 900, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
      {note && <div title={hint ?? (typeof note === 'string' ? note : undefined)} style={{ fontSize: 10.5, color: fg, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</div>}
    </div>
  )
}

/** Vendors-page buttons: teal for the main action, white for the rest, red outline for undo or send back. */
export function Btn({ children, onClick, kind = 'white', disabled = false, icon = null, style = {}, title = undefined }) {
  const look = kind === 'teal' ? { background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, color: '#fff', border: '1px solid transparent', backgroundOrigin: 'border-box', boxShadow: '0 4px 12px rgba(30,132,150,0.28)' }
    : kind === 'green' ? { background: 'linear-gradient(135deg, #16A34A, #15803D)', color: '#fff', border: '1px solid transparent', backgroundOrigin: 'border-box', boxShadow: '0 4px 12px rgba(22,163,74,0.25)' }
    : kind === 'red' ? { background: '#fff', color: '#B91C1C', border: '1px solid #FECACA' }
    : { background: '#fff', color: NAVY, border: '1px solid #DCE2EA' }
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 11, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1, fontSize: 12.5, fontWeight: 700, fontFamily: F, whiteSpace: 'nowrap', ...look, ...style }}>
      {icon && <Icon d={icon} size={16} />}{children}
    </button>
  )
}

/** A row of choice pills, for picks like earning or deduction and the payment method. */
export function Choice({ value, onChange, options, disabled = false }) {
  return (
    <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([v, label]) => {
        const on = Array.isArray(value) ? value.includes(v) : value === v
        return (
          <button key={v} type="button" disabled={disabled} onClick={() => onChange(v)}
            style={{ padding: '7px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, fontFamily: F, cursor: disabled ? 'default' : 'pointer', border: `1px solid ${on ? TEAL : '#DCE2EA'}`, background: on ? P.fillTeal : '#fff', color: on ? TEAL : NAVY }}>
            {on && Array.isArray(value) ? '✓ ' : ''}{label}
          </button>
        )
      })}
    </div>
  )
}

/** Tick chips for picking several (roles, campaigns). */
export const MultiChips = ({ value, onChange, options }) => (
  <Choice value={value} options={options} onChange={v => onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v])} />
)

export const inputCss = { width: '100%', height: 38, padding: '0 11px', borderRadius: 9, border: '1px solid #DCE2EA', fontSize: 13, fontFamily: F, color: NAVY, background: '#fff', outline: 'none', boxSizing: 'border-box' }
export function Field({ label, children, hint = null, style = {} }) {
  return (
    <div style={style}>
      <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, color: '#64748B', marginBottom: 5, fontFamily: F }}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 4, fontFamily: F }}>{hint}</div>}
    </div>
  )
}

/** Gold-headed table for short lists inside a card (the sheet itself uses DataTable). */
export function MiniTable({ heads, children }) {
  return (
    <div style={{ overflowX: 'auto', border: `1px solid ${P.border}`, borderRadius: 12 }}>
      <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 12.5, fontFamily: F }}>
        <thead><tr>{heads.map((h, i) => <th key={i} style={{ padding: '7px 12px', background: P.gold, color: '#1a1a1a', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', textAlign: 'center', whiteSpace: 'nowrap' }}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}
export const td = (extra = {}) => ({ padding: '8px 12px', borderBottom: `1px solid ${P.border}50`, color: '#1a1a1a', whiteSpace: 'nowrap', ...extra })

/** On/off switch with inline sizes (the Tailwind one in crm/shared loses its width here). */
export function Toggle({ checked, onChange, disabled = false }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      style={{ width: 38, height: 21, minWidth: 38, borderRadius: 11, border: 'none', padding: 0, position: 'relative', flexShrink: 0, cursor: disabled ? 'not-allowed' : 'pointer', background: checked ? TEAL : '#CBD5E1', transition: 'background .2s', opacity: disabled ? 0.55 : 1 }}>
      <span style={{ position: 'absolute', top: 2, left: checked ? 19 : 2, width: 17, height: 17, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.25)', transition: 'left .2s' }} />
    </button>
  )
}

/** A numbered step inside a form. */
export function FormGroup({ n, title, children }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #EEF1F5', borderRadius: 14, padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ width: 22, height: 22, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, color: '#fff', fontSize: 11.5, fontWeight: 800 }}>{n}</span>
        <span style={{ fontFamily: "'Outfit', sans-serif", fontSize: 14, fontWeight: 700, color: NAVY }}>{title}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>{children}</div>
    </div>
  )
}
