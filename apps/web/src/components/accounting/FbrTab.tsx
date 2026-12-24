// @ts-nocheck
'use client'

// FBR (user, 2026-12-24): invoices checked and sent to FBR's digital invoicing, one or many at once; who is registered
// for sales tax, asked from FBR; and the withholding statement for IRIS, vendors and salaries together.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import { FilterBar, FilterPills, FilterSearch, FilterSep, HeadPills, PrimaryButton, SecondaryButton } from '@/components/ui/PageChrome'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, ExportBtn, makePDF, makeXLSX, PeriodPicker, usePeriod } from './shared'
import { get, post, errText, F, inputStyle, labelStyle, Chip, useAccSettings } from './arShared'
import { usePaperActions } from './papers'
import { useTicks } from './TaxDeposits'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const sum = (l, k) => r2(l.reduce((s, x) => s + Number(x[k] || 0), 0))
const longDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const PART = 5   // FBR takes seconds for each, so a long list goes in parts and the count moves

export function FbrTab() {
  const s = useAccSettings(), [tab, setTab] = useState('invoices')
  const pills = <HeadPills value={tab} onChange={setTab} options={[['invoices', 'Invoices'], ['parties', 'Registration'], ['statement', 'Withholding Statement']]} />
  if (tab === 'statement') return <Statement pills={pills} />
  if (s && !s.fbr?.on) return (
    <>
      <div style={{ marginBottom: 10 }}>{pills}</div>
      <p style={{ fontSize: 13, color: NAVY, fontFamily: F }}>FBR digital invoicing is off. An admin or director switches it on in Settings, section 10, with the token FBR gives.</p>
    </>
  )
  return tab === 'invoices' ? <Invoices pills={pills} mode={s?.fbr?.mode} /> : <Parties pills={pills} />
}

/** Runs a long list through one call in parts; `at` moves as each part comes back. */
async function inParts(ids, path, onAt) {
  const out = []
  for (let i = 0; i < ids.length; i += PART) { onAt(i); out.push(...await post(path, { ids: ids.slice(i, i + PART) })) }
  return out
}

// ══ Invoices ══════════════════════════════════════════════════════════════════

const STATE = { none: 'Not sent', sending: 'Sending', sent: 'Sent', failed: 'Refused', unsure: 'No answer' }
const TONE = { none: [NAVY, '#E3E9F3'], sending: ['#92400E', '#FEF3C7'], sent: ['#15803D', '#DCF5E5'], failed: [RED, '#FDECEC'], unsure: ['#92400E', '#FEF3C7'] }
const sendable = (r, mode) => !r.missing.length && (['none', 'failed'].includes(r.status) || (mode === 'sandbox' && r.mode === 'sandbox'))
const says = (r) => (r.status === 'sent' ? '' : r.missing.length ? `Missing: ${r.missing.join(', ')}` : r.error ?? '')

function Invoices({ pills, mode }) {
  const p = usePeriod('month'), { from, to } = p
  const [rows, setRows] = useState(null), [show, setShow] = useState('all'), [q, setQ] = useState(''), [err, setErr] = useState('')
  const [asking, setAsking] = useState(null), [done, setDone] = useState(null), [at, setAt] = useState(null), [open, setOpen] = useState(null)
  const menu = useRowMenu(), pa = usePaperActions()
  const load = () => get('/accounting/fbr/invoices', { from: from || undefined, to: to || undefined }).then(x => { setRows(x); setErr('') }).catch(e => { setRows([]); setErr(errText(e)) })
  useEffect(() => { setRows(null); load() }, [from, to])
  const list = (rows ?? []).filter(r => (show === 'all' || (show === 'missing' ? r.status !== 'sent' && r.missing.length : show === 'failed' ? ['failed', 'unsure'].includes(r.status) : r.status === show))
    && `${r.number} ${r.party} ${r.fbrNumber ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ticks = useTicks(list), ready = ticks.picked.filter(r => sendable(r, mode))
  async function run(kind, list) {
    setErr('')
    try {
      const res = await inParts(list.map(r => r.id), `/accounting/fbr/invoices/${kind}`, i => setAt({ kind, i, n: list.length }))
      setDone({ kind, res }); ticks.clear()
    } catch (e) { setErr(errText(e)) } finally { setAt(null); load() }
  }
  const heads = ['Date', 'Invoice', 'Customer', 'Value', 'Sales tax', 'Total', 'FBR invoice number', 'Status', 'Note']
  const body = () => list.map(r => [longDate(r.date), r.number, r.party, fmt(r.value), fmt(r.tax), fmt(r.total), r.fbrNumber ?? '', STATE[r.status], says(r)])
  const foot = () => ['Total', '', '', fmt(sum(list, 'value')), fmt(sum(list, 'tax')), fmt(sum(list, 'total')), '', '', '']
  const title = 'FBR Digital Invoices', subtitle = `${longDate(from)} to ${longDate(to)}`, m = menu.menu?.row
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        <FilterSep />
        <FilterPills value={show} onChange={setShow} options={[['all', 'All'], ['none', 'Not sent'], ['sent', 'Sent'], ['failed', 'Refused'], ['missing', 'Missing details']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Invoice, customer or FBR number" width={230} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {pills}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {mode === 'sandbox' && <Chip tone={['#92400E', '#FEF3C7']}>Sandbox, tests only</Chip>}
          {at && <span style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>{at.kind === 'send' ? 'Sending' : 'Checking'} {Math.min(at.i + 1, at.n)} of {at.n}…</span>}
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title, subtitle, cols: heads.map((l, i) => ({ label: l, right: i >= 3 && i <= 5 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Invoices', title, subtitle, headers: heads, rows: body(), footerRow: foot(), moneyCols: [3, 4, 5] })} />
          <SecondaryButton disabled={!ready.length || !!at} onClick={() => run('check', ready)}>Check with FBR</SecondaryButton>
          <PrimaryButton disabled={!ready.length || !!at} onClick={() => setAsking(ready)}>Send to FBR</PrimaryButton>
        </div>
      </div>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      <DataTable id="fbr-invoices" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1118} emptyText="No invoices in this period."
        onRowClick={r => setOpen(r)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          ticks.column,
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'date', label: 'Date', width: 98, align: 'center', render: r => longDate(r.date) },
          { key: 'number', label: 'Invoice', width: 118, align: 'center', render: r => r.number },
          { key: 'party', label: 'Customer', width: 170, render: r => r.party },
          { key: 'value', label: 'Value', width: 108, align: 'right', render: r => fmt(r.value) },
          { key: 'tax', label: 'Sales tax', width: 98, align: 'right', render: r => fmt(r.tax) },
          { key: 'fbrNumber', label: 'FBR invoice number', width: 192, align: 'center', render: r => r.fbrNumber ?? '' },
          { key: 'status', label: 'Status', width: 104, align: 'center', render: r => <Chip tone={TONE[r.status]}>{STATE[r.status]}</Chip> },
          { key: 'note', label: 'Note', width: 140, render: r => <span title={says(r)}>{says(r)}</span> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Details', onClick: () => setOpen(m) },
        { label: 'Check with FBR', onClick: () => run('check', [m]), disabled: !sendable(m, mode) },
        { label: 'Send to FBR', onClick: () => setAsking([m]), disabled: !sendable(m, mode) },
        { label: 'Download PDF', onClick: () => pa.download({ id: m.id, type: 'INV' }) },
      ]} />}
      {asking && (
        <DialogShell width={500}>
          <DialogHead color={TEAL} eyebrow={mode === 'sandbox' ? 'FBR SANDBOX' : 'FBR'} title="Send to FBR" sub={`${asking.length} ${asking.length === 1 ? 'invoice' : 'invoices'}, sales tax ${fmt(sum(asking, 'tax'))}`} onClose={() => setAsking(null)} />
          <div style={{ padding: 18, fontSize: 13, color: NAVY, fontFamily: F }}>
            {mode === 'sandbox'
              ? 'These go to FBR\'s test system. The numbers it gives are for testing only.'
              : 'FBR gives each invoice its number. After that the invoice cannot be edited, reversed or deleted here.'}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" onClick={() => setAsking(null)} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
              <button type="button" onClick={() => { const l = asking; setAsking(null); run('send', l) }} style={dialogBtn(TEAL)}>Send to FBR</button>
            </div>
          </div>
        </DialogShell>
      )}
      {done && <Results {...done} onClose={() => setDone(null)} />}
      {open && <Details r={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load() }} />}
      {pa.popups}
    </>
  )
}

function Results({ kind, res, onClose }) {
  const good = res.filter(r => r.ok).length, bad = res.filter(r => !r.ok)
  return (
    <DialogShell width={620}>
      <DialogHead color={TEAL} eyebrow="FBR" title={kind === 'send' ? 'What FBR took' : 'What FBR says'} sub={`${good} ${kind === 'send' ? 'sent' : 'correct'}, ${bad.length} not`} onClose={onClose} />
      <div style={{ padding: 18, fontSize: 13, color: NAVY, fontFamily: F }}>
        {bad.length
          ? <div style={{ maxHeight: 320, overflowY: 'auto', display: 'grid', gridTemplateColumns: '130px 1fr', gap: '6px 12px' }}>{bad.map(r => [<b key={`${r.id}n`}>{r.number}</b>, <span key={`${r.id}e`}>{r.error}</span>])}</div>
          : kind === 'send' ? 'Every invoice has its FBR number now. It prints on the PDF with the QR code.' : 'Every invoice is correct and ready to send.'}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}><button type="button" onClick={onClose} style={dialogBtn(TEAL)}>Close</button></div>
      </div>
    </DialogShell>
  )
}

/** One invoice at FBR: its number, what went wrong, and what to do when FBR gave no answer. */
function Details({ r, onClose, onChanged }) {
  const [number, setNumber] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function settle(b) {
    setBusy(true); setErr('')
    try { await post(`/accounting/fbr/invoices/${r.id}/settle`, b); onChanged() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  const lines = [['Customer', r.party], ['Date', longDate(r.date)], ['Value', fmt(r.value)], ['Sales tax', fmt(r.tax)], ['Total', fmt(r.total)], ['FBR invoice number', r.fbrNumber], ['Sent on', r.sentAt && new Date(r.sentAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })], ['Note', says(r)]].filter(x => x[1])
  return (
    <DialogShell width={560}>
      <DialogHead color={TEAL} eyebrow="FBR INVOICE" title={r.number} sub={STATE[r.status]} onClose={onClose} />
      <div style={{ padding: 18, fontSize: 13, color: NAVY, fontFamily: F, display: 'grid', gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '7px 12px' }}>{lines.map(([k, v]) => [<span key={k} style={{ color: TEAL, fontWeight: 700 }}>{k}</span>, <span key={`${k}v`} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</span>])}</div>
        {r.status === 'unsure' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <p style={{ margin: 0 }}>FBR did not answer, so this invoice may be there already. Look for it in IRIS under Digital Invoicing before sending it again.</p>
            <div><label style={lab}>Its number in IRIS</label><input value={number} onChange={e => setNumber(e.target.value)} placeholder="NTN, DI, then 13 digits" style={box} /></div>
          </div>
        )}
        {err && <p style={{ margin: 0, color: RED, fontSize: 12.5 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {r.status === 'unsure' && <button type="button" disabled={busy} onClick={() => settle({ notThere: true })} style={dialogBtn('#fff', NAVY, P.border)}>It is not in IRIS</button>}
          {r.status === 'unsure' ? <button type="button" disabled={busy || !number.trim()} onClick={() => settle({ fbrNumber: number })} style={dialogBtn(TEAL)}>Save Number</button> : <button type="button" onClick={onClose} style={dialogBtn(TEAL)}>Close</button>}
        </div>
      </div>
    </DialogShell>
  )
}

// ══ Registration ══════════════════════════════════════════════════════════════

const yes = (v, a, b) => (v === true ? <Chip tone={['#15803D', '#DCF5E5']}>{a}</Chip> : v === false ? <Chip tone={[RED, '#FDECEC']}>{b}</Chip> : null)
const word = (v, a, b) => (v === true ? a : v === false ? b : '')

function Parties({ pills }) {
  const [rows, setRows] = useState(null), [kind, setKind] = useState('all'), [q, setQ] = useState(''), [err, setErr] = useState(''), [at, setAt] = useState(null), [bad, setBad] = useState({})
  const load = () => get('/accounting/parties').then(x => setRows(x?.data ?? x)).catch(e => { setRows([]); setErr(errText(e)) })
  useEffect(() => { load() }, [])
  const list = (rows ?? []).filter(r => (kind === 'all' || r.type === kind || r.type === 'both') && `${r.name} ${r.taxNumber ?? ''} ${r.cnic ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ticks = useTicks(list), { picked } = ticks
  async function check() {
    setErr('')
    try {
      const res = await inParts(picked.map(r => r.id), '/accounting/fbr/parties/check', i => setAt({ i, n: picked.length }))
      setBad(Object.fromEntries(res.filter(r => r.error).map(r => [r.id, r.error]))); ticks.clear()
    } catch (e) { setErr(errText(e)) } finally { setAt(null); load() }
  }
  const heads = ['Name', 'NTN', 'CNIC', 'Sales tax registration', 'Sales tax active list'], title = 'Sales Tax Registration'
  const body = () => list.map(r => [r.name, r.taxNumber ?? '', r.cnic ?? '', word(r.fbrRegistered, 'Registered', 'Not registered'), word(r.salesTaxActive, 'Active', 'Not active')])
  return (
    <>
      <FilterBar>
        <FilterPills value={kind} onChange={setKind} options={[['all', 'All'], ['customer', 'Customers'], ['supplier', 'Vendors']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Name, NTN or CNIC" width={240} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {pills}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {at && <span style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Checking {Math.min(at.i + 1, at.n)} of {at.n}…</span>}
          <ExportBtn disabled={!list.length} onPDF={() => makePDF({ title, subtitle: '', cols: heads.map(l => ({ label: l })), body: body() })} onXLSX={() => makeXLSX({ filename: `${title}.xlsx`, sheetName: 'Registration', title, headers: heads, rows: body() })} />
          <PrimaryButton disabled={!picked.length || !!at} onClick={check}>Check with FBR</PrimaryButton>
        </div>
      </div>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      <DataTable id="fbr-parties" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1000} emptyText="No customers or vendors here."
        columns={[
          ticks.column,
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Name', width: 240, render: r => r.name },
          { key: 'taxNumber', label: 'NTN', width: 120, align: 'center', render: r => r.taxNumber ?? '' },
          { key: 'cnic', label: 'CNIC', width: 140, align: 'center', render: r => r.cnic ?? '' },
          { key: 'fbrRegistered', label: 'Registration', width: 150, align: 'center', render: r => yes(r.fbrRegistered, 'Registered', 'Not registered') },
          { key: 'salesTaxActive', label: 'Active list', width: 140, align: 'center', render: r => yes(r.salesTaxActive, 'Active', 'Not active') },
          { key: 'note', label: 'Note', width: 220, render: r => <span title={bad[r.id]}>{bad[r.id] ?? ''}</span> },
        ]} />
      <p style={{ margin: '8px 0 0', fontSize: 12, color: TEAL }}>This is the sales tax list. FBR gives no such look up for the income tax Active Taxpayers List, so that one stays by hand on the vendor.</p>
    </>
  )
}

// ══ Withholding statement ═════════════════════════════════════════════════════

/** FBR's own column names, in its order. */
const COLUMNS = [
  ['Taxpayer-ID Type', r => r.idType], ["Taxpayer's NTN/FTN", r => r.ntn], ["Taxpayer's CNIC", r => r.cnic], ['Passport Number', () => ''], ["Taxpayer's Name", r => r.name], ["Taxpayer's Address", r => r.address],
  ['Payment Nature', r => r.nature], ['Payment Section Code', r => r.code], ['Payment Date', r => compact(r.date)], ['Payment Amount', r => r.amount], ['Tax Rate', r => r.rate], ['Tax Amount', r => r.tax], ['Is Tax Deducted', r => r.deducted],
  ['Tax Deposited Amount', r => r.deposited], ['Deposit Date', r => compact(r.depositedOn)], ['CPR Number', r => r.cpr], ['Provision of Law', r => r.law], ['Exemption Certificate No', r => r.exemptNo], ['Exemption Certificate Date', r => compact(r.exemptFrom)], ['Exemption Issuing Authority', () => ''],
]
const compact = (d) => (d ? Number(String(d).replace(/-/g, '')) : '')   // 20261224, a number, as FBR asks

/** A plain sheet, headings in the first row and nothing above them, so it pastes straight into FBR's own template. */
async function irisFile(rows, name) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Statement')
  ws.addRow(COLUMNS.map(c => c[0])).font = { bold: true }
  for (const r of rows) ws.addRow(COLUMNS.map(c => c[1](r)))
  ws.columns.forEach((c, i) => { c.width = [16, 18, 18, 16, 28, 36, 28, 20][i] ?? 16 })
  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function Statement({ pills }) {
  const p = usePeriod('quarter'), from = (p.from ?? '').slice(0, 7), to = (p.to ?? '').slice(0, 7)
  const [rows, setRows] = useState(null), [kind, setKind] = useState('all'), [q, setQ] = useState(''), [err, setErr] = useState('')
  useEffect(() => { if (!from || !to) return; setRows(null); setErr(''); get('/accounting/fbr/statement', { from, to }).then(setRows).catch(e => { setRows([]); setErr(errText(e)) }) }, [from, to])
  const list = (rows ?? []).filter(r => (kind === 'all' || (kind === 'missing' ? r.missing.length : (r.section === '149') === (kind === 'salary'))) && `${r.name} ${r.ntn} ${r.cnic} ${r.section} ${r.nature} ${r.cpr}`.toLowerCase().includes(q.trim().toLowerCase()))
  const short = list.filter(r => r.missing.length).length
  const heads = ['Date', 'Payee', 'NTN or CNIC', 'Section', 'FBR code', 'Amount paid', 'Rate', 'Tax', 'CPR number', 'Missing'], title = 'Withholding Statement', subtitle = `${longDate(p.from)} to ${longDate(p.to)}`
  const body = () => list.map(r => [longDate(r.date), r.name, r.ntn || r.cnic, `${r.section} ${r.nature}`, r.code, fmt(r.amount), `${r.rate}%`, fmt(r.tax), r.cpr, r.missing.join(', ')])
  const foot = () => ['Total', '', '', '', '', fmt(sum(list, 'amount')), '', fmt(sum(list, 'tax')), '', '']
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        <FilterSep />
        <FilterPills value={kind} onChange={setKind} options={[['all', 'All'], ['vendor', 'Vendors'], ['salary', 'Salaries'], ['missing', 'Missing details']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Payee, NTN, section or CPR" width={230} />
      </FilterBar>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {pills}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {short > 0 && <span style={{ fontSize: 12.5, fontWeight: 700, color: RED }}>{short} with something missing</span>}
          <ExportBtn disabled={!list.length}
            onPDF={() => makePDF({ title, subtitle, cols: heads.map((l, i) => ({ label: l, right: i === 5 || i === 7 })), body: body(), footerRow: foot(), orientation: 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Statement', title, subtitle, headers: heads, rows: body(), footerRow: foot(), moneyCols: [5, 7] })} />
          <PrimaryButton disabled={!list.length} onClick={() => irisFile(list, `IRIS Withholding ${from} to ${to}.xlsx`)}>File for IRIS</PrimaryButton>
        </div>
      </div>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      <DataTable id="fbr-statement" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1118} emptyText="No payments under a withholding section in this period."
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'date', label: 'Date', width: 96, align: 'center', render: r => longDate(r.date) },
          { key: 'name', label: 'Payee', width: 150, render: r => r.name },
          { key: 'who', label: 'NTN or CNIC', width: 122, align: 'center', render: r => r.ntn || r.cnic },
          { key: 'section', label: 'Section', width: 140, render: r => `${r.section} ${r.nature}` },
          { key: 'code', label: 'FBR code', width: 82, align: 'center', render: r => r.code },
          { key: 'amount', label: 'Amount paid', width: 106, align: 'right', render: r => fmt(r.amount) },
          { key: 'rate', label: 'Rate', width: 58, align: 'center', render: r => `${r.rate}%` },
          { key: 'tax', label: 'Tax', width: 92, align: 'right', render: r => fmt(r.tax) },
          { key: 'cpr', label: 'CPR number', width: 120, align: 'center', render: r => r.cpr },
          { key: 'missing', label: 'Missing', width: 106, render: r => <span style={{ color: RED }} title={r.missing.join(', ')}>{r.missing.join(', ')}</span> },
        ]} />
      <p style={{ margin: '8px 0 0', fontSize: 12, color: TEAL }}>FBR codes come from the code table in FBR's own statement template. Type each once on its section (Withholding Sections); the one for salaries is in Settings, section 10.</p>
    </>
  )
}
