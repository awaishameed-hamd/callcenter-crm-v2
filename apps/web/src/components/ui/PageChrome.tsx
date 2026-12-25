'use client'

// Page furniture copied from argroup.cloud so every Metavoice screen shares one look:
// Page titles in a 52px band, the teal pill filter bar, and the gradient action button.
import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { P } from '@/lib/palette'
import { useLayout } from '@/components/layout/AppLayout'

const FONT = "'Aptos', sans-serif"

/** Size of every button in a page heading: the same height and text as the Sales Dashboard's pills, so a button and the pills beside it match (user, 2026-12-19). */
export const HEAD_BTN = { height: 34.5, boxSizing: 'border-box', padding: '0 14px', borderRadius: 8, fontSize: 11, fontWeight: 700 } as const

/** Full-page wrapper: grey canvas with argroup's side gutter. */
export function PageShell({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <div style={{ padding: '0 20px 20px', minHeight: '100vh', background: P.bgMain, fontFamily: FONT, ...style }}>{children}</div>
}

/** Uppercase title in teal, in the title font of globals.css; `side` is the smaller one for side panels. */
export function PageTitle({ children, side }: { children: React.ReactNode; side?: boolean }) {
  return (
    <h1 style={{ margin: 0, color: P.teal, font: side ? 'var(--title-side)' : 'var(--title)', textTransform: 'uppercase', display: 'inline-block', whiteSpace: 'nowrap' }}>
      {children}
    </h1>
  )
}

/** Title row: 52px tall, title on the left, actions on the right. */
export function PageHeader({ title, actions, children, onBack }: { title: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode; onBack?: () => void }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, marginBottom: 8, flexWrap: 'wrap', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <PageTitle>{title}</PageTitle>
        {children}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{actions}<BackButton onBack={onBack} /></div>
    </div>
  )
}

/** On a picture a header button is see-through, only its outline and words (user, 2026-12-23). */
// A soft white glow keeps the words readable over a dark part of the picture without filling the button
// Still no fill, but plainly visible on any picture (user, 2026-12-23: could not see Back on Payroll): bigger bold navy words, a firm navy outline, a strong white halo
export const CLEAR_BTN: React.CSSProperties = { background: 'transparent', border: '1.5px solid #132E57', color: '#132E57', boxShadow: '0 0 0 1px rgba(255,255,255,0.85), 0 0 10px rgba(255,255,255,0.9)', fontSize: 13, fontWeight: 800, textShadow: '0 0 2px #fff, 0 0 4px #fff, 0 0 8px #fff, 0 0 12px #fff', filter: 'drop-shadow(0 0 3px #fff)' }

/** Back to the page you came from, filters and all (they live in its address); hidden on the first page of the tab.
 *  `clear`: on a picture. `force`: shown though the address did not change (an Accounting step). `onBack`: a step inside the page instead. */
export function BackButton({ clear = false, force = false, onBack }: { clear?: boolean; force?: boolean; onBack?: () => void }) {
  const { canBack } = useLayout()
  const router = useRouter()
  if (!canBack && !force && !onBack) return null
  return (
    <button type="button" onClick={onBack ?? (() => router.back())} title="Back to where you were"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...HEAD_BTN, fontFamily: FONT, border: '1px solid #DCE2EA', background: '#fff', color: P.navy, cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(19,46,87,0.10)' , ...(clear ? CLEAR_BTN : {})}}>
      <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" /></svg>
      Back
    </button>
  )
}

/** What a report is grouped by: white pills in the page's header, sized as the Sales Dashboard's. */
/** A number card's text, as on the Sales Dashboard: heading on top, then the number, then a note (user, 2026-12-21). */
/** Heading in Amasis, everything else in the sidebar's DM Sans, all of it black (user, 2026-12-25). */
export const CARD_FONT = "'DM Sans', 'Aptos', sans-serif"
export const CARD_LABEL: React.CSSProperties = { font: 'var(--card-label)', color: '#000', letterSpacing: '0.03em', textTransform: 'uppercase', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
export const CARD_VALUE: React.CSSProperties = { fontFamily: CARD_FONT, color: '#000', fontSize: 21, letterSpacing: '-0.02em', fontWeight: 700, marginTop: 9, lineHeight: 1 }
export const CARD_NOTE: React.CSSProperties = { fontFamily: CARD_FONT, color: '#000', fontSize: 11, marginTop: 4 }

// Note and small figures share one line of the card
const TIGHT_NOTE: React.CSSProperties = { fontSize: 10.5, letterSpacing: '-0.03em' }

/** The Sales Dashboard's number card: heading, number and note on the left, small figures on the right. `on`: its sales are the ones listed below. `slim`: a little lower, for a card with no note (84px: 59 looked squeezed, 92 too tall; user, 2026-12-25). */
/** A Dashboard card's fill; the attendance calendars' heading wears the Approved card's (user, 2026-12-26) */
export const cardFill = (color: string) => `linear-gradient(135deg, color-mix(in srgb, ${color} 30%, #fff) 0%, color-mix(in srgb, ${color} 14%, #fff) 100%)`

export function StatCard({ label, value, color, hint, lines, loading, onClick, title, on, slim }: {
  label: string; value: React.ReactNode; color: string; hint?: string | null; lines?: { label: string; value: React.ReactNode }[] | null
  loading?: boolean; onClick?: () => void; title?: string; on?: boolean; slim?: boolean
}) {
  return (
    <div onClick={onClick} title={title} style={{ cursor: onClick ? 'pointer' : undefined, background: cardFill(color), border: `1px solid ${on ? color : `${color}55`}`, boxShadow: on ? `0 0 0 1px ${color}` : undefined, borderRadius: 8, padding: slim ? '10px 14px' : 14, minHeight: slim ? 84 : 80, boxSizing: 'border-box', display: 'flex', justifyContent: 'space-between', alignItems: slim ? 'center' : 'flex-start', overflow: 'hidden' }}>
      <div style={{ minWidth: 0 }}>
        <div style={CARD_LABEL}>{label}</div>
        {loading
          ? <div style={{ width: 55, height: 24, background: P.border, borderRadius: 4, marginTop: 9 }} />
          : <div style={CARD_VALUE}>{value}</div>}
        {hint && <div style={{ ...CARD_NOTE, ...TIGHT_NOTE }}>{hint}</div>}
      </div>
      {lines && !loading && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', ...(slim ? { gap: 3, lineHeight: 1.3 } : { gap: 3, paddingTop: 6 }), flexShrink: 0 }}>
          {lines.map(l => (
            <div key={l.label} style={{ ...CARD_NOTE, ...TIGHT_NOTE, marginTop: 0, whiteSpace: 'nowrap' }}>{l.label}&nbsp;&nbsp;<span style={{ fontWeight: 700 }}>{l.value}</span></div>
          ))}
        </div>
      )}
    </div>
  )
}

/** The Sales Dashboard's toggle look, used by every switch in the CRM (user, 2026-12-21). */
export const PILL_BOX: React.CSSProperties = { display: 'flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3, flexShrink: 0 }
export const pillBtn = (on: boolean, fill: string = P.navy): React.CSSProperties => ({ background: on ? fill : 'transparent', color: on ? '#fff' : P.slate, border: 'none', padding: '5px 13px', borderRadius: 6, fontSize: 11, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all 0.15s', fontFamily: FONT })

export function HeadPills<T extends string>({ value, onChange, options, fill }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; fill?: string }) {
  return (
    <div style={PILL_BOX}>
      {options.map(([key, label]) => {
        const on = key === value
        return (
          <button key={key} type="button" aria-pressed={on} onClick={() => onChange(key)}
            style={pillBtn(on, fill)}>
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** The teal rounded bar that holds every filter on a page. */
export function FilterBar({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    // One row, never two: when space runs out the pills give up width and cut their text with "…" (user, 2026-12-22)
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: P.teal, borderRadius: 40, padding: '5px 8px', flexWrap: 'nowrap', marginBottom: 8, ...style }}>
      {children}
    </div>
  )
}

export function FilterSep() {
  return <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.3)', flexShrink: 0, margin: '0 2px' }} />
}

/** Single-choice pills inside the filter bar: navy when chosen, white text otherwise. */
export function FilterPills<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] | { value: T; label: string }[]
}) {
  const list = (options as any[]).map(o => (Array.isArray(o) ? { value: o[0], label: o[1] } : o)) as { value: T; label: string }[]
  return (
    <>
      {list.map(o => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          style={{
            flexShrink: 0, padding: '4px 12px', borderRadius: 40, border: 'none', cursor: 'pointer',
            fontSize: 12, fontWeight: 600, fontFamily: FONT, transition: 'all .15s', whiteSpace: 'nowrap',
            background: value === o.value ? P.navy : 'transparent',
            color: value === o.value ? '#fff' : 'rgba(255,255,255,0.85)',
          }}>
          {o.label}
        </button>
      ))}
    </>
  )
}

/** Translucent search box for the filter bar. Calls onEnter when Enter is pressed, if given. */
export function FilterSearch({ value, onChange, onEnter, placeholder = 'Search...', width = 200 }: {
  value: string; onChange: (v: string) => void; onEnter?: () => void; placeholder?: string; width?: number
}) {
  return (
    // Gives up its spare width first, so the filters stay on one line
    <div style={{ position: 'relative', flex: '1 1 120px', maxWidth: width }}>
      <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="rgba(255,255,255,0.8)" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
      </svg>
      <input type="text" className="completed-search" placeholder={placeholder} value={value}
        onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && onEnter) onEnter() }}
        style={{ width: '100%', boxSizing: 'border-box', paddingLeft: 28, paddingRight: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 30, border: '1.5px solid rgba(255,255,255,0.35)', fontSize: 12, outline: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff', fontFamily: FONT }} />
    </div>
  )
}

/** Date field styled for the filter bar. */
export function FilterDate({ value, onChange, title }: { value: string; onChange: (v: string) => void; title?: string }) {
  return (
    <input type="date" value={value} title={title} onChange={e => onChange(e.target.value)}
      style={{ flexShrink: 0, width: 108, boxSizing: 'border-box', padding: '4px 8px', borderRadius: 30, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 600, fontFamily: FONT, background: value ? P.navy : 'rgba(255,255,255,0.18)', color: '#fff', outline: 'none', colorScheme: 'dark' }} />
  )
}

/** Right-aligned white count, e.g. "12 users". */
export function FilterCount({ children }: { children: React.ReactNode }) {
  return <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', padding: '0 4px', marginLeft: 'auto' }}>{children}</span>
}

/** The bar's right end: counts, Export and actions, in that order. */
export function FilterEnd({ children }: { children: React.ReactNode }) {
  return <div style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>{children}</div>
}

/** Small white-outline button that sits inside the filter bar (Export, Reset); `solid`: navy, for the screen's main action. */
export function FilterButton({ children, onClick, disabled, solid }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; solid?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5, padding: '4px 12px', borderRadius: 20, border: `1px solid ${solid ? P.navy : 'rgba(255,255,255,0.4)'}`, background: solid ? P.navy : 'rgba(255,255,255,0.15)', color: '#fff', fontSize: 11, fontWeight: 700, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1, fontFamily: FONT, whiteSpace: 'nowrap' }}>
      {children}
    </button>
  )
}

/** Teal gradient action button used for "New User", "New Client" and similar. */
export function PrimaryButton({ children, onClick, disabled, type = 'button' }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; type?: 'button' | 'submit' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      style={{ display: 'flex', alignItems: 'center', gap: 6, ...HEAD_BTN, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1, fontFamily: FONT, letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
      {children}
    </button>
  )
}

/** White outline button for secondary header actions such as Export. */
export function SecondaryButton({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ display: 'flex', alignItems: 'center', gap: 6, ...HEAD_BTN, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1, fontFamily: FONT, whiteSpace: 'nowrap' }}>
      {children}
    </button>
  )
}

export const DownloadIcon = () => (
  <svg width={14} height={14} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
)

/** "Columns" toggle for the filter bar. Keeps at least one column visible. */
export function ColumnPicker({ columns, visible, onChange }: { columns: { key: string; label: string }[]; visible: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  const keys = columns.map(c => c.key)
  const shown = visible.filter(k => keys.includes(k))
  const all = shown.length === columns.length
  const toggle = (key: string) => {
    if (shown.includes(key) && shown.length === 1) return
    onChange(shown.includes(key) ? shown.filter(k => k !== key) : keys.filter(k => k === key || shown.includes(k)))
  }
  return (
    <div ref={ref} style={{ position: 'relative', flexShrink: 0 }}>
      <button type="button" onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 12px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.4)', background: open ? P.navy : 'rgba(255,255,255,0.15)', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: FONT, whiteSpace: 'nowrap' }}>
        <svg width={12} height={12} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 4.5v15m6-15v15M4.5 19.5h15a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5h-15A1.5 1.5 0 0 0 3 6v12a1.5 1.5 0 0 0 1.5 1.5Z" /></svg>
        Columns {!all && <span style={{ opacity: 0.75 }}>({shown.length}/{columns.length})</span>}
      </button>
      {open && (
        <div style={{ position: 'absolute', left: 0, top: '100%', marginTop: 6, zIndex: 30, width: 208, maxHeight: 360, overflowY: 'auto', background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', fontFamily: FONT }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', cursor: 'pointer', borderBottom: `1px solid ${P.border}`, background: P.fillTeal }}>
            <input type="checkbox" checked={all} onChange={() => onChange(all ? [keys[0]] : keys)} style={{ accentColor: P.teal, cursor: 'pointer' }} />
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: P.navy }}>{all ? 'Deselect All' : 'Select All'}</span>
          </label>
          {columns.map(col => (
            <label key={col.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', cursor: 'pointer' }}
              onMouseEnter={e => { e.currentTarget.style.background = '#F8FAFC' }} onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
              <input type="checkbox" checked={shown.includes(col.key)} onChange={() => toggle(col.key)} style={{ accentColor: P.teal, cursor: 'pointer' }} />
              <span style={{ fontSize: 12, color: shown.includes(col.key) ? P.navy : P.textMuted }}>{col.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

/** Pagination strip under a table: "Showing 1 to 20 of 54 users" with Previous / Next. */
export function Pager({ page, lastPage, perPage, total, shown, noun, onPage }: {
  page: number; lastPage: number; perPage: number; total: number; shown: number; noun: string; onPage: (p: number) => void
}) {
  if (lastPage <= 1) return null
  const from = (page - 1) * perPage + 1
  const btn = (label: string, to: number, off: boolean) => (
    <button type="button" disabled={off} onClick={() => onPage(to)}
      style={{ padding: '5px 12px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, fontSize: 12, fontWeight: 600, cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.4 : 1, fontFamily: FONT }}>
      {label}
    </button>
  )
  // The right side stays empty: the floating refresh button rests there and covered Next
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 64px 8px 14px', marginTop: 8, border: `1px solid ${P.border}`, borderRadius: 12, background: '#fff', fontFamily: FONT }}>
      <span style={{ fontSize: 12, color: P.textMuted }}>Showing {from} to {from + shown - 1} of {total} {noun}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {btn('Previous', page - 1, page <= 1)}
        <span style={{ fontSize: 12, color: P.textMuted }}>{page} / {lastPage}</span>
        {btn('Next', page + 1, page >= lastPage)}
      </div>
    </div>
  )
}

export const PlusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
  </svg>
)
