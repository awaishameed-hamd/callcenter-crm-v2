// @ts-nocheck
'use client'

// Record Transaction: vouchers (cash/bank payments and receipts, journals) with their line-item grids.

import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import api from './accApi'
import DateInput from '@/components/ui/DateInput'
import StyledSelect from '@/components/ui/StyledSelect'
import { HEAD_BTN } from '@/components/ui/PageChrome'
import { P, today, fmt, Btn, TableSelect, MoneyInput } from './shared'
import { Panel, Field, Actions, PartyModal, inputStyle, labelStyle, post, errText } from './arShared'
import { useAuth } from '@/contexts/AuthContext'
import { RecordScreen } from './arPanels'
import { ColumnGrip } from '@/components/ui/useColumnWidths'
import ReceiptThumb, { receiptFrom, RECEIPT_PREFIX } from '@/components/inbox/ReceiptThumb'
import AttachBox, { attachments } from './AttachBox'
import { useKept } from '@/lib/drill'
import { AssetPanel, assetLines, assetProblem, assetsPayload } from './AssetPanel'
import { useAccSettings, useCurrencies } from './arShared'
import { HistoryButton } from './AuditTab'
import { useTaxCodes, isWht, AmountsAre, taxFigures, TaxSums } from './TaxTab'
import { useTaxPaid, TaxPaidBox } from './TaxPaidBox'
import { useWithholding, WithholdBox, picksOf } from './WithholdBox'
import { RepeatBox, NO_REPEAT, repeatBody } from './papers'
// ══════════════════════════════════════════════════════════════════════════════
// MODULE 2: RECORD TRANSACTIONS
// ══════════════════════════════════════════════════════════════════════════════

const LINE = () => ({ account_id: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '', service_id: '', amount: '', is_billable: false })
const JV   = () => ({ account_id: '', debit: '', credit: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '' })
const num  = (v) => parseFloat(v) || 0
const amt  = (v) => (num(v) ? num(v).toFixed(2) : '')
const MONEY_IN = ['cash_receipt', 'bank_receipt', 'invoice']

/**
 * The lines when the voucher type changes (user, 2026-12-09): nothing typed is lost. Payment and
 * receipt types share the same lines; to a journal the lines go on one side and the payment account
 * on the other; from a journal the lines of one side come back, and a single line on the other side
 * becomes the payment account.
 */
function carry(from, to, s) {
  if ((from === 'journal') === (to === 'journal')) return s
  const moneyIn = MONEY_IN.includes(to === 'journal' ? from : to)
  if (to === 'journal') {
    const filled = s.lines.filter(l => l.account_id || num(l.amount))
    const total = filled.reduce((t, l) => t + num(l.amount), 0)
    const rest = filled.map(({ amount, is_billable, tax_code_id, ...l }) => ({ ...JV(), ...l, ...(moneyIn ? { credit: amt(amount) } : { debit: amt(amount) }) }))
    const pay = { ...JV(), account_id: s.paymentAccId ?? '', ...(moneyIn ? { debit: amt(total) } : { credit: amt(total) }) }
    const jv = moneyIn ? [pay, ...rest] : [...rest, pay]
    return { ...s, jvLines: jv.length > 1 ? jv : [...jv, JV()] }
  }
  const side = s.jvLines.filter(l => num(moneyIn ? l.credit : l.debit) > 0)
  const other = s.jvLines.filter(l => num(moneyIn ? l.debit : l.credit) > 0)
  const lines = side.map(({ debit, credit, ...l }) => ({ ...LINE(), ...l, amount: amt(moneyIn ? credit : debit) }))
  return { ...s, lines: lines.length ? lines : [LINE()], paymentAccId: other.length === 1 ? other[0].account_id : s.paymentAccId }
}

/** A payroll payment as this form (user, 2026-12-14): the salaries come off the payroll GL, on the debit side. */
function fromPayroll(p) {
  const description = p.description ?? `Salaries for ${p.label}`
  return {
    type: 'bank_payment', paymentAccId: '',
    lines: [{ ...LINE(), account_id: p.glId, amount: amt(p.amount), description }],
    jvLines: [{ ...JV(), account_id: p.glId, debit: amt(p.amount), description }, JV()],
  }
}

/**
 * The employees a salary payment pays (user, 2026-12-14). Shown under Record Transaction when a line is on the
 * payroll GL: tick someone and what they are owed fills in; change it for a part payment. The entry saves only
 * when these add up to what it takes off the GL.
 */
function SalaryPeople({ link, owed, month, setMonth, paid, setPaid, onGl, glName, first, rowMonth, setRowMonth, owedBy }) {
  const perRow = link.kind !== 'salary'   // a column (an advance): each person's month follows the one above, and can be changed
  const [q, setQ] = useKept('txq', '')
  const people = owed?.people ?? []
  // An opened entry lists the people it paid at the top, the rest in staff order (user, 2026-12-16)
  const pin = new Set(first ?? [])
  const shown = (q.trim() ? people.filter(p => `${p.user_code} ${p.name} ${p.department ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : people)
    .slice().sort((a, b) => Number(pin.has(b.user_id)) - Number(pin.has(a.user_id)))
  const total = Object.values(paid).reduce((s, v) => s + (parseFloat(v) || 0), 0)
  const match = Object.keys(paid).length > 0 && total > 0 && Math.abs(total - onGl) < 0.01
  const months = Array.from({ length: 13 }, (_, i) => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1 - i)
    return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }) }
  })
  // Ticking fills in what they are owed (salary), or what the entry still has to cover (an advance or other column)
  const left = Math.round((onGl - total) * 100) / 100
  const tick = (p) => setPaid(x => {
    const n = { ...x }
    if (p.user_id in n) delete n[p.user_id]
    else n[p.user_id] = link.kind === 'salary' ? String(p.balance) : left > 0 ? String(left) : ''
    return n
  })
  const th = 'px-3 py-2 font-bold text-gray-900'
  return (
    <div className="mt-4 rounded-xl border overflow-hidden" style={{ borderColor: P.border, background: '#fff' }}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <p className="text-xs font-bold tracking-wide" style={{ color: P.navyGr }}>{link.kind === 'salary' ? 'EMPLOYEES PAID' : `${link.name.toUpperCase()}: EMPLOYEES`}</p>
        <div style={{ width: 190 }}><StyledSelect value={month} onChange={setMonth} options={months} /></div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or ID"
          className="px-3 text-xs rounded-lg border outline-none" style={{ borderColor: P.border, height: 36, width: 200 }} />
        <span className="ml-auto text-xs font-bold" style={{ color: match ? P.tealGr : P.red }}>
          {match ? '✓ ' : ''}Employees {fmt(total)} of {fmt(onGl)} on {glName}{match ? '' : ', they must match'}
        </span>
      </div>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        <table className="w-full text-xs">
          <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
            <tr style={{ background: '#F2AC18' }}>
              <th className={th + ' text-center'} style={{ width: 44 }}></th>
              <th className={th + ' text-center'} style={{ width: 90 }}>ID</th>
              <th className={th + ' text-center'}>Name</th>
              <th className={th + ' text-center'}>Department</th>
              {perRow && <th className={th + ' text-center'} style={{ width: 160 }}>Month</th>}
              <th className={th + ' text-center'} style={{ width: 140 }}>Payable (PKR)</th>
              <th className={th + ' text-center'} style={{ width: 150 }}>Amount (PKR)</th>
            </tr>
          </thead>
          <tbody>
            {!owed && <tr><td colSpan={perRow ? 7 : 6} className="px-3 py-5 text-center" style={{ color: P.muted }}>Loading…</td></tr>}
            {owed && shown.length === 0 && <tr><td colSpan={perRow ? 7 : 6} className="px-3 py-5 text-center" style={{ color: P.muted }}>{people.length ? 'No one matches the search.' : link.kind === 'salary' ? `No salary left to pay for ${owed.label}.` : `No one is on the ${owed.label} payroll.`}</td></tr>}
            {shown.map(p => {
              const on = p.user_id in paid
              const m = (perRow && rowMonth[p.user_id]) || month
              const bal = m === month ? p.balance : owedBy[m]?.people?.find(x => x.user_id === p.user_id)?.balance
              return (
                <tr key={p.user_id} className="border-t cursor-pointer" style={{ borderColor: P.border, background: on ? '#E0F2F4' : undefined }} onClick={() => tick(p)}>
                  <td className="px-3 py-[7px] text-center"><input type="checkbox" readOnly checked={on} /></td>
                  <td className="px-3 py-[7px] text-center">{p.user_code}</td>
                  <td className="px-3 py-[7px] font-bold" style={{ color: P.navyGr }}>{p.name}</td>
                  <td className="px-3 py-[7px]">{p.department ?? ''}</td>
                  {perRow && <td className="px-3 py-[5px]" onClick={e => e.stopPropagation()}>
                    {on && <StyledSelect compact value={m} options={months}
                      onChange={v => setRowMonth(x => { const n = { ...x }; if (v === month) delete n[p.user_id]; else n[p.user_id] = v; return n })} />}
                  </td>}
                  <td className="px-3 py-[7px] text-right">{bal == null ? '…' : fmt(bal)}</td>
                  <td className="px-3 py-[5px]" onClick={e => e.stopPropagation()}>
                    <MoneyInput value={paid[p.user_id] ?? ''} placeholder="0.00"
                      onChange={v => setPaid(x => ({ ...x, [p.user_id]: v }))}
                      className="w-full px-2 rounded border text-xs outline-none text-right" style={{ borderColor: P.border, height: 26 }} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * The staff a WhatsApp entry is for, as { user_id: amount }: who the AI named, else the payee when that is one of
 * them by name. One person takes the whole amount; several get what each is owed when that adds up to it (a salary
 * payment), else the AI's split when it adds up, else an equal share.
 */
export function staffFromAi(item, people, total) {
  const byCode = new Map(people.map(p => [String(p.user_code).toUpperCase(), p]))
  let picked = (item.ai?.people ?? []).map(x => ({ p: byCode.get(String(x?.code ?? '').toUpperCase()), amount: Number(x?.amount) || 0 })).filter(x => x.p)
  picked = picked.filter((x, i) => picked.findIndex(y => y.p === x.p) === i)
  if (!picked.length && item.payee) {
    const payee = item.payee.trim().toLowerCase()
    const same = people.filter(p => p.name.toLowerCase() === payee)
    if (same.length === 1) picked = [{ p: same[0], amount: total }]
  }
  if (!picked.length) return {}
  const sum = picked.reduce((s, x) => s + x.amount, 0)
  const owed = picked.reduce((s, x) => s + (Number(x.p.balance) || 0), 0)
  if (picked.length > 1 && Math.abs(owed - total) < 0.01) {
    picked = picked.map(x => ({ ...x, amount: Number(x.p.balance) }))
  } else if (picked.length === 1 || Math.abs(sum - total) > 0.009 || picked.some(x => x.amount <= 0)) {
    const each = Math.floor(total / picked.length * 100) / 100
    picked = picked.map((x, i) => ({ ...x, amount: i === picked.length - 1 ? Math.round((total - each * (picked.length - 1)) * 100) / 100 : each }))
  }
  return Object.fromEntries(picked.map(x => [x.p.user_id, String(x.amount)]))
}

/** A WhatsApp Inbox item as this form: the voucher type it would make, its lines and payee (user, 2026-12-09). */
function fromInbox(item) {
  const TYPE = { CPV: 'cash_payment', BPV: 'bank_payment', CRV: 'cash_receipt', BRV: 'bank_receipt', JV: 'journal', TRF: 'transfer' }
  const receipt = item.direction === 'receipt', journal = item.direction === 'journal'
  const type = TYPE[item.voucherType] ?? (journal ? 'journal' : item.direction === 'transfer' ? 'transfer' : receipt ? 'bank_receipt' : 'bank_payment')
  const party = item.partyId ?? ''
  const jv = item.lines.map(l => ({ ...JV(), account_id: l.accountId ?? '', debit: amt(l.debit), credit: amt(l.credit), description: l.description ?? '', party_id: party }))
  const lines = item.lines.map(l => ({ ...LINE(), account_id: l.accountId ?? '', amount: amt(l.amount), description: l.description ?? '', party_id: party }))
  const s = {
    paymentAccId: item.paymentAccountId ?? '',
    jvLines: journal ? [...jv, JV(), JV()].slice(0, Math.max(2, jv.length)) : [JV(), JV()],
    lines: !journal && lines.length ? lines : [LINE()],
  }
  return { type, ...carry(journal ? 'journal' : receipt ? 'bank_receipt' : 'bank_payment', type, s) }
}

/** The vouchers this form makes, by their type. */
export const FORM_OF = { CPV: 'cash_payment', BPV: 'bank_payment', CRV: 'cash_receipt', BRV: 'bank_receipt', JV: 'journal', INV: 'invoice', TRF: 'transfer' }

/**
 * A posted voucher back in this form, to be edited (user, 2026-12-11). The lines are the side that is not
 * the payment account (or Receivable): a payment's debits, a receipt's or invoice's credits; a receipt's
 * other debit is its cash back. Amounts in the voucher's own currency.
 */
function fromVoucher(v) {
  const type = FORM_OF[v.voucherType]
  const pkr = v.currency === 'PKR'
  const dr = (l) => num(pkr ? l.debitPkr : l.foreignDebit), cr = (l) => num(pkr ? l.creditPkr : l.foreignCredit)
  const dims = (l) => ({ description: l.description ?? '', cost_centre_id: l.costCentreId ?? '', project_id: l.projectId ?? '', location_id: l.locationId ?? '', party_id: l.partyId ?? '', service_id: l.serviceId ?? '' })
  const moneyIn = MONEY_IN.includes(type)
  // A line on a fixed asset keeps its asset, so the entry saves again as it was
  const fa = (l, amount) => (l.assetId ? { assets: [{ action: l.assetEvent === 'reduction' ? 'reduce' : 'add', amount, asset_id: l.assetId }], assets_for: l.accountId } : {})
  const entered = (l) => (moneyIn ? cr(l) : dr(l)) + (v.amountsAre === 'inclusive' && num(l.taxAmount) > 0 ? num(l.taxAmount) : 0)
  const lines = v.lines.filter(l => !l.isTax && (moneyIn ? cr(l) : dr(l)) > 0)
    .map(l => ({ ...LINE(), ...dims(l), account_id: l.accountId, amount: amt(entered(l)), is_billable: !!l.isBillable, tax_code_id: l.taxCodeId ?? '', ...fa(l, amt(moneyIn ? cr(l) : dr(l))) }))
  const back = moneyIn && type !== 'invoice' ? v.lines.find(l => !l.isTax && dr(l) > 0 && l.accountId !== v.paymentAccountId) : null
  return {
    type, paymentAccId: v.paymentAccountId ?? '',
    lines: type !== 'journal' && lines.length ? lines : [LINE()],
    jvLines: type === 'journal' ? v.lines.map(l => ({ ...JV(), ...dims(l), account_id: l.accountId, debit: amt(dr(l)), credit: amt(cr(l)), ...fa(l, amt(dr(l) || cr(l))) })) : [JV(), JV()],
    date: String(v.date).slice(0, 10), memo: v.memo ?? '', currency: v.currency, exchangeRate: String(num(v.exchangeRate) || 1),
    partyId: v.partyId ?? '', paymentMethod: v.paymentMethod ?? 'bank_transfer', reference: v.referenceNumber ?? '',
    cashBackAccId: back?.accountId ?? '', cashBackAmount: back ? amt(dr(back)) : '',
    amountsAre: v.amountsAre && v.amountsAre !== 'none' ? v.amountsAre : 'exclusive',
    withheld: picksOf(v.withholdings ?? [], num(v.exchangeRate)),
  }
}

export function useAccounts() {
  const [accounts, setAccounts] = useState([])
  useEffect(() => {
    api.get('/accounting/accounts', { params: { posting_only: 1, active: 1 } }).then(r => setAccounts(r.data.data))
  }, [])
  return accounts
}

const LISTS_CHANGED = 'accounting-lists'   // sent after Add new, so every list on screen reads itself again
function useListsChanged() {
  const [n, setN] = useState(0)
  useEffect(() => { const f = () => setN(x => x + 1); window.addEventListener(LISTS_CHANGED, f); return () => window.removeEventListener(LISTS_CHANGED, f) }, [])
  return n
}

export function useParties(type = '') {
  const [parties, setParties] = useState([]), changed = useListsChanged()
  useEffect(() => {
    api.get('/accounting/parties', { params: { type, active: 1 } }).then(r => setParties(r.data.data))
  }, [type, changed])
  return parties
}

/**
 * Who an entry can name (user, 2026-12-25): vendors, employees and customers, `first` on top. Employees are the staff in My Team;
 * one is made a payee the first time they are picked, so tax withheld from them is kept against their name and CNIC.
 */
function usePayees(first) {
  const parties = useParties(), changed = useListsChanged(), [staff, setStaff] = useState([])
  useEffect(() => { api.get('/accounting/payees/staff').then(r => setStaff(r.data.data)).catch(() => {}) }, [changed])
  const of = (group, types) => parties.filter(p => types.includes(p.type)).map(p => ({ id: String(p.id), name: p.name, group }))
  const vendors = of('Vendors', ['supplier', 'both']), customers = of('Customers', ['customer'])
  const people = [...of('Employees', ['employee']), ...staff.filter(u => !u.party_id).map(u => ({ id: `staff:${u.user_id}`, name: u.name, group: 'Employees' }))].sort((a, b) => a.name.localeCompare(b.name))
  return first === 'customer' ? [...customers, ...vendors, ...people] : [...vendors, ...people, ...customers]
}
/** The payee box of a line. */
function PayeeSelect({ value, onChange, parties, onAdd = null, placeholder = 'Select' }) {
  const pick = async (v) => {
    if (!v.startsWith('staff:')) return onChange(v)
    try {
      const r = await api.post('/accounting/payees/staff', { user_id: v.slice(6) })
      onChange(String(r.data.data.id)); window.dispatchEvent(new Event(LISTS_CHANGED))
    } catch { onChange('') }
  }
  return <TableSelect value={value ?? ''} onChange={pick} onAdd={onAdd} placeholder={placeholder} options={parties.map(p => ({ value: String(p.id), label: p.name, group: p.group }))} />
}

export function useDimension(endpoint) {
  const [items, setItems] = useState([]), changed = useListsChanged()
  useEffect(() => {
    api.get(endpoint)
      .then(r => setItems((r.data.data ?? r.data).filter(x => x.is_active !== false)))
      .catch(() => {})
  }, [endpoint, changed]) // eslint-disable-line
  return items
}

function LiveBalance({ accountId }) {
  const [bal, setBal] = useState(null)
  useEffect(() => {
    if (!accountId) { setBal(null); return }
    api.get(`/accounting/accounts/${accountId}/balance`).then(r => setBal(r.data))
  }, [accountId])
  const text = bal ? fmt(bal.balance) : ''   // the amount alone (user, 2026-12-09)
  return (
    <div style={{ ...inputStyle, minHeight: 34, background: '#FFFFFF', color: '#132E57', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
      {text}
    </div>
  )
}


const NEW = {
  costCentre: { field: 'cost_centre_id', path: 'cost-centres', title: 'Cost Centre', name: 'e.g. Marketing' },
  project:    { field: 'project_id',     path: 'projects',     title: 'Project',     name: 'e.g. Website Redesign' },
  location:   { field: 'location_id',    path: 'locations',    title: 'Location',    name: 'e.g. Lahore Branch' },
  service:    { field: 'service_id',     path: 'services',     title: 'Service',     name: 'e.g. Medicare transfers' },
  party:      { field: 'party_id' },
}

/** The short form behind Add new: the name alone, the code is made on saving. The other details are on the list's own page. */
function NewDimension({ kind, name: typed, onClose, onSaved }) {
  const K = NEW[kind]
  const [name, setName] = useState(typed)
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  async function save() {
    if (!name.trim()) { setError('Enter a name.'); return }
    setSaving(true); setError('')
    try { onSaved(await post(`/accounting/dimensions/${K.path}`, { name: name.trim(), ...(kind === 'project' ? { status: 'active' } : {}) })) }
    catch (e) { setError(errText(e, 'Could not save.')); setSaving(false) }
  }
  const onKeyDown = (e) => { if (e.key === 'Enter' && !saving) { e.preventDefault(); save() } }
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 50, overflowY: 'auto' }}>
      <div style={{ width: '100%', maxWidth: 460, margin: '0 16px 32px' }}>
        <Panel title={`New ${K.title}`} onClose={onClose} home={false}>
          <Field label="Name" required><input value={name} onChange={e => setName(e.target.value)} onKeyDown={onKeyDown} placeholder={K.name} maxLength={255} style={inputStyle} autoFocus /></Field>
          <Actions onClose={onClose} onSave={save} saving={saving} label={`Add ${K.title.toLowerCase()}`} error={error} />
        </Panel>
      </div>
    </div>
  )
}

/** Add new at the bottom of a line's list (user, 2026-12-18): saves it, refreshes the lists and picks it on that line. */
function useAddNew(setLine, payeeSide) {
  const [adding, setAdding] = useState(null)   // { i, kind, name }
  const onClose = () => setAdding(null)
  const onSaved = (row) => { window.dispatchEvent(new Event(LISTS_CHANGED)); setLine(adding.i, NEW[adding.kind].field, String(row.id)); onClose() }
  return {
    open: (i, kind, name) => setAdding({ i, kind, name }),
    // Outside the voucher's own form, so its buttons never send that one
    popup: adding && createPortal(adding.kind === 'party'
      ? <PartyModal side={payeeSide} name={adding.name} onClose={onClose} onSaved={onSaved} />
      : <NewDimension kind={adding.kind} name={adding.name} onClose={onClose} onSaved={onSaved} />, document.body),
  }
}

const LINE_COLS = [['costCentre', 'Cost Centre'], ['project', 'Project'], ['location', 'Location'], ['payee', 'Payee']]
/**
 * Which optional columns the line grids show, the same on every entry screen. One hidden stays hidden until it is
 * shown again, after signing out and in too (user, 2026-12-19); each person has their own choice, kept in the browser.
 */
export function useLineCols() {
  const { user } = useAuth()
  const key = `acc-line-cols:${user?.id}`
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? [] } catch { return [] } })
  const toggle = (k) => {
    const h = hidden.includes(k) ? hidden.filter(x => x !== k) : [...hidden, k]
    setHidden(h); try { localStorage.setItem(key, JSON.stringify(h)) } catch { /* storage blocked: not kept */ }
  }
  // Accounting Settings (user, 2026-12-23): a dimension switched off for the company shows on no entry at all
  const s = useAccSettings()
  const off = [s?.useCostCentres === false && 'costCentre', s?.useProjects === false && 'project', s?.useLocations === false && 'location'].filter(Boolean)
  return [{ ...Object.fromEntries(LINE_COLS.map(([k]) => [k, !hidden.includes(k) && !off.includes(k)])), _off: off }, toggle]
}

const LINE_WIDTHS = { n: 28, code: 100, account: 169, service: 130, debit: 130, credit: 130, costCentre: 120, project: 120, location: 120, payee: 120, amount: 130, tax: 170, billable: 56, x: 24 }
/**
 * The line grids' headings, dragged wider or narrower at their edges (user, 2026-12-19). Widths are kept by column name,
 * so hiding one never moves another's, per person like the hidden columns, and are the same on every entry screen.
 * Description always takes the room that is left: a heading before it trades with it, one after it trades with its neighbour.
 */
function useLineHead(list) {
  const { user } = useAuth(), store = `acc-line-widths:${user?.id}`
  const [saved, setSaved] = useState(() => { try { return JSON.parse(localStorage.getItem(store)) ?? {} } catch { return {} } })
  const shown = list.filter(Boolean), keys = shown.map(([k]) => k), fill = keys.indexOf('description')
  const w = (k) => saved[k] ?? LINE_WIDTHS[k]
  const start = (i, e) => {
    e.preventDefault()
    const left = i === fill ? null : keys[i], right = i < fill ? null : keys[i + 1], x0 = e.clientX, l0 = w(left), r0 = w(right)
    let next = saved
    const move = (ev) => {
      let d = ev.clientX - x0
      if (left) d = Math.max(d, 50 - l0)
      if (right) d = Math.min(d, r0 - 50)
      next = { ...saved, ...(left && { [left]: l0 + d }), ...(right && { [right]: r0 - d }) }
      setSaved(next)
    }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      try { localStorage.setItem(store, JSON.stringify(next)) } catch { /* storage blocked: not kept */ }
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  return {
    afterAmount: keys.slice(keys.indexOf('amount') + 1).reduce((s, k) => s + w(k), 0),
    minWidth: keys.reduce((s, k) => s + (w(k) ?? 120), 0),   // 120: the least Description gets
    head: <>
      <colgroup>{keys.map(k => <col key={k} style={{ width: w(k) }} />)}</colgroup>
      <thead>
        <tr style={{ background: '#F2AC18' }}>
          {shown.map(([k, label], i) => (
            <th key={k} className="px-2 py-2 text-center font-bold text-gray-900" style={{ position: 'relative', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', userSelect: 'none' }}>
              {label}{i > 0 && i < keys.length - 2 && <ColumnGrip onMouseDown={e => start(i, e)} />}
            </th>
          ))}
        </tr>
      </thead>
    </>,
  }
}

/** The Columns button over a line grid. */
export function ColumnsButton({ cols, toggle }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-all"
        style={{ borderColor: P.border, background: P.white, color: P.text }}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} style={{ width: 12, height: 12 }}>
          <rect x="1" y="1" width="4" height="14" rx="1"/><rect x="6" y="1" width="4" height="14" rx="1"/><rect x="11" y="1" width="4" height="14" rx="1"/>
        </svg>
        Columns
        <svg viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth={2} style={{ width: 8, height: 8 }}>
          <path strokeLinecap="round" strokeLinejoin="round" d={open ? 'M1 5l4-4 4 4' : 'M1 1l4 4 4-4'} />
        </svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-50 bg-white rounded-xl border shadow-2xl py-2 min-w-[160px]"
            style={{ borderColor: P.border }}>
            <p className="px-3 py-1 text-xs font-black uppercase tracking-wider mb-1"
              style={{ color: P.muted, fontFamily: "'Aptos', sans-serif" }}>Toggle Columns</p>
            {LINE_COLS.filter(([k]) => !cols._off?.includes(k)).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-teal-50 transition-colors">
                <input type="checkbox" checked={cols[k]} onChange={() => toggle(k)} className="rounded"
                  style={{ accentColor: P.tealGr, width: 14, height: 14 }} />
                <span className="text-xs font-medium" style={{ color: P.text }}>{label}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** The voucher pills on one line; arrows at the end move it left and right when they do not all fit (user, 2026-12-19). */
function PillRow({ items, value, onPick }) {
  const row = useRef(null)
  const [more, setMore] = useState({ left: false, right: false })
  const look = () => { const e = row.current; if (e) setMore({ left: e.scrollLeft > 1, right: e.scrollLeft + e.clientWidth < e.scrollWidth - 1 }) }
  const centre = () => {   // the picked pill is always in sight, also when a receipt loading beside it narrows the row
    const e = row.current, b = e?.querySelector('[data-on="1"]')
    if (b) e.scrollTo({ left: b.offsetLeft - (e.clientWidth - b.offsetWidth) / 2 })
    look()
  }
  useEffect(() => { const o = new ResizeObserver(centre); o.observe(row.current); return () => o.disconnect() }, [])
  useEffect(centre, [value])
  const arrow = (side, d) => (
    <button type="button" disabled={!more[side]} aria-label={`More types on the ${side}`} onClick={() => row.current.scrollBy({ left: side === 'left' ? -260 : 260, behavior: 'smooth' })}
      style={{ width: 28, height: 28, flexShrink: 0, borderRadius: 30, background: '#fff', color: P.navyGr, border: '1px solid #DCE2EA', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: more[side] ? 'pointer' : 'default', opacity: more[side] ? 1 : 0.35 }}>
      <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.8} style={{ width: 11, height: 11 }}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
    </button>
  )
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      {(more.left || more.right) && arrow('left', 'M6.5 1.5L3 5l3.5 3.5')}
      <div ref={row} onScroll={look} style={{ position: 'relative', display: 'flex', gap: 8, flex: '1 1 auto', minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none' }}>
        {items.map(f => (
          <button key={f.key} type="button" data-on={f.key === value ? 1 : 0} onClick={() => f.key !== value && onPick(f.key)}
            className="px-3.5 py-1.5 text-xs font-bold transition-all"
            style={{ borderRadius: 30, flexShrink: 0, whiteSpace: 'nowrap', ...(f.key === value
              ? { background: P.navyGr, color: '#fff', border: '1px solid ' + P.navyGr }
              : { background: '#fff', color: P.navyGr, border: '1px solid #DCE2EA' }) }}>
            {f.label}
          </button>
        ))}
      </div>
      {(more.left || more.right) && arrow('right', 'M3.5 1.5L7 5l-3.5 3.5')}
    </div>
  )
}

/** The line grid of Record Transaction, the invoice and the bill. `showService`: the service sold, on money-in lines (user, 2026-12-17). */
export function LineItemsTable({ lines, setLines, accounts, parties = [], costCentres = [], projects = [], locations = [], services = [], showCostCentre = true, showProject = true, showLocation = true, showPayee = true, showService = false, showBillable = true, amountLabel = 'Amount (PKR)', payeeSide = 'vendor', taxCodes = null }) {
  const addLine    = () => setLines(p => [...p, { account_id: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '', amount: '', is_billable: false }])
  const removeLine = (i) => setLines(p => p.filter((_, x) => x !== i))
  const setLine    = (i, k, v) => setLines(p => p.map((l, x) => x === i ? { ...l, [k]: v } : l))
  const total = lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0)

  const pickById = (i, id) => setLine(i, 'account_id', id)
  const addNew = useAddNew(setLine, payeeSide)
  const { head, minWidth, afterAmount } = useLineHead([['n', '#'], ['code', 'Acc Code'], ['account', 'Account Name'], showService && ['service', 'Service'], ['description', 'Description'], showCostCentre && ['costCentre', 'Cost Centre'], showProject && ['project', 'Project'], showLocation && ['location', 'Location'], showPayee && ['payee', 'Payee'], ['amount', amountLabel], taxCodes && ['tax', 'Tax'], showBillable && ['billable', 'Billable'], ['x', '']])
  // The totals under the grid stand below its Amount boxes, also when a column is dragged: they read this off the form around both (9: the cell's padding and the grid's border)
  const grid = useRef(null)
  useEffect(() => { grid.current.parentElement.style.setProperty('--amount-edge', `${afterAmount + 9}px`) }, [afterAmount])

  return (
    <div ref={grid}>
      {addNew.popup}
      <div className="overflow-x-auto rounded-lg border" style={{ borderColor: P.border }}>
        <table className="w-full text-xs" style={{ tableLayout: 'fixed', minWidth }}>
          {head}
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="px-2 py-[7px] text-center" style={{ color: P.muted }}>{i + 1}</td>

                {/* Account Code */}
                <td className="px-2 py-[7px]">
                  <TableSelect
                    value={l.account_id}
                    onChange={v => pickById(i, v)}
                    placeholder="Code"
                    options={accounts.map(a => ({ value: String(a.id), label: a.account_code }))}
                  />
                </td>

                {/* Account Name */}
                <td className="px-2 py-[7px]">
                  <TableSelect
                    value={l.account_id}
                    onChange={v => pickById(i, v)}
                    placeholder="Account Name"
                    options={accounts.map(a => ({ value: String(a.id), label: a.account_name }))}
                  />
                </td>

                {showService && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.service_id ?? ''} onChange={v => setLine(i, 'service_id', v)} onAdd={name => addNew.open(i, 'service', name)}
                      placeholder="Select" options={services.map(s => ({ value: String(s.id), label: s.name }))} />
                  </td>
                )}

                {/* Description */}
                <td className="px-2 py-[7px]">
                  <input value={l.description} onChange={e => setLine(i, 'description', e.target.value)}
                    placeholder="Description…"
                    className="w-full px-2 rounded border text-xs outline-none" style={{ borderColor: P.border, height: 26 }} />
                </td>

                {/* Cost Centre */}
                {showCostCentre && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.cost_centre_id ?? ''} onChange={v => setLine(i, 'cost_centre_id', v)} onAdd={name => addNew.open(i, 'costCentre', name)}
                      placeholder="Select" options={costCentres.map(c => ({ value: String(c.id), label: c.name }))} />
                  </td>
                )}

                {/* Project */}
                {showProject && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.project_id ?? ''} onChange={v => setLine(i, 'project_id', v)} onAdd={name => addNew.open(i, 'project', name)}
                      placeholder="Select" options={projects.map(p => ({ value: String(p.id), label: p.name }))} />
                  </td>
                )}

                {/* Location */}
                {showLocation && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.location_id ?? ''} onChange={v => setLine(i, 'location_id', v)} onAdd={name => addNew.open(i, 'location', name)}
                      placeholder="Select" options={locations.map(x => ({ value: String(x.id), label: x.name }))} />
                  </td>
                )}

                {/* Payee */}
                {showPayee && (
                  <td className="px-2 py-[7px]">
                    <PayeeSelect value={l.party_id} onChange={v => setLine(i, 'party_id', v)} onAdd={name => addNew.open(i, 'party', name)} parties={parties} />
                  </td>
                )}

                {/* Amount */}
                <td className="px-2 py-[7px]">
                  <MoneyInput value={l.amount} onChange={v => setLine(i, 'amount', v)}
                    placeholder="0.00"
                    className="w-full rounded border outline-none text-right"
                    style={{ fontSize: 11, padding: '3px 7px', height: 26, borderColor: P.border, background: P.white, color: P.text }} />
                </td>

                {taxCodes && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.tax_code_id ?? ''} onChange={v => setLine(i, 'tax_code_id', v)} placeholder="No tax"
                      options={taxCodes.map(c => ({ value: c.id, label: c.label }))} />
                  </td>
                )}

                {showBillable && (
                  <td className="px-2 py-[7px] text-center">
                    <input type="checkbox" checked={l.is_billable} onChange={e => setLine(i, 'is_billable', e.target.checked)} />
                  </td>
                )}
                <td className="px-2 py-[7px] text-center">
                  {lines.length > 1 && (
                    <button type="button" onClick={() => removeLine(i)} className="text-red-400 hover:text-red-600 font-bold">×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ background: P.navyGr + '08' }}>
              <td colSpan={4 + (showService?1:0) + (showCostCentre?1:0) + (showProject?1:0) + (showLocation?1:0) + (showPayee?1:0)} className="px-3 py-2">
                <button type="button" onClick={addLine} className="text-xs font-bold" style={{ color: P.tealGr }}>+ Add Line</button>
              </td>
              <td className="px-2 py-[7px]">
                <div className="rounded border font-bold"
                  style={{ fontSize: 11, padding: '3px 7px', height: 26, borderColor: P.border, background: P.white, color: P.navyGr, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                  {fmt(total)}
                </div>
              </td>
              <td colSpan={(showBillable ? 2 : 1) + (taxCodes ? 1 : 0)}></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

function JournalGrid({ lines, setLines, parties = [], costCentres = [], projects = [], locations = [], showCostCentre = true, showProject = true, showLocation = true, showPayee = true }) {
  const all = useAccounts()
  const addLine = () => setLines(p => [...p, { account_id: '', debit: '', credit: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '' }])
  const removeLine = (i) => setLines(p => p.filter((_, x) => x !== i))
  const setLine = (i, k, v) => setLines(p => p.map((l, x) => x === i ? { ...l, [k]: v } : l))

  const totalDebit  = lines.reduce((s, l) => s + (parseFloat(l.debit)  || 0), 0)
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0)
  const balanced    = Math.abs(totalDebit - totalCredit) < 0.01

  const optionalCount = (showCostCentre ? 1 : 0) + (showProject ? 1 : 0) + (showLocation ? 1 : 0) + (showPayee ? 1 : 0)
  const addNew = useAddNew(setLine, 'vendor')
  const { head, minWidth } = useLineHead([['n', '#'], ['code', 'Acc Code'], ['account', 'Account Name'], ['debit', 'Debit (PKR)'], ['credit', 'Credit (PKR)'], ['description', 'Description'], showCostCentre && ['costCentre', 'Cost Centre'], showProject && ['project', 'Project'], showLocation && ['location', 'Location'], showPayee && ['payee', 'Payee'], ['x', '']])

  return (
    <div>
      {addNew.popup}
      <div className="overflow-x-auto rounded-lg border" style={{ borderColor: P.border }}>
        <table className="w-full text-xs" style={{ tableLayout: 'fixed', minWidth }}>
          {head}
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="px-2 py-[7px] text-center" style={{ color: P.muted }}>{i + 1}</td>
                <td className="px-2 py-[7px]">
                  <TableSelect value={l.account_id} onChange={v => setLine(i, 'account_id', v)} placeholder="Code"
                    options={all.map(a => ({ value: String(a.id), label: a.account_code }))} />
                </td>
                <td className="px-2 py-[7px]">
                  <TableSelect value={l.account_id} onChange={v => setLine(i, 'account_id', v)} placeholder="Account Name"
                    options={all.map(a => ({ value: String(a.id), label: a.account_name }))} />
                </td>
                <td className="px-2 py-[7px]">
                  <MoneyInput value={l.debit}
                    onChange={v => setLine(i, 'debit', v)}
                    disabled={!!l.credit} placeholder="0.00"
                    className="w-full px-2 rounded border text-xs outline-none text-right" style={{ borderColor: P.border, height: 26 }} />
                </td>
                <td className="px-2 py-[7px]">
                  <MoneyInput value={l.credit}
                    onChange={v => setLine(i, 'credit', v)}
                    disabled={!!l.debit} placeholder="0.00"
                    className="w-full px-2 rounded border text-xs outline-none text-right" style={{ borderColor: P.border, height: 26 }} />
                </td>
                <td className="px-2 py-[7px]">
                  <input value={l.description} onChange={e => setLine(i, 'description', e.target.value)}
                    placeholder="Description…" className="w-full px-2 rounded border text-xs outline-none" style={{ borderColor: P.border, height: 26 }} />
                </td>
                {showCostCentre && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.cost_centre_id ?? ''} onChange={v => setLine(i, 'cost_centre_id', v)} onAdd={name => addNew.open(i, 'costCentre', name)}
                      placeholder="Select" options={costCentres.map(c => ({ value: String(c.id), label: c.name }))} />
                  </td>
                )}
                {showProject && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.project_id ?? ''} onChange={v => setLine(i, 'project_id', v)} onAdd={name => addNew.open(i, 'project', name)}
                      placeholder="Select" options={projects.map(p => ({ value: String(p.id), label: p.name }))} />
                  </td>
                )}
                {showLocation && (
                  <td className="px-2 py-[7px]">
                    <TableSelect value={l.location_id ?? ''} onChange={v => setLine(i, 'location_id', v)} onAdd={name => addNew.open(i, 'location', name)}
                      placeholder="Select" options={locations.map(x => ({ value: String(x.id), label: x.name }))} />
                  </td>
                )}
                {showPayee && (
                  <td className="px-2 py-[7px]">
                    <PayeeSelect value={l.party_id} onChange={v => setLine(i, 'party_id', v)} onAdd={name => addNew.open(i, 'party', name)} parties={parties} />
                  </td>
                )}
                <td className="px-2 py-[7px] text-center">
                  {lines.length > 2 && <button type="button" onClick={() => removeLine(i)} className="text-red-400 hover:text-red-600 font-bold">×</button>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ background: P.navyGr + '08' }}>
              <td colSpan={3} className="px-3 py-2">
                <button type="button" onClick={addLine} className="text-xs font-bold" style={{ color: P.tealGr }}>+ Add Line</button>
              </td>
              <td className="px-2 py-[7px]">
                <div className="rounded border font-bold"
                  style={{ fontSize: 11, padding: '3px 7px', height: 26, borderColor: P.border, background: P.white, color: P.navyGr, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                  {fmt(totalDebit)}
                </div>
              </td>
              <td className="px-2 py-[7px]">
                <div className="rounded border font-bold"
                  style={{ fontSize: 11, padding: '3px 7px', height: 26, borderColor: P.border, background: P.white, color: P.navyGr, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                  {fmt(totalCredit)}
                </div>
              </td>
              <td colSpan={1 + optionalCount} className="px-3 py-2 text-xs font-bold" style={{ color: balanced ? P.tealGr : P.red }}>
                {balanced ? '✓ Balanced' : `Diff: ${fmt(Math.abs(totalDebit - totalCredit))}`}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

/**
 * `inbox`: a WhatsApp Inbox item to record, prefilled from its suggestion; Save posts it through the
 * inbox (receipt attached, item linked) and calls `onSaved`. `screen`: opens on Deposit (deposit), Pay Bill (pay), Credit Memo (credit) or
 * Bill (bill), screens of their own under the same pills; what is filled in here stays meanwhile. `voucher`: a posted WhatsApp
 * entry's voucher (with `inbox`), opened here to be edited; Save changes it in place. `payroll`: salaries being paid from
 * payroll Payments ({ month, label, glId, amount, count, people, memo, onDone }), or a Fines & Bonuses entry
 * ({ entry, itemName, glId, people, ... }); Save records it on payroll with the voucher.
 */
export function TransactionsTab({ initialFormType = 'cash_payment', onClose, inbox = null, voucher = null, onSaved = null, screen: firstScreen = null, payroll = null, home = !payroll }) {
  const currencies = useCurrencies()
  // ── Form type definitions, in the pills' order (user, 2026-12-19) ─────────
  const FORM_TYPES = [
    { key: 'bank_payment',  label: 'Bank Payment',  voucher: 'BPV', payAccFilter: 'bank', party: 'supplier', lines: 'expense'  },
    { key: 'cash_payment',  label: 'Cash Payment',  voucher: 'CPV', payAccFilter: 'cash', party: 'supplier', lines: 'expense'  },
    // Money from one bank or cash account to others, as QuickBooks' Transfer: no cost centre, project, location or payee
    { key: 'transfer',      label: 'Transfer',      voucher: 'TRF', payAccFilter: 'money', party: null,      lines: 'money'    },
    { key: 'bank_receipt',  label: 'Bank Receipt',  voucher: 'BRV', payAccFilter: 'bank', party: 'customer', lines: 'revenue'  },
    { key: 'cash_receipt',  label: 'Cash Receipt',  voucher: 'CRV', payAccFilter: 'cash', party: 'customer', lines: 'revenue'  },
    { key: 'journal',       label: 'Journal Entry', voucher: 'JV',  payAccFilter: null,   party: null,       lines: 'all'      },
    { key: 'deposit',       label: 'Deposit',       screen: true },
    { key: 'pay',           label: 'Pay Bill',      screen: true },
    { key: 'invoice',       label: 'Sales Invoice', voucher: 'INV', payAccFilter: null,   party: 'customer', lines: 'revenue'  },
    { key: 'bill',          label: 'Bill',          screen: true },
    { key: 'credit',        label: 'Credit Note',   screen: true },
    { key: 'writeoff',      label: 'Write-off',     screen: true },
  ]

  // From payroll only the three ways salaries are paid (user, 2026-12-14); a voucher being edited stays a voucher
  const TYPES = payroll ? ['bank_payment', 'cash_payment', 'journal'].map(k => FORM_TYPES.find(f => f.key === k)) : voucher ? FORM_TYPES.filter(f => !f.screen) : FORM_TYPES
  const [screen, setScreen] = useState(firstScreen)

  // ── Backend form_type mapping (unchanged API) ─────────────────────────────
  const BACKEND_TYPE = {
    cash_payment: 'expense',
    bank_payment: 'expense',
    cash_receipt: 'sales_receipt',
    bank_receipt: 'bank_deposit',
    invoice:      'invoice',
    journal:      'journal',
    transfer:     'transfer',
  }

  const all         = useAccounts()
  const parties     = useParties()
  const costCentres = useDimension('/accounting/dimensions/cost-centres')
  const projects    = useDimension('/accounting/dimensions/projects')
  const locations   = useDimension('/accounting/dimensions/locations')
  const services    = useDimension('/accounting/dimensions/services')

  const [start] = useState(() => (voucher ? fromVoucher(voucher) : inbox ? fromInbox(inbox) : payroll ? fromPayroll(payroll) : null))
  const head = voucher ? start : null   // an edited voucher's own header
  const [formType, setFormType]             = useState(start?.type ?? initialFormType)
  const payees = usePayees(MONEY_IN.includes(formType) ? 'customer' : 'supplier')
  const [saving, setSaving]                 = useState(false)
  const [successMsg, setSuccessMsg]         = useState(null)
  const [errorMsg, setErrorMsg]             = useState(null)

  const [date, setDate]                 = useState(head?.date ?? (inbox ? inbox.date ?? new Date(inbox.receivedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) : today()))
  const [memo, setMemo]                 = useState(head ? head.memo : inbox?.memo ?? payroll?.memo ?? '')
  const [currency, setCurrency]         = useState(head?.currency ?? inbox?.currency ?? 'PKR')
  const [exchangeRate, setExchangeRate] = useState(head?.exchangeRate ?? String(inbox?.exchangeRate ?? 1))
  const [partyId, setPartyId]           = useState(head ? head.partyId : inbox?.partyId ?? '')
  const [paymentAccId, setPaymentAccId] = useState(start?.paymentAccId ?? '')
  const [paymentMethod, setPaymentMethod] = useState(head?.paymentMethod ?? 'bank_transfer')
  const [refNumber, setRefNumber]       = useState(head ? head.reference : inbox?.reference ?? '')
  const [lines, setLines]               = useState(start?.lines ?? [LINE()])
  const [jvLines, setJvLines]           = useState(start?.jvLines ?? [JV(), JV()])
  const [amountsAre, setAmountsAre]     = useState(start?.amountsAre ?? 'exclusive')
  const [cashBackAccId, setCashBackAccId]     = useState(head?.cashBackAccId ?? '')
  const [cashBackAmount, setCashBackAmount]   = useState(head?.cashBackAmount ?? '')
  const [files, setFiles]                     = useState([])
  // A posted entry opens read-only; the Edit button unlocks it (user, 2026-12-11)
  const [locked, setLocked]                   = useState(!!voucher)
  const lockBox = { border: 0, padding: 0, margin: 0, minWidth: 0, pointerEvents: locked ? 'none' : undefined }
  // Files attached before; the WhatsApp receipt shows as the picture beside the form instead, from the GL too
  const savedFiles = (voucher?.attachments ?? []).filter(a => !a.filePath.startsWith(RECEIPT_PREFIX))
  const receipt = inbox ?? receiptFrom(voucher?.attachments)
  const formRef = useRef(null)

  // ── Ledgers linked to payroll (user, 2026-12-14) ──────────────────────────
  // A line on one (debit side) asks which employees the entry is for: on the salary GL it pays them (their balance,
  // or part), on a column's own account (Advances to Employees) it books that column for them. An edited voucher
  // shows it only when it recorded something on payroll, and can then change the people, amounts or month.
  const [links, setLinks] = useState(null)   // { payable_gl_id, salary_month, entry_month, items: [{ item_id, name, account_id }] }
  const [recorded, setRecorded] = useState(null)   // an edited voucher's own: { kind, month, item_id, note, people }
  useEffect(() => {
    api.get('/payroll/links').then(r => setLinks(r.data)).catch(() => {})
    if (voucher) api.get(`/payroll/by-voucher/${voucher.id}`).then(r => setRecorded(r.data)).catch(() => {})
  }, []) // eslint-disable-line
  const onLines = (formType === 'journal' ? jvLines : ['bank_payment', 'cash_payment'].includes(formType) ? lines : [])
    .filter(l => formType !== 'journal' || !(parseFloat(l.credit) > 0))
  const used = new Set(onLines.map(l => String(l.account_id)).filter(Boolean))
  const payGl = String(links?.payable_gl_id ?? payroll?.glId ?? '')
  const linkedItem = links?.items.find(i => used.has(String(i.account_id)))
  const link = voucher && !recorded?.kind ? null
    : payroll?.entry ? { kind: 'entry', glId: String(payroll.glId), itemId: payroll.entry.itemId, name: payroll.itemName ?? 'Payroll' }
    : payroll?.month || (payGl && used.has(payGl)) ? { kind: 'salary', glId: payGl, name: 'Salary' }
    : linkedItem ? { kind: 'entry', glId: String(linkedItem.account_id), itemId: linkedItem.item_id, name: linkedItem.name } : null
  const linkKey = link ? `${link.kind}:${link.itemId ?? ''}` : ''
  // What the entry puts on that account: a payment line's amount, or a journal line's debit less its credit
  const onGl = !link ? 0 : Math.round(onLines.filter(l => String(l.account_id) === link.glId)
    .reduce((t, l) => t + (formType === 'journal' ? (parseFloat(l.debit) || 0) - (parseFloat(l.credit) || 0) : parseFloat(l.amount) || 0), 0) * 100) / 100
  const showStaff = !!link
  const glName = all.find(a => String(a.id) === link?.glId)?.account_name ?? 'the linked account'

  const [payMonth, setPayMonth] = useState(payroll?.month ?? payroll?.entry?.month ?? '')
  const [owed, setOwed] = useState(null)   // { month, label, people }
  const [reload, setReload] = useState(0)
  const [paid, setPaid] = useState(() => Object.fromEntries((payroll?.people ?? []).map(p => [p.userId, p.amount ? String(p.amount) : ''])))
  const [rowMonth, setRowMonth] = useState({})   // a column's people whose month differs from the one above: { userId: 'YYYY-MM' }
  const [owedBy, setOwedBy] = useState({})       // payable lists of those other months, for the Payable column
  const lastKey = useRef(linkKey)
  useEffect(() => {   // another linked account: its own employees, from its own month (an edited voucher: what it recorded)
    if (lastKey.current === linkKey) return
    lastKey.current = linkKey
    const r = recorded?.kind && `${recorded.kind}:${recorded.item_id ?? ''}` === linkKey ? recorded : null
    setPaid(r ? Object.fromEntries(r.people.map(x => [x.user_id, String(x.amount)])) : {})
    setRowMonth(r ? Object.fromEntries(r.people.filter(x => x.month && x.month !== r.month).map(x => [x.user_id, x.month])) : {})
    setPayMonth(r ? r.month : '')
  }, [linkKey]) // eslint-disable-line
  useEffect(() => {
    if (!link) return
    // cur: the month an opened entry recorded, set by the effect above in this same render, wins over the current one
    if (!payMonth) { const m = link.kind === 'salary' ? links?.salary_month : links?.entry_month; if (m) setPayMonth(cur => cur || m); return }
    setOwed(null)
    api.get('/payroll/payable', { params: { month: payMonth, mode: link.kind, ...(voucher ? { except: voucher.id } : {}) } }).then(r => setOwed(r.data)).catch(() => setOwed(null))
  }, [payMonth, linkKey, links, reload]) // eslint-disable-line
  // Salary: another month has other balances, so the ticks go. A column: the ticks stay and every row moves to that month (user, 2026-12-17)
  const pickMonth = (m) => { if (m === payMonth) return; if (link?.kind === 'salary') setPaid({}); setRowMonth({}); setPayMonth(m) }
  useEffect(() => {
    for (const m of new Set(Object.values(rowMonth))) {
      if (m === payMonth || owedBy[m]) continue
      setOwedBy(x => ({ ...x, [m]: { people: null } }))
      api.get('/payroll/payable', { params: { month: m, mode: 'entry' } }).then(r => setOwedBy(x => ({ ...x, [m]: r.data }))).catch(() => {})
    }
  }, [rowMonth, payMonth]) // eslint-disable-line
  // A WhatsApp entry on a payroll-linked account (salaries payable, an advance, any linked column): the staff the AI read are ticked with their amounts (user, 2026-12-15)
  const autoTicked = useRef(false)
  const [aiPicked, setAiPicked] = useState([])   // shown at the top with the people an opened entry paid (user, 2026-12-17)
  useEffect(() => {
    if (autoTicked.current || !inbox || voucher || !link || !owed?.people?.length || Object.keys(paid).length || !(onGl > 0)) return
    autoTicked.current = true
    const t = staffFromAi(inbox, owed.people, onGl)
    setPaid(t); setAiPicked(Object.keys(t))
  }, [owed, onGl]) // eslint-disable-line

  // ── Optional column visibility ────────────────────────────────────────────
  const [cols, toggleCol] = useLineCols()
  // ── Fixed assets on this entry (user, 2026-12-23): a line on an asset class picks its assets in the box below ──
  const faList = formType === 'transfer' ? [] : assetLines(formType === 'journal' ? jvLines : lines, all, formType === 'journal', MONEY_IN.includes(formType))
  const setFaLine = (i, patch) => (formType === 'journal' ? setJvLines : setLines)(p => p.map((l, x) => (x === i ? { ...l, ...patch } : l)))
  // ── Derived account lists ─────────────────────────────────────────────────
  // Cash accounts: match any common naming for physical cash
  const cashAccounts = all.filter(a =>
    a.level_3 === 'Cash in Hand' ||
    a.level_3 === 'Cash and Cash Equivalents' ||
    a.level_4 === 'Cash in Hand' ||
    a.level_4 === 'Cash and Cash Equivalents'
  )
  // Bank accounts: match any common naming for bank money
  const bankAccounts = all.filter(a =>
    a.level_3 === 'Cash at Bank' ||
    a.level_3 === 'Bank Accounts' ||
    a.level_4 === 'Cash at Bank' ||
    a.level_4 === 'Bank Accounts'
  )

  const def = FORM_TYPES.find(f => f.key === formType) ?? FORM_TYPES[0]
  const taxCodes = useTaxCodes(BACKEND_TYPE[formType] ?? formType, lines.some(l => l.tax_code_id))

  // Withheld tax this entry pays to the government: its ledger's own list to tick
  const glOf = (id) => all.find(a => String(a.id) === String(id))?.account_name ?? 'the tax ledger'
  const taxPaid = useTaxPaid({
    lines: formType === 'journal' ? jvLines : ['bank_payment', 'cash_payment'].includes(formType) ? lines : [], journal: formType === 'journal', voucherId: voucher?.id, reload,
    setAmount: (id, v) => (formType === 'journal' ? setJvLines : setLines)(p => p.map(l => (String(l.account_id) === id ? { ...l, [formType === 'journal' ? 'debit' : 'amount']: v } : l))),
  })
  // Tax can only be withheld from someone (user, 2026-12-25), so the payee column shows while a line withholds, hidden or not
  const heldLine = formType === 'journal' ? (l) => num(l.credit) > 0 && taxPaid.accounts.includes(String(l.account_id)) : (l) => !!l.tax_code_id && isWht(taxCodes?.find(c => c.id === l.tax_code_id)?.kind)
  const needPayee = (formType === 'journal' ? jvLines : lines).filter(heldLine)

  // Tax withheld from the person paid at the top (user, 2026-12-24); salaries have their own tax on payroll
  const fig = taxFigures(lines.filter(l => l.account_id || num(l.amount)), taxCodes ?? [], amountsAre)
  const named = [...new Set(lines.map(l => l.party_id).filter(Boolean))]   // tax withheld is for one payee
  const paying = ['cash_payment', 'bank_payment'].includes(formType) && !payroll && !showStaff && !taxPaid.ledgers.length && fig.total > 0
    ? [{ key: 'entry', partyId: named.length > 1 ? '' : named[0] ?? partyId, amount: fig.total, salesTax: fig.tax, memo, lines: lines.map(l => ({ accountId: l.account_id || undefined, description: l.description || undefined })) }] : []
  const wht = useWithholding({ payments: paying, date, currency, rate: exchangeRate, initial: start?.withheld, voucherId: voucher?.id, propose: !locked })

  const moneyAccounts = [...cashAccounts, ...bankAccounts.filter(b => !cashAccounts.includes(b))]
  const paymentAccounts = def.payAccFilter === 'cash' ? cashAccounts
    : def.payAccFilter === 'bank' ? bankAccounts
    : def.payAccFilter === 'money' ? moneyAccounts
    : []

  // Every active account on the lines (user, 2026-12-14); a transfer goes to the other bank and cash accounts
  const lineAccounts = def.lines === 'money' ? moneyAccounts.filter(a => String(a.id) !== String(paymentAccId)) : all

  // An invoice is for a customer; money paid or received can be anyone's
  const partyList = formType === 'invoice' ? payees.filter(p => p.group === 'Customers' || parties.some(x => String(x.id) === p.id && x.type === 'both')) : payees

  const showPayAcc  = def.payAccFilter !== null
  const showPayMeth = showPayAcc

  // Error shown when no payment accounts exist for the selected type
  const payAccMissing = showPayAcc && paymentAccounts.length === 0 && all.length > 0
  const payAccMissingMsg = def.payAccFilter === 'cash'
    ? 'No Cash accounts found. Please first create an account under "Cash in Hand" classification in Chart of Accounts.'
    : 'No Bank accounts found. Please first create an account under "Cash at Bank" classification in Chart of Accounts.'

  // ── Prefix map for auto reference number ─────────────────────────────────
  const REF_PREFIX = { cash_payment:'CPV', bank_payment:'BPV', cash_receipt:'CRV', bank_receipt:'BRV', invoice:'INV', journal:'JV', transfer:'TRF' }

  const fetchNextRef = useCallback(async (type) => {
    const prefix = REF_PREFIX[type]
    if (!prefix) return
    try {
      const r = await api.get('/accounting/vouchers', { params: { type: prefix, per_page: 1, page: 1 } })
      const last = r.data.data?.[0]?.voucher_number ?? ''
      const lastNum = last ? parseInt(last.split('-').pop(), 10) || 0 : 0
      setRefNumber(`${prefix}-${String(lastNum + 1).padStart(5, '0')}`)
    } catch {
      setRefNumber(`${prefix}-00001`)
    }
  }, []) // eslint-disable-line

  useEffect(() => { if (!voucher && !inbox?.reference) fetchNextRef(formType) }, [formType]) // eslint-disable-line   (a WhatsApp receipt or an edited voucher keeps its own number)

  // A payment account that does not fit the type (a bank account on Cash Payment) is cleared; everything else stays
  useEffect(() => {
    if (showPayAcc && all.length && paymentAccId && !paymentAccounts.some(a => String(a.id) === String(paymentAccId))) setPaymentAccId('')
  }, [all, formType, paymentAccId]) // eslint-disable-line

  const isCashType = formType === 'cash_payment' || formType === 'cash_receipt'
  // For bank types: show payment method; for cash: no choice needed (always cash)
  const showPayMethSelect = showPayMeth && !isCashType

  const [repeat, setRepeat] = useState(NO_REPEAT)
  const canRepeat = !voucher && !payroll && !inbox   // a new entry typed here; payroll and WhatsApp entries never repeat
  const reset = (type = formType) => {
    const isC = type === 'cash_payment' || type === 'cash_receipt'
    setRepeat(NO_REPEAT)
    setDate(today()); setMemo(''); setPartyId(''); setPaymentAccId('')
    setPaymentMethod(isC ? 'cash' : 'bank_transfer')

    setLines([{ account_id: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '', amount: '', is_billable: false }])
    setJvLines([
      { account_id: '', debit: '', credit: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '' },
      { account_id: '', debit: '', credit: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '' },
    ])
    setCashBackAccId(''); setCashBackAmount(''); setFiles([]); setPaid({}); wht.reset(); taxPaid.reset()
    // ref number refetched by useEffect on type change
  }

  // Changing the type keeps what is filled in (user, 2026-12-09): an AI suggestion is usually only partly wrong
  const switchType = (newType) => {
    const s = carry(formType, newType, { lines, jvLines, paymentAccId })
    setLines(s.lines); setJvLines(s.jvLines); setPaymentAccId(s.paymentAccId)
    setPaymentMethod(newType === 'cash_payment' || newType === 'cash_receipt' ? 'cash' : 'bank_transfer')
    setFormType(newType)
  }

  const save = async (action) => {
    // Trigger native HTML5 validation
    if (!formRef.current?.checkValidity()) { formRef.current?.reportValidity(); return }
    const people = Object.entries(paid).map(([userId, v]) => ({ userId, amount: parseFloat(v) || 0, ...(link?.kind === 'salary' ? {} : { month: rowMonth[userId] || payMonth }) }))
    const faErr = assetProblem(faList)
    if (faErr) return setErrorMsg(faErr)
    if (showStaff) {
      const total = people.reduce((s, p) => s + p.amount, 0)
      if (!people.length) return setErrorMsg(`Tick the employees this pays, under the entry.`)
      if (people.some(p => p.amount <= 0)) return setErrorMsg('Enter an amount for each employee ticked.')
      if (Math.abs(total - onGl) > 0.009) return setErrorMsg(`The employees add up to ${fmt(total)}, but ${glName} has ${fmt(onGl)}. They must match.`)
    }
    const noPayee = paying.some(p => !p.partyId && (wht.picks[p.key] ?? []).some(x => x.codeId))
    if (noPayee) return setErrorMsg(named.length > 1 ? 'Tax is withheld from one payee on an entry. Make an entry for each of them.' : 'Choose who the tax is withheld from: an employee, a vendor or a customer.')
    if (needPayee.some(l => !l.party_id && !partyId)) return setErrorMsg(formType === 'journal' ? 'Choose who the tax was withheld from on the tax line: an employee, a vendor or a customer.' : 'Choose who withheld the tax on that line: a customer, a vendor or an employee.')
    const taxErr = taxPaid.problem(glOf)
    if (taxErr) return setErrorMsg(taxErr)
    setSaving(true); setErrorMsg(null)
    try {
      const payload = {
        form_type:          BACKEND_TYPE[formType] ?? formType,
        date, memo, currency,
        exchange_rate:      currency !== 'PKR' ? parseFloat(exchangeRate) : 1,
        party_id:           partyId || null,
        payment_account_id: showPayAcc ? paymentAccId : null,
        payment_method:     isCashType ? 'cash' : paymentMethod,
        reference_number:   refNumber,
        // Tax only where the form has a tax column (tax on, or an entry that already carries it)
        lines:              (formType === 'journal' ? jvLines : lines).map(l => ({ ...l, tax_code_id: taxCodes ? l.tax_code_id || undefined : undefined, assets: assetsPayload(l), assets_for: undefined })),
        amounts_are:        taxCodes ? amountsAre : undefined,
        withholding:        wht.on ? wht.body() : undefined,
        tax_paid:           taxPaid.body(),
        cash_back_amount:       parseFloat(cashBackAmount) || 0,
        cash_back_account_id:   cashBackAccId || null,
        attachments:            attachments(files),
        recurring:              canRepeat ? repeatBody(repeat) : undefined,
      }
      // Payroll records it against the voucher: salaries paid, or a column (an advance) booked for each person
      const toPayroll = !link ? null : link.kind === 'salary' ? [`/payroll/runs/${payMonth}/pay`, { people, replaces: voucher?.id }]
        : ['/payroll/entries', { people, month: payMonth, itemId: link.itemId, note: payroll?.entry?.note ?? recorded?.note ?? null, replaces: voucher?.id,
            ...(payroll?.entry?.request ? { request: payroll.entry.request } : {}) }]   // a manager's request, booked from General Approval
      if (voucher && recorded?.kind) {   // an edited entry: checked, saved in place, then payroll replaces what it recorded
        if (toPayroll) await api.post(toPayroll[0], { ...toPayroll[1], voucher: payload, check: true })
        if (inbox) await api.post(`/inbox/${inbox.id}/record`, { kind: 'voucher', body: payload })
        else await api.put(`/accounting/vouchers/${voucher.id}`, payload)
        if (toPayroll) await api.post(toPayroll[0], { ...toPayroll[1], voucher_id: voucher.id })
        else await api.delete(`/payroll/by-voucher/${voucher.id}`)
        onSaved?.()
        return
      }
      if (inbox && toPayroll) {   // checked first, posted through the inbox, then recorded against that voucher
        await api.post(toPayroll[0], { ...toPayroll[1], voucher: payload, check: true })
        const r = await api.post(`/inbox/${inbox.id}/record`, { kind: 'voucher', body: payload })
        await api.post(toPayroll[0], { ...toPayroll[1], voucher_id: r.data.data.voucher_id })
        onSaved?.()
        return
      }
      if (inbox) {   // posted (or, for a posted entry, edited) through the inbox: the receipt goes with it and the item is linked
        await api.post(`/inbox/${inbox.id}/record`, { kind: 'voucher', body: payload })
        onSaved?.()
        return
      }
      if (toPayroll) {
        const r = await api.post(toPayroll[0], { ...toPayroll[1], voucher: payload })
        if (payroll) { payroll.onDone(); return }
        const n = `${people.length} ${people.length === 1 ? 'employee' : 'employees'}`
        setSuccessMsg(link.kind === 'salary' ? `Posted: ${r.data.data.voucher_number}, ${n} paid` : `Posted, and ${link.name} booked on payroll for ${n}`)
        if (action === 'new') { reset(); fetchNextRef(formType); setReload(x => x + 1) } else onClose?.()
        return
      }
      if (voucher) {   // opened from the General Ledger: changed in place
        await api.put(`/accounting/vouchers/${voucher.id}`, payload)
        onSaved?.()
        return
      }
      const r = await api.post('/accounting/vouchers', payload)
      setSuccessMsg(`Posted: ${r.data.data.voucher_number}`); setReload(x => x + 1)
      if (action === 'new') {
        reset(); fetchNextRef(formType)   // stay on form, fresh entry
      } else {
        onClose?.()                       // navigate to home
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message ?? 'Save failed.')
    } finally { setSaving(false) }
  }

  const pills = <PillRow items={TYPES} value={screen ?? formType} onPick={k => {
    if (FORM_TYPES.find(f => f.key === k).screen) { setScreen(k); return }
    setScreen(null); if (k !== formType) switchType(k)
  }} />
  if (screen) return <RecordScreen kind={screen} pills={pills} parties={parties} inbox={inbox} onClose={inbox || firstScreen ? onClose : () => setScreen(null)} onSaved={onSaved ?? onClose} />

  return (
    // Same teal heading band as Receive Payment and Deposit, with Home in the corner
    <Panel title={voucher ? `Edit ${def.label}` : def.label} chip={voucher && FORM_OF[voucher.voucherType] === formType ? voucher.voucherNumber : def.voucher} onClose={inbox || voucher || payroll ? onClose : null} home={home}
      right={<>
        {payroll && !payroll.month && <span style={{ color: '#E2E8F0', fontSize: 12, fontWeight: 600 }}>{payroll.label}: PKR {Math.round(payroll.amount).toLocaleString('en-US')}</span>}
        {payroll?.month && <span style={{ color: '#E2E8F0', fontSize: 12, fontWeight: 600 }}>Salaries {payroll.label}: {payroll.count} {payroll.count === 1 ? 'person' : 'people'}{payroll.amount ? `, PKR ${Math.round(payroll.amount).toLocaleString('en-US')}` : ', part payment'}</span>}
        {inbox && <span style={{ color: '#E2E8F0', fontSize: 12, fontWeight: 600 }}>From WhatsApp: {inbox.senderName ?? inbox.chatName}</span>}
        {canRepeat && <RepeatBox value={repeat} onChange={setRepeat} />}
        {voucher?.id && <HistoryButton voucherId={voucher.id} />}
        {locked && (
          <button type="button" onClick={() => setLocked(false)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: P.navyGr, ...HEAD_BTN, background: '#fff', border: '1px solid #fff' }}>
            <svg width={13} height={13} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zM19.5 7.125L16.875 4.5" /></svg>
            Edit
          </button>
        )}
      </>}>
      <form ref={formRef}>
      {/* The voucher pills and the fields, with the WhatsApp receipt and the attachments beside them (user, 2026-12-09, 2026-12-11) */}
      <div className="flex gap-5 items-start">
      <fieldset disabled={locked} className="min-w-0" style={lockBox}>
      {/* ── Which voucher: one pill per type ── */}
      <div className="mb-4">{pills}</div>

      {successMsg && (
        <div className="mb-3 px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-between"
          style={{ background: '#E8F5E9', color: P.tealGr, border: '1px solid #A5D6A7' }}>
          ✓ {successMsg}
          <button type="button" onClick={() => setSuccessMsg(null)} className="opacity-60 hover:opacity-100">×</button>
        </div>
      )}
      {errorMsg && (
        <div className="mb-3 px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-between"
          style={{ background: '#FFEBEE', color: P.red, border: '1px solid #FFCDD2' }}>
          ✕ {errorMsg}
          <button type="button" onClick={() => setErrorMsg(null)} className="opacity-60 hover:opacity-100">×</button>
        </div>
      )}

        <div className="space-y-3">

          {/* ── Uniform field style ── all boxes the size of Pay Bills' and Deposit's (user, 2026-12-09) */}
          {(() => {
            const BOX = { width: 290 }
            const fieldCls = 'w-full outline-none'
            const fieldStyle = { ...inputStyle, background: P.white, color: P.text }
            const lbl = (text, required) => (
              <label style={labelStyle}>{text}{required && <span style={{ color: '#ef4444' }}> *</span>}</label>
            )

            return (
              <>
                {/* Row 1: Payment Account | Date (user, 2026-12-09: three rows of two) */}
                <div className="flex flex-wrap gap-3 items-end">

                  {/* Payment Account */}
                  {showPayAcc && (
                    <div style={BOX}>
                      {lbl(def.party === 'customer' ? 'Deposit To Account' : formType === 'transfer' ? 'Transfer From' : 'Payment Account', true)}
                      {payAccMissing ? (
                        <div className="rounded border px-2 py-1 flex items-center gap-1.5"
                          style={{ borderColor: '#FBC02D', background: '#FFFDE7', minHeight: 34 }}>
                          <span style={{ color: '#F9A825', fontSize: 11 }}>⚠</span>
                          <span className="text-xs truncate" style={{ color: '#795548' }}>{payAccMissingMsg}</span>
                        </div>
                      ) : (
                        <StyledSelect required value={paymentAccId} onChange={setPaymentAccId} placeholder="Select"
                          options={paymentAccounts.map(a => ({ value: String(a.id), label: a.account_name }))} />
                      )}
                    </div>
                  )}

                  {/* Date */}
                  <div style={BOX}>
                    {lbl('Date', true)}
                    <DateInput value={date} onChange={e => setDate(e.target.value)} required
                      className={fieldCls} style={fieldStyle} />
                  </div>
                </div>

                {/* Row 2: Currency | Payment Method (bank only) | Exchange Rate (non-PKR) */}
                <div className="flex flex-wrap gap-3 items-end">

                  {/* Currency */}
                  <div style={BOX}>
                    {lbl('Currency')}
                    <StyledSelect value={currency} onChange={setCurrency}
                      options={currencies} />
                  </div>

                  {/* Payment Method — bank types only */}
                  {showPayMethSelect && (
                    <div style={BOX}>
                      {lbl('Payment Method')}
                      <StyledSelect value={paymentMethod} onChange={setPaymentMethod}
                        options={[{ value: 'bank_transfer', label: 'Bank Transfer' }, { value: 'online', label: 'Online Transfer' }, { value: 'other', label: 'Other' }]} />
                    </div>
                  )}

                  {/* Exchange Rate — only when non-PKR */}
                  {currency !== 'PKR' && (
                    <div style={BOX}>
                      {lbl('Exchange Rate (PKR)')}
                      <input type="number" step="0.000001" value={exchangeRate} onChange={e => setExchangeRate(e.target.value)}
                        className={fieldCls} style={fieldStyle} />
                    </div>
                  )}
                </div>

                {/* Row 3: Balance | Reference No. */}
                <div className="flex flex-wrap gap-3 items-end">

                  {/* Balance of the payment account */}
                  {showPayAcc && !payAccMissing && (
                    <div style={BOX}>
                      {lbl('Balance')}
                      <LiveBalance accountId={paymentAccId} />
                    </div>
                  )}

                  {/* Reference No., read-only */}
                  {formType !== 'journal' && (
                    <div style={BOX}>
                      {lbl('Reference No.')}
                      <input value={refNumber} readOnly
                        className={fieldCls}
                        style={{ ...fieldStyle, cursor: 'default' }} />
                    </div>
                  )}
                </div>
              </>
            )
          })()}
        </div>
      </fieldset>
      {receipt && <ReceiptThumb item={receipt} height={250} />}
      <AttachBox files={files} setFiles={setFiles} saved={savedFiles} disabled={locked} voucherId={voucher?.id} />
      </div>

            {/* Header row: title + column toggles, outside the lock: hiding a column only changes the view */}
            <div className="flex items-center justify-between mt-3 mb-2 flex-wrap gap-2">
              <p className="text-xs font-black" style={{ color: P.navyGr, fontFamily: "'Aptos', sans-serif", letterSpacing: '0.04em' }}>
                {formType === 'journal' ? 'JOURNAL ENTRY LINES' : formType === 'transfer' ? 'TRANSFER TO' : 'LINE ITEMS'}
              </p>

              <div className="flex items-center gap-3">
                {taxCodes && <AmountsAre value={amountsAre} onChange={setAmountsAre} />}
                {formType !== 'transfer' && <ColumnsButton cols={cols} toggle={toggleCol} />}
              </div>
            </div>

        <fieldset disabled={locked} className="space-y-3" style={lockBox}>
          {/* Line Items */}
          <div>
            {formType === 'journal'
              ? <JournalGrid lines={jvLines} setLines={setJvLines}
                  parties={payees} costCentres={costCentres} projects={projects} locations={locations}
                  showCostCentre={cols.costCentre} showProject={cols.project}
                  showLocation={cols.location}     showPayee={cols.payee || needPayee.length > 0} />
              : formType === 'transfer'
              ? <LineItemsTable lines={lines} setLines={setLines} accounts={lineAccounts}
                  showCostCentre={false} showProject={false} showLocation={false} showPayee={false} showBillable={false} />
              : <LineItemsTable lines={lines} setLines={setLines} accounts={lineAccounts} parties={partyList}
                  costCentres={costCentres} projects={projects} locations={locations} services={services}
                  showCostCentre={cols.costCentre} showProject={cols.project}
                  showLocation={cols.location}     showPayee={cols.payee || needPayee.length > 0}
                  showService={MONEY_IN.includes(formType)} payeeSide={def.party === 'customer' ? 'customer' : 'vendor'}
                  showBillable={!['cash_payment', 'bank_payment'].includes(formType)} taxCodes={taxCodes} />
            }
            {taxCodes && <TaxSums fig={{ ...fig, wht: fig.wht + wht.total, total: fig.total - wht.total }} currency={currency} />}
            <WithholdBox w={wht} payments={paying} vendors={false}
              choose={named.length > 1 ? 'One payee an entry' : <PayeeSelect value="" parties={payees} placeholder="Choose the payee" onChange={id => setLines(p => p.map(l => ({ ...l, party_id: id })))} />} />
          </div>

          {/* Memo, and the buttons on its bottom line */}
          <div className="flex flex-wrap gap-3 items-start">
            <div style={{ width: 336, maxWidth: '100%' }}>
              <label className="block text-xs font-bold mb-1" style={{ color: P.navyGr }}>Memo</label>
              <textarea value={memo} onChange={e => setMemo(e.target.value)} rows={6} placeholder="Memo"
                className="w-full px-3 py-2 text-xs rounded-lg border outline-none resize-none"
                style={{ borderColor: P.border, color: P.text }} />
            </div>
          <div className="flex justify-end gap-2 ml-auto self-end">
            {!voucher && !payroll && <Btn variant="ghost" type="button" onClick={() => reset()}>Clear</Btn>}
            {payroll && <Btn variant="ghost" type="button" disabled={saving} onClick={onClose}>Cancel</Btn>}
            {!inbox && !voucher && !payroll && (
              <Btn variant="ghost" type="button" disabled={saving || payAccMissing}
                onClick={() => save('new')}>
                {saving ? 'Saving…' : 'Save & New'}
              </Btn>
            )}
            {!locked && (
              <Btn type="button" disabled={saving || payAccMissing}
                onClick={() => save('close')}>
                {saving ? 'Saving…' : voucher ? 'Save Changes' : payroll ? 'Save Payment' : 'Save & Close'}
              </Btn>
            )}
          </div>
          </div>
        </fieldset>
      </form>
      <div style={locked ? { pointerEvents: 'none', opacity: 0.85 } : undefined}><TaxPaidBox t={taxPaid} nameOf={glOf} /></div>
      <AssetPanel list={faList} setLine={setFaLine} date={date} locked={locked} />
      {showStaff && <div style={locked ? { pointerEvents: 'none', opacity: 0.85 } : undefined}><SalaryPeople link={link} owed={owed} month={payMonth} setMonth={pickMonth} paid={paid} setPaid={setPaid} onGl={onGl} glName={glName} first={[...(recorded?.people?.map(x => x.user_id) ?? []), ...aiPicked, ...(payroll?.people ?? []).map(p => p.userId)]} rowMonth={rowMonth} setRowMonth={setRowMonth} owedBy={owedBy} /></div>}
    </Panel>
  )
}
