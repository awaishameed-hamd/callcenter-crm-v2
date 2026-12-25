// @ts-nocheck
'use client'

// Sales Tax (Phase 3; a section of its own since 2026-12-25, withholding is in WithholdingTab): the tax of a period, every
// taxed entry, and the tax codes for Settings. Also what entry forms use to show tax: codes, figures and totals.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { FilterBar, FilterPills, FilterSearch, FilterCount, FilterEnd, PrimaryButton, PlusIcon, HeadPills, StatCard } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader, ExportBtn, makePDF, makeXLSX, usePeriod, PeriodPicker } from './shared'
import { get, post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccounts, useAccSettings, TYPE_LABEL } from './arShared'
import { sectionName } from './fbrShared'
import { goAccounting } from '@/lib/accountingNav'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')

export const KIND = { sales: 'Sales tax on sales', purchase: 'Sales tax on purchases', wht_deducted: 'Withholding we deduct', wht_suffered: 'Withholding deducted from us' }
export const isWht = (k) => k === 'wht_deducted' || k === 'wht_suffered'
/** The codes each entry form takes on its lines, as the API (tax.ts KINDS_FOR). On a receipt a withholding section is tax taken from us; tax we withhold is on the payment as a whole: WithholdBox. */
export const KINDS_FOR = {
  invoice: ['sales'], credit_memo: ['sales'], sales_receipt: ['sales', 'wht_suffered', 'wht_deducted'], bank_deposit: ['sales', 'wht_suffered', 'wht_deducted'],
  bill: ['purchase'], vendor_credit: ['purchase'], expense: ['purchase'], cheque: ['purchase'],
}

let codesReq = null
export const loadCodes = (fresh = false) => (codesReq = !fresh && codesReq ? codesReq : get('/accounting/tax/codes').catch(() => { codesReq = null; return [] }))

/** The rate a code takes on a line or a receipt: its own, or for a withholding section ours as a company. Null: the tax has to be typed. */
const rateOf = (c) => (c.kind !== 'wht_deducted' ? c.rate : c.basis === 'sales_tax' ? null : c.now?.company ?? null)
const labelOf = (c) => (c.kind === 'wht_deducted' ? sectionName(c.section, c.name) : c.name)

/**
 * The tax codes an entry form offers, or null when the form has no tax column: tax is off in Settings (unless
 * the entry being edited already carries tax, so it saves again as it was) or the form takes none.
 */
export function useTaxCodes(form, force = false) {
  const s = useAccSettings(), on = !!s?.taxEnabled || force
  const [codes, setCodes] = useState(null)
  useEffect(() => { if (on) loadCodes().then(setCodes) }, [on])
  if (!on || !codes || !KINDS_FOR[form]) return null
  // A line has no box for typed tax, so a section without a rate for us is left to Receive Payment
  return codes.map(c => ({ ...c, rate: rateOf(c), label: labelOf(c) + (!c.isActive ? ' (switched off)' : c.ended ? ' (ended)' : '') })).filter(c => KINDS_FOR[form].includes(c.kind) && c.rate !== null)
}
/** The codes and withholding sections for tax a customer deducted from us, for Receive Payment. Null when tax is off. */
export function useWhtCodes() {
  const s = useAccSettings()
  const [codes, setCodes] = useState(null)
  useEffect(() => { if (s?.taxEnabled) loadCodes().then(setCodes) }, [s?.taxEnabled])
  if (!s?.taxEnabled || !codes) return null
  return codes.filter(c => c.isActive && !c.ended && isWht(c.kind)).map(c => ({ ...c, rate: rateOf(c), label: labelOf(c) })).sort((a, b) => (a.kind === 'wht_suffered' ? 0 : 1) - (b.kind === 'wht_suffered' ? 0 : 1))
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

// ══ Sales Tax ═════════════════════════════════════════════════════════════════

/** Says that tax is switched off on entries, and opens where it is switched on. */
export function TaxOff() {
  const s = useAccSettings()
  if (!s || s.taxEnabled) return null
  return (
    <button type="button" onClick={() => goAccounting('settings', 'tax')}
      style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 8, padding: '7px 14px', borderRadius: 8, border: '1px solid #FBC02D', background: '#FFFDE7', color: '#795548', fontSize: 12, fontWeight: 700, fontFamily: F, cursor: 'pointer' }}>
      Tax is switched off on entries. Open Settings to switch it on.
    </button>
  )
}

export function TaxTab() {
  const [tab, setTab] = useState('summary')
  const p = usePeriod('month'), period = `${longDate(p.from)} to ${longDate(p.to)}`
  return (
    <>
      <AccHeader title="Sales Tax" actions={<HeadPills value={tab} onChange={setTab} options={[['summary', 'Summary'], ['sales', 'On Sales'], ['purchase', 'On Purchases']]} />} />
      <TaxOff />
      {tab === 'summary' ? <Summary p={p} period={period} onOpen={setTab} /> : <Detail key={tab} kind={tab} p={p} period={period} />}
    </>
  )
}

export function useReport(path, params) {
  const [data, setData] = useState(null), [err, setErr] = useState('')
  const key = JSON.stringify(params)
  useEffect(() => { setData(null); setErr(''); get(path, params).then(setData).catch(e => { setErr(errText(e)); setData(null) }) }, [path, key])
  return [data, err]
}

function Summary({ p, period, onOpen }) {
  const { from, to } = p
  const [d, err] = useReport('/accounting/tax/summary', { from, to })
  const rows = (d?.rows ?? []).filter(r => !isWht(r.kind)), back = d?.payable < 0
  const heads = ['Tax code', 'Kind', 'Rate', 'Taxed amount', 'Tax']
  const body = () => rows.map(r => [r.name, KIND[r.kind], `${r.rate}%`, fmt(r.base), fmt(r.tax)])
  const title = 'Sales Tax Summary'
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        <FilterEnd>
          <ExportBtn disabled={!rows.length}
            onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: i >= 3 })), body: body() })}
            onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Sales tax', title, subtitle: period, headers: heads, rows: body(), moneyCols: [3, 4] })} />
        </FilterEnd>
      </FilterBar>
      {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 8 }}>
        <StatCard label="Tax on sales" value={fmt(d?.output ?? 0)} color={NAVY} loading={!d && !err} onClick={() => onOpen('sales')} />
        <StatCard label="Tax on purchases" value={fmt(d?.input ?? 0)} color={TEAL} loading={!d && !err} onClick={() => onOpen('purchase')} />
        <StatCard label={back ? 'Refundable' : 'Payable'} value={fmt(Math.abs(d?.payable ?? 0))} color={back ? '#15803D' : RED} loading={!d && !err} />
      </div>
      <DataTable id="tax-summary" rows={rows} loading={!d && !err} rowKey={r => r.id} minWidth={800}
        emptyText="No taxed entries in this period." onRowClick={r => onOpen(r.kind)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Tax code', width: 230, render: r => r.name },
          { key: 'kind', label: 'Kind', width: 200, render: r => KIND[r.kind] },
          { key: 'rate', label: 'Rate', width: 80, align: 'center', render: r => `${r.rate}%` },
          { key: 'base', label: 'Taxed amount', width: 140, align: 'right', render: r => fmt(r.base) },
          { key: 'tax', label: 'Tax', width: 120, align: 'right', render: r => fmt(r.tax) },
        ]} />
    </>
  )
}

function Detail({ kind, p, period }) {
  const { from, to } = p, [q, setQ] = useState('')
  const [rows, err] = useReport('/accounting/tax/detail', { from, to, kind })
  const list = (rows ?? []).filter(r => `${r.number} ${r.party ?? ''} ${r.code}`.toLowerCase().includes(q.trim().toLowerCase())), who = kind === 'sales' ? 'Customer' : 'Vendor'
  const heads = ['Date', 'Entry', 'Type', who, 'Tax code', 'Taxed amount', 'Tax']
  const body = () => list.map(r => [longDate(r.date), r.number, TYPE_LABEL[r.type] ?? r.type, r.party ?? '', r.code, fmt(r.base), fmt(r.tax)])
  const foot = () => ['Total', '', '', '', '', fmt(list.reduce((s, r) => s + r.base, 0)), fmt(list.reduce((s, r) => s + r.tax, 0))]
  const title = KIND[kind]
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        <FilterSearch value={q} onChange={setQ} placeholder={`${who}, entry or tax code`} width={240} />
        <FilterEnd>
          <FilterCount>Tax {fmt(list.reduce((s, r) => s + r.tax, 0))}</FilterCount>
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: i >= 5 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Sales tax', title, subtitle: period, headers: heads, rows: body(), footerRow: foot(), moneyCols: [5, 6] })} />
        </FilterEnd>
      </FilterBar>
      {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
      <DataTable id="tax-detail" rows={list} loading={!rows && !err} rowKey={r => r.id} minWidth={1000} emptyText="No taxed entries in this period."
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'date', label: 'Date', width: 110, align: 'center', render: r => longDate(r.date) },
          { key: 'number', label: 'Entry', width: 140, align: 'center', render: r => r.number },
          { key: 'type', label: 'Type', width: 130, render: r => TYPE_LABEL[r.type] ?? r.type },
          { key: 'party', label: who, width: 200, render: r => r.party ?? '' },
          { key: 'code', label: 'Tax code', width: 200, render: r => r.code },
          { key: 'base', label: 'Taxed amount', width: 140, align: 'right', render: r => fmt(r.base) },
          { key: 'tax', label: 'Tax', width: 120, align: 'right', render: r => fmt(r.tax) },
        ]} />
    </>
  )
}

// ══ Codes ═════════════════════════════════════════════════════════════════════

/** Settings, Sales Tax Codes. */
export function Codes() {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [removing, setRemoving] = useState(null), [kind, setKind] = useState('all'), [q, setQ] = useState('')
  const menu = useRowMenu()
  const load = () => loadCodes(true).then(l => setRows(l.filter(c => !isWht(c.kind))))   // those are on Withholding Sections
  useEffect(() => { load() }, [])
  const list = (rows ?? []).filter(r => (kind === 'all' || r.kind === kind) && `${r.name} ${r.account?.accountName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <AccHeader title="Sales Tax Codes" actions={<PrimaryButton onClick={() => setEdit({})}><PlusIcon /> New Tax Code</PrimaryButton>} />
      <FilterBar>
        <FilterPills value={kind} onChange={setKind} options={[['all', 'All'], ['sales', 'On sales'], ['purchase', 'On purchases']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Tax code or account" />
        <FilterCount>{list.length} {list.length === 1 ? 'code' : 'codes'}</FilterCount>
      </FilterBar>
      <DataTable id="tax-codes" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1000}
        emptyText="No tax codes yet." onRowClick={r => setEdit(r)} onRowContextMenu={(e, r) => menu.open(e, r)}
        rowStyle={r => ({ cursor: 'pointer', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Tax code', width: 260, render: r => r.name },
          { key: 'kind', label: 'Kind', width: 210, render: r => KIND[r.kind] },
          { key: 'rate', label: 'Rate', width: 80, align: 'center', render: r => `${r.rate}%` },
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

export function CodeDialog({ code, onClose, onSaved }) {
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
        <div><label style={lab}>Kind</label><StyledSelect compact value={v.kind} onChange={x => set({ kind: x })} disabled={used} options={Object.entries(KIND).filter(([k]) => (isWht(v.kind) ? k === v.kind : !isWht(k))).map(([value, label]) => ({ value, label }))} /></div>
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
