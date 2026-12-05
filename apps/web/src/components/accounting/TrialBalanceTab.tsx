// @ts-nocheck
'use client'

// Trial Balance.

import { useState, useEffect, useCallback, useMemo } from 'react'
import api from './accApi'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSep, FilterSearch, FilterDate, FilterPills, FilterCount } from '@/components/ui/PageChrome'
import { P, today, yearStart, fmt, makePDF, makeXLSX, ExportBtn, AccHeader } from './shared'
// ══════════════════════════════════════════════════════════════════════════════
// MODULE 5: TRIAL BALANCE
// ══════════════════════════════════════════════════════════════════════════════

export function TBTab() {
  const [asOf, setAsOf]       = useState(today())
  const [from, setFrom]       = useState(yearStart())
  const [hideZero, setHideZero] = useState(true)
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(false)
  const [collapsed, setCollapsed] = useState({})

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/accounting/tb', { params: { as_of: asOf, from, hide_zero: hideZero ? 1 : 0 } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [asOf, from, hideZero])

  useEffect(() => { fetch() }, [fetch])

  const [search, setSearch] = useState('')
  const [l1, setL1] = useState('')
  const [l2, setL2] = useState('')
  const all = data?.rows ?? []
  const q = search.trim().toLowerCase()
  // Filters work on the loaded balance; totals and exports follow what is shown
  const rows = all.filter(r => (!l1 || r.level_1 === l1) && (!l2 || r.level_2 === l2)
    && (!q || r.account_name?.toLowerCase().includes(q) || String(r.account_code ?? '').includes(q)))
  const l1s = [...new Set(all.map(r => r.level_1).filter(Boolean))]
  const l2s = [...new Set(all.filter(r => !l1 || r.level_1 === l1).map(r => r.level_2).filter(Boolean))]
  const toggle = (k) => setCollapsed(p => ({ ...p, [k]: !p[k] }))

  // Group rows by L1, then L2
  const tree = useMemo(() => {
    const g = {}
    for (const r of rows) {
      if (!g[r.level_1]) g[r.level_1] = {}
      if (!g[r.level_1][r.level_2]) g[r.level_1][r.level_2] = []
      g[r.level_1][r.level_2].push(r)
    }
    return g
  }, [rows])

  // One flat list for DataTable: class and group heading rows, the accounts, then each group's subtotal
  const sum = (list, k) => list.reduce((s, r) => s + (r[k] || 0), 0)
  const sums = (list) => Object.fromEntries(['ob', 'act', 'cl'].flatMap(c => [[`${c}_debit`, sum(list, `${c}_debit`)], [`${c}_credit`, sum(list, `${c}_credit`)]]))
  const flat = []
  for (const [k1, l2Map] of Object.entries(tree)) {
    flat.push({ kind: 'l1', key: k1, label: k1 })
    if (collapsed[k1]) continue
    for (const [k2, subRows] of Object.entries(l2Map)) {
      flat.push({ kind: 'l2', key: k1 + k2, label: k2 })
      if (collapsed[k1 + k2]) continue
      for (const r of subRows) flat.push({ kind: 'acc', key: String(r.account_id), ...r })
      flat.push({ kind: 'sub', key: k1 + k2 + '_total', label: `Subtotal: ${k2}`, ...sums(subRows) })
    }
  }

  const cols = ['ob', 'act', 'cl']
  const colLabels = {
    ob: 'Opening', act: 'Activity', cl: 'Closing'
  }

  const doExportPDF = () => {
    if (!rows.length) return
    const pdfCols = [
      { label: 'Code',         width: 20 },
      { label: 'Account Name', width: 54 },
      { label: 'OB Debit',    width: 28, right: true },
      { label: 'OB Credit',   width: 28, right: true },
      { label: 'Activity Dr', width: 28, right: true },
      { label: 'Activity Cr', width: 28, right: true },
      { label: 'Closing Dr',  width: 28, right: true },
      { label: 'Closing Cr',  width: 28, right: true },
    ]
    const body = rows.map(r => [
      r.account_code, r.account_name,
      r.ob_debit  > 0 ? fmt(r.ob_debit)  : '',
      r.ob_credit > 0 ? fmt(r.ob_credit) : '',
      r.act_debit  > 0 ? fmt(r.act_debit)  : '',
      r.act_credit > 0 ? fmt(r.act_credit) : '',
      r.cl_debit  > 0 ? fmt(r.cl_debit)  : '',
      r.cl_credit > 0 ? fmt(r.cl_credit) : '',
    ])
    const footerRow = [
      '', 'TOTAL',
      fmt(rows.reduce((s, r) => s + (r.ob_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.ob_credit || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.act_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.act_credit || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.cl_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.cl_credit || 0), 0)),
    ]
    makePDF({ title: 'Trial Balance', subtitle: `From: ${from}  |  As Of: ${asOf}`, cols: pdfCols, body, footerRow, orientation: 'landscape' })
  }

  const doExportXLSX = () => {
    if (!rows.length) return
    makeXLSX({
      filename: `Trial_Balance_${asOf}.xlsx`,
      sheetName: 'Trial Balance',
      title: 'Trial Balance',
      subtitle: `From: ${from}  |  As Of: ${asOf}`,
      headers: ['Code', 'Account Name', 'OB Debit', 'OB Credit', 'Activity Dr', 'Activity Cr', 'Closing Dr', 'Closing Cr'],
      rows: rows.map(r => [
        r.account_code, r.account_name,
        r.ob_debit  || 0, r.ob_credit || 0,
        r.act_debit || 0, r.act_credit || 0,
        r.cl_debit  || 0, r.cl_credit || 0,
      ]),
      footerRow: [
        '', 'TOTAL',
        rows.reduce((s, r) => s + (r.ob_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.ob_credit || 0), 0),
        rows.reduce((s, r) => s + (r.act_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.act_credit || 0), 0),
        rows.reduce((s, r) => s + (r.cl_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.cl_credit || 0), 0),
      ],
      colWidths: [14, 40, 16, 16, 16, 16, 16, 16],
    })
  }

  return (
    <div>
      <AccHeader title="Trial Balance" note="Debits must equal credits"
        actions={<ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={!rows.length} />} />

      {/* Same teal filter bar as the rest of the CRM */}
      <FilterBar>
        <FilterSearch value={search} onChange={setSearch} placeholder="Account name or code" width={200} />
        <PillSelect value={l1} onChange={v => { setL1(v); setL2('') }} dimValue="" minWidth={150} searchable={false}
          options={[{ value: '', label: 'All classes' }, ...l1s.map(v => ({ value: v, label: v }))]} />
        <PillSelect value={l2} onChange={setL2} dimValue="" minWidth={190} searchable
          options={[{ value: '', label: 'All groups' }, ...l2s.map(v => ({ value: v, label: v }))]} />
        <FilterSep />
        <FilterDate value={from} onChange={setFrom} title="From" />
        <FilterDate value={asOf} onChange={setAsOf} title="As of" />
        <FilterSep />
        <FilterPills value={hideZero ? 'hide' : 'all'} onChange={v => setHideZero(v === 'hide')} options={[['hide', 'Hide zero'], ['all', 'Show all']]} />
        <FilterCount>{rows.length} account{rows.length !== 1 ? 's' : ''}</FilterCount>
      </FilterBar>

      <DataTable id="acc-tb" minWidth={1100} rows={flat} rowKey={r => r.key} loading={loading}
        emptyText={q || l1 || l2 ? 'No account matches these filters.' : 'No balances for this period.'}
        onRowClick={r => (r.kind === 'l1' || r.kind === 'l2') && toggle(r.key)}
        rowStyle={r => r.kind === 'l1' ? { background: '#E3E9F3', fontWeight: 800 } : r.kind === 'l2' ? { background: '#EEF6F7' } : r.kind === 'sub' ? { background: '#FDF6E3' } : { cursor: 'default' }}
        columns={[
          { key: 'account_code', label: 'Code', width: 110, render: r => r.kind === 'acc'
            ? <span style={{ color: P.tealGr, fontWeight: 600 }}>{r.account_code}</span>
            : (r.kind === 'l1' || r.kind === 'l2') ? <span style={{ color: P.tealDk }}>{collapsed[r.key] ? '▶' : '▼'}</span> : '' },
          { key: 'account_name', label: 'Account', width: 260, render: r => r.kind === 'acc' ? r.account_name
            : <span style={{ fontWeight: 800, color: r.kind === 'l2' ? P.tealDk : P.navyGr, paddingLeft: r.kind === 'l2' ? 10 : 0 }}>{r.label}</span> },
          ...cols.flatMap(c => ['debit', 'credit'].map(side => ({
            key: `${c}_${side}`, label: `${colLabels[c]} ${side === 'debit' ? 'Dr' : 'Cr'}`, width: 130, align: 'right',
            render: r => (r.kind === 'acc' || r.kind === 'sub') && r[`${c}_${side}`] > 0
              ? <span style={r.kind === 'sub' ? { fontWeight: 800, color: P.navyGr } : undefined}>{fmt(r[`${c}_${side}`])}</span> : '',
          }))),
        ]}
        footer={data && rows.length > 0 && (
          <tfoot>
            <tr style={{ background: '#E0F2F4' }}>
              <td colSpan={2} style={{ padding: '8px 12px', fontSize: 12, fontWeight: 800, color: P.tealDk, borderTop: `2px solid ${P.tealGr}` }}>TOTAL</td>
              {cols.flatMap(c => ['debit', 'credit'].map(side => (
                <td key={c + side} style={{ padding: '8px 12px', fontSize: 12, fontWeight: 800, color: P.tealDk, textAlign: 'right', borderTop: `2px solid ${P.tealGr}` }}>{fmt(sum(rows, `${c}_${side}`))}</td>
              )))}
            </tr>
          </tfoot>
        )} />
    </div>
  )
}
