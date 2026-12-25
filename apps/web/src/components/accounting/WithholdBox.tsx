// @ts-nocheck
'use client'

// Tax withheld on a payment (user, 2026-12-24): the section for each vendor, proposed from last time, the words on the
// bill or the free AI, and the tax worked out by the API exactly as saving does it. Used by Pay Bills and by payments
// typed on Record Transaction. A person sees, changes or removes every section before saving.

import { useEffect, useRef, useState } from 'react'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { P, fmt, MoneyInput, TableSelect, Th, THEAD_STYLE } from './shared'
import { post, put, errText, F, inputStyle, Chip, useAccSettings } from './arShared'
import { loadCodes } from './TaxTab'
import { sectionName } from './fbrShared'
import { PayeeFields, payeeStatus, payeeForm, payeeBody } from './PayeeFields'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const td = { padding: '3px 6px', height: 33, fontSize: 12, fontFamily: F, color: NAVY, borderBottom: `1px solid ${P.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const nameOf = (c) => (c ? sectionName(c.section, c.name) : '')
const PICKED = { last: 'Last time', rules: 'Words', ai: 'AI', person: 'You' }

/**
 * `payments`: [{ key, partyId, name, amount, bills: [{ id, amount }] | lines: [{ accountId, description }], salesTax, memo }].
 * `auto`: a proposed section is chosen at once (Pay Bills); without it the proposal waits for a click. `propose`: false while an entry is only being read.
 */
export function useWithholding({ payments, date, currency = 'PKR', rate = 1, auto = false, initial = null, voucherId = null, propose = true }) {
  const s = useAccSettings(), on = !!s?.taxEnabled || !!initial?.length
  const [sections, setSections] = useState([])
  const [picks, setPicks] = useState(() => (initial?.length ? { entry: initial } : {}))
  const [sug, setSug] = useState({}), [view, setView] = useState({}), [ai, setAi] = useState('')
  const touched = useRef(new Set(initial?.length ? ['entry'] : [])), live = useRef(true), asks = useRef(0), views = useRef(0)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => { if (on) loadCodes().then(l => live.current && setSections(l.filter(c => c.kind === 'wht_deducted'))) }, [on])

  const known = payments.filter(p => p.partyId && Number(p.amount) > 0)
  const facts = known.map(p => ({ key: p.key, partyId: p.partyId, billIds: p.bills?.map(b => b.id), lines: p.lines?.filter(l => l.accountId || l.description), memo: p.memo || undefined, salesTax: p.salesTax > 0 ? 1 : 0 }))
  const askKey = JSON.stringify(facts)
  function take(list) {
    setSug(o => ({ ...o, ...Object.fromEntries(list.map(x => [x.key, x])) }))
    if (auto) setPicks(o => ({ ...o, ...Object.fromEntries(list.filter(x => !touched.current.has(x.key)).map(x => [x.key, [x.income, x.sales].filter(Boolean).map(c => ({ codeId: c.codeId, by: c.by, on: '', amount: '' }))])) }))
  }
  async function ask(again = false) {
    const no = ++asks.current, mine = () => live.current && no === asks.current
    try {
      let open = facts
      if (!again) {
        const r = await post('/accounting/tax/suggest', { items: facts })
        if (!mine()) return
        take(r.suggestions)
        open = facts.filter(f => r.suggestions.find(x => x.key === f.key)?.income?.by !== 'last')   // what the vendor always is needs no asking
      }
      if (!open.length) return
      setAi('asking')
      const r = await post('/accounting/tax/suggest', { items: open, ai: true })
      if (!mine()) return
      take(r.suggestions); setAi(r.ai === 'done' ? '' : r.ai)
    } catch { if (mine()) setAi('') }   // proposals only: the section can always be picked by hand
  }
  useEffect(() => {
    if (!on || !propose || !facts.length) return
    const t = setTimeout(() => ask(), 700)
    return () => clearTimeout(t)
  }, [on, propose, askKey])   // eslint-disable-line react-hooks/exhaustive-deps

  const items = known.map(p => ({ key: p.key, partyId: p.partyId, amount: r2(p.amount), bills: p.bills, salesTax: p.salesTax, withholding: (picks[p.key] ?? []).filter(x => x.codeId).map(clean) }))
  const viewKey = JSON.stringify([items, date, currency, rate])
  const refresh = () => {
    const no = ++views.current
    if (!items.length || !date) return setView({})
    post('/accounting/tax/preview', { date, currency, exchangeRate: Number(rate) || undefined, voucherId: voucherId ?? undefined, items })
      .then(l => { if (live.current && no === views.current) setView(Object.fromEntries(l.map(x => [x.key, x]))) }).catch(() => {})
  }
  useEffect(() => { if (!on) return; const t = setTimeout(refresh, 300); return () => clearTimeout(t) }, [on, viewKey])   // eslint-disable-line react-hooks/exhaustive-deps

  const change = (key, list) => { touched.current.add(key); setPicks(o => ({ ...o, [key]: list })) }
  return {
    on, sections, picks, sug, view, ai, change, refresh, askAi: () => ask(true),
    total: r2(known.reduce((t, p) => t + ((picks[p.key] ?? []).some(x => x.codeId) ? view[p.key]?.tax ?? 0 : 0), 0)),
    body: () => known.flatMap(p => (picks[p.key] ?? []).filter(x => x.codeId).map(x => ({ partyId: p.partyId, ...clean(x) }))),
    reset: () => { touched.current.clear(); setPicks({}); setSug({}); setView({}) },
  }
}
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const clean = (x) => ({ codeId: x.codeId, by: x.by ?? 'person', on: x.on === '' || x.on == null ? undefined : Number(x.on), amount: x.amount === '' || x.amount == null ? undefined : Number(x.amount) })

/** An entry's saved sections, as the box keeps them. */
export const picksOf = (list, exchangeRate = 1) => {
  const income = list.filter(w => w.taxCode?.levy !== 'sales')
  return list.map(w => ({
    codeId: w.taxCodeId, by: w.pickedBy ?? 'person',
    on: income.length > 1 && w.taxCode?.levy !== 'sales' ? String(r2(Number(w.amount) / (exchangeRate || 1))) : '',
    amount: w.why === 'Typed by hand' ? String(r2(Number(w.tax) / (exchangeRate || 1))) : '',
  }))
}

/** `choose`: what stands in for the payee while the payment has none, since tax can only be withheld from someone. */
export function WithholdBox({ w, payments, vendors = true, choose = null }) {
  const [who, setWho] = useState(null)
  if (!w.on || !payments.length) return null
  const options = w.sections.filter(c => c.isActive && !c.ended).map(c => ({ value: c.id, label: nameOf(c) }))
  const AI = { asking: 'AI is reading the payments', busy: "The free AI limit is used up for now, so the words on the bill were used", off: 'Add a free AI key in WhatsApp Settings to let AI choose' }
  return (
    <div style={{ marginTop: 12, fontFamily: F }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 900, color: NAVY, letterSpacing: '0.04em' }}>TAX WITHHELD</span>
        <button type="button" onClick={w.askAi} disabled={w.ai === 'asking'} style={{ border: `1px solid ${TEAL}`, background: '#fff', color: TEAL, borderRadius: 7, padding: '3px 10px', fontSize: 11.5, fontWeight: 700, fontFamily: F, cursor: 'pointer' }}>Ask AI</button>
        <span aria-live="polite" style={{ fontSize: 11.5, color: TEAL }}>{AI[w.ai] ?? ''}</span>
      </div>
      <div style={{ overflowX: 'auto', border: `1px solid ${P.border}`, borderRadius: 10, background: '#fff' }}>
        <table style={{ width: '100%', minWidth: 900, borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' }}>
          <colgroup>{vendors && <col style={{ width: 160 }} />}<col style={{ width: 150 }} /><col style={{ width: 235 }} /><col style={{ width: 118 }} /><col style={{ width: 108 }} /><col /><col style={{ width: 56 }} /></colgroup>
          <thead style={THEAD_STYLE}><tr>{vendors && <Th>Vendor</Th>}<Th>Payee</Th><Th>Section</Th><Th>Paid under it</Th><Th>Tax</Th><Th>Reason</Th><Th>{''}</Th></tr></thead>
          <tbody>
            {payments.flatMap(p => {
              const list = w.picks[p.key]?.length ? w.picks[p.key] : [{ codeId: '', on: '', amount: '' }]
              const v = w.view[p.key], s = w.sug[p.key], set = (i, x) => w.change(p.key, list.map((y, j) => (j === i ? { ...y, ...x } : y)))
              return list.map((x, i) => {
                const r = x.codeId ? v?.rows?.filter(y => y.codeId === x.codeId)[0] : null
                const offer = !list.some(y => y.codeId) && s?.income ? w.sections.find(c => c.id === s.income.codeId) : null
                const known = v?.party?.entityType && v.party.onAtl !== null
                const said = x.codeId ? [s?.income, s?.sales].find(c => c?.codeId === x.codeId && c.by === x.by)?.why : ''
                const why = r?.problem ?? r?.why ?? said ?? ''
                return (
                  <tr key={`${p.key}-${i}`}>
                    {vendors && <td style={{ ...td, fontWeight: 700 }} title={p.name}>{i ? '' : p.name}</td>}
                    <td style={p.partyId ? td : { ...td, overflow: 'visible' }}>{i ? '' : p.partyId
                      ? <button type="button" onClick={() => setWho(p)} title="Change" style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', fontFamily: F, fontSize: 12, fontWeight: known ? 500 : 700, color: known || !v ? NAVY : RED }}>{v?.party ? payeeStatus(v.party) : ''}</button>
                      : choose}</td>
                    <td style={{ ...td, overflow: 'visible' }}><TableSelect value={x.codeId} placeholder="None" menuWidth={420} options={options} onChange={id => set(i, { codeId: id, by: 'person', amount: '' })} /></td>
                    <td style={td}>{x.codeId && <MoneyInput value={x.on} onChange={on => set(i, { on })} placeholder={fmt(p.amount)} aria-label="Paid under this section" style={{ ...box, height: 26, padding: '0 8px', textAlign: 'right' }} />}</td>
                    <td style={td}>{x.codeId && <MoneyInput value={x.amount} onChange={amount => set(i, { amount })} placeholder={fmt(r?.tax ?? 0)} aria-label="Tax withheld" style={{ ...box, height: 26, padding: '0 8px', textAlign: 'right', fontWeight: 700 }} />}</td>
                    <td style={td} title={[said, r?.why, r?.problem].filter(Boolean).join('. ')}>
                      {offer ? (
                        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', maxWidth: '100%' }}>
                          <button type="button" onClick={() => w.change(p.key, [s.income, s.sales].filter(Boolean).map(c => ({ codeId: c.codeId, by: c.by, on: '', amount: '' })))} style={{ border: 0, background: TEAL, color: '#fff', borderRadius: 6, padding: '3px 9px', fontSize: 11, fontWeight: 700, fontFamily: F, cursor: 'pointer', flexShrink: 0 }}>Use</button>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{PICKED[s.income.by]}: {nameOf(offer)}{s.income.why ? `, ${s.income.why}` : ''}</span>
                        </span>
                      ) : !x.codeId ? (list.length === 1 && s?.none !== undefined ? `AI: no tax is withheld${s.none ? `, ${s.none}` : ''}` : '')
                        : <><Chip tone={[TEAL, '#E0F2F4']}>{PICKED[x.by] ?? 'You'}</Chip> <span style={{ color: r?.problem ? RED : NAVY }}>{[r?.rate ? `${r.rate}%` : '', why].filter(Boolean).join('. ')}</span></>}
                    </td>
                    <td style={{ ...td, textAlign: 'right' }}>{(x.codeId || list.length > 1) && <>
                      {x.codeId && i === list.length - 1 && <button type="button" title="Add another section" aria-label="Add another section" onClick={() => w.change(p.key, [...list, { codeId: '', on: '', amount: '' }])} style={mini}>+</button>}
                      <button type="button" title="Withhold nothing under this section" aria-label="Remove" onClick={() => w.change(p.key, list.filter((_, j) => j !== i))} style={{ ...mini, color: RED }}>×</button></>}</td>
                  </tr>
                )
              })
            })}
          </tbody>
        </table>
      </div>
      {payments.map(p => w.view[p.key]?.rows?.find(r => !r.codeId)?.problem).filter(Boolean).map((t, i) => <p key={i} style={{ color: RED, fontSize: 12, margin: '6px 0 0' }}>{t}</p>)}
      {who && <PayeeDialog id={who.partyId} name={w.view[who.key]?.party?.name ?? who.name} party={w.view[who.key]?.party} onClose={() => setWho(null)} onSaved={() => { setWho(null); w.refresh() }} />}
    </div>
  )
}
const mini = { border: 0, background: 'none', color: TEAL, fontSize: 16, fontWeight: 700, lineHeight: 1, cursor: 'pointer', padding: '2px 5px' }

function PayeeDialog({ id, name, party, onClose, onSaved }) {
  const [f, setF] = useState(() => payeeForm(party)), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function save() {
    setBusy(true); setErr('')
    try { await put(`/accounting/tax/payees/${id}`, payeeBody(f, party)); onSaved() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <DialogShell width={600}>
      <DialogHead color={TEAL} eyebrow="PAYEE" title={name ?? ''} sub={party?.atlCheckedAt ? `Filer status checked ${party.atlCheckedAt.split('-').reverse().join('/')}` : ''} onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, overflowY: 'auto' }}>
        <PayeeFields f={f} set={x => setF(o => ({ ...o, ...x }))} />
        {err && <p style={{ gridColumn: 'span 3', color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ gridColumn: 'span 3', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} style={dialogBtn(TEAL)}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </DialogShell>
  )
}
