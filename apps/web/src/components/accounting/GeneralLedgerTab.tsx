// @ts-nocheck
'use client'

// General Ledger: every posted line for an account and period.

import { useState, useEffect, useCallback } from 'react'
import api from './accApi'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSep, FilterSearch, FilterDate, FilterCount, Pager } from '@/components/ui/PageChrome'
import { P, today, yearStart, pkr, fmt, makePDF, makeXLSX, ExportBtn, AccHeader, Badge } from './shared'

// Voucher types for the filter, "All" first (PillSelect keeps it on top while searching)
const VOUCHER_TYPES = [
  ['', 'All types'], ['BPV', 'BPV, Bank payment'], ['CPV', 'CPV, Cash payment'], ['BRV', 'BRV, Bank receipt'], ['CRV', 'CRV, Cash receipt'],
  ['JV', 'JV, Journal'], ['INV', 'INV, Invoice'], ['BILL', 'BILL, Bill'], ['RP', 'RP, Customer payment'], ['BP', 'BP, Bill payment'], ['DEP', 'DEP, Deposit'], ['CHQ', 'CHQ, Cheque'],
].map(([value, label]) => ({ value, label }))
import { useAccounts } from './TransactionsTab'
// ══════════════════════════════════════════════════════════════════════════════
// MODULE 4: GENERAL LEDGER
// ══════════════════════════════════════════════════════════════════════════════

export function GLTab() {
  const all = useAccounts()
  const [accountId, setAccountId] = useState('')
  const [from, setFrom]           = useState(yearStart())
  const [to, setTo]               = useState(today())
  const [vType, setVType]         = useState('')
  const [data, setData]           = useState(null)
  const [loading, setLoading]     = useState(false)
  const [page, setPage]           = useState(1)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/accounting/gl', { params: { account_id: accountId, from, to, voucher_type: vType, page, per_page: 100 } })
      setData(r.data)
    } finally { setLoading(false) }
  }, [accountId, from, to, vType, page])

  useEffect(() => { fetch() }, [fetch])

  const [search, setSearch] = useState('')
  // shortcut: search filters the page already loaded (100 lines), add an API search param if ledgers outgrow one page
  const q = search.trim().toLowerCase()
  const rows = (data?.data ?? []).filter(r => !q || [r.voucher_number, r.account_code, r.party_name, r.description, r.voucher_memo].some(v => String(v ?? '').toLowerCase().includes(q)))

  const [exporting, setExporting] = useState(false)

  const fetchAllGL = async () => {
    const r = await api.get('/accounting/gl', { params: { account_id: accountId, from, to, voucher_type: vType, page: 1, per_page: 9999 } })
    return r.data.data ?? []
  }

  const doExportPDF = async () => {
    setExporting(true)
    try {
      const allRows = await fetchAllGL()
      const accountName = accountId
        ? (all.find(a => String(a.id) === String(accountId))?.account_name ?? 'Selected Account')
        : 'All Accounts'
      const cols = [
        { label: 'Date',         width: 20 },
        { label: 'Voucher #',    width: 24, bold: true },
        { label: 'Type',         width: 13 },
        { label: 'Account',      width: 20 },
        { label: 'Party',        width: 28 },
        { label: 'Description',  width: 58 },
        { label: 'Debit (PKR)',  width: 26, right: true },
        { label: 'Credit (PKR)', width: 26, right: true },
        { label: 'Balance',      width: 26, right: true },
      ]
      const body = allRows.map(r => [
        r.date,
        r.voucher_number,
        r.voucher_type,
        r.account_code,
        r.party_name ?? '',
        r.description ?? r.voucher_memo ?? '',
        r.debit_pkr > 0  ? fmt(r.debit_pkr)  : '',
        r.credit_pkr > 0 ? fmt(r.credit_pkr) : '',
        fmt(Math.abs(r.running_balance)) + (r.running_balance < 0 ? ' Cr' : ' Dr'),
      ])
      makePDF({ title: 'General Ledger', subtitle: `Account: ${accountName}  |  Period: ${from} → ${to}`, cols, body, orientation: 'landscape' })
    } finally { setExporting(false) }
  }

  const doExportXLSX = async () => {
    setExporting(true)
    try {
      const allRows = await fetchAllGL()
      const accountName = accountId
        ? (all.find(a => String(a.id) === String(accountId))?.account_name ?? 'Selected Account')
        : 'All Accounts'
      makeXLSX({
        filename: `General_Ledger_${from}_to_${to}.xlsx`,
        sheetName: 'General Ledger',
        title: 'General Ledger',
        subtitle: `Account: ${accountName}  |  Period: ${from} → ${to}`,
        headers: ['Date', 'Voucher #', 'Type', 'Account Code', 'Party', 'Description', 'Debit (PKR)', 'Credit (PKR)', 'Balance'],
        rows: allRows.map(r => [
          r.date, r.voucher_number, r.voucher_type, r.account_code,
          r.party_name ?? '', r.description ?? r.voucher_memo ?? '',
          r.debit_pkr > 0  ? r.debit_pkr  : '',
          r.credit_pkr > 0 ? r.credit_pkr : '',
          fmt(Math.abs(r.running_balance)) + (r.running_balance < 0 ? ' Cr' : ' Dr'),
        ]),
        colWidths: [12, 16, 10, 14, 20, 40, 16, 16, 18],
      })
    } finally { setExporting(false) }
  }

  return (
    <div>
      <AccHeader title="General Ledger" note="Every posted line with its running balance"
        actions={<ExportBtn onPDF={doExportPDF} onXLSX={doExportXLSX} disabled={exporting} />} />

      {/* Same teal filter bar as the rest of the CRM */}
      <FilterBar>
        <FilterSearch value={search} onChange={setSearch} placeholder="Voucher, party or description" width={220} />
        <PillSelect value={accountId} onChange={v => { setAccountId(v); setPage(1) }} dimValue="" minWidth={260} searchable
          options={[{ value: '', label: 'All accounts' }, ...all.map(a => ({ value: String(a.id), label: `${a.account_code}  ${a.account_name}` }))]} />
        <PillSelect value={vType} onChange={v => { setVType(v); setPage(1) }} dimValue="" minWidth={200} searchable options={VOUCHER_TYPES} />
        <FilterSep />
        <FilterDate value={from} onChange={v => { setFrom(v); setPage(1) }} title="From" />
        <FilterDate value={to} onChange={v => { setTo(v); setPage(1) }} title="To" />
        {data?.meta && <FilterCount>{data.meta.total} entr{data.meta.total === 1 ? 'y' : 'ies'}</FilterCount>}
      </FilterBar>

      {data?.opening_balance !== undefined && data.opening_balance !== 0 && (
        <div className="mb-2 px-4 py-2 rounded-lg text-xs font-bold" style={{ background: P.tealGr + '12', color: P.tealDk, border: `1px solid ${P.tealGr}30` }}>
          Opening Balance: {pkr(data.opening_balance)}
        </div>
      )}

      <DataTable id="acc-gl" minWidth={960} rows={rows} rowKey={r => String(r.id)} loading={loading}
        emptyText={q ? `No line matches "${search}" on this page.` : 'No entries found.'}
        columns={[
          { key: 'date', label: 'Date', width: 96, cellStyle: { color: '#64748B' } },
          { key: 'voucher_number', label: 'Voucher #', width: 120, cellStyle: { color: P.tealGr, fontWeight: 700 } },
          { key: 'voucher_type', label: 'Type', width: 150, render: r => <Badge type={r.voucher_type} /> },
          { key: 'account_code', label: 'Account', width: 100, cellStyle: { color: P.muted } },
          { key: 'party_name', label: 'Party', width: 150 },
          { key: 'description', label: 'Description', width: 240, cellStyle: { color: P.muted }, render: r => r.description ?? r.voucher_memo ?? '' },
          { key: 'debit', label: 'Debit', width: 116, align: 'right', render: r => (r.debit_pkr > 0 ? fmt(r.debit_pkr) : '') },
          { key: 'credit', label: 'Credit', width: 116, align: 'right', render: r => (r.credit_pkr > 0 ? fmt(r.credit_pkr) : '') },
          { key: 'balance', label: 'Balance', width: 136, align: 'right', render: r => (
            <span style={{ color: r.running_balance >= 0 ? P.tealGr : P.red, fontWeight: 700 }}>{fmt(Math.abs(r.running_balance))} {r.running_balance < 0 ? 'Cr' : 'Dr'}</span>
          ) },
        ]} />
      {data?.meta && (
        <Pager page={data.meta.current_page} lastPage={data.meta.last_page} perPage={100} total={data.meta.total}
          shown={(data.data ?? []).length} noun="entries" onPage={setPage} />
      )}
    </div>
  )
}
