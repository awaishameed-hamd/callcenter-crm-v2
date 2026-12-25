// @ts-nocheck
'use client'

// Papers (Phase 4): branded PDFs of invoices, credit and debit notes, receipts, quotes, purchase orders, bills
// and statements; the popup that emails them; payment reminders; the quotes and purchase orders list; the
// Repeat box on forms; and the Recurring screen. PDFs are built in the browser as Invoicing's InvoiceView
// builds its own; the API only mails them.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { FilterBar, FilterPills, FilterSearch, FilterSep, PrimaryButton, PlusIcon } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { fileHref } from '@/lib/storage'
import { loadImage } from '@/components/invoices/invoiceShared'
import { P } from '@/lib/palette'
import { AccHeader } from './shared'
import { NAVY, TEAL, F, fmtDate, get, post, put, del, errText, money, inputStyle, labelStyle, loadAccSettings, Chip, Panel, panelBtn, TYPE_LABEL } from './arShared'

// ══ PDF ══════════════════════════════════════════════════════════════════════

const C = { navy: [19, 46, 87], teal: [30, 132, 150], ink: [30, 41, 59], soft: [90, 110, 130], rule: [214, 226, 232], tint: [232, 245, 247] }
const W = 210, M = 14
const num = (v) => Number(v) || 0
const r2 = (v) => Math.round(num(v) * 100) / 100
const fm = (v) => num(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const ymd = (d) => String(d ?? '').slice(0, 10)
// The built-in PDF fonts are Latin-1 only
const t = (s) => String(s ?? '').replace(/[\u2013\u2014]/g, '-').replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '')
const methodLabel = (m) => String(m ?? '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

async function header(doc, s, title, meta) {
  let ly = 14
  if (s.logoKey) {
    try {
      const img = await loadImage(fileHref(s.logoKey))
      const k = Math.min(42 / img.w, 18 / img.h)
      doc.addImage(img.dataUrl, 'PNG', M, ly, img.w * k, img.h * k)
      ly += img.h * k + 3
    } catch { /* no logo: the name stands alone */ }
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...C.navy)
  doc.text(t(s.companyName || 'Meta Voice'), M, ly + 4); ly += 9
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...C.soft)
  const tax = [s.ntn && `NTN ${s.ntn}`, s.strn && `STRN ${s.strn}`].filter(Boolean).join('    ')
  for (const l of [...(s.address ? doc.splitTextToSize(t(s.address), 85) : []), s.phone && `Phone ${s.phone}`, s.email, tax].filter(Boolean)) { doc.text(t(l), M, ly); ly += 4 }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...C.teal)
  doc.text(t(title.toUpperCase()), W - M, 22, { align: 'right' })
  let ry = 30
  doc.setFontSize(9)
  for (const [k, v] of meta.filter(x => x && x[1])) {
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...C.ink); doc.text(t(v), W - M, ry, { align: 'right' })
    const gap = Math.max(40, doc.getTextWidth(t(v)) + 5)   // a long value (a period) pushes its label left
    doc.setFont('helvetica', 'normal'); doc.setTextColor(...C.soft); doc.text(t(k), W - M - gap, ry, { align: 'right' })
    ry += 5
  }
  const y = Math.max(ly, ry) + 3
  doc.setDrawColor(...C.rule); doc.setLineWidth(0.3); doc.line(M, y, W - M, y)
  return y + 7
}

function partyBlock(doc, y, label, p) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...C.teal); doc.text(t(label), M, y)
  doc.setFontSize(10.5); doc.setTextColor(...C.navy); doc.text(t(p?.name ?? ''), M, y + 5.5)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...C.soft)
  let yy = y + 10.5
  for (const l of [...(p?.address ? doc.splitTextToSize(t(p.address), 90) : []), p?.email, p?.taxNumber && `NTN ${p.taxNumber}`].filter(Boolean)) { doc.text(t(l), M, yy); yy += 4 }
  return yy + 3
}

const TABLE = {
  theme: 'plain', margin: { left: M, right: M, bottom: 18 },
  styles: { font: 'helvetica', fontSize: 8.5, textColor: C.ink, cellPadding: { top: 2.2, bottom: 2.2, left: 2.5, right: 2.5 }, lineColor: C.rule, lineWidth: { bottom: 0.2 } },
  headStyles: { fillColor: C.tint, textColor: C.navy, fontStyle: 'bold', halign: 'center', lineWidth: 0 },
}
function table(doc, autoTable, y, cols, rows, boldRows = []) {
  autoTable(doc, {
    ...TABLE, startY: y, head: [cols.map(c => t(c.label))], body: rows.map(r => r.map(t)),
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { halign: c.right ? 'right' : c.center ? 'center' : 'left', ...(c.w ? { cellWidth: c.w } : {}) }])),
    didParseCell: d => { if (d.section === 'body' && boldRows.includes(d.row.index)) d.cell.styles.fontStyle = 'bold' },
  })
  return doc.lastAutoTable.finalY
}

function totals(doc, y, rows) {
  rows = rows.filter(Boolean)
  if (y + rows.length * 6.5 > 279) { doc.addPage(); y = 20 }
  for (const [label, value, strong] of rows) {
    if (strong) { doc.setDrawColor(...C.rule); doc.setLineWidth(0.3); doc.line(W - M - 85, y - 4.2, W - M, y - 4.2) }
    doc.setFont('helvetica', strong ? 'bold' : 'normal'); doc.setFontSize(strong ? 10.5 : 9)
    doc.setTextColor(...(strong ? C.navy : C.soft)); doc.text(t(label), W - M - 48, y, { align: 'right' })
    doc.setTextColor(...(strong ? C.navy : C.ink)); doc.text(t(value), W - M, y, { align: 'right' })
    y += strong ? 7.5 : 5.5
  }
  return y
}

function notes(doc, y, text) {
  const lines = doc.splitTextToSize(t(text), W - M * 2)
  if (y + 6 + lines.length * 4 > 279) { doc.addPage(); y = 20 }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...C.teal); doc.text('Notes', M, y)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...C.ink); doc.text(lines, M, y + 5)
}

function footer(doc, s, text = null) {
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...C.soft)
    doc.text(t(text ?? `${s.companyName || 'Meta Voice'}. Thank you for your business.`), M, 289)
    doc.text(`Page ${i} of ${n}`, W - M, 289, { align: 'right' })
  }
}

/** FBR's logo, the QR code of its number at the one inch it asks for, and the number, left of the totals. */
async function fbrSeal(doc, y, f) {
  const logo = await loadImage('/fbr-digital-invoicing.png')
  doc.addImage(logo.dataUrl, 'PNG', M, y, 25.4, 25.4); doc.addImage(f.qr, 'PNG', M + 28, y, 25.4, 25.4)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...C.soft); doc.text(f.test ? 'FBR invoice number (sandbox test, not valid)' : 'FBR invoice number', M, y + 29)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...C.ink); doc.text(t(f.number), M, y + 33)
  return y + 35
}

/** The PDF of a paper. 'save' downloads it; 'base64' returns it for email. */
export async function buildPdf(paper, mode = 'save') {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const s = (await loadAccSettings()) ?? {}
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = await header(doc, s, paper.title, paper.meta)
  y = partyBlock(doc, y, paper.partyLabel, paper.party)
  y = table(doc, autoTable, y, paper.cols, paper.rows, paper.boldRows)
  if (paper.fbr && y + 42 > 279) { doc.addPage(); y = 14 }
  const seal = paper.fbr ? await fbrSeal(doc, y + 5, paper.fbr) : 0
  if (paper.totals?.length) y = totals(doc, y + 7, paper.totals)
  y = Math.max(y, seal)
  if (paper.ageing) {
    autoTable(doc, { ...TABLE, startY: y + 4, head: [paper.ageing.head], body: [paper.ageing.row],
      columnStyles: Object.fromEntries(paper.ageing.head.map((_, i) => [i, { halign: 'right' }])) })
    y = doc.lastAutoTable.finalY
  }
  if (paper.notes) notes(doc, y + 8, paper.notes)
  footer(doc, s, paper.foot)
  const filename = `${t(paper.filename).replace(/[\\/:*?"<>|_]/g, ' ').replace(/\s+/g, ' ').trim()}.pdf`
  if (mode === 'save') { doc.save(filename); return null }
  return { base64: doc.output('datauristring').split(',')[1], filename }
}

// ══ Papers from the books ════════════════════════════════════════════════════

const TITLE = { INV: 'Invoice', CM: 'Credit Note', BILL: 'Bill', VC: 'Debit Note', RP: 'Payment Receipt', BP: 'Payment Advice', QT: 'Quote', PO: 'Purchase Order' }
export const PRINTABLE = ['INV', 'CM', 'BILL', 'VC', 'RP', 'BP']
const OWN_CREDIT = ['INV', 'VC']   // their own lines are credits (income, or costs taken back)

/** A posted entry as a paper: its own lines (an invoice's income, a bill's costs), the tax, and what is still open. */
export async function voucherPaper(id, open = null) {
  const v = await get(`/accounting/vouchers/${id}`)
  const pkr = v.currency === 'PKR', cur = v.currency, type = v.voucherType, title = TITLE[type] ?? 'Entry'
  const dr = (l) => num(pkr ? l.debitPkr : l.foreignDebit), cr = (l) => num(pkr ? l.creditPkr : l.foreignCredit)
  const base = {
    title, number: v.voucherNumber, filename: `${title} ${v.voucherNumber}`, party: v.party, notes: v.memo, total: num(v.total), currency: cur,
    meta: [['Number', v.voucherNumber], ['Date', day(v.date)], v.dueDate && ['Due date', day(v.dueDate)], v.referenceNumber && ['Reference', v.referenceNumber]],
  }
  if (type === 'RP' || type === 'BP') {
    const withheld = Math.abs(v.lines.filter(l => !l.isTax && num(l.taxAmount) < 0).reduce((s, l) => s + num(l.taxAmount), 0))
    const apps = v.applications ?? [], used = r2(apps.reduce((s, a) => s + num(a.amount), 0))
    return {
      ...base, partyLabel: type === 'RP' ? 'Received from' : 'Paid to',
      meta: [...base.meta, v.paymentMethod && ['Method', methodLabel(v.paymentMethod)]],
      cols: [{ label: '#', w: 12, center: true }, { label: type === 'RP' ? 'Invoice' : 'Bill' }, { label: `Amount (${cur})`, w: 45, right: true }],
      rows: apps.length ? apps.map((a, i) => [String(i + 1), a.target?.voucherNumber ?? '', fm(a.amount)]) : [['1', 'On account', fm(v.total)]],
      totals: [
        withheld > 0 && ['Tax withheld', money(withheld, cur)],
        withheld > 0 && [type === 'RP' ? 'Money received' : 'Money paid', money(num(v.total) - withheld, cur)],
        apps.length && used < num(v.total) - 0.005 && ['Left as credit', money(num(v.total) - used, cur)],
        ['Total', money(v.total, cur), true],
      ],
    }
  }
  const fbr = type === 'INV' ? await get(`/accounting/fbr/paper/${id}`) : null   // a failure stops the paper: an invoice FBR knows must not go out without its number
  const own = OWN_CREDIT.includes(type) ? cr : dr
  const lines = v.lines.filter(l => !l.isTax && own(l) > 0)
  const tax = r2(v.lines.filter(l => l.isTax).reduce((s, l) => s + own(l), 0))
  const taxed = lines.some(l => l.taxCode), net = r2(lines.reduce((s, l) => s + own(l), 0))
  const owing = open !== null && open !== undefined && (type === 'INV' || type === 'BILL')
  return {
    ...base, fbr, partyLabel: type === 'BILL' || type === 'VC' ? 'Vendor' : 'Bill to',
    cols: [{ label: '#', w: 12, center: true }, { label: 'Description' }, taxed && { label: 'Tax', w: 42 }, { label: `Amount (${cur})`, w: 40, right: true }].filter(Boolean),
    rows: lines.map((l, i) => [String(i + 1), l.description || l.account?.accountName || '', ...(taxed ? [l.taxCode?.name ?? ''] : []), fm(own(l))]),
    totals: [
      tax > 0 && ['Subtotal', money(net, cur)], tax > 0 && ['Tax', money(tax, cur)], ['Total', money(v.total, cur), true],
      owing && ['Paid', money(num(v.total) - open, cur)], owing && ['Balance due', money(open, cur), true],
    ],
  }
}

/** A quote or purchase order as a paper, its tax worked out as the form works it. */
export async function paperOf(id) {
  const p = await get(`/accounting/papers/item/${id}`)
  const cur = p.currency, quote = p.kind === 'quote', title = quote ? 'Quote' : 'Purchase Order'
  const taxed = p.lines.some(l => l.taxCode)
  let net = 0, tax = 0
  const rows = p.lines.map((l, i) => {
    const a = num(l.amount), rate = num(l.taxCode?.rate)
    const n = l.taxCode && p.amountsAre === 'inclusive' ? r2((a * 100) / (100 + rate)) : a
    const tx = l.taxCode && p.amountsAre !== 'none' ? (p.amountsAre === 'inclusive' ? r2(a - n) : r2((a * rate) / 100)) : 0
    net += n; tax += tx
    return [String(i + 1), l.description || l.account?.accountName || '', ...(taxed ? [l.taxCode?.name ?? ''] : []), fm(n)]
  })
  return {
    title, number: p.number, filename: `${title} ${p.number}`, party: p.party, notes: p.memo, total: p.total, currency: cur, partyLabel: quote ? 'Prepared for' : 'Vendor',
    meta: [['Number', p.number], ['Date', day(p.date)], p.dueDate && [quote ? 'Valid until' : 'Delivery by', day(p.dueDate)], p.reference && ['Reference', p.reference]],
    cols: [{ label: '#', w: 12, center: true }, { label: 'Description' }, taxed && { label: 'Tax', w: 42 }, { label: `Amount (${cur})`, w: 40, right: true }].filter(Boolean),
    rows, totals: [tax > 0 && ['Subtotal', money(r2(net), cur)], tax > 0 && ['Tax', money(r2(tax), cur)], ['Total', money(p.total, cur), true]],
  }
}

/**
 * A statement from the account screen's own lists. 'forward': the period's lines after the balance brought
 * forward (the API sends the statement newest first, each line with the balance after it). 'open': what is
 * still open today. Both end with the ageing of what is open today.
 */
export function statementPaper({ party, isVendor, statement, transactions, from, to, mode, today }) {
  const cur = party.currency
  const open = transactions.filter(r => r.status !== 'Voided' && (r.open > 0 || r.unapplied > 0))
  const due = r2(open.reduce((s, r) => s + num(r.open) - num(r.unapplied), 0))
  const ages = [0, 0, 0, 0, 0]
  for (const r of open) if (r.open > 0) { const d = num(r.daysOverdue); ages[d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] += num(r.open) }
  const ageing = { head: ['Current', '1 to 30 days', '31 to 60 days', '61 to 90 days', 'Over 90 days', 'Amount due'], row: [...ages.map(fm), fm(due)] }
  const base = {
    title: 'Statement', number: '', party, partyLabel: isVendor ? 'Vendor' : 'To', currency: cur, ageing, filename: `Statement ${party.name} ${to}`,
  }
  if (mode === 'open') return {
    ...base, total: due, meta: [['Date', day(today)], ['Shows', 'Open items']],
    cols: [{ label: 'Date', w: 24 }, { label: 'Type', w: 28 }, { label: 'Number' }, { label: 'Due date', w: 24 }, { label: `Total (${cur})`, w: 32, right: true }, { label: `Open (${cur})`, w: 32, right: true }],
    rows: open.map(r => [day(r.date), TYPE_LABEL[r.type] ?? r.type, r.number, r.dueDate ? day(r.dueDate) : '', fm(r.total), r.open > 0 ? fm(r.open) : fm(-num(r.unapplied))]),
    totals: [['Amount due', money(due, cur), true]],
  }
  const asc = [...statement].reverse()
  const bf = num(asc.filter(r => ymd(r.date) < from).at(-1)?.balance)
  const inside = asc.filter(r => ymd(r.date) >= from && ymd(r.date) <= to)
  const closing = inside.length ? num(inside.at(-1).balance) : bf
  return {
    ...base, total: closing, meta: [['Date', day(today)], ['Period', `${day(from)} to ${day(to)}`]],
    cols: [{ label: 'Date', w: 22 }, { label: 'Type', w: 22 }, { label: 'Number', w: 28 }, { label: 'Memo' }, { label: isVendor ? 'Billed' : 'Charges', w: 24, right: true }, { label: 'Paid', w: 24, right: true }, { label: 'Balance', w: 26, right: true }],
    rows: [[day(from), '', '', 'Balance forward', '', '', fm(bf)], ...inside.map(r => [day(r.date), TYPE_LABEL[r.type] ?? r.type, r.number, r.memo ?? '', r.charge ? fm(r.charge) : '', r.paid ? fm(r.paid) : '', fm(r.balance)])],
    boldRows: [0], totals: [[`Balance at ${day(to)}`, money(closing, cur), true]],
  }
}

// ══ Email, reminders and the popups ══════════════════════════════════════════

const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '7px 10px', fontSize: 12.5 }

export function emailDefaults(paper, company) {
  const what = paper.what ?? `our ${paper.title.toLowerCase()}${paper.number ? ` ${paper.number}` : ''}`   // what: said another way, as "your pay slip for May"
  return {
    subject: `${paper.title}${paper.number ? ` ${paper.number}` : ''} from ${company}`,
    message: `Dear ${paper.party?.name ?? 'Sir or Madam'},\n\nPlease find ${what} attached${paper.total ? `, for ${money(paper.total, paper.currency)}` : ''}.\n\nRegards,\n${company}`,
  }
}

/** Sends a paper by email with its PDF; the user gets a copy unless they untick it. */
export function EmailDialog({ paper, voucherId = null, to: first = '', subject: s0, message: m0, onClose, onSent = null }) {
  const [to, setTo] = useState(first), [subject, setSubject] = useState(s0), [message, setMessage] = useState(m0), [copyMe, setCopyMe] = useState(true)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const filename = `${t(paper.filename).replace(/[\\/:*?"<>|_]/g, ' ').replace(/\s+/g, ' ').trim()}.pdf`
  async function send() {
    setBusy(true); setError('')
    try {
      const pdf = paper.pdf ? await paper.pdf() : (await buildPdf(paper, 'base64')).base64   // pdf: a paper that draws its own, as the pay slip
      if (pdf.length > 1_000_000) { setError('The PDF is too big to email. Download it and attach it yourself.'); return }
      await post('/accounting/papers/email', { to, subject, message, copyMe, voucherId: voucherId || undefined, pdf, filename })
      onSent?.(); onClose()
    } catch (e) { setError(errText(e, 'The email could not be sent.')) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={560}>
      <DialogHead color={TEAL} eyebrow="EMAIL" title={paper.title} sub={paper.number || paper.party?.name || ''} onClose={onClose} />
      <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12, fontFamily: F }}>
        {error && <div style={{ padding: '9px 12px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 12.5, fontWeight: 600 }}>{error}</div>}
        <label><div style={lab}>To</div><input value={to} onChange={e => setTo(e.target.value)} placeholder="name@company.com, up to 5 separated by commas" style={box} /></label>
        <label><div style={lab}>Subject</div><input value={subject} onChange={e => setSubject(e.target.value)} maxLength={200} style={box} /></label>
        <label><div style={lab}>Message</div><textarea value={message} onChange={e => setMessage(e.target.value)} rows={7} maxLength={5000} style={{ ...box, resize: 'vertical' }} /></label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12.5 }}>
          <span style={{ color: TEAL, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title="Attached">{filename}</span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: NAVY, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={copyMe} onChange={e => setCopyMe(e.target.checked)} style={{ accentColor: TEAL, width: 15, height: 15 }} /> Send me a copy
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', P.navy, P.border)}>Cancel</button>
          <button type="button" onClick={send} disabled={busy || !to.trim()} style={{ ...dialogBtn(TEAL), opacity: busy || !to.trim() ? 0.6 : 1 }}>{busy ? 'Sending' : 'Send'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

function ErrorPopup({ text, onClose }) {
  return (
    <DialogShell width={420}>
      <DialogHead color="#DC2626" eyebrow="NOT DONE" title="It did not go through" sub="" onClose={onClose} />
      <div style={{ padding: '16px 20px', fontSize: 13, color: P.slate, fontFamily: F }}>
        {text}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}><button type="button" onClick={onClose} style={dialogBtn(TEAL)}>OK</button></div>
      </div>
    </DialogShell>
  )
}

/**
 * Download, Email and Send reminder for an entry (a row with id, type and open) or a quote or order (a row with
 * kind), with the popups they need. Render `popups` once where the hook is used.
 */
export function usePaperActions(onDone = null) {
  const [dlg, setDlg] = useState(null), [err, setErr] = useState('')
  const load = (row) => (row.kind ? paperOf(row.id) : voucherPaper(row.id, row.open ?? null))
  const guard = async (fn) => { setErr(''); try { await fn() } catch (e) { setErr(errText(e, e?.message || 'Something went wrong.')) } }
  const download = (row) => guard(async () => buildPdf(await load(row)))
  const emailPaper = (paper, voucherId = null) => guard(async () => {
    const s = await loadAccSettings()
    setDlg({ kind: 'email', paper, voucherId, to: paper.party?.email ?? '', ...emailDefaults(paper, s?.companyName || 'Meta Voice') })
  })
  const email = (row) => guard(async () => emailPaper(await load(row), row.id))
  const remind = (row, party) => setDlg({ kind: 'remind', row, party })
  const popups = (
    <>
      {dlg?.kind === 'email' && <EmailDialog paper={dlg.paper} voucherId={dlg.voucherId} to={dlg.to} subject={dlg.subject} message={dlg.message} onClose={() => setDlg(null)} onSent={onDone} />}
      {dlg?.kind === 'remind' && (
        <DeleteConfirm green eyebrow="PAYMENT REMINDER" title="Send reminder" name={dlg.row.number} confirmLabel="Send reminder" busyLabel="Sending"
          onClose={() => setDlg(null)} onConfirm={async () => { await post(`/accounting/papers/remind/${dlg.row.id}`, {}); setDlg(null); onDone?.() }}>
          An email goes to {dlg.party?.email || 'the customer'} about {money(dlg.row.open, dlg.row.currency)} still open on {dlg.row.number}
          {dlg.row.remindedAt ? `. The last reminder went on ${fmtDate(dlg.row.remindedAt)}.` : '.'}
        </DeleteConfirm>
      )}
      {err && <ErrorPopup text={err} onClose={() => setErr('')} />}
    </>
  )
  return { download, email, emailPaper, remind, popups, setErr }
}

// ══ Quotes and purchase orders ═══════════════════════════════════════════════

const TONE = {
  Open: ['#0E5F6E', '#E0F2F4'], Accepted: ['#15803D', '#DCF5E5'], Converted: [NAVY, '#E3E9F3'], Declined: ['#B91C1C', '#FDECEC'],
  Expired: ['#92400E', '#FEF3C7'], 'Partly billed': ['#92400E', '#FEF3C7'], Closed: [NAVY, '#E3E9F3'],
  active: ['#15803D', '#DCF5E5'], paused: ['#92400E', '#FEF3C7'], ended: [NAVY, '#E3E9F3'], held: ['#B91C1C', '#FDECEC'],
}
const STATUSES = {
  quote: [['all', 'All'], ['Open', 'Open'], ['Accepted', 'Accepted'], ['Expired', 'Expired'], ['Converted', 'Converted'], ['Declined', 'Declined']],
  order: [['all', 'All'], ['Open', 'Open'], ['Partly billed', 'Partly billed'], ['Closed', 'Closed']],
}

/**
 * The quotes (customers) or purchase orders (vendors) list, full screen. `form` is drawn by the caller with
 * DocumentPanel: { kind, id } to open one, { kind, convert: row } to make the invoice or bill, { kind } for new.
 */
export function PapersPanel({ kind, partyId = null, onForm, onClose }) {
  const quote = kind === 'quote', who = quote ? 'Customer' : 'Vendor'
  const [rows, setRows] = useState(null), [status, setStatus] = useState('all'), [q, setQ] = useState('')
  const [deleting, setDeleting] = useState(null), [n, setN] = useState(0)
  const menu = useRowMenu(), pa = usePaperActions(() => setN(x => x + 1))
  useEffect(() => {
    get(`/accounting/papers/${quote ? 'quotes' : 'orders'}`, partyId ? { partyId } : undefined).then(setRows).catch(e => { setRows([]); pa.setErr(errText(e)) })
  }, [n])
  const reload = () => setN(x => x + 1)
  const setStatusOf = async (r, s) => { try { await post(`/accounting/papers/item/${r.id}/status`, { status: s }); reload() } catch (e) { pa.setErr(errText(e)) } }
  const s = q.trim().toLowerCase()
  const shown = (rows ?? []).filter(r => (status === 'all' || r.status === status) && (!s || `${r.number} ${r.party?.name ?? ''} ${r.memo ?? ''} ${r.reference ?? ''}`.toLowerCase().includes(s)))
  const m = menu.menu?.row
  return (
    <Panel title={quote ? 'Quotes' : 'Purchase Orders'} onClose={onClose}
      right={<PrimaryButton onClick={() => onForm({ kind })}><PlusIcon />{quote ? 'New quote' : 'New purchase order'}</PrimaryButton>}>
      <FilterBar>
        <FilterPills value={status} onChange={setStatus} options={STATUSES[kind]} />
        <FilterSep />
        <FilterSearch value={q} onChange={setQ} placeholder={`Number, ${who.toLowerCase()} or memo`} width={240} />
      </FilterBar>
      <DataTable id={`acc-papers-${kind}`} minWidth={900} rows={shown} loading={!rows} rowKey={r => r.id}
        emptyText={quote ? 'No quotes yet. A quote never touches the books until it becomes an invoice.' : 'No purchase orders yet. An order never touches the books until it is billed.'}
        onRowClick={r => onForm({ kind, id: r.id })} onRowContextMenu={(e, r) => menu.open(e, r)}
        columns={[
          { key: 'date', label: 'Date', width: 96, render: r => fmtDate(r.date) },
          { key: 'number', label: 'Number', width: 140, cellStyle: { color: TEAL, fontWeight: 700 } },
          { key: 'party', label: who, width: 200, render: r => r.party?.name ?? '' },
          { key: 'dueDate', label: quote ? 'Valid until' : 'Delivery by', width: 110, render: r => (r.dueDate ? fmtDate(r.dueDate) : '') },
          { key: 'memo', label: 'Memo', width: 180, cellStyle: { fontWeight: 400 }, render: r => r.memo ?? '' },
          { key: 'total', label: 'Total', width: 130, align: 'right', render: r => money(r.total, r.currency) },
          !quote && { key: 'remaining', label: 'Left to bill', width: 130, align: 'right', render: r => money(r.remaining, r.currency) },
          { key: 'status', label: 'Status', width: 120, align: 'center', render: r => <Chip tone={TONE[r.status]}>{r.status}</Chip> },
        ].filter(Boolean)} />
      {m && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Open', onClick: () => onForm({ kind, id: m.id }) },
        quote
          ? { label: 'Convert to invoice', onClick: () => onForm({ kind, convert: m }), disabled: ['Converted', 'Declined'].includes(m.status) }
          : { label: 'Create bill', onClick: () => onForm({ kind, convert: m }), disabled: m.status === 'Closed' },
        quote && ['Open', 'Expired'].includes(m.status) && { label: 'Mark accepted', tone: 'ok', onClick: () => setStatusOf(m, 'accepted') },
        quote && !['Converted', 'Declined'].includes(m.status) && { label: 'Mark declined', tone: 'warn', onClick: () => setStatusOf(m, 'declined') },
        quote && ['Accepted', 'Declined'].includes(m.status) && { label: 'Mark open', onClick: () => setStatusOf(m, 'open') },
        !quote && m.stored === 'open' && m.status !== 'Closed' && { label: 'Close order', tone: 'warn', onClick: () => setStatusOf(m, 'closed') },
        !quote && m.stored === 'closed' && m.remaining > 0 && { label: 'Reopen order', onClick: () => setStatusOf(m, 'open') },
        { label: 'Download PDF', onClick: () => pa.download(m) },
        { label: 'Email', onClick: () => pa.email(m) },
        { label: 'Delete', tone: 'danger', onClick: () => setDeleting(m), disabled: m.made.length > 0, title: m.made.length ? `It has ${quote ? 'an invoice' : 'bills'} made from it` : undefined },
      ]} />}
      {deleting && (
        <DeleteConfirm eyebrow={quote ? 'DELETE QUOTE' : 'DELETE PURCHASE ORDER'} title="Delete" name={deleting.number} confirmLabel="Delete"
          onClose={() => setDeleting(null)} onConfirm={async () => { await del(`/accounting/papers/item/${deleting.id}`); setDeleting(null); reload() }}>
          {deleting.number} for {deleting.party?.name} goes for good. Nothing in the books changes.
        </DeleteConfirm>
      )}
      {pa.popups}
    </Panel>
  )
}

// ══ Repeat ═══════════════════════════════════════════════════════════════════

const FREQ_OPTIONS = [['weekly', 'Every week'], ['days:15', 'Every 15 days'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year'], ['custom', 'Custom days']].map(([value, label]) => ({ value, label }))
const freqLabel = (v) => FREQ_OPTIONS.find(o => o.value === v)?.label ?? (v?.startsWith('days:') ? `Every ${v.slice(5)} days` : v)
/** How often: one of the list, or under Custom days any number of them, kept as `days:10` (user, 2026-12-25). */
function FreqPick({ value, onChange, glass = false }) {
  const [custom, setCustom] = useState(!FREQ_OPTIONS.some(o => o.value === value))
  const days = <input type="number" min={1} max={365} step={1} value={value.slice(5)} onChange={e => onChange(`days:${e.target.value}`)} aria-label="Repeat every how many days" style={glass ? { ...GLASS, width: 58 } : { ...box, width: 72 }} />
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={glass ? { width: 140 } : { flex: 1, minWidth: 0 }}>
        <StyledSelect slim={glass} glass={glass} value={custom ? 'custom' : value} options={FREQ_OPTIONS}
          onChange={v => { setCustom(v === 'custom'); onChange(v === 'custom' ? 'days:10' : v) }} />
      </div>
      {custom && days}
    </div>
  )
}
/** The boxes in a form's teal heading are see-through, like its buttons (user, 2026-12-25); the dark scheme turns the calendar sign white. */
const GLASS = { height: 34.5, padding: '0 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.3)', background: 'rgba(255,255,255,0.15)', color: '#fff', colorScheme: 'dark', fontSize: 12, fontWeight: 700, fontFamily: F, outline: 'none', boxSizing: 'border-box' }
export const NO_REPEAT = { on: false, frequency: 'monthly', endDate: '', name: '' }
export const repeatBody = (r) => (r?.on ? { frequency: r.frequency, endDate: r.endDate || undefined, name: r.name || undefined } : undefined)

/** "Repeat this entry" in a form's teal heading (user, 2026-12-25): saved with the entry, the next copies follow on their own (Recurring). */
export function RepeatBox({ value, onChange }) {
  const set = (p) => onChange({ ...value, ...p })
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontFamily: F }}>
      <label style={{ ...panelBtn, display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
        <input type="checkbox" checked={value.on} onChange={e => set({ on: e.target.checked })} style={{ accentColor: NAVY, width: 14, height: 14 }} /> Repeat this entry
      </label>
      {value.on && <>
        <FreqPick glass value={value.frequency} onChange={f => set({ frequency: f })} />
        <span style={{ fontSize: 12, color: '#fff', fontWeight: 700 }}>Ends</span>
        <input type="date" value={value.endDate} onChange={e => set({ endDate: e.target.value })} aria-label="Ends on" title="Leave empty to keep repeating" style={{ ...GLASS, width: 130 }} />
        <input value={value.name} onChange={e => set({ name: e.target.value })} aria-label="Name" placeholder="Name, e.g. Office rent" maxLength={120} className="completed-search" style={{ ...GLASS, width: 165 }} />
      </>}
    </div>
  )
}

// ══ Recurring ════════════════════════════════════════════════════════════════

const FORM_LABEL = { invoice: 'Invoice', bill: 'Bill', journal: 'Journal', bank_payment: 'Bank payment', cash_payment: 'Cash payment', bank_receipt: 'Bank receipt', cash_receipt: 'Cash receipt', transfer: 'Transfer' }
const R_STATUS = [['all', 'All'], ['active', 'Active'], ['paused', 'Paused'], ['ended', 'Ended']]

/** The recurring templates: when each makes its next entry, and the controls to pause, edit or make one now. */
export function RecurringTab() {
  const [rows, setRows] = useState(null), [status, setStatus] = useState('all'), [q, setQ] = useState('')
  const [editing, setEditing] = useState(null), [deleting, setDeleting] = useState(null), [err, setErr] = useState(''), [n, setN] = useState(0)
  const menu = useRowMenu()
  useEffect(() => { get('/accounting/papers/recurring').then(setRows).catch(e => { setRows([]); setErr(errText(e)) }) }, [n])
  const reload = () => setN(x => x + 1)
  const act = async (fn) => { try { await fn(); reload() } catch (e) { setErr(errText(e)) } }
  const s = q.trim().toLowerCase()
  const shown = (rows ?? []).filter(r => (status === 'all' || r.status === status) && (!s || `${r.name ?? ''} ${r.number} ${r.party?.name ?? ''}`.toLowerCase().includes(s)))
  const m = menu.menu?.row
  return (
    <>
      <AccHeader title="Recurring" note="Entries that make themselves on a schedule. Tick Repeat this entry on a form to add one." />
      <FilterBar>
        <FilterPills value={status} onChange={setStatus} options={R_STATUS} />
        <FilterSep />
        <FilterSearch value={q} onChange={setQ} placeholder="Name, number or party" width={220} />
      </FilterBar>
      <DataTable id="acc-recurring" minWidth={1000} rows={shown} loading={!rows} rowKey={r => r.id}
        emptyText="Nothing repeats yet. Save an invoice, bill or entry with Repeat this entry ticked."
        onRowClick={r => setEditing(r)} onRowContextMenu={(e, r) => menu.open(e, r)}
        columns={[
          { key: 'name', label: 'Name', width: 210, render: r => <span title={r.number}>{r.name || r.number}</span> },
          { key: 'formType', label: 'Type', width: 110, render: r => FORM_LABEL[r.formType] ?? r.formType ?? '' },
          { key: 'party', label: 'Customer or vendor', width: 180, render: r => r.party?.name ?? '' },
          { key: 'frequency', label: 'How often', width: 120, render: r => freqLabel(r.frequency) },
          { key: 'next', label: 'Next date', width: 100, render: r => (r.status === 'ended' ? '' : fmtDate(r.next)) },
          { key: 'endDate', label: 'Ends', width: 100, render: r => (r.endDate ? fmtDate(r.endDate) : 'Never') },
          { key: 'total', label: 'Amount', width: 130, align: 'right', render: r => money(r.total, r.currency) },
          { key: 'made', label: 'Made', width: 70, align: 'center' },
          { key: 'status', label: 'Status', width: 110, align: 'center', render: r => (r.lastError && r.status === 'active'
            ? <span title={r.lastError}><Chip tone={TONE.held}>Held</Chip></span>
            : <Chip tone={TONE[r.status]}>{r.status === 'active' ? 'Active' : r.status === 'paused' ? 'Paused' : 'Ended'}</Chip>) },
        ]} />
      {m && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Make the next one now', onClick: () => act(() => post(`/accounting/papers/recurring/${m.id}/run`)), disabled: m.status !== 'active' },
        m.status === 'active' && { label: 'Pause', tone: 'warn', onClick: () => act(() => post(`/accounting/papers/recurring/${m.id}/status`, { status: 'paused' })) },
        m.status === 'paused' && { label: 'Resume', tone: 'ok', onClick: () => act(() => post(`/accounting/papers/recurring/${m.id}/status`, { status: 'active' })) },
        { label: 'Edit schedule', onClick: () => setEditing(m) },
        { label: 'Delete', tone: 'danger', onClick: () => setDeleting(m) },
      ]} />}
      {editing && <ScheduleDialog row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
      {deleting && (
        <DeleteConfirm eyebrow="DELETE RECURRING" title="Delete" name={deleting.name || deleting.number} confirmLabel="Delete"
          onClose={() => setDeleting(null)} onConfirm={async () => { await del(`/accounting/papers/recurring/${deleting.id}`); setDeleting(null); reload() }}>
          No more entries are made from it. The {deleting.made} already made stay in the books.
        </DeleteConfirm>
      )}
      {err && <ErrorPopup text={err} onClose={() => setErr('')} />}
    </>
  )
}

function ScheduleDialog({ row, onClose, onSaved }) {
  const [next, setNext] = useState(row.next ?? ''), [frequency, setFrequency] = useState(row.frequency)
  const [endDate, setEndDate] = useState(row.endDate ?? ''), [name, setName] = useState(row.name ?? '')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function save() {
    setBusy(true); setError('')
    try { await put(`/accounting/papers/recurring/${row.id}`, { next: next || undefined, frequency, endDate: endDate || null, name: name || null }); onSaved() }
    catch (e) { setError(errText(e, 'Could not save the schedule.')) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={480}>
      <DialogHead color={TEAL} eyebrow="RECURRING" title="Schedule" sub={`${row.number}${row.lastError ? `, held: ${row.lastError}` : ''}`} onClose={onClose} />
      <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12, fontFamily: F }}>
        {error && <div style={{ padding: '9px 12px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 12.5, fontWeight: 600 }}>{error}</div>}
        <label><div style={lab}>Name</div><input value={name} onChange={e => setName(e.target.value)} maxLength={120} style={box} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div><div style={lab}>How often</div><FreqPick value={frequency} onChange={setFrequency} /></div>
          <label><div style={lab}>Next date</div><input type="date" value={next} onChange={e => setNext(e.target.value)} style={box} /></label>
        </div>
        <label><div style={lab}>Ends</div><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} style={box} title="Leave empty to keep repeating" /></label>
        <div style={{ fontSize: 12, color: P.slate }}>The schedule starts again from the next date. Entries already made do not change.</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', P.navy, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} style={{ ...dialogBtn(TEAL), opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving' : 'Save'}</button>
        </div>
      </div>
    </DialogShell>
  )
}
