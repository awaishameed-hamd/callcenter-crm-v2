// @ts-nocheck
'use client'

// Audit Trail (user, 2026-12-23): every change to the books, who made it and when, each field before and after.
// The rows are written by the database itself (triggers), so nothing escapes them and nothing here can change them.
// One group is one save: an entry and its lines, a payment and what it settled, a settings change.

import { useEffect, useState } from 'react'
import PillSelect from '@/components/ui/PillSelect'
import DataTable from '@/components/ui/DataTable'
import { FilterBar, FilterSep, FilterCount, Pager } from '@/components/ui/PageChrome'
import { DialogShell, DialogHead } from '@/components/ui/DeleteConfirm'
import { P, usePeriod, PeriodPicker, AccHeader, fmt } from './shared'
import { get, errText, Chip, Panel, F, useAccounts } from './arShared'

const NAVY = P.navyGr, TEAL = P.tealGr

export const RECORD = {
  vouchers: 'Entry', voucher_lines: 'Entry line', voucher_applications: 'Payment applied', accounts: 'Account',
  accounting_parties: 'Customer or vendor', exchange_rates: 'Exchange rate', fixed_assets: 'Fixed asset', fixed_asset_classes: 'Asset class',
  payroll_items: 'Payroll column', payroll_runs: 'Payroll month', payroll_lines: 'Payroll line', payroll_payments: 'Salary payment',
  payroll_loans: 'Employee loan', payroll_loan_repayments: 'Loan paid back', payroll_settlements: 'Final settlement', app_settings: 'Settings',
  bank_reconciliations: 'Bank reconciliation', bank_transactions: 'Bank statement line', bank_rules: 'Bank rule', tax_codes: 'Tax code',
  tax_code_rates: 'Withholding rate', tax_deposits: 'Tax deposit', fbr_invoices: 'FBR invoice',
}
const ACTION = { insert: ['Added', ['#166534', '#DCFCE7']], update: ['Changed', [TEAL, '#E0F2F4']], delete: ['Deleted', ['#B91C1C', '#FEE2E2']] }
const FIELD = {
  debitPkr: 'Debit', creditPkr: 'Credit', debit: 'Debit in currency', credit: 'Credit in currency', total: 'Total', voucherNumber: 'Number',
  voucherType: 'Type', accountId: 'Account', partyId: 'Customer or vendor', paymentAccountId: 'Paid from or into', referenceNumber: 'Reference',
  exchangeRate: 'Exchange rate', dueDate: 'Due date', costCentreId: 'Cost centre', projectId: 'Project', locationId: 'Location',
  accountCode: 'Code', accountName: 'Name', isActive: 'Active', isPosting: 'Posting', termsDays: 'Terms (days)', taxNumber: 'Tax number',
  lastDay: 'Last day', instalment: 'Taken each month', startMonth: 'First month taken', skipMonths: 'Skipped months', net: 'Net',
  menu: 'Accounting menu', menuHidden: 'Taken off the menu', lockDate: 'Books locked up to', require2fa: 'Two-step sign-in required', companyName: 'Company name', ntn: 'NTN', strn: 'STRN',
  entityType: 'Kind of payee', onAtl: 'On the Active Taxpayers List', atlCheckedAt: 'Filer status checked', salesTaxActive: 'Active for sales tax', salesTaxNo: 'Sales tax number', cnic: 'CNIC',
  exemptNo: 'Exemption certificate', exemptFrom: 'Certificate from', exemptUntil: 'Certificate until', whtCodeId: 'Section used last', stwCodeId: 'Sales tax section used last',
  from: 'Applies from', company: 'Company rate', companyNon: 'Company rate, not active', other: 'Others rate', otherNon: 'Others rate, not active', levy: 'Tax', authority: 'Paid to', basis: 'Worked out on',
  floor: 'Yearly minimum', hints: 'Words', endsOn: 'Last day', psid: 'PSID', cprNo: 'CPR number', depositedOn: 'Deposited on', voucherId: 'Entry', taxCodeId: 'Tax code',
}
// Bookkeeping columns nobody needs to read: ids, timestamps, search indexes
const NOISE = /^(id|createdAt|updatedAt|lockedAt|lockedBy|tagToken)$|ById$|Index$|Tokens?$|Hash$/
const label = (k) => FIELD[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).replace(/ Id$/, '').replace(/ Pkr$/, ' (PKR)')
const isId = (v) => typeof v === 'string' && /^c[a-z0-9]{20,}$/.test(v)

/** A stored value as a person reads it: amounts with commas, dates as dates, ids as the account they point to */
function show(k, v, accounts) {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (isId(v)) return accounts.get(v) ?? 'Another record'
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(String(v))) return new Date(String(v).slice(0, 10)).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })
  if (/pkr|amount|total|debit|credit|cost|value|balance|net|gross/i.test(k) && !isNaN(Number(v))) return fmt(Number(v))
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export const when = (at) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** The one line that names a save: "Changed JV-2026-0012", "Added 3 records" */
function headline(g) {
  const main = g.rows.find(r => r.entity === 'vouchers') ?? g.rows.find(r => r.entity !== 'voucher_lines') ?? g.rows[0]
  if (!main) return ''
  const name = main.label || RECORD[main.entity]
  return `${ACTION[main.action][0]} ${main.entity === 'app_settings' ? 'Settings' : name}`
}

/** One record's change: its action, what it is, then field by field before and after */
function ChangeBlock({ r, accounts }) {
  const fields = r.changes.filter(c => !NOISE.test(c.field))
  const [act, tone] = ACTION[r.action]
  return (
    <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden', marginBottom: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', background: '#F5F8FC', minHeight: 33 }}>
        <Chip tone={tone}>{act}</Chip>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: NAVY }}>{RECORD[r.entity] ?? r.entity}</span>
        {r.label && <span style={{ fontSize: 12.5, color: NAVY, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>}
      </div>
      {fields.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontFamily: F }}>
          <colgroup><col style={{ width: '28%' }} /><col style={{ width: '36%' }} /><col style={{ width: '36%' }} /></colgroup>
          <thead>
            <tr>{['Field', 'Before', 'After'].map(h => <th key={h} style={{ padding: '5px 12px', fontSize: 10.5, fontWeight: 800, color: NAVY, textAlign: 'center', borderBottom: `1px solid ${P.border}` }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {fields.map(c => {
              const b = show(c.field, c.before, accounts), a = show(c.field, c.after, accounts)
              return (
                <tr key={c.field} style={{ height: 33 }}>
                  <td style={{ padding: '4px 12px', fontSize: 12, fontWeight: 700, color: NAVY, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label(c.field)}</td>
                  <td title={b} style={{ padding: '4px 12px', fontSize: 12, color: '#B91C1C', background: b ? '#FEF2F2' : 'transparent', textDecoration: b && r.action === 'update' ? 'line-through' : 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b}</td>
                  <td title={a} style={{ padding: '4px 12px', fontSize: 12, fontWeight: 700, color: TEAL, background: a ? '#ECF7F8' : 'transparent', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** A save in full: who, when, the entries it touched, every record it changed */
function ChangeSheet({ g, accounts, onOpen }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10, fontSize: 12.5, color: NAVY }}>
        <span><b>{g.user}</b> on {when(g.at)}</span>
        {g.vouchers.filter(v => v.voucherNumber).map(v => (
          <button key={v.id} type="button" onClick={() => onOpen?.(v.id)} disabled={!onOpen}
            style={{ border: `1px solid ${TEAL}`, background: '#fff', color: TEAL, borderRadius: 20, padding: '2px 10px', fontSize: 11.5, fontWeight: 800, cursor: onOpen ? 'pointer' : 'default', fontFamily: F }}>{v.voucherNumber}</button>
        ))}
      </div>
      {g.rows.map(r => <ChangeBlock key={r.id} r={r} accounts={accounts} />)}
    </div>
  )
}

function useAccountNames() {
  const { all } = useAccounts()
  return new Map(all.map(a => [a.id, a.accountName]))
}

export function AuditTab() {
  const period = usePeriod('last30')
  const [entity, setEntity] = useState(''), [action, setAction] = useState(''), [userId, setUserId] = useState('')
  const [users, setUsers] = useState([]), [page, setPage] = useState(1)
  const [data, setData] = useState(null), [err, setErr] = useState(''), [open, setOpen] = useState(null)
  const accounts = useAccountNames()
  useEffect(() => { get('/accounting/audit/users').then(u => setUsers(u ?? [])).catch(() => {}) }, [])
  useEffect(() => { setPage(1) }, [period.from, period.to, entity, action, userId])
  useEffect(() => {
    let on = true
    setData(null); setErr('')
    get('/accounting/audit', { from: period.from, to: period.to, entity, action, userId, page })
      .then(d => on && setData(d)).catch(e => on && setErr(errText(e)))
    return () => { on = false }
  }, [period.from, period.to, entity, action, userId, page])

  if (open) {
    return (
      <Panel title="Change" chip={headline(open)} onClose={() => setOpen(null)}>
        <div style={{ padding: 18 }}><ChangeSheet g={open} accounts={accounts} /></div>
      </Panel>
    )
  }
  const rows = data?.data ?? []
  return (
    <div>
      <AccHeader title="Audit Trail" note="Every change to the books, who made it and when. Kept by the database; nobody can edit it." />
      <FilterBar>
        <PillSelect value={entity} onChange={setEntity} dimValue="" minWidth={190} options={[{ value: '', label: 'Every record' }, ...Object.entries(RECORD).map(([value, l]) => ({ value, label: l }))]} />
        <PillSelect value={action} onChange={setAction} dimValue="" minWidth={140} options={[{ value: '', label: 'Every action' }, ...Object.entries(ACTION).map(([value, [l]]) => ({ value, label: l }))]} />
        <PillSelect value={userId} onChange={setUserId} dimValue="" minWidth={190} searchable
          options={[{ value: '', label: 'Everyone' }, { value: 'system', label: 'System' }, ...users.map(u => ({ value: u.id, label: u.displayName }))]} />
        <FilterSep />
        <PeriodPicker p={period} />
        {data && <FilterCount>{data.total} change{data.total === 1 ? '' : 's'}</FilterCount>}
      </FilterBar>
      {err && <p style={{ color: P.red, fontSize: 12.5 }}>{err}</p>}
      <DataTable id="acc-audit" rows={rows} loading={!data && !err} rowKey={g => g.txid} minWidth={900} onRowClick={g => setOpen(g)} rowStyle={() => ({ cursor: 'pointer' })}
        emptyText="No changes in this period."
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => (page - 1) * (data?.perPage ?? 25) + i + 1 },
          { key: 'at', label: 'When', width: 170, align: 'center', render: g => when(g.at) },
          { key: 'user', label: 'Who', width: 190, render: g => g.user },
          { key: 'what', label: 'What', width: 300, render: g => headline(g) },
          { key: 'records', label: 'Records', width: 90, align: 'center', render: g => g.rows.length },
          { key: 'entries', label: 'Entries', width: 220, render: g => g.vouchers.map(v => v.voucherNumber).filter(Boolean).join(', ') },
        ]} />
      {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="changes" onPage={setPage} />}
    </div>
  )
}

/** "History" on an entry: every save that touched it, newest first */
export function HistoryButton({ voucherId, light = false }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        style={light
          ? { background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', color: '#fff', borderRadius: 8, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: F }
          : { background: '#fff', border: `1px solid ${TEAL}`, color: TEAL, borderRadius: 8, padding: '6px 14px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>History</button>
      {open && <HistoryPopup voucherId={voucherId} onClose={() => setOpen(false)} />}
    </>
  )
}

function HistoryPopup({ voucherId, onClose }) {
  const [groups, setGroups] = useState(null), [err, setErr] = useState('')
  const accounts = useAccountNames()
  useEffect(() => { get(`/accounting/vouchers/${voucherId}/history`).then(setGroups).catch(e => setErr(errText(e))) }, [voucherId])
  const number = groups?.flatMap(g => g.vouchers).find(v => v.id === voucherId)?.voucherNumber ?? ''
  return (
    <DialogShell width={820}>
      <DialogHead color={TEAL} eyebrow="HISTORY" title={number || 'Entry history'} sub="Every save that touched this entry, newest first" onClose={onClose} />
      <div style={{ padding: 18, maxHeight: 'calc(100vh - 180px)', overflow: 'auto' }}>
        {err && <p style={{ color: P.red, fontSize: 12.5 }}>{err}</p>}
        {!groups && !err && <p style={{ fontSize: 12.5, color: NAVY }}>Loading…</p>}
        {groups?.length === 0 && <p style={{ fontSize: 12.5, color: NAVY }}>No changes recorded yet. The trail starts from the day it was switched on.</p>}
        {groups?.map(g => <div key={g.txid} style={{ marginBottom: 16 }}><ChangeSheet g={g} accounts={accounts} /></div>)}
      </div>
    </DialogShell>
  )
}
