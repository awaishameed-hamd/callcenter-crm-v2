// @ts-nocheck
'use client'

// Payroll Settings, Tax and Statutory (Phase 7): income tax, EOBI, social security, provident fund, gratuity, loans and final
// settlement, each off until switched on. The percents are set in the bar; the rest of a part in its popup, which also switches it on.

import { useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Pop, PopField, PopCheck, popInput, popNote, popLink, RI } from '@/components/ui/Ribbon'
import { useAccounts } from '@/components/accounting/arShared'
import { TEAL, amount, thisMonth } from './payrollShared'

/** Name, what it does, and what its popup asks besides who and which accounts */
const PARTS = {
  tax: ['Income tax', 'Section 149, worked out from the year\'s salary and settled exactly by June.'],
  eobi: ['EOBI', 'A percent of the minimum wage, whatever the salary.', ['wage', 'Minimum wage (PKR)']],
  pessi: ['Social security', 'PESSI, paid by the company for people whose monthly pay is within the limit.', ['ceiling', 'Monthly pay up to (PKR)']],
  pf: ['Provident fund', 'A percent of basic for the month, from both sides.'],
  gratuity: ['Gratuity', 'Set aside each month as a cost, and paid when someone leaves.'],
  loans: ['Employee loans', 'Give a loan and take it back from pay each month.'],
  settlement: ['Final settlement', 'Last salary, leave, gratuity, provident fund and loans of someone leaving, in one entry.'],
}
const lastYear = (b) => Object.keys(b.tax.years).sort().at(-1) ?? ''

/** The bar's groups, one for each part. `open(what, part, on)` gives the click that opens a popup. */
export function statutoryGroups({ b, set, open }) {
  const on = (part) => ({ key: part, kind: 'check', label: PARTS[part][0], on: b[part].on, words: 'statutory', note: PARTS[part][1],
    onSet: v => (v && part !== 'settlement' ? open('part', part, true)() : set({ [part]: { on: v } })) })
  const pct = (part, k, label, note, more = {}) => ({ key: `${part}.${k}`, kind: 'num', label, name: `${PARTS[part][0]}: ${label.toLowerCase()}`, at: b[part][k], max: 100, unit: '%', words: part, note, onSet: v => set({ [part]: { [k]: v } }), ...more })
  const setup = (part, shows = undefined) => ({ key: `${part}-setup`, label: 'Set Up', name: `${PARTS[part][0]}: set up`, icon: RI.list, words: `${PARTS[part][0]} accounts exempt`, shows, note: 'Who it does not apply to, and the accounts it posts to.', onClick: open('part', part) })
  const year = lastYear(b)
  return [
    { name: 'Income tax', items: [on('tax'),
      { key: 'slabs', label: 'Tax Slabs', icon: RI.percent, tone: '#B45309', onClick: open('slabs'), shows: year ? `Up to tax year ${year}` : 'None', words: 'income tax rate year', note: 'What each part of a year\'s income is taxed at, for every tax year.' },
      { key: 'paid', label: 'Already Paid', icon: RI.coins, tone: '#15803D', onClick: open('paid'), shows: `${Object.keys(b.tax.opening[year] ?? {}).length} people in ${year}`, words: 'income tax opening earlier employer', note: 'Salary paid and tax taken before payroll started here, or by an earlier employer. The months left take it into account.' },
      setup('tax')] },
    { name: 'EOBI', items: [on('eobi'), pct('eobi', 'employee', 'From the employee', 'Taken off the salary.'), pct('eobi', 'employer', 'From the company', 'A cost on top of the salary.'), setup('eobi', `Minimum wage ${amount(b.eobi.wage)}`)] },
    { name: 'Social security', items: [on('pessi'), pct('pessi', 'rate', 'Rate', 'A cost on top of the salary.'), setup('pessi', `Pay up to ${amount(b.pessi.ceiling)}`)] },
    { name: 'Provident fund', items: [on('pf'), pct('pf', 'employee', 'From the employee', 'Taken off the salary and kept for the person.'), pct('pf', 'employer', 'From the company', 'Added by the company.'), setup('pf')] },
    { name: 'Gratuity', items: [on('gratuity'), pct('gratuity', 'days', 'For each year', 'Days of basic for each year of service.', { min: 1, max: 90, unit: 'days' }), pct('gratuity', 'minYears', 'Due after', 'Someone leaving sooner gets none.', { max: 20, unit: 'years' }), setup('gratuity')] },
    { name: 'Leaving and loans', items: [on('loans'), on('settlement'), setup('loans')] },
  ]
}

export function StatutoryPop({ what, ...p }) {
  const Shown = { part: PartPop, slabs: SlabsPop, paid: PaidPop }[what]
  return <Shown {...p} />
}

/** One part: on or off, its amount, who it leaves out and its accounts. `on`: opened by ticking it in the bar. */
function PartPop({ part, on = false, b, staff, onSave, onClose }) {
  const { all } = useAccounts(), [label, about, money] = PARTS[part]
  const [f, setF] = useState({ on: on || b[part].on, value: money ? b[part][money[0]] : null, skip: b.exempt[part] ?? [] })
  const [acc, setAcc] = useState(() => Object.fromEntries(Object.entries(b.accounts).filter(([, a]) => a.part === part)))
  const set = (x) => setF(v => ({ ...v, ...x }))
  const account = (id, key, title, usual, type) => (
    <PopField key={`${id}${key}`} label={`${acc[id].name}, ${title}`}>
      <StyledSelect compact value={acc[id][key] ?? ''} onChange={v => setAcc(x => ({ ...x, [id]: { ...x[id], [key]: v || null } }))} placeholder={usual}
        options={all.filter(a => a.accountType === type).map(a => ({ value: a.id, code: a.accountCode, label: a.accountName }))} />
    </PopField>
  )
  return (
    <Pop title={label} width={460} onClose={onClose} saveLabel={f.on && !b[part].on ? 'Save and Switch On' : 'Save'}
      onSave={() => onSave({ [part]: { on: f.on, ...(money ? { [money[0]]: f.value } : {}) }, exempt: { [part]: f.skip }, accounts: acc })}>
      <PopCheck on={f.on} onChange={v => set({ on: v })}>Switched on</PopCheck>
      <p style={popNote}>{about}</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
        {money && <PopField label={money[1]}><MoneyInput whole value={f.value} onChange={value => set({ value })} style={{ ...popInput, textAlign: 'right' }} /></PopField>}
        {part !== 'loans' && <PopField label="Does not apply to" span={money ? 1 : 2}><MultiSelect compact value={f.skip} onChange={skip => set({ skip })} options={staff.map(p => ({ value: p.id, label: p.name }))} allLabel="Nobody, it applies to everyone" /></PopField>}
        {Object.entries(acc).flatMap(([id, a]) => [
          account(id, 'accountId', part === 'loans' ? 'loan account' : 'payable account', a.usual, part === 'loans' ? 'asset' : 'liability'),
          ...(a.usualExpense ? [account(id, 'expenseAccountId', 'cost account', a.usualExpense, 'expense')] : []),
        ])}
      </div>
      <p style={popNote}>An account left empty is the usual one, made when it is first needed. Months still in draft use this at once; a month already sent keeps its figures.</p>
    </Pop>
  )
}

const box = { ...popInput, height: 24, textAlign: 'right' }
const cut = { ...popLink('#B91C1C'), fontSize: 15, lineHeight: 1 }
const head = { fontSize: 11, fontWeight: 700, color: TEAL }
const YearPick = ({ years, year, onYear, onAdd = null }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
    <div style={{ width: 130 }}><StyledSelect compact value={year} onChange={y => y && onYear(y)} options={years.map(y => ({ value: y, label: `Tax year ${y}` }))} /></div>
    <span style={{ ...popNote, flex: 1 }}>{year && `July ${Number(year) - 1} to June ${year}`}</span>
    {onAdd && <button type="button" onClick={onAdd} style={popLink()}>+ Next tax year</button>}
  </div>
)

function SlabsPop({ b, onSave, onClose }) {
  const [years, setYears] = useState(b.tax.years), [year, setYear] = useState(lastYear(b))
  const list = years[year] ?? [], put = (l) => setYears({ ...years, [year]: l })
  const change = (i, p) => put(list.map((x, j) => (j === i ? { ...x, ...p } : x)))
  function next() {
    const last = Object.keys(years).sort().at(-1), y = String(Number(last ?? thisMonth().slice(0, 4)) + 1)
    setYears({ ...years, [y]: (years[last] ?? [{ over: 0, rate: 0 }]).map(s => ({ ...s })) }); setYear(y)
  }
  const cols = { display: 'grid', gridTemplateColumns: '22px 1fr 80px 18px', gap: 6, alignItems: 'center' }
  return (
    <Pop title="Income Tax Slabs" width={380} onClose={onClose} onSave={() => onSave({ tax: { years } })}>
      <YearPick years={Object.keys(years).sort()} year={year} onYear={setYear} onAdd={next} />
      <div style={{ ...cols, ...head }}><span>#</span><span>Yearly income over</span><span>Rate %</span><span /></div>
      {list.map((x, i) => (
        <div key={i} style={cols}>
          <span style={{ fontSize: 11, color: TEAL, textAlign: 'center' }}>{i + 1}</span>
          <MoneyInput whole value={x.over} disabled={i === 0} aria-label={`Slab ${i + 1}, income over`} onChange={over => change(i, { over })} style={box} />
          <input inputMode="decimal" value={x.rate} aria-label={`Slab ${i + 1}, rate`} onChange={e => change(i, { rate: e.target.value.replace(/[^\d.]/g, '') })} style={box} />
          {i > 0 ? <button type="button" aria-label={`Remove slab ${i + 1}`} title="Remove" onClick={() => put(list.filter((_, j) => j !== i))} style={cut}>×</button> : <span />}
        </div>
      ))}
      {year && <span><button type="button" onClick={() => put([...list, { over: Number(list.at(-1)?.over ?? 0) + 1000000, rate: list.at(-1)?.rate ?? 0 }])} style={popLink()}>+ Add a slab</button></span>}
    </Pop>
  )
}

function PaidPop({ b, staff, onSave, onClose }) {
  const years = Object.keys(b.tax.years).sort()
  const [all, setAll] = useState(b.tax.opening), [year, setYear] = useState(lastYear(b))
  const list = all[year] ?? {}, put = (o) => setAll({ ...all, [year]: o })
  const cols = { display: 'grid', gridTemplateColumns: '1fr 110px 110px 18px', gap: 6, alignItems: 'center' }
  return (
    <Pop title="Already Paid in the Tax Year" width={460} onClose={onClose} onSave={() => onSave({ tax: { opening: all } })}>
      <YearPick years={years} year={year} onYear={setYear} />
      <p style={popNote}>Salary paid and tax taken before payroll started here, or by an earlier employer.</p>
      {Object.keys(list).length > 0 && <div style={{ ...cols, ...head }}><span>Name</span><span>Salary paid</span><span>Tax taken</span><span /></div>}
      {Object.entries(list).map(([id, o]) => (
        <div key={id} style={cols}>
          <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{staff.find(p => p.id === id)?.name ?? 'Former employee'}</span>
          <MoneyInput whole value={o.taxable} aria-label="Salary already paid" onChange={taxable => put({ ...list, [id]: { ...o, taxable } })} style={box} />
          <MoneyInput whole value={o.tax} aria-label="Tax already taken" onChange={tax => put({ ...list, [id]: { ...o, tax } })} style={box} />
          <button type="button" aria-label="Remove" title="Remove" onClick={() => { const { [id]: _, ...rest } = list; put(rest) }} style={cut}>×</button>
        </div>
      ))}
      <StyledSelect compact value="" onChange={id => id && put({ ...list, [id]: { taxable: 0, tax: 0 } })} placeholder="Add a person" options={staff.filter(p => !list[p.id]).map(p => ({ value: p.id, label: p.name }))} />
    </Pop>
  )
}
