// @ts-nocheck
'use client'

// The QuickBooks-style screens of the Customers and Vendors centres, shown inline in the right pane:
// invoice or bill, Credit Memo, Receive Payment, Pay Bills, Deposit and Apply Credit.

import { useEffect, useRef, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import { P } from '@/lib/palette'
import ReceiptThumb from '@/components/inbox/ReceiptThumb'
import AttachBox, { attachments } from './AttachBox'
import {
  NAVY, TEAL, F, fmtDate, inputStyle, get, post, put, saveVia, errText, money, r2, todayPk, plusDays, savedRate,
  METHODS, StatusChip, Panel, Field, Totals, Actions, cell, headCell, numIn, termsLabel, useAccounts, PartyModal,
} from './arShared'
import { MoneyInput } from './shared'
import { LineItemsTable, ColumnsButton, useLineCols, useDimension, useParties } from './TransactionsTab'
import { AssetPanel, assetLines, assetProblem, assetsPayload } from './AssetPanel'
import { useTaxCodes, useWhtCodes, AmountsAre, taxFigures, TaxSums, whtAmountOf } from './TaxTab'
import { RepeatBox, NO_REPEAT, repeatBody } from './papers'

/** Deposit, Pay Bill, Bill and Credit Memo as Record Transaction's own screens, under its pills (user, 2026-12-19). `inbox`: recorded from WhatsApp. */
export function RecordScreen({ kind, parties, inbox, ...rest }) {
  const accounts = useAccounts()
  const [list, setList] = useState([])   // the bill's vendors or the credit memo's customers
  const centre = { bill: 'vendors', credit: 'customers', writeoff: 'customers' }[kind]
  useEffect(() => { setList([]); if (centre) get(`/accounting/centre/${centre}`).then(d => setList(d.parties)).catch(() => {}) }, [centre])
  if (kind === 'bill') return <DocumentPanel side="vendor" parties={list} accounts={accounts} inbox={inbox} {...rest} />
  if (kind === 'credit') return <CreditMemoPanel parties={list} accounts={accounts} inbox={inbox} {...rest} />
  if (kind === 'writeoff') return <CreditMemoPanel writeOff parties={list} accounts={accounts} inbox={inbox} {...rest} />
  if (kind === 'deposit') return <DepositPanel accounts={accounts} parties={parties} inbox={inbox} {...rest} />
  const id = inbox?.partyId
  return <PayBillsPanel vendor={id ? { id, name: parties.find(p => p.id === id)?.name ?? inbox.payee, currency: inbox.currency } : null} accounts={accounts} inbox={inbox} {...rest} />
}

/**
 * The top of every panel here (user, 2026-12-09; invoice, bill and Receive Payment 2026-12-11): the fields two to a row in Record Transaction's
 * order (account and date, currency and method, balance and reference), the receipt right beside them.
 * `below`: the first list's heading, under the fields on the receipt's bottom line. `pills`: Record Transaction's, over
 * the fields, in the place and width they have there.
 */
function HeadFields({ inbox, below, attach, pills, children }) {
  return (
    <>
      <div style={{ display: 'flex', gap: 20, alignItems: 'stretch' }}>
        <div style={{ flex: pills ? '0 1 auto' : '0 1 40%', minWidth: 480, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {pills}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, maxWidth: pills ? 592 : undefined }}>{children}</div>
          <div style={{ marginTop: 'auto' }}>{below}</div>
        </div>
        {inbox && <ReceiptThumb item={inbox} height={250} />}
        {/* Attachments in the space beside the receipt (user, 2026-12-11) */}
        <div style={{ alignSelf: 'flex-start' }}>{attach}</div>
      </div>
      <div style={{ height: 8 }} />
    </>
  )
}
/** The bottom of every panel here: the memo on the left as on Record Transaction, the totals and buttons on the right. */
function Footer({ memo, setMemo, children }) {
  return (
    <div style={{ display: 'flex', gap: 20, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <Field label="Memo" style={{ width: 336, maxWidth: '100%', marginTop: 14 }}>
        <textarea value={memo} onChange={e => setMemo(e.target.value)} rows={5} style={{ ...inputStyle, resize: 'none' }} />
      </Field>
      <div style={{ marginLeft: 'auto' }}>{children}</div>
    </div>
  )
}
/** The WhatsApp receipt's amount less the total being recorded: zero (green) when they agree. Only with a receipt amount. */
const diffRow = (inbox, total, currency) => {
  if (inbox?.amount == null) return false
  const diff = r2(Number(inbox.amount) - total)
  return ['Difference', money(diff, currency), Math.abs(diff) < 0.005 ? '#16a34a' : '#D62828']
}
/** Currency follows the bills or payments ticked, so it is shown, not chosen. */
const CurrencyBox = ({ currency }) => <Field label="Currency"><input value={currency} readOnly style={{ ...inputStyle, background: '#F8FAFC', cursor: 'default' }} /></Field>
/** The paying or receiving account's balance, the amount alone (user, 2026-12-09). */
function BalanceBox({ accountId }) {
  const [bal, setBal] = useState(null)
  useEffect(() => { setBal(null); if (accountId) get(`/accounting/accounts/${accountId}/balance`).then(setBal).catch(() => {}) }, [accountId])
  const text = bal ? Number(bal.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''
  return <Field label="Balance"><div style={{ ...inputStyle, minHeight: 34, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</div></Field>
}
/** Ticks the documents the amount pays, oldest first. */
const pickFor = (amount, docs) => {
  const amounts = spread(amount, docs, Object.fromEntries(docs.map(d => [d.id, true])))
  return { amounts, picked: Object.fromEntries(Object.entries(amounts).map(([id, a]) => [id, !!a])) }
}

const sectionTitle = { fontSize: 10, fontWeight: 900, letterSpacing: '0.12em', color: '#94A3B8', fontFamily: F, margin: '18px 0 8px' }
const box = { border: `1px solid ${P.border}`, borderRadius: 8, overflow: 'auto' }
const check = { accentColor: TEAL, cursor: 'pointer', width: 15, height: 15 }
const empty = (text) => <div style={{ padding: '16px 20px', textAlign: 'center', border: `1px solid ${P.border}`, borderRadius: 8, background: '#F8FAFC', fontSize: 12, color: P.textMuted }}>{text}</div>

/** Spread an amount over the ticked documents, oldest due first (QuickBooks' auto-apply). */
function spread(amount, docs, picked) {
  let left = Number(amount) || 0
  const out = {}
  for (const d of docs) {
    const take = picked[d.id] ? Math.min(Math.max(0, left), d.open) : 0
    out[d.id] = take > 0 ? String(r2(take)) : ''
    left = r2(left - take)
  }
  return out
}
const applications = (amounts) => Object.entries(amounts).map(([targetId, a]) => ({ targetId, amount: r2(a) })).filter(a => a.amount > 0)

function RateField({ currency, rate, setRate }) {
  if (currency === 'PKR') return null
  return (
    <Field label={`Rate, PKR per ${currency}`} required>
      <input type="number" min={0} step="0.0001" value={rate} onChange={e => setRate(e.target.value)} placeholder="e.g. 280.50" style={inputStyle} />
    </Field>
  )
}

/** A customer's open invoices with a tick and the amount put on each: Receive Payment and Credit Memo. One line a row. */
function InvoicePicks({ list, currency, picked, toggle, toggleAll, amounts, setAmounts, label, docLabel = 'Invoice' }) {
  return (
    <div style={box}>
      <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 700 }}>
        <thead><tr>
          <th style={{ ...headCell, width: 36 }}><input type="checkbox" checked={list.every(d => picked[d.id])} onChange={toggleAll} style={check} title="Select all" /></th>
          <th style={{ ...headCell, textAlign: 'left' }}>{docLabel}</th><th style={headCell}>Date</th><th style={headCell}>Due date</th><th style={headCell}>Status</th>
          <th style={headCell}>Original</th><th style={headCell}>Open balance</th><th style={{ ...headCell, width: 130 }}>{label}</th>
        </tr></thead>
        <tbody>
          {list.map(d => (
            <tr key={d.id} style={{ opacity: picked[d.id] ? 1 : 0.55 }}>
              <td style={{ ...cell, textAlign: 'center' }}><input type="checkbox" checked={!!picked[d.id]} onChange={() => toggle(d.id)} style={check} /></td>
              <td title={d.memo ?? undefined} style={{ ...cell, fontWeight: 700, color: TEAL, whiteSpace: 'nowrap' }}>{d.number}</td>
              <td style={{ ...cell, textAlign: 'center', color: '#64748B' }}>{fmtDate(d.date)}</td>
              <td style={{ ...cell, textAlign: 'center', color: d.status === 'Overdue' ? '#B91C1C' : '#64748B' }}>{fmtDate(d.dueDate)}</td>
              <td style={{ ...cell, textAlign: 'center' }}><StatusChip status={d.status} days={d.daysOverdue} /></td>
              <td style={{ ...cell, textAlign: 'right' }}>{money(d.total, currency)}</td>
              <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{money(d.open, currency)}</td>
              <td style={cell}><MoneyInput disabled={!picked[d.id]} value={amounts[d.id] ?? ''} placeholder="0.00"
                onChange={v => setAmounts(a => ({ ...a, [d.id]: v }))} style={numIn} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Invoice (customer) or bill (vendor) ───────────────────────────────────────
const blank = () => ({ account_id: '', description: '', cost_centre_id: '', project_id: '', location_id: '', party_id: '', service_id: '', amount: '' })
/** The form's first lines: what a WhatsApp item was read as, or two empty ones. */
const startLines = (inbox) => {
  const read = (inbox?.lines ?? []).filter(l => Number(l.amount) > 0).map(l => ({ ...blank(), account_id: l.accountId ?? '', amount: String(l.amount), description: l.description ?? '' }))
  return read.length ? read : [blank(), blank()]
}
const lineBody = (l) => ({
  accountId: l.account_id, amount: Number(l.amount), description: l.description || undefined, partyId: l.party_id || undefined,
  costCentreId: l.cost_centre_id || undefined, projectId: l.project_id || undefined, locationId: l.location_id || undefined, serviceId: l.service_id || undefined,
  taxCodeId: l.tax_code_id || undefined,
  assets: assetsPayload(l),
})
/**
 * `inbox`: a WhatsApp item: its vendor, date, reference, memo and lines.
 * `paper`: { kind: 'quote' | 'order', id? }, the same form for a quote or purchase order, which never posts (Phase 4).
 * `from`: a quote or order row; the invoice or bill made from it, its lines filled in.
 */
export function DocumentPanel({ side, parties, partyId: initialParty, accounts, onClose, onSaved, inbox = null, pills = null, paper = null, from = null }) {
  const isBill = side === 'vendor'
  const noun = paper ? (paper.kind === 'quote' ? 'Quote' : 'Purchase Order') : isBill ? 'Bill' : 'Invoice'
  const [loaded, setLoaded] = useState(null), [repeat, setRepeat] = useState(NO_REPEAT)
  const [partyId, setPartyId] = useState(initialParty ?? inbox?.partyId ?? '')
  const party = parties.find(p => p.id === partyId)
  const currency = party?.currency ?? 'PKR'
  const [date, setDate] = useState(inbox?.date ?? todayPk())
  const [due, setDue] = useState(''), [dueTouched, setDueTouched] = useState(false)
  const [rate, setRate] = useState('')
  const [reference, setReference] = useState(inbox?.reference ?? ''), [memo, setMemo] = useState(inbox?.memo ?? '')
  const [lines, setLines] = useState(() => startLines(inbox))
  const [cols, toggleCol] = useLineCols()
  // Record Transaction's line grid (user, 2026-12-17): cost centre, project, location and payee, and on an invoice the service sold
  const payees = useParties()
  const costCentres = useDimension('/accounting/dimensions/cost-centres'), projects = useDimension('/accounting/dimensions/projects')
  const locations = useDimension('/accounting/dimensions/locations'), services = useDimension('/accounting/dimensions/services')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [files, setFiles] = useState([])

  // A quote runs 30 days unless changed; an order has no delivery date until one is given
  useEffect(() => { if (!dueTouched) setDue(paper ? (paper.kind === 'quote' ? plusDays(date, 30) : '') : plusDays(date, party?.termsDays ?? 0)) }, [date, party?.id, dueTouched])
  useEffect(() => { if (party && !paper) savedRate(currency, date).then(r => setRate(p => p || r)) }, [party?.id, date])
  // The quote or order opened again, or the one this invoice or bill is made from
  const sourceId = paper?.id ?? from?.id
  useEffect(() => {
    if (!sourceId) return
    get(`/accounting/papers/item/${sourceId}`).then(p => {
      setLoaded(p); setPartyId(p.party?.id ?? '')
      if (paper) { setDate(p.date); setDue(p.dueDate ?? ''); setDueTouched(true) }
      setReference(paper ? p.reference ?? '' : isBill ? '' : p.reference || p.number); setMemo(p.memo ?? '')
      if (p.amountsAre && p.amountsAre !== 'none') setAmountsAre(p.amountsAre)
      setLines([...p.lines.map(l => ({
        ...blank(), account_id: l.accountId, amount: String(l.amount), description: l.description ?? '', tax_code_id: l.taxCodeId ?? '',
        cost_centre_id: l.costCentreId ?? '', project_id: l.projectId ?? '', location_id: l.locationId ?? '', party_id: l.partyId ?? '', service_id: l.serviceId ?? '',
      })), blank()])
    }).catch(e => setError(errText(e, 'Could not open it.')))
  }, [sourceId])
  const locked = !!(paper?.id && loaded && !loaded.editable)

  const filled = lines.filter(l => l.account_id || Number(l.amount))
  const taxCodes = useTaxCodes(isBill ? 'bill' : 'invoice', lines.some(l => l.tax_code_id)), [amountsAre, setAmountsAre] = useState('exclusive')
  const fig = taxCodes ? taxFigures(filled, taxCodes, amountsAre) : null
  const total = fig ? fig.total : r2(filled.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  // A bill line on an asset class adds assets; an invoice line on one sells them (the asset box under the lines)
  const faList = assetLines(lines, accounts.all, false, !isBill)
  const setFaLine = (i, patch) => setLines(p => p.map((l, x) => (x === i ? { ...l, ...patch } : l)))

  async function save() {
    if (!party) { setError(`Choose a ${isBill ? 'vendor' : 'customer'}.`); return }
    const faErr = paper ? null : assetProblem(faList)
    if (faErr) { setError(faErr); return }
    if (!filled.length || filled.some(l => !l.account_id || !(Number(l.amount) > 0))) { setError('Every line needs an account and an amount.'); return }
    if (!paper && currency !== 'PKR' && !(Number(rate) > 0)) { setError('Enter the exchange rate.'); return }
    setSaving(true); setError('')
    try {
      if (paper) {
        const body = {
          partyId, date, dueDate: due || undefined, referenceNumber: reference || undefined, memo: memo || undefined, amountsAre: taxCodes ? amountsAre : undefined,
          lines: filled.map(l => { const { assets: _a, ...b } = lineBody(l); return { ...b, taxCodeId: taxCodes ? l.tax_code_id || undefined : undefined } }),
        }
        onSaved(await (paper.id ? put(`/accounting/papers/item/${paper.id}`, { ...body, kind: paper.kind }) : post(`/accounting/papers/${paper.kind === 'quote' ? 'quotes' : 'orders'}`, body)))
        return
      }
      onSaved(await saveVia(inbox, 'voucher', from ? `/accounting/papers/item/${from.id}/convert` : '/accounting/vouchers', {
        recurring: from || inbox ? undefined : repeatBody(repeat),
        formType: isBill ? 'bill' : 'invoice', partyId, date, dueDate: due || undefined, currency,
        exchangeRate: currency === 'PKR' ? undefined : Number(rate),
        referenceNumber: reference || undefined, memo: memo || undefined,
        lines: filled.map(l => ({ ...lineBody(l), taxCodeId: taxCodes ? l.tax_code_id || undefined : undefined })), amountsAre: taxCodes ? amountsAre : undefined,
        attachments: attachments(files),
      }))
    } catch (e) { setError(errText(e, `Could not save the ${noun.toLowerCase()}.`)) } finally { setSaving(false) }
  }

  const title = paper ? (paper.id ? `${noun} ${loaded?.number ?? ''}`.trim() : `New ${noun}`) : from ? `${noun} from ${from.number}` : `New ${noun}`
  return (
    <Panel title={title} chip={party ? `${party.name} · ${currency}${paper && loaded ? ` · ${loaded.status}` : ''}` : null} onClose={onClose}
      right={<span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 15 }}>{money(total, currency)}</span>}>
      {/* Laid out as Pay Bills and Deposit (user, 2026-12-11): fields two to a row, attachments beside, memo at the bottom */}
      <HeadFields inbox={inbox} pills={pills} attach={paper ? null : <AttachBox files={files} setFiles={setFiles} />}>
        <Field label={isBill ? 'Vendor' : 'Customer'} required>
          <StyledSelect value={partyId} onChange={setPartyId} placeholder={`Choose a ${isBill ? 'vendor' : 'customer'}`} disabled={!!from || locked}
            options={parties.filter(p => p.isActive !== false).map(p => ({ value: p.id, label: `${p.name}  (${p.currency})` }))} />
        </Field>
        <Field label={paper ? 'Date' : isBill ? 'Bill date' : 'Invoice date'} required><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} /></Field>
        <Field label={paper ? (paper.kind === 'quote' ? 'Valid until' : 'Delivery by') : party ? `Due date, ${termsLabel(party.termsDays)}` : 'Due date'}>
          <input type="date" value={due} onChange={e => { setDue(e.target.value); setDueTouched(true) }} style={inputStyle} />
        </Field>
        <Field label={isBill && !paper ? 'Bill number' : 'Reference'}><input value={reference} onChange={e => setReference(e.target.value)} placeholder={paper ? (paper.kind === 'quote' ? "Customer's reference" : 'Your reference') : isBill ? "Vendor's bill number" : 'PO or reference'} style={inputStyle} /></Field>
        {!paper && <RateField currency={currency} rate={rate} setRate={setRate} />}
      </HeadFields>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ ...sectionTitle, margin: 0 }}>{paper ? (paper.kind === 'quote' ? 'WHAT YOU ARE QUOTING' : 'WHAT YOU ARE ORDERING') : isBill ? 'WHAT THE BILL IS FOR' : 'WHAT YOU SOLD'}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {taxCodes && <AmountsAre value={amountsAre} onChange={setAmountsAre} />}
          <ColumnsButton cols={cols} toggle={toggleCol} />
        </span>
      </div>
      <LineItemsTable lines={lines} setLines={setLines} accounts={accounts.lineAccounts} parties={payees}
        showCostCentre={cols.costCentre} showProject={cols.project} showLocation={cols.location} showPayee={cols.payee}
        costCentres={costCentres} projects={projects} locations={locations} services={services}
        showService={!isBill} showBillable={false} payeeSide={isBill ? 'vendor' : 'customer'} amountLabel={`Amount (${currency})`} taxCodes={taxCodes} />
      {!paper && <AssetPanel list={faList} setLine={setFaLine} date={date} />}
      {from && loaded?.kind === 'order' && loaded.billed > 0 && (
        <div style={{ marginTop: 10, fontSize: 12.5, color: NAVY }}>{money(loaded.remaining, currency)} of {money(loaded.total, currency)} is left to bill on {loaded.number}. Change the amounts to bill part of it.</div>
      )}
      {locked && <div style={{ marginTop: 10, fontSize: 12.5, color: '#B91C1C', fontWeight: 600 }}>{loaded.number} has {paper.kind === 'quote' ? 'an invoice' : 'bills'} made from it or is closed, so it cannot change.</div>}
      {!paper && !from && !inbox && <RepeatBox value={repeat} onChange={setRepeat} />}

      <Footer memo={memo} setMemo={setMemo}>
        <Totals rows={[
          fig && ['Subtotal', money(fig.net, currency)],
          fig && ['Tax', money(fig.tax, currency)],
          ['Total', money(total, currency), NAVY, true],
          !paper && currency !== 'PKR' && Number(rate) > 0 && ['In rupees', money(total * Number(rate))],
        ]} />
        <Actions onClose={onClose} onSave={save} saving={saving} disabled={!total || locked} label={`Save ${noun.toLowerCase()}`} error={error} />
      </Footer>
    </Panel>
  )
}

// ── Credit Memo ───────────────────────────────────────────────────────────────
const REVERSALS = ['Invoice reversal', 'Bill reversal'], NEW_CUSTOMER = 'new'
const REASONS = {
  customer: ['Sales return', 'Invoice reversal', 'Discount or allowance', 'Other'].map(r => ({ value: r, label: r })),
  vendor:   ['Bill forgiven', 'Purchase return', 'Bill reversal', 'Discount received', 'Other'].map(r => ({ value: r, label: r })),
}
const SIDE_OPTIONS = [{ value: 'customer', label: 'A customer: Credit Note on invoices' }, { value: 'vendor', label: 'A vendor: Debit Note on bills' }]
/**
 * Takes an amount off what a customer owes, as QuickBooks' Credit Memo, on its own voucher (CM) that says why
 * (user, 2026-12-19). The reason picks the account; ticking invoices fills the lines (a reversal copies the
 * invoice's own) until an amount is typed. What is not put on an invoice stays as the customer's credit.
 */
export function CreditMemoPanel({ parties, partyId: initialParty, accounts, onClose, onSaved, inbox = null, pills = null, side: firstSide = 'customer', writeOff = false }) {
  // writeOff: Bad Debt Write-off (WO), a customer's invoices the business gives up on, wholly on those invoices (user, 2026-12-23)
  // vendor: a vendor credit (VC) that takes an amount off bills, e.g. a bill the vendor forgives (user, 2026-12-23)
  const [side, setSide] = useState(firstSide), vendor = side === 'vendor'
  const [other, setOther] = useState(null)   // the other side's parties, once that side is picked
  useEffect(() => { setOther(null); if (side !== firstSide) get(`/accounting/centre/${vendor ? 'vendors' : 'customers'}`).then(d => setOther(d.parties)).catch(() => {}) }, [side])
  const list = side === firstSide ? parties : other ?? []
  const who = vendor ? 'vendor' : 'customer', docWord = vendor ? 'bill' : 'invoice'
  const noun = writeOff ? 'Bad Debt Write-off' : vendor ? 'Debit Note' : 'Credit Note'
  const [partyId, setPartyId] = useState(initialParty ?? inbox?.partyId ?? '')
  const [added, setAdded] = useState([]), [adding, setAdding] = useState(false)
  const customers = [...list, ...added.filter(a => !list.some(p => p.id === a.id))]
  const party = customers.find(p => p.id === partyId), currency = party?.currency ?? 'PKR'
  const [date, setDate] = useState(inbox?.date ?? todayPk()), [reason, setReason] = useState(writeOff ? 'Bad debt' : ''), [rate, setRate] = useState('')
  const [reference, setReference] = useState(inbox?.reference ?? ''), [memo, setMemo] = useState(inbox?.memo ?? '')
  const [lines, setLines] = useState(() => startLines(inbox))
  const [docs, setDocs] = useState([]), [picked, setPicked] = useState({}), [amounts, setAmounts] = useState({})
  const [books, setBooks] = useState(null)   // the Bad Debts and Sales Returns accounts
  const [cols, toggleCol] = useLineCols()
  const payees = useParties()
  const costCentres = useDimension('/accounting/dimensions/cost-centres'), projects = useDimension('/accounting/dimensions/projects')
  const locations = useDimension('/accounting/dimensions/locations'), services = useDimension('/accounting/dimensions/services')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [files, setFiles] = useState([])

  useEffect(() => { get('/accounting/credit-memo-accounts').then(setBooks).catch(() => {}) }, [])
  // A write-off starts on the Bad Debts account
  useEffect(() => { if (writeOff && books) setLines(ls => ls.map((l, i) => (i === 0 && !l.account_id ? { ...l, account_id: books.badDebt.id } : l))) }, [books])
  useEffect(() => {
    if (!partyId) return
    let on = true   // another customer picked meanwhile: this answer is dropped
    get(`/accounting/open-items/${who}s/${partyId}`).then(d => on && setDocs(d.documents)).catch(() => on && setError(`Could not load the open ${docWord}s.`))
    return () => { on = false }
  }, [partyId, side])
  useEffect(() => { if (party) savedRate(currency, date).then(r => setRate(p => p || r)) }, [party?.id, date])

  const filled = lines.filter(l => l.account_id || Number(l.amount))
  const taxCodes = useTaxCodes(writeOff ? 'write_off' : vendor ? 'vendor_credit' : 'credit_memo', lines.some(l => l.tax_code_id)), [amountsAre, setAmountsAre] = useState('exclusive')
  const fig = taxCodes ? taxFigures(filled, taxCodes, amountsAre) : null
  const entered = r2(filled.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  const total = fig ? fig.total : entered
  useEffect(() => { setAmounts(spread(total, docs, picked)) }, [total, docs, picked])
  const applied = r2(docs.reduce((s, d) => s + (Number(amounts[d.id]) || 0), 0)), left = r2(total - applied)

  const accountOf = (why) => ({ 'Bad debt': books?.badDebt.id, 'Sales return': books?.salesReturn.id, 'Discount or allowance': books?.salesReturn.id,
    'Bill forgiven': books?.writtenBack?.id, 'Discount received': books?.discountReceived?.id })[why] ?? ''
  // These accounts may have been made just now, after the chart was read
  const made = books ? Object.values(books).filter(Boolean).filter(a => !accounts.lineAccounts.some(x => x.id === a.id)).map(a => ({ id: a.id, account_code: a.accountCode, account_name: a.accountName })) : []

  const auto = useRef(0), turn = useRef(0)   // the total the ticks filled in; the latest fill wins
  const ours = entered === auto.current      // no amount typed since, so the ticks may fill the lines again
  async function fill(p, why) {
    const on = docs.filter(d => p[d.id]), mine = ++turn.current
    let next
    if (REVERSALS.includes(why) && on.length) {
      try {
        const vs = await Promise.all(on.map(d => get(`/accounting/vouchers/${d.id}`)))
        if (mine !== turn.current) return
        const own = (v, l) => Number(vendor ? (v.currency === 'PKR' ? l.debitPkr : l.foreignDebit) : (v.currency === 'PKR' ? l.creditPkr : l.foreignCredit)) || 0
        next = vs.flatMap(v => v.lines.filter(l => !l.isTax).map(l => ({
          // An invoice's own lines are its credits (income); a bill's are its debits (expenses)
          ...blank(), account_id: l.accountId, amount: own(v, l) ? String(r2(own(v, l) + (v.amountsAre === 'inclusive' && Number(l.taxAmount) > 0 ? Number(l.taxAmount) : 0))) : '', description: l.description || `Reversal of ${v.voucherNumber}`,
          cost_centre_id: l.costCentreId ?? '', project_id: l.projectId ?? '', location_id: l.locationId ?? '', party_id: l.partyId ?? '', service_id: l.serviceId ?? '', tax_code_id: l.taxCodeId ?? '',
        })).filter(l => l.amount))
        const taxedDoc = vs.find(v => v.amountsAre && v.amountsAre !== 'none')
        if (taxedDoc) setAmountsAre(taxedDoc.amountsAre)
        if (currency !== 'PKR') setRate(String(on[0].exchangeRate))   // the invoice's own rate, so no exchange difference
      } catch (e) { setError(errText(e, `Could not read the ${docWord}.`)); return }
    } else {
      const first = REVERSALS.includes(reason) ? blank() : lines[0] ?? blank()
      next = [{ ...first, account_id: why === reason && first.account_id ? first.account_id : accountOf(why), amount: on.length ? String(r2(on.reduce((s, d) => s + d.open, 0))) : '' }, blank()]
    }
    auto.current = r2(next.reduce((s, l) => s + (Number(l.amount) || 0), 0))
    setLines(next)
  }
  const pick = (p) => { setPicked(p); if (ours) fill(p, reason) }
  function pickReason(why) {
    setReason(why)
    if (ours) { fill(picked, why); return }
    const from = accountOf(reason), to = accountOf(why)
    if (to) setLines(ls => ls.map(l => (Number(l.amount) && (!l.account_id || l.account_id === from) ? { ...l, account_id: to } : l)))
  }
  function pickSide(s) {
    if (s === side) return
    setSide(s); setPartyId(''); setAdded([]); setDocs([]); setPicked({}); setReason(''); setRate('')
    turn.current++; auto.current = 0; if (ours) setLines([blank(), blank()])
  }
  function pickParty(id) {
    if (id === NEW_CUSTOMER) { setAdding(true); return }
    if (id === partyId) return
    setPartyId(id); setDocs([]); setPicked({}); setRate('')
    if (ours) { turn.current++; auto.current = 0; setLines([{ ...blank(), account_id: accountOf(reason) }, blank()]) }
  }

  // A debit note back to a vendor on an asset class takes the asset's cost down or returns it; a credit note puts one back
  const faList = assetLines(lines, accounts.all, false, vendor)
  async function save() {
    if (!party) { setError(`Choose a ${who}.`); return }
    if (!reason) { setError('Choose the reason.'); return }
    const faErr = assetProblem(faList)
    if (faErr) { setError(faErr); return }
    if (!filled.length || filled.some(l => !l.account_id || !(Number(l.amount) > 0))) { setError('Every line needs an account and an amount.'); return }
    if (left < -0.001) { setError(`More is put on ${docWord}s than the credit is for.`); return }
    if (writeOff && Math.abs(left) > 0.001) { setError('Put the whole write-off on the invoices it writes off.'); return }
    if (currency !== 'PKR' && !(Number(rate) > 0)) { setError('Enter the exchange rate.'); return }
    setSaving(true); setError('')
    try {
      onSaved(await saveVia(inbox, 'credit-memo', '/accounting/credit-memos', {
        side, partyId, date, reason, currency, exchangeRate: currency === 'PKR' ? undefined : Number(rate),
        referenceNumber: reference || undefined, memo: memo || undefined,
        lines: filled.map(l => ({ ...lineBody(l), taxCodeId: taxCodes ? l.tax_code_id || undefined : undefined })), amountsAre: taxCodes ? amountsAre : undefined,
        applications: applications(amounts), attachments: attachments(files),
      }))
    } catch (e) { setError(errText(e, `Could not save the ${noun.toLowerCase()}.`)) } finally { setSaving(false) }
  }

  return (
    <Panel title={noun} chip={party ? `${party.name} · ${currency}` : writeOff ? 'WO' : vendor ? 'VC' : 'CM'} onClose={onClose}
      right={<span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 15 }}>{money(total, currency)}</span>}>
      <HeadFields inbox={inbox} pills={pills} attach={<AttachBox files={files} setFiles={setFiles} />}>
        {!writeOff && <Field label="Note for" required><StyledSelect value={side} onChange={pickSide} options={SIDE_OPTIONS} /></Field>}
        <Field label={vendor ? 'Vendor' : 'Customer'} required>
          <StyledSelect value={partyId} onChange={pickParty} placeholder={`Choose a ${who}`}
            options={[...customers.filter(p => p.isActive !== false).map(p => ({ value: p.id, label: `${p.name}  (${p.currency})` })), { value: NEW_CUSTOMER, label: `+ Add new ${who}` }]} />
        </Field>
        <Field label="Date" required><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} /></Field>
        {!writeOff && <Field label="Reason" required><StyledSelect value={reason} onChange={pickReason} placeholder="Why is it credited?" options={REASONS[side]} /></Field>}
        <Field label="Reference"><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Optional" style={inputStyle} /></Field>
        <RateField currency={currency} rate={rate} setRate={setRate} />
      </HeadFields>

      <div style={{ ...sectionTitle, marginTop: 0 }}>1. {vendor ? 'BILLS' : 'INVOICES'} {writeOff ? 'WRITTEN OFF' : 'THIS NOTE IS FOR'}</div>
      {!party ? empty(`Choose a ${who} to see their open ${docWord}s.`) : !docs.length ? empty(writeOff ? 'No open invoices to write off.' : `No open ${docWord}s. The whole amount stays as credit for future ${docWord}s.`) : (
        <InvoicePicks list={docs} currency={currency} picked={picked} amounts={amounts} setAmounts={setAmounts} label="Credit" docLabel={vendor ? 'Bill' : 'Invoice'}
          toggle={id => pick({ ...picked, [id]: !picked[id] })}
          toggleAll={() => pick(Object.fromEntries(docs.map(d => [d.id, !docs.every(x => picked[x.id])])))} />
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '18px 0 8px' }}>
        <span style={{ ...sectionTitle, margin: 0 }}>2. {writeOff ? 'WHERE IT IS BOOKED' : 'WHAT IS CREDITED'}</span>
        <ColumnsButton cols={cols} toggle={toggleCol} />
      </div>
      <LineItemsTable lines={lines} setLines={setLines} accounts={[...accounts.lineAccounts, ...made]} parties={payees}
        showCostCentre={cols.costCentre} showProject={cols.project} showLocation={cols.location} showPayee={cols.payee}
        costCentres={costCentres} projects={projects} locations={locations} services={services}
        showService showBillable={false} payeeSide={who} amountLabel={`Amount (${currency})`} />
      <AssetPanel list={faList} setLine={(i, patch) => setLines(p => p.map((l, x) => (x === i ? { ...l, ...patch } : l)))} date={date} />

      <Footer memo={memo} setMemo={setMemo}>
        <Totals rows={[
          fig && ['Subtotal', money(fig.net, currency)],
          fig && ['Tax', money(fig.tax, currency)],
          [`${noun} total`, money(total, currency)],
          currency !== 'PKR' && Number(rate) > 0 && ['In rupees', money(total * Number(rate))],
          [`Put on ${docWord}s`, money(applied, currency), '#16a34a'],
          [`Left as ${who} credit`, money(left, currency), left < -0.001 ? '#D62828' : left > 0.001 ? '#5B21B6' : '#16a34a', true],
        ]} />
        <Actions onClose={onClose} onSave={save} saving={saving} disabled={!total || left < -0.001} label={`Save ${noun.toLowerCase()}`} error={error} />
      </Footer>
      {adding && <PartyModal side={who} onClose={() => setAdding(false)} onSaved={p => { setAdding(false); setAdded(a => [...a, p]); pickParty(p.id) }} />}
    </Panel>
  )
}

// ── Receive Payment ───────────────────────────────────────────────────────────
export function ReceivePaymentPanel({ party, accounts, onClose, onSaved }) {
  const currency = party.currency
  const [docs, setDocs] = useState(null), [credits, setCredits] = useState([])
  const [picked, setPicked] = useState({}), [amounts, setAmounts] = useState({})
  const [received, setReceived] = useState('')
  const [date, setDate] = useState(todayPk()), [method, setMethod] = useState('Bank transfer'), [reference, setReference] = useState('')
  const [depositTo, setDepositTo] = useState(''), [rate, setRate] = useState(''), [memo, setMemo] = useState('')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [files, setFiles] = useState([])
  const whtCodes = useWhtCodes('customer'), [whtCode, setWhtCode] = useState(''), [whtAmt, setWhtAmt] = useState('')

  useEffect(() => {
    get(`/accounting/open-items/customers/${party.id}`).then(d => {
      setDocs(d.documents); setCredits(d.credits)
      setPicked(Object.fromEntries(d.documents.map(x => [x.id, true])))
    }).catch(() => setDocs([]))
  }, [party.id])
  useEffect(() => { if (!depositTo && accounts.uf) setDepositTo(accounts.uf.id) }, [accounts.uf])
  useEffect(() => { savedRate(currency, date).then(r => setRate(p => p || r)) }, [date])

  const list = docs ?? []
  const amountRecv = Number(received) || 0
  const applied = r2(Object.values(amounts).reduce((s, a) => s + (Number(a) || 0), 0))
  const credit = r2(amountRecv - applied)
  const openTotal = r2(list.reduce((s, d) => s + d.open, 0))
  const onAmount = (v) => { setReceived(v); setAmounts(spread(v, list, picked)) }
  const toggle = (id) => { const p = { ...picked, [id]: !picked[id] }; setPicked(p); setAmounts(spread(received, list, p)) }
  const toggleAll = () => { const on = !list.every(d => picked[d.id]); const p = Object.fromEntries(list.map(d => [d.id, on])); setPicked(p); setAmounts(spread(received, list, p)) }
  const depositOptions = [...(accounts.uf ? [{ value: accounts.uf.id, label: 'Undeposited Funds (deposit later)' }] : []), ...accounts.banks]
  const withheld = whtAmountOf(whtCodes, whtCode, whtAmt, amountRecv)

  async function save() {
    if (amountRecv <= 0) { setError('Enter the amount received.'); return }
    if (credit < -0.001) { setError('More is applied than was received.'); return }
    if (currency !== 'PKR' && !(Number(rate) > 0)) { setError('Enter the exchange rate.'); return }
    setSaving(true); setError('')
    try {
      onSaved(await post('/accounting/receive-payment', {
        partyId: party.id, date, amount: amountRecv, method, reference: reference || undefined, memo: memo || undefined,
        depositToId: depositTo || undefined, exchangeRate: currency === 'PKR' ? undefined : Number(rate), applications: applications(amounts),
        whtCodeId: whtCode || undefined, whtAmount: whtCode && whtAmt !== '' ? Number(whtAmt) : undefined,
        attachments: attachments(files),
      }))
    } catch (e) { setError(errText(e, 'Could not record the payment.')) } finally { setSaving(false) }
  }

  return (
    <Panel title="Receive Payment" chip={`${party.name} · ${currency}`} onClose={onClose}
      right={<span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 14 }}>{money(openTotal, currency)}</span><span style={{ color: '#CBD5E1', fontWeight: 600, fontSize: 12 }}>Open balance</span></span>}>
      <HeadFields attach={<AttachBox files={files} setFiles={setFiles} />} below={<>
        {depositTo === accounts.uf?.id && <p style={{ margin: '0 0 8px', fontSize: 11.5, color: '#5B21B6', fontWeight: 600 }}>The payment waits in Undeposited Funds until you make a Deposit, so several cheques can go to the bank as one deposit.</p>}
        <div style={{ ...sectionTitle, margin: '4px 0 0' }}>OUTSTANDING INVOICES</div>
      </>}>
        <Field label={whtCode ? `Amount settled, before tax (${currency})` : `Amount received (${currency})`} required><MoneyInput value={received} onChange={onAmount} placeholder="0.00" style={inputStyle} autoFocus /></Field>
        <Field label="Payment date" required><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} /></Field>
        <Field label="Deposit to"><StyledSelect value={depositTo} onChange={setDepositTo} options={depositOptions} /></Field>
        <Field label="Method"><StyledSelect value={method} onChange={setMethod} options={METHODS} /></Field>
        <Field label="Reference"><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Cheque or transfer no." style={inputStyle} /></Field>
        <RateField currency={currency} rate={rate} setRate={setRate} />
        {whtCodes && <Field label="Tax withheld by the customer"><StyledSelect value={whtCode} onChange={v => { setWhtCode(v); setWhtAmt('') }} options={[{ value: '', label: 'None' }, ...whtCodes.map(c => ({ value: c.id, label: c.name }))]} /></Field>}
        {whtCodes && whtCode && <Field label={`Tax withheld (${currency})`}><MoneyInput value={whtAmt} onChange={setWhtAmt} placeholder={withheld.toFixed(2)} style={inputStyle} /></Field>}
      </HeadFields>
      {docs === null ? empty('Loading…') : !list.length ? empty('Nothing open. The whole amount stays as credit for future invoices.') : (
        <InvoicePicks list={list} currency={currency} picked={picked} toggle={toggle} toggleAll={toggleAll} amounts={amounts} setAmounts={setAmounts} label="Payment" />
      )}
      {credits.length > 0 && (
        <p style={{ margin: '8px 0 0', fontSize: 11.5, color: '#5B21B6', fontWeight: 600 }}>
          {party.name} has unused credit on {credits.map(c => `${c.number} (${money(c.unapplied, currency)})`).join(', ')}. Use Apply credit on that payment to settle invoices with it.
        </p>
      )}
      <Footer memo={memo} setMemo={setMemo}>
        <Totals rows={[
          ['Amount received', money(amountRecv, currency)],
          withheld > 0 && ['Tax withheld', money(withheld, currency)],
          withheld > 0 && ['Money received', money(r2(amountRecv - withheld), currency)],
          ['Applied to invoices', money(applied, currency), '#16a34a'],
          ['Credit left on account', money(credit, currency), credit < -0.001 ? '#D62828' : credit > 0.001 ? '#5B21B6' : '#16a34a', true],
        ]} />
        <Actions onClose={onClose} onSave={save} saving={saving} disabled={amountRecv <= 0 || credit < -0.001} label={`Record ${money(amountRecv, currency)}`} color="#16a34a" error={error} />
      </Footer>
    </Panel>
  )
}

// ── Apply a payment's leftover credit ─────────────────────────────────────────
export function ApplyCreditPanel({ side, payment, onClose, onSaved }) {
  const cur = payment.currency
  const [docs, setDocs] = useState(null), [amounts, setAmounts] = useState({})
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    get(`/accounting/open-items/${side === 'vendor' ? 'vendors' : 'customers'}/${payment.party.id}`).then(d => {
      setDocs(d.documents); setAmounts(spread(payment.unapplied, d.documents, Object.fromEntries(d.documents.map(x => [x.id, true]))))
    }).catch(() => setDocs([]))
  }, [payment.id])
  const applied = r2(Object.values(amounts).reduce((s, a) => s + (Number(a) || 0), 0))
  const left = r2(payment.unapplied - applied)
  async function save() {
    setSaving(true); setError('')
    try { await post(`/accounting/payments/${payment.id}/apply`, { applications: applications(amounts) }); onSaved() }
    catch (e) { setError(errText(e, 'Could not apply the credit.')) } finally { setSaving(false) }
  }
  const docName = side === 'vendor' ? 'bills' : 'invoices'
  return (
    <Panel title="Apply Credit" chip={`${payment.number} · ${payment.party.name}`} onClose={onClose}
      right={<span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 14 }}>{money(payment.unapplied, cur)} <span style={{ color: '#CBD5E1', fontWeight: 600, fontSize: 12 }}>available</span></span>}>
      {docs === null ? empty('Loading…') : !docs.length ? empty(`No open ${docName} to apply this credit to.`) : (
        <div style={box}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 520 }}>
            <thead><tr><th style={{ ...headCell, textAlign: 'left' }}>{side === 'vendor' ? 'Bill' : 'Invoice'}</th><th style={headCell}>Due date</th><th style={headCell}>Open balance</th><th style={{ ...headCell, width: 130 }}>Apply</th></tr></thead>
            <tbody>
              {docs.map(d => (
                <tr key={d.id}>
                  <td style={{ ...cell, fontWeight: 700, color: TEAL }}>{d.number}</td>
                  <td style={{ ...cell, textAlign: 'center', color: '#64748B' }}>{fmtDate(d.dueDate)}</td>
                  <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{money(d.open, cur)}</td>
                  <td style={cell}><MoneyInput value={amounts[d.id] ?? ''} placeholder="0.00" onChange={v => setAmounts(a => ({ ...a, [d.id]: v }))} style={numIn} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Totals rows={[['Applying', money(applied, cur), '#16a34a'], ['Credit left', money(left, cur), left < -0.001 ? '#D62828' : '#5B21B6', true]]} />
      <Actions onClose={onClose} onSave={save} saving={saving} disabled={applied <= 0 || left < -0.001} label={`Apply ${money(applied, cur)}`} color="#7B2D8E" error={error} />
    </Panel>
  )
}

// ── Pay Bills ─────────────────────────────────────────────────────────────────
/** `inbox`: a WhatsApp item paying this vendor: its date, account and memo, and the bills its amount pays, ticked. */
export function PayBillsPanel({ vendor, accounts, onClose, onSaved, inbox = null, pills = null }) {
  const [bills, setBills] = useState(null), [allVendors, setAllVendors] = useState(!vendor)
  const [picked, setPicked] = useState({}), [amounts, setAmounts] = useState({})
  const [account, setAccount] = useState(''), [date, setDate] = useState(inbox?.date ?? todayPk()), [method, setMethod] = useState('Bank transfer')
  const [reference, setReference] = useState(inbox?.reference ?? ''), [memo, setMemo] = useState(inbox?.memo ?? ''), [rate, setRate] = useState('')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [files, setFiles] = useState([])
  const whtCodes = useWhtCodes('vendor'), [whtCode, setWhtCode] = useState(''), [whtAmt, setWhtAmt] = useState('')
  useEffect(() => {
    get('/accounting/open-documents/vendors').then(list => {
      setBills(list)
      if (inbox?.amount && vendor) { const p = pickFor(inbox.amount, list.filter(b => b.party?.id === vendor.id)); setPicked(p.picked); setAmounts(p.amounts) }
    }).catch(() => setBills([]))
  }, [])
  useEffect(() => { if (!account && accounts.banks[0]) setAccount((accounts.banks.find(b => b.value === inbox?.paymentAccountId) ?? accounts.banks[0]).value) }, [accounts.banks])

  const shown = (bills ?? []).filter(b => allVendors || b.party?.id === vendor?.id)
  const chosen = (bills ?? []).filter(b => picked[b.id])
  const currency = chosen[0]?.currency ?? (vendor?.currency ?? 'PKR')
  useEffect(() => { savedRate(currency, date).then(r => setRate(r)) }, [currency, date])
  const total = r2(chosen.reduce((s, b) => s + (Number(amounts[b.id]) || 0), 0))
  const vendors = new Set(chosen.map(b => b.party?.id)).size
  // The tax withheld: typed for one vendor, else the rate on each vendor's payment (as the API works it out)
  const perVendor = Object.values(chosen.reduce((m, b) => ({ ...m, [b.party?.id]: r2((m[b.party?.id] ?? 0) + (Number(amounts[b.id]) || 0)) }), {}))
  const withheld = !whtCode ? 0 : vendors === 1 ? whtAmountOf(whtCodes, whtCode, whtAmt, total) : r2(perVendor.reduce((s, a) => s + whtAmountOf(whtCodes, whtCode, '', a), 0))
  const toggle = (b) => {
    const on = !picked[b.id]
    setPicked(p => ({ ...p, [b.id]: on }))
    setAmounts(a => ({ ...a, [b.id]: on ? String(b.open) : '' }))
  }

  async function save() {
    if (!account) { setError('Choose the account to pay from.'); return }
    if (currency !== 'PKR' && !(Number(rate) > 0)) { setError('Enter the exchange rate.'); return }
    setSaving(true); setError('')
    try {
      onSaved(await saveVia(inbox, 'pay-bills', '/accounting/pay-bills', {
        paymentAccountId: account, date, method, reference: reference || undefined, memo: memo || undefined,
        exchangeRate: currency === 'PKR' ? undefined : Number(rate),
        applications: chosen.map(b => ({ targetId: b.id, amount: r2(amounts[b.id]) })).filter(a => a.amount > 0),
        whtCodeId: whtCode || undefined, whtAmount: whtCode && vendors === 1 && whtAmt !== '' ? Number(whtAmt) : undefined,
        attachments: attachments(files),
      }))
    } catch (e) { setError(errText(e, 'Could not pay the bills.')) } finally { setSaving(false) }
  }

  return (
    <Panel title="Pay Bills" chip={vendor && !allVendors ? vendor.name : 'All vendors'} onClose={onClose}
      right={<span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 15 }}>{money(total, currency)}</span>}>
      <HeadFields inbox={inbox} pills={pills} attach={<AttachBox files={files} setFiles={setFiles} />} below={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
          <span style={{ ...sectionTitle, margin: 0 }}>OPEN BILLS, OLDEST DUE FIRST</span>
          {vendor && <label style={{ fontSize: 12, color: NAVY, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={allVendors} onChange={() => setAllVendors(v => !v)} style={check} /> Show every vendor
          </label>}
        </div>
      }>
        <Field label="Pay from" required><StyledSelect value={account} onChange={setAccount} options={accounts.bankNames} placeholder="Bank or cash account" /></Field>
        <Field label="Payment date" required><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} /></Field>
        <CurrencyBox currency={currency} />
        <Field label="Method"><StyledSelect value={method} onChange={setMethod} options={METHODS} /></Field>
        <BalanceBox accountId={account} />
        <Field label="Reference"><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Cheque or transfer no." style={inputStyle} /></Field>
        <RateField currency={currency} rate={rate} setRate={setRate} />
        {whtCodes && <Field label="Tax withheld"><StyledSelect value={whtCode} onChange={v => { setWhtCode(v); setWhtAmt('') }} options={[{ value: '', label: 'None' }, ...whtCodes.map(c => ({ value: c.id, label: c.name }))]} /></Field>}
        {whtCodes && whtCode && vendors <= 1 && <Field label={`Tax withheld (${currency})`}><MoneyInput value={whtAmt} onChange={setWhtAmt} placeholder={withheld.toFixed(2)} style={inputStyle} /></Field>}
      </HeadFields>
      {bills === null ? empty('Loading…') : !shown.length ? empty('No open bills.') : (
        <div style={box}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 700 }}>
            <thead><tr>
              <th style={{ ...headCell, width: 36 }} /><th style={{ ...headCell, textAlign: 'left' }}>Vendor</th><th style={headCell}>Bill</th>
              <th style={headCell}>Due date</th><th style={headCell}>Status</th><th style={headCell}>Open balance</th><th style={{ ...headCell, width: 130 }}>Payment</th>
            </tr></thead>
            <tbody>
              {shown.map(b => {
                const blocked = chosen.length > 0 && !picked[b.id] && b.currency !== currency
                return (
                  <tr key={b.id} style={{ opacity: picked[b.id] ? 1 : blocked ? 0.35 : 0.7 }} title={blocked ? `Pay ${currency} bills and ${b.currency} bills separately` : undefined}>
                    <td style={{ ...cell, textAlign: 'center' }}><input type="checkbox" disabled={blocked} checked={!!picked[b.id]} onChange={() => toggle(b)} style={check} /></td>
                    <td style={{ ...cell, fontWeight: 700 }}>{b.party?.name}</td>
                    <td style={{ ...cell, textAlign: 'center', color: TEAL, fontWeight: 700 }}>{b.number}{b.reference ? <div style={{ fontSize: 10.5, color: '#94A3B8', fontWeight: 400 }}>{b.reference}</div> : null}</td>
                    <td style={{ ...cell, textAlign: 'center', color: b.status === 'Overdue' ? '#B91C1C' : '#64748B' }}>{fmtDate(b.dueDate)}</td>
                    <td style={{ ...cell, textAlign: 'center' }}><StatusChip status={b.status} days={b.daysOverdue} /></td>
                    <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{money(b.open, b.currency)}</td>
                    <td style={cell}><MoneyInput disabled={!picked[b.id]} value={amounts[b.id] ?? ''} placeholder="0.00" onChange={v => setAmounts(a => ({ ...a, [b.id]: v }))} style={numIn} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <Footer memo={memo} setMemo={setMemo}>
        <Totals rows={[
          ['Bills selected', String(chosen.length)],
          vendors > 1 && ['Payments to be made', `${vendors}, one per vendor`],
          ['Total payment', money(total, currency), NAVY, true],
          withheld > 0 && ['Tax withheld', money(withheld, currency)],
          withheld > 0 && ['Paid from the bank', money(r2(total - withheld), currency)],
          diffRow(inbox, total, currency),
        ]} />
        <Actions onClose={onClose} onSave={save} saving={saving} disabled={total <= 0} label={`Pay ${money(total, currency)}`} color="#16a34a" error={error} />
      </Footer>
    </Panel>
  )
}

// ── Deposit ───────────────────────────────────────────────────────────────────
/** `inbox`: a WhatsApp item: its date, account and memo; its customer's waiting payment of that amount ticked, else the invoices it pays. */
export function DepositPanel({ accounts, parties, onClose, onSaved, inbox = null, pills = null }) {
  const [payments, setPayments] = useState(null), [invoices, setInvoices] = useState(null)
  const [picked, setPicked] = useState({}), [invAmounts, setInvAmounts] = useState({})
  const [lines, setLines] = useState([])
  const [bank, setBank] = useState(''), [date, setDate] = useState(inbox?.date ?? todayPk()), [reference, setReference] = useState(inbox?.reference ?? ''), [memo, setMemo] = useState(inbox?.memo ?? ''), [rate, setRate] = useState('')
  const [method, setMethod] = useState('Bank transfer')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [files, setFiles] = useState([])
  const prefilled = useRef(!inbox?.partyId || !inbox?.amount)
  useEffect(() => {
    get('/accounting/undeposited').then(setPayments).catch(() => setPayments([]))
    get('/accounting/open-documents/customers').then(setInvoices).catch(() => setInvoices([]))
  }, [])
  useEffect(() => {
    if (prefilled.current || !payments || !invoices) return
    prefilled.current = true
    const same = payments.find(p => p.party?.id === inbox.partyId && Math.abs(p.total - inbox.amount) < 0.01)
    if (same) { setPicked({ [same.id]: true }); return }
    const p = pickFor(inbox.amount, invoices.filter(i => i.party?.id === inbox.partyId))
    setPicked(p.picked); setInvAmounts(p.amounts)
  }, [payments, invoices])
  useEffect(() => { if (!bank && accounts.banks[0]) setBank((accounts.banks.find(b => b.value === inbox?.paymentAccountId) ?? accounts.banks[0]).value) }, [accounts.banks])

  const pays = (payments ?? []).filter(p => picked[p.id])
  const invs = (invoices ?? []).filter(i => picked[i.id])
  const currency = pays[0]?.currency ?? invs[0]?.currency ?? 'PKR'
  useEffect(() => { savedRate(currency, date).then(r => setRate(r)) }, [currency, date])
  const lineTotal = r2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  const total = r2(pays.reduce((s, p) => s + p.total, 0) + invs.reduce((s, i) => s + (Number(invAmounts[i.id]) || 0), 0) + lineTotal)
  const blocked = (cur) => (pays.length + invs.length) > 0 && cur !== currency
  const needRate = currency !== 'PKR' && (invs.length > 0 || lines.length > 0)
  const toggleInv = (i) => { const on = !picked[i.id]; setPicked(p => ({ ...p, [i.id]: on })); setInvAmounts(a => ({ ...a, [i.id]: on ? String(i.open) : '' })) }
  const setLine = (i, k, v) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  // Other funds pick the account by code or by name, as on Record Transaction
  const otherIds = new Set(accounts.others.map(o => o.value))
  const otherAccs = accounts.all.filter(a => otherIds.has(a.id))

  async function save() {
    if (!bank) { setError('Choose the bank account the money went into.'); return }
    if (needRate && !(Number(rate) > 0)) { setError('Enter the exchange rate.'); return }
    setSaving(true); setError('')
    try {
      onSaved(await saveVia(inbox, 'deposit', '/accounting/deposits', {
        bankAccountId: bank, date, method, reference: reference || undefined, memo: memo || undefined, currency,
        exchangeRate: currency === 'PKR' ? undefined : Number(rate) || undefined,
        paymentIds: pays.map(p => p.id),
        invoices: invs.map(i => ({ targetId: i.id, amount: r2(invAmounts[i.id]) })).filter(i => i.amount > 0),
        lines: lines.filter(l => l.accountId || Number(l.amount)).map(l => ({ accountId: l.accountId, amount: Number(l.amount) || 0, description: l.description || undefined, partyId: l.partyId || undefined })),
        attachments: attachments(files),
      }))
    } catch (e) { setError(errText(e, 'Could not save the deposit.')) } finally { setSaving(false) }
  }

  return (
    <Panel title="Deposit" onClose={onClose} right={<span style={{ fontWeight: 900, color: '#F1F5F9', fontSize: 15 }}>{money(total, currency)}</span>}>
      <HeadFields inbox={inbox} pills={pills} attach={<AttachBox files={files} setFiles={setFiles} />} below={<div style={{ ...sectionTitle, margin: '4px 0 0' }}>1. PAYMENTS WAITING IN UNDEPOSITED FUNDS</div>}>
        <Field label="Deposit to" required><StyledSelect value={bank} onChange={setBank} options={accounts.bankNames} placeholder="Bank account" /></Field>
        <Field label="Deposit date" required><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inputStyle} /></Field>
        <CurrencyBox currency={currency} />
        <Field label="Method"><StyledSelect value={method} onChange={setMethod} options={METHODS} /></Field>
        <BalanceBox accountId={bank} />
        <Field label="Deposit slip no."><input value={reference} onChange={e => setReference(e.target.value)} style={inputStyle} /></Field>
        {needRate && <RateField currency={currency} rate={rate} setRate={setRate} />}
      </HeadFields>

      {payments === null ? empty('Loading…') : !payments.length ? empty('No payments are waiting. Payments received into Undeposited Funds show here.') : (
        <div style={box}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 620 }}>
            <thead><tr><th style={{ ...headCell, width: 36 }} /><th style={headCell}>Date</th><th style={headCell}>Payment</th><th style={{ ...headCell, textAlign: 'left' }}>Received from</th><th style={headCell}>Method</th><th style={headCell}>Amount</th></tr></thead>
            <tbody>
              {payments.map(p => (
                <tr key={p.id} style={{ opacity: picked[p.id] ? 1 : blocked(p.currency) ? 0.35 : 0.75 }}>
                  <td style={{ ...cell, textAlign: 'center' }}><input type="checkbox" disabled={!picked[p.id] && blocked(p.currency)} checked={!!picked[p.id]} onChange={() => setPicked(x => ({ ...x, [p.id]: !x[p.id] }))} style={check} /></td>
                  <td style={{ ...cell, textAlign: 'center', color: '#64748B' }}>{fmtDate(p.date)}</td>
                  <td style={{ ...cell, textAlign: 'center', color: TEAL, fontWeight: 700 }}>{p.number}</td>
                  <td style={{ ...cell, fontWeight: 700 }}>{p.party?.name ?? ''}</td>
                  <td style={{ ...cell, textAlign: 'center', color: '#64748B' }}>{[p.method, p.reference].filter(Boolean).join(', ')}</td>
                  <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{money(p.total, p.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={sectionTitle}>2. OR DEPOSIT INVOICES DIRECTLY, SKIPPING RECEIVE PAYMENT</div>
      {invoices === null ? empty('Loading…') : !invoices.length ? empty('No open invoices.') : (
        <div style={{ ...box, maxHeight: 280 }}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 680 }}>
            <thead><tr><th style={{ ...headCell, width: 36 }} /><th style={{ ...headCell, textAlign: 'left' }}>Customer</th><th style={headCell}>Invoice</th><th style={headCell}>Due date</th><th style={headCell}>Open balance</th><th style={{ ...headCell, width: 130 }}>Amount</th></tr></thead>
            <tbody>
              {invoices.map(i => (
                <tr key={i.id} style={{ opacity: picked[i.id] ? 1 : blocked(i.currency) ? 0.35 : 0.75 }}>
                  <td style={{ ...cell, textAlign: 'center' }}><input type="checkbox" disabled={!picked[i.id] && blocked(i.currency)} checked={!!picked[i.id]} onChange={() => toggleInv(i)} style={check} /></td>
                  <td style={{ ...cell, fontWeight: 700 }}>{i.party?.name}</td>
                  <td style={{ ...cell, textAlign: 'center', color: TEAL, fontWeight: 700 }}>{i.number}</td>
                  <td style={{ ...cell, textAlign: 'center', color: i.status === 'Overdue' ? '#B91C1C' : '#64748B' }}>{fmtDate(i.dueDate)}</td>
                  <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{money(i.open, i.currency)}</td>
                  <td style={cell}><MoneyInput disabled={!picked[i.id]} value={invAmounts[i.id] ?? ''} placeholder="0.00" onChange={v => setInvAmounts(a => ({ ...a, [i.id]: v }))} style={numIn} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {invs.length > 0 && <p style={{ margin: '8px 0 0', fontSize: 11.5, color: '#5B21B6', fontWeight: 600 }}>A payment is recorded for each customer and goes into this deposit, so the invoices show as paid.</p>}

      <div style={sectionTitle}>3. ADD OTHER FUNDS</div>
      {lines.length > 0 && (
        <div style={box}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, minWidth: 840 }}>
            <thead><tr><th style={{ ...headCell, width: '22%' }}>Received from</th><th style={{ ...headCell, width: 140 }}>Acc code</th><th style={{ ...headCell, width: '20%' }}>Account</th><th style={headCell}>Description</th><th style={{ ...headCell, width: 190 }}>Amount ({currency})</th><th style={{ ...headCell, width: 36 }} /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td style={cell}><StyledSelect compact value={l.partyId} onChange={v => setLine(i, 'partyId', v)} placeholder="Optional" options={[{ value: '', label: 'Not linked' }, ...parties.map(p => ({ value: p.id, label: p.name }))]} /></td>
                  <td style={cell}><StyledSelect compact value={l.accountId} onChange={v => setLine(i, 'accountId', v)} options={otherAccs.map(a => ({ value: a.id, label: a.accountCode }))} placeholder="Code" /></td>
                  <td style={cell}><StyledSelect compact value={l.accountId} onChange={v => setLine(i, 'accountId', v)} options={otherAccs.map(a => ({ value: a.id, label: a.accountName }))} placeholder="Choose account" /></td>
                  <td style={cell}><input value={l.description} onChange={e => setLine(i, 'description', e.target.value)} style={{ ...inputStyle, padding: '5px 8px', fontSize: 12 }} /></td>
                  <td style={cell}><MoneyInput value={l.amount} onChange={v => setLine(i, 'amount', v)} placeholder="0.00" style={numIn} /></td>
                  <td style={{ ...cell, textAlign: 'center' }}><button onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} title="Remove line" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', fontSize: 16 }}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button onClick={() => setLines(ls => [...ls, { partyId: '', accountId: '', description: '', amount: '' }])}
        style={{ marginTop: 8, background: 'none', border: `1px dashed ${TEAL}`, color: TEAL, borderRadius: 8, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>+ Add a line, such as interest or a refund</button>

      <Footer memo={memo} setMemo={setMemo}>
        <Totals rows={[
          ['Payments and invoices selected', String(pays.length + invs.length)],
          lines.length > 0 && ['Other funds', money(lineTotal, currency)],
          ['Deposit total', money(total, currency), NAVY, true],
          diffRow(inbox, total, currency),
        ]} />
        <Actions onClose={onClose} onSave={save} saving={saving} disabled={total <= 0} label={`Deposit ${money(total, currency)}`} error={error} />
      </Footer>
    </Panel>
  )
}
