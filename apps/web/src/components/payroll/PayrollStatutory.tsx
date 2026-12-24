// @ts-nocheck
'use client'

// Statutory payroll (Phase 7): Payroll Settings, Statutory (income tax, EOBI, social security, provident fund,
// gratuity, each off until switched on), Employee Loans, and Final Settlement for someone leaving.

import { useCallback, useEffect, useRef, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import DataTable from '@/components/ui/DataTable'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { DeleteConfirm, DialogShell, DialogHead } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu, ROW_HINT } from '@/components/ui/RowMenu'
import { FilterBar, FilterSearch, FilterPills, FilterSep, FilterCount, HEAD_BTN } from '@/components/ui/PageChrome'
import { Panel, get, post, put, del, errText, useAccounts, todayPk, METHODS } from '@/components/accounting/arShared'
import { buildPdf, usePaperActions } from '@/components/accounting/papers'
import { F, NAVY, TEAL, monthLabel, thisMonth, shortDate, amount, whole, ICON, Btn, Chip, Field, FormGroup, inputCss, MiniTable, td, card, Toggle } from './payrollShared'

const ON = ['#166534', '#DCFCE7'], WAIT = ['#92400E', '#FEF3C7'], INFO = [TEAL, '#E0F2F4']
const nextMonth = (m, k = 1) => { const [y, n] = m.split('-').map(Number); return new Date(Date.UTC(y, n - 1 + k, 1)).toISOString().slice(0, 7) }
const monthPicks = (from, count = 24) => Array.from({ length: count }, (_, i) => nextMonth(from, i)).map(m => ({ value: m, label: monthLabel(m) }))
const money = (v) => amount(v)
const Money = ({ value, onChange, ...rest }) => <MoneyInput whole value={value} onChange={onChange} style={{ ...inputCss, textAlign: 'right' }} {...rest} />
const Percent = ({ value, onChange, ...rest }) => <input inputMode="decimal" value={value ?? ''} onChange={e => onChange(e.target.value.replace(/[^\d.]/g, ''))} style={{ ...inputCss, textAlign: 'right' }} {...rest} />
const slim = { ...inputCss, height: 27, padding: '0 9px', fontSize: 12.5, textAlign: 'right' }   // inside a 33px table row
const Note = ({ children }) => <p style={{ margin: 0, fontSize: 12, color: TEAL, lineHeight: 1.5 }}>{children}</p>

// ── Settings, Statutory ──────────────────────────────────────────────────────

/** One numbered part with its own switch; its details show only while it is on. */
function Part({ n, title, sub, on, onToggle, children = null }) {
  return (
    <section style={{ ...card, boxShadow: 'none', padding: '12px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 24, height: 24, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', background: TEAL, color: '#fff', fontSize: 12, fontWeight: 800, flexShrink: 0 }}>{n}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 14.5, fontWeight: 700, color: NAVY }}>{title}</div>
          <div style={{ fontSize: 11.5, color: TEAL }}>{sub}</div>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, color: on ? TEAL : NAVY }}>{on ? 'On' : 'Off'}</span>
        <Toggle checked={on} onChange={onToggle} />
      </div>
      {on && children && <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid #DCEBEE', display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>}
    </section>
  )
}
const Grid = ({ children }) => <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>{children}</div>

export function StatutorySettings({ flash, onChanged }) {
  const [b, setB] = useState(null), [staff, setStaff] = useState([]), [year, setYear] = useState(''), [saving, setSaving] = useState(false)
  const { all } = useAccounts()
  useEffect(() => {
    Promise.all([get('/payroll/statutory'), get('/payroll/staff')]).then(([s, p]) => { setB(s); setStaff(p); setYear(Object.keys(s.tax.years).sort().at(-1) ?? '') }).catch(e => flash(errText(e), false))
  }, []) // eslint-disable-line
  if (!b) return <Note>Loading…</Note>

  const set = (part, change) => setB(x => ({ ...x, [part]: { ...x[part], ...change } }))
  const people = staff.map(p => ({ value: p.id, label: p.name }))
  const exempt = (part) => (
    <Field label="Does not apply to">
      <MultiSelect value={b.exempt[part] ?? []} onChange={v => setB(x => ({ ...x, exempt: { ...x.exempt, [part]: v } }))} options={people} allLabel="Nobody, it applies to everyone" />
    </Field>
  )
  const account = (id, key, usual, type) => (
    <Field key={`${id}${key}`} label={key === 'expenseAccountId' ? `${b.accounts[id].name}, cost account` : `${b.accounts[id].name}, ${type === 'asset' ? 'loan' : 'payable'} account`}>
      <StyledSelect value={b.accounts[id][key] ?? ''} onChange={v => setB(x => ({ ...x, accounts: { ...x.accounts, [id]: { ...x.accounts[id], [key]: v || null } } }))} placeholder={usual}
        options={all.filter(a => a.accountType === type).map(a => ({ value: a.id, code: a.accountCode, label: a.accountName }))} />
    </Field>
  )
  const accounts = (part) => Object.entries(b.accounts).filter(([, a]) => a.part === part).flatMap(([id, a]) => [
    account(id, 'accountId', a.usual, part === 'loans' ? 'asset' : 'liability'), ...(a.usualExpense ? [account(id, 'expenseAccountId', a.usualExpense, 'expense')] : []),
  ])

  const years = Object.keys(b.tax.years).sort(), slabs = b.tax.years[year] ?? []
  const setSlabs = (list) => set('tax', { years: { ...b.tax.years, [year]: list } })
  const addYear = () => { const y = String(Number(years.at(-1) ?? thisMonth().slice(0, 4)) + 1); set('tax', { years: { ...b.tax.years, [y]: (b.tax.years[years.at(-1)] ?? [{ over: 0, rate: 0 }]).map(s => ({ ...s })) } }); setYear(y) }
  const opening = b.tax.opening[year] ?? {}
  const setOpening = (o) => set('tax', { opening: { ...b.tax.opening, [year]: o } })

  async function save() {
    setSaving(true)
    try { setB(await put('/payroll/statutory', b)); onChanged(); flash('Saved. Months not sent yet use it from now on.') } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontFamily: F }}>
      <Note>Each part stays off until you switch it on. A change reaches months still in draft; a month already sent or approved keeps the figures it was sent with.</Note>

      <Part n={1} title="Income tax" sub="Section 149, worked out from the year's salary and settled exactly by June" on={b.tax.on} onToggle={on => set('tax', { on })}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <FilterPills value={year} onChange={setYear} options={years.map(y => [y, `Tax year ${y}`])} />
          <Btn icon={ICON.plus} style={{ padding: '5px 11px' }} onClick={addYear}>Next tax year</Btn>
          {year && <span style={{ fontSize: 12, color: TEAL }}>July {Number(year) - 1} to June {year}</span>}
        </div>
        <div style={{ maxWidth: 560 }}>
          <MiniTable heads={['#', 'Yearly income over', 'Rate %', '']}>
            {slabs.map((s, i) => (
              <tr key={i}>
                <td style={td({ textAlign: 'center', width: 44, padding: '2px 12px' })}>{i + 1}</td>
                <td style={td({ padding: '2px 12px' })}><Money value={s.over} disabled={i === 0} style={slim} aria-label={`Slab ${i + 1}, income over`} onChange={v => setSlabs(slabs.map((x, j) => (j === i ? { ...x, over: v } : x)))} /></td>
                <td style={td({ width: 130, padding: '2px 12px' })}><Percent value={s.rate} style={slim} aria-label={`Slab ${i + 1}, rate`} onChange={v => setSlabs(slabs.map((x, j) => (j === i ? { ...x, rate: v } : x)))} /></td>
                <td style={td({ width: 80, textAlign: 'center', padding: '2px 12px' })}>{i > 0 && <button type="button" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', color: '#B91C1C', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Remove</button>}</td>
              </tr>
            ))}
          </MiniTable>
          <Btn icon={ICON.plus} style={{ padding: '5px 11px', marginTop: 8 }} onClick={() => setSlabs([...slabs, { over: Number(slabs.at(-1)?.over ?? 0) + 1000000, rate: slabs.at(-1)?.rate ?? 0 }])}>Add slab</Btn>
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, color: NAVY, marginBottom: 2 }}>Already paid in tax year {year}</div>
          <Note>Salary paid and tax taken before payroll started here, or by an earlier employer. The tax for the months left takes it into account.</Note>
          {Object.keys(opening).length > 0 && (
            <div style={{ maxWidth: 760, marginTop: 8 }}>
              <MiniTable heads={['Name', 'Salary already paid', 'Tax already taken', '']}>
                {Object.entries(opening).map(([id, o]) => (
                  <tr key={id}>
                    <td style={td({ fontWeight: 700, color: NAVY, padding: '2px 12px' })}>{staff.find(p => p.id === id)?.name ?? 'Former employee'}</td>
                    <td style={td({ width: 190, padding: '2px 12px' })}><Money value={o.taxable} style={slim} aria-label="Salary already paid" onChange={v => setOpening({ ...opening, [id]: { ...o, taxable: v } })} /></td>
                    <td style={td({ width: 190, padding: '2px 12px' })}><Money value={o.tax} style={slim} aria-label="Tax already taken" onChange={v => setOpening({ ...opening, [id]: { ...o, tax: v } })} /></td>
                    <td style={td({ width: 80, textAlign: 'center', padding: '2px 12px' })}><button type="button" onClick={() => { const { [id]: _, ...rest } = opening; setOpening(rest) }} style={{ border: 'none', background: 'none', color: '#B91C1C', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Remove</button></td>
                  </tr>
                ))}
              </MiniTable>
            </div>
          )}
          <div style={{ width: 280, marginTop: 8 }}>
            <StyledSelect value="" onChange={id => id && setOpening({ ...opening, [id]: { taxable: 0, tax: 0 } })} placeholder="Add a person" options={people.filter(p => !opening[p.value])} />
          </div>
        </div>
        <Grid>{exempt('tax')}{accounts('tax')}</Grid>
      </Part>

      <Part n={2} title="EOBI" sub="A percent of the minimum wage, whatever the salary" on={b.eobi.on} onToggle={on => set('eobi', { on })}>
        <Grid>
          <Field label="Minimum wage (PKR)"><Money value={b.eobi.wage} onChange={wage => set('eobi', { wage })} /></Field>
          <Field label="From the employee (%)"><Percent value={b.eobi.employee} onChange={employee => set('eobi', { employee })} /></Field>
          <Field label="From the company (%)"><Percent value={b.eobi.employer} onChange={employer => set('eobi', { employer })} /></Field>
          {exempt('eobi')}{accounts('eobi')}
        </Grid>
      </Part>

      <Part n={3} title="Social security (PESSI)" sub="Paid by the company for people whose monthly pay is within the limit" on={b.pessi.on} onToggle={on => set('pessi', { on })}>
        <Grid>
          <Field label="Monthly pay up to (PKR)"><Money value={b.pessi.ceiling} onChange={ceiling => set('pessi', { ceiling })} /></Field>
          <Field label="Rate (%)"><Percent value={b.pessi.rate} onChange={rate => set('pessi', { rate })} /></Field>
          {exempt('pessi')}{accounts('pessi')}
        </Grid>
      </Part>

      <Part n={4} title="Provident fund" sub="A percent of basic for the month, from both sides" on={b.pf.on} onToggle={on => set('pf', { on })}>
        <Grid>
          <Field label="From the employee (%)"><Percent value={b.pf.employee} onChange={employee => set('pf', { employee })} /></Field>
          <Field label="From the company (%)"><Percent value={b.pf.employer} onChange={employer => set('pf', { employer })} /></Field>
          {exempt('pf')}{accounts('pf')}
        </Grid>
      </Part>

      <Part n={5} title="Gratuity" sub="Set aside each month as a cost, and paid when someone leaves" on={b.gratuity.on} onToggle={on => set('gratuity', { on })}>
        <Grid>
          <Field label="Days of basic for each year"><Percent value={b.gratuity.days} onChange={days => set('gratuity', { days })} /></Field>
          <Field label="Years before it is due"><Percent value={b.gratuity.minYears} onChange={minYears => set('gratuity', { minYears })} /></Field>
          {exempt('gratuity')}{accounts('gratuity')}
        </Grid>
      </Part>

      <Part n={6} title="Employee loans" sub="Give a loan and take it back from pay each month" on={b.loans.on} onToggle={on => set('loans', { on })}><Grid>{accounts('loans')}</Grid></Part>
      <Part n={7} title="Final settlement" sub="Last salary, leave, gratuity, provident fund and loans of someone leaving, in one entry" on={b.settlement.on} onToggle={on => set('settlement', { on })} />

      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingRight: 44 /* clear of the refresh button */ }}><Btn kind="teal" icon={ICON.check} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save statutory settings'}</Btn></div>
    </div>
  )
}

// ── Shared: a payment from or into a bank ────────────────────────────────────

function useBanks() {
  const [banks, setBanks] = useState([])
  useEffect(() => { get('/payroll/payment-accounts').then(r => setBanks(r.map(a => ({ value: a.id, code: a.accountCode, label: a.accountName })))).catch(() => {}) }, [])
  return banks
}
const NO_PAY = { date: '', paymentAccountId: '', paymentMethod: 'Bank transfer', reference: '', inBooks: false }
function PayFields({ value: v, onChange, banks, into = false, booksLabel = null }) {
  const set = (x) => onChange({ ...v, ...x })
  return (
    <>
      <Field label="Date"><input type="date" value={v.date} max={todayPk()} onChange={e => set({ date: e.target.value })} style={inputCss} /></Field>
      {!v.inBooks && <>
        <Field label={into ? 'Received into' : 'Paid from'}><StyledSelect value={v.paymentAccountId} onChange={paymentAccountId => set({ paymentAccountId })} options={banks} placeholder="Bank or cash account" /></Field>
        <Field label="Method"><StyledSelect value={v.paymentMethod} onChange={paymentMethod => set({ paymentMethod })} options={METHODS} /></Field>
        <Field label="Reference"><input value={v.reference} maxLength={60} onChange={e => set({ reference: e.target.value })} style={inputCss} placeholder="Cheque or transfer number" /></Field>
      </>}
      {booksLabel && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 12.5, fontWeight: 700, color: NAVY, cursor: 'pointer', alignSelf: 'end', height: 38 }}>
          <Toggle checked={v.inBooks} onChange={inBooks => set({ inBooks })} />{booksLabel}
        </label>
      )}
    </>
  )
}

// ── Employee loans ───────────────────────────────────────────────────────────

export function LoansView({ flash, onBack, onChanged, onVoucher }) {
  const [rows, setRows] = useState(null), [at, setAt] = useState(null)   // at: null list, 'new', or a loan id
  const [q, setQ] = useState(''), [show, setShow] = useState('open'), [deleting, setDeleting] = useState(null)
  const menu = useRowMenu()
  const load = useCallback(() => get('/payroll/loans').then(setRows).catch(e => flash(errText(e), false)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  const changed = () => { load(); onChanged() }

  if (at === 'new') return <NewLoan flash={flash} onBack={() => setAt(null)} onSaved={() => { setAt(null); changed(); flash('Loan saved.') }} />
  const loan = at && rows?.find(l => l.id === at)
  if (loan) return <LoanDetail loan={loan} flash={flash} onBack={() => setAt(null)} onChanged={changed} onVoucher={onVoucher} />

  const list = (rows ?? []).filter(l => (show === 'all' || (show === 'open') === l.balance > 0) && `${l.name} ${l.userCode}`.toLowerCase().includes(q.trim().toLowerCase()))
  const left = (rows ?? []).reduce((t, l) => t + l.balance, 0)
  return (
    <Panel title="Employee Loans" onClose={onBack} home={false}
      right={<div style={{ display: 'flex', alignItems: 'center', gap: 14 }}><span style={{ color: '#E0F2F4', fontSize: 12, fontWeight: 700 }}>Left to take back {whole(left)}</span><Btn icon={ICON.plus} style={HEAD_BTN} onClick={() => setAt('new')}>New Loan</Btn></div>}>
      <FilterBar>
        <FilterSearch value={q} onChange={setQ} placeholder="Name or ID" width={220} />
        <FilterSep /><FilterPills value={show} onChange={setShow} options={[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']]} />
        <FilterCount>{list.length} {list.length === 1 ? 'loan' : 'loans'}</FilterCount>
      </FilterBar>
      <DataTable id="payroll-loans" rows={list} loading={!rows} rowKey={l => l.id} minWidth={1050} emptyText={rows?.length ? 'No loan matches.' : 'No loans yet. New Loan gives the first one.'}
        onRowClick={l => setAt(l.id)} onRowContextMenu={(e, l) => menu.open(e, l)} columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'code', label: 'ID', width: 80, align: 'center', render: l => l.userCode },
          { key: 'name', label: 'Name', width: 200, render: l => <strong style={{ color: NAVY }}>{l.name}</strong> },
          { key: 'date', label: 'Given on', width: 110, align: 'center', render: l => shortDate(l.date) },
          { key: 'amount', label: 'Loan', width: 120, align: 'right', render: l => money(l.amount) },
          { key: 'instalment', label: 'Each month', width: 120, align: 'right', render: l => money(l.instalment) },
          { key: 'recovered', label: 'Taken from pay', width: 130, align: 'right', render: l => money(l.recovered) },
          { key: 'repaid', label: 'Paid back', width: 120, align: 'right', render: l => money(l.repaid) },
          { key: 'balance', label: 'Left', width: 120, align: 'right', render: l => <strong style={{ color: l.balance > 0 ? '#92400E' : '#166534' }}>{money(l.balance)}</strong> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Open', onClick: () => setAt(menu.menu.row.id) },
        menu.menu.row.voucherId && { label: 'Open its entry', onClick: () => onVoucher(menu.menu.row.voucherId) },
        { label: 'Delete', tone: 'danger', disabled: !!(menu.menu.row.months.length || menu.menu.row.repayments.length), title: menu.menu.row.months.length || menu.menu.row.repayments.length ? 'Some of it has been taken back' : undefined, onClick: () => setDeleting(menu.menu.row) },
      ]} />}
      {deleting && (
        <DeleteConfirm eyebrow="EMPLOYEE LOANS" title="Delete loan" name={deleting.name} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await del(`/payroll/loans/${deleting.id}`); setDeleting(null); changed(); flash('Loan deleted.') }}>
          Delete the loan of <strong style={{ color: NAVY }}>{whole(deleting.amount)}</strong> to {deleting.name}?{deleting.voucherNumber && <> Its entry <strong style={{ color: '#B91C1C' }}>{deleting.voucherNumber}</strong> goes out of the books too.</>} This cannot be undone.
        </DeleteConfirm>
      )}
    </Panel>
  )
}

function NewLoan({ flash, onBack, onSaved }) {
  const banks = useBanks()
  const [staff, setStaff] = useState([]), [saving, setSaving] = useState(false)
  const [f, setF] = useState({ userId: '', amount: '', instalment: '', startMonth: thisMonth(), note: '' })
  const [pay, setPay] = useState({ ...NO_PAY, date: todayPk() })
  useEffect(() => { get('/payroll/staff').then(setStaff).catch(() => {}) }, [])
  const set = (x) => setF(v => ({ ...v, ...x }))
  const months = Number(f.amount) > 0 && Number(f.instalment) > 0 ? Math.ceil(Number(f.amount) / Number(f.instalment)) : 0
  const p = staff.find(s => s.id === f.userId)
  async function save() {
    setSaving(true)
    try { await post('/payroll/loans', { ...f, ...pay }); onSaved() } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  return (
    <Panel title="New Loan" onClose={onBack} home={false}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <FormGroup n={1} title="Who and how much">
          <Field label="Employee"><StyledSelect value={f.userId} onChange={userId => set({ userId })} options={staff.map(s => ({ value: s.id, label: s.name }))} placeholder="Type to search" /></Field>
          <Field label="Loan amount (PKR)"><Money value={f.amount} onChange={v => set({ amount: v })} /></Field>
          <Field label="Note"><input value={f.note} maxLength={300} onChange={e => set({ note: e.target.value })} style={inputCss} placeholder="What it is for" /></Field>
          {p && <Field label="Basic salary"><div style={{ height: 38, display: 'flex', alignItems: 'center', fontWeight: 800, color: NAVY, fontSize: 14 }}>{whole(p.basic)}</div></Field>}
        </FormGroup>
        <FormGroup n={2} title="Taken back from pay">
          <Field label="Each month (PKR)"><Money value={f.instalment} onChange={v => set({ instalment: v })} /></Field>
          <Field label="First month taken"><StyledSelect value={f.startMonth} onChange={startMonth => startMonth && set({ startMonth })} options={monthPicks(nextMonth(thisMonth(), -1))} /></Field>
          {months > 0 && <Field label="Finishes"><div style={{ height: 38, display: 'flex', alignItems: 'center', fontWeight: 800, color: TEAL, fontSize: 13.5 }}>{monthLabel(nextMonth(f.startMonth, months - 1))}, {months} {months === 1 ? 'month' : 'months'}</div></Field>}
        </FormGroup>
        <FormGroup n={3} title="Paid to the employee">
          <PayFields value={pay} onChange={setPay} banks={banks} booksLabel="Given before, already in the books" />
        </FormGroup>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={onBack}>Cancel</Btn>
          <Btn kind="teal" icon={ICON.check} disabled={saving || !f.userId || !(Number(f.amount) > 0) || !(Number(f.instalment) > 0) || (!pay.inBooks && !pay.paymentAccountId)} onClick={save}>{saving ? 'Saving…' : 'Save loan'}</Btn>
        </div>
      </div>
    </Panel>
  )
}

function LoanDetail({ loan: l, flash, onBack, onChanged, onVoucher }) {
  const banks = useBanks()
  const [f, setF] = useState({ instalment: l.instalment, startMonth: l.startMonth, skipMonths: l.skipMonths, note: l.note ?? '' })
  const [back, setBack] = useState(null), [saving, setSaving] = useState(false), [deleting, setDeleting] = useState(null)
  const menu = useRowMenu()
  async function run(fn, done) {
    setSaving(true)
    try { await fn(); onChanged(); flash(done); return true } catch (e) { flash(errText(e), false); return false } finally { setSaving(false) }
  }
  const last = l.months.at(-1)?.month, from = last ? nextMonth(last) : l.startMonth
  const skips = [...new Set([...f.skipMonths, ...monthPicks(from < thisMonth() ? nextMonth(thisMonth(), -1) : from, 12).map(m => m.value)])].sort()
  const history = [...l.months.map(m => ({ key: `m${m.month}`, date: m.month, when: m.label, how: m.settlementId ? 'Final settlement salary' : 'Taken from pay', amount: m.amount })),
    ...l.repayments.map(r => ({ key: r.id, date: r.date, when: shortDate(r.date), how: r.settlementId ? 'Final settlement' : r.note || 'Paid back', amount: r.amount, voucherId: r.voucherId, number: r.voucherNumber, own: r.settlementId ? null : r }))].sort((a, b) => a.date.localeCompare(b.date))
  const dirty = Number(f.instalment) !== l.instalment || f.startMonth !== l.startMonth || f.note !== (l.note ?? '') || f.skipMonths.join() !== l.skipMonths.join()

  return (
    <Panel title="Loan" chip={l.name} onClose={onBack} home={false}
      right={l.balance > 0 && <Btn icon={ICON.cash} style={HEAD_BTN} onClick={() => setBack({ ...NO_PAY, date: todayPk(), amount: l.balance })}>Money Paid Back</Btn>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          {[['Loan', l.amount, `Given ${shortDate(l.date)}`, NAVY], ['Taken from pay', l.recovered, `${l.months.length} ${l.months.length === 1 ? 'month' : 'months'}`, NAVY], ['Paid back', l.repaid, 'Outside payroll', NAVY], ['Left', l.balance, l.balance > 0 ? `${Math.ceil(l.balance / l.instalment)} more ${Math.ceil(l.balance / l.instalment) === 1 ? 'month' : 'months'}` : 'Closed', l.balance > 0 ? '#92400E' : '#166534']].map(([k, v, sub, color]) => (
            <div key={k} style={{ ...card, boxShadow: 'none', padding: '12px 14px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: TEAL }}>{k}</div><div style={{ fontSize: 18, fontWeight: 800, color }}>{whole(v)}</div><div style={{ fontSize: 11.5, color: NAVY }}>{sub}</div>
            </div>
          ))}
        </div>
        {l.balance > 0 && (
          <FormGroup n={1} title="How it is taken back">
            <Field label="Each month (PKR)"><Money value={f.instalment} onChange={instalment => setF({ ...f, instalment })} /></Field>
            <Field label="First month taken"><StyledSelect value={f.startMonth} disabled={!!l.months.length} onChange={startMonth => startMonth && setF({ ...f, startMonth })} options={monthPicks(l.startMonth < thisMonth() ? l.startMonth : nextMonth(thisMonth(), -1), 30)} /></Field>
            <Field label="Months to skip"><MultiSelect value={f.skipMonths} onChange={v => setF({ ...f, skipMonths: [...v].sort() })} options={skips.map(m => ({ value: m, label: monthLabel(m) }))} allLabel="None" /></Field>
            <Field label="Note"><input value={f.note} maxLength={300} onChange={e => setF({ ...f, note: e.target.value })} style={inputCss} /></Field>
            {dirty && <div style={{ alignSelf: 'end' }}><Btn kind="teal" icon={ICON.check} disabled={saving} onClick={() => run(() => put(`/payroll/loans/${l.id}`, f), 'Saved for the months not sent yet.')}>Save changes</Btn></div>}
          </FormGroup>
        )}
        <div>
          <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 800, color: NAVY }}>What came back</h4>
          {history.length === 0 ? <Note>Nothing yet. It is taken when a month&apos;s payroll is sent for approval.</Note> : (
            <MiniTable heads={['#', 'When', 'How', 'Entry', 'Amount']}>
              {history.map((h, i) => (
                <tr key={h.key} onContextMenu={h.own ? e => menu.open(e, h.own) : undefined} title={h.own ? ROW_HINT : undefined} style={h.own ? { cursor: 'context-menu' } : undefined}>
                  <td style={td({ textAlign: 'center', width: 44 })}>{i + 1}</td><td style={td({ textAlign: 'center' })}>{h.when}</td><td style={td()}>{h.how}</td>
                  <td style={td({ textAlign: 'center' })}>{h.number && <button type="button" onClick={() => onVoucher(h.voucherId)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: TEAL, fontWeight: 700, fontSize: 12.5 }}>{h.number}</button>}</td>
                  <td style={td({ textAlign: 'right', fontWeight: 700 })}>{money(h.amount)}</td>
                </tr>
              ))}
            </MiniTable>
          )}
        </div>
      </div>
      {back && (
        <DialogShell width={620}>
          <DialogHead color={TEAL} eyebrow="EMPLOYEE LOANS" title="Money Paid Back" sub={`${l.name}, ${whole(l.balance)} left`} onClose={() => setBack(null)} />
          <div style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <Field label="Amount (PKR)"><Money value={back.amount} onChange={v => setBack({ ...back, amount: v })} /></Field>
            <PayFields value={back} onChange={setBack} banks={banks} into booksLabel="Already in the books" />
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Btn onClick={() => setBack(null)}>Cancel</Btn>
              <Btn kind="teal" icon={ICON.check} disabled={saving || !(Number(back.amount) > 0) || (!back.inBooks && !back.paymentAccountId)} onClick={async () => { if (await run(() => post(`/payroll/loans/${l.id}/repay`, back), 'Payment saved.')) setBack(null) }}>Save</Btn>
            </div>
          </div>
        </DialogShell>
      )}
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[{ label: 'Delete', tone: 'danger', onClick: () => setDeleting(menu.menu.row) }]} />}
      {deleting && (
        <DeleteConfirm eyebrow="EMPLOYEE LOANS" title="Delete payment" name={l.name} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await del(`/payroll/loans/repayments/${deleting.id}`); setDeleting(null); onChanged(); flash('Payment deleted.') }}>
          Delete the {whole(deleting.amount)} paid back on {shortDate(deleting.date)}?{deleting.voucherNumber && <> Its entry <strong style={{ color: '#B91C1C' }}>{deleting.voucherNumber}</strong> goes out of the books too.</>} The loan owes it again.
        </DeleteConfirm>
      )}
    </Panel>
  )
}

// ── Final settlement ─────────────────────────────────────────────────────────

const STATE = { draft: ['Waiting for approval', WAIT], approved: ['Approved, not paid', INFO], paid: ['Paid', ON] }

/** The settlement as two lists: what is owed and what comes off it. */
function statementLines(w) {
  const l = w.line, items = (kind) => (w.columns ?? []).filter(c => c.kind === kind).map(c => [c.name, l?.items?.[c.id] ?? 0])
  const month = w.label
  const add = [
    ...(l ? [[`Salary to ${shortDate(w.inputs.lastDay)}`, l.basicForMonth], ['Punctuality', l.punctuality], ['Travelling', l.travelling], ['Other allowance', l.other], ...items('earning')] : []),
    [`Leave paid out, ${w.leaveDays} ${w.leaveDays === 1 ? 'day' : 'days'} at ${money(w.leaveRate)}`, w.leavePay], [`Gratuity${w.gratuityRule?.years ? `, ${w.gratuityRule.years} ${w.gratuityRule.years === 1 ? 'year' : 'years'}` : ''}`, w.gratuity], ['Provident fund, both sides', w.pf],
    ...w.others.filter(o => o.kind === 'earning').map(o => [o.name, o.amount]),
  ].filter(([, v]) => Number(v))
  const off = [...(l ? [[`Late coming, ${month}`, l.lateDock], ...items('deduction')] : []), ...w.others.filter(o => o.kind === 'deduction').map(o => [o.name, o.amount]), ['Loan taken back', w.loanTaken]].filter(([, v]) => Number(v))
  const sum = (list) => list.reduce((t, [, v]) => t + Number(v), 0)
  return { add, off, addTotal: sum(add), offTotal: sum(off) }
}

function Statement({ w }) {
  const s = statementLines(w)
  const Block = ({ title, rows, total }) => (
    <div>
      <div style={{ background: '#E0F2F4', color: '#0E5F6E', fontWeight: 800, fontSize: 12.5, padding: '6px 12px', borderRadius: 8 }}>{title}</div>
      {rows.map(([k, v], i) => <div key={i} style={{ display: 'flex', gap: 12, padding: '6px 12px', fontSize: 13, color: NAVY, borderBottom: '1px solid #E7F0F2' }}><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={k}>{k}</span><span style={{ fontWeight: 700 }}>{money(v)}</span></div>)}
      <div style={{ display: 'flex', padding: '7px 12px', fontSize: 13, fontWeight: 800, color: NAVY }}><span style={{ flex: 1 }}>Total</span><span>{money(total)}</span></div>
    </div>
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Block title="Owed to the employee" rows={s.add} total={s.addTotal} />
      {s.off.length > 0 && <Block title="Taken off" rows={s.off} total={s.offTotal} />}
      <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', borderRadius: 10, background: TEAL, color: '#fff', fontWeight: 800 }}><span style={{ flex: 1, fontSize: 13.5 }}>Net to pay</span><span style={{ fontSize: 17 }}>{whole(w.net)}</span></div>
      {w.notes.map(n => <div key={n} style={{ fontSize: 12, fontWeight: 600, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '7px 11px' }}>{n}</div>)}
    </div>
  )
}

function settlementPaper(w) {
  const s = statementLines(w), p = w.person
  return {
    title: 'Final Settlement', number: '', what: 'your final settlement', filename: `Final Settlement ${p.name}`, partyLabel: 'Employee', total: 0, foot: 'Final settlement of employment',
    party: { name: p.name, address: [p.designation, p.department].filter(Boolean).join('\n') },
    meta: [['Last day', shortDate(w.inputs.lastDay)], p.joined && ['Joined', shortDate(p.joined)], ['Employee ID', p.userCode]],
    cols: [{ label: '#', w: 12, center: true }, { label: 'Description' }, { label: 'Owed (PKR)', w: 38, right: true }, { label: 'Taken off (PKR)', w: 38, right: true }],
    rows: [...s.add.map(([k, v]) => [k, money(v), '']), ...s.off.map(([k, v]) => [k, '', money(v)])].map((r, i) => [String(i + 1), ...r]),
    totals: [['Total owed', whole(s.addTotal)], s.offTotal > 0 && ['Taken off', whole(s.offTotal)], ['Net to pay', whole(w.net), true]],
  }
}

export function SettlementsView({ canApprove, flash, onBack, onChanged, onVoucher }) {
  const [rows, setRows] = useState(null), [at, setAt] = useState(null)   // null list, { edit: row|null } or { id }
  const [deleting, setDeleting] = useState(null), [q, setQ] = useState('')
  const menu = useRowMenu()
  const load = useCallback(() => get('/payroll/settlements').then(setRows).catch(e => flash(errText(e), false)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  const changed = async () => { await load(); onChanged() }

  if (at && 'edit' in at) return <SettlementForm row={at.edit} flash={flash} onBack={() => setAt(at.edit ? { id: at.edit.id } : null)} onSaved={async id => { await changed(); setAt({ id }); flash('Settlement saved.') }} />
  const open = at && rows?.find(r => r.id === at.id)
  if (open) return <SettlementDetail row={open} canApprove={canApprove} flash={flash} onBack={() => setAt(null)} onEdit={() => setAt({ edit: open })} onDelete={() => { setAt(null); setDeleting(open) }} onChanged={changed} onVoucher={onVoucher} />

  const list = (rows ?? []).filter(r => `${r.name} ${r.userCode}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <Panel title="Final Settlement" onClose={onBack} home={false} right={<Btn icon={ICON.plus} style={HEAD_BTN} onClick={() => setAt({ edit: null })}>New Settlement</Btn>}>
      <FilterBar><FilterSearch value={q} onChange={setQ} placeholder="Name or ID" width={220} /><FilterCount>{list.length} {list.length === 1 ? 'settlement' : 'settlements'}</FilterCount></FilterBar>
      <DataTable id="payroll-settlements" rows={list} loading={!rows} rowKey={r => r.id} minWidth={900} emptyText="No settlements yet." onRowClick={r => setAt({ id: r.id })} onRowContextMenu={(e, r) => menu.open(e, r)} columns={[
        { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
        { key: 'code', label: 'ID', width: 80, align: 'center', render: r => r.userCode },
        { key: 'name', label: 'Name', width: 220, render: r => <strong style={{ color: NAVY }}>{r.name}</strong> },
        { key: 'last', label: 'Last day', width: 120, align: 'center', render: r => shortDate(r.lastDay) },
        { key: 'net', label: 'Net to pay', width: 130, align: 'right', render: r => money(r.net) },
        { key: 'status', label: 'Status', width: 170, align: 'center', render: r => <Chip tone={STATE[r.status][1]}>{STATE[r.status][0]}</Chip> },
        { key: 'entry', label: 'Entry', width: 120, align: 'center', render: r => r.voucherNumber ?? '' },
        { key: 'paid', label: 'Payment', width: 120, align: 'center', render: r => r.paymentNumber ?? '' },
      ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Open', onClick: () => setAt({ id: menu.menu.row.id }) },
        menu.menu.row.status === 'draft' && { label: 'Delete', tone: 'danger', onClick: () => setDeleting(menu.menu.row) },
      ]} />}
      {deleting && (
        <DeleteConfirm eyebrow="FINAL SETTLEMENT" title="Delete settlement" name={deleting.name} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await del(`/payroll/settlements/${deleting.id}`); setDeleting(null); changed(); flash('Settlement deleted.') }}>
          Delete the settlement prepared for {deleting.name}? Nothing has been posted for it. This cannot be undone.
        </DeleteConfirm>
      )}
    </Panel>
  )
}

function SettlementForm({ row, flash, onBack, onSaved }) {
  const old = row?.inputs
  const [staff, setStaff] = useState([]), [w, setW] = useState(null), [error, setError] = useState(''), [saving, setSaving] = useState(false)
  const [f, setF] = useState({ userId: old?.userId ?? '', lastDay: old?.lastDay ?? todayPk(), date: old?.date ?? '', leaveDays: old?.leaveDays ?? '', leaveRate: old?.leaveRate ?? '', gratuity: old?.gratuity ?? '', pf: old?.pf ?? '', others: old?.others ?? [] })
  const set = (x) => setF(v => ({ ...v, ...x }))
  useEffect(() => { get('/payroll/staff', { all: 1 }).then(setStaff).catch(() => {}) }, [])
  const body = { ...f, date: f.date || undefined, leaveDays: f.leaveDays === '' ? undefined : f.leaveDays, leaveRate: f.leaveRate === '' ? undefined : f.leaveRate, gratuity: f.gratuity === '' ? undefined : f.gratuity, pf: f.pf === '' ? undefined : f.pf, others: f.others.filter(o => o.name.trim() && Number(o.amount) > 0) }
  const asked = JSON.stringify(body), turn = useRef(0)
  // Worked out by the server as it is typed, so what is on screen is what will be saved
  useEffect(() => {
    if (!f.userId || !f.lastDay) { setW(null); return }
    const mine = ++turn.current
    const t = setTimeout(() => post('/payroll/settlements/preview', JSON.parse(asked)).then(r => { if (mine === turn.current) { setW(r); setError('') } }).catch(e => { if (mine === turn.current) { setW(null); setError(errText(e)) } }), 350)
    return () => clearTimeout(t)
  }, [asked]) // eslint-disable-line
  const other = (i, x) => set({ others: f.others.map((o, j) => (j === i ? { ...o, ...x } : o)) })
  async function save() {
    setSaving(true)
    try { onSaved((row ? await put(`/payroll/settlements/${row.id}`, body) : await post('/payroll/settlements', body)).id) } catch (e) { flash(errText(e), false); setSaving(false) }
  }
  return (
    <Panel title={row ? 'Edit Settlement' : 'New Settlement'} chip={w?.person.name} onClose={onBack} home={false}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <FormGroup n={1} title="Who is leaving">
            <Field label="Employee"><StyledSelect value={f.userId} disabled={!!row} onChange={userId => set({ userId, leaveRate: '', gratuity: '', pf: '' })} options={staff.map(s => ({ value: s.id, label: s.isActive === false ? `${s.name} (inactive)` : s.name }))} placeholder="Type to search" /></Field>
            <Field label="Last day worked"><input type="date" value={f.lastDay} onChange={e => set({ lastDay: e.target.value })} style={inputCss} /></Field>
            <Field label="Entry date"><input type="date" value={f.date || f.lastDay} onChange={e => set({ date: e.target.value })} style={inputCss} /></Field>
          </FormGroup>
          <FormGroup n={2} title="Paid on leaving">
            <Field label="Leave days paid out"><Percent value={f.leaveDays} onChange={leaveDays => set({ leaveDays })} /></Field>
            <Field label="Rate for a day (PKR)"><Money value={f.leaveRate} placeholder={w ? money(w.leaveRate) : ''} onChange={leaveRate => set({ leaveRate })} /></Field>
            <Field label="Gratuity (PKR)"><Money value={f.gratuity} placeholder={w ? money(w.gratuityRule.amount) : ''} onChange={gratuity => set({ gratuity })} /></Field>
            <Field label="Provident fund (PKR)"><Money value={f.pf} placeholder={w ? money(w.pfOwn + w.pfCompany) : ''} onChange={pf => set({ pf })} /></Field>
          </FormGroup>
          <Note>Left empty, the rate is basic over 30, and gratuity and provident fund come from the records.</Note>
          <FormGroup n={3} title="Anything else">
            <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {f.others.map((o, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 150px 150px 70px', gap: 8, alignItems: 'center' }}>
                  <input value={o.name} maxLength={60} placeholder="For example: notice pay" onChange={e => other(i, { name: e.target.value })} style={inputCss} />
                  <StyledSelect value={o.kind} onChange={kind => kind && other(i, { kind })} options={[{ value: 'earning', label: 'Pay' }, { value: 'deduction', label: 'Take off' }]} />
                  <Money value={o.amount} onChange={v => other(i, { amount: v })} />
                  <button type="button" onClick={() => set({ others: f.others.filter((_, j) => j !== i) })} style={{ border: 'none', background: 'none', color: '#B91C1C', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Remove</button>
                </div>
              ))}
              <div><Btn icon={ICON.plus} style={{ padding: '5px 11px' }} onClick={() => set({ others: [...f.others, { name: '', kind: 'earning', amount: '' }] })}>Add a line</Btn></div>
            </div>
          </FormGroup>
        </div>
        <div style={{ flex: '1 1 360px', ...card, boxShadow: 'none', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: NAVY }}>Settlement{w ? ` of ${w.person.name}` : ''}</h4>
          {error ? <div role="alert" style={{ fontSize: 12.5, fontWeight: 600, color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '8px 11px' }}>{error}</div> : w ? <Statement w={w} /> : <Note>Pick who is leaving and their last day.</Note>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><Btn onClick={onBack}>Cancel</Btn><Btn kind="teal" icon={ICON.check} disabled={!w || saving} onClick={save}>{saving ? 'Saving…' : 'Save for approval'}</Btn></div>
        </div>
      </div>
    </Panel>
  )
}

function SettlementDetail({ row: r, canApprove, flash, onBack, onEdit, onDelete, onChanged, onVoucher }) {
  const banks = useBanks(), paper = usePaperActions(() => flash('Email sent.'))
  const [ask, setAsk] = useState(null), [pay, setPay] = useState(null), [journal, setJournal] = useState(null), [busy, setBusy] = useState(false)
  const w = r.data
  useEffect(() => { if (r.status === 'draft') post('/payroll/settlements/preview', r.inputs).then(x => setJournal(x.journal)).catch(() => setJournal(null)) }, [r.id, r.status]) // eslint-disable-line
  const act = async (path, done) => { await post(`/payroll/settlements/${r.id}/${path}`); setAsk(null); await onChanged(); flash(done) }
  const Entry = ({ id, number }) => <button type="button" onClick={() => onVoucher(id)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: TEAL, fontWeight: 800, fontSize: 13 }}>{number}</button>
  return (
    <Panel title="Final Settlement" chip={r.name} onClose={onBack} home={false}
      right={<div style={{ display: 'flex', gap: 8 }}>
        <Btn icon={ICON.download} style={HEAD_BTN} onClick={() => buildPdf(settlementPaper(w))}>PDF</Btn>
        <Btn icon={ICON.send} style={HEAD_BTN} onClick={() => { const p = settlementPaper(w); paper.emailPaper({ ...p, party: { ...p.party, email: r.email } }) }}>Email</Btn>
      </div>}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 480px', minWidth: 0 }}><Statement w={w} /></div>
        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ ...card, boxShadow: 'none', padding: 16, display: 'flex', flexDirection: 'column', gap: 9, fontSize: 13, color: NAVY }}>
            <div><Chip tone={STATE[r.status][1]}>{STATE[r.status][0]}</Chip></div>
            <div>Last day <strong>{shortDate(r.lastDay)}</strong>{w.person.joined && <>, joined <strong>{shortDate(w.person.joined)}</strong></>}</div>
            <div>Prepared by <strong>{r.createdBy ?? ''}</strong>{r.approvedBy && <>, approved by <strong>{r.approvedBy}</strong></>}</div>
            {r.voucherId && <div>Entry <Entry id={r.voucherId} number={r.voucherNumber} /></div>}
            {r.paymentVoucherId && <div>Paid with <Entry id={r.paymentVoucherId} number={r.paymentNumber} /></div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
              {r.status === 'draft' && canApprove && <Btn kind="green" icon={ICON.check} onClick={() => setAsk('approve')}>Approve</Btn>}
              {r.status === 'draft' && <Btn onClick={onEdit}>Edit</Btn>}
              {r.status === 'draft' && <Btn kind="red" onClick={onDelete}>Delete</Btn>}
              {r.status === 'approved' && r.net > 0 && <Btn kind="teal" icon={ICON.cash} onClick={() => setPay({ ...NO_PAY, date: todayPk() })}>Pay {whole(r.net)}</Btn>}
              {r.status === 'approved' && canApprove && <Btn kind="red" icon={ICON.undo} onClick={() => setAsk('undo')}>Undo approval</Btn>}
              {r.status === 'paid' && <Btn kind="red" icon={ICON.undo} onClick={() => setAsk('undo-payment')}>Undo payment</Btn>}
            </div>
            {r.status === 'draft' && !canApprove && <Note>A director or admin approves it. Nothing is posted until then.</Note>}
          </div>
          {r.status === 'draft' && journal && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5, fontWeight: 800, color: NAVY }}>Entry posted on approval</h4>
              <MiniTable heads={['Account', 'Debit', 'Credit']}>
                {journal.map((l, i) => <tr key={i}><td style={td({ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' })} title={l.description}>{l.accountName}</td><td style={td({ textAlign: 'right' })}>{money(l.debit)}</td><td style={td({ textAlign: 'right' })}>{money(l.credit)}</td></tr>)}
              </MiniTable>
            </div>
          )}
        </div>
      </div>
      {ask === 'approve' && (
        <DeleteConfirm green eyebrow="FINAL SETTLEMENT" title="Approve settlement" name={r.name} confirmLabel="Approve and post" busyLabel="Posting" onClose={() => setAsk(null)} onConfirm={() => act('approve', 'Approved. The entry is in Accounting.')}>
          {whole(r.net)} becomes payable to {r.name}. Their loans are taken back as shown, and payroll leaves them off from {monthLabel(r.month)}.
        </DeleteConfirm>
      )}
      {ask === 'undo' && (
        <DeleteConfirm eyebrow="FINAL SETTLEMENT" title="Undo approval" name={r.name} confirmLabel="Undo approval" busyLabel="Undoing" onClose={() => setAsk(null)} onConfirm={() => act('undo', 'Undone. It waits for approval again.')}>
          Entry <strong style={{ color: '#B91C1C' }}>{r.voucherNumber}</strong> goes out of the books, the loans are owed again and {r.name} is back on payroll.
        </DeleteConfirm>
      )}
      {ask === 'undo-payment' && (
        <DeleteConfirm eyebrow="FINAL SETTLEMENT" title="Undo payment" name={r.name} confirmLabel="Undo payment" busyLabel="Undoing" onClose={() => setAsk(null)} onConfirm={() => act('undo-payment', 'Payment undone.')}>
          Payment <strong style={{ color: '#B91C1C' }}>{r.paymentNumber}</strong> goes out of the books and {whole(r.net)} is owed again.
        </DeleteConfirm>
      )}
      {pay && (
        <DialogShell width={620}>
          <DialogHead color={TEAL} eyebrow="FINAL SETTLEMENT" title="Pay Settlement" sub={`${r.name}, ${whole(r.net)}`} onClose={() => setPay(null)} />
          <div style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <PayFields value={pay} onChange={setPay} banks={banks} />
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Btn onClick={() => setPay(null)}>Cancel</Btn>
              <Btn kind="teal" icon={ICON.check} disabled={busy || !pay.paymentAccountId} onClick={async () => {
                setBusy(true)
                try { const v = await post(`/payroll/settlements/${r.id}/pay`, pay); setPay(null); await onChanged(); flash(`Paid with ${v.voucherNumber}.`) } catch (e) { flash(errText(e), false) } finally { setBusy(false) }
              }}>{busy ? 'Saving…' : `Pay ${whole(r.net)}`}</Btn>
            </div>
          </div>
        </DialogShell>
      )}
      {paper.popups}
    </Panel>
  )
}
