// @ts-nocheck
'use client'

// The bar on top of Settings and Reports, laid out as MS Excel's (user, 2026-12-25): small tabs, one white strip under
// them, its groups split by thin lines with their names at the bottom, and the switches, boxes and lists set right there.
// What a button opens stands under the strip, not in a popup (Pop and the list editor ListPop; user, 2026-12-26).

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { P } from '@/lib/palette'
import { errMsg } from '@/lib/api'
import StyledSelect from './StyledSelect'
import { ColorPicker } from './ColorPicker'
import { DialogShell } from './DeleteConfirm'
import { usePhone } from '@/hooks/useMediaQuery'

const F = "'Aptos', sans-serif", NAVY = P.navy, TEAL = P.teal, LINE = '#D3E1E6'
const ROW = 24, BODY = ROW * 3

/** Icons of the strip, on a 24 box. A page may pass any path of its own instead. */
export const RI = {
  building: 'M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21',
  list:     'M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm0 5.25h.007v.008H3.75V12Zm0 5.25h.007v.008H3.75v-.008Z',
  shield:   'M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z',
  lock:     'M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z',
  tag:      'M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3ZM6 6h.008v.008H6V6Z',
  percent:  'm9 14.25 6-6m4.5-3.493V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0c1.1.128 1.907 1.077 1.907 2.185ZM9.75 9h.008v.008H9.75V9Zm4.5 4.5h.008v.008h-.008V13.5Z',
  calendar: 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5',
  card:     'M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Z',
  key:      'M15.75 5.25a3 3 0 0 1 3 3m3 0a6 6 0 0 1-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1 1 21.75 8.25Z',
  doc:      'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  pin:      'M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1 1 15 0Z',
  cube:     'm21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  upload:   'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5',
  chart:    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z',
  book:     'M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25',
  grid:     'M3 5.25A1.25 1.25 0 0 1 4.25 4h15.5A1.25 1.25 0 0 1 21 5.25v13.5A1.25 1.25 0 0 1 19.75 20H4.25A1.25 1.25 0 0 1 3 18.75V5.25ZM3 9h18M3 14.5h18M9 9v11M15 9v11',
  coins:    'M12 6v12m-3-2.818.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  undo:     'M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3',
  clock:    'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  people:   'M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z',
  mail:     'M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75',
  plus:     'M12 4.5v15m7.5-7.5h-15',
  star:     'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z',
  hash:     'M5.25 8.25h15m-16.5 7.5h15m-1.8-13.5-3.9 19.5m-2.1-19.5-3.9 19.5',
}

/** Two-tone, like Office's: the shape in its colour over a light fill of it. */
export const Glyph = ({ d, tone = TEAL, size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={`${tone}2B`} stroke={tone} strokeWidth={size > 20 ? 1.4 : 1.8} aria-hidden style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
)

const one = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const line = { display: 'flex', alignItems: 'center', gap: 6, height: ROW, padding: '0 6px', borderRadius: 4, fontFamily: F, fontSize: 12, color: NAVY, whiteSpace: 'nowrap' }
const smallBox = { height: 20, borderRadius: 4, border: `1px solid ${LINE}`, background: '#fff', padding: '0 5px', fontFamily: F, fontSize: 12, color: NAVY, outline: 'none' }

/** A number set in the strip: kept on Enter or when left, put back if it is not between min and max. */
function NumBox({ value, onSet, min = 0, max = 999, empty = null, width = 44, disabled = false, label }) {
  const [v, setV] = useState(value ?? ''), at = String(value ?? '')
  useEffect(() => setV(at), [at])
  const keep = () => {
    const t = String(v).trim()
    if (t === at) return
    if (t === '' && empty !== null) return onSet(null)
    const x = Number(t)
    if (t === '' || !Number.isFinite(x) || x < min || x > max) return setV(at)
    onSet(x)
  }
  return <input inputMode="decimal" value={v} disabled={disabled} placeholder={empty ?? ''} aria-label={label} title={`${min} to ${max}`} onChange={e => setV(e.target.value.replace(/[^\d.]/g, ''))} onBlur={keep}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setV(at) }} style={{ ...smallBox, width, textAlign: 'center', opacity: disabled ? 0.55 : 1 }} />
}

/** One thing in the strip. `kind`: big, small (default), check, pick, num, color or own (`node`). */
function Item({ i: item, open }) {
  const i = { ...item, active: item.active ?? item.key === open }
  const off = !!i.disabled, tip = i.hint ?? (typeof i.note === 'string' ? i.note : undefined)
  if (i.kind === 'own') return i.node
  if (i.kind === 'check') return (
    <label title={tip} className={off ? undefined : 'hover:bg-[#E5F3F5]'} style={{ ...line, cursor: off ? 'default' : 'pointer', opacity: off ? 0.55 : 1 }}>
      <input type="checkbox" checked={!!i.on} disabled={off} onChange={e => i.onSet(e.target.checked)} style={{ width: 13, height: 13, margin: 0, accentColor: TEAL }} />{i.label}
    </label>
  )
  if (i.kind === 'pick') return (
    <div title={tip} style={{ ...line, justifyContent: 'space-between' }}><span>{i.label}</span>
      <div style={{ width: i.width ?? 110 }}><StyledSelect compact value={String(i.at ?? '')} disabled={off} onChange={v => v !== '' && v !== String(i.at ?? '') && i.onSet(v)} options={i.options} /></div></div>
  )
  if (i.kind === 'num') return (
    <label title={tip} style={{ ...line, justifyContent: 'space-between' }}><span>{i.label}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><NumBox value={i.at} onSet={i.onSet} min={i.min} max={i.max} empty={i.empty} disabled={off} label={i.label} />{i.unit && <span style={{ fontSize: 11, color: TEAL }}>{i.unit}</span>}</span></label>
  )
  if (i.kind === 'color') return <div title={tip} style={line}><ColorPicker size={18} value={i.at} onPick={i.onSet} /><span>{i.label}</span></div>
  const look = { border: `1px solid ${i.active ? '#8CC7D0' : 'transparent'}`, background: i.active ? '#D3ECF0' : undefined, cursor: off ? 'default' : 'pointer', opacity: off ? 0.5 : 1, color: NAVY, fontFamily: F }
  const star = i.onStar && (
    <button type="button" onClick={i.onStar} aria-pressed={!!i.starred} aria-label={`Star ${i.label}`} title={i.starred ? 'Remove from Starred' : 'Add to Starred'} className={i.starred ? undefined : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}
      style={{ position: 'absolute', right: 3, top: 4, width: 16, height: 16, padding: 0, border: 'none', background: 'none', cursor: 'pointer', color: i.starred ? P.gold : TEAL }}>
      <svg width={12} height={12} viewBox="0 0 24 24" fill={i.starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d={RI.star} /></svg>
    </button>
  )
  if (i.kind === 'big') return (
    <span className="group" style={{ position: 'relative', display: 'flex' }}>
    <button type="button" onClick={i.onClick} disabled={off} title={tip} aria-current={i.active ? 'page' : undefined} className={i.active || off ? undefined : 'bg-transparent hover:bg-[#E5F3F5]'}
      style={{ ...look, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, width: i.width ?? 70, height: BODY, padding: '4px 2px 0', borderRadius: 4, fontSize: 11.5, lineHeight: 1.15 }}>
      <span style={{ height: 30, display: 'flex', alignItems: 'center' }}>{i.picture ?? <Glyph d={i.icon} tone={i.tone} size={27} />}</span>
      <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', textAlign: 'center' }}>{i.label}</span>
    </button>
    {star}
    </span>
  )
  return (
    <span className="group" style={{ position: 'relative', display: 'flex' }}>
      <button type="button" onClick={i.onClick} disabled={off} title={tip ?? i.label} aria-current={i.active ? 'page' : undefined} className={i.active || off ? undefined : 'bg-transparent hover:bg-[#E5F3F5]'}
        style={{ ...line, ...look, width: '100%', paddingRight: i.onStar ? 22 : 6 }}><Glyph d={i.icon} tone={i.tone} />{i.label}</button>
      {star}
    </span>
  )
}

/** Big buttons and `tall` things stand alone; the rest go three to a column, as in Excel. */
function columnsOf(items) {
  const out = []
  let open = null
  for (const i of items) {
    if (i.kind === 'big' || i.tall) { out.push([i]); open = null; continue }
    if (!open || open.length === 3 || i.newColumn) { open = []; out.push(open) }
    open.push(i)
  }
  return out
}

/**
 * `tabs`: [{ key, name, groups: [{ name, items }] }]; `tab` is the one open. `flush` runs it edge to edge on top of a full page.
 * `find` adds a box that shows what matches from every tab.
 */
export function Ribbon({ title = null, tabs, tab, open = null, onTab, find = null, right = null, onBack = null, flush = false, phone = false }) {
  const [shut, setShut] = useState(false), [q, setQ] = useState(''), strip = useRef(null)
  useEffect(() => { strip.current?.scrollTo(0, 0) }, [tab])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const groups = !words.length ? tabs.find(t => t.key === tab)?.groups ?? []
    : tabs.filter(t => t.key !== 'starred').flatMap(t => t.groups.map(g => ({ ...g, items: g.items.filter(i => i.kind !== 'own' && words.every(w => `${g.name} ${i.label} ${i.words ?? ''}`.toLowerCase().includes(w))) }))).filter(g => g.items.length)
  return (
    <div style={{ flexShrink: 0, background: '#E4EFF2', borderRadius: flush ? 0 : 10, padding: flush ? '4px 24px 6px' : '0 6px 6px', fontFamily: F }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, height: 36, paddingLeft: phone && flush ? 40 : 0 }}>
        {title && <h2 style={{ margin: '0 12px 0 0', font: phone ? 'var(--title-side)' : 'var(--title)', textTransform: 'uppercase', color: TEAL, whiteSpace: 'nowrap' }}>{title}</h2>}
        <div role="tablist" aria-label={title ?? 'Settings'} style={{ display: 'flex', alignSelf: 'stretch', flex: 1, minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none' }}>
          {tabs.map(t => {
            const on = t.key === tab && !words.length
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => { setQ(''); setShut(false); onTab(t.key) }} className={on ? undefined : 'hover:bg-[#D6E7EB]'}
                style={{ position: 'relative', padding: '0 11px', border: 'none', borderRadius: '5px 5px 0 0', background: 'transparent', cursor: 'pointer', fontFamily: F, fontSize: 12.5, fontWeight: on ? 700 : 500, color: on ? '#0E5F6E' : NAVY, whiteSpace: 'nowrap' }}>
                {t.name}
                {on && <span aria-hidden style={{ position: 'absolute', left: 9, right: 9, bottom: 2, height: 3, borderRadius: 2, background: TEAL }} />}
              </button>
            )
          })}
        </div>
        {find && (
          <span style={{ ...smallBox, display: 'flex', alignItems: 'center', gap: 5, height: 22, width: phone ? 110 : 170 }}>
            <svg width={12} height={12} fill="none" viewBox="0 0 24 24" stroke={TEAL} strokeWidth={2.2} aria-hidden style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" /></svg>
            <input value={q} onChange={e => { setQ(e.target.value); setShut(false) }} onKeyDown={e => e.key === 'Escape' && setQ('')} placeholder={find} aria-label={find} style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontFamily: F, fontSize: 12, color: NAVY }} />
          </span>
        )}
        {right}
        {onBack && <button type="button" onClick={onBack} style={{ ...smallBox, height: 22, padding: '0 10px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', marginLeft: 6 }}>← Back</button>}
        <button type="button" onClick={() => setShut(!shut)} aria-expanded={!shut} aria-label={shut ? 'Show the bar' : 'Hide the bar'} title={shut ? 'Show the bar' : 'Hide the bar'} style={{ border: 'none', background: 'none', cursor: 'pointer', color: NAVY, padding: '4px 5px', display: 'flex' }}>
          <svg width={13} height={13} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4} aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d={shut ? 'M19 9l-7 7-7-7' : 'M5 15l7-7 7 7'} /></svg>
        </button>
      </div>
      {!shut && (
        <div ref={strip} style={{ display: 'flex', width: 'fit-content', maxWidth: '100%', boxSizing: 'border-box', minHeight: BODY + 24, background: '#fff', borderRadius: 8, boxShadow: '0 1px 4px rgba(19,46,87,0.16)', padding: '4px 2px 3px', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'thin' }}>
          {!groups.length && q.trim() && <p style={{ margin: 'auto 12px', fontSize: 12, color: NAVY }}>Nothing is called “{q.trim()}”.</p>}
          {groups.map((g, n) => (
            <div key={`${g.name}${n}`} role="group" aria-label={g.name} style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', padding: '0 7px', borderRight: n < groups.length - 1 ? `1px solid ${LINE}` : 'none' }}>
              <div style={{ flex: 1, display: 'flex', gap: 4, minHeight: BODY }}>
                {columnsOf(g.items).map((col, c) => <div key={c} style={{ display: 'flex', flexDirection: 'column' }}>{col.map(i => <Item key={i.key} i={i} open={open} />)}</div>)}
              </div>
              <span style={{ height: 15, fontSize: 10.5, lineHeight: '15px', textAlign: 'center', color: TEAL, whiteSpace: 'nowrap' }}>{g.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Settings pages: the bar names what is open, so a screen in one has no heading, Back or Home of its own (user, 2026-12-25) */
export const Bare = createContext(false)

/** The tab and the thing of the bar that `page` opens: a thing by its own key, or its tab's `first` one. */
export function openAt(tabs, page) {
  const has = (t) => t.groups.some(g => g.items.some(i => i.key === page))
  const at = tabs.find(t => t.key === page) ?? tabs.find(has) ?? tabs[0]
  return [at, at && at.key !== page && has(at) ? page : at?.first]
}

/** Where a Pop stands on a page under a ribbon */
const Under = createContext(null)

/** A full page under a ribbon: the strip stays on top, the page scrolls; `at` is what is open, and a new one starts at its top. */
export function RibbonPage({ at, bare = false, children, ...bar }) {
  const phone = usePhone(), page = useRef(null), [slot, setSlot] = useState(null), [over, setOver] = useState(0)
  const under = useMemo(() => ({ slot, cover: (n) => setOver(o => o + n) }), [slot])
  useEffect(() => { page.current?.scrollTo(0, 0) }, [at, over])
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: P.bg, fontFamily: F }}>
      <Ribbon flush phone={phone} open={at} {...bar} />
      {/* The same padding as every other Accounting screen, so a screen fits in here as it is; the bar's sides match it, so all stand on one left edge */}
      <div ref={page} style={{ flex: 1, minHeight: 0, position: 'relative', overflowY: 'auto', overflowX: 'hidden', padding: '16px 24px 24px' }}><div ref={setSlot} />
        <Under.Provider value={under}><Bare.Provider value={bare}><div style={{ display: over ? 'none' : 'contents' }}>{children}</div></Bare.Provider></Under.Provider></div>
    </div>
  )
}

/** What a setting set in the strip says once it is kept, or why it was not; it goes by itself. */
export function useSaid(): [any, (said: any) => void] {
  const [said, setSaid] = useState(null)
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(null), said.bad ? 9000 : 2500); return () => clearTimeout(t) }, [said])
  const node = said && <span role="status" title={said.text} style={{ ...one, maxWidth: said.bad ? 420 : 120, margin: '0 6px', fontSize: 12, fontWeight: 700, color: said.bad ? '#B91C1C' : '#15803D' }}>{said.text}</span>
  return [node, setSaid]
}

// ══ What a button opens ═══════════════════════════════════════════════════════

export const popBtn = (bg, color = '#fff', border = 'transparent') => ({ height: 26, padding: '0 14px', borderRadius: 5, border: `1px solid ${border}`, background: bg, color, fontFamily: F, fontSize: 12, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' })
export const popInput: React.CSSProperties = { width: '100%', height: 27, borderRadius: 5, border: `1px solid ${LINE}`, background: '#fff', padding: '0 8px', fontFamily: F, fontSize: 12.5, color: NAVY, outline: 'none', boxSizing: 'border-box' }
export const popNote = { margin: 0, fontSize: 11.5, lineHeight: 1.45, color: TEAL, fontFamily: F }
export function PopField({ label, children, span = 1 }) {
  return <div style={{ gridColumn: `span ${span}`, minWidth: 0 }}><label style={{ display: 'block', marginBottom: 2, fontSize: 11, fontWeight: 700, color: TEAL, fontFamily: F }}>{label}</label>{children}</div>
}
export const PopCheck = ({ on, onChange, disabled = false, children }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; children: React.ReactNode }) => (
  <label style={{ display: 'flex', alignItems: 'center', gap: 7, minHeight: 22, fontSize: 12.5, color: NAVY, fontFamily: F, cursor: disabled ? 'default' : 'pointer' }}>
    <input type="checkbox" checked={!!on} disabled={disabled} onChange={e => onChange(e.target.checked)} style={{ width: 14, height: 14, margin: 0, flexShrink: 0, accentColor: TEAL }} />{children}
  </label>
)

/**
 * A panel under the bar. One of the bar's own stays open: `onClose` starts it afresh, after a save or an Undo. A `row` comes from a table:
 * it has a name and Cancel, and takes the table's place until it closes (`beside`: what is there stays). `modal` is Excel's small dialog box,
 * for a question. `onSave` may throw: the reason shows inside and what was typed stays.
 */
export function Pop({ title, onClose, onSave = null, saveLabel = 'Save', disabled = false, width = 460, left = null, row = false, beside = false, modal = false, children }: any) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), under = useContext(Under)
  const box = modal || !under
  useEffect(() => { if (box || beside) return; under.cover(1); return () => under.cover(-1) }, []) // eslint-disable-line
  useEffect(() => { if (!box && !row) return; const k = e => e.key === 'Escape' && !e.defaultPrevented && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  async function save() {
    setBusy(true); setErr('')
    try { await onSave(); onClose() } catch (e) { setErr(e?.response || !e?.message ? errMsg(e, 'It could not be saved.') : e.message); setBusy(false) }
  }
  const body = (
    <>
      <div style={{ padding: '12px 14px', overflowY: box ? 'auto' : undefined, display: 'flex', flexDirection: 'column', gap: 9 }}>
        {children}
        {err && <p role="alert" style={{ margin: 0, fontSize: 12, fontWeight: 600, color: '#B91C1C', fontFamily: F }}>{err}</p>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 7, padding: '8px 14px 10px', borderTop: `1px solid ${LINE}`, flexShrink: 0 }}>
        {left && <span style={{ marginRight: 'auto' }}>{left}</span>}
        <button type="button" onClick={onClose} style={popBtn('#fff', NAVY, LINE)}>{!onSave ? 'Close' : box || row ? 'Cancel' : 'Undo'}</button>
        {onSave && <button type="button" onClick={save} disabled={busy || disabled} style={{ ...popBtn(TEAL), opacity: busy || disabled ? 0.55 : 1 }}>{busy ? 'Saving…' : saveLabel}</button>}
      </div>
    </>
  )
  if (!box) return under.slot && createPortal(
    <section aria-label={title} style={{ maxWidth: width, marginBottom: beside ? 14 : 0, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 8, boxShadow: '0 1px 4px rgba(19,46,87,0.10)' }}>
      {row && <h3 style={{ margin: 0, padding: '10px 14px 0', font: 'var(--title-side)', textTransform: 'uppercase', color: TEAL }}>{title}</h3>}
      {body}
    </section>, under.slot)
  return (
    <DialogShell width={width} radius={8}>
      <div style={{ display: 'flex', alignItems: 'center', height: 32, padding: '0 6px 0 12px', background: TEAL, color: '#fff', flexShrink: 0 }}>
        <h3 style={{ ...one, flex: 1, margin: 0, fontSize: 13, fontWeight: 700, fontFamily: F }}>{title}</h3>
        <button type="button" onClick={onClose} aria-label="Close" style={{ width: 24, height: 24, border: 'none', background: 'none', color: '#fff', fontSize: 17, lineHeight: 1, cursor: 'pointer' }}>×</button>
      </div>
      {body}
    </DialogShell>
  )
}
export const popLink = (color = TEAL) => ({ border: 'none', background: 'none', padding: 0, fontFamily: F, fontSize: 12, fontWeight: 700, color, cursor: 'pointer' })

/**
 * A list to add to, reword, reorder and take from. `fixed(v)`: neither reworded nor removed; `named(v)`: only its wording is fixed.
 * `show(v)` is the wording of a value, `clean(text)` turns what was typed into one or throws the reason.
 */
export function ListPop({ title, note = null, list, onSave, onClose, fixed = () => false, named = () => false, show = v => v, clean = t => t, placeholder = 'Add one', suffix = null, sort = null }: any) {
  const [rows, setRows] = useState(() => list.map(v => ({ v, text: String(show(v)) }))), [add, setAdd] = useState(''), [err, setErr] = useState('')
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const put = (next) => { setRows(next); setErr('') }
  const move = (i, to) => { const l = [...rows]; l.splice(to, 0, ...l.splice(i, 1)); put(l) }
  function addOne() {
    const t = add.trim()
    if (!t) return
    if (rows.some(r => same(r.text, t))) return setErr(`${t} is already on the list.`)
    try { put([...rows, { v: clean(t), text: t }]); setAdd('') } catch (e) { setErr(e.message) }
  }
  async function save() {
    const typed = add.trim() && !rows.some(r => same(r.text, add)) ? [{ text: add.trim() }] : []   // typed but Add not pressed
    const all = [...rows, ...typed]
    if (all.some(r => !r.text.trim())) throw new Error('A line is empty. Fill it in or remove it.')
    if (new Set(all.map(r => r.text.trim().toLowerCase())).size !== all.length) throw new Error('Two lines are the same.')
    if (!all.length) throw new Error('Keep at least one.')
    const out = all.map(r => (r.v !== undefined && String(show(r.v)) === r.text ? r.v : clean(r.text.trim())))
    await onSave(sort ? [...out].sort(sort) : out)
  }
  const small = (off) => ({ border: 'none', background: 'none', padding: '0 3px', fontSize: 10, color: off ? '#C9DDE2' : TEAL, cursor: off ? 'default' : 'pointer' })
  return (
    <Pop title={title} onClose={onClose} onSave={save} width={400}>
      {note && <p style={popNote}>{note}</p>}
      <div style={{ border: `1px solid ${LINE}`, borderRadius: 5 }}>
        {rows.map((r, i) => {
          const locked = r.v !== undefined && fixed(r.v), hold = locked || (r.v !== undefined && named(r.v))
          return (
            <div key={i} className="focus-within:bg-[#F0F8F9]" style={{ display: 'flex', alignItems: 'center', height: 27, padding: '0 6px', borderBottom: i < rows.length - 1 ? `1px solid ${LINE}` : 'none' }}>
              <span style={{ width: 20, fontSize: 11, color: TEAL, textAlign: 'center' }}>{i + 1}</span>
              <input value={r.text} readOnly={hold} aria-label={`Line ${i + 1}`} onChange={e => put(rows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                style={{ flex: 1, minWidth: 0, height: 24, border: 'none', outline: 'none', background: 'transparent', fontFamily: F, fontSize: 12.5, color: NAVY }} />
              {suffix && <span style={{ fontSize: 11, color: TEAL, marginRight: 6 }}>{suffix}</span>}
              {!sort && <><button type="button" aria-label={`Move ${r.text} up`} disabled={i === 0} onClick={() => move(i, i - 1)} style={small(i === 0)}>▲</button>
                <button type="button" aria-label={`Move ${r.text} down`} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} style={small(i === rows.length - 1)}>▼</button></>}
              {locked ? <span title="The books use this one, so it stays" style={{ width: 20, display: 'flex', justifyContent: 'center' }}><Glyph d={RI.lock} size={12} /></span>
                : <button type="button" aria-label={`Remove ${r.text}`} title="Remove" onClick={() => put(rows.filter((_, j) => j !== i))} style={{ width: 20, border: 'none', background: 'none', color: '#B91C1C', fontSize: 15, lineHeight: 1, cursor: 'pointer' }}>×</button>}
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={add} onChange={e => { setAdd(e.target.value); setErr('') }} onKeyDown={e => e.key === 'Enter' && addOne()} placeholder={placeholder} aria-label={placeholder} style={popInput} />
        <button type="button" onClick={addOne} disabled={!add.trim()} style={{ ...popBtn('#fff', TEAL, TEAL), height: 27, opacity: add.trim() ? 1 : 0.5 }}>Add</button>
      </div>
      {err && <p style={{ margin: 0, fontSize: 12, color: '#B91C1C', fontFamily: F }}>{err}</p>}
    </Pop>
  )
}
