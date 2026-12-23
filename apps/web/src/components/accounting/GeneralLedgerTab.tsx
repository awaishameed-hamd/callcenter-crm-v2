// @ts-nocheck
'use client'

// General Ledger (user, 2026-12-11), as QuickBooks lays it out: account by account, each with its balance
// brought forward, its lines with a running balance and every field the entry screens fill (type, reference,
// party, cost centre, project, location, memo), then its total. Columns can be hidden; a click on a line opens
// its entry: Record Transaction to edit it, or the voucher itself for entries made on other screens.

import { useState, useEffect, useCallback } from 'react'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSep, FilterSearch, FilterCount, ColumnPicker } from '@/components/ui/PageChrome'
import { fileHref } from '@/lib/storage'
import ReceiptThumb, { receiptFrom, RECEIPT_PREFIX } from '@/components/inbox/ReceiptThumb'
import { P, usePeriod, PeriodPicker, fmt, makePDF, makeXLSX, ExportBtn, AccHeader, Badge } from './shared'
import { get, errText } from './arShared'
import { useAccounts, TransactionsTab, FORM_OF } from './TransactionsTab'
import { useKept } from '@/lib/drill'
import { HistoryButton } from './AuditTab'

// Voucher types for the filter, "All" first (PillSelect keeps it on top while searching)
const VOUCHER_TYPES = [
  ['', 'All types'], ['BPV', 'BPV, Bank payment'], ['CPV', 'CPV, Cash payment'], ['BRV', 'BRV, Bank receipt'], ['CRV', 'CRV, Cash receipt'],
  ['JV', 'JV, Journal'], ['INV', 'INV, Invoice'], ['CM', 'CM, Credit note'], ['WO', 'WO, Bad debt write-off'], ['BILL', 'BILL, Bill'], ['VC', 'VC, Debit note'], ['RP', 'RP, Receive payment'], ['BP', 'BP, Bill payment'], ['DEP', 'DEP, Deposit'], ['TRF', 'TRF, Transfer'],
].map(([value, label]) => ({ value, label }))

/** The columns that can be hidden; date, voucher, debit, credit and balance always show. */
const OPTIONAL = [
  { key: 'type', label: 'Type', width: 58 },   // first, so it sits right after Voucher # (user, 2026-12-11)
  { key: 'accountCode', label: 'Acc Code', width: 100 }, { key: 'accountName', label: 'Account', width: 170 },
  { key: 'reference', label: 'Reference', width: 110 }, { key: 'party', label: 'Party', width: 140 },
  { key: 'description', label: 'Description', width: 220 }, { key: 'memo', label: 'Memo', width: 200 }, { key: 'costCentre', label: 'Cost Centre', width: 130 },
  { key: 'project', label: 'Project', width: 130 }, { key: 'location', label: 'Location', width: 130 }, { key: 'service', label: 'Service', width: 130 },
]
const COLS_KEY = 'acc-gl-cols-3'   // -3: Service added (2026-12-17), so older choices start over with every column shown
const bal = (v) => (Math.abs(v) < 0.005 ? '0.00' : `${fmt(Math.abs(v))} ${v > 0 ? 'Dr' : 'Cr'}`)

// Rows 20% lower than the other tables, the font with them; the heading a little taller (user, 2026-12-11)
const th = { padding: '9px 10px', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: '#1a1a1a', fontFamily: "'Aptos', sans-serif", letterSpacing: '0.07em', whiteSpace: 'nowrap', textAlign: 'center' }
const td = { padding: '4px 10px', fontSize: 11, fontFamily: "'Aptos', sans-serif", color: '#1a1a1a', borderBottom: `1px solid ${P.border}50`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

/** A voucher to open: { edit } on Record Transaction, or { view } for one made on another screen. The payroll sheet opens them too. */
export async function voucherEntry(id) {
  const v = await get(`/accounting/vouchers/${id}`)
  return FORM_OF[v.voucherType] && v.status === 'posted' && !v.reversalOfId && !v.linkedVoucherId ? { edit: v } : { view: v }
}

export function GLTab({ initial = null }) {
  const all = useAccounts()
  // `initial`: a Trial Balance row opens its account's ledger for the same period (user, 2026-12-11)
  const start = (() => { try { return JSON.parse(initial ?? 'null') ?? {} } catch { return {} } })()
  const [accountId, setAccountId] = useState(start.accountId ?? '')
  const period = usePeriod(start.preset ?? 'last30', null, start.preset === 'custom' ? [start.from, start.to] : null)
  const { from, to } = period
  const [vType, setVType] = useKept('vtype', '')
  // A by-segment report's cell: only that cost centre, project, location, service or party (user, 2026-12-17)
  const [seg, setSeg] = useState(start.seg ?? null)   // { by, key, label }
  const [data, setData] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('')
  const [search, setSearch] = useKept('glq', '')
  const [shown, setShown] = useState(() => { try { return JSON.parse(localStorage.getItem(COLS_KEY)) ?? OPTIONAL.map(c => c.key) } catch { return OPTIONAL.map(c => c.key) } })
  useEffect(() => { try { localStorage.setItem(COLS_KEY, JSON.stringify(shown)) } catch { /* storage blocked: not kept */ } }, [shown])
  const [entry, setEntry] = useState(null)   // { edit } or { view }: the voucher a click opened
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setData(await get('/accounting/gl/accounts', { accountId: accountId || undefined, from, to, voucherType: vType || undefined, segBy: seg?.by, segKey: seg ? seg.key : undefined })) }
    catch (e) { setError(errText(e, 'Could not load the ledger.')); setData(null) }
    finally { setLoading(false) }
  }, [accountId, from, to, vType, seg])
  useEffect(() => { load() }, [load])

  async function open(voucherId) {
    try { setEntry(await voucherEntry(voucherId)) } catch (e) { setError(errText(e, 'Could not open the entry.')) }
  }

  const q = search.trim().toLowerCase()
  const match = (r) => !q || [r.voucherNumber, r.voucherType, r.accountCode, r.accountName, r.reference, r.party, r.description, r.memo, r.costCentre, r.project, r.location, r.service].some(v => String(v ?? '').toLowerCase().includes(q))
  const groups = (data?.groups ?? [])
    .map(g => ({ ...g, list: g.rows.map(r => ({ ...r, accountCode: g.accountCode, accountName: g.accountName })).filter(match) }))
    .filter(g => !q || g.list.length)
  const cols = OPTIONAL.filter(c => shown.includes(c.key))
  const span = 2 + cols.length   // the columns before Debit
  const totalD = groups.reduce((s, g) => s + g.debit, 0), totalC = groups.reduce((s, g) => s + g.credit, 0)
  const lineCount = groups.reduce((s, g) => s + g.list.length, 0)
  const cell = (r, k) => (k === 'type' ? <Badge type={r.voucherType} short /> : k === 'description' ? (r.description ?? '') : (r[k] ?? ''))

  // Exports: the same layout, every column; the account headings, balances brought forward and totals coloured
  const blank = (n) => Array(n).fill('')
  const exportRows = () => groups.flatMap(g => [
    [...blank(3), g.accountCode, g.accountName, ...blank(10)],
    [...blank(7), 'Balance BF', ...blank(6), bal(g.opening)],
    ...g.list.map(r => [r.date, r.voucherNumber, r.voucherType, r.accountCode, r.accountName, r.reference ?? '', r.party ?? '', r.description ?? r.memo ?? '', r.costCentre ?? '', r.project ?? '', r.location ?? '', r.service ?? '', fmt(r.debit || 0), fmt(r.credit || 0), bal(r.balance)]),
    [...blank(7), `Total for ${g.accountName}`, ...blank(4), fmt(g.debit), fmt(g.credit), bal(g.closing)],
  ])
  const exportKinds = () => groups.flatMap(g => ['group', 'opening', ...g.list.map(() => null), 'total'])
  const exportFoot = () => [...blank(7), 'Total', ...blank(4), fmt(totalD), fmt(totalC), '']
  const HEADERS = ['Date', 'Voucher #', 'Type', 'Acc Code', 'Account', 'Reference', 'Party', 'Description', 'Cost Centre', 'Project', 'Location', 'Service', 'Debit (PKR)', 'Credit (PKR)', 'Balance']
  const subtitle = () => `Account: ${accountId ? all.find(a => String(a.id) === String(accountId))?.account_name ?? 'Selected' : 'All accounts'}${seg ? `  |  ${seg.label}` : ''}  |  Period: ${from} to ${to}`
  async function doPDF() {
    setExporting(true)
    try {
      const widths = [17, 22, 9, 18, 24, 15, 18, 30, 16, 16, 16, 16, 19, 19, 22]   // 277 mm, the landscape page less its margins
      makePDF({
        title: 'General Ledger', subtitle: subtitle(), orientation: 'landscape', body: exportRows(), rowKinds: exportKinds(), fontSize: 6.5,
        cols: HEADERS.map((label, i) => ({ label: label.replace(' (PKR)', ''), width: widths[i], bold: i === 1, right: i >= 12 })),
        footerRow: exportFoot(),
      })
    } finally { setExporting(false) }
  }
  async function doXLSX() {
    setExporting(true)
    try {
      makeXLSX({
        filename: `General_Ledger_${from}_to_${to}.xlsx`, sheetName: 'General Ledger', title: 'General Ledger', subtitle: subtitle(),
        headers: HEADERS, rows: exportRows(), rowKinds: exportKinds(), footerRow: exportFoot(),
        colWidths: [12, 16, 8, 13, 26, 14, 20, 40, 18, 18, 18, 18, 16, 16, 18],
      })
    } finally { setExporting(false) }
  }

  if (entry?.edit) {
    return <TransactionsTab voucher={entry.edit} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); load() }} />
  }

  return (
    <div>
      <AccHeader title="General Ledger" note="Account by account, every posted line with its running balance"
        actions={<ExportBtn head onPDF={doPDF} onXLSX={doXLSX} disabled={exporting || !groups.length} />} />

      <FilterBar>
        <FilterSearch value={search} onChange={setSearch} placeholder="Voucher, party, project or description" width={240} />
        <PillSelect value={accountId} onChange={setAccountId} dimValue="" minWidth={260} searchable
          options={[{ value: '', label: 'All accounts' }, ...all.map(a => ({ value: String(a.id), code: a.account_code, label: a.account_name }))]} />
        <PillSelect value={vType} onChange={setVType} dimValue="" minWidth={200} searchable options={VOUCHER_TYPES} />
        <FilterSep />
        <PeriodPicker p={period} />
        <ColumnPicker columns={OPTIONAL} visible={shown} onChange={setShown} />
        {seg && (
          <button type="button" onClick={() => setSeg(null)} title="Show every line again"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 30, border: '1px solid #fff', background: '#fff', color: P.navyGr, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            {seg.label} <span style={{ fontSize: 14, lineHeight: 1, color: P.muted }}>×</span>
          </button>
        )}
        {data && <FilterCount>{groups.length} account{groups.length === 1 ? '' : 's'}, {lineCount} line{lineCount === 1 ? '' : 's'}</FilterCount>}
      </FilterBar>
      {error && <div className="mb-2 px-4 py-2 rounded-lg text-xs font-bold" style={{ background: '#FFEBEE', color: P.red, border: '1px solid #FFCDD2' }}>{error}</div>}

      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 560 + cols.reduce((s, c) => s + c.width, 0), borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 84 }} /><col style={{ width: 118 }} />
            {cols.map(c => <col key={c.key} style={{ width: c.width }} />)}
            <col style={{ width: 106 }} /><col style={{ width: 106 }} /><col style={{ width: 130 }} />
          </colgroup>
          <thead style={{ position: 'sticky', top: 0, zIndex: 5 }}>
            <tr style={{ background: '#F2AC18' }}>
              <th style={th}>Date</th><th style={th}>Voucher #</th>
              {cols.map(c => <th key={c.key} style={th}>{c.label}</th>)}
              <th style={th}>Debit</th><th style={th}>Credit</th><th style={th}>Balance</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={span + 3} style={{ ...td, padding: '40px 16px', textAlign: 'center', color: P.muted }}>Loading…</td></tr>
            ) : !groups.length ? (
              <tr><td colSpan={span + 3} style={{ ...td, padding: '40px 16px', textAlign: 'center', color: P.muted }}>{q ? `No line matches "${search}".` : 'No entries in this period.'}</td></tr>
            ) : groups.map(g => [
              <tr key={`${g.accountId}-h`} style={{ background: P.tealGr + '14' }}>
                <td style={{ ...td, fontWeight: 800, color: P.navyGr, fontSize: 11.5, paddingRight: 0 }}>{g.accountCode}</td>
                <td colSpan={span + 2} style={{ ...td, fontWeight: 800, color: P.navyGr, fontSize: 11.5 }}>{g.accountName}</td>
              </tr>,
              <tr key={`${g.accountId}-o`}>
                <td colSpan={span + 2} style={{ ...td, fontWeight: 600 }}>Balance BF</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{bal(g.opening)}</td>
              </tr>,
              ...g.list.map((r, i) => (
                <tr key={r.id} onClick={() => open(r.voucherId)} title="Open this entry"
                  style={{ background: i % 2 ? '#FAFCFC' : '#fff', cursor: 'pointer' }}
                  onMouseEnter={e => { e.currentTarget.style.background = P.tealGr + '10' }} onMouseLeave={e => { e.currentTarget.style.background = i % 2 ? '#FAFCFC' : '#fff' }}>
                  <td style={{ ...td, color: '#64748B' }}>{r.date}</td>
                  <td style={{ ...td, color: P.tealGr, fontWeight: 700 }}>{r.voucherNumber}</td>
                  {cols.map(c => <td key={c.key} style={{ ...td, textAlign: c.key === 'type' ? 'center' : 'left', color: ['description', 'memo'].includes(c.key) ? P.muted : td.color }} title={typeof cell(r, c.key) === 'string' ? cell(r, c.key) : undefined}>{cell(r, c.key)}</td>)}
                  <td style={{ ...td, textAlign: 'right' }}>{fmt(r.debit || 0)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{fmt(r.credit || 0)}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: r.balance < 0 ? P.red : P.tealGr }}>{bal(r.balance)}</td>
                </tr>
              )),
              <tr key={`${g.accountId}-t`}>
                <td colSpan={span} style={{ ...td, fontWeight: 800, color: P.navyGr, borderTop: `1px solid ${P.navyGr}55` }}>Total for {g.accountName}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 800, borderTop: `1px solid ${P.navyGr}55` }}>{fmt(g.debit)}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 800, borderTop: `1px solid ${P.navyGr}55` }}>{fmt(g.credit)}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 800, borderTop: `1px solid ${P.navyGr}55`, color: g.closing < 0 ? P.red : P.tealGr }}>{bal(g.closing)}</td>
              </tr>,
            ])}
          </tbody>
          {!loading && groups.length > 0 && (
            <tfoot>
              <tr style={{ background: '#F8FAFC' }}>
                <td colSpan={span} style={{ ...td, fontWeight: 900, color: P.navyGr, fontSize: 12 }}>Total</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 900, fontSize: 12 }}>{fmt(totalD)}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 900, fontSize: 12 }}>{fmt(totalC)}</td>
                <td style={td} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {entry?.view && <VoucherView v={entry.view} onClose={() => setEntry(null)} />}
    </div>
  )
}

/** An entry made on Receive Payment, Pay Bills, Deposit, Credit Memo, the bill form, or a reversal: shown as it is. */
export function VoucherView({ v, onClose }) {
  const pkr = v.currency === 'PKR'
  const fields = [
    ['Date', String(v.date).slice(0, 10)], ['Party', v.party?.name], ['Paid from or into', v.paymentAccount?.accountName], [['CM', 'VC', 'WO'].includes(v.voucherType) ? 'Reason' : 'Method', v.paymentMethod],
    ['Reference', v.referenceNumber], ['Currency', pkr ? null : `${v.currency} at ${Number(v.exchangeRate)}`], ['Status', v.status === 'reversed' ? 'Reversed' : null], ['Memo', v.memo],
    ['Applied to', v.applications?.map(a => `${a.target.voucherNumber} (${fmt(Number(a.amount))})`).join(', ')],
  ].filter(([, x]) => x)
  const tdv = { ...td, fontSize: 11.5 }
  const receipt = receiptFrom(v.attachments)
  const others = (v.attachments ?? []).filter(a => !a.filePath.startsWith(RECEIPT_PREFIX))
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 860, maxHeight: 'calc(100vh - 32px)', overflow: 'auto', boxShadow: '0 30px 60px -20px rgba(19,46,87,0.45)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', background: P.tealGr, color: '#fff' }}>
          <span style={{ fontWeight: 800, fontSize: 15 }}>{v.voucherNumber}</span><Badge type={v.voucherType} />
          <span style={{ marginLeft: 'auto' }}><HistoryButton voucherId={v.id} light /></span>
          <button type="button" onClick={onClose} style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', color: '#fff', borderRadius: 8, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Close</button>
        </div>
        <div style={{ padding: 18 }}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', marginBottom: 14 }}>
            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px 24px', fontSize: 12 }}>
              {fields.map(([k, x]) => <div key={k}><span style={{ color: P.muted, fontWeight: 700 }}>{k}: </span><span style={{ color: P.navyGr, whiteSpace: 'pre-wrap' }}>{x}</span></div>)}
            </div>
            {receipt && <ReceiptThumb item={receipt} height={200} />}
          </div>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, border: `1px solid ${P.border}`, borderRadius: 8 }}>
            <thead><tr style={{ background: '#F2AC18' }}><th style={th}>Code</th><th style={th}>Account</th><th style={th}>Party</th><th style={th}>Description</th><th style={th}>Debit</th><th style={th}>Credit</th></tr></thead>
            <tbody>
              {v.lines.map(l => (
                <tr key={l.id}>
                  <td style={{ ...tdv, textAlign: 'center' }}>{l.account?.accountCode}</td>
                  <td style={tdv}>{l.account?.accountName}</td>
                  <td style={tdv}>{l.party?.name ?? ''}</td>
                  <td style={{ ...tdv, color: P.muted }}>{l.description ?? ''}</td>
                  <td style={{ ...tdv, textAlign: 'right' }}>{fmt(Number(l.debitPkr) || 0)}</td>
                  <td style={{ ...tdv, textAlign: 'right' }}>{fmt(Number(l.creditPkr) || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {others.length > 0 && (
            <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: P.muted, letterSpacing: '0.06em' }}>ATTACHMENTS</span>
              {others.map(a => (
                <a key={a.id} href={fileHref(a.filePath, { name: a.originalName })} target="_blank" rel="noreferrer"
                  style={{ padding: '3px 10px', borderRadius: 20, background: '#F1F5F9', border: `1px solid ${P.border}`, fontSize: 11.5, color: P.navyGr, textDecoration: 'none' }}>{a.originalName}</a>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
