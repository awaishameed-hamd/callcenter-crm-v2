// @ts-nocheck
'use client'

// Trial Balance.

import { useState, useEffect, useCallback } from 'react'
import api from './accApi'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSep, FilterSearch, FilterPills, FilterCount, ColumnPicker } from '@/components/ui/PageChrome'
import { P, usePeriod, PeriodPicker, fmt, makePDF, makeXLSX, ExportBtn, AccHeader } from './shared'
import { goAccounting } from '@/lib/accountingNav'
// ══════════════════════════════════════════════════════════════════════════════
// MODULE 5: TRIAL BALANCE
// ══════════════════════════════════════════════════════════════════════════════

export function TBTab() {
  const period = usePeriod('last30')
  const { from, to: asOf } = period
  const [hideZero, setHideZero] = useState(true)
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(false)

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
  // One row per account, its classifications as columns; no heading or subtotal rows (user, 2026-12-11)
  const sum = (list, k) => list.reduce((s, r) => s + (r[k] || 0), 0)
  const cols = ['ob', 'act', 'cl']
  const colLabels = {
    ob: 'Opening', act: 'Activity', cl: 'Closing'
  }
  // Named as on the Classifications screen: Assets is a Main Classification, Current Assets a Sub Classification
  const LEVELS = [['level_1', 'Main Classification'], ['level_2', 'Sub Classification'], ['level_3', 'Notes Classification'], ['level_4', 'Sub Notes Classification']]
  const levelsOf = (r) => LEVELS.map(([k]) => r[k] ?? '')
  // Rows as low as the General Ledger's; the heading and total rows keep their size
  const row = { padding: '4px 10px', fontSize: 11 }
  // Columns picker as on the General Ledger (user, 2026-12-11): the classifications and each Dr/Cr pair; code and account always show
  const OPTIONAL = [...LEVELS.map(([key, label]) => ({ key, label })), ...cols.map(c => ({ key: c, label: colLabels[c] }))]
  const [shown, setShown] = useState(() => { try { return JSON.parse(localStorage.getItem('acc-tb-cols')) ?? OPTIONAL.map(c => c.key) } catch { return OPTIONAL.map(c => c.key) } })
  useEffect(() => { try { localStorage.setItem('acc-tb-cols', JSON.stringify(shown)) } catch { /* storage blocked: not kept */ } }, [shown])
  const levelsShown = LEVELS.filter(([k]) => shown.includes(k))
  const colsShown = cols.filter(c => shown.includes(c))

  const doExportPDF = () => {
    if (!rows.length) return
    const pdfCols = [
      { label: 'Code',         width: 18 },
      { label: 'Account Name', width: 44 },
      ...LEVELS.map(([, label], i) => ({ label, width: [22, 24, 27, 26][i] })),
      { label: 'OB Debit',    width: 19, right: true },
      { label: 'OB Credit',   width: 19, right: true },
      { label: 'Activity Dr', width: 19, right: true },
      { label: 'Activity Cr', width: 19, right: true },
      { label: 'Closing Dr',  width: 19, right: true },
      { label: 'Closing Cr',  width: 19, right: true },
    ]
    const body = rows.map(r => [
      r.account_code, r.account_name, ...levelsOf(r),
      r.ob_debit  > 0 ? fmt(r.ob_debit)  : '',
      r.ob_credit > 0 ? fmt(r.ob_credit) : '',
      r.act_debit  > 0 ? fmt(r.act_debit)  : '',
      r.act_credit > 0 ? fmt(r.act_credit) : '',
      r.cl_debit  > 0 ? fmt(r.cl_debit)  : '',
      r.cl_credit > 0 ? fmt(r.cl_credit) : '',
    ])
    const footerRow = [
      '', 'TOTAL', '', '', '', '',
      fmt(rows.reduce((s, r) => s + (r.ob_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.ob_credit || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.act_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.act_credit || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.cl_debit  || 0), 0)),
      fmt(rows.reduce((s, r) => s + (r.cl_credit || 0), 0)),
    ]
    makePDF({ title: 'Trial Balance', subtitle: `From: ${from}  |  As Of: ${asOf}`, cols: pdfCols, body, footerRow, orientation: 'landscape', fontSize: 6.5 })
  }

  const doExportXLSX = () => {
    if (!rows.length) return
    makeXLSX({
      filename: `Trial_Balance_${asOf}.xlsx`,
      sheetName: 'Trial Balance',
      title: 'Trial Balance',
      subtitle: `From: ${from}  |  As Of: ${asOf}`,
      headers: ['Code', 'Account Name', ...LEVELS.map(([, label]) => label), 'OB Debit', 'OB Credit', 'Activity Dr', 'Activity Cr', 'Closing Dr', 'Closing Cr'],
      rows: rows.map(r => [
        r.account_code, r.account_name, ...levelsOf(r),
        r.ob_debit  || 0, r.ob_credit || 0,
        r.act_debit || 0, r.act_credit || 0,
        r.cl_debit  || 0, r.cl_credit || 0,
      ]),
      footerRow: [
        '', 'TOTAL', '', '', '', '',
        rows.reduce((s, r) => s + (r.ob_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.ob_credit || 0), 0),
        rows.reduce((s, r) => s + (r.act_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.act_credit || 0), 0),
        rows.reduce((s, r) => s + (r.cl_debit  || 0), 0),
        rows.reduce((s, r) => s + (r.cl_credit || 0), 0),
      ],
      colWidths: [14, 40, 20, 22, 24, 24, 16, 16, 16, 16, 16, 16],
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
          options={[{ value: '', label: 'All main classifications' }, ...l1s.map(v => ({ value: v, label: v }))]} />
        <PillSelect value={l2} onChange={setL2} dimValue="" minWidth={190} searchable
          options={[{ value: '', label: 'All sub classifications' }, ...l2s.map(v => ({ value: v, label: v }))]} />
        <FilterSep />
        <PeriodPicker p={period} />
        <FilterSep />
        <FilterPills value={hideZero ? 'hide' : 'all'} onChange={v => setHideZero(v === 'hide')} options={[['hide', 'Hide zero'], ['all', 'Show all']]} />
        <ColumnPicker columns={OPTIONAL} visible={shown} onChange={setShown} />
        <FilterCount>{rows.length} account{rows.length !== 1 ? 's' : ''}</FilterCount>
      </FilterBar>

      <DataTable id="acc-tb-3" minWidth={330 + levelsShown.length * 178 + colsShown.length * 240} rows={rows} rowKey={r => String(r.account_id)} loading={loading}
        emptyText={q || l1 || l2 ? 'No account matches these filters.' : 'No balances for this period.'}
        // A click opens the account's General Ledger for the same period (user, 2026-12-11)
        onRowClick={r => goAccounting('gl', JSON.stringify({ accountId: r.account_id, preset: period.preset, from, to: asOf }))}
        columns={[
          { key: 'account_code', label: 'Code', width: 100, cellStyle: { ...row, color: P.tealGr, fontWeight: 600 } },
          { key: 'account_name', label: 'Account', width: 230, cellStyle: row },
          ...levelsShown.map(([key, label]) => ({ key, label, width: { level_1: 160, level_2: 165, level_3: 185, level_4: 200 }[key], cellStyle: { ...row, color: P.muted } })),
          ...colsShown.flatMap(c => ['debit', 'credit'].map(side => ({
            key: `${c}_${side}`, label: `${colLabels[c]} ${side === 'debit' ? 'Dr' : 'Cr'}`, width: 120, align: 'right', cellStyle: row,
            render: r => (r[`${c}_${side}`] > 0 ? fmt(r[`${c}_${side}`]) : ''),
          }))),
        ]}
        footer={data && rows.length > 0 && (
          <tfoot>
            <tr style={{ background: '#E0F2F4' }}>
              <td colSpan={2 + levelsShown.length} style={{ padding: '8px 12px', fontSize: 12, fontWeight: 800, color: P.tealDk, borderTop: `2px solid ${P.tealGr}` }}>TOTAL</td>
              {colsShown.flatMap(c => ['debit', 'credit'].map(side => (
                <td key={c + side} style={{ padding: '8px 12px', fontSize: 12, fontWeight: 800, color: P.tealDk, textAlign: 'right', borderTop: `2px solid ${P.tealGr}` }}>{fmt(sum(rows, `${c}_${side}`))}</td>
              )))}
            </tr>
          </tfoot>
        )} />
    </div>
  )
}
