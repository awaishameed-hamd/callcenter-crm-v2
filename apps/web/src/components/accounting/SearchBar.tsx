// @ts-nocheck
'use client'

// The search bar on top of every Accounting screen, like QuickBooks Online (user, 2026-12-25): type a name, a number,
// an amount or any word and everything in Accounting that has it is listed below; picking one opens it.

import { useEffect, useRef, useState } from 'react'
import { goAccounting } from '@/lib/accountingNav'
import { usePhone } from '@/hooks/useMediaQuery'
import { NAVY, TEAL, F, get, errText, fmtDate, money, Chip, TypeChip } from './arShared'
import { voucherEntry } from './GeneralLedgerTab'

const KIND = {
  customer: ['Customer', ['#1E40AF', '#DBEAFE']], vendor: ['Vendor', ['#92400E', '#FEF3C7']], account: ['Account', ['#0E5F6E', '#E0F2F4']], asset: ['Fixed asset', ['#166534', '#DCFCE7']],
  QT: ['Quote', ['#6D28D9', '#EFE8FD']], PO: ['Order', ['#6D28D9', '#EFE8FD']], RT: ['Recurring', ['#6D28D9', '#EFE8FD']], inbox: ['Inbox', ['#075E54', '#DCF8E7']], bank: ['Bank line', ['#1565C0', '#E3EEFB']],
}
const OPEN = {
  customer: r => goAccounting('customers', `open:${r.id}`),
  vendor:   r => goAccounting('vendors', `open:${r.id}`),
  account:  r => goAccounting('gl', JSON.stringify({ accountId: r.id, preset: 'year' })),
  asset:    r => goAccounting('assets', `open:${r.id}`),
  QT:       r => goAccounting('customers', `paper:${r.id}`),
  PO:       r => goAccounting('vendors', `paper:${r.id}`),
  RT:       () => goAccounting('recurring'),
  inbox:    r => goAccounting('whatsapp', `find:${r.find}`),
  bank:     r => goAccounting('banking', r.accountId),
}
const groupOf = (r) => (r.kind === 'entry' ? 'Entries' : ['customer', 'vendor', 'account', 'asset'].includes(r.kind) ? 'Customers, vendors, accounts and assets' : 'Not in the books yet')
const cut = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

/** The words typed stand out in what was found. */
function Marked({ text, words }) {
  const parts = String(text ?? '').split(new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i'))
  return parts.map((p, i) => (i % 2 ? <b key={i} style={{ color: TEAL, fontWeight: 800 }}>{p}</b> : p))
}

/** `onEntry`: the page shows the entry picked, { edit } or { view } as the General Ledger does. */
export function AccountingSearch({ onEntry }) {
  const phone = usePhone()
  const [q, setQ] = useState(''), [data, setData] = useState(null), [err, setErr] = useState('')
  const [open, setOpen] = useState(false), [at, setAt] = useState(0), [n, setN] = useState(0)   // n: coming back to the box looks again, an entry may have changed
  const list = useRef(null), box = useRef(null)
  const text = q.trim(), words = text.split(/\s+/).filter(Boolean)
  const busy = !err && data?.q !== text, rows = data?.rows ?? [], show = open && text.length > 1
  useEffect(() => {
    setErr(''); setAt(0)
    if (text.length < 2) return
    let live = true
    const t = setTimeout(() => get('/accounting/search', { q: text }).then(d => live && setData({ ...d, q: text })).catch(e => live && setErr(errText(e, 'The search did not work. Try again.'))), 250)
    return () => { live = false; clearTimeout(t) }
  }, [text, n])
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [at])

  async function pick(r) {
    setOpen(false); box.current?.blur()   // so the next click on the box looks again, from the top row
    if (r.kind !== 'entry') return OPEN[r.kind](r)
    try { onEntry(await voucherEntry(r.id)) } catch (e) { setErr(errText(e, 'Could not open the entry.')); setOpen(true) }
  }
  function onKeyDown(e) {
    if (e.key === 'Escape' || e.key === 'Tab') return setOpen(false)
    if (!show || busy || !rows.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt(i => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter' && rows[at]) { e.preventDefault(); pick(rows[at]) }
  }
  const note = { padding: '14px 16px', fontSize: 12.5, color: NAVY }

  return (
    <div style={{ position: 'relative', zIndex: show ? 45 : 1, display: 'flex', justifyContent: 'center', padding: phone ? '8px 24px 4px 68px' /* clear of the menu button */ : '8px 24px 4px', fontFamily: F }}>
      <div style={{ position: 'relative', width: '100%', maxWidth: 780 }}>
        {show && <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0 }} />}
        <div style={{ position: 'relative' }}>
          <svg aria-hidden style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} width={15} height={15} fill="none" viewBox="0 0 24 24" stroke={TEAL} strokeWidth={2.4}><path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" /></svg>
          <input ref={box} type="text" value={q} maxLength={100} autoComplete="off" spellCheck={false}
            role="combobox" aria-label="Search all of Accounting" aria-expanded={show} aria-controls="acc-search-list" aria-activedescendant={show && rows.length ? `acc-search-${at}` : undefined}
            placeholder={phone ? 'Search Accounting' : 'Search all of Accounting: a name, invoice, bill, voucher number, amount or any word'}
            onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => { setOpen(true); setN(x => x + 1) }} onClick={() => setOpen(true)} onKeyDown={onKeyDown}
            style={{ width: '100%', height: 35, boxSizing: 'border-box', padding: '0 36px', borderRadius: 30, border: `1px solid ${show ? TEAL : '#DCE2EA'}`, outline: 'none', background: '#fff', color: NAVY, fontSize: 13, fontWeight: 600, fontFamily: F, boxShadow: '0 2px 8px rgba(19,46,87,0.08)' }} />
          {q && <button type="button" aria-label="Clear the search" onClick={() => { setQ(''); setOpen(false) }} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', width: 24, height: 24, border: 'none', background: 'none', color: NAVY, fontSize: 18, lineHeight: 1, cursor: 'pointer' }}>×</button>}
        </div>
        {show && (
          <div style={{ position: 'absolute', top: 40, left: phone ? -44 : 0, right: 0, background: '#fff', borderRadius: 14, border: '1px solid #DCE2EA', boxShadow: '0 18px 40px rgba(19,46,87,0.22)', overflow: 'hidden' }}>
            <div ref={list} id="acc-search-list" role="listbox" aria-label="What was found" style={{ maxHeight: 'min(62vh, 560px)', overflowY: 'auto' }}>
              {err ? <div role="alert" style={{ ...note, color: '#B91C1C', fontWeight: 700 }}>{err}</div>
                : busy && !rows.length ? <div style={note}>Searching…</div>
                : !rows.length ? <div style={note}>Nothing in Accounting has “{text}”.</div>
                : rows.map((r, i) => (
                  <div key={`${r.kind}${r.id}`} style={{ opacity: busy ? 0.55 : 1 }}>
                    {(!i || groupOf(rows[i - 1]) !== groupOf(r)) && <div style={{ padding: '6px 14px 3px', fontSize: 11, fontWeight: 800, color: TEAL }}>{groupOf(r)}</div>}
                    <div id={`acc-search-${i}`} role="option" aria-selected={i === at} title={[r.number, r.text].filter(Boolean).join(', ')}
                      onMouseEnter={() => setAt(i)} onClick={() => pick(r)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, height: 30, padding: '0 14px', cursor: 'pointer', fontSize: 12.5, color: NAVY, background: i === at ? '#E8F4F6' : '#fff' }}>
                      <span style={{ width: 92, flexShrink: 0, display: 'flex' }}>{r.kind === 'entry' ? <TypeChip type={r.type} /> : <Chip tone={KIND[r.kind][1]}>{KIND[r.kind][0]}</Chip>}</span>
                      {!phone && r.number && <span style={{ width: 116, flexShrink: 0, fontWeight: 700, ...cut }}><Marked text={r.number} words={words} /></span>}
                      <span style={{ flex: 1, minWidth: 0, ...cut }}><Marked text={r.text || r.number} words={words} /></span>
                      {r.voided && <Chip tone={['#B91C1C', '#FEE2E2']}>Voided</Chip>}
                      {!phone && r.date && <span style={{ width: 82, flexShrink: 0, whiteSpace: 'nowrap', textAlign: 'right' }}>{fmtDate(r.date)}</span>}
                      {r.amount != null && <span style={{ width: phone ? undefined : 128, flexShrink: 0, whiteSpace: 'nowrap', textAlign: 'right', fontWeight: 800 }}>{money(r.amount, r.currency)}</span>}
                    </div>
                  </div>
                ))}
            </div>
            {!err && data?.total > 50 && <div style={{ padding: '7px 14px', borderTop: '1px solid #DCE2EA', fontSize: 11.5, fontWeight: 700, color: NAVY }}>The newest 50 of {data.total.toLocaleString('en-US')} entries. Add another word or an amount to narrow it.</div>}
          </div>
        )}
      </div>
    </div>
  )
}
