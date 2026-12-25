// @ts-nocheck
'use client'

// Tax (Phase 3): sales tax and withholding codes, the tax reports, and withholding certificates.
// Entries take a tax code per line once tax is switched on in Settings; payments take withholding.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { FilterBar, FilterPills, FilterSearch, FilterSep, PrimaryButton, PlusIcon, HeadPills, CARD_LABEL, CARD_VALUE } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader, ExportBtn, makePDF, makeXLSX, usePeriod, PeriodPicker } from './shared'
import { WhtSections } from './WhtSections'
import { TaxDeposits } from './TaxDeposits'
import { FbrTab } from './FbrTab'
import { get, post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccounts, useAccSettings, TYPE_LABEL } from './arShared'
import { sectionName } from './fbrShared'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const CHECK = { width: 15, height: 15, accentColor: TEAL, cursor: 'pointer' }
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')

export const KIND = { sales: 'Sales tax on sales', purchase: 'Sales tax on purchases', wht_deducted: 'Withholding we deduct', wht_suffered: 'Withholding deducted from us' }
const isWht = (k) => k === 'wht_deducted' || k === 'wht_suffered'
/** The codes each entry form takes on its lines, as the API (tax.ts KINDS_FOR). Tax we withhold is on the payment as a whole: WithholdBox. */
export const KINDS_FOR = {
  invoice: ['sales'], credit_memo: ['sales'], sales_receipt: ['sales', 'wht_suffered'], bank_deposit: ['sales', 'wht_suffered'],
  bill: ['purchase'], vendor_credit: ['purchase'], expense: ['purchase'], cheque: ['purchase'],
}

let codesReq = null
export const loadCodes = (fresh = false) => (codesReq = !fresh && codesReq ? codesReq : get('/accounting/tax/codes').catch(() => { codesReq = null; return [] }))

/**
 * The tax codes an entry form offers, or null when the form has no tax column: tax is off in Settings (unless
 * the entry being edited already carries tax, so it saves again as it was) or the form takes none.
 */
export function useTaxCodes(form, force = false) {
  const s = useAccSettings(), on = !!s?.taxEnabled || force
  const [codes, setCodes] = useState(null)
  useEffect(() => { if (on) loadCodes().then(setCodes) }, [on])
  if (!on || !codes || !KINDS_FOR[form]) return null
  return codes.filter(c => KINDS_FOR[form].includes(c.kind)).map(c => ({ ...c, label: c.isActive ? c.name : `${c.name} (switched off)` }))
}
/** The codes for tax a customer deducted from us, for Receive Payment. Null when tax is off. */
export function useWhtCodes() {
  const s = useAccSettings()
  const [codes, setCodes] = useState(null)
  useEffect(() => { if (s?.taxEnabled) loadCodes().then(setCodes) }, [s?.taxEnabled])
  if (!s?.taxEnabled || !codes) return null
  return codes.filter(c => c.isActive && c.kind === 'wht_suffered')
}

/** The form's figures as the API will post them (tax.ts taxOn). */
export function taxFigures(lines, codes, amountsAre) {
  let net = 0, tax = 0, wht = 0
  for (const l of lines) {
    const a = Number(l.amount) || 0, c = codes?.find(x => x.id === l.tax_code_id)
    if (!c || (amountsAre === 'none' && !isWht(c.kind))) { net += a; continue }
    if (isWht(c.kind)) { net += a; wht += r2((a * c.rate) / 100) }
    else if (amountsAre === 'inclusive') { const n = r2((a * 100) / (100 + c.rate)); net += n; tax += r2(a - n) }
    else { net += a; tax += r2((a * c.rate) / 100) }
  }
  return { net: r2(net), tax: r2(tax), wht: r2(wht), total: r2(net + tax - wht) }
}

const AMOUNTS = [['exclusive', 'Exclusive of tax'], ['inclusive', 'Inclusive of tax'], ['none', 'Out of scope']]
/** Whether line amounts have tax on top, inside them, or none (QuickBooks "Amounts are"). */
export function AmountsAre({ value, onChange }) {
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontFamily: F }}>
      <span style={{ fontSize: 11.5, fontWeight: 700, color: NAVY }}>Amounts are</span>
      <div style={{ display: 'inline-flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 2 }}>
        {AMOUNTS.map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(v)}
            style={{ border: 'none', cursor: 'pointer', padding: '3px 10px', borderRadius: 6, fontSize: 11.5, fontWeight: 700, fontFamily: F, background: value === v ? NAVY : 'transparent', color: value === v ? '#fff' : NAVY }}>{l}</button>
        ))}
      </div>
    </div>
  )
}

/** Subtotal, tax, withholding and total under an entry's lines, while it has a tax column. */
export function TaxSums({ fig, currency = 'PKR' }) {
  const cell = (label, v, strong = false) => (
    <div style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: '4px 7px', minWidth: 120, textAlign: 'right', fontFamily: F }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: TEAL }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: strong ? 900 : 700, color: NAVY }}>{fmt(v)}</div>
    </div>
  )
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6, paddingRight: 'var(--amount-edge, 0px)' }}>
      {cell('Subtotal', fig.net)}
      {cell('Tax', fig.tax)}
      {fig.wht > 0 && cell('Tax withheld', -fig.wht)}
      {cell(`Total (${currency})`, fig.total, true)}
    </div>
  )
}

/** The tax withheld on a payment: typed, or the code's rate on what is settled. */
export const whtAmountOf = (codes, codeId, amount, base) => {
  const code = codes?.find(c => c.id === codeId)
  return !code ? 0 : amount !== '' && amount !== undefined ? r2(amount) : r2((base * code.rate) / 100)
}

// ══ Tax tab ═══════════════════════════════════════════════════════════════════

const TABS = [['summary', 'Summary'], ['sales', 'Sales Tax Detail'], ['wht', 'Withholding'], ['deposits', 'Tax Deposits'], ['fbr', 'FBR'], ['sections', 'Withholding Sections'], ['codes', 'Tax Codes']]

function Figure({ label, value, tone = NAVY }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: '12px 16px', minWidth: 0 }}>
      <div style={{ ...CARD_LABEL, color: TEAL }}>{label}</div>
      <div style={{ ...CARD_VALUE, fontSize: 21, color: tone, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
    </div>
  )
}

export function TaxTab() {
  const s = useAccSettings()
  const [tab, setTab] = useState('summary')
  const p = usePeriod('month'), { from, to } = p
  const period = `${longDate(from)} to ${longDate(to)}`
  return (
    <>
      <AccHeader title="Tax" note={s && !s.taxEnabled ? 'Tax is off on entries. Switch it on in Settings to show the tax column.' : 'Sales tax and withholding'}
        actions={<HeadPills value={tab} onChange={setTab} options={TABS} />} />
      {(tab === 'summary' || tab === 'sales') && <FilterBar><PeriodPicker p={p} /></FilterBar>}
      {tab === 'summary' && <Summary from={from} to={to} period={period} onOpen={k => setTab(isWht(k) ? 'wht' : 'sales')} />}
      {tab === 'sales' && <Detail from={from} to={to} period={period} />}
      {tab === 'wht' && <Withholding p={p} period={period} />}
      {tab === 'deposits' && <TaxDeposits />}
      {tab === 'fbr' && <FbrTab />}
      {tab === 'sections' && <WhtSections />}
      {tab === 'codes' && <Codes />}
    </>
  )
}

function useReport(path, params) {
  const [data, setData] = useState(null), [err, setErr] = useState('')
  const key = JSON.stringify(params)
  useEffect(() => { setData(null); setErr(''); get(path, params).then(setData).catch(e => { setErr(errText(e)); setData(null) }) }, [path, key])
  return [data, err]
}

const codeName = (r) => (r.kind === 'wht_deducted' ? sectionName(r.section, r.name) : r.name)

function Summary({ from, to, period, onOpen }) {
  const [d, err] = useReport('/accounting/tax/summary', { from, to })
  const heads = ['Tax code', 'Kind', 'Rate', 'Taxed amount', 'Tax']
  const body = () => (d?.rows ?? []).map(r => [codeName(r), KIND[r.kind], r.rate === null ? '' : `${r.rate}%`, fmt(r.base), fmt(r.tax)])
  const title = 'Tax Summary'
  return (
    <>
      {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginBottom: 12 }}>
        <Figure label="Output tax" value={d ? fmt(d.output) : '…'} />
        <Figure label="Input tax" value={d ? fmt(d.input) : '…'} />
        <Figure label={d && d.payable < 0 ? 'Sales tax refundable' : 'Sales tax payable'} value={d ? fmt(Math.abs(d.payable)) : '…'} tone={d && d.payable < 0 ? TEAL : RED} />
        <Figure label="WHT deducted" value={d ? fmt(d.whtDeducted) : '…'} />
        <Figure label="WHT suffered" value={d ? fmt(d.whtSuffered) : '…'} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <ExportBtn disabled={!d?.rows?.length}
          onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: i >= 3 })), body: body() })}
          onXLSX={() => makeXLSX({ filename: `Tax Summary ${from} to ${to}.xlsx`, sheetName: 'Tax summary', title, subtitle: period, headers: heads, rows: body(), moneyCols: [3, 4] })} />
      </div>
      <DataTable id="tax-summary" rows={d?.rows ?? []} loading={!d && !err} rowKey={r => r.id} minWidth={800}
        emptyText="No taxed entries in this period." onRowClick={r => onOpen(r.kind)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Tax code', width: 230, render: codeName },
          { key: 'kind', label: 'Kind', width: 200, render: r => KIND[r.kind] },
          { key: 'rate', label: 'Rate', width: 80, align: 'center', render: r => (r.rate === null ? '' : `${r.rate}%`) },
          { key: 'base', label: 'Taxed amount', width: 140, align: 'right', render: r => fmt(r.base) },
          { key: 'tax', label: 'Tax', width: 120, align: 'right', render: r => fmt(r.tax) },
        ]} />
    </>
  )
}

const detailCols = (wht) => [
  { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
  { key: 'date', label: 'Date', width: 110, align: 'center', render: r => longDate(r.date) },
  { key: 'number', label: 'Entry', width: 140, align: 'center', render: r => r.number },
  { key: 'type', label: 'Type', width: 130, render: r => TYPE_LABEL[r.type] ?? r.type },
  { key: 'party', label: 'Customer or vendor', width: 200, render: r => r.party ?? '' },
  ...(wht ? [{ key: 'ntn', label: 'NTN', width: 110, align: 'center', render: r => r.ntn ?? '' }, { key: 'section', label: 'Section', width: 100, align: 'center', render: r => r.section ?? '' }] : []),
  { key: 'code', label: 'Tax code', width: 200, render: r => r.code },
  { key: 'base', label: 'Taxed amount', width: 140, align: 'right', render: r => fmt(r.base) },
  { key: 'tax', label: 'Tax', width: 120, align: 'right', render: r => fmt(r.tax) },
]

function Detail({ from, to, period }) {
  const [kind, setKind] = useState('sales')
  const [rows, err] = useReport('/accounting/tax/detail', { from, to, kind })
  const list = rows ?? []
  const heads = ['Date', 'Entry', 'Type', 'Customer or vendor', 'Tax code', 'Taxed amount', 'Tax']
  const body = () => list.map(r => [longDate(r.date), r.number, TYPE_LABEL[r.type] ?? r.type, r.party ?? '', r.code, fmt(r.base), fmt(r.tax)])
  const foot = () => ['Total', '', '', '', '', fmt(list.reduce((s, r) => s + r.base, 0)), fmt(list.reduce((s, r) => s + r.tax, 0))]
  const title = kind === 'sales' ? 'Sales Tax on Sales' : 'Sales Tax on Purchases'
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <HeadPills value={kind} onChange={setKind} options={[['sales', 'On sales'], ['purchase', 'On purchases']]} />
        <ExportBtn disabled={!list.length}
          onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: i >= 5 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
          onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Sales tax', title, subtitle: period, headers: heads, rows: body(), footerRow: foot(), moneyCols: [5, 6] })} />
      </div>
      {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
      <DataTable id="tax-detail" rows={list} loading={!rows && !err} rowKey={r => r.id} minWidth={1000}
        emptyText="No taxed entries in this period." columns={detailCols(false)} />
    </>
  )
}

const PICKED_BY = { last: 'As last time', rules: 'By words', ai: 'By AI', person: 'By hand' }
const deductedCols = (ticks) => [
  ticks,
  { key: 'n', label: '#', width: 40, align: 'center', resizable: false, render: (_, i) => i + 1 },
  { key: 'date', label: 'Date', width: 96, align: 'center', render: r => longDate(r.date) },
  { key: 'number', label: 'Entry', width: 124, align: 'center', render: r => r.number },
  { key: 'party', label: 'Vendor', width: 118, render: r => r.party ?? '' },
  { key: 'section', label: 'Section', width: 140, render: r => <span title={codeName({ ...r, name: r.code })}>{codeName({ ...r, name: r.code })}</span> },
  { key: 'base', label: 'Taxed amount', width: 112, align: 'right', render: r => fmt(r.base) },
  { key: 'rate', label: 'Rate', width: 58, align: 'center', render: r => `${r.rate}%` },
  { key: 'tax', label: 'Tax', width: 84, align: 'right', render: r => fmt(r.tax) },
  { key: 'why', label: 'Reason', width: 98, render: r => <span title={r.why ?? ''}>{[PICKED_BY[r.pickedBy], r.why].filter(Boolean).join(', ')}</span> },
  { key: 'cpr', label: 'CPR number', width: 126, align: 'center', render: r => r.deposit?.cprNo ?? '' },
  { key: 'reviewed', label: 'Review', width: 88, align: 'center', render: r => <Chip tone={r.reviewed ? [TEAL, '#E0F2F4'] : [RED, '#FEE2E2']}>{r.reviewed ? 'Reviewed' : 'To review'}</Chip> },
]

function Withholding({ p, period }) {
  const { from, to } = p
  const [kind, setKind] = useState('wht_deducted'), [turn, setTurn] = useState(0), ours = kind === 'wht_deducted'
  const [rows, err] = useReport('/accounting/tax/detail', { from, to, kind, turn })
  const [show, setShow] = useState('all'), [q, setQ] = useState(''), [ticked, setTicked] = useState({}), [busy, setBusy] = useState(false)
  const list = (rows ?? []).map(r => ({ ...r, base: r.taxedOn ?? r.base })).filter(r => (!ours || show === 'all' || (show === 'review' ? !r.reviewed : !r.deposit?.cprNo && r.tax > 0)) && `${r.party ?? ''} ${r.ntn ?? ''} ${r.section ?? ''} ${r.code} ${r.number}`.toLowerCase().includes(q.trim().toLowerCase()))
  const picked = ours ? list.filter(r => ticked[r.id]) : [], every = list.length > 0 && picked.length === list.length
  const tick = {
    key: 'tick', width: 44, align: 'center', resizable: false,
    label: <input type="checkbox" aria-label="Select all" checked={every} onChange={() => setTicked(every ? {} : Object.fromEntries(list.map(r => [r.id, true])))} style={CHECK} />,
    render: r => <input type="checkbox" aria-label="Select" checked={!!ticked[r.id]} onChange={() => setTicked(o => ({ ...o, [r.id]: !o[r.id] }))} style={CHECK} />,
  }
  async function review(ids, reviewed) {
    setBusy(true); setCertErr('')
    try { await post('/accounting/tax/review', { ids, reviewed }); setTicked({}); setTurn(x => x + 1) } catch (e) { setCertErr(errText(e)) } finally { setBusy(false) }
  }
  const menu = useRowMenu()
  const [certErr, setCertErr] = useState('')
  // By customer or vendor and section, as the withholding statement wants it
  const groups = Object.values(list.reduce((m, r) => {
    const k = `${r.party ?? ''}|${r.section ?? ''}`
    m[k] = m[k] ?? { key: k, party: r.party, ntn: r.ntn, section: r.section, base: 0, tax: 0, count: 0 }
    m[k].base = r2(m[k].base + r.base); m[k].tax = r2(m[k].tax + r.tax); m[k].count++
    return m
  }, {}))
  const who = ours ? 'Vendor' : 'Customer'
  const heads = [who, 'NTN', 'Section', 'Taxed amount', 'Tax withheld']
  const body = () => groups.map(g => [g.party ?? '', g.ntn ?? '', g.section ?? '', fmt(g.base), fmt(g.tax)])
  const foot = () => ['Total', '', '', fmt(groups.reduce((s, g) => s + g.base, 0)), fmt(groups.reduce((s, g) => s + g.tax, 0))]
  const title = ours ? 'Withholding Tax Deducted' : 'Withholding Tax Suffered'
  // The payments themselves, as the statement and the client's file want them
  const payHeads = ['Date', 'Entry', 'Vendor', 'NTN or CNIC', 'Section', 'Paid to', 'Taxed amount', 'Rate', 'Tax', 'Reason', 'PSID', 'CPR number', 'Deposited on', 'Review']
  const payBody = () => list.map(r => [longDate(r.date), r.number, r.party ?? '', r.ntn ?? '', codeName({ ...r, name: r.code }), r.authority ?? '', fmt(r.base), `${r.rate}%`, fmt(r.tax), r.why ?? '', r.deposit?.psid ?? '', r.deposit?.cprNo ?? '', longDate(r.deposit?.depositedOn), r.reviewed ? 'Reviewed' : 'To review'])
  const payFoot = () => ['Total', '', '', '', '', '', fmt(list.reduce((s, r) => s + r.base, 0)), '', fmt(list.reduce((s, r) => s + r.tax, 0)), '', '', '', '', '']
  async function certificate(r) {
    setCertErr('')
    try {
      const c = await get(`/accounting/tax/certificate/${r.voucherId}`)
      const deducted = c.rows[0]?.kind === 'wht_deducted'
      const agent = deducted ? c.company : c.party, payee = deducted ? c.party : c.company
      const line = (p) => (p ? [p.name, p.ntn && `NTN ${p.ntn}`, p.address].filter(Boolean).join(', ') : '')
      await makePDF({
        title: 'Certificate of Deduction of Tax',
        subtitle: `Withholding agent: ${line(agent)}   Paid to: ${line(payee)}   Payment ${c.number} of ${longDate(c.date)}${c.status === 'reversed' ? ', reversed' : ''}`,
        cols: [{ label: 'Section' }, { label: 'Tax code' }, { label: 'Rate' }, { label: `Taxed amount (${c.currency})`, right: true }, { label: `Tax withheld (${c.currency})`, right: true }, { label: 'CPR number' }, { label: 'Deposited on' }],
        body: c.rows.map(x => [x.section ?? '', x.code, `${x.rate}%`, fmt(x.base), fmt(x.tax), x.cprNo ?? '', longDate(x.depositedOn)]),
        footerRow: ['Total', '', '', fmt(c.rows.reduce((s, x) => s + x.base, 0)), fmt(c.rows.reduce((s, x) => s + x.tax, 0)), '', ''],
      })
    } catch (e) { setCertErr(errText(e)) }
  }
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        {ours && <><FilterSep /><FilterPills value={show} onChange={setShow} options={[['all', 'All'], ['review', 'To review'], ['cpr', 'No CPR']]} /></>}
        <FilterSearch value={q} onChange={setQ} placeholder={`${who}, NTN or section`} width={240} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <HeadPills value={kind} onChange={k => { setKind(k); setTicked({}) }} options={[['wht_deducted', 'We deducted'], ['wht_suffered', 'Deducted from us']]} />
        <ExportBtn disabled={!groups.length}
          onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: i >= 3 })), body: body(), footerRow: foot() })}
          onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Withholding', title, subtitle: period, headers: heads, rows: body(), footerRow: foot(), moneyCols: [3, 4] })} />
      </div>
      {(err || certErr) && <p style={{ color: RED, fontSize: 12.5 }}>{err || certErr}</p>}
      <DataTable id="tax-wht-groups" rows={groups} loading={!rows && !err} rowKey={g => g.key} minWidth={800}
        emptyText="No tax withheld in this period."
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'party', label: who, width: 200, render: g => g.party ?? '' },
          { key: 'ntn', label: 'NTN or CNIC', width: 130, align: 'center', render: g => g.ntn ?? '' },
          { key: 'section', label: 'Section', width: 100, align: 'center', render: g => g.section ?? '' },
          { key: 'count', label: 'Payments', width: 90, align: 'center', render: g => g.count },
          { key: 'base', label: 'Taxed amount', width: 130, align: 'right', render: g => fmt(g.base) },
          { key: 'tax', label: 'Tax withheld', width: 130, align: 'right', render: g => fmt(g.tax) },
        ]} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, margin: '16px 0 8px' }}>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 800, color: NAVY }}>Payments <span style={{ fontWeight: 500, fontSize: 12, color: TEAL }}>Right-click one for its certificate</span></p>
        {ours && <div style={{ display: 'flex', gap: 8 }}>
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title: 'Withholding Payments', subtitle: period, cols: payHeads.map((l, i) => ({ label: l, right: i === 6 || i === 8 })), body: payBody(), footerRow: payFoot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `Withholding Payments ${from} to ${to}.xlsx`, sheetName: 'Payments', title: 'Withholding Payments', subtitle: period, headers: payHeads, rows: payBody(), footerRow: payFoot(), moneyCols: [6, 8] })} />
          <PrimaryButton disabled={busy || !picked.some(r => !r.reviewed)} onClick={() => review(picked.map(r => r.id), true)}>{busy ? 'Saving…' : 'Mark Reviewed'}</PrimaryButton>
        </div>}
      </div>
      <DataTable id={ours ? 'tax-wht-paid' : 'tax-wht-rows'} rows={list} loading={!rows && !err} rowKey={r => r.id} minWidth={ours ? 1125 : 1200}
        emptyText="No tax withheld in this period." columns={ours ? deductedCols(tick) : detailCols(true)}
        onRowContextMenu={(e, r) => menu.open(e, r)} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Withholding certificate', onClick: () => certificate(menu.menu.row) },
        ours && { label: menu.menu.row.reviewed ? 'Mark as to review' : 'Mark reviewed', onClick: () => review([menu.menu.row.id], !menu.menu.row.reviewed) },
      ]} />}
    </>
  )
}

// ══ Codes ═════════════════════════════════════════════════════════════════════

function Codes() {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [removing, setRemoving] = useState(null)
  const menu = useRowMenu()
  const load = () => loadCodes(true).then(l => setRows(l.filter(c => c.kind !== 'wht_deducted')))   // those are on Withholding Sections
  useEffect(() => { load() }, [])
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <PrimaryButton onClick={() => setEdit({})}><PlusIcon /> New Tax Code</PrimaryButton>
      </div>
      <DataTable id="tax-codes" rows={rows ?? []} loading={!rows} rowKey={r => r.id} minWidth={1000}
        emptyText="No tax codes yet." onRowClick={r => setEdit(r)} onRowContextMenu={(e, r) => menu.open(e, r)}
        rowStyle={r => ({ cursor: 'pointer', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Tax code', width: 260, render: r => r.name },
          { key: 'kind', label: 'Kind', width: 210, render: r => KIND[r.kind] },
          { key: 'rate', label: 'Rate', width: 80, align: 'center', render: r => `${r.rate}%` },
          { key: 'section', label: 'Section', width: 100, align: 'center', render: r => r.section ?? '' },
          { key: 'account', label: 'Account', width: 210, render: r => r.account?.accountName ?? '' },
          { key: 'used', label: 'Lines', width: 80, align: 'center', render: r => r.used },
          { key: 'status', label: 'Status', width: 100, align: 'center', render: r => <Chip tone={r.isActive ? [TEAL, '#E0F2F4'] : [NAVY, '#E8EEF6']}>{r.isActive ? 'On' : 'Off'}</Chip> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => setEdit(menu.menu.row) },
        ...(menu.menu.row.used ? [] : [{ label: 'Delete', tone: 'danger', onClick: () => setRemoving(menu.menu.row) }]),
      ]} />}
      {edit && <CodeDialog code={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
      {removing && (
        <DeleteConfirm eyebrow="TAX CODE" title="Delete this tax code?" name={removing.name} confirmLabel="Delete"
          onClose={() => setRemoving(null)} onConfirm={async () => { await del(`/accounting/tax/codes/${removing.id}`); setRemoving(null); load() }}>
          No entry uses it, so nothing in the books changes.
        </DeleteConfirm>
      )}
    </>
  )
}

function CodeDialog({ code, onClose, onSaved }) {
  const { all } = useAccounts()
  const [v, setV] = useState({ name: code.name ?? '', kind: code.kind ?? 'sales', rate: code.rate === undefined ? '' : String(code.rate), section: code.section ?? '', accountId: code.accountId ?? '', isActive: code.isActive ?? true })
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const set = (p) => setV(x => ({ ...x, ...p }))
  const used = code.used > 0
  // Tax sits on the balance sheet: output tax and withholding we hold are liabilities, input and advance tax are assets
  const accounts = (all ?? []).filter(a => a.isPosting !== false && ['asset', 'liability'].includes(a.accountType)).map(a => ({ value: a.id, label: a.accountName }))
  async function save() {
    setBusy(true); setErr('')
    const body = { ...v, section: isWht(v.kind) ? v.section || null : null }
    try { code.id ? await put(`/accounting/tax/codes/${code.id}`, body) : await post('/accounting/tax/codes', body); onSaved() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const head = (n, t) => <p style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 800, color: NAVY, gridColumn: 'span 2' }}><span style={{ color: TEAL }}>{n}.</span> {t}</p>
  return (
    <DialogShell width={600}>
      <DialogHead color={TEAL} eyebrow="TAX CODE" title={code.id ? code.name : 'New Tax Code'} sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, overflowY: 'auto' }}>
        {head(1, 'Code')}
        <div style={{ gridColumn: 'span 2' }}><label style={lab}>Name</label><input value={v.name} onChange={e => set({ name: e.target.value })} placeholder="For example GST 18% on sales" style={box} /></div>
        <div><label style={lab}>Kind</label><StyledSelect compact value={v.kind} onChange={x => set({ kind: x })} disabled={used} options={Object.entries(KIND).filter(([k]) => k !== 'wht_deducted').map(([value, label]) => ({ value, label }))} /></div>
        <div><label style={lab}>Rate (%)</label><input value={v.rate} disabled={used} onChange={e => set({ rate: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>
        {head(2, 'Where it posts')}
        <div style={{ gridColumn: isWht(v.kind) ? 'auto' : 'span 2' }}><label style={lab}>Account</label><StyledSelect compact value={v.accountId} onChange={x => set({ accountId: x })} disabled={used} options={accounts} /></div>
        {isWht(v.kind) && <div><label style={lab}>Section</label><input value={v.section} onChange={e => set({ section: e.target.value })} placeholder="For example 153(1)(b)" style={box} /></div>}
        {used && <p style={{ gridColumn: 'span 2', margin: 0, fontSize: 12, color: TEAL }}>On {code.used} entry lines, so its kind, rate and account stay. For a new rate add a new code and switch this one off.</p>}
        <label style={{ gridColumn: 'span 2', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer' }}>
          <input type="checkbox" checked={v.isActive} onChange={e => set({ isActive: e.target.checked })} style={{ width: 15, height: 15, accentColor: TEAL }} />Code is on
        </label>
        {err && <p style={{ gridColumn: 'span 2', color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !v.name.trim() || !v.accountId || v.rate === ''} style={dialogBtn(TEAL)}>{busy ? 'Saving…' : 'Save Code'}</button>
        </div>
      </div>
    </DialogShell>
  )
}
