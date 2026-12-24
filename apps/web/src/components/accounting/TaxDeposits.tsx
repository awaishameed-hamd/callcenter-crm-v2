// @ts-nocheck
'use client'

// Paying withheld tax to the government (user, 2026-12-24): tax held from vendors and salaries goes into payment slips,
// one slip for many payees; then the PSID, the bank payment and the CPR number, typed one by one or pasted from Excel.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterPills, FilterSearch, FilterSep, HeadPills, PrimaryButton, SecondaryButton } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, ExportBtn, makePDF, makeXLSX } from './shared'
import { get, post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccounts, todayPk } from './arShared'
import { sectionName } from './fbrShared'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const cellBox = { ...inputStyle, height: 26, padding: '0 8px', fontSize: 12 }
const BOXED = { padding: '3px 6px' }   // a box fits the row without making it taller
const check = { width: 15, height: 15, accentColor: TEAL, cursor: 'pointer' }
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const sum = (l, k) => r2(l.reduce((s, x) => s + Number(x[k] || 0), 0))
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const monthName = (m) => (m ? new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' }) : '')
const months = (l) => [{ value: '', label: 'All months' }, ...[...new Set(l.map(x => x.month))].sort().reverse().map(m => ({ value: m, label: monthName(m) }))]

/** Ticks on a list: only rows on screen count, so nothing hidden by a filter is ever sent. */
export function useTicks(list) {
  const [on, setOn] = useState({})
  const picked = list.filter(r => on[r.id])
  const all = list.length > 0 && picked.length === list.length
  return {
    picked, clear: () => setOn({}),
    column: {
      key: 'tick', width: 44, align: 'center', resizable: false,
      label: <input type="checkbox" aria-label="Select all" checked={all} onChange={() => setOn(all ? {} : Object.fromEntries(list.map(r => [r.id, true])))} style={check} />,
      render: r => <input type="checkbox" aria-label="Select" checked={!!on[r.id]} onClick={e => e.stopPropagation()} onChange={() => setOn(o => ({ ...o, [r.id]: !o[r.id] }))} style={check} />,
    },
  }
}

export function TaxDeposits() {
  const [tab, setTab] = useState('owed')
  const [owed, setOwed] = useState(null), [slips, setSlips] = useState(null), [err, setErr] = useState('')
  const load = () => Promise.all([get('/accounting/tax/owed').then(setOwed), get('/accounting/tax/deposits').then(setSlips)]).catch(e => { setErr(errText(e)); setOwed(o => o ?? []); setSlips(o => o ?? []) })
  useEffect(() => { load() }, [])
  const pills = <HeadPills value={tab} onChange={setTab} options={[['owed', 'To deposit'], ['slips', 'Payment slips']]} />
  return (
    <>
      {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
      {tab === 'owed' ? <Owed rows={owed} pills={pills} onDone={() => { load(); setTab('slips') }} /> : <Slips rows={slips} pills={pills} reload={load} />}
    </>
  )
}

function Owed({ rows, pills, onDone }) {
  const [month, setMonth] = useState(''), [kind, setKind] = useState('all'), [q, setQ] = useState(''), [asking, setAsking] = useState(false)
  const list = (rows ?? []).filter(r => (!month || r.month === month) && (kind === 'all' || r.kind === kind) && `${r.payee} ${r.ntn ?? ''} ${r.section} ${r.code} ${r.number ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ticks = useTicks(list), { picked } = ticks
  const heads = ['Month', 'Date', 'Entry', 'Payee', 'NTN or CNIC', 'Section', 'Paid to', 'Amount paid', 'Tax']
  const body = () => list.map(r => [monthName(r.month), longDate(r.date), r.number ?? '', r.payee, r.ntn ?? '', sectionName(r.section, r.code), r.authority ?? '', fmt(r.amount), fmt(r.tax)])
  const foot = () => ['Total', '', '', '', '', '', '', fmt(sum(list, 'amount')), fmt(sum(list, 'tax'))]
  const title = 'Withheld Tax to Deposit'
  return (
    <>
      <FilterBar>
        <PillSelect value={month} onChange={setMonth} options={months(rows ?? [])} searchable={false} minWidth={130} />
        <FilterSep />
        <FilterPills value={kind} onChange={setKind} options={[['all', 'All'], ['vendor', 'Vendors'], ['salary', 'Salaries']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Payee, NTN or section" width={240} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {pills}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {picked.length > 0 && <span style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Selected tax {fmt(sum(picked, 'tax'))}</span>}
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title, subtitle: month ? monthName(month) : 'All months', cols: heads.map((l, i) => ({ label: l, right: i >= 7 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title}${month ? ` ${month}` : ''}.xlsx`, sheetName: 'To deposit', title, subtitle: month ? monthName(month) : 'All months', headers: heads, rows: body(), footerRow: foot(), moneyCols: [7, 8] })} />
          <PrimaryButton disabled={!picked.length} onClick={() => setAsking(true)}>Prepare Slips</PrimaryButton>
        </div>
      </div>
      <DataTable id="tax-owed" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1080} emptyText="No withheld tax is waiting to be deposited."
        columns={[
          ticks.column,
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'month', label: 'Month', width: 90, align: 'center', render: r => monthName(r.month) },
          { key: 'number', label: 'Entry', width: 115, align: 'center', render: r => r.number ?? '' },
          { key: 'payee', label: 'Payee', width: 170, render: r => r.payee },
          { key: 'ntn', label: 'NTN or CNIC', width: 130, align: 'center', render: r => r.ntn ?? '' },
          { key: 'section', label: 'Section', width: 200, render: r => sectionName(r.section, r.code) },
          { key: 'authority', label: 'Paid to', width: 75, align: 'center', render: r => r.authority ?? '' },
          { key: 'amount', label: 'Amount paid', width: 115, align: 'right', render: r => fmt(r.amount) },
          { key: 'tax', label: 'Tax', width: 100, align: 'right', render: r => fmt(r.tax) },
          { key: 'reviewed', label: 'Review', width: 95, align: 'center', render: r => <Chip tone={r.reviewed ? [TEAL, '#E0F2F4'] : [RED, '#FEE2E2']}>{r.reviewed ? 'Reviewed' : 'To review'}</Chip> },
        ]} />
      {asking && <PrepareDialog rows={picked} onClose={() => setAsking(false)} onDone={() => { setAsking(false); ticks.clear(); onDone() }} />}
    </>
  )
}

function PrepareDialog({ rows, onClose, onDone }) {
  const [each, setEach] = useState('section'), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const slips = new Set(rows.map(r => [r.kind, r.codeId, r.month, each === 'payee' ? r.payeeId : ''].join('|'))).size
  const open = rows.filter(r => !r.reviewed).length
  async function go() {
    setBusy(true); setErr('')
    try { await post('/accounting/tax/deposits', { ids: rows.map(r => r.id), each }); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <DialogShell width={520}>
      <DialogHead color={TEAL} eyebrow="TAX DEPOSIT" title="Prepare payment slips" sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gap: 12, fontSize: 13, color: NAVY }}>
        <div><label style={lab}>One slip for each</label><StyledSelect value={each} onChange={setEach} options={[{ value: 'section', label: 'Section and month, all payees together' }, { value: 'payee', label: 'Payee, section and month' }]} /></div>
        <p style={{ margin: 0 }}>{rows.length} {rows.length === 1 ? 'payment goes' : 'payments go'} into {slips} {slips === 1 ? 'slip' : 'slips'}, {fmt(sum(rows, 'tax'))} in all. Each slip takes one PSID and one CPR number.</p>
        {open > 0 && <p style={{ margin: 0, color: RED }}>{open} of them {open === 1 ? 'has a section' : 'have sections'} no one has reviewed yet.</p>}
        {err && <p style={{ margin: 0, color: RED, fontSize: 12.5 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={go} disabled={busy} style={dialogBtn(TEAL)}>{busy ? 'Preparing…' : 'Prepare Slips'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

const state = (d) => (d.voucherId ? (d.cprNo ? 'Done' : 'No CPR') : 'To pay')
const STATE_TONE = { Done: [TEAL, '#E0F2F4'], 'No CPR': ['#92400E', '#FEF3C7'], 'To pay': [RED, '#FEE2E2'] }
const COLS = ['psid', 'cprNo', 'depositedOn']
/** A pasted date as the API takes it: 2026-12-24, or day first as Excel shows it here. */
const pasteDate = (t) => { const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : '' }

function Slips({ rows, pills, reload }) {
  const [month, setMonth] = useState(''), [show, setShow] = useState('all'), [q, setQ] = useState('')
  const [draft, setDraft] = useState({}), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [paying, setPaying] = useState(false), [open, setOpen] = useState(null), [removing, setRemoving] = useState(null)
  const menu = useRowMenu()
  const list = (rows ?? []).filter(r => (!month || r.month === month) && (show === 'all' || state(r) === show) && `${r.title} ${r.psid ?? ''} ${r.cprNo ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ticks = useTicks(list), { picked } = ticks, unpaid = picked.filter(r => !r.voucherId)
  const val = (r, k) => draft[r.id]?.[k] ?? r[k] ?? ''
  const edit = (id, p) => setDraft(d => ({ ...d, [id]: { ...d[id], ...p } }))
  // A column copied from Excel fills down from the box it is pasted in, and across when it has more columns
  const paste = (i, k) => (e) => {
    const text = e.clipboardData.getData('text').replace(/\r/g, '').replace(/\n+$/, '')
    if (!/[\n\t]/.test(text)) return
    e.preventDefault()
    const at = COLS.indexOf(k), cells = text.split('\n').map(l => l.split('\t').map(c => c.trim()))
    setDraft(d => {
      const n = { ...d }
      cells.forEach((row, y) => { const r = list[i + y]; if (r) row.forEach((c, x) => { const key = COLS[at + x]; if (key) n[r.id] = { ...n[r.id], [key]: key === 'depositedOn' ? pasteDate(c) : c } }) })
      return n
    })
  }
  async function save() {
    setBusy(true); setErr('')
    try {
      await put('/accounting/tax/deposits/numbers', { rows: Object.entries(draft).map(([id, d]) => ({ id, ...Object.fromEntries(Object.entries(d).map(([k, x]) => [k, x || null])) })) })
      setDraft({}); await reload()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const heads = ['Month', 'Slip', 'Paid to', 'Payees', 'Tax', 'PSID', 'CPR number', 'Deposited on', 'Bank entry', 'Status']
  const body = () => list.map(r => [monthName(r.month), r.title, r.authority, String(r.payees), fmt(r.amount), r.psid ?? '', r.cprNo ?? '', longDate(r.depositedOn), r.voucherNumber ?? '', state(r)])
  const foot = () => ['Total', '', '', '', fmt(sum(list, 'amount')), '', '', '', '', '']
  const title = 'Tax Payment Slips'
  const input = (k, extra = {}) => (r, i) => <input value={val(r, k)} onChange={e => edit(r.id, { [k]: e.target.value })} onPaste={paste(i, k)} onClick={e => e.stopPropagation()} aria-label={k === 'psid' ? 'PSID' : k === 'cprNo' ? 'CPR number' : 'Deposited on'} style={cellBox} {...extra} />
  return (
    <>
      <FilterBar>
        <PillSelect value={month} onChange={setMonth} options={months(rows ?? [])} searchable={false} minWidth={130} />
        <FilterSep />
        <FilterPills value={show} onChange={setShow} options={[['all', 'All'], ['To pay', 'To pay'], ['No CPR', 'No CPR'], ['Done', 'Done']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Slip, PSID or CPR" width={240} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {pills}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {picked.length > 0 && <span style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Selected tax {fmt(sum(picked, 'amount'))}</span>}
          {Object.keys(draft).length > 0 && <SecondaryButton onClick={() => setDraft({})}>Undo Typing</SecondaryButton>}
          {Object.keys(draft).length > 0 && <PrimaryButton onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Numbers'}</PrimaryButton>}
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title, subtitle: month ? monthName(month) : 'All months', cols: heads.map((l, i) => ({ label: l, right: i === 4 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title}${month ? ` ${month}` : ''}.xlsx`, sheetName: 'Slips', title, subtitle: month ? monthName(month) : 'All months', headers: heads, rows: body(), footerRow: foot(), moneyCols: [4] })} />
          <PrimaryButton disabled={!unpaid.length} onClick={() => setPaying(true)}>Record Payment</PrimaryButton>
        </div>
      </div>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      <DataTable id="tax-slips" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1118} emptyText="No payment slips yet. Prepare them from the tax to deposit."
        onRowClick={r => setOpen(r)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          ticks.column,
          { key: 'n', label: '#', width: 40, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'month', label: 'Month', width: 76, align: 'center', render: r => monthName(r.month) },
          { key: 'title', label: 'Slip', width: 140, render: r => r.title },
          { key: 'authority', label: 'Paid to', width: 68, align: 'center', render: r => r.authority },
          { key: 'payees', label: 'Payees', width: 66, align: 'center', render: r => r.payees },
          { key: 'amount', label: 'Tax', width: 92, align: 'right', render: r => fmt(r.amount) },
          { key: 'psid', label: 'PSID', width: 128, cellStyle: BOXED, render: input('psid') },
          { key: 'cprNo', label: 'CPR number', width: 138, cellStyle: BOXED, render: input('cprNo') },
          { key: 'depositedOn', label: 'Deposited on', width: 122, cellStyle: BOXED, render: input('depositedOn', { type: 'date' }) },
          { key: 'voucher', label: 'Bank entry', width: 122, align: 'center', render: r => r.voucherNumber ?? '' },
          { key: 'state', label: 'Status', width: 81, align: 'center', render: r => <Chip tone={STATE_TONE[state(r)]}>{state(r)}</Chip> },
        ]} />
      <p style={{ margin: '8px 0 0', fontSize: 12, color: TEAL }}>Copy PSID, CPR and date columns from Excel and paste them in the first box: they fill down the list as it is shown.</p>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Payees', onClick: () => setOpen(menu.menu.row) },
        !menu.menu.row.voucherId && { label: 'Take slip apart', tone: 'danger', onClick: () => setRemoving(menu.menu.row) },
      ]} />}
      {open && <SlipDialog slip={open} onClose={() => setOpen(null)} />}
      {paying && <PayDialog slips={unpaid} onClose={() => setPaying(false)} onDone={() => { setPaying(false); ticks.clear(); reload() }} />}
      {removing && (
        <DeleteConfirm eyebrow="PAYMENT SLIP" title="Take this slip apart?" name={`${removing.title}, ${monthName(removing.month)}`} confirmLabel="Take Apart" busyLabel="Taking apart"
          onClose={() => setRemoving(null)} onConfirm={async () => { await del(`/accounting/tax/deposits/${removing.id}`); setRemoving(null); reload() }}>
          Its tax goes back to the list to deposit. The PSID and CPR number typed on it are lost.
        </DeleteConfirm>
      )}
    </>
  )
}

function PayDialog({ slips, onClose, onDone }) {
  const { bankNames } = useAccounts()
  const [v, setV] = useState({ date: todayPk(), paymentAccountId: '' }), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const set = (p) => setV(x => ({ ...x, ...p }))
  async function go() {
    setBusy(true); setErr('')
    try { await post('/accounting/tax/deposits/pay', { ids: slips.map(s => s.id), ...v }); onDone() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <DialogShell width={560}>
      <DialogHead color={TEAL} eyebrow="TAX DEPOSIT" title="Record the bank payment" sub={`${slips.length} ${slips.length === 1 ? 'slip' : 'slips'}, ${fmt(sum(slips, 'amount'))}`} onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, fontSize: 13, color: NAVY }}>
        <div><label style={lab}>Paid on</label><input type="date" value={v.date} onChange={e => set({ date: e.target.value })} style={box} /></div>
        <div><label style={lab}>Paid from</label><StyledSelect value={v.paymentAccountId} onChange={paymentAccountId => set({ paymentAccountId })} options={bankNames} placeholder="Bank or cash account" /></div>
        <p style={{ gridColumn: 'span 2', margin: 0 }}>One bank payment is entered for each slip, and the tax owed goes down by it. This records a payment already made; it does not move money.</p>
        {err && <p style={{ gridColumn: 'span 2', margin: 0, color: RED, fontSize: 12.5 }}>{err}</p>}
        <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={go} disabled={busy || !v.date || !v.paymentAccountId} style={dialogBtn(TEAL)}>{busy ? 'Recording…' : 'Record Payment'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

/** The people on a slip, with what a tax statement asks for about each. */
function SlipDialog({ slip, onClose }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => { get(`/accounting/tax/deposits/${slip.id}`).then(setD).catch(e => setErr(errText(e))) }, [slip.id])
  const rows = d?.rows ?? []
  const heads = ['Payee', 'NTN', 'CNIC', 'Address', 'City', 'Section', 'Nature of payment', 'Date', 'Amount paid', 'Rate', 'Tax', 'CPR number', 'Deposited on']
  const body = () => rows.map(r => [r.payee, r.ntn ?? '', r.cnic ?? '', r.address ?? '', r.city ?? '', r.section, r.nature, longDate(r.date), fmt(r.amount), `${r.rate}%`, fmt(r.tax), d.cprNo ?? '', longDate(d.depositedOn)])
  const foot = () => ['Total', '', '', '', '', '', '', '', fmt(sum(rows, 'amount')), '', fmt(sum(rows, 'tax')), '', '']
  const title = `Tax Slip ${slip.title}`, name = title.replace(/[\\/:*?"<>|]/g, ' ')
  return (
    <DialogShell width={1100}>
      <DialogHead color={TEAL} eyebrow="PAYMENT SLIP" title={slip.title} sub={`${monthName(slip.month)}, ${fmt(slip.amount)}`} onClose={onClose}
        right={<ExportBtn head disabled={!rows.length}
          onPDF={() => makePDF({ title, subtitle: [monthName(slip.month), d.psid && `PSID ${d.psid}`, d.cprNo && `CPR ${d.cprNo}`].filter(Boolean).join(', '), cols: heads.map((l, i) => ({ label: l, right: i === 8 || i === 10 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
          onXLSX={() => makeXLSX({ filename: `${name} ${slip.month}.xlsx`, sheetName: 'Payees', title, subtitle: monthName(slip.month), headers: heads, rows: body(), footerRow: foot(), moneyCols: [8, 10] })} />} />
      <div style={{ padding: 14, overflow: 'auto' }}>
        {err && <p style={{ color: RED, fontSize: 12.5 }}>{err}</p>}
        <DataTable id="tax-slip-payees" rows={rows} loading={!d && !err} rowKey={(_, i) => String(i)} minWidth={1050} emptyText="No payees."
          columns={[
            { key: 'n', label: '#', width: 40, align: 'center', resizable: false, render: (_, i) => i + 1 },
            { key: 'payee', label: 'Payee', width: 180, render: r => r.payee },
            { key: 'ntn', label: 'NTN', width: 95, align: 'center', render: r => r.ntn ?? '' },
            { key: 'cnic', label: 'CNIC', width: 130, align: 'center', render: r => r.cnic ?? '' },
            { key: 'city', label: 'City', width: 90, align: 'center', render: r => r.city ?? '' },
            { key: 'date', label: 'Date', width: 100, align: 'center', render: r => longDate(r.date) },
            { key: 'number', label: 'Entry', width: 115, align: 'center', render: r => r.number ?? '' },
            { key: 'amount', label: 'Amount paid', width: 115, align: 'right', render: r => fmt(r.amount) },
            { key: 'rate', label: 'Rate', width: 60, align: 'center', render: r => `${r.rate}%` },
            { key: 'tax', label: 'Tax', width: 100, align: 'right', render: r => fmt(r.tax) },
          ]} />
      </div>
    </DialogShell>
  )
}
