// @ts-nocheck
'use client'

// Paying withheld tax on Record Transaction (user, 2026-12-25): a payment or a journal on a tax ledger lists what was
// withheld and is still owed on it, and the person ticks what this entry pays, as salaries are ticked on theirs. The
// ticks must add up to the entry; saving puts them in a payment slip paid by it.

import { useEffect, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import { P, fmt } from './shared'
import { get, F } from './arShared'
import { sectionName } from './fbrShared'

const num = (v) => parseFloat(v) || 0
const r2 = (v) => Math.round(v * 100) / 100
const sum = (l) => r2(l.reduce((s, r) => s + r.tax, 0))
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })

/**
 * `lines`: the entry's lines, `journal` when they have debit and credit. `reload`: another value reads the list again.
 * `setAmount(accountId, amount)` fills the ledger's own line in while its amount is empty or still what was ticked.
 */
export function useTaxPaid({ lines, journal, voucherId = null, reload, setAmount }) {
  const [d, setD] = useState(null), [ticked, setTicked] = useState({}), [other, setOther] = useState(false)
  useEffect(() => {
    get('/accounting/tax/payable', voucherId ? { voucherId } : {}).then(x => {
      const mine = x.rows.filter(r => r.on)
      setD(x); setTicked(Object.fromEntries(mine.map(r => [r.id, true]))); setOther(!!voucherId && !mine.length)
    }).catch(() => setD(null))
  }, [voucherId, reload])
  const of = (id) => lines.filter(l => String(l.account_id) === id)
  const ledgers = (d?.accounts ?? []).filter(id => of(id).some(l => !journal || !(num(l.credit) > 0))).map(id => {
    const rows = d.rows.filter(r => r.accountId === id), picked = rows.filter(r => ticked[r.id])
    return { id, rows, picked, total: sum(picked), amount: r2(of(id).reduce((t, l) => t + (journal ? num(l.debit) - num(l.credit) : num(l.amount)), 0)) }
  })
  return {
    ledgers, ticked, other, setOther, accounts: d?.accounts ?? [],
    pick(ledger, rows, on) {
      const next = { ...ticked, ...Object.fromEntries(rows.map(r => [r.id, on])) }, total = sum(ledger.rows.filter(r => next[r.id]))
      setTicked(next); if (on) setOther(false)
      if (of(ledger.id).length === 1 && (!ledger.amount || Math.abs(ledger.amount - ledger.total) < 0.005)) setAmount(ledger.id, total ? total.toFixed(2) : '')
    },
    /** What stops the entry from being saved, or null. */
    problem(nameOf) {
      for (const g of ledgers) {
        if (!g.picked.length && g.rows.length && !other) return `Tick the withheld tax this pays on ${nameOf(g.id)}, under the entry.`
        if (g.picked.length && Math.abs(g.total - g.amount) > 0.005) return `The tax ticked adds up to ${fmt(g.total)}, but ${nameOf(g.id)} has ${fmt(g.amount)}. They must match.`
      }
      return null
    },
    // Not read: left out, so the API keeps an entry that pays tax from being changed without its list
    body: () => (d ? ledgers.flatMap(g => g.picked.map(r => r.id)) : undefined),
    reset() { setTicked({}); setOther(false) },
  }
}

export function TaxPaidBox({ t, nameOf }) {
  return t.ledgers.map(g => <Ledger key={g.id} t={t} g={g} name={nameOf(g.id)} />)
}

function Ledger({ t, g, name }) {
  const [q, setQ] = useState(''), [month, setMonth] = useState('')
  const months = [...new Set(g.rows.map(r => r.month))].sort()
  // What an opened entry pays comes first, then month by month
  const shown = g.rows.filter(r => (!month || r.month === month) && `${r.payee} ${r.section} ${r.name} ${r.number ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(b.on) - Number(a.on))
  const every = shown.length > 0 && shown.every(r => t.ticked[r.id]), match = g.picked.length > 0 && Math.abs(g.total - g.amount) < 0.005, free = !g.picked.length && (t.other || !g.rows.length)   // nothing to tick
  const th = 'px-3 py-2 font-bold text-gray-900 text-center'
  return (
    <div className="mt-4 rounded-xl border overflow-hidden" style={{ borderColor: P.border, background: '#fff', fontFamily: F }}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <p className="text-xs font-bold tracking-wide" style={{ color: P.navyGr }}>WITHHELD TAX PAID</p>
        <div style={{ width: 190 }}><StyledSelect value={month} onChange={setMonth} options={[{ value: '', label: 'Every month' }, ...months.map(m => ({ value: m, label: monthName(m) }))]} /></div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Payee, section or entry" aria-label="Payee, section or entry"
          className="px-3 text-xs rounded-lg border outline-none" style={{ borderColor: P.border, height: 36, width: 200 }} />
        {g.rows.length > 0 && !g.picked.length && (
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer" style={{ color: P.navyGr }}>
            <input type="checkbox" checked={t.other} onChange={e => t.setOther(e.target.checked)} style={{ accentColor: P.tealGr }} />This pays tax that is not listed here
          </label>
        )}
        <span className="ml-auto text-xs font-bold" style={{ color: match ? P.tealGr : P.red }}>
          {free ? '' : <>{match ? '✓ ' : ''}Tax {fmt(g.total)} of {fmt(g.amount)} on {name}{match ? '' : ', they must match'}</>}
        </span>
      </div>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        <table className="w-full text-xs">
          <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
            <tr style={{ background: '#F2AC18' }}>
              <th className={th} style={{ width: 44 }}><input type="checkbox" aria-label="Select all" checked={every} onChange={() => t.pick(g, shown, !every)} style={{ accentColor: P.tealGr }} /></th>
              <th className={th} style={{ width: 130 }}>Month</th>
              <th className={th}>Payee</th>
              <th className={th}>Section</th>
              <th className={th} style={{ width: 140 }}>Entry</th>
              <th className={th} style={{ width: 120 }}>Date</th>
              <th className={th} style={{ width: 140 }}>Tax (PKR)</th>
            </tr>
          </thead>
          <tbody>
            {!shown.length && <tr><td colSpan={7} className="px-3 py-5 text-center" style={{ color: P.navyGr }}>{g.rows.length ? 'Nothing matches the search.' : `No withheld tax is waiting to be paid on ${name}.`}</td></tr>}
            {shown.map(r => {
              const on = !!t.ticked[r.id]
              return (
                <tr key={r.id} className="border-t cursor-pointer" style={{ borderColor: P.border, background: on ? '#E0F2F4' : undefined }} onClick={() => t.pick(g, [r], !on)}>
                  <td className="px-3 py-[7px] text-center"><input type="checkbox" readOnly checked={on} aria-label={`Pay ${r.payee}, ${r.name}`} style={{ accentColor: P.tealGr }} /></td>
                  <td className="px-3 py-[7px] text-center">{monthName(r.month)}</td>
                  <td className="px-3 py-[7px] font-bold" style={{ color: P.navyGr }}>{r.payee}</td>
                  <td className="px-3 py-[7px]">{sectionName(r.section, r.name)}</td>
                  <td className="px-3 py-[7px] text-center">{r.id.startsWith('slip:') ? `Payment slip${r.number ? ` ${r.number}` : ''}` : r.number ?? 'Payroll'}</td>
                  <td className="px-3 py-[7px] text-center">{longDate(r.date)}</td>
                  <td className="px-3 py-[7px] text-right">{fmt(r.tax)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
