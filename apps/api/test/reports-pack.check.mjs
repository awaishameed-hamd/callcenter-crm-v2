// Phase 6 reports pack against known entries in 2019 (a year with nothing else in it). LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/reports-pack.check.mjs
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
const { PACK_KEYS } = require('../dist/modules/accounting/reports-pack.service.js')
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')
const { actorStore } = require('../dist/common/actor-context.js')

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
const J = v => String(JSON.stringify(v)).slice(0, 900)
const Y = { gte: new Date('2019-01-01'), lte: new Date('2019-12-31') }
const users = []
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
if (await db.voucher.count({ where: { date: { lte: Y.lte } } })) { console.error('Refusing: the test database already has entries up to 2019.'); process.exit(1) }
try {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: JSON.stringify({ ...JSON.parse(before.value), lockDate: null }) } })
  const pw = 'PackCheck#2026'
  for (const [code, role, managerType] of [['ZRP1', 'MANAGER', 'Accountant'], ['ZRP3', 'AGENT', null]])
    users.push((await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Pack ${code}`, role, managerType, attendanceApplicable: false } })).id)
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data?.accessToken
  const T = await signIn('ZRP1'), TG = await signIn('ZRP3')
  const code = async c => (await db.account.findUnique({ where: { accountCode: c } })).id
  const [BANK, CAPITAL, SALES, DIRECT, RENT, DEP, ACCDEP, LAPTOPS] = await Promise.all(['122000001-1', '231000001', '461000002', '571000001', '592000001', '571000006', '111230001', '111130001-1'].map(code))
  const post = body => call('POST', '/accounting/vouchers', { token: T, body: { currency: 'PKR', ...body } })
  // The register keeps asset accounts, so these two entries go in directly
  const direct = (number, date, dr, cr, amount) => db.voucher.create({ data: { voucherNumber: number, voucherType: 'JV', date: new Date(date), currency: 'PKR', exchangeRate: 1, status: 'posted', createdById: users[0], memo: 'ZRP direct',
    lines: { create: [{ accountId: dr, debitPkr: amount, creditPkr: 0, currency: 'PKR', exchangeRate: 1 }, { accountId: cr, debitPkr: 0, creditPkr: amount, currency: 'PKR', exchangeRate: 1 }] } } })

  const cust = await call('POST', '/accounting/parties', { token: T, body: { name: 'ZRP Customer', type: 'customer' } })
  const vend = await call('POST', '/accounting/parties', { token: T, body: { name: 'ZRP Vendor', type: 'supplier' } })
  const cap = await post({ formType: 'journal', date: '2019-01-05', memo: 'ZRP capital', lines: [{ accountId: BANK, debit: 100000 }, { accountId: CAPITAL, credit: 100000 }] })
  const inv = await post({ formType: 'invoice', date: '2019-02-10', partyId: cust.data.id, lines: [{ accountId: SALES, amount: 40000 }] })
  const bill = await post({ formType: 'bill', date: '2019-02-15', partyId: vend.data.id, lines: [{ accountId: RENT, amount: 10000 }] })
  const rp = await call('POST', '/accounting/receive-payment', { token: T, body: { partyId: cust.data.id, date: '2019-03-01', amount: 25000, depositToId: BANK, method: 'Cheque', reference: 'CQ-5', applications: [{ targetId: inv.data?.id, amount: 25000 }] } })
  const pay = await post({ formType: 'cheque', date: '2019-04-01', paymentAccountId: BANK, paymentMethod: 'Cheque', referenceNumber: 'CHQ-9', memo: 'ZRP voip', lines: [{ accountId: DIRECT, amount: 5000 }] })
  const cm = await post({ formType: 'credit_memo', date: '2019-05-01', partyId: cust.data.id, paymentMethod: 'Sales return', lines: [{ accountId: SALES, amount: 4000 }] })
  await direct('ZRP-DEP', '2019-06-30', DEP, ACCDEP, 3000)
  await direct('ZRP-FA', '2019-01-10', LAPTOPS, BANK, 12000)
  const gone = await post({ formType: 'journal', date: '2019-07-01', memo: 'ZRP deleted', lines: [{ accountId: RENT, debit: 111 }, { accountId: BANK, credit: 111 }] })
  await actorStore.run(users[0], () => db.$transaction(tx => acc.vouchersDeleteIn(tx, [gone.data.id])))
  check('Fixtures posted', [cap, inv, bill, rp, pay, cm, gone].every(x => x.status === 201 && x.data?.id), J([cap, inv, bill, rp, pay, cm, gone].map(x => [x.status, x.message])))

  const pack = async (k, q = {}) => (await call('GET', `/accounting/reports/pack/${k}?${new URLSearchParams({ from: '2019-01-01', to: '2019-12-31', asOf: '2019-12-31', ...q })}`, { token: T }))
  const find = (r, key, v) => r.data?.rows?.find(x => x[key] === v)

  check('Pack: an agent is refused', (await call('GET', '/accounting/reports/pack/ratios', { token: TG })).status === 403)
  check('Pack: an unknown report is refused', (await pack('nothing')).status === 422)
  check('Pack: From after To is refused', (await pack('ratios', { from: '2020-01-01' })).status === 422)
  const all = await Promise.all(PACK_KEYS.map(async k => [k, await pack(k)]))
  check('Pack: every report answers with columns and rows whose keys match', all.every(([, r]) => r.status === 200 && r.data.columns.length && Array.isArray(r.data.rows)
    && r.data.rows.filter(x => x._kind !== 'head').every(x => Object.keys(x).some(k => r.data.columns.some(c => c.key === k)))), J(all.filter(([, r]) => r.status !== 200).map(([k, r]) => [k, r.status, r.message])))

  // ── Profit and loss by month ──
  let r = await pack('pnl-months')
  const net = find(r, 'account', 'Net profit'), rev = find(r, 'account', 'Total revenue'), gross = find(r, 'account', 'Gross profit')
  check('P&L by month: 12 columns, revenue less the credit note, gross and net profit', r.data.columns.length === 15 && near(rev.total, 36000) && near(rev.p1, 40000) && near(rev.p4, -4000) && near(gross.total, 31000) && near(net.total, 18000) && near(net.p5, -3000), J([rev, gross, net]))
  check('P&L by month: % of income', near(net.pct, 50) && near(rev.pct, 100), J(net))
  r = await pack('pnl-months', { by: 'quarter', from: '2019-02-01' })
  check('P&L by quarter: quarters from a mid-quarter start', r.data.columns.slice(1, 5).map(c => c.label).join() === 'Q1 2019,Q2 2019,Q3 2019,Q4 2019' && near(find(r, 'account', 'Net profit').p0, 30000) && near(find(r, 'account', 'Net profit').p1, -12000), J(find(r, 'account', 'Net profit')))
  const pnl = await acc.pnlData('2019-01-01', '2019-12-31')
  check('P&L by month ties to the Profit and Loss report', near(pnl.netProfit, net.total))

  // ── Balance sheet, equity, cash flow ──
  r = await pack('bs-compare', { cmpAsOf: '2019-02-28' })
  const ta = find(r, 'account', 'Total assets'), le = find(r, 'account', 'Total liabilities and equity')
  check('Balance sheet comparison balances on both dates', near(ta.current, 128000) && near(ta.current, le.current) && near(ta.compare, le.compare) && near(ta.compare, 140000) && near(ta.change, -12000), J([ta, le]))
  r = await pack('equity', { from: '2019-02-01' })
  const eq = find(r, 'account', 'Total equity'), earn = find(r, 'account', 'Earnings not yet closed')
  check('Changes in equity: opening, profit and closing', near(eq.opening, 100000) && near(eq.closing, 118000) && near(earn.added, 18000), J([eq, earn]))
  r = await pack('cash-flow')
  const cf = k => find(r, 'item', k)?.amount
  check('Cash flow: operating, investing and financing', near(cf('Net cash from operating activities'), 20000) && near(cf('Net cash from investing activities'), -12000) && near(cf('Net cash from financing activities'), 100000), J(r.data.rows))
  check('Cash flow: ties to the cash balance', near(cf('Net change in cash'), 108000) && near(cf('Cash at 31 Dec 2019'), 108000) && !r.data.note, J([r.data.rows.slice(-3), r.data.note]))
  const live = await call('GET', '/accounting/reports/pack/cash-flow?from=2026-01-01&to=2026-12-31', { token: T })
  check('Cash flow: ties on the whole of 2026 too', live.status === 200 && !live.data.note, J(live.data.note))
  r = await pack('ratios')
  const ratio = k => find(r, 'ratio', k)?.value
  check('Ratios', ratio('Gross margin') === '86.1%' && ratio('Net margin') === '50.0%' && ratio('Current ratio') === '11.90' && ratio('Debt to equity') === '0.08', J(r.data.rows))
  r = await pack('ratios', { from: '2018-01-01', to: '2018-12-31' })
  check('Ratios: nothing to divide by says so', r.data.rows.every(x => x.value === 'Not available'), J(r.data.rows))

  // ── Budgets: February to April 2019, rent 12,000 a month and sales 50,000 in February ──
  await db.accountingBudget.createMany({ data: [[RENT, 2, 12000], [RENT, 3, 12000], [RENT, 5, 999], [SALES, 2, 50000]].map(([accountId, month, amount]) => ({ accountId, month, amount, fiscalYear: 2019 })) })
  r = await pack('budget', { from: '2019-02-20', to: '2019-04-02' })
  const bRent = r.data.rows.find(x => x._account === RENT), bNet = find(r, 'account', 'Net profit')
  check('Budget: whole months, better or worse by side', near(bRent.budget, 24000) && near(bRent.actual, 10000) && near(bRent.variance, 14000) && near(find(r, 'account', 'Total revenue').variance, -10000) && near(bNet.budget, 26000) && near(bNet.actual, 25000) && near(bNet.variance, -1000), J(r.data.rows))
  const proj = await db.project.create({ data: { code: 'ZRP', name: 'ZRP Project', budget: 8000 } })
  await db.voucherLine.updateMany({ where: { voucherId: bill.data.id, accountId: RENT }, data: { projectId: proj.id } })
  r = await pack('project-budget')
  const pj = find(r, 'project', 'ZRP Project')
  check('Project budget: spent, left and % used', near(pj.spent, 10000) && near(pj.left, -2000) && near(pj.used, 125), J(pj))

  // ── Customers and vendors ──
  r = await pack('sales-by-customer')
  check('Sales by customer: invoices less credit notes', near(find(r, 'name', 'ZRP Customer')?.total, 36000) && find(r, 'name', 'ZRP Customer')?.count === 1 && near(find(r, 'name', 'Total').total, 36000), J(r.data.rows))
  r = await pack('purchases-by-vendor')
  check('Purchases by vendor', near(find(r, 'name', 'ZRP Vendor')?.total, 10000), J(r.data.rows))
  r = await pack('open-invoices')
  check('Open invoices: what is left, with its days overdue', near(find(r, 'number', inv.data.voucherNumber)?.open, 15000) && find(r, 'number', inv.data.voucherNumber)?.daysOverdue > 2000, J(find(r, 'number', inv.data.voucherNumber)))
  r = await pack('customer-balances')
  check('Customer balances: open less the credit held', near(find(r, 'name', 'ZRP Customer')?.balance, 11000), J(find(r, 'name', 'ZRP Customer')))
  r = await pack('vendor-balances')
  check('Vendor balances', near(find(r, 'name', 'ZRP Vendor')?.balance, 10000), J(find(r, 'name', 'ZRP Vendor')))
  r = await pack('unpaid-bills')
  check('Unpaid bills', near(find(r, 'number', bill.data.voucherNumber)?.open, 10000))
  r = await pack('invoice-list')
  check('Invoice list: only this period', r.data.rows.length === 1 && r.data.rows[0].status === 'Overdue' && r.data.rows[0]._voucher === inv.data.id, J(r.data.rows))
  r = await pack('collections')
  check('Collections: applied to the invoice', r.data.rows.length === 1 && r.data.rows[0].applied === inv.data.voucherNumber && near(r.data.rows[0].total, 25000), J(r.data.rows))

  // ── Banking ──
  r = await pack('uncleared')
  check('Uncleared: money out and in', near(r.data.rows.at(-1).out, 17000) && near(r.data.rows.at(-1).in, 125000), J(r.data.rows.at(-1)))
  r = await pack('deposits')
  check('Deposit detail', near(r.data.rows.at(-1).amount, 125000), J(r.data.rows))
  r = await pack('cheques')
  check('Cheque register: the cheque number and total', r.data.rows.some(x => x.reference === 'CHQ-9' && near(x.amount, 5000)) && near(r.data.rows.at(-1).amount, 17000), J(r.data.rows))

  // ── Accountant ──
  r = await pack('day-book')
  check('Journal: debits equal credits', near(r.data.rows.at(-1).debit, r.data.rows.at(-1).credit) && near(r.data.rows.at(-1).debit, 199000), J(r.data.rows.at(-1)))
  r = await pack('txn-list')
  check('Transaction list: 8 entries, none deleted', r.data.rows.length === 8 && !r.data.rows.some(x => x.memo === 'ZRP deleted'), J(r.data.rows.length))
  r = await pack('tb-compare', { cmpAsOf: '2019-01-31' })
  const tb = r.data.rows.at(-1)
  check('Trial balance comparison balances on both dates', near(tb.debit, tb.credit) && near(tb.cmpDebit, tb.cmpCredit) && near(tb.cmpDebit, 100000) && near(tb.change, 0), J(tb))
  r = await pack('account-list')
  check('Account list: balances and headings', near(find(r, 'code', '122000001-1')?.balance, 108000) && find(r, 'code', '122000001')?.kind === 'Heading' && !find(r, 'code', '122000001')?._account)
  const today = new Date().toISOString().slice(0, 10)
  r = await call('GET', `/accounting/reports/pack/voided?from=${today}&to=${today}`, { token: T })
  check('Reversed and deleted: the deleted entry with who deleted it', r.data?.rows?.some(x => x.what === 'Deleted' && x.number === gone.data.voucherNumber && x.by.startsWith('Pack ZRP1') && x.date === '2019-07-01'), J(r.data?.rows?.slice(-2)))
  // Income outside the business stays below gross profit
  const disc = await db.account.findFirst({ where: { accountName: 'Discount Received' } })
  await post({ formType: 'journal', date: '2019-12-15', memo: 'ZRP discount', lines: [{ accountId: BANK, debit: 600 }, { accountId: disc.id, credit: 600 }] })
  r = await pack('pnl-months')
  check('Other income is in net profit, not gross profit', near(find(r, 'account', 'Gross profit').p11, 0) && near(find(r, 'account', 'Total revenue').total, 36000) && near(find(r, 'account', 'Net profit').p11, 600) && near((await acc.pnlData('2019-01-01', '2019-12-31')).netProfit, find(r, 'account', 'Net profit').total), J(r.data.rows))
  r = await pack('ratios')
  check('Ratios: other income is in the net margin only', find(r, 'ratio', 'Gross margin').value === '86.1%' && find(r, 'ratio', 'Net margin').value === '51.7%', J(r.data.rows))
  // Last, as a reversal adds entries of its own
  const wrong = await post({ formType: 'journal', date: '2019-08-01', memo: 'ZRP wrong', lines: [{ accountId: RENT, debit: 50 }, { accountId: BANK, credit: 50 }] })
  const rev1 = await call('POST', `/accounting/vouchers/${wrong.data?.id}/reverse`, { token: T })
  r = await pack('voided')
  check('Reversed and deleted: the reversed entry is listed', rev1.status < 300 && r.data.rows.some(x => x.what === 'Reversed' && x._voucher === wrong.data.id), J([rev1.status, rev1.message, r.data.rows]))
} catch (e) { bad++; console.log('CRASH', e) } finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  await db.voucher.deleteMany({ where: { reversalOf: { date: Y } } })
  const vs = await db.voucher.findMany({ where: { date: Y }, select: { id: true } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id))).catch(e => console.log('cleanup', e.message))
  await db.voucher.deleteMany({ where: { date: Y } }).catch(e => console.log('cleanup rest', e.message))
  await db.accountingParty.deleteMany({ where: { name: { startsWith: 'ZRP ' } } })
  await db.accountingBudget.deleteMany({ where: { fiscalYear: 2019 } })
  await db.project.deleteMany({ where: { code: 'ZRP' } })
  await db.voucherSequence.deleteMany({ where: { fiscalYear: 2019 } })
  await db.refreshToken.deleteMany({ where: { userId: { in: users } } })
  await db.user.deleteMany({ where: { id: { in: users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
