// @ts-nocheck
'use client'

// The reports pack (Phase 6): one screen for every report the API sends as a table. Pick the dates, export it,
// and click a figure to open the ledger lines, or the entry, behind it.

import { useState, useEffect } from 'react'
import DataTable from '@/components/ui/DataTable'
import { FilterSep, FilterPills, CARD_LABEL, CARD_VALUE, CARD_NOTE } from '@/components/ui/PageChrome'
import { goAccounting } from '@/lib/accountingNav'
import { P, usePeriod, PeriodPicker, AS_OF_PRESETS, fmt, makePDF, makeXLSX, ExportBtn, FilterBar, FilterLabel, EmptyState } from './shared'
import { get, errText } from './arShared'
import { VoucherView } from './GeneralLedgerTab'
import { buildPdf } from './papers'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'

/** What each report asks for: a period, one date, one date and another to compare it with, or nothing (today). */
const ASKS = {
  'bs-compare': 'compare', 'tb-compare': 'compare', uncleared: 'asOf', 'account-list': 'asOf', 'project-budget': 'asOf',
  'customer-balances': 'today', 'vendor-balances': 'today', 'open-invoices': 'today', 'unpaid-bills': 'today', 'staff-loans': 'today',
}
const WIDTH = { money: 135, date: 100, num: 100, pct: 100 }
const NARROW = { number: 130, currency: 85, code: 115, type: 130, status: 100, cleared: 100, what: 120, method: 110, kind: 100, cnic: 150, month: 130 }
const signed = (v) => (v < -0.004 ? `(${fmt(-v)})` : fmt(Math.abs(v) < 0.005 ? 0 : v))
const isRight = (c) => c.kind === 'money' || c.kind === 'num' || c.kind === 'pct'
const show = (r, c) => {
  const v = r[c.key]
  if (r._kind === 'head') return c.kind ? '' : v ?? ''
  if (c.kind === 'money') return v === undefined && r._kind ? '' : signed(Number(v ?? 0))
  if (c.kind === 'pct') return v === null || v === undefined ? '' : `${Number(v).toFixed(1)}%`
  return v ?? ''
}
const KIND_STYLE = {
  head:  { background: '#E7F0F2', cursor: 'default' },
  total: { cursor: 'default' },
  grand: { background: '#E0F2F4', cursor: 'default' },
}

export function PackReport({ k }) {
  const asks = ASKS[k] ?? 'range'
  const period = usePeriod(asks === 'range' ? 'ytd' : 'today')
  const compare = usePeriod('lastYear')
  const [by, setBy] = useState('month')
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [voucher, setVoucher] = useState(null)
  const menu = useRowMenu()
  const { from, to } = period, cmpAsOf = compare.to

  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    get(`/accounting/reports/pack/${k}`, asks === 'range' ? { from, to, ...(k === 'pnl-months' ? { by } : {}) } : asks === 'compare' ? { asOf: to, cmpAsOf } : asks === 'asOf' ? { asOf: to } : {})
      .then(d => { if (live) setData(d) })
      .catch(e => { if (live) { setData(null); setError(errText(e, 'Could not load the report.')) } })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [k, asks, from, to, cmpAsOf, by])

  const cols = data?.columns ?? [], rows = data?.rows ?? []
  const listed = rows.length > 0 && !rows.some(r => r._kind === 'head')   // a plain list gets a # column; a statement does not
  const yearOf = (d) => `${d.slice(0, 4)}-01-01`
  const openLedger = (r, c) => {
    const end = c?.to ?? to
    goAccounting('gl', JSON.stringify({ accountId: r._account, preset: 'custom', from: c?.from ?? (asks === 'range' ? from : yearOf(end)), to: end }))
  }
  const click = (r) => {
    if (r._voucher) get(`/accounting/vouchers/${r._voucher}`).then(setVoucher).catch(e => setError(errText(e, 'Could not open the entry.')))
    else if (r._account) openLedger(r)
  }

  /** The salary tax certificate of the person on the row, for the tax year the report ends in */
  async function certificate(r) {
    setError('')
    try {
      const c = await get(`/payroll/certificate/${r._person}`, { year: Number(to.slice(0, 4)) + (Number(to.slice(5, 7)) >= 7 ? 1 : 0) })
      const sum = (key) => c.rows.reduce((t, x) => t + x[key], 0)
      await buildPdf({
        title: 'Salary Tax Certificate', number: '', filename: `Salary Tax Certificate ${c.name} ${c.year}`, partyLabel: 'Employee', foot: 'Certificate of collection or deduction of income tax from salary, section 149',
        party: { name: c.name, address: [c.cnic && `CNIC ${c.cnic}`, c.designation].filter(Boolean).join('\n') },
        meta: [['Tax year', String(c.year)], ['Employer', c.company.name], c.company.ntn && ['Employer NTN', c.company.ntn]],
        cols: [{ label: '#', w: 12, center: true }, { label: 'Month' }, { label: 'Taxable salary (PKR)', w: 48, right: true }, { label: 'Income tax deducted (PKR)', w: 52, right: true }],
        rows: c.rows.map((x, i) => [String(i + 1), x.label, fmt(x.taxable), fmt(x.tax)]),
        totals: [['Taxable salary', `PKR ${fmt(sum('taxable'))}`], ['Income tax deducted', `PKR ${fmt(sum('tax'))}`, true]],
      })
    } catch (e) { setError(errText(e, 'The certificate could not be made.')) }
  }

  const kinds = rows.map(r => (r._kind === 'head' ? 'group' : r._kind ? 'total' : null))
  const doPDF = () => makePDF({
    title: data.title, subtitle: data.sub, orientation: cols.length > 6 ? 'landscape' : 'portrait', rowKinds: kinds,
    // Many month columns: smaller words keep each amount on one line
    fontSize: Math.max(5, 7.5 * Math.min(1, 16 / cols.length)),
    cols: cols.map((c, i) => ({ label: c.label, right: isRight(c), width: (WIDTH[c.kind] ?? NARROW[c.key] ?? (i ? 150 : 210)) / 4 })),
    body: rows.map(r => cols.map(c => String(show(r, c)))),
  })
  const doXLSX = () => makeXLSX({
    filename: `${data.title} ${asks === 'range' ? `${from} to ${to}` : to}.xlsx`, sheetName: data.title, title: data.title, subtitle: data.sub, rowKinds: kinds,
    headers: cols.map(c => c.label), rows: rows.map(r => cols.map(c => show(r, c))), moneyCols: cols.flatMap((c, i) => (c.kind === 'money' ? [i] : [])),
    colWidths: cols.map((c, i) => (c.kind ? 17 : i ? 20 : 38)),
  })

  const columns = [
    ...(listed ? [{ key: '#', label: '#', width: 48, resizable: false, render: (r, i) => (r._kind ? '' : i + 1) }] : []),
    ...cols.map((c, i) => ({
      // Under many columns the first one stays in view while the rest scroll (solid row colours, so nothing shows through)
      ...(i === 0 && cols.length > 6 && !listed ? { cellStyle: { position: 'sticky', left: 0, background: 'inherit', zIndex: 1 }, headerStyle: { position: 'sticky', left: 0, background: '#F2AC18', zIndex: 2 } } : {}),
      key: c.key, label: c.label, width: WIDTH[c.kind] ?? NARROW[c.key] ?? (i ? 170 : 260), align: isRight(c) ? 'right' : 'left',
      render: (r) => {
        const text = show(r, c), own = r._account && !r._kind && (c.from || c.to)   // a figure with its own dates opens those dates
        const style = { fontWeight: r._kind ? 800 : 400, color: r._kind === 'head' ? P.tealDk : c.kind === 'money' && Number(r[c.key]) < -0.004 ? '#B91C1C' : r._kind ? P.navyGr : undefined }
        return <span title={c.kind ? undefined : String(text)} style={style} onClick={own ? e => { e.stopPropagation(); openLedger(r, c) } : undefined}>{text}</span>
      },
    })),
  ]
  const minWidth = columns.reduce((s, c) => s + c.width, 0)

  return (
    <div>
      <FilterBar>
        {asks === 'today' ? <FilterLabel>As of today</FilterLabel> : (
          <>
            <FilterLabel>{asks === 'range' ? 'Period' : 'As of'}</FilterLabel>
            <PeriodPicker p={period} {...(asks === 'range' ? {} : { options: AS_OF_PRESETS, single: true })} />
          </>
        )}
        {asks === 'compare' && <><FilterSep /><FilterLabel>Against</FilterLabel><PeriodPicker p={compare} options={AS_OF_PRESETS} single /></>}
        {k === 'pnl-months' && <><FilterSep /><FilterPills value={by} onChange={setBy} options={[['month', 'By month'], ['quarter', 'By quarter']]} /></>}
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doPDF} onXLSX={doXLSX} disabled={!rows.length || loading} /></div>
      </FilterBar>
      {error && <div role="alert" className="mb-2 px-4 py-2 rounded-lg text-xs font-bold" style={{ background: '#FFEBEE', color: P.red, border: '1px solid #FFCDD2' }}>{error}</div>}
      {data?.note && !loading && <div className="mb-2 px-4 py-2 rounded-lg text-xs font-bold" style={{ background: '#FBF0D6', color: '#7A4E00', border: '1px solid #F2D58A' }}>{data.note}</div>}

      {k === 'ratios' ? (
        loading ? <EmptyState msg="Loading…" /> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
            {rows.map(r => (
              <div key={r.ratio} style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.06)', padding: '14px 16px', minWidth: 0 }}>
                <div style={{ ...CARD_LABEL, color: P.navyGr }}>{r.ratio}</div>
                <div style={{ ...CARD_VALUE, color: P.tealDk, ...(r.value === 'Not available' ? { fontSize: 15 } : {}) }}>{r.value}</div>
                <div style={{ ...CARD_NOTE, color: P.navyGr, lineHeight: 1.45 }}>{r.basis}</div>
              </div>
            ))}
          </div>
        )
      ) : !error && (
        <DataTable id={`pack-${k}`} columns={columns} rows={rows} loading={loading} minWidth={minWidth} emptyText="Nothing to show for these dates."
          rowKey={(r, i) => `${i}`} onRowClick={click} stickyHeader onRowContextMenu={(e, r) => { if (r._person) menu.open(e, r) }}
          rowStyle={r => KIND_STYLE[r._kind] ?? (r._voucher || r._account ? undefined : { cursor: 'default' })} />
      )}
      {rows.some(r => r._person) && <p style={{ margin: '8px 0 0', fontSize: 12, color: P.tealDk }}>Right-click a person for their salary tax certificate.</p>}
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[{ label: 'Salary tax certificate', onClick: () => certificate(menu.menu.row) }]} />}
      {voucher && <VoucherView v={voucher} onClose={() => setVoucher(null)} />}
    </div>
  )
}
