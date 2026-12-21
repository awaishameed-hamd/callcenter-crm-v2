// @ts-nocheck
'use client'

// Reports: Profit & Loss, Balance Sheet, Cash Flow, Profit & Loss by segment, and AR and AP Ageing.

import { useState, useEffect, useCallback } from 'react'
import api from './accApi'
import { FilterSep, FilterPills } from '@/components/ui/PageChrome'
import { P, usePeriod, PeriodPicker, COMPARE_PRESETS, AS_OF_PRESETS, pkr, fmt, makePDF, makeXLSX, ExportBtn, FilterBar, FilterLabel, EmptyState, Th, Td, THEAD_STYLE } from './shared'
import { Hero } from './scenes'
import { get, errText } from './arShared'
import { goAccounting } from '@/lib/accountingNav'
// ══════════════════════════════════════════════════════════════════════════════
// MODULE 6: REPORTS
// ══════════════════════════════════════════════════════════════════════════════

// Gold heading row and teal total row, matching DataTable across the CRM
const GOLD_HEAD = { background: '#F2AC18', color: '#1a1a1a', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', padding: '4px 24px', whiteSpace: 'nowrap' }
const TOTAL_ROW = { background: '#E0F2F4', color: P.tealDk, fontSize: 12, fontWeight: 800, padding: '5px 24px', borderTop: `2px solid ${P.tealGr}` }

function PnLReport() {
  const period = usePeriod('last30')
  const { from, to } = period
  const compare = usePeriod('none', [from, to])
  const { from: cmpFrom, to: cmpTo } = compare
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/accounting/reports/pnl', { params: { from, to, cmp_from: cmpFrom, cmp_to: cmpTo } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [from, to, cmpFrom, cmpTo])

  useEffect(() => { fetch() }, [fetch])

  const cur = data?.current
  const cmp = data?.compare

  const Section = ({ title, items, normalBalance, cmpItems }) => {
    const total = items?.reduce((s, r) => s + (r.normal_balance === normalBalance
      ? (normalBalance === 'credit' ? r.total_credit - r.total_debit : r.total_debit - r.total_credit) : 0), 0) ?? 0
    return (
      <div>
        <div className="px-4 py-1" style={{ background: P.tealDk + '18' }}>
          <span className="text-xs font-black" style={{ color: P.tealDk, fontFamily: "'Aptos', sans-serif" }}>{title}</span>
        </div>
        {(items ?? []).map((r, i) => {
          const val = r.normal_balance === 'credit'
            ? (r.total_credit - r.total_debit)
            : r.total_debit - r.total_credit
          const cmpRow = cmpItems?.find(x => x.id === r.id)
          const cmpVal = cmpRow
            ? (r.normal_balance === 'credit' ? cmpRow.total_credit - cmpRow.total_debit : cmpRow.total_debit - cmpRow.total_credit)
            : null
          return (
            <div key={r.id} className={`flex items-center px-6 py-0.5 border-b ${i % 2 === 0 ? 'bg-white' : 'bg-gray-50/30'}`} style={{ borderColor: P.border + '60' }}>
              <span className="flex-1 text-xs" style={{ color: P.text }}>{r.account_name}</span>
              <span className="text-xs font-bold w-48 text-right" style={{ color: P.navyGr }}>{fmt(val)}</span>
              {cmp && <span className="text-xs w-48 text-right" style={{ color: P.muted }}>{fmt(cmpVal ?? 0)}</span>}
            </div>
          )
        })}
        <div className="flex items-center px-6 py-1" style={{ background: P.gold + '18' }}>
          <span className="flex-1 text-xs font-black" style={{ color: P.navyGr }}>Total {title}</span>
          <span className="text-xs font-black w-48 text-right" style={{ color: P.navyGr }}>{fmt(total)}</span>
          {cmp && <span className="text-xs w-48 text-right" style={{ color: P.muted }}></span>}
        </div>
      </div>
    )
  }

  const doExportPDF = () => {
    if (!cur) return
    const hasCmp = !!cmp
    const cols = [
      { label: 'Account',  width: hasCmp ? 95 : 130 },
      { label: `${cur.from} → ${cur.to}`, width: 38, right: true },
      ...(hasCmp ? [{ label: `${cmp.from} → ${cmp.to}`, width: 38, right: true }] : []),
    ]
    const valOf = (r) => r.normal_balance === 'credit' ? r.total_credit - r.total_debit : r.total_debit - r.total_credit
    const cmpValOf = (r, cmpArr) => { const x = cmpArr?.find(c => c.id === r.id); return x ? valOf(x) : null }
    const body = []
    // Revenue
    body.push(['▌ REVENUE', '', ...(hasCmp ? [''] : [])])
    for (const r of cur.revenue ?? []) {
      const cv = cmpValOf(r, cmp?.revenue)
      body.push([r.account_name, fmt(valOf(r)), ...(hasCmp ? [fmt(cv ?? 0)] : [])])
    }
    const totRev = (cur.revenue ?? []).reduce((s, r) => s + valOf(r), 0)
    body.push(['Total Revenue', fmt(totRev), ...(hasCmp ? [''] : [])])
    body.push(['', '', ...(hasCmp ? [''] : [])])
    // Expenses
    body.push(['▌ EXPENSES', '', ...(hasCmp ? [''] : [])])
    for (const r of cur.expenses ?? []) {
      const cv = cmpValOf(r, cmp?.expenses)
      body.push([r.account_name, fmt(valOf(r)), ...(hasCmp ? [fmt(cv ?? 0)] : [])])
    }
    const totExp = (cur.expenses ?? []).reduce((s, r) => s + valOf(r), 0)
    body.push(['Total Expenses', fmt(totExp), ...(hasCmp ? [''] : [])])
    const footerRow = [
      'NET PROFIT / (LOSS)',
      fmt(cur.net_profit),
      ...(hasCmp ? [fmt(cmp.net_profit)] : []),
    ]
    makePDF({ title: 'Profit & Loss Statement', subtitle: `Period: ${from} → ${to}`, cols, body, footerRow, orientation: 'portrait' })
  }

  const doExportXLSX = () => {
    if (!cur) return
    const hasCmp = !!cmp
    const valOf = (r) => r.normal_balance === 'credit' ? r.total_credit - r.total_debit : r.total_debit - r.total_credit
    const rows = []
    rows.push(['REVENUE', '', ...(hasCmp ? [''] : [])])
    for (const r of cur.revenue ?? []) {
      const x = cmp?.revenue?.find(c => c.id === r.id)
      rows.push([r.account_name, valOf(r), ...(hasCmp ? [x ? valOf(x) : ''] : [])])
    }
    rows.push(['Total Revenue', (cur.revenue ?? []).reduce((s, r) => s + valOf(r), 0), ...(hasCmp ? [''] : [])])
    rows.push(['', '', ...(hasCmp ? [''] : [])])
    rows.push(['EXPENSES', '', ...(hasCmp ? [''] : [])])
    for (const r of cur.expenses ?? []) {
      const x = cmp?.expenses?.find(c => c.id === r.id)
      rows.push([r.account_name, valOf(r), ...(hasCmp ? [x ? valOf(x) : ''] : [])])
    }
    rows.push(['Total Expenses', (cur.expenses ?? []).reduce((s, r) => s + valOf(r), 0), ...(hasCmp ? [''] : [])])
    rows.push(['', '', ...(hasCmp ? [''] : [])])
    rows.push(['NET PROFIT / (LOSS)', cur.net_profit, ...(hasCmp ? [cmp.net_profit] : [])])
    makeXLSX({
      filename: `Profit and Loss ${from} to ${to}.xlsx`,
      sheetName: 'P&L',
      title: 'Profit & Loss Statement',
      subtitle: `Period: ${from} → ${to}`,
      headers: ['Account', `${from} → ${to}`, ...(hasCmp ? [`${cmpFrom} → ${cmpTo}`] : [])],
      rows,
      colWidths: [40, 18, ...(hasCmp ? [18] : [])],
    })
  }

  return (
    <div>
      <FilterBar>
        <FilterLabel>Period</FilterLabel>
        <PeriodPicker p={period} />
        <FilterSep />
        <FilterLabel>Compare</FilterLabel>
        <PeriodPicker p={compare} options={COMPARE_PRESETS} />
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={!cur} /></div>
      </FilterBar>

      <div className="bg-white rounded-xl border shadow-sm overflow-hidden" style={{ borderColor: P.border }}>
        {/* Header */}
        <div className="px-6 flex items-center" style={GOLD_HEAD}>
          <span className="flex-1">Account</span>
          <span className="w-48 text-right">{cur?.from} to {cur?.to}</span>
          {cmp && <span className="w-48 text-right" style={{ opacity: 0.7 }}>{cmp.from} to {cmp.to}</span>}
        </div>

        {loading ? <EmptyState msg="Loading…" /> : cur && (
          <>
            <Section title="Revenue" items={cur.revenue} normalBalance="credit" cmpItems={cmp?.revenue} />
            <Section title="Expenses" items={cur.expenses} normalBalance="debit" cmpItems={cmp?.expenses} />

            {/* Net Profit */}
            <div className="px-6 flex items-center" style={TOTAL_ROW}>
              <span className="flex-1">NET PROFIT / (LOSS)</span>
              <span className="w-48 text-right" style={{ color: cur.net_profit >= 0 ? '#15803D' : '#B91C1C' }}>{pkr(cur.net_profit)}</span>
              {cmp && <span className="w-48 text-right" style={{ color: cmp.net_profit >= 0 ? '#15803D' : '#B91C1C', opacity: 0.7 }}>{pkr(cmp.net_profit)}</span>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function BalanceSheetReport() {
  const period = usePeriod('today')
  const asOf = period.to
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/accounting/reports/balance-sheet', { params: { as_of: asOf } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [asOf])

  useEffect(() => { fetch() }, [fetch])

  const Section = ({ title, items, color }) => {
    const grouped = {}
    for (const r of (items ?? [])) {
      if (!grouped[r.level_2]) grouped[r.level_2] = []
      grouped[r.level_2].push(r)
    }
    return (
      <div>
        <div className="px-4 py-1" style={{ background: color + '14', borderLeft: `4px solid ${color}` }}>
          <span className="font-black text-xs" style={{ color, letterSpacing: '0.04em' }}>{title.toUpperCase()}</span>
        </div>
        {Object.entries(grouped).map(([l2, rows]) => (
          <div key={l2}>
            <div className="px-6 py-0.5" style={{ background: color + '18' }}>
              <span className="text-xs font-bold" style={{ color }}>{l2}</span>
            </div>
            {rows.map((r, i) => (
              <div key={r.id} className={`flex items-center px-8 py-0.5 border-b ${i % 2 === 0 ? 'bg-white' : 'bg-gray-50/30'}`} style={{ borderColor: P.border + '60' }}>
                <span className="text-xs flex-1" style={{ color: P.text }}>{r.account_name}</span>
                {r.level_4 && <span className="text-xs mr-3 px-2 py-0.5 rounded" style={{ background: P.gold + '20', color: P.gold }}>{r.level_4}</span>}
                <span className="text-xs font-bold w-32 text-right" style={{ color: r.balance >= 0 ? P.navyGr : P.red }}>
                  {r.balance < 0 ? '(' : ''}{fmt(Math.abs(r.balance))}{r.balance < 0 ? ')' : ''}
                </span>
              </div>
            ))}
            <div className="flex items-center px-6 py-1 border-b" style={{ background: P.border + '30', borderColor: P.border }}>
              <span className="flex-1 text-xs font-black" style={{ color }}>Total {l2}</span>
              <span className="font-black text-xs w-32 text-right" style={{ color }}>
                {fmt(rows.reduce((s, r) => s + r.balance, 0))}
              </span>
            </div>
          </div>
        ))}
        <div className="flex items-center px-4 py-1" style={{ background: P.gold + '18' }}>
          <span className="flex-1 text-xs font-black" style={{ color: P.navyGr }}>TOTAL {title.toUpperCase()}</span>
          <span className="font-black text-sm w-32 text-right" style={{ color: P.navyGr }}>
            {fmt((items ?? []).reduce((s, r) => s + r.balance, 0))}
          </span>
        </div>
      </div>
    )
  }

  const doExportPDF = () => {
    if (!data) return
    const cols = [
      { label: 'Account',          width: 120 },
      { label: 'Asset Class (L4)', width: 30 },
      { label: 'Balance (PKR)',    width: 38, right: true },
    ]
    const body = []
    const addSection = (title, items) => {
      if (!items?.length) return
      body.push([title, '', ''])
      const grouped = {}
      for (const r of items) { if (!grouped[r.level_2]) grouped[r.level_2] = []; grouped[r.level_2].push(r) }
      for (const [l2, rows] of Object.entries(grouped)) {
        body.push([`  ${l2}`, '', ''])
        for (const r of rows) {
          body.push([`    ${r.account_name}`, r.level_4 ?? '', fmt(r.balance)])
        }
        body.push([`  Total ${l2}`, '', fmt(rows.reduce((s, r) => s + r.balance, 0))])
      }
      body.push([`TOTAL ${title.toUpperCase()}`, '', fmt((items ?? []).reduce((s, r) => s + r.balance, 0))])
      body.push(['', '', ''])
    }
    addSection('Assets', data.assets)
    addSection('Liabilities', data.liabilities)
    addSection('Equity', data.equity)
    const footerRow = ['TOTAL LIABILITIES & EQUITY', '', fmt(data.total_liabilities + data.total_equity)]
    makePDF({ title: 'Balance Sheet', subtitle: `As Of: ${asOf}`, cols, body, footerRow, orientation: 'portrait' })
  }

  const doExportXLSX = () => {
    if (!data) return
    const rows = []
    const addSection = (title, items) => {
      if (!items?.length) return
      rows.push([title, '', ''])
      const grouped = {}
      for (const r of items) { if (!grouped[r.level_2]) grouped[r.level_2] = []; grouped[r.level_2].push(r) }
      for (const [l2, rr] of Object.entries(grouped)) {
        rows.push([`  ${l2}`, '', ''])
        for (const r of rr) rows.push([`    ${r.account_name}`, r.level_4 ?? '', r.balance])
        rows.push([`  Total ${l2}`, '', rr.reduce((s, r) => s + r.balance, 0)])
      }
      rows.push([`TOTAL ${title.toUpperCase()}`, '', (items ?? []).reduce((s, r) => s + r.balance, 0)])
      rows.push(['', '', ''])
    }
    addSection('Assets', data.assets)
    addSection('Liabilities', data.liabilities)
    addSection('Equity', data.equity)
    rows.push(['TOTAL LIABILITIES & EQUITY', '', data.total_liabilities + data.total_equity])
    makeXLSX({
      filename: `Balance_Sheet_${asOf}.xlsx`,
      sheetName: 'Balance Sheet',
      title: 'Balance Sheet',
      subtitle: `As Of: ${asOf}`,
      headers: ['Account', 'Asset Class (L4)', 'Balance (PKR)'],
      rows,
      colWidths: [50, 22, 18],
    })
  }

  return (
    <div>
      <FilterBar>
        <FilterLabel>As of</FilterLabel>
        <PeriodPicker p={period} options={AS_OF_PRESETS} single />
        {data && (
          <span className={`text-xs font-bold ml-2 px-3 py-1 rounded-lg ${data.balanced ? 'text-green-200' : 'text-red-300'}`}>
            {data.balanced ? '✓ Balanced' : '✕ Not Balanced'}
          </span>
        )}
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={!data} /></div>
      </FilterBar>

      <div className="bg-white rounded-xl border shadow-sm overflow-hidden" style={{ borderColor: P.border }}>
        <div className="flex items-center" style={GOLD_HEAD}>
          <span className="flex-1">Account</span>
          <span className="w-32 text-right">Balance</span>
        </div>
        {loading ? <EmptyState msg="Loading…" /> : data && (
          <>
            <Section title="Assets" items={data.assets} color={P.tealGr} />
            <Section title="Liabilities" items={data.liabilities} color={P.red} />
            <Section title="Equity" items={data.equity} color={P.navyGr} />
            <div className="flex items-center" style={TOTAL_ROW}>
              <span className="flex-1">TOTAL LIABILITIES & EQUITY</span>
              <span>{pkr(data.total_liabilities + data.total_equity)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Receivables or payables ageing, by days past the due date (amounts in PKR)
function Ageing({ side }) {
  const isAp = side === 'ap'
  const doc = isAp ? 'Bill' : 'Invoice', who = isAp ? 'Vendor' : 'Customer'
  const title = isAp ? 'Accounts Payable Ageing' : 'Accounts Receivable Ageing'
  const period = usePeriod('today')
  const asOf = period.to
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get(`/accounting/reports/${side}-ageing`, { params: { as_of: asOf } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [asOf, side])

  useEffect(() => { fetch() }, [fetch])

  const rows   = data?.rows ?? []
  const buckets = ['current', '1-30', '31-60', '61-90', '91+']

  const doExportPDF = () => {
    const cols = [
      { label: `${doc} #`,    width: 25, bold: true },
      { label: who,           width: 45 },
      { label: 'Date',        width: 20 },
      { label: 'Due',         width: 20 },
      { label: 'Total',       width: 28, right: true },
      { label: 'Outstanding', width: 28, right: true },
      { label: 'Bucket',      width: 20 },
      { label: 'Days Overdue', width: 22, right: true },
    ]
    const body = rows.map(r => [
      r.voucher_number, r.party ?? '', r.date, r.due_date ?? '',
      fmt(r.total), fmt(r.outstanding), r.bucket, String(r.days_overdue),
    ])
    const footerRow = ['', 'TOTAL', '', '', '', fmt(rows.reduce((s, r) => s + r.outstanding, 0)), '', '']
    makePDF({ title, subtitle: `As Of: ${asOf}`, cols, body, footerRow, orientation: 'landscape' })
  }

  const doExportXLSX = () => {
    makeXLSX({
      filename: `${side.toUpperCase()}_Ageing_${asOf}.xlsx`,
      sheetName: `${side.toUpperCase()} Ageing`,
      title,
      subtitle: `As Of: ${asOf}`,
      headers: [`${doc} #`, who, 'Date', 'Due', 'Total', 'Outstanding', 'Bucket', 'Days Overdue'],
      rows: rows.map(r => [r.voucher_number, r.party ?? '', r.date, r.due_date ?? '', r.total, r.outstanding, r.bucket, r.days_overdue]),
      footerRow: ['', 'TOTAL', '', '', '', rows.reduce((s, r) => s + r.outstanding, 0), '', ''],
      colWidths: [16, 30, 12, 12, 16, 16, 12, 12], moneyCols: [4, 5],
    })
  }

  return (
    <div>
      <FilterBar>
        <FilterLabel>As of</FilterLabel>
        <PeriodPicker p={period} options={AS_OF_PRESETS} single />
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={!rows.length} /></div>
      </FilterBar>

      {/* Bucket summary */}
      <div className="grid grid-cols-5 gap-2 mb-2">
        {buckets.map(b => {
          const total = rows.filter(r => r.bucket === b).reduce((s, r) => s + r.outstanding, 0)
          const color = b === 'current' ? P.tealGr : b === '1-30' ? P.amber : P.red
          return (
            <div key={b} className="bg-white rounded-xl border px-3 py-1.5 text-center shadow-sm" style={{ borderColor: P.border, borderTop: `3px solid ${color}` }}>
              <div className="text-xs font-bold mb-1" style={{ color }}>{b === 'current' ? 'Current' : b + ' days'}</div>
              <div className="text-sm font-black" style={{ color: P.navyGr }}>{pkr(total)}</div>
            </div>
          )
        })}
      </div>

      <div className="bg-white rounded-xl border shadow-sm overflow-hidden" style={{ borderColor: P.border }}>
        <table className="w-full text-xs">
          <thead>
            <tr style={THEAD_STYLE}>
              <Th>{doc} #</Th><Th>{who}</Th><Th>Date</Th><Th>Due</Th><Th right>Total</Th><Th right>Outstanding</Th><Th>Bucket</Th><Th right>Days Overdue</Th>
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={8}><EmptyState msg="Loading…" /></td></tr>
            : rows.length === 0 ? <tr><td colSpan={8}><EmptyState msg={`No outstanding ${doc.toLowerCase()}s.`} /></td></tr>
            : rows.map((r, i) => (
              <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50/30'}>
                <Td mono bold>{r.voucher_number}</Td>
                <Td>{r.party ?? ''}</Td>
                <Td>{r.date}</Td>
                <Td muted>{r.due_date ?? ''}</Td>
                <Td right>{fmt(r.total)}</Td>
                <Td right bold><span style={{ color: P.red }}>{fmt(r.outstanding)}</span></Td>
                <Td>
                  <span className="px-2 py-0.5 rounded text-xs font-bold"
                    style={{ background: r.bucket === 'current' ? P.tealGr + '20' : P.red + '20', color: r.bucket === 'current' ? P.tealGr : P.red }}>
                    {r.bucket}
                  </span>
                </Td>
                <Td right muted>{r.days_overdue}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function CashFlowReport() {
  const period = usePeriod('last30')
  const { from, to } = period
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/accounting/reports/cash-flow', { params: { from, to } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [from, to])

  useEffect(() => { fetch() }, [fetch])

  const op = data?.operating

  const doExportPDF = () => {
    if (!op) return
    const cols = [
      { label: 'Description', width: 120 },
      { label: 'Amount (PKR)', width: 48, right: true },
    ]
    const items = [
      ['Net Profit / (Loss)',                            op.net_profit],
      ['Add: Depreciation & Amortization (non-cash)',   op.depreciation],
      ['Change in Accounts Receivable',                 op.ar_change],
      ['Change in Accounts Payable',                    op.ap_change],
      ['Net Cash from Operating Activities',            op.total],
    ]
    const body = items.map(([label, val]) => [label, fmt(val)])
    const footerRow = ['NET CHANGE IN CASH', fmt(op.total)]
    makePDF({ title: 'Cash Flow Statement', subtitle: `Period: ${from} → ${to}`, cols, body, footerRow, orientation: 'portrait' })
  }

  const doExportXLSX = () => {
    if (!op) return
    makeXLSX({
      filename: `Cash_Flow_${from}_to_${to}.xlsx`,
      sheetName: 'Cash Flow',
      title: 'Cash Flow Statement',
      subtitle: `Period: ${from} → ${to}`,
      headers: ['Description', 'Amount (PKR)'],
      rows: [
        ['Net Profit / (Loss)',                           op.net_profit],
        ['Add: Depreciation & Amortization (non-cash)',  op.depreciation],
        ['Change in Accounts Receivable',                op.ar_change],
        ['Change in Accounts Payable',                   op.ap_change],
        ['Net Cash from Operating Activities',           op.total],
      ],
      footerRow: ['NET CHANGE IN CASH', op.total],
      colWidths: [50, 18],
    })
  }

  return (
    <div>
      <FilterBar>
        <FilterLabel>Period</FilterLabel>
        <PeriodPicker p={period} />
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={!op} /></div>
      </FilterBar>

      <div className="bg-white rounded-xl border shadow-sm overflow-hidden" style={{ borderColor: P.border }}>
        {loading ? <EmptyState msg="Loading…" /> : op && (
          <>
            <div className="flex items-center" style={GOLD_HEAD}>
              <span className="flex-1">A. Cash from operating activities</span>
              <span>Amount</span>
            </div>
            {[
              ['Net Profit / (Loss)', op.net_profit, op.net_profit >= 0 ? P.tealGr : P.red],
              ['Add: Depreciation & Amortization (non-cash)', op.depreciation, P.muted],
              ['Change in Accounts Receivable', op.ar_change, op.ar_change >= 0 ? P.tealGr : P.red],
              ['Change in Accounts Payable', op.ap_change, op.ap_change >= 0 ? P.tealGr : P.red],
            ].map(([label, val, color], i) => (
              <div key={label} className={`flex items-center px-6 py-0.5 border-b ${i % 2 === 0 ? 'bg-white' : 'bg-gray-50/30'}`} style={{ borderColor: P.border + '60' }}>
                <span className="flex-1 text-xs" style={{ color: P.text }}>{label}</span>
                <span className="text-xs font-bold" style={{ color }}>{val >= 0 ? '' : '('}{fmt(Math.abs(val))}{val < 0 ? ')' : ''}</span>
              </div>
            ))}
            <div className="flex items-center" style={TOTAL_ROW}>
              <span className="flex-1">NET CASH FROM OPERATING ACTIVITIES</span>
              <span style={{ color: op.total >= 0 ? '#15803D' : '#B91C1C' }}>{pkr(op.total)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Profit & Loss by segment (user, 2026-12-17) ─────────────────────────────────
// QuickBooks' P&L by Class / Location: Summary is a row per cost centre (project, location, service, customer or
// vendor) with its income, expenses and net; By account splits every income and expense account across them.
// A click on a row or an amount opens the General Ledger of those lines.
const SEGMENTS = {
  cc:      { by: 'costCentre', label: 'Cost Centre' },
  project: { by: 'project',    label: 'Project' },
  loc:     { by: 'location',   label: 'Location' },
  service: { by: 'service',    label: 'Service' },
  party:   { by: 'party',      label: 'Customer / Vendor' },
}
const signed = (v) => (v < 0 ? `(${fmt(-v)})` : fmt(v))
const cellAmt = (v) => signed(Math.abs(v) < 0.005 ? 0 : v)   // empty cells show 0.00 (user, 2026-12-17)
const segTh = { padding: '6px 12px', fontSize: 11, fontWeight: 700, color: '#1a1a1a', fontFamily: "'Aptos', sans-serif", letterSpacing: '0.07em', textTransform: 'uppercase', textAlign: 'center', whiteSpace: 'nowrap' }
const segTd = { padding: '4px 12px', fontSize: 11.5, fontFamily: "'Aptos', sans-serif", color: '#1a1a1a', borderBottom: `1px solid ${P.border}50`, whiteSpace: 'nowrap' }

function SegmentReport({ by, label }) {
  const period = usePeriod('ytd')
  const { from, to } = period
  const [view, setView] = useState('summary')
  const [data, setData] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    setLoading(true); setError('')
    get('/accounting/reports/by-segment', { by, from, to })
      .then(setData).catch(e => { setError(errText(e, 'Could not load the report.')); setData(null) }).finally(() => setLoading(false))
  }, [by, from, to])

  const segs = data?.segments ?? [], rows = data?.rows ?? []
  const income = rows.filter(r => r.type === 'revenue'), expenses = rows.filter(r => r.type === 'expense')
  const colSum = (list, i) => list.reduce((s, r) => s + r.values[i], 0)
  const sumTotal = (list) => list.reduce((s, r) => s + r.total, 0)
  const summary = segs.map((s, i) => { const inc = colSum(income, i), exp = colSum(expenses, i); return { ...s, income: inc, expenses: exp, net: inc - exp } })
  const tot = { income: sumTotal(income), expenses: sumTotal(expenses) }
  tot.net = tot.income - tot.expenses
  const title = `Profit & Loss by ${label}`
  const sub = `Period: ${from} to ${to}`
  const open = (seg, accountId = '') => goAccounting('gl', JSON.stringify({ accountId, preset: 'custom', from, to, seg: { by, key: seg.key, label: `${label}: ${seg.name}` } }))
  const hover = { onMouseEnter: e => { e.currentTarget.style.background = P.tealGr + '10' }, onMouseLeave: e => { e.currentTarget.style.background = '' } }

  // Exports follow the view on screen
  const summaryRows = () => summary.map(s => [s.name, signed(s.income), signed(s.expenses), signed(s.net)])
  const accountRows = () => [
    ['INCOME', ...segs.map(() => ''), ''],
    ...income.map(r => [r.accountName, ...r.values.map(cellAmt), signed(r.total)]),
    ['Total income', ...segs.map((_, i) => signed(colSum(income, i))), signed(tot.income)],
    ['EXPENSES', ...segs.map(() => ''), ''],
    ...expenses.map(r => [r.accountName, ...r.values.map(cellAmt), signed(r.total)]),
    ['Total expenses', ...segs.map((_, i) => signed(colSum(expenses, i))), signed(tot.expenses)],
  ]
  const accountKinds = () => ['group', ...income.map(() => null), 'total', 'group', ...expenses.map(() => null), 'total']
  const netRow = () => view === 'summary' ? ['Total', signed(tot.income), signed(tot.expenses), signed(tot.net)] : ['Net profit', ...summary.map(s => signed(s.net)), signed(tot.net)]
  const headers = () => view === 'summary' ? [label, 'Income', 'Expenses', 'Net profit'] : ['Account', ...segs.map(s => s.name), 'Total']
  const doPDF = () => {
    const h = headers(), rest = (277 - 70) / (h.length - 1)
    makePDF({ title, subtitle: sub, orientation: view === 'summary' ? 'portrait' : 'landscape', body: view === 'summary' ? summaryRows() : accountRows(), rowKinds: view === 'summary' ? null : accountKinds(),
      cols: h.map((l, i) => (i === 0 ? { label: l, width: view === 'summary' ? 90 : 70 } : { label: l, width: view === 'summary' ? 32 : rest, right: true })), footerRow: netRow() })
  }
  const doXLSX = () => makeXLSX({ filename: `Profit and Loss by ${by} ${from} to ${to}.xlsx`, sheetName: `By ${label}`.slice(0, 31).replace('/', ' '), title, subtitle: sub,
    headers: headers(), rows: view === 'summary' ? summaryRows() : accountRows(), rowKinds: view === 'summary' ? null : accountKinds(), footerRow: netRow(), colWidths: headers().map((_, i) => (i ? 18 : 36)) })

  const empty = !loading && !error && !rows.length
  return (
    <div>
      <FilterBar>
        <FilterLabel>Period</FilterLabel>
        <PeriodPicker p={period} />
        <FilterSep />
        <FilterPills value={view} onChange={setView} options={[['summary', 'Summary'], ['accounts', 'By account']]} />
        <div style={{ marginLeft: 'auto' }}><ExportBtn onPDF={doPDF} onXLSX={doXLSX} disabled={!rows.length} /></div>
      </FilterBar>
      {error && <div className="mb-2 px-4 py-2 rounded-lg text-xs font-bold" style={{ background: '#FFEBEE', color: P.red, border: '1px solid #FFCDD2' }}>{error}</div>}

      <div className="bg-white rounded-xl border shadow-sm" style={{ borderColor: P.border, overflowX: 'auto' }}>
        {loading ? <EmptyState msg="Loading…" /> : empty ? <EmptyState msg="No income or expenses in this period." /> : !rows.length ? null : view === 'summary' ? (
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
            <thead><tr style={THEAD_STYLE}>
              <th style={{ ...segTh, width: 50 }}>#</th><th style={segTh}>{label}</th>
              <th style={{ ...segTh, width: 170 }}>Income</th><th style={{ ...segTh, width: 170 }}>Expenses</th><th style={{ ...segTh, width: 170 }}>Net profit</th>
            </tr></thead>
            <tbody>
              {summary.map((s, i) => (
                <tr key={s.key || 'none'} onClick={() => open(s)} title="Open these lines in the General Ledger" style={{ cursor: 'pointer' }} {...hover}>
                  <td style={{ ...segTd, textAlign: 'center', color: P.muted }}>{i + 1}</td>
                  <td style={{ ...segTd, fontWeight: 700, color: s.key ? P.navyGr : P.muted }}>{s.name}</td>
                  <td style={{ ...segTd, textAlign: 'right' }}>{signed(s.income)}</td>
                  <td style={{ ...segTd, textAlign: 'right' }}>{signed(s.expenses)}</td>
                  <td style={{ ...segTd, textAlign: 'right', fontWeight: 700, color: s.net < 0 ? '#B91C1C' : '#15803D' }}>{signed(s.net)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr>
              <td colSpan={2} style={{ ...TOTAL_ROW, padding: '5px 12px' }}>TOTAL</td>
              <td style={{ ...TOTAL_ROW, padding: '5px 12px', textAlign: 'right' }}>{signed(tot.income)}</td>
              <td style={{ ...TOTAL_ROW, padding: '5px 12px', textAlign: 'right' }}>{signed(tot.expenses)}</td>
              <td style={{ ...TOTAL_ROW, padding: '5px 12px', textAlign: 'right', color: tot.net < 0 ? '#B91C1C' : '#15803D' }}>{signed(tot.net)}</td>
            </tr></tfoot>
          </table>
        ) : (
          <table style={{ width: '100%', minWidth: 400 + segs.length * 140, borderCollapse: 'separate', borderSpacing: 0 }}>
            <thead><tr style={THEAD_STYLE}>
              <th style={{ ...segTh, width: 100 }}>Code</th><th style={segTh}>Account</th>
              {segs.map(s => <th key={s.key || 'none'} style={{ ...segTh, width: 140 }}>{s.name}</th>)}
              <th style={{ ...segTh, width: 150 }}>Total</th>
            </tr></thead>
            <tbody>
              {[['Income', income], ['Expenses', expenses]].map(([name, list]) => [
                <tr key={`${name}-h`}><td colSpan={segs.length + 3} style={{ ...segTd, background: P.tealDk + '18', color: P.tealDk, fontWeight: 900 }}>{name}</td></tr>,
                ...list.map(r => (
                  <tr key={r.accountId}>
                    <td style={{ ...segTd, textAlign: 'center', color: P.muted }}>{r.accountCode}</td><td style={segTd}>{r.accountName}</td>
                    {r.values.map((v, i) => (
                      <td key={i} onClick={v ? () => open(segs[i], r.accountId) : undefined} title={v ? 'Open these lines in the General Ledger' : undefined}
                        style={{ ...segTd, textAlign: 'right', cursor: v ? 'pointer' : 'default' }} {...(v ? hover : {})}>{cellAmt(v)}</td>
                    ))}
                    <td style={{ ...segTd, textAlign: 'right', fontWeight: 700 }}>{signed(r.total)}</td>
                  </tr>
                )),
                <tr key={`${name}-t`} style={{ background: P.gold + '18' }}>
                  <td colSpan={2} style={{ ...segTd, fontWeight: 900, color: P.navyGr }}>Total {name.toLowerCase()}</td>
                  {segs.map((_, i) => <td key={i} style={{ ...segTd, textAlign: 'right', fontWeight: 800 }}>{signed(colSum(list, i))}</td>)}
                  <td style={{ ...segTd, textAlign: 'right', fontWeight: 900 }}>{signed(sumTotal(list))}</td>
                </tr>,
              ])}
            </tbody>
            <tfoot><tr>
              <td colSpan={2} style={{ ...TOTAL_ROW, padding: '5px 12px' }}>NET PROFIT / (LOSS)</td>
              {summary.map((s, i) => <td key={i} style={{ ...TOTAL_ROW, padding: '5px 12px', textAlign: 'right', color: s.net < 0 ? '#B91C1C' : '#15803D' }}>{signed(s.net)}</td>)}
              <td style={{ ...TOTAL_ROW, padding: '5px 12px', textAlign: 'right', color: tot.net < 0 ? '#B91C1C' : '#15803D' }}>{signed(tot.net)}</td>
            </tr></tfoot>
          </table>
        )}
      </div>
    </div>
  )
}

// The reports in three groups (user, 2026-12-17), so each is easy to find: the statements, P&L by a segment, and what is owed
const REPORT_GROUPS = [
  { title: 'Financial statements', items: [['pnl', 'Profit & Loss'], ['bs', 'Balance Sheet'], ['cf', 'Cash Flow']] },
  { title: 'Profit & Loss by', items: Object.entries(SEGMENTS).map(([k, s]) => [k, s.label]) },
  { title: 'Owed to and by you', items: [['ar', 'AR Ageing'], ['ap', 'AP Ageing']] },
]

export function ReportsTab({ initialReport }) {
  const [report, setReport] = useState(initialReport || 'pnl')
  const seg = SEGMENTS[report]

  return (
    <div>
      {/* No subtitle (user, 2026-12-05): title, then the report pills, one row per group */}
      <Hero scene="reports" height={150} home style={{ margin: '0 0 6px' }}>
        <div className="flex flex-col items-start gap-2" style={{ maxWidth: 760 }}>
          <h1 style={{ margin: 0, minHeight: 52, display: 'flex', alignItems: 'center', fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: P.tealGr, lineHeight: 1.15 }}>Reports</h1>
          {REPORT_GROUPS.map(g => (
            <div key={g.title} className="flex flex-wrap items-center gap-1.5">
              <span style={{ width: 150, fontSize: 10, fontWeight: 900, letterSpacing: '0.1em', textTransform: 'uppercase', color: P.navyGr, opacity: 0.7 }}>{g.title}</span>
              {g.items.map(([key, label]) => (
                <button key={key} onClick={() => setReport(key)}
                  className="px-3 py-1 text-xs font-bold transition-all"
                  style={report === key
                    ? { borderRadius: 30, background: P.navyGr, color: '#fff', border: '1px solid ' + P.navyGr }
                    : { borderRadius: 30, background: '#fff', color: P.navyGr, border: '1px solid #DCE2EA' }}>
                  {label}
                </button>
              ))}
            </div>
          ))}
        </div>
      </Hero>
      {report === 'pnl'    && <PnLReport />}
      {report === 'bs'     && <BalanceSheetReport />}
      {report === 'ar'     && <Ageing key="ar" side="ar" />}
      {report === 'ap'     && <Ageing key="ap" side="ap" />}
      {report === 'cf'     && <CashFlowReport />}
      {seg                 && <SegmentReport key={report} by={seg.by} label={seg.label} />}
    </div>
  )
}
