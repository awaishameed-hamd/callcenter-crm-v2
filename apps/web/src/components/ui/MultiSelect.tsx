'use client'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

const NAVY = '#132E57'
const TEAL = '#1E8496'

/** StyledSelect's look for picking several values. The first row is "All" (an empty list): picking it
 *  clears the rest; picking anything else unticks it. The list stays open while ticking. */
export default function MultiSelect({ value, onChange, options, allLabel = 'All', compact, slim, disabled }: {
  value: string[]
  onChange: (v: string[]) => void
  options: { value: string; label: string }[]
  allLabel?: string
  compact?: boolean
  /** 30px-high variant for header pills, as StyledSelect's; `allLabel` is then only the prompt, with no row of its own. */
  slim?: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!wrapRef.current?.contains(t) && !dropRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const place = () => {
    const r = wrapRef.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 10, above = r.top - 10
    const up = below < 180 && above > below
    const maxHeight = Math.max(120, Math.min(260, up ? above : below))
    const width = Math.max(r.width, 200)
    setPos(up ? { bottom: window.innerHeight - r.top + 3, left: r.left, width, maxHeight } : { top: r.bottom + 3, left: r.left, width, maxHeight })
  }
  useLayoutEffect(() => { if (open) place() }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const labelOf = (v: string) => options.find(o => o.value === v)?.label ?? v
  const text = value.length === 0 ? allLabel : slim && value.length > 1 ? `${value.length} selected` : value.length <= 2 ? value.map(labelOf).join(', ') : `${labelOf(value[0])} and ${value.length - 1} more`
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v])
  const row = (key: string, label: string, on: boolean, pick: () => void) => (
    <div key={key} onMouseDown={e => { e.preventDefault(); pick() }}
      style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 12px', fontSize: 13, fontFamily: "'Aptos',sans-serif", cursor: 'pointer', color: on ? TEAL : NAVY, fontWeight: on ? 700 : 400, background: on ? '#E5F3F5' : 'transparent', borderBottom: '1px solid #F0EDE5' }}>
      <span style={{ width: 15, height: 15, borderRadius: 4, flexShrink: 0, border: `1.5px solid ${on ? TEAL : '#C9CED6'}`, background: on ? TEAL : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {on && <svg width={10} height={10} fill="none" viewBox="0 0 24 24" stroke="#fff" strokeWidth={3.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>}
      </span>
      {label}
    </div>
  )
  const size: React.CSSProperties = compact ? { height: 26, padding: '0 24px 0 8px', fontSize: 12, borderRadius: 6, borderWidth: 1 } : slim ? { height: 30, padding: '0 28px 0 14px', fontSize: 12.5, borderRadius: 30, borderWidth: 0 } : { height: 40, padding: '0 30px 0 12px', fontSize: 13, borderRadius: 8 }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <button type="button" disabled={disabled} onClick={() => setOpen(o => !o)} title={value.map(labelOf).join(', ') || undefined}
        style={{ width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', textAlign: 'left', border: '1.5px solid #E0DDD5', background: disabled ? '#F9FAFB' : '#fff', color: value.length ? NAVY : '#475569', fontFamily: "'Aptos', sans-serif", fontWeight: value.length ? 600 : 400, cursor: disabled ? 'not-allowed' : 'pointer', ...size }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
        <span style={{ position: 'absolute', right: compact ? 7 : 10, top: '50%', transform: 'translateY(-50%)', color: '#808080', display: 'flex' }}>
          <svg width={compact ? 10 : 13} height={compact ? 10 : 13} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d={open ? 'M18 15l-6-6-6 6' : 'M6 9l6 6 6-6'} /></svg>
        </span>
      </button>
      {open && pos && createPortal(
        <div ref={dropRef} style={{ position: 'fixed', zIndex: 5000, top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, boxSizing: 'border-box', background: '#fff', border: '1.5px solid #E0DDD5', borderRadius: 8, boxShadow: '0 6px 20px rgba(0,0,0,0.12)', maxHeight: pos.maxHeight, overflowY: 'auto' }}>
          {!slim && row('__all', allLabel, value.length === 0, () => onChange([]))}
          {options.map(o => row(o.value, o.label, value.includes(o.value), () => toggle(o.value)))}
        </div>,
        document.body,
      )}
    </div>
  )
}
