// @ts-nocheck
'use client'
// Import wizard (Phase 5): one screen per kind of file. Pick a CSV or Excel file, match its columns (remembered per
// kind), check it (the API runs the whole import and rolls it back, so the check finds exactly what the import
// would) and import it, whole or not at all.
import { useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { PrimaryButton, SecondaryButton } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { goAccounting } from '@/lib/accountingNav'
import { P, AccHeader } from './shared'
import { post, errText, F, inputStyle, labelStyle, todayPk } from './arShared'
import { Section, Choice, Tick, parseCSV, parseExcel, toDate, toNum } from './BankingTab'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C', GREEN = '#15803D'
const lab = { ...labelStyle, color: TEAL }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// [key, column heading, required, kind] where kind is text, num or date
const KINDS = [
  { key: 'accounts', title: 'Chart of accounts', note: 'Accounts with their classification. A code already in the chart is left as it is.',
    fields: [['code', 'Code', false], ['name', 'Name', true], ['type', 'Type'], ['level2', 'Main classification'], ['level3', 'Sub classification'], ['level4', 'Notes classification'], ['level5', 'Sub notes classification'], ['currency', 'Currency'], ['parent', 'Parent code'], ['description', 'Description']],
    sample: [['461000009', 'Consulting Revenue', 'Revenue', 'Operating Revenue', 'Services Income', '', '', 'PKR', '', ''], ['', 'Office Tea', '', '', '', '', '', '', '541000001', 'Sub-account under its parent code']] },
  { key: 'parties', title: 'Customers and vendors', note: 'Names, contact details, currency and payment terms. A name already there is left as it is.',
    fields: [['type', 'Type', true], ['name', 'Name', true], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address'], ['taxNumber', 'Tax number'], ['currency', 'Currency'], ['termsDays', 'Terms days', false, 'num'], ['entityType', 'Kind of payee'], ['onAtl', 'Active taxpayer'], ['cnic', 'CNIC'], ['city', 'City']],
    sample: [['Customer', 'Example Buyer', 'buyer@example.com', '0300 1234567', 'Lahore', '', 'PKR', '15', '', '', '', ''], ['Vendor', 'Example Supplier', '', '', '', '', 'PKR', '30', 'Company', 'Yes', '', 'Karachi']] },
  { key: 'opening', title: 'Opening balances', note: 'A trial balance on the opening date, posted as one journal. The difference goes to Opening Balances Brought Forward.', date: true,
    fields: [['code', 'Account code', true], ['debit', 'Debit', false, 'num'], ['credit', 'Credit', false, 'num'], ['description', 'Description']],
    sample: [['122000001-1', '250000', '', 'JS Bank'], ['352000001', '', '80000', 'Salaries payable']] },
  { key: 'open-items', title: 'Open invoices and bills', note: 'What customers owe you and what you owe vendors, one row per invoice or bill still open.',
    fields: [['type', 'Type', true], ['party', 'Customer or vendor', true], ['number', 'Number', true], ['date', 'Date', true, 'date'], ['dueDate', 'Due date', false, 'date'], ['amount', 'Amount', true, 'num'], ['rate', 'Exchange rate', false, 'num'], ['description', 'Description']],
    sample: [['Invoice', 'Example Buyer', 'INV-0912', '2026-09-15', '2026-09-30', '45000', '', ''], ['Bill', 'Example Supplier', 'B-77', '2026-09-20', '', '12000', '', '']] },
  { key: 'journals', title: 'Journals', note: 'Rows with the same Entry make one journal entry, which must balance on its own.',
    fields: [['entry', 'Entry', true], ['date', 'Date', true, 'date'], ['code', 'Account code', true], ['debit', 'Debit', false, 'num'], ['credit', 'Credit', false, 'num'], ['description', 'Description'], ['memo', 'Memo'], ['reference', 'Reference']],
    sample: [['1', '2026-10-05', '541000001', '5000', '', 'Office tea', 'October tea', 'J-1'], ['1', '2026-10-05', '121000001-1', '', '5000', '', '', '']] },
  { key: 'assets', title: 'Fixed asset register', note: 'Assets already owned on the opening date, with cost and depreciation so far, into the register.', date: true,
    fields: [['classCode', 'Class code', true], ['name', 'Asset name', true], ['serialNo', 'Serial or tag number'], ['purchaseDate', 'Purchase date', false, 'date'], ['availableDate', 'Available for use', false, 'date'], ['method', 'Method'], ['lifeMonths', 'Useful life months', false, 'num'], ['rate', 'Yearly rate', false, 'num'], ['residual', 'Residual value', false, 'num'], ['cost', 'Cost', true, 'num'], ['accumulated', 'Accumulated depreciation', false, 'num'], ['surplus', 'Revaluation surplus', false, 'num'], ['description', 'Description']],
    sample: [['111130001-1', 'Dell Latitude 5420', 'LT-001', '2025-06-20', '2025-07-01', 'Straight line', '36', '', '0', '120000', '40000', '', '']] },
  { key: 'budgets', title: 'Budgets', note: 'One row per revenue or expense account and year, a column per month. A blank month keeps what is there.',
    fields: [['code', 'Account code', true], ['year', 'Year', true, 'num'], ...MONTHS.map(m => [m.toLowerCase(), m, false, 'num'])],
    sample: [['461000002', '2027', '500000', '500000', '550000', '', '', '', '', '', '', '', '', '']] },
]

const csvCell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
function downloadTemplate(k) {
  const text = [k.fields.map(f => f[1]), ...k.sample].map(r => r.map(c => csvCell(String(c))).join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.download = `${k.title} template.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const memoKey = (k) => `acc.import.${k}`
/** The column picked for each field: last time's pick by heading, else the heading that matches the field's name */
function guess(k, heads) {
  let saved = {}
  try { saved = JSON.parse(localStorage.getItem(memoKey(k.key)) || '{}') } catch {}
  const at = (h) => heads.findIndex(x => norm(x) === norm(h))
  return Object.fromEntries(k.fields.map(([key, label]) => {
    const i = saved[key] !== undefined ? at(saved[key]) : -1
    const j = i >= 0 ? i : at(label) >= 0 ? at(label) : at(key)
    return [key, j >= 0 ? String(j) : '']
  }))
}

export function ImportsTab() {
  const [open, setOpen] = useState(null)
  if (open) return <ImportScreen k={open} onBack={() => setOpen(null)} />
  return (
    <>
      <AccHeader title="Imports" note="Bring a business's books in from CSV or Excel. Each file is checked first, then lands whole or not at all." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
        {[...KINDS, { key: 'bank', title: 'Bank statements', note: 'Statement lines for review and matching. These come in on each bank account under Banking.' }].map((k, i) => (
          <button key={k.key} type="button" onClick={() => (k.key === 'bank' ? goAccounting('banking') : setOpen(k))}
            style={{ textAlign: 'left', background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.06)', padding: '14px 16px', cursor: 'pointer', fontFamily: F, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 24, height: 24, flex: '0 0 24px', borderRadius: 12, background: TEAL, color: '#fff', fontSize: 12, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{k.title}</span>
            </div>
            <div style={{ fontSize: 12.5, color: NAVY, marginTop: 8, lineHeight: 1.45 }}>{k.note}</div>
          </button>
        ))}
      </div>
      <p style={{ margin: '14px 0 0', fontSize: 12.5, color: NAVY }}>Go in the numbered order: the later files refer to the accounts, customers and vendors brought in first.</p>
    </>
  )
}

function ImportScreen({ k, onBack }) {
  const [file, setFile] = useState(''), [grid, setGrid] = useState(null)
  const [header, setHeader] = useState(true), [dayFirst, setDayFirst] = useState(true)
  const [map, setMap] = useState({}), [date, setDate] = useState(todayPk())
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [result, setResult] = useState(null)
  const [confirming, setConfirming] = useState(false), [done, setDone] = useState(null)
  const hasDates = k.fields.some(f => f[3] === 'date')

  async function pick(f) {
    if (!f) return
    setErr(''); setFile(f.name); setGrid(null); setResult(null)
    try {
      const g = /\.xlsx$/i.test(f.name) ? await parseExcel(f) : parseCSV(await f.text())
      if (!g.length) throw new Error('The file is empty.')
      setGrid(g); setMap(guess(k, g[0].map(String)))
    } catch (e) { setErr(e?.message ?? 'The file could not be read.') }
  }
  const heads = grid?.[0] ?? []
  const body = grid ? (header ? grid.slice(1) : grid) : []
  const cell = (r, key, kind) => {
    const i = map[key]
    if (i === '' || i === undefined) return undefined
    const v = String(r[Number(i)] ?? '').trim()
    if (kind === 'num') return v === '' ? '' : String(toNum(v))
    if (kind === 'date') return v === '' ? '' : toDate(v, dayFirst) ?? v
    return v
  }
  const rows = body.map((r, i) => ({ row: i + (header ? 2 : 1), ...Object.fromEntries(k.fields.map(([key, , , kind]) => [key, cell(r, key, kind)])) }))
  const missing = k.fields.filter(f => f[2] && !map[f[0]]).map(f => f[1])
  const ready = grid && rows.length && !missing.length && (!k.date || date)
  const colOpts = heads.map((h, i) => ({ value: String(i), label: header ? String(h || `Column ${i + 1}`) : `Column ${i + 1}: ${String(h).slice(0, 24)}` }))
  const set = (p) => { setMap(m => ({ ...m, ...p })); setResult(null) }

  async function send(commit) {
    setBusy(commit ? 'import' : 'check'); setErr('')
    try {
      const r = await post(`/accounting/imports/${k.key}`, { rows, commit, ...(k.date ? { date } : {}) })
      if (header) localStorage.setItem(memoKey(k.key), JSON.stringify(Object.fromEntries(Object.entries(map).filter(([, v]) => v !== '').map(([key, v]) => [key, heads[Number(v)]]))))
      if (r.committed) setDone(r)
      else setResult(r)
    } catch (e) { setErr(errText(e)); setResult(null) } finally { setBusy('') }
  }

  const byRow = new Map((result?.problems ?? []).map(p => [p.row, p.message]))
  const whole = (result?.problems ?? []).filter(p => !p.row)
  const shown = result && !result.ok ? rows.filter(r => byRow.has(r.row)) : rows
  const cols = k.fields.filter(f => map[f[0]]).slice(0, 6)

  return (
    <>
      <AccHeader title={k.title} note={k.note} onBack={onBack} actions={<SecondaryButton onClick={() => downloadTemplate(k)}>Download Template</SecondaryButton>} />
      <Section n={1} title="Pick the file">
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="file" accept=".csv,.txt,.xlsx" onChange={e => pick(e.target.files?.[0])} style={{ fontSize: 12.5, color: NAVY }} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer' }}><Tick on={header} onChange={v => { setHeader(v); setResult(null) }} />First row is headings</label>
          {hasDates && <Choice value={dayFirst} onChange={v => { setDayFirst(v); setResult(null) }} options={[[true, 'Day first, 31/12/2026'], [false, 'Month first, 12/31/2026']]} />}
          {k.date && <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: NAVY, fontWeight: 700 }}>Opening date
            <input type="date" value={date} onChange={e => { setDate(e.target.value); setResult(null) }} style={{ ...inputStyle, width: 150, padding: '6px 9px', fontSize: 12.5 }} /></label>}
        </div>
        <p style={{ margin: '10px 0 0', fontSize: 12, color: NAVY }}>CSV or Excel. The template has the columns this import reads, with an example row.</p>
      </Section>
      {grid && <Section n={2} title="Match the columns">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
          {k.fields.map(([key, label, req]) => (
            <div key={key}><label style={lab}>{label}{req ? ' *' : ''}</label>
              <StyledSelect compact value={map[key] ?? ''} onChange={v => set({ [key]: v })} placeholder={req ? 'Pick the column' : 'Not in the file'} options={[...(req ? [] : [{ value: '', label: 'Not in the file' }]), ...colOpts]} /></div>
          ))}
        </div>
        {missing.length > 0 && <p style={{ margin: '10px 0 0', fontSize: 12.5, color: RED }}>Still to match: {missing.join(', ')}.</p>}
      </Section>}
      {grid && <Section n={3} title={result && !result.ok ? `${result.problemCount.toLocaleString('en-US')} problem${result.problemCount === 1 ? '' : 's'} to fix in the file` : `${rows.length.toLocaleString('en-US')} row${rows.length === 1 ? '' : 's'} in the file`}>
        {result?.ok && <p style={{ margin: '0 0 10px', fontSize: 13, color: GREEN, fontWeight: 700 }}>The file is ready: {result.message}</p>}
        {whole.map((p, i) => <p key={i} style={{ margin: '0 0 10px', fontSize: 12.5, color: RED, fontWeight: 700 }}>{p.message}</p>)}
        {result && !result.ok && <p style={{ margin: '0 0 10px', fontSize: 12.5, color: NAVY }}>Nothing was brought in. Fix these rows in the file, pick it again and check it.</p>}
        <DataTable id={`import-${k.key}`} rows={shown.slice(0, 300)} rowKey={r => String(r.row)} minWidth={760}
          columns={[
            { key: 'row', label: 'Row', width: 60, align: 'center' },
            ...(result && !result.ok ? [{ key: 'problem', label: 'Problem', width: 360, render: r => <span title={byRow.get(r.row)} style={{ color: RED, fontWeight: 700 }}>{byRow.get(r.row)}</span> }] : []),
            ...cols.map(([key, label, , kind]) => ({ key, label, width: kind === 'num' ? 110 : kind === 'date' ? 100 : 150, align: kind === 'num' ? 'right' : undefined, render: r => r[key] ?? '' })),
          ]} />
        {shown.length > 300 && <p style={{ margin: '8px 0 0', fontSize: 12, color: NAVY }}>Showing the first 300 rows.</p>}
        {err && <p style={{ color: RED, fontSize: 12.5, margin: '10px 0 0' }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <SecondaryButton onClick={() => send(false)} disabled={!ready || !!busy}>{busy === 'check' ? 'Checking…' : 'Check File'}</SecondaryButton>
          <PrimaryButton onClick={() => setConfirming(true)} disabled={!ready || !result?.ok || !!busy}>Import</PrimaryButton>
        </div>
      </Section>}
      {confirming && (
        <DeleteConfirm green eyebrow="IMPORT" title={k.title} name={file} confirmLabel="Import" busyLabel="Importing" onClose={() => setConfirming(false)}
          onConfirm={async () => { await send(true); setConfirming(false) }}>
          {result?.message ? `${result.message[0].toUpperCase()}${result.message.slice(1)}` : ''} It all lands together, or nothing does if anything changed since the check.
        </DeleteConfirm>
      )}
      {done && (
        <DialogShell width={460}>
          <DialogHead color={TEAL} eyebrow="IMPORTED" title={k.title} sub={file} onClose={onBack} />
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, fontFamily: F }}>
            <p style={{ margin: 0, fontSize: 13.5, color: NAVY, fontWeight: 700 }}>{done.message}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button type="button" onClick={onBack} style={dialogBtn(TEAL)}>Done</button></div>
          </div>
        </DialogShell>
      )}
    </>
  )
}
