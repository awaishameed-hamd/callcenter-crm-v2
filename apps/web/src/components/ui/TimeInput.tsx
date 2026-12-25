'use client'

// Every time box in the CRM. The browser's own time popup is never used (user, 2026-12-25).

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { P } from '@/lib/palette'
import { formatTime12h } from '@/lib/utils'

const W = 264, H = 262
const two = (n: number | string) => String(n).padStart(2, '0')

/** Value in and out is "HH:mm" (24 hour), as the browser's time input had it; people see and pick 12-hour time. */
export default function TimeInput({ value, onChange, id, className = '', style }: {
  value: string; onChange: (value: string) => void; id?: string; className?: string; style?: React.CSSProperties
}) {
  const field = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const open = () => {
    const r = field.current!.getBoundingClientRect()
    const below = r.bottom + 4 + H <= window.innerHeight - 8
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - W - 8)), top: Math.max(8, below ? r.bottom + 4 : r.top - H - 4) })
  }
  const close = () => { setAt(null); field.current?.focus() }
  return (
    <>
      <button ref={field} type="button" id={id} onClick={open} aria-haspopup="dialog" aria-expanded={!!at} className={className}
        style={{ ...style, display: 'inline-flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, textAlign: 'left', whiteSpace: 'nowrap', cursor: 'pointer' }}>
        {formatTime12h(value) ?? 'Select time'}
        <svg viewBox="0 0 24 24" width={13} height={13} fill="none" stroke={P.teal} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }} aria-hidden>
          <circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l3.5 2" />
        </svg>
      </button>
      {at && createPortal(<TimePopup value={value} at={at} onChange={onChange} onClose={close} />, document.body)}
    </>
  )
}

/** A pick shows in the box at once; Done, Enter, Escape or a click outside only closes it. */
function TimePopup({ value, at, onChange, onClose }: { value: string; at: { left: number; top: number }; onChange: (value: string) => void; onClose: () => void }) {
  const [h24, min] = value ? value.split(':').map(Number) : [NaN, 0]
  const [t, setT] = useState({ h: Number.isNaN(h24) ? '' : two(h24 % 12 || 12), m: two(min), pm: h24 >= 12 })
  const hour = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { hour.current?.select() }, [])
  useEffect(() => { window.addEventListener('resize', onClose); return () => window.removeEventListener('resize', onClose) })
  const set = (part: Partial<typeof t>) => {
    const n = { ...t, ...part }, h = Number(n.h), m = Number(n.m)
    setT(n)
    if (h >= 1 && h <= 12 && n.m !== '' && m <= 59) onChange(`${two((h % 12) + (n.pm ? 12 : 0))}:${two(m)}`)
  }
  const typed = (key: 'h' | 'm', label: string, ref?: React.Ref<HTMLInputElement>) => (
    <input ref={ref} value={t[key]} aria-label={label} inputMode="numeric" placeholder="00"
      onChange={e => set({ [key]: e.target.value.replace(/\D/g, '').slice(0, 2) })} onFocus={e => e.target.select()} onBlur={() => t[key] && setT({ ...t, [key]: two(t[key]) })}
      style={{ width: 46, height: 34, boxSizing: 'border-box', border: 0, borderRadius: 7, background: '#fff', color: P.navy, fontSize: 18, fontWeight: 700, textAlign: 'center', outline: 'none', fontFamily: 'inherit' }} />
  )
  const grid = (label: string, key: 'h' | 'm', list: number[]) => (
    <div role="group" aria-label={label}>
      <div style={{ fontSize: 11, fontWeight: 700, color: P.teal, margin: '0 0 4px' }}>{label}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4 }}>
        {list.map(n => {
          const on = t[key] !== '' && Number(t[key]) === n
          return (
            <button key={n} type="button" aria-pressed={on} onClick={() => set({ [key]: two(n) })} className={on ? '' : 'hover:bg-[#E5F3F5]'}
              style={{ height: 26, borderRadius: 6, border: `1px solid ${on ? P.teal : P.border}`, ...(on && { background: P.teal }), color: on ? '#fff' : P.navy, fontSize: 12.5, fontWeight: on ? 700 : 500, cursor: 'pointer', fontFamily: 'inherit' }}>
              {key === 'm' ? two(n) : n}
            </button>
          )
        })}
      </div>
    </div>
  )
  return (
    // React passes a popup's clicks and keys up to the page part that opened it: stopped here
    <div onClick={e => { e.stopPropagation(); onClose() }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && e.target instanceof HTMLInputElement)) { e.preventDefault(); onClose() } }}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, fontFamily: "'Aptos', sans-serif" }}>
      <div role="dialog" aria-modal="true" aria-label="Select time" onClick={e => e.stopPropagation()}
        style={{ position: 'absolute', ...at, width: W, boxSizing: 'border-box', background: '#fff', borderRadius: 10, overflow: 'hidden', boxShadow: '0 10px 32px rgba(6,19,33,0.28)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 12px', background: P.teal, color: '#fff' }}>
          {typed('h', 'Hour', hour)}
          <span style={{ fontSize: 20, fontWeight: 700 }}>:</span>
          {typed('m', 'Minute')}
          <div role="group" aria-label="AM or PM" style={{ marginLeft: 'auto', display: 'flex', borderRadius: 7, overflow: 'hidden', border: '1px solid #fff' }}>
            {[false, true].map(pm => (
              <button key={String(pm)} type="button" aria-pressed={t.pm === pm} onClick={() => set({ pm })}
                style={{ width: 42, height: 32, border: 0, background: t.pm === pm ? '#fff' : 'transparent', color: t.pm === pm ? P.teal : '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{pm ? 'PM' : 'AM'}</button>
            ))}
          </div>
        </div>
        <div style={{ display: 'grid', gap: 9, padding: '10px 12px 12px' }}>
          {grid('Hour', 'h', Array.from({ length: 12 }, (_, i) => i + 1))}
          {grid('Minute', 'm', Array.from({ length: 12 }, (_, i) => i * 5))}
          <button type="button" onClick={onClose} style={{ justifySelf: 'end', height: 28, padding: '0 18px', borderRadius: 6, border: 0, background: P.navy, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Done</button>
        </div>
      </div>
    </div>
  )
}
