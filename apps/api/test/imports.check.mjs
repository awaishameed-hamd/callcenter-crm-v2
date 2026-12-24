// Phase 5 import wizard: every kind, checks that roll back, all-or-nothing imports, no duplicates on re-import.
// LOCAL test database only. Run after `npx nest build`, with the API env set:  node test/imports.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/@localhost:5433\//.test(process.env.DATABASE_URL)) { console.error('Refusing: not the local test database.'); process.exit(1) }
const { NestFactory } = require('@nestjs/core')
const { AppModule } = require('../dist/app.module.js')
const { TransformInterceptor } = require('../dist/common/interceptors/transform.interceptor.js')
const { GlobalExceptionFilter } = require('../dist/common/filters/http-exception.filter.js')
const { hashSecret } = require('../dist/common/crypto/password.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')

const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService), acc = app.get(AccountingService)
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`) }
const call = async (method, path, { token, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j, message: j?.message }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005
const show = r => JSON.stringify({ s: r.status, m: r.message, d: r.data }).slice(0, 600)
const users = []
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
const setSettings = async patch => {
  const cur = JSON.parse((await db.appSetting.findUnique({ where: { key: 'accounting_settings' } }))?.value ?? '{}')
  await db.appSetting.upsert({ where: { key: 'accounting_settings' }, update: { value: JSON.stringify({ ...cur, ...patch }) }, create: { key: 'accounting_settings', value: JSON.stringify(patch) } })
}
const MEMO = 'Opening balances (imported)'
try {
  await setSettings({ lockDate: null })
  const pw = 'ImportCheck#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Import ${code}`, role, managerType, attendanceApplicable: false } })
    users.push(u.id); return u
  }
  await mk('ZIM1', 'MANAGER', 'Accountant'); await mk('ZIM3', 'AGENT')
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data?.accessToken
  const T = await signIn('ZIM1'), TG = await signIn('ZIM3')
  check('Test users signed in', !!T && !!TG)
  const imp = (kind, rows, extra = {}) => call('POST', `/accounting/imports/${kind}`, { token: T, body: { rows, ...extra } })

  check('Imports: an agent is refused', (await call('POST', '/accounting/imports/accounts', { token: TG, body: { rows: [{}] } })).status === 403)
  check('Imports: an unknown kind is refused', (await imp('payroll', [{}])).status === 422)
  check('Imports: an empty file is refused', /no rows/.test((await imp('accounts', [])).message ?? ''))

  // ── Chart of accounts ──
  const nAcc = () => db.account.count({ where: { accountCode: { startsWith: '99990' } } })
  const coa = [
    { row: 2, code: '999900001', name: 'ZIM Import Bank', type: 'Asset', level2: 'Current Assets', level3: 'Bank Accounts' },
    { row: 3, code: '999900002', name: 'ZIM Import Expense', type: 'Expenses', level2: 'Operating Expenses', level3: 'Administrative Expenses' },
    { row: 4, parent: '999900002', name: 'ZIM Import Expense Sub' },
  ]
  let r = await imp('accounts', [...coa, { row: 5, code: '999900003', name: 'ZIM Bad Type', type: 'Furniture', level2: 'x', level3: 'y' }], { commit: true })
  check('Accounts: a bad row blocks the whole file', r.data?.ok === false && r.data?.committed === false && r.data?.problems?.[0]?.row === 5 && /Type must be/.test(r.data?.problems?.[0]?.message ?? '') && (await nAcc()) === 0, show(r))
  r = await imp('accounts', coa)
  check('Accounts: a clean check writes nothing and says what it will do', r.data?.ok === true && r.data?.committed === false && r.data?.added === 3 && r.data?.message === '3 accounts to add.' && (await nAcc()) === 0, show(r))
  r = await imp('accounts', coa, { commit: true })
  const sub = await db.account.findFirst({ where: { accountName: 'ZIM Import Expense Sub' } })
  check('Accounts: imported, the sub-account under its parent', r.data?.committed === true && r.data?.added === 3 && sub?.accountCode === '999900002-1' && (await db.account.findUnique({ where: { accountCode: '999900001' } }))?.level1 === 'Assets', show(r))
  r = await imp('accounts', coa, { commit: true })
  check('Accounts: the same file again adds nothing', r.data?.committed === true && r.data?.added === 0 && r.data?.skipped === 3 && (await nAcc()) === 3, show(r))

  // ── Customers and vendors ──
  r = await imp('parties', [{ row: 2, type: 'Customer', name: 'ZIM Buyer' }, { row: 3, type: 'Vendor', name: 'ZIM Seller', email: 'not-an-email' }], { commit: true })
  check('Parties: a bad email blocks the file', r.data?.committed === false && r.data?.problems?.[0]?.row === 3 && !(await db.accountingParty.count({ where: { name: { startsWith: 'ZIM ' } } })), show(r))
  const people = [{ row: 2, type: 'Customer', name: 'ZIM Buyer', email: 'buyer@example.com', termsDays: '15' }, { row: 3, type: 'vendor', name: 'ZIM Seller' }]
  r = await imp('parties', people, { commit: true })
  const taxed = await imp('parties', [{ row: 2, type: 'Vendor', name: 'ZIM Taxed', entityType: 'Company', onAtl: 'No', cnic: '3520112345671', city: 'Lahore' }], { commit: true })
  const paidTo = await db.accountingParty.findFirst({ where: { name: 'ZIM Taxed' } })
  check('A vendor comes in with what withholding needs', taxed.data?.committed === true && paidTo?.entityType === 'company' && paidTo.onAtl === false && !!paidTo.atlCheckedAt && paidTo.city === 'Lahore', show(taxed))
  const odd = await imp('parties', [{ row: 2, type: 'Vendor', name: 'ZIM Odd', onAtl: 'maybe' }], { commit: true })
  check('A filer status that is neither yes nor no is refused', !(await db.accountingParty.count({ where: { name: 'ZIM Odd' } })), show(odd))
  const buyer = await db.accountingParty.findFirst({ where: { name: 'ZIM Buyer' } }), seller = await db.accountingParty.findFirst({ where: { name: 'ZIM Seller' } })
  check('Parties: imported, vendor becomes supplier', r.data?.added === 2 && buyer?.type === 'customer' && buyer?.termsDays === 15 && seller?.type === 'supplier', show(r))
  r = await imp('parties', [{ row: 2, type: 'customer', name: 'zim buyer' }], { commit: true })
  check('Parties: re-import matches the name in any case', r.data?.added === 0 && r.data?.skipped === 1, show(r))

  // ── Opening balances ──
  const date = '2026-10-01'
  r = await imp('opening', [{ row: 2, code: '123000001', debit: '5000' }], { date })
  check('Opening: receivables are refused with a pointer to open invoices', /Open invoices and bills/.test(r.data?.problems?.[0]?.message ?? ''), show(r))
  r = await imp('opening', [{ row: 2, code: '111130001-1', debit: '5000' }], { date })
  check('Opening: a fixed asset account points at the register import, on its own row', r.data?.problems?.[0]?.row === 2 && /Fixed asset register import/.test(r.data?.problems?.[0]?.message ?? ''), show(r))
  r = await imp('opening', [{ row: 2, code: '111130001', debit: '5000' }, { row: 3, code: '000', credit: '1' }, { row: 4, code: '999900001', debit: '1', credit: '1' }], { date })
  check('Opening: heading, unknown code and both sides each reported on their row', r.data?.problemCount === 3 && r.data.problems.map(p => p.row).join() === '2,3,4' && /heading/.test(r.data.problems[0].message), show(r))
  await setSettings({ lockDate: '2026-10-31' })
  const tb = [{ row: 2, code: '999900001', debit: '100,000'.replace(',', '') }, { row: 3, code: '352000001', credit: '30000' }]
  r = await imp('opening', tb, { date, commit: true })
  check('Opening: a locked date is refused with the lock message', r.data?.committed === false && r.data?.problems?.[0]?.row === 0 && /locked up to 2026-10-31/.test(r.data?.problems?.[0]?.message ?? ''), show(r))
  await setSettings({ lockDate: null })
  r = await imp('opening', tb, { date })
  check('Opening: the check posts nothing', r.data?.ok === true && /^One journal to post with 2 balances; 70,000.00 goes to/.test(r.data?.message ?? '') && !(await db.voucher.count({ where: { memo: MEMO } })), show(r))
  r = await imp('opening', tb, { date, commit: true })
  const ob = await acc.systemAccount('openingBf')
  const jv = await db.voucher.findFirst({ where: { memo: MEMO }, include: { lines: true } })
  const sum = k => jv?.lines.reduce((s, l) => s + Number(l[k]), 0)
  check('Opening: one balanced journal, the difference on Opening Balances Brought Forward',
    r.data?.committed === true && jv && near(sum('debitPkr'), 100000) && near(sum('creditPkr'), 100000) && near(jv.lines.find(l => l.accountId === ob.id)?.creditPkr, 70000) && /70,000.00/.test(r.data?.message ?? ''), show(r))
  r = await imp('opening', tb, { date, commit: true })
  check('Opening: bringing them in twice is refused', r.status === 422 && /already brought in/.test(r.message ?? ''), show(r))

  // ── Open invoices and bills ──
  const items = [
    { row: 2, type: 'Invoice', party: 'zim buyer', number: 'OLD-101', date: '2026-09-15', amount: '25000' },
    { row: 3, type: 'Bill', party: 'ZIM Seller', number: 'S-9', date: '2026-09-20', dueDate: '2026-10-20', amount: '10000' },
  ]
  r = await imp('open-items', [...items, { row: 4, type: 'Invoice', party: 'Nobody ZIM', number: 'X', date: '2026-09-15', amount: '1' }], { commit: true })
  check('Open items: an unknown customer blocks the file', r.data?.committed === false && r.data?.problems?.[0]?.row === 4 && /Bring in customers and vendors first/.test(r.data.problems[0].message) && !(await db.voucher.count({ where: { partyId: buyer.id } })), show(r))
  r = await imp('open-items', items, { commit: true })
  const inv = await db.voucher.findFirst({ where: { partyId: buyer.id, voucherType: 'INV' }, include: { lines: true } })
  check('Open items: a real invoice due by the customer terms, against opening balances', r.data?.added === 2 && inv?.referenceNumber === 'OLD-101' && inv?.dueDate?.toISOString().slice(0, 10) === '2026-09-30' && inv.lines.some(l => l.accountId === ob.id && near(l.creditPkr, 25000)), show(r))
  r = await imp('open-items', items, { commit: true })
  check('Open items: the same file again adds nothing', r.data?.added === 0 && r.data?.skipped === 2 && (await db.voucher.count({ where: { partyId: { in: [buyer.id, seller.id] } } })) === 2, show(r))

  // ── Journals ──
  const nJv = () => db.voucher.count({ where: { memo: { startsWith: 'ZIM journal' } } })
  const jrows = [
    { row: 2, entry: 'A', date: '2026-11-05', code: '999900002-1', debit: '1500', memo: 'ZIM journal A', reference: 'J-1' },
    { row: 3, entry: 'A', date: '2026-11-05', code: '999900001', credit: '1500' },
    { row: 4, entry: 'B', date: '2026-11-06', code: '999900002-1', debit: '700', memo: 'ZIM journal B' },
    { row: 5, entry: 'B', date: '2026-11-06', code: '999900001', credit: '600' },
  ]
  r = await imp('journals', jrows, { commit: true })
  check('Journals: an unbalanced entry is named and blocks the file', r.data?.committed === false && r.data?.problemCount === 1 && /^Entry B: Total Debits must equal/.test(r.data.problems[0].message) && (await nJv()) === 0, show(r))
  r = await imp('journals', [{ row: 2, entry: 'C', date: '2026-11-05', code: '999900001', debit: '5' }, { row: 3, entry: 'C', date: '2026-11-07', code: '999900001', credit: '5' }, { row: 4, code: '999900001', debit: '1' }])
  check('Journals: two dates in one entry and a row without an entry are reported', r.data?.problemCount === 2 && r.data.problems.some(p => p.row === 3 && /more than one date/.test(p.message)) && r.data.problems.some(p => p.row === 4 && /Entry is required/.test(p.message)), show(r))
  jrows[3].credit = '700'
  r = await imp('journals', jrows, { commit: true })
  const ja = await db.voucher.findFirst({ where: { memo: 'ZIM journal A' } })
  check('Journals: two journals posted with memo and reference', r.data?.added === 2 && (await nJv()) === 2 && ja?.referenceNumber === 'J-1' && ja?.voucherType === 'JV', show(r))

  // ── Opening fixed asset register ──
  const nAssets = () => db.fixedAsset.count({ where: { serialNo: { startsWith: 'ZIM-' } } })
  const assets = [
    { row: 2, classCode: '111130001-1', name: 'ZIM Laptop 1', serialNo: 'ZIM-1', availableDate: '2025-07-01', method: 'Straight line', lifeMonths: '36', cost: '120000', accumulated: '40000' },
    { row: 3, classCode: '111130001-1', name: 'ZIM Laptop 2', serialNo: 'ZIM-2', availableDate: '2025-07-01', method: 'slm', lifeMonths: '36', cost: '90000', accumulated: '30000' },
  ]
  r = await imp('assets', [...assets, { row: 4, classCode: '111130001-1', name: 'ZIM Bad', serialNo: 'ZIM-3', availableDate: '2025-07-01', method: 'slm', lifeMonths: '36', cost: '1000', accumulated: '2000' }, { row: 5, classCode: '111130001-1', name: 'ZIM Odd', method: 'magic', cost: '1' }], { date, commit: true })
  check('Assets: each bad asset reported on its row, nothing written', r.data?.committed === false && r.data?.problems?.map(p => p.row).join() === '4,5' && /more than the cost/.test(r.data.problems[0].message) && (await nAssets()) === 0, show(r))
  r = await imp('assets', assets, { date, commit: true })
  const a1 = await db.fixedAsset.findFirst({ where: { serialNo: 'ZIM-1' } })
  const fjv = a1?.sourceVoucherId ? await db.voucher.findUnique({ where: { id: a1.sourceVoucherId }, include: { lines: true } }) : null
  check('Assets: both in the register from one balanced opening journal', r.data?.committed === true && (await nAssets()) === 2 && fjv && near(fjv.lines.reduce((s, l) => s + Number(l.debitPkr) - Number(l.creditPkr), 0), 0) && near(fjv.lines.filter(l => l.accountId === ob.id).reduce((s, l) => s + Number(l.creditPkr), 0), 140000), show(r))
  r = await imp('assets', assets.slice(0, 1), { date })
  check('Assets: a serial number already in the register is refused', /already in the register/.test(r.data?.problems?.[0]?.message ?? ''), show(r))

  // ── Budgets ──
  const rev = await db.account.findUnique({ where: { accountCode: '461000002' } })
  await db.accountingBudget.create({ data: { accountId: rev.id, fiscalYear: 2031, month: 2, amount: 777 } })
  r = await imp('budgets', [{ row: 2, code: '461000002', year: '2031', jan: '1000', feb: '', mar: '3000' }, { row: 3, code: '999900001', year: '2031', jan: '5' }], { commit: true })
  check('Budgets: a balance sheet account blocks the file', r.data?.committed === false && r.data?.problems?.[0]?.row === 3 && /revenue and expense/.test(r.data.problems[0].message), show(r))
  r = await imp('budgets', [{ row: 2, code: '461000002', year: '2031', jan: '1000', feb: '', mar: '3000' }], { commit: true })
  const bud = await db.accountingBudget.findMany({ where: { accountId: rev.id, fiscalYear: 2031 }, orderBy: { month: 'asc' } })
  check('Budgets: months saved, a blank month keeps what was there', r.data?.added === 2 && bud.map(b => `${b.month}:${Number(b.amount)}`).join() === '1:1000,2:777,3:3000', show(r))

  // ── Audit trail sees the importer ──
  const audited = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM audit_log WHERE entity = 'vouchers' AND entity_id = $1 AND user_id = $2`, ja.id, users[0])
  check('Audit: imported entries carry the user who imported them', audited[0]?.n >= 1, JSON.stringify(audited))
} finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  const parties = (await db.accountingParty.findMany({ where: { name: { startsWith: 'ZIM ' } }, select: { id: true } })).map(p => p.id)
  const assets = await db.fixedAsset.findMany({ where: { serialNo: { startsWith: 'ZIM-' } }, select: { id: true, sourceVoucherId: true } })
  const vs = await db.voucher.findMany({ where: { OR: [{ partyId: { in: parties } }, { memo: MEMO }, { memo: { startsWith: 'ZIM journal' } }, { id: { in: assets.map(a => a.sourceVoucherId).filter(Boolean) } }] }, select: { id: true } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id))).catch(e => console.log('cleanup vouchers', e.message))
  await db.fixedAsset.deleteMany({ where: { id: { in: assets.map(a => a.id) } } }).catch(e => console.log('cleanup assets', e.message))
  await db.accountingParty.deleteMany({ where: { id: { in: parties } } })
  await db.accountingBudget.deleteMany({ where: { fiscalYear: 2031 } })
  await db.account.deleteMany({ where: { accountCode: { startsWith: '999900002-' } } })
  await db.account.deleteMany({ where: { accountCode: { startsWith: '99990' } } }).catch(e => console.log('cleanup accounts', e.message))
  await db.refreshToken.deleteMany({ where: { userId: { in: users } } })
  await db.user.deleteMany({ where: { id: { in: users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
