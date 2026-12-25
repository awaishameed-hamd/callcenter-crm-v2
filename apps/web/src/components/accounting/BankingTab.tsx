// @ts-nocheck
'use client'

// Banking (user, 2026-12-24), the QuickBooks Online way. Each bank or cash account opens full screen:
//   For review: statement lines brought in from a file, each added as a new entry, matched to one already in the
//     books (or an open invoice or bill, which records the payment), or excluded. Bank rules suggest, add or exclude.
//   Reconcile: tick the lines on the statement until the difference is 0.00, then finish; History keeps the reports.
// Statement files are read here in the browser (CSV, Excel, OFX); the API gets plain rows.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { FilterBar, FilterSep, FilterCount, FilterButton, PrimaryButton, SecondaryButton, PlusIcon, HeadPills, CARD_LABEL, CARD_VALUE } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { useAuth } from '@/contexts/AuthContext'
import { P, fmt, AccHeader, SectionHeader, ExportBtn, makePDF, makeXLSX, MoneyInput, EmptyState } from './shared'
import { get, post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccounts, todayPk, savedRate, TYPE_LABEL } from './arShared'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const total = (list) => r2(list.reduce((s, l) => s + Number(l.amount || 0), 0))
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const typeName = (t) => TYPE_LABEL[t] ?? t
const out = (v) => (v < 0 ? fmt(-v) : '')
const inn = (v) => (v > 0 ? fmt(v) : '')

function Figure({ label, value, tone = NAVY }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: '12px 16px', minWidth: 0 }}>
      <div style={{ ...CARD_LABEL, color: TEAL }}>{label}</div>
      <div style={{ ...CARD_VALUE, fontSize: 21, color: tone, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
    </div>
  )
}

export function Section({ n, title, children }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, padding: 16, marginBottom: 12, fontFamily: F }}>
      <h3 style={{ margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: 10, color: NAVY, fontSize: 15, fontWeight: 800 }}>
        <span style={{ width: 24, height: 24, borderRadius: 12, background: TEAL, color: '#fff', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>{title}
      </h3>
      {children}
    </div>
  )
}

export function Choice({ value, onChange, options }) {
  return (
    <div style={{ display: 'inline-flex', alignSelf: 'flex-start', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3 }}>
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" onClick={() => onChange(v)}
          style={{ border: 'none', cursor: 'pointer', padding: '5px 14px', borderRadius: 6, fontSize: 12, fontWeight: 700, fontFamily: F, background: value === v ? NAVY : 'transparent', color: value === v ? '#fff' : NAVY }}>{l}</button>
      ))}
    </div>
  )
}

export const Tick = ({ on, onChange, title = '' }) => (
  <input type="checkbox" checked={!!on} title={title} onClick={e => e.stopPropagation()} onChange={e => onChange(e.target.checked)} style={{ width: 15, height: 15, accentColor: TEAL, cursor: 'pointer' }} />
)

// ══ Accounts ═════════════════════════════════════════════════════════════════

export function BankingTab({ initial = null }) {
  const [view, setView] = useState(initial ? { kind: 'account', id: initial } : null)
  const [list, setList] = useState(null)
  const load = () => get('/accounting/banking/accounts').then(setList).catch(() => setList([]))
  useEffect(() => { load() }, [])
  const open = view?.kind === 'account' && list?.find(a => a.id === view.id)
  if (view?.kind === 'rules') return <Rules accounts={list ?? []} onBack={() => setView(null)} />
  if (open) return <AccountScreen acc={open} reload={load} onBack={() => { setView(null); load() }} />
  return (
    <>
      <AccHeader title="Banking" actions={<SecondaryButton onClick={() => setView({ kind: 'rules' })}>Bank Rules</SecondaryButton>} />
      {list && !list.length && <EmptyState msg="No bank or cash accounts yet. Add one under Bank Accounts or Cash in the chart of accounts." />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
        {(list ?? []).map(a => (
          <button key={a.id} type="button" onClick={() => setView({ kind: 'account', id: a.id })}
            style={{ textAlign: 'left', background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.06)', padding: '14px 16px', cursor: 'pointer', fontFamily: F, minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.name}</span>
              <Chip tone={[TEAL, '#E0F2F4']}>{a.currency}</Chip>
            </div>
            <div style={{ ...CARD_LABEL, color: TEAL, marginTop: 10 }}>In the books</div>
            <div style={{ ...CARD_VALUE, fontSize: 22, color: a.balance < 0 ? RED : NAVY }}>{fmt(a.balance)}</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 10, fontSize: 12, color: NAVY }}>
              <span>{a.review ? <b style={{ color: TEAL }}>{a.review} to review</b> : 'Nothing to review'}</span>
              <span style={{ whiteSpace: 'nowrap' }}>{a.inProgress ? 'Reconciling' : a.lastReconciled ? `Reconciled to ${longDate(a.lastReconciled.date)}` : 'Never reconciled'}</span>
            </div>
          </button>
        ))}
      </div>
    </>
  )
}

const TABS = [['review', 'For Review'], ['added', 'Added'], ['excluded', 'Excluded'], ['reconcile', 'Reconcile'], ['history', 'History']] as const

function AccountScreen({ acc, reload, onBack }) {
  const [tab, setTab] = useState(acc.review || !acc.lastReconciled ? 'review' : 'reconcile')
  const [n, setN] = useState(0)
  const [importing, setImporting] = useState(false)
  const changed = () => { reload(); setN(x => x + 1) }
  return (
    <>
      <AccHeader title={acc.name} note={`${acc.currency} ${fmt(acc.balance)} in the books`} onBack={onBack} actions={<>
        <HeadPills value={tab} onChange={setTab} options={TABS} />
        <PrimaryButton onClick={() => setImporting(true)}>Import Statement</PrimaryButton>
      </>} />
      {['review', 'added', 'excluded'].includes(tab) && <Lines key={`${tab}${n}`} acc={acc} status={tab} onChange={reload} />}
      {tab === 'reconcile' && <Reconcile key={n} acc={acc} onChange={reload} />}
      {tab === 'history' && <History key={n} acc={acc} onChange={reload} />}
      {importing && <ImportDialog acc={acc} onClose={() => setImporting(false)} onDone={() => { setImporting(false); setTab('review'); changed() }} />}
    </>
  )
}

// ══ Statement lines ══════════════════════════════════════════════════════════

function Lines({ acc, status, onChange }) {
  const [data, setData] = useState(null), [sel, setSel] = useState([]), [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  const menu = useRowMenu()
  const review = status === 'review'
  const load = () => get(`/accounting/banking/${acc.id}/lines`, { status }).then(d => { setData(d); setSel([]) }).catch(e => { setErr(errText(e)); setData({ rows: [] }) })
  useEffect(() => { load() }, []) // eslint-disable-line
  const act = async (fn) => {
    setBusy(true); setErr(''); setNote('')
    try { const r = await fn(); load(); onChange(); return r } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const rows = data?.rows ?? []
  const hint = (r) => r.matches?.length ? ['Match', `${r.matches[0].number}${r.matches.length > 1 ? ` or ${r.matches.length - 1} more` : ''}`]
    : r.documents?.length ? [r.documents[0].type === 'INV' ? 'Invoice' : 'Bill', `${r.documents[0].number}, ${r.documents[0].party ?? ''}`]
    : r.rule ? ['Rule', r.rule.category ?? 'Exclude'] : null
  const accept = () => act(async () => {
    const r = await post('/accounting/banking/lines/accept', { ids: sel })
    setNote(`${r.done} line${r.done === 1 ? '' : 's'} accepted.${r.skipped.length ? ` ${r.skipped.length} had no single match or rule and stay for review.` : ''}`)
  })
  return (
    <>
      <FilterBar>
        <FilterCount>{rows.length} line{rows.length === 1 ? '' : 's'}</FilterCount>
        {review && <>
          <FilterSep />
          <FilterButton onClick={() => setSel(sel.length === rows.length ? [] : rows.map(r => r.id))} disabled={!rows.length}>{sel.length === rows.length && rows.length ? 'Clear All' : 'Select All'}</FilterButton>
          <FilterButton onClick={accept} disabled={!sel.length || busy}>Accept Selected</FilterButton>
          <FilterButton onClick={() => act(() => post('/accounting/banking/lines/exclude', { ids: sel }))} disabled={!sel.length || busy}>Exclude Selected</FilterButton>
        </>}
      </FilterBar>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      {note && <p style={{ color: TEAL, fontSize: 12.5, fontWeight: 700, margin: '0 0 8px' }}>{note}</p>}
      <DataTable id={`bank-lines-${status}`} rows={rows} loading={!data} rowKey={r => r.id} minWidth={980}
        emptyText={review ? 'Nothing to review. Import a statement to bring its lines in.' : status === 'added' ? 'No lines added or matched yet.' : 'No excluded lines.'}
        onRowClick={review ? (r => setOpen(r)) : undefined} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: review ? 'pointer' : 'context-menu' })}
        columns={[
          ...(review ? [{ key: 'sel', label: '', width: 40, align: 'center', resizable: false, render: r => <Tick on={sel.includes(r.id)} onChange={on => setSel(p => on ? [...p, r.id] : p.filter(x => x !== r.id))} /> }] : []),
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'date', label: 'Date', width: 110, align: 'center', render: r => longDate(r.date) },
          { key: 'description', label: 'Description', width: 280, render: r => r.description },
          { key: 'reference', label: 'Reference', width: 110, render: r => r.reference ?? '' },
          { key: 'out', label: 'Money out', width: 120, align: 'right', render: r => out(r.amount) },
          { key: 'in', label: 'Money in', width: 120, align: 'right', render: r => inn(r.amount) },
          review
            ? { key: 'hint', label: 'Suggested', width: 240, render: r => { const h = hint(r); return h ? <span style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}><Chip tone={h[0] === 'Rule' ? [NAVY, '#E3E9F3'] : [TEAL, '#E0F2F4']}>{h[0]}</Chip><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h[1]}</span></span> : '' } }
            : { key: 'entry', label: status === 'added' ? 'Entry' : '', width: 140, align: 'center', render: r => r.entry?.number ?? '' },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={review ? [
        { label: 'Add or match', onClick: () => setOpen(menu.menu.row) },
        { label: 'Exclude', tone: 'warn', onClick: () => act(() => post('/accounting/banking/lines/exclude', { ids: [menu.menu.row.id] })) },
      ] : [
        { label: status === 'added' ? (menu.menu.row.entry && menu.menu.row.status === 'added' ? 'Undo, delete the entry made' : 'Undo the match') : 'Back to review', tone: 'warn', onClick: () => act(() => post(`/accounting/banking/lines/${menu.menu.row.id}/undo`)) },
      ]} />}
      {open && <LineDialog acc={acc} row={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); onChange() }} />}
    </>
  )
}

/** One statement line: match it to what the books hold, or add it as a new entry */
function LineDialog({ acc, row, onClose, onDone }) {
  const { others, banks } = useAccounts()
  const size = Math.abs(row.amount), moneyOut = row.amount < 0
  const choices = [...(row.matches ?? []).map(m => ({ key: m.lineId, body: { lineId: m.lineId }, title: `${m.number}, ${longDate(m.date)}`, sub: [m.payee, m.memo].filter(Boolean).join(', ') })),
    ...(row.documents ?? []).map(d => ({ key: d.id, body: { documentId: d.id }, title: `${d.type === 'INV' ? 'Invoice' : 'Bill'} ${d.number}, ${longDate(d.date)}`, sub: `${d.party ?? ''}, open ${fmt(d.open)}. ${moneyOut ? 'Records the bill payment.' : 'Records the payment received.'}` }))]
  const [mode, setMode] = useState(choices.length ? 'match' : 'add')
  const [pick, setPick] = useState(choices[0]?.key ?? '')
  const [kind, setKind] = useState('entry')
  const [lines, setLines] = useState([{ accountId: row.rule?.categoryId ?? '', amount: String(size) }])
  const [partyId, setPartyId] = useState(row.rule?.partyId ?? ''), [memo, setMemo] = useState(row.rule?.memo ?? row.description)
  const [other, setOther] = useState(''), [rate, setRate] = useState(acc.currency === 'PKR' ? '1' : '')
  const [parties, setParties] = useState([]), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { get('/accounting/parties', { type: moneyOut ? 'supplier' : 'customer', active: 1 }).then(d => setParties(Array.isArray(d) ? d : d?.data ?? [])).catch(() => {}) }, []) // eslint-disable-line
  useEffect(() => { if (acc.currency !== 'PKR') savedRate(acc.currency, row.date).then(setRate) }, []) // eslint-disable-line
  const left = r2(size - total(lines))
  const setLine = (i, p) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  async function save() {
    setBusy(true); setErr('')
    try {
      const exchangeRate = acc.currency === 'PKR' ? undefined : rate
      if (mode === 'match') await post(`/accounting/banking/lines/${row.id}/match`, { ...choices.find(c => c.key === pick)?.body, exchangeRate })
      else await post(`/accounting/banking/lines/${row.id}/add`, { kind, lines: lines.map(l => ({ ...l, amount: Number(l.amount) })), partyId: partyId || undefined, memo, otherAccountId: other || undefined, exchangeRate })
      onDone()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const ok = mode === 'match' ? !!pick : kind === 'transfer' ? !!other : lines.every(l => l.accountId && Number(l.amount) > 0) && Math.abs(left) < 0.005
  return (
    <DialogShell width={720}>
      <DialogHead color={TEAL} eyebrow={moneyOut ? 'MONEY OUT' : 'MONEY IN'} title={`${acc.currency} ${fmt(size)}`} sub={`${longDate(row.date)}, ${row.description}`} onClose={onClose} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
        <Choice value={mode} onChange={setMode} options={[['match', 'Match'], ['add', 'Add']]} />
        {mode === 'match' && (choices.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {choices.map(c => (
              <button key={c.key} type="button" onClick={() => setPick(c.key)}
                style={{ textAlign: 'left', padding: '8px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: F, background: pick === c.key ? '#E0F2F4' : '#fff', border: `1.5px solid ${pick === c.key ? TEAL : P.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{c.title}</div>
                <div style={{ fontSize: 12, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.sub}</div>
              </button>
            ))}
          </div>
        ) : <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>Nothing in the books has this amount within a week of the date, and no open {moneyOut ? 'bill' : 'invoice'} is for it. Add it instead.</p>)}
        {mode === 'add' && <>
          <Choice value={kind} onChange={setKind} options={[['entry', moneyOut ? 'Expense' : 'Deposit'], ['transfer', 'Transfer']]} />
          {kind === 'transfer' ? (
            <div><label style={lab}>{moneyOut ? 'Moved to' : 'Moved from'}</label>
              <StyledSelect compact value={other} onChange={setOther} options={banks.filter(b => b.value !== acc.id)} /></div>
          ) : <>
            <div><label style={lab}>{moneyOut ? 'Payee' : 'Received from'}</label>
              <StyledSelect compact value={partyId} onChange={setPartyId} placeholder="Optional" options={parties.map(p => ({ value: p.id, label: p.name }))} /></div>
            {lines.map((l, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 150px 28px', gap: 8, alignItems: 'end' }}>
                <div><label style={lab}>{i ? 'Split account' : 'Account'}</label><StyledSelect compact value={l.accountId} onChange={v => setLine(i, { accountId: v })} options={others} /></div>
                <div><label style={lab}>Amount</label><MoneyInput value={l.amount} onChange={v => setLine(i, { amount: v })} style={{ ...box, textAlign: 'right' }} /></div>
                {i ? <button type="button" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} title="Remove split" aria-label="Remove split" style={{ border: 'none', background: 'none', color: RED, fontSize: 18, cursor: 'pointer' }}>×</button> : <span />}
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <button type="button" onClick={() => setLines(ls => [...ls, { accountId: '', amount: left > 0 ? String(left) : '' }])} style={{ ...dialogBtn('#fff', TEAL, TEAL), padding: '4px 12px' }}>Split</button>
              {Math.abs(left) >= 0.005 && <span style={{ fontSize: 12.5, color: RED, fontWeight: 700 }}>{left > 0 ? `${fmt(left)} still to place` : `${fmt(-left)} more than the statement`}</span>}
            </div>
          </>}
          <div><label style={lab}>Memo</label><input value={memo} onChange={e => setMemo(e.target.value)} style={box} /></div>
        </>}
        {acc.currency !== 'PKR' && <div style={{ width: 200 }}><label style={lab}>Rate, PKR per {acc.currency}</label><input value={rate} onChange={e => setRate(e.target.value.replace(/[^\d.]/g, ''))} style={{ ...box, textAlign: 'right' }} /></div>}
        {err && <p style={{ color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !ok || (acc.currency !== 'PKR' && !Number(rate))} style={{ ...dialogBtn(TEAL), opacity: busy || !ok ? 0.6 : 1 }}>{busy ? 'Saving…' : mode === 'match' ? 'Match' : 'Add'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

// ══ Import a statement ═══════════════════════════════════════════════════════

/** CSV with commas, semicolons or tabs; quoted cells may hold the separator or line breaks */
export function parseCSV(text) {
  const first = text.split(/\r?\n/, 1)[0]
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows = []
  let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"') q = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => String(x).trim()))
}

export async function parseExcel(file) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const rows = []
  wb.worksheets[0]?.eachRow({ includeEmpty: false }, r => {
    const vals = (r.values as any[]).slice(1).map(v => v instanceof Date ? v.toISOString().slice(0, 10) : v?.richText ? v.richText.map(t => t.text).join('') : v?.result ?? v?.text ?? v ?? '')
    rows.push(vals.map(String))
  })
  return rows
}

/** OFX and QFX (what most banks call Money or Quicken files) carry dates, amounts and names in tags */
function parseOFX(text) {
  const tag = (b, t) => (b.match(new RegExp(`<${t}>([^<\\r\\n]*)`, 'i'))?.[1] ?? '').trim()
  return [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)].map(m => {
    const d = tag(m[1], 'DTPOSTED')
    return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, amount: Number(tag(m[1], 'TRNAMT')), description: [tag(m[1], 'NAME'), tag(m[1], 'MEMO')].filter(Boolean).join(' '), reference: tag(m[1], 'CHECKNUM') || tag(m[1], 'REFNUM') || undefined }
  }).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.amount)
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** A statement date in ISO form, or null; dayFirst reads 03/04/2026 as 3 April */
export function toDate(v, dayFirst) {
  const s = String(v ?? '').trim()
  const iso = (y, m, d) => { const yy = String(y).length === 2 ? `20${y}` : String(y); const t = `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(t) ? t : null }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return iso(m[1], m[2], m[3])
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/., ]+(\d{2,4})/)
  if (m) return MONTHS.indexOf(m[2].toLowerCase()) < 0 ? null : iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1])
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) return dayFirst ? iso(m[3], m[2], m[1]) : iso(m[3], m[1], m[2])
  return null
}
/** 1,250.00 or (1,250.00) or -1250 or 1250.00- */
export function toNum(v) {
  const s = String(v ?? '').trim()
  if (!s) return 0
  const n = parseFloat(s.replace(/[^\d.]/g, '')) || 0
  return /^\(.*\)$/.test(s) || /^-|-$/.test(s.replace(/[^\d.()-]/g, '')) ? -n : n
}

const COLS = [['date', 'Date'], ['description', 'Description'], ['amount', 'Amount (money in plus, out minus)'], ['out', 'Money out'], ['in', 'Money in'], ['reference', 'Reference']]

function ImportDialog({ acc, onClose, onDone }) {
  const [name, setName] = useState(''), [grid, setGrid] = useState(null), [ofx, setOfx] = useState(null)
  const [map, setMap] = useState({ header: true, dayFirst: true, twoColumns: false, date: '', description: '', amount: '', out: '', in: '', reference: '' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [result, setResult] = useState(null)
  const [saved, setSaved] = useState(null)   // the columns picked last time for this account; none yet when the API answers null
  useEffect(() => { get(`/accounting/banking/${acc.id}/mapping`).then(m => { if (m && 'date' in m) { setSaved(m); setMap(p => ({ ...p, ...m })) } }).catch(() => {}) }, []) // eslint-disable-line
  async function pickFile(f) {
    if (!f) return
    setErr(''); setName(f.name); setGrid(null); setOfx(null)
    try {
      if (/\.(ofx|qfx)$/i.test(f.name)) { const r = parseOFX(await f.text()); if (!r.length) throw new Error('No transactions found in this file.'); setOfx(r) }
      else {
        const g = /\.xlsx$/i.test(f.name) ? await parseExcel(f) : parseCSV(await f.text())
        if (!g.length) throw new Error('The file is empty.')
        setGrid(g)
        // first use: guess the columns from the headings
        if (!saved) {
          const head = g[0].map(h => String(h).toLowerCase())
          const at = (re) => { const i = head.findIndex(h => re.test(h)); return i < 0 ? '' : String(i) }
          const dr = at(/debit|withdraw|money out|paid out/), cr = at(/credit|deposit|money in|paid in/)
          setMap(p => ({ ...p, date: at(/date/), description: at(/desc|narrat|particular|detail|memo/), reference: at(/ref|cheque|chq|check/), amount: at(/amount/), out: dr, in: cr, twoColumns: !!(dr && cr) }))
        }
      }
    } catch (e) { setErr(e?.message ?? 'The file could not be read.') }
  }
  const body = grid ? (map.header ? grid.slice(1) : grid) : []
  const rows = ofx ?? body.map(r => ({
    date: toDate(r[map.date], map.dayFirst),
    description: String(r[map.description] ?? '').trim(),
    amount: r2(map.twoColumns ? Math.abs(toNum(r[map.in])) - Math.abs(toNum(r[map.out])) : toNum(r[map.amount])),
    reference: map.reference === '' ? undefined : String(r[map.reference] ?? '').trim() || undefined,
  })).filter(r => r.date && r.amount && r.description)
  const left = (ofx ? 0 : body.length) - (ofx ? 0 : rows.length)
  const colOpts = (grid?.[0] ?? []).map((h, i) => ({ value: String(i), label: map.header ? String(h || `Column ${i + 1}`) : `Column ${i + 1}: ${String(h).slice(0, 24)}` }))
  const ready = ofx || (map.date !== '' && map.description !== '' && (map.twoColumns ? map.out !== '' && map.in !== '' : map.amount !== ''))
  async function send() {
    setBusy(true); setErr('')
    try {
      const { header, dayFirst, twoColumns, date, description, amount, reference } = map
      setResult(await post(`/accounting/banking/${acc.id}/import`, { rows, mapping: ofx ? undefined : { header, dayFirst, twoColumns, date, description, amount, out: map.out, in: map.in, reference } }))
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const set = (p) => setMap(m => ({ ...m, ...p }))
  return (
    <DialogShell width={860}>
      <DialogHead color={TEAL} eyebrow="IMPORT STATEMENT" title={acc.name} sub={name || 'CSV, Excel or OFX file from the bank'} onClose={onClose} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
        {result ? <>
          <p style={{ margin: 0, fontSize: 14, color: NAVY, fontWeight: 700 }}>{result.imported} new line{result.imported === 1 ? '' : 's'} brought in for review.</p>
          {result.skipped > 0 && <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>{result.skipped} were already in from an earlier file and were left out.</p>}
          {(result.added > 0 || result.excluded > 0) && <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>Bank rules added {result.added} and excluded {result.excluded} by themselves.</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button type="button" onClick={onDone} style={dialogBtn(TEAL)}>Review Lines</button></div>
        </> : <>
          <input type="file" accept=".csv,.txt,.xlsx,.ofx,.qfx" onChange={e => pickFile(e.target.files?.[0])} style={{ fontSize: 12.5, color: NAVY }} />
          {grid && <>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer' }}><Tick on={map.header} onChange={v => set({ header: v })} />First row is headings</label>
              <Choice value={map.dayFirst} onChange={v => set({ dayFirst: v })} options={[[true, 'Day first, 31/12/2026'], [false, 'Month first, 12/31/2026']]} />
              <Choice value={map.twoColumns} onChange={v => set({ twoColumns: v })} options={[[false, 'One amount column'], [true, 'Money out and in columns']]} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              {COLS.filter(([k]) => (map.twoColumns ? k !== 'amount' : k !== 'out' && k !== 'in')).map(([k, l]) => (
                <div key={k}><label style={lab}>{l}</label><StyledSelect compact value={map[k]} onChange={v => set({ [k]: v })} placeholder={k === 'reference' ? 'None' : 'Pick the column'} options={colOpts} /></div>
              ))}
            </div>
          </>}
          {(grid || ofx) && ready && <>
            <SectionHeader title={`${rows.length} line${rows.length === 1 ? '' : 's'} to bring in`} action={left > 0 ? <span style={{ fontSize: 12, color: NAVY }}>{left} row{left === 1 ? '' : 's'} with no date, description or amount left out (totals and blank rows)</span> : null} />
            <DataTable id="bank-import-preview" rows={rows.slice(0, 8)} rowKey={(_, i) => String(i)} minWidth={700}
              columns={[
                { key: 'date', label: 'Date', width: 110, align: 'center', render: r => longDate(r.date) },
                { key: 'description', label: 'Description', width: 300, render: r => r.description },
                { key: 'reference', label: 'Reference', width: 110, render: r => r.reference ?? '' },
                { key: 'out', label: 'Money out', width: 110, align: 'right', render: r => out(r.amount) },
                { key: 'in', label: 'Money in', width: 110, align: 'right', render: r => inn(r.amount) },
              ]} />
          </>}
          {err && <p style={{ color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
            <button type="button" onClick={send} disabled={busy || !ready || !rows.length} style={{ ...dialogBtn(TEAL), opacity: busy || !ready || !rows.length ? 0.6 : 1 }}>{busy ? 'Importing…' : 'Import'}</button>
          </div>
        </>}
      </div>
    </DialogShell>
  )
}

// ══ Reconcile ════════════════════════════════════════════════════════════════

function Reconcile({ acc, onChange }) {
  const [s, setS] = useState(null), [err, setErr] = useState(''), [editing, setEditing] = useState(false), [cancelling, setCancelling] = useState(false)
  const [busy, setBusy] = useState(false), [report, setReport] = useState(null)
  const load = () => get(`/accounting/banking/${acc.id}/reconcile`).then(setS).catch(e => setErr(errText(e)))
  useEffect(() => { load() }, []) // eslint-disable-line
  if (!s) return err ? <p style={{ color: RED, fontSize: 12.5 }}>{err}</p> : null
  if (!s.open) return <>
    <StartReconcile acc={acc} s={s} onStarted={st => { setS(st); onChange() }} />
    {report && <ReportDialog id={report} acc={acc} onClose={() => setReport(null)} />}
  </>
  const cleared = s.lines.filter(l => l.cleared)
  const pays = total(cleared.filter(l => l.amount < 0)), deps = total(cleared.filter(l => l.amount > 0))
  const diff = r2(s.open.endingBalance - s.beginningBalance - pays - deps)
  async function tick(ids, on) {
    setS(p => ({ ...p, lines: p.lines.map(l => (ids.includes(l.id) ? { ...l, cleared: on } : l)) }))
    try { await post(`/accounting/banking/${acc.id}/reconcile/tick`, { lineIds: ids, cleared: on }) } catch (e) { setErr(errText(e)); load() }
  }
  async function finish() {
    setBusy(true); setErr('')
    try { const r = await post(`/accounting/banking/${acc.id}/reconcile/finish`); setReport(r.id); await load(); onChange() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const list = (sign) => {
    const ls = s.lines.filter(l => (sign < 0 ? l.amount < 0 : l.amount > 0))
    const all = ls.length > 0 && ls.every(l => l.cleared)
    return (
      <div style={{ minWidth: 0 }}>
        <SectionHeader title={sign < 0 ? 'Payments' : 'Deposits'} action={ls.length ? <button type="button" onClick={() => tick(ls.map(l => l.id), !all)} style={{ ...dialogBtn('#fff', TEAL, TEAL), padding: '3px 12px' }}>{all ? 'Clear All' : 'Select All'}</button> : null} />
        <DataTable id={`bank-rec-${sign < 0 ? 'out' : 'in'}`} rows={ls} rowKey={l => l.id} minWidth={520}
          emptyText={`No ${sign < 0 ? 'payments' : 'deposits'} up to the statement date.`}
          onRowClick={l => tick([l.id], !l.cleared)} rowStyle={l => ({ cursor: 'pointer', background: l.cleared ? '#E0F2F4' : undefined })}
          columns={[
            { key: 'c', label: '', width: 40, align: 'center', resizable: false, render: l => <Tick on={l.cleared} onChange={on => tick([l.id], on)} /> },
            { key: 'date', label: 'Date', width: 96, align: 'center', render: l => longDate(l.date) },
            { key: 'number', label: 'Entry', width: 130, align: 'center', render: l => l.number },
            { key: 'payee', label: 'Payee or memo', width: 170, render: l => l.payee ?? l.memo ?? '' },
            { key: 'amount', label: 'Amount', width: 110, align: 'right', render: l => fmt(Math.abs(l.amount)) },
          ]} />
      </div>
    )
  }
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginBottom: 12 }}>
        <Figure label="Statement" value={fmt(s.open.endingBalance)} />
        <Figure label="Beginning" value={fmt(s.beginningBalance)} />
        <Figure label="Payments" value={fmt(-pays)} tone={RED} />
        <Figure label="Deposits" value={fmt(deps)} tone={TEAL} />
        <Figure label="Difference" value={fmt(diff)} tone={Math.abs(diff) < 0.005 ? TEAL : RED} />
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 12.5, color: NAVY, marginRight: 'auto' }}>
          Statement of <b>{longDate(s.open.statementDate)}</b>{s.open.entries.length > 0 && <>, with {s.open.entries.join(', ')} entered for it</>}
          {err && <span style={{ color: RED, marginLeft: 10 }}>{err}</span>}
        </span>
        <SecondaryButton onClick={() => setCancelling(true)}>Cancel Reconciliation</SecondaryButton>
        <SecondaryButton onClick={() => setEditing(true)}>Edit Statement</SecondaryButton>
        <PrimaryButton onClick={finish} disabled={busy || Math.abs(diff) >= 0.005}>{busy ? 'Finishing…' : 'Finish Now'}</PrimaryButton>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>{list(-1)}{list(1)}</div>
      {editing && <StatementDialog acc={acc} s={s} onClose={() => setEditing(false)} onSaved={st => { setS(st); setEditing(false) }} />}
      {cancelling && (
        <DeleteConfirm eyebrow="RECONCILIATION" title="Cancel this reconciliation?" name={`Statement of ${longDate(s.open.statementDate)}`} confirmLabel="Cancel It" busyLabel="Cancelling"
          onClose={() => setCancelling(false)} onConfirm={async () => { await del(`/accounting/banking/${acc.id}/reconcile`); setCancelling(false); await load(); onChange() }}>
          Ticks stay as they are.{s.open.entries.length ? ` The bank charge and interest entered with it (${s.open.entries.join(', ')}) are deleted.` : ''}
        </DeleteConfirm>
      )}
    </>
  )
}

function StartReconcile({ acc, s, onStarted }) {
  const { others } = useAccounts()
  const [v, setV] = useState({ statementDate: '', endingBalance: '', charge: '', chargeAccountId: '', interest: '', interestAccountId: '', exchangeRate: acc.currency === 'PKR' ? '1' : '' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const set = (p) => setV(x => ({ ...x, ...p }))
  async function start() {
    setBusy(true); setErr('')
    try {
      onStarted(await post(`/accounting/banking/${acc.id}/reconcile`, {
        statementDate: v.statementDate, endingBalance: v.endingBalance, exchangeRate: acc.currency === 'PKR' ? undefined : v.exchangeRate,
        charge: Number(v.charge) ? { amount: v.charge, accountId: v.chargeAccountId } : undefined,
        interest: Number(v.interest) ? { amount: v.interest, accountId: v.interestAccountId } : undefined,
      }))
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ maxWidth: 760 }}>
      <Section n={1} title="Statement">
        <p style={{ margin: '0 0 10px', fontSize: 12.5, color: NAVY }}>
          {s.last ? <>Last reconciled to {longDate(s.last.date)} at {acc.currency} {fmt(s.last.balance)}. This statement starts from there.</> : <>First reconciliation of this account: it starts from 0.00.</>}
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
          <div><label style={lab}>Beginning balance</label><input value={fmt(s.beginningBalance)} disabled style={{ ...box, textAlign: 'right', background: '#F5FAFB' }} /></div>
          <div><label style={lab}>Ending date on the statement</label><input type="date" value={v.statementDate} min={s.last?.date} max={todayPk()} onChange={e => set({ statementDate: e.target.value })} style={box} /></div>
          <div><label style={lab}>Ending balance on the statement</label><MoneyInput value={v.endingBalance} onChange={x => set({ endingBalance: x })} style={{ ...box, textAlign: 'right' }} /></div>
        </div>
      </Section>
      <Section n={2} title="Bank charges and interest on the statement">
        <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: 10 }}>
          <div><label style={lab}>Bank charge</label><MoneyInput value={v.charge} onChange={x => set({ charge: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>
          <div><label style={lab}>Charged to</label><StyledSelect compact value={v.chargeAccountId} onChange={x => set({ chargeAccountId: x })} disabled={!Number(v.charge)} options={others} /></div>
          <div><label style={lab}>Interest earned</label><MoneyInput value={v.interest} onChange={x => set({ interest: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>
          <div><label style={lab}>Income account</label><StyledSelect compact value={v.interestAccountId} onChange={x => set({ interestAccountId: x })} disabled={!Number(v.interest)} options={others} /></div>
        </div>
        {acc.currency !== 'PKR' && (Number(v.charge) > 0 || Number(v.interest) > 0) && (
          <div style={{ width: 200, marginTop: 10 }}><label style={lab}>Rate, PKR per {acc.currency}</label><input value={v.exchangeRate} onChange={e => set({ exchangeRate: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>
        )}
        <p style={{ margin: '10px 0 0', fontSize: 12, color: NAVY }}>Entered on the statement date and ticked already. Leave blank when the bank charged nothing.</p>
      </Section>
      {err && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <PrimaryButton onClick={start} disabled={busy || !v.statementDate || v.endingBalance === ''}>{busy ? 'Starting…' : 'Start Reconciling'}</PrimaryButton>
      </div>
    </div>
  )
}

function StatementDialog({ acc, s, onClose, onSaved }) {
  const [d, setD] = useState(s.open.statementDate), [b, setB] = useState(String(s.open.endingBalance))
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function save() {
    setBusy(true); setErr('')
    try { onSaved(await put(`/accounting/banking/${acc.id}/reconcile`, { statementDate: d, endingBalance: b })) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={460}>
      <DialogHead color={TEAL} eyebrow="RECONCILE" title="Edit Statement" sub={acc.name} onClose={onClose} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div><label style={lab}>Ending date</label><input type="date" value={d} max={todayPk()} onChange={e => setD(e.target.value)} style={box} /></div>
        <div><label style={lab}>Ending balance</label><MoneyInput value={b} onChange={setB} style={{ ...box, textAlign: 'right' }} /></div>
        {err && <p style={{ color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !d || b === ''} style={dialogBtn(TEAL)}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

// ══ History and the reconciliation report ════════════════════════════════════

function History({ acc, onChange }) {
  const { user } = useAuth()
  const boss = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'   // only they undo a finished reconciliation
  const [rows, setRows] = useState(null), [open, setOpen] = useState(null), [undoing, setUndoing] = useState(null)
  const menu = useRowMenu()
  const load = () => get(`/accounting/banking/${acc.id}/reconciliations`).then(setRows).catch(() => setRows([]))
  useEffect(() => { load() }, []) // eslint-disable-line
  return (
    <>
      <DataTable id="bank-rec-history" rows={rows ?? []} loading={!rows} rowKey={r => r.id} minWidth={800}
        emptyText="No finished reconciliations yet." onRowClick={r => setOpen(r.id)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'statementDate', label: 'Statement date', width: 140, align: 'center', render: r => longDate(r.statementDate) },
          { key: 'beginningBalance', label: 'Beginning balance', width: 150, align: 'right', render: r => fmt(r.beginningBalance) },
          { key: 'endingBalance', label: 'Ending balance', width: 150, align: 'right', render: r => <b style={{ color: NAVY }}>{fmt(r.endingBalance)}</b> },
          { key: 'finishedAt', label: 'Finished on', width: 140, align: 'center', render: r => (r.finishedAt ? longDate(r.finishedAt.slice(0, 10)) : '') },
          { key: 'finishedBy', label: 'Finished by', width: 180, render: r => r.finishedBy ?? '' },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'View report', onClick: () => setOpen(menu.menu.row.id) },
        { label: 'Undo this reconciliation', tone: 'danger', disabled: !boss || !menu.menu.row.latest, title: !boss ? 'Only an admin or director can undo' : 'Only the latest one can be undone', onClick: () => setUndoing(menu.menu.row) },
      ]} />}
      {open && <ReportDialog id={open} acc={acc} onClose={() => setOpen(null)} />}
      {undoing && (
        <DeleteConfirm eyebrow="RECONCILIATION" title="Undo this reconciliation?" name={`Statement of ${longDate(undoing.statementDate)}`} confirmLabel="Undo" busyLabel="Undoing"
          onClose={() => setUndoing(null)} onConfirm={async () => { await post(`/accounting/banking/reconciliations/${undoing.id}/undo`); setUndoing(null); load(); onChange() }}>
          It opens again on Reconcile with its lines still ticked, and those entries can be changed again. The change is on the audit trail.
        </DeleteConfirm>
      )}
    </>
  )
}

function ReportDialog({ id, acc, onClose }) {
  const [r, setR] = useState(null)
  useEffect(() => { get(`/accounting/banking/reconciliations/${id}`).then(setR).catch(() => onClose()) }, []) // eslint-disable-line
  const title = 'Reconciliation Report'
  const sub = r ? `${acc.name}, statement of ${longDate(r.statementDate)}` : ''
  const summary = r ? [['Beginning balance', r.beginningBalance], ['Payments cleared', r.payments], ['Deposits cleared', r.deposits], ['Statement balance', r.endingBalance], ['Not cleared', r.unclearedTotal], ['Book balance', r2(r.endingBalance + r.unclearedTotal)]] : []
  const item = (l) => [longDate(l.date), l.number, typeName(l.type), l.payee ?? '', l.memo ?? '', fmt(l.amount)]
  const exportRows = () => {
    const body = [], kinds = []
    summary.forEach(([k, v]) => { body.push([k, '', '', '', '', fmt(v)]); kinds.push(null) })
    body.push(['Reconciled', '', '', '', '', '']); kinds.push('group')
    r.reconciled.forEach(l => { body.push(item(l)); kinds.push(null) })
    body.push(['Not cleared on the statement date', '', '', '', '', '']); kinds.push('group')
    r.uncleared.forEach(l => { body.push(item(l)); kinds.push(null) })
    return { body, kinds }
  }
  const heads = ['Date', 'Entry', 'Type', 'Payee', 'Memo', 'Amount']
  return (
    <DialogShell width={900}>
      <DialogHead color={TEAL} eyebrow="RECONCILIATION REPORT" title={r ? longDate(r.statementDate) : ''} sub={r ? `${acc.name}, finished ${r.finishedAt ? longDate(r.finishedAt.slice(0, 10)) : ''}${r.finishedBy ? ` by ${r.finishedBy}` : ''}` : ''} onClose={onClose}
        right={r && <ExportBtn
          onPDF={() => { const { body, kinds } = exportRows(); makePDF({ title, subtitle: sub, cols: heads.map((l, i) => ({ label: l, right: i === 5 })), body, rowKinds: kinds }) }}
          onXLSX={() => { const { body, kinds } = exportRows(); makeXLSX({ filename: `Reconciliation ${acc.name} ${r.statementDate}.xlsx`, sheetName: 'Reconciliation', title, subtitle: sub, headers: heads, rows: body, rowKinds: kinds }) }} />} />
      <div style={{ padding: 18, overflowY: 'auto' }}>
        {r && <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, marginBottom: 12 }}>
            {summary.map(([k, v]) => <Figure key={k} label={k} value={fmt(v)} tone={k.startsWith('Payments') ? RED : NAVY} />)}
          </div>
          {[['Reconciled', r.reconciled], ['Not cleared on the statement date', r.uncleared]].map(([t, ls]) => (
            <div key={t} style={{ marginBottom: 12 }}>
              <SectionHeader title={`${t}, ${ls.length}`} />
              <DataTable id={`bank-report-${t === 'Reconciled' ? 'done' : 'open'}`} rows={ls} rowKey={(l, i) => `${l.number}${i}`} minWidth={760} emptyText="None."
                columns={[
                  { key: 'date', label: 'Date', width: 100, align: 'center', render: l => longDate(l.date) },
                  { key: 'number', label: 'Entry', width: 130, align: 'center', render: l => l.number },
                  { key: 'type', label: 'Type', width: 110, render: l => typeName(l.type) },
                  { key: 'payee', label: 'Payee', width: 160, render: l => l.payee ?? '' },
                  { key: 'memo', label: 'Memo', width: 200, render: l => l.memo ?? '' },
                  { key: 'amount', label: 'Amount', width: 110, align: 'right', render: l => <span style={{ color: l.amount < 0 ? RED : NAVY }}>{fmt(l.amount)}</span> },
                ]} />
            </div>
          ))}
        </>}
      </div>
    </DialogShell>
  )
}

// ══ Bank rules ═══════════════════════════════════════════════════════════════

const ACTION = { suggest: 'Suggest', add: 'Add by itself', exclude: 'Exclude' }

function Rules({ accounts, onBack }) {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [removing, setRemoving] = useState(null)
  const menu = useRowMenu()
  const load = () => get('/accounting/banking/rules').then(setRows).catch(() => setRows([]))
  useEffect(() => { load() }, [])
  const amounts = (r) => [r.minAmount !== null && `from ${fmt(r.minAmount)}`, r.maxAmount !== null && `up to ${fmt(r.maxAmount)}`].filter(Boolean).join(' ')
  return (
    <>
      <AccHeader title="Bank Rules" note="The first rule that fits a new statement line acts on it, lowest priority number first" onBack={onBack}
        actions={<PrimaryButton onClick={() => setEdit({})}><PlusIcon /> New Rule</PrimaryButton>} />
      <DataTable id="bank-rules" rows={rows ?? []} loading={!rows} rowKey={r => r.id} minWidth={1050}
        emptyText="No rules yet. A rule puts lines like bank charges or utility bills in the right account by itself."
        onRowClick={r => setEdit(r)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={r => ({ cursor: 'pointer', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          { key: 'priority', label: 'Priority', width: 80, align: 'center', resizable: false, render: r => r.priority },
          { key: 'name', label: 'Rule', width: 200, render: r => r.name },
          { key: 'direction', label: 'Money', width: 80, align: 'center', render: r => (r.direction === 'in' ? 'In' : 'Out') },
          { key: 'text', label: 'Description has', width: 170, render: r => r.textContains ?? '' },
          { key: 'amounts', label: 'Amount', width: 170, render: r => amounts(r) },
          { key: 'action', label: 'Then', width: 120, align: 'center', render: r => <Chip tone={r.action === 'exclude' ? [RED, '#FDECEC'] : [TEAL, '#E0F2F4']}>{ACTION[r.action]}</Chip> },
          { key: 'category', label: 'Account', width: 190, render: r => r.category ?? '' },
          { key: 'account', label: 'Bank account', width: 170, render: r => r.account ?? 'All' },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => setEdit(menu.menu.row) },
        { label: 'Delete', tone: 'danger', onClick: () => setRemoving(menu.menu.row) },
      ]} />}
      {edit && <RuleDialog rule={edit} accounts={accounts} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
      {removing && (
        <DeleteConfirm eyebrow="BANK RULE" title="Delete this rule?" name={removing.name} confirmLabel="Delete"
          onClose={() => setRemoving(null)} onConfirm={async () => { await del(`/accounting/banking/rules/${removing.id}`); setRemoving(null); load() }}>
          Lines it already added stay in the books. Lines waiting for review lose its suggestion.
        </DeleteConfirm>
      )}
    </>
  )
}

function RuleDialog({ rule, accounts, onClose, onSaved }) {
  const { others } = useAccounts()
  const [v, setV] = useState({ name: rule.name ?? '', priority: String(rule.priority ?? 100), isActive: rule.isActive ?? true, accountId: rule.accountId ?? '', direction: rule.direction ?? 'out',
    textContains: rule.textContains ?? '', minAmount: rule.minAmount === null || rule.minAmount === undefined ? '' : String(rule.minAmount), maxAmount: rule.maxAmount === null || rule.maxAmount === undefined ? '' : String(rule.maxAmount),
    action: rule.action ?? 'suggest', categoryId: rule.categoryId ?? '', partyId: rule.partyId ?? '', memo: rule.memo ?? '' })
  const [parties, setParties] = useState([]), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const set = (p) => setV(x => ({ ...x, ...p }))
  useEffect(() => { get('/accounting/parties', { type: v.direction === 'out' ? 'supplier' : 'customer', active: 1 }).then(d => setParties(Array.isArray(d) ? d : d?.data ?? [])).catch(() => {}) }, [v.direction])
  async function save() {
    setBusy(true); setErr('')
    const body = { ...v, accountId: v.accountId || null, minAmount: v.minAmount === '' ? null : v.minAmount, maxAmount: v.maxAmount === '' ? null : v.maxAmount, categoryId: v.categoryId || null, partyId: v.partyId || null, memo: v.memo || null }
    try { rule.id ? await put(`/accounting/banking/rules/${rule.id}`, body) : await post('/accounting/banking/rules', body); onSaved() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const head = (n, t) => <p style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 800, color: NAVY, gridColumn: 'span 2' }}><span style={{ color: TEAL }}>{n}.</span> {t}</p>
  return (
    <DialogShell width={640}>
      <DialogHead color={TEAL} eyebrow="BANK RULE" title={rule.id ? rule.name : 'New Rule'} sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, overflowY: 'auto' }}>
        {head(1, 'Rule')}
        <div><label style={lab}>Name</label><input value={v.name} onChange={e => set({ name: e.target.value })} style={box} /></div>
        <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: 10 }}>
          <div><label style={lab}>Priority</label><input value={v.priority} onChange={e => set({ priority: e.target.value.replace(/\D/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>
          <div><label style={lab}>Bank account</label><StyledSelect compact value={v.accountId} onChange={x => set({ accountId: x })} options={[{ value: '', label: 'All accounts' }, ...accounts.map(a => ({ value: a.id, label: a.name }))]} /></div>
        </div>
        {head(2, 'When a statement line')}
        <div><label style={lab}>Is money</label><Choice value={v.direction} onChange={x => set({ direction: x, partyId: '' })} options={[['out', 'Out'], ['in', 'In']]} /></div>
        <div><label style={lab}>Description has</label><input value={v.textContains} onChange={e => set({ textContains: e.target.value })} placeholder="For example K-ELECTRIC" style={box} /></div>
        <div><label style={lab}>Amount from</label><MoneyInput value={v.minAmount} onChange={x => set({ minAmount: x })} placeholder="Any" style={{ ...box, textAlign: 'right' }} /></div>
        <div><label style={lab}>Amount up to</label><MoneyInput value={v.maxAmount} onChange={x => set({ maxAmount: x })} placeholder="Any" style={{ ...box, textAlign: 'right' }} /></div>
        {head(3, 'Then')}
        <div style={{ gridColumn: 'span 2' }}><Choice value={v.action} onChange={x => set({ action: x })} options={Object.entries(ACTION)} /></div>
        {v.action !== 'exclude' && <>
          <div><label style={lab}>Account</label><StyledSelect compact value={v.categoryId} onChange={x => set({ categoryId: x })} options={others} /></div>
          <div><label style={lab}>{v.direction === 'out' ? 'Payee' : 'Received from'}</label><StyledSelect compact value={v.partyId} onChange={x => set({ partyId: x })} placeholder="Optional" options={parties.map(p => ({ value: p.id, label: p.name }))} /></div>
          <div style={{ gridColumn: 'span 2' }}><label style={lab}>Memo</label><input value={v.memo} onChange={e => set({ memo: e.target.value })} placeholder="The statement description when blank" style={box} /></div>
        </>}
        <label style={{ gridColumn: 'span 2', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer' }}><Tick on={v.isActive} onChange={x => set({ isActive: x })} />Rule is on</label>
        {err && <p style={{ gridColumn: 'span 2', color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !v.name.trim()} style={dialogBtn(TEAL)}>{busy ? 'Saving…' : 'Save Rule'}</button>
        </div>
      </div>
    </DialogShell>
  )
}
