// @ts-nocheck
'use client'

// The second sidebar of an Accounting section (user, 2026-12-25), with the look of Client Ledgers: Reports and Settings.
// Its groups open one at a time and list their pages; opening a group opens its first page. Never a Back button in here.

import { useEffect, useRef, useState } from 'react'
import { P } from './shared'
import { F } from './arShared'
import { usePhone } from '@/hooks/useMediaQuery'

const NAVY = P.navyGr, TEAL = P.tealGr
const cut = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const Chevron = ({ d, size = 14 }) => <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>

/**
 * `groups`: [{ title, items: [{ key, name }] }]; `value` is the page shown, `direct` that it was asked for by name (a phone then
 * shows it rather than the list). `onStar` puts a star on every page, `starred` are the keys it is lit on. `footer` sits under the list.
 */
export function SecondBar({ title, find, groups, value, direct, onPick, starred = [], onStar = null, footer = null, children }) {
  const phone = usePhone(), page = useRef(null)
  const [shut, setShut] = useState(false), [q, setQ] = useState('')
  const home = groups.find(g => g.title !== 'Starred' && g.items.some(i => i.key === value))?.title
  const [open, setOpen] = useState(home)
  useEffect(() => { setOpen(home) }, [home])
  useEffect(() => { setShut(phone && !!direct) }, [phone])
  useEffect(() => { page.current?.scrollTo(0, 0) }, [value])

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = groups.map(g => ({ ...g, items: g.items.filter(i => words.every(w => `${g.title} ${i.name}`.toLowerCase().includes(w))) })).filter(g => g.items.length)
  const pick = (key) => { onPick(key); if (phone) setShut(true) }
  const toggle = (g) => {
    if (open === g.title) return setOpen(null)
    setOpen(g.title)
    if (!phone && !g.items.some(i => i.key === value)) onPick(g.items[0].key)
  }

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: P.bg, fontFamily: F }}>
      <nav aria-label={title} style={{
        width: shut ? 0 : phone ? '100%' : 270, flexShrink: 0, display: phone && shut ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden',
        background: '#EDF0F3', borderRight: phone || shut ? 'none' : `1px solid ${P.border}`, transition: phone ? 'none' : 'width .25s',
      }}>
        <div style={{ flexShrink: 0, minWidth: phone ? undefined : 269, borderBottom: `1px solid ${P.border}` }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52, padding: phone ? '0 14px 0 58px' : '0 14px' }}>
            <h2 style={{ margin: 0, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', fontSize: 18, fontWeight: 400, color: TEAL, whiteSpace: 'nowrap' }}>{title}</h2>
            <button type="button" onClick={() => setShut(true)} aria-label={`Hide the ${title} list`} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: NAVY, padding: 4, borderRadius: 6 }}><Chevron d="M15 19l-7-7 7-7" /></button>
          </div>
          <div style={{ padding: '0 14px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: '7px 10px' }}>
              <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke={TEAL} strokeWidth={2} style={{ flexShrink: 0 }} aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" /></svg>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder={find} aria-label={find}
                style={{ border: 'none', outline: 'none', flex: 1, minWidth: 0, fontSize: 12, fontFamily: F, background: 'transparent', color: NAVY }} />
            </div>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: phone ? undefined : 269, overflowY: 'auto', padding: '10px 14px' }}>
          {!shown.length && <div style={{ padding: 24, textAlign: 'center', color: NAVY, fontSize: 12 }}>Nothing is called “{q.trim()}”.</div>}
          {shown.map(g => {
            const on = words.length > 0 || open === g.title, here = g.title === home
            return (
              <div key={g.title} style={{ marginBottom: 4 }}>
                <button type="button" onClick={() => toggle(g)} aria-expanded={on} className={here ? undefined : 'hover:bg-[#EEF2F7]'}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 30, padding: '0 8px', textAlign: 'left', border: `1px solid ${here ? TEAL : P.border}`, borderRadius: 8, cursor: 'pointer', background: here ? '#E8EEF7' : '#F8FAFC', color: '#000', fontFamily: F, fontSize: 12.5, fontWeight: 700 }}>
                  <span aria-hidden style={{ flexShrink: 0, width: 16, height: 16, borderRadius: 5, background: '#A5D8DD', fontSize: 9, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{g.title[0]}</span>
                  <span style={cut}>{g.title}</span>
                  <Chevron size={11} d={on ? 'M19 9l-7 7-7-7' : 'M9 5l7 7-7 7'} />
                </button>
                {on && (
                  <div style={{ margin: '3px 0 7px 15px', paddingLeft: 7, borderLeft: `2px solid ${P.border}` }}>
                    {g.items.map(i => {
                      const at = i.key === value, lit = starred.includes(i.key)
                      return (
                        <div key={i.key} className={`group ${at ? '' : 'hover:bg-[#E3EAF1]'}`} style={{ display: 'flex', alignItems: 'center', height: 28, borderRadius: 7, background: at ? TEAL : undefined, color: at ? '#fff' : NAVY }}>
                          <button type="button" onClick={() => pick(i.key)} aria-current={at ? 'page' : undefined} title={i.name}
                            style={{ ...cut, height: '100%', padding: '0 0 0 9px', textAlign: 'left', border: 'none', background: 'transparent', cursor: 'pointer', color: 'inherit', fontFamily: F, fontSize: 12, fontWeight: at ? 700 : 600 }}>{i.name}</button>
                          {onStar && (
                            <button type="button" onClick={() => onStar(i.key)} aria-pressed={lit} aria-label={`Star ${i.name}`} title={lit ? 'Remove from starred' : 'Star this report'}
                              className={lit ? undefined : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}
                              style={{ width: 28, height: '100%', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: lit ? P.gold : 'inherit' }}>
                              <svg width={13} height={13} viewBox="0 0 24 24" fill={lit ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z" /></svg>
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {footer && <div style={{ flexShrink: 0, minWidth: phone ? undefined : 269, padding: '10px 14px', borderTop: `1px solid ${P.border}` }}>{footer}</div>}
      </nav>

      <div style={{ flex: 1, minWidth: 0, position: 'relative', display: phone && !shut ? 'none' : 'block' }}>
        {shut && (
          <button type="button" onClick={() => setShut(false)} aria-label={`Show the ${title} list`} title={`Show the ${title} list`}
            style={{ position: 'absolute', zIndex: 5, left: 0, top: phone ? 60 : 9, width: 18, height: 34, padding: 0, borderRadius: '0 8px 8px 0', border: 'none', cursor: 'pointer', background: `linear-gradient(135deg,${TEAL} 0%,#0E5F6E 100%)`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Chevron size={12} d="M9 5l7 7-7 7" /></button>
        )}
        {/* The same padding as every other Accounting screen, so a screen fits in here as it is */}
        <div ref={page} style={{ height: '100%', overflowY: 'auto', overflowX: 'hidden', padding: '16px 24px 24px' }}>{children}</div>
      </div>
    </div>
  )
}
