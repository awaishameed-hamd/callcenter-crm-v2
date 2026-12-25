'use client'

// Every "Custom" date choice in the CRM asks for its dates in the Sales Dashboard's popup (user, 2026-12-25).

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { P } from '@/lib/palette'
import { businessToday } from '@/lib/format'
import PillSelect from './PillSelect'

/** The chosen dates in words, for the pill: "05 Dec to 12 Dec", with the years when they are not both this year. */
export function spanLabel(from: string, to: string) {
  if (!from || !to) return ''
  const year = [from, to].some(s => s.slice(0, 4) !== businessToday().slice(0, 4)) ? 'numeric' as const : undefined
  const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year, timeZone: 'UTC' })
  return from === to ? day(from) : `${day(from)} to ${day(to)}`
}

/** `max`: the last day that can be chosen. `single`: one "as of" date, given back as both. */
export function DateRangeDialog({ from: from0, to: to0, max, single, onApply, onClose }: {
  from: string; to: string; max?: string; single?: boolean; onApply: (from: string, to: string) => void; onClose: () => void
}) {
  const [from, setFrom] = useState(from0)
  const [to, setTo] = useState(to0)
  const box = useRef<HTMLFormElement>(null)
  const ready = !!to && (single || (!!from && from <= to))
  // After the click that opened it, which would take the focus back
  useEffect(() => { const t = setTimeout(() => box.current?.querySelector('input')?.focus(), 0); return () => clearTimeout(t) }, [])
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [onClose])
  const field = (label: string, value: string, set: (v: string) => void, min?: string) => (
    <label style={{ fontSize: 11, color: P.textLabel, fontWeight: 600 }}>{label}
      <input type="date" value={value} min={min || undefined} max={max} onChange={e => set(e.target.value)}
        style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '7px 10px', border: `1px solid ${P.border}`, borderRadius: 6, fontSize: 12, fontWeight: 400, color: P.navy, outline: 'none' }} />
    </label>
  )
  const btn: React.CSSProperties = { padding: '7px 16px', borderRadius: 6, fontSize: 12, cursor: 'pointer' }
  return createPortal(
    // React passes a popup's clicks up to the page part that opened it: stopped here
    <div onClick={e => { e.stopPropagation(); onClose() }} style={{ position: 'fixed', inset: 0, background: 'rgba(6,19,33,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, fontFamily: "'Aptos', sans-serif" }}>
      <form ref={box} role="dialog" aria-modal="true" aria-label={single ? 'Select Date' : 'Select Date Range'} onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); e.stopPropagation(); if (!ready) return; onApply(single ? to : from, to); onClose() }}
        style={{ background: '#fff', borderRadius: 12, padding: 24, minWidth: 320, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: P.navy, marginBottom: 16 }}>{single ? 'Select Date' : 'Select Date Range'}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!single && field('From Date', from, setFrom)}
          {field(single ? 'As Of Date' : 'To Date', to, setTo, single ? undefined : from)}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={{ ...btn, background: 'transparent', color: P.slate, border: `1px solid ${P.border}` }}>Cancel</button>
          <button type="submit" disabled={!ready} style={{ ...btn, background: P.navy, color: '#fff', border: 'none', opacity: ready ? 1 : 0.5 }}>Apply</button>
        </div>
      </form>
    </div>, document.body)
}

/** A filter bar's period pill: Custom opens the popup, and the pill then shows the chosen dates. Picking Custom again changes them; Cancel keeps the period as it was. */
export default function PeriodSelect({ from = '', to = '', onDates, single, options, value, onChange, ...pill }: React.ComponentProps<typeof PillSelect> & {
  from?: string; to?: string; onDates: (from: string, to: string) => void; single?: boolean
}) {
  const [asking, setAsking] = useState(false)
  const dates = value === 'custom' ? spanLabel(single ? to : from, to) : ''
  return (
    // The chosen dates are never cut short: the other pills give up their width first
    <div style={{ flexShrink: dates ? 0 : 1, minWidth: 64 }}>
      <PillSelect {...pill} searchable={false} value={value} onChange={v => (v === 'custom' ? setAsking(true) : onChange(v))}
        options={options.map(o => (o.value === 'custom' && dates ? { ...o, label: `${o.label} (${dates})` } : o))} />
      {asking && <DateRangeDialog from={from} to={to} single={single} onApply={onDates} onClose={() => setAsking(false)} />}
    </div>
  )
}
