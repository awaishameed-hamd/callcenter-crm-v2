// How the audit trail reads (user, 2026-12-25): every change in plain words, never a stored code or an id.
// No database here: `names` holds what each id is called. Checked by test/audit-words.check.mjs.
import { ENCRYPTED_FIELDS } from '../../common/crypto/prisma-encryption'

export type Row = { id: bigint; at: Date; user_id: string | null; txid: bigint; entity: string; entity_id: string; group_id: string | null; action: string; before: any; after: any }
export type Names = Map<string, string>
export type Field = { key: string; label: string; before: string; after: string }

/** Where a change belongs, for the filter */
export const AREAS: Record<string, { label: string; entities: string[] }> = {
  entries:  { label: 'Entries', entities: ['vouchers', 'voucher_lines', 'voucher_applications', 'exchange_rates'] },
  parties:  { label: 'Customers and vendors', entities: ['accounting_parties'] },
  accounts: { label: 'Accounts', entities: ['accounts'] },
  banking:  { label: 'Banking', entities: ['bank_reconciliations', 'bank_transactions', 'bank_rules'] },
  assets:   { label: 'Fixed assets', entities: ['fixed_assets', 'fixed_asset_classes'] },
  payroll:  { label: 'Payroll', entities: ['payroll_runs', 'payroll_lines', 'payroll_items', 'payroll_payments', 'payroll_loans', 'payroll_loan_repayments', 'payroll_settlements'] },
  tax:      { label: 'Tax', entities: ['tax_codes', 'tax_code_rates', 'tax_deposits', 'fbr_invoices'] },
  settings: { label: 'Settings', entities: ['app_settings'] },
}
export const ENTITIES = Object.values(AREAS).flatMap(a => a.entities)

const KIND: Record<string, [one: string, many: string]> = {
  vouchers: ['Entry', 'entries'], voucher_lines: ['Entry line', 'entry lines'], voucher_applications: ['Payment applied', 'payments applied'],
  accounts: ['Account', 'accounts'], accounting_parties: ['Customer or vendor', 'customers and vendors'], exchange_rates: ['Exchange rate', 'exchange rates'],
  fixed_assets: ['Fixed asset', 'fixed assets'], fixed_asset_classes: ['Asset class', 'asset classes'],
  payroll_items: ['Payroll column', 'payroll columns'], payroll_runs: ['Payroll', 'payroll months'], payroll_lines: ['Pay slip', 'pay slips'], payroll_payments: ['Salary payment', 'salary payments'],
  payroll_loans: ['Employee loan', 'employee loans'], payroll_loan_repayments: ['Loan paid back', 'loan repayments'], payroll_settlements: ['Final settlement', 'final settlements'],
  app_settings: ['Settings', 'settings'], bank_reconciliations: ['Bank reconciliation', 'bank reconciliations'], bank_transactions: ['Bank line', 'bank lines'], bank_rules: ['Bank rule', 'bank rules'],
  tax_codes: ['Tax code', 'tax codes'], tax_code_rates: ['Tax rate', 'tax rates'], tax_deposits: ['Tax deposit', 'tax deposits'], fbr_invoices: ['FBR invoice', 'FBR invoices'],
}
const TYPE: Record<string, string> = {
  INV: 'Invoice', BILL: 'Bill', RP: 'Payment received', BP: 'Bill payment', CM: 'Credit note', VC: 'Debit note', WO: 'Write-off', JV: 'Journal', BPV: 'Bank payment', CPV: 'Cash payment',
  BRV: 'Bank receipt', CRV: 'Cash receipt', TRF: 'Transfer', DEP: 'Deposit', CHQ: 'Cheque', SR: 'Sales receipt', QT: 'Quote', PO: 'Purchase order', RT: 'Recurring template',
}
const LABEL: Record<string, string> = {
  debitPkr: 'Debit', creditPkr: 'Credit', voucherNumber: 'Number', voucherType: 'Type', accountId: 'Account', partyId: 'Customer or vendor', paymentAccountId: 'Paid from or into', referenceNumber: 'Reference',
  accountCode: 'Code', accountName: 'Name', isActive: 'Active', isPosting: 'Takes entries', termsDays: 'Terms (days)', isAdjusting: 'Adjusting entry', amountsAre: 'Sales tax on amounts', depositId: 'Banked in',
  linkedVoucherId: 'Linked entry', reversalOfId: 'Reverses', sourceId: 'Made from', sentAt: 'Emailed on', sentTo: 'Emailed to', remindedAt: 'Reminder sent', recurringNext: 'Next copy on', recurringFrequency: 'Repeats', recurringEndDate: 'Repeats until',
  targetId: 'Paid', paymentId: 'Payment', userId: 'Employee', gross: 'Gross pay', deductions: 'Deductions', net: 'Net pay', instalment: 'Taken each month', startMonth: 'First month taken', skipMonths: 'Skipped months',
  extraPaidLeaves: 'Extra paid leaves', spareHalfDays: 'Half days let go', unpaidDays: 'Unpaid days', excluded: 'Left out of payroll', held: 'Salary held', returnNote: 'Note', publishedAt: 'Slips shown on',
  lastDay: 'Last day', needsApproval: 'Needs approval', expenseAccountId: 'Expense account', accDepAccountId: 'Depreciation account', taxDepositId: 'Tax deposit', paymentVoucherId: 'Payment entry', loanId: 'Loan', settlementId: 'Settlement',
  menu: 'Accounting menu', menuHidden: 'Taken off the menu', lockDate: 'Books locked up to', require2fa: 'Two-step sign-in required', companyName: 'Company name', ntn: 'NTN', strn: 'STRN', ipModel: 'Investment property measured at',
  taxEnabled: 'Sales tax', reminderDays: 'Reminder after (days)', fbr: 'FBR', hsCode: 'HS code', uom: 'Unit', on: 'Switched on', saleType: 'Sale type',
  entityType: 'Kind of payee', onAtl: 'On the Active Taxpayers List', atlCheckedAt: 'Filer status checked', salesTaxActive: 'Active for sales tax', salesTaxNo: 'Sales tax number', cnic: 'CNIC', fbrRegistered: 'Registered with FBR',
  exemptNo: 'Exemption certificate', exemptFrom: 'Certificate from', exemptUntil: 'Certificate until', whtCodeId: 'Withholding section', stwCodeId: 'Sales tax section',
  from: 'Applies from', company: 'Company rate', companyNon: 'Company rate, not active', other: 'Others rate', otherNon: 'Others rate, not active', levy: 'Tax', authority: 'Paid to', basis: 'Worked out on',
  floor: 'Yearly minimum', hints: 'Words', endsOn: 'Last day', psid: 'PSID', cprNo: 'CPR number', depositedOn: 'Deposited on', voucherId: 'Entry', taxCodeId: 'Tax code', fbrNumber: 'FBR number', fbrCode: 'FBR code',
  ruleId: 'Bank rule', categoryId: 'Account used', textContains: 'Words to find', minAmount: 'Amount from', maxAmount: 'Amount up to', chargeVoucherId: 'Bank charges entry', interestVoucherId: 'Interest entry', matchLineId: 'Matched entry line',
  sourceVoucherId: 'Bought in', tagToken: 'QR tag', logoKey: 'Logo', thanksLine: 'Closing line of papers', paymentTerms: 'Payment terms (days)', creditReasons: 'Credit note reasons', debitReasons: 'Debit note reasons', matchDays: 'Days to match in Banking', yearStart: 'Financial year starts in month', invoiceDays: 'Client invoices due after (days)', invoiceMethods: 'Client payment methods',
  coreManagement: 'Shown as core management', slipNote: 'Line under the pay slip', lifeMonths: 'Life (months)', parentId: 'Part of', costCentreId: 'Cost centre', projectId: 'Project', locationId: 'Location', rateDate: 'Rate date',
}
const WORDS: Record<string, string> = { slm: 'Straight line', wdv: 'Reducing balance', uop: 'By use', wht_deducted: 'Withheld from vendors', wht_suffered: 'Withheld by customers', sales: 'Sales tax', posted: 'Posted', none: 'None' }
// Bookkeeping columns nobody needs to read: ids, who and when (shown once for the whole save), search indexes, stored copies
const NOISE = /^(id|key|createdAt|updatedAt|approvedAt|submittedAt|finishedAt|lockedAt|lockedBy|columns|settings|totals|data|request|response|sort|sortOrder|isSystem|batchId|externalId)$|ById$|Index$|Idx$|Tokens$|Hash$/
const CHOICE = /^(status|kind|method|model|category|type|action|direction|amountsAre|paymentMethod|levy|basis|entityType|mode|frequency|recurringFrequency|ipModel|assetEvent)$/
const MONEY = /pkr$|amount$|^total$|^(debit|credit|net|gross|deductions|instalment|residual|floor|cost|fairValue)$|balance$/i
const ID = /^(c[a-z0-9]{20,}|payroll_item_\w+)$/

const day = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })
const sentence = (s: string) => { const t = s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`).replace(/([a-z])(\d)/g, '$1 $2').replace(/ id$/, '').trim(); return t.charAt(0).toUpperCase() + t.slice(1) }
export const money = (v: unknown) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })

/** What a record holds, less the parts that are copies of something else */
function readable(r: Row, o: any): Record<string, unknown> {
  if (!o) return {}
  if (r.entity === 'app_settings') { try { const v = JSON.parse(o.value); return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v } } catch { return { value: o.value } } }
  if (r.entity === 'payroll_lines') return { userId: o.userId ?? o.data?.userId, gross: o.data?.gross, deductions: o.data?.deductions, net: o.net }
  if (r.entity === 'payroll_settlements') return { ...o, userId: o.userId ?? o.data?.line?.userId }
  return o
}

/** Every value with the path to it: { overrides: { <id>: { held: true } } } gives overrides, <id>, held */
function leaves(v: unknown, path: string[], out: Map<string, { path: string[]; v: unknown }>) {
  const list = Array.isArray(v)
  if (v && typeof v === 'object' && !(list && v.every(x => x === null || typeof x !== 'object'))) {
    for (const [k, x] of Object.entries(v)) leaves(x, [...path, list ? `Line ${Number(k) + 1}` : k], out)
  } else out.set(path.join('.'), { path, v })
}

/** The ids a record points to, so the caller can look their names up */
export function idsIn(r: Row): string[] {
  const out = new Set<string>()
  for (const o of [r.before, r.after]) {
    const all = new Map<string, { path: string[]; v: unknown }>()
    leaves(readable(r, o), [], all)
    for (const { path, v } of all.values()) {
      if (NOISE.test(path[0])) continue
      for (const p of path) if (ID.test(p)) out.add(p)
      if (typeof v === 'string' && v && (ID.test(v) || path[path.length - 1].endsWith('Id'))) out.add(v)
    }
  }
  return [...out]
}

function show(k: string, v: unknown, names: Names): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (Array.isArray(v)) return v.map(x => show(k, x, names)).join(', ')
  if (typeof v === 'object') return ''
  const s = String(v)
  if (s.startsWith('enc:')) return 'Hidden'
  if (ID.test(s) || (k.endsWith('Id') && s)) return names.get(s) ?? 'A deleted record'
  if (k === 'voucherType') return TYPE[s] ?? s
  if (MONEY.test(k) && !isNaN(Number(s))) return money(s)
  if (typeof v === 'number') return v.toLocaleString('en-US', { maximumFractionDigits: 6 })
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return monthName(s)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return day(s)
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s}Z`).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  if (/^days:\d+$/.test(s)) return `Every ${s.slice(5)} days`   // how often an entry repeats
  if (k === 'menu' || k === 'menuHidden' || CHOICE.test(k)) return WORDS[s] ?? (/^[a-z][a-zA-Z_]*$/.test(s) ? sentence(s) : s)
  return s
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** On a record just added or deleted, a value nobody chose says nothing */
const plain = (k: string, v: unknown) => v === null || v === undefined || v === '' || v === false || v === 0 || v === 'none' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length)
  || (k === 'currency' && v === 'PKR') || (k === 'exchangeRate' && Number(v) === 1)

/** Field by field what changed, in words. `lines`: the save lists the entry's lines, so its stored copy of them is left out */
export function fieldsOf(r: Row, names: Names, lines = false): Field[] {
  const b = new Map<string, { path: string[]; v: unknown }>(), a = new Map<string, { path: string[]; v: unknown }>()
  leaves(readable(r, r.before), [], b); leaves(readable(r, r.after), [], a)
  const secret = r.entity === 'accounting_parties' ? ENCRYPTED_FIELDS.AccountingParty : r.entity === 'fbr_invoices' ? ENCRYPTED_FIELDS.FbrInvoice : []
  const out: Field[] = []
  for (const at of new Set([...b.keys(), ...a.keys()])) {
    const path = (a.get(at) ?? b.get(at)!).path, x = b.get(at)?.v, y = a.get(at)?.v, k = path[path.length - 1] ?? ''
    if (!path.length || NOISE.test(path[0]) || (path[0] === 'payload' && lines) || same(x, y)) continue
    if (r.action !== 'update' && plain(k, r.action === 'insert' ? y : x)) continue
    if (r.action === 'update' && plain(k, x) && plain(k, y) && (x === undefined || y === undefined || show(k, x, names) === show(k, y, names))) continue   // a switch written down as off for the first time
    // A tag's code opens the asset and a logo is a file name: only that there is a new one
    const word = (v: unknown, now = false) => (k === 'tagToken' || k === 'logoKey' ? (v ? (now ? 'New one' : 'Old one') : '') : secret.includes(k) && v != null && v !== '' ? 'Hidden' : show(k, v, names))
    const label = path.filter(p => !['overrides', 'payload', 'body', 'lines', 'inputs'].includes(p)).map(p => names.get(p) ?? LABEL[p] ?? (ID.test(p) ? 'A deleted record' : sentence(p))).join(', ')
    out.push({ key: at, label: label || sentence(k), before: word(x), after: word(y, true) })
  }
  return out
}

/** What a record is and what it is called: "Invoice", "INV-2026-0012" */
export function titleOf(r: Row, names: Names): { kind: string; name: string } {
  const o = r.after ?? r.before ?? {}, of = (id: unknown) => (id ? names.get(String(id)) ?? 'A deleted record' : ''), kind = KIND[r.entity]?.[0] ?? sentence(r.entity)
  switch (r.entity) {
    case 'vouchers': return { kind: TYPE[o.voucherType] ?? kind, name: o.voucherNumber ?? '' }
    case 'voucher_lines': return { kind, name: of(o.accountId) }
    case 'voucher_applications': return { kind, name: of(o.targetId) }
    case 'accounts': return { kind, name: o.accountName ?? '' }
    case 'accounting_parties': return { kind: o.type === 'supplier' ? 'Vendor' : o.type === 'customer' ? 'Customer' : o.type === 'employee' ? 'Employee' : kind, name: o.name ?? '' }
    case 'fixed_asset_classes': case 'bank_reconciliations': return { kind, name: of(o.accountId) }
    case 'payroll_runs': return { kind, name: /^\d{4}-\d{2}$/.test(o.month ?? '') ? monthName(o.month) : '' }
    case 'payroll_lines': case 'payroll_payments': case 'payroll_loans': case 'payroll_settlements': return { kind, name: of(o.userId ?? o.data?.userId ?? o.data?.line?.userId) }
    case 'payroll_loan_repayments': return { kind, name: of(o.loanId) }
    case 'exchange_rates': return { kind, name: o.currency ?? '' }
    case 'bank_transactions': return { kind, name: o.description ?? '' }
    case 'tax_code_rates': return { kind, name: of(o.taxCodeId) }
    case 'tax_deposits': return { kind, name: o.title ?? '' }
    case 'fbr_invoices': return { kind, name: of(o.voucherId) }
    case 'app_settings': return { kind: 'Settings', name: o.key === 'accounting_settings' ? 'Accounting' : sentence(String(o.key ?? '')) }
    default: return { kind, name: o.name ?? '' }
  }
}
/** An entry named by its number alone: JV-2026-00012 is a journal */
export const entryOf = (number = '') => ({ kind: TYPE[number.split('-')[0]] ?? KIND.vouchers[0], name: number })
export const many = (entity: string, n: number) => `${n} ${KIND[entity]?.[1] ?? 'records'}`

/** The money a record is about, with its currency when that is not rupees */
export function amountOf(r: Row): string {
  const o = r.after ?? r.before ?? {}
  const v = r.entity === 'vouchers' ? o.total : ['payroll_lines', 'payroll_settlements'].includes(r.entity) ? o.net : ['bank_transactions', 'payroll_payments', 'payroll_loans', 'payroll_loan_repayments', 'tax_deposits', 'voucher_applications'].includes(r.entity) ? o.amount : null
  return v === null || v === undefined || !Number(v) ? '' : `${o.currency && o.currency !== 'PKR' ? `${o.currency} ` : ''}${money(v)}`
}

const NAMED = new Set(['name', 'accountName', 'voucherNumber', 'voucherType', 'type', 'total', 'month', 'title', 'userId', 'currency'])
/** One line on a change: "Due date: 20 Dec 2026 to 31 Dec 2026" for an edit; who and why for something added or deleted, never its name again */
export function summaryOf(r: Row, fields: Field[], name = ''): string {
  if (r.action !== 'update') {
    const pick = r.entity === 'vouchers' ? ['reversalOfId', 'partyId', 'memo'].flatMap(k => fields.filter(f => f.key === k)) : fields.filter(f => !NAMED.has(f.key.split('.').pop()!) && !(f.key === 'amount' && amountOf(r)) && (f.after || f.before) !== name).slice(0, 3)
    return pick.map(f => { const v = f.after || f.before; return ['partyId', 'memo', 'description', 'note'].includes(f.key) ? v : `${f.label}: ${v}` }).join('; ')
  }
  const say = (f: Field) => (!f.before ? `${f.label}: ${f.after}` : !f.after ? `${f.label} removed: ${f.before}` : `${f.label}: ${f.before} to ${f.after}`)
  return fields.slice(0, 3).map(say).join('; ') + (fields.length > 3 ? `; and ${fields.length - 3} more` : '')
}

/** `more`: what else is on the line, or changed on it: its customer or vendor, project, location, currency */
export type LineChange = { account: string; description: string; was: string | null; more: string; before: [debit: number, credit: number] | null; after: [debit: number, credit: number] | null }
const SHOWN = new Set(['accountId', 'voucherId', 'debitPkr', 'creditPkr', 'description', 'cleared'])   // in columns of their own, or always the same
/** An entry's lines before and after. An edit deletes every line and writes them again, so each old line is paired with the new one it became */
export function lineChanges(rows: Row[], names: Names): LineChange[] {
  const line = (o: any) => ({ o, id: String(o.accountId), account: names.get(o.accountId) ?? 'A deleted account', description: String(o.description ?? ''), sum: [Number(o.debitPkr ?? 0), Number(o.creditPkr ?? 0)] as [number, number] })
  const old = rows.filter(r => r.before).map(r => line(r.before)), now = rows.filter(r => r.after).map(r => line(r.after))
  const pair = new Map<number, number>()
  type L = ReturnType<typeof line>
  const more = (x: any, y: any) => summaryOf({ ...rows[0], action: 'update', before: x ?? {}, after: y ?? {} }, fieldsOf({ ...rows[0], action: x && y ? 'update' : x ? 'delete' : 'insert', before: x, after: y }, names).filter(f => !SHOWN.has(f.key)))
  const tests: ((x: L, y: L) => boolean)[] = [(x, y) => x.id === y.id && same(x.sum, y.sum) && x.description === y.description, (x, y) => x.id === y.id && same(x.sum, y.sum), (x, y) => x.id === y.id]
  for (const fits of tests) now.forEach((y, j) => { if (!pair.has(j)) { const i = old.findIndex((x, n) => ![...pair.values()].includes(n) && fits(x, y)); if (i >= 0) pair.set(j, i) } })
  return [
    ...now.map((y, j) => { const x = pair.has(j) ? old[pair.get(j)!] : null; return { account: y.account, description: y.description, was: x && x.description !== y.description ? x.description : null, more: more(x?.o ?? null, y.o), before: x?.sum ?? null, after: y.sum } }),
    ...old.filter((_, i) => ![...pair.values()].includes(i)).map(x => ({ account: x.account, description: x.description, was: null, more: '', before: x.sum, after: null })),
  ]
}
