// One whole business month through every accounting feature, then every report must tie out: capital, a laptop, a quote
// that becomes an invoice with GST, a bill with GST, payment with withholding tax and its CPR, the customer's payment with
// tax held back, payroll with the statutory items on, depreciation, the bank statement matched and reconciled to 0.00, and
// the month locked. For an EMPTY local test database only, because the reports must hold nothing else:
//   TEST_DB=full_month bash test/reset-db.sh, then with DATABASE_URL on it: node test/fixture.mjs && node test/full-month.mjs
import { createRequire } from 'module'
import { randomBytes } from 'crypto'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/@localhost:5433\//.test(process.env.DATABASE_URL ?? '')) { console.error('Refusing: not the local test database.'); process.exit(1) }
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
if (await db.voucher.count()) { console.error('Refusing: this database already has entries.'); process.exit(1) }

let ok = 0, bad = 0
const J = v => String(JSON.stringify(v)).slice(0, 700)
const check = (name, cond, extra) => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + J(extra)}`) }
const same = (name, got, want) => check(name, Object.keys(want).every(k => Math.abs(Number(got[k]) - want[k]) < 0.005), { got, want })
const send = token => async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j, message: j?.message }
}
const must = (name, r) => { check(name, r.status < 300, r.message ?? r.data); if (r.status >= 300) throw new Error(`Stopped at: ${name}`); return r.data }
const r2 = n => Math.round(n * 100) / 100
const [FROM, TO, MONTH] = ['2026-11-01', '2026-11-30', '2026-11']

try {
  const pw = randomBytes(18).toString('base64url')
  const user = (userCode, role, more = {}) => hashSecret(pw).then(password => db.user.create({ data: { userCode, role, password, displayName: `Month ${userCode}`, attendanceApplicable: false, ...more } }))
  await user('FM-ACC', 'MANAGER', { managerType: 'Accountant' }); await user('FM-ADM', 'ADMIN')
  const worker = await user('FM-A1', 'AGENT', { basicSalary: 200000, dateOfJoining: new Date(FROM) })
  const signIn = async code => send((await send()('POST', '/auth/login', { identifier: code, password: pw })).data?.accessToken)
  const T = await signIn('FM-ACC'), ADMIN = await signIn('FM-ADM')
  const account = async where => (await db.account.findFirstOrThrow({ where: { isPosting: true, isActive: true, ...where } })).id
  const BANK = await account({ accountCode: '122000001-1' }), CAPITAL = await account({ accountCode: '231000001' }), SALES = await account({ accountCode: '461000002' })
  const RENT = await account({ accountCode: '592000001' }), LAPTOPS = await account({ accountCode: '111130001-1' })
  const CHARGES = await account({ accountName: { contains: 'bank charges', mode: 'insensitive' } })
  const post = (name, body) => T('POST', '/accounting/vouchers', { currency: 'PKR', ...body }).then(r => must(name, r))

  // ── Settings: sales tax and withholding on, every statutory payroll item on ──
  must('Settings: tax on', await ADMIN('PUT', '/accounting/settings', { taxEnabled: true }))
  const st = must('Payroll: statutory setup opens', await T('GET', '/payroll/statutory'))
  const { accounts: _a, ...plain } = st
  must('Payroll: every statutory item on', await ADMIN('PUT', '/payroll/statutory', { ...plain, ...Object.fromEntries(['tax', 'eobi', 'pessi', 'pf', 'gratuity', 'loans', 'settlement'].map(k => [k, { ...plain[k], on: true }])) }))
  const codes = must('Tax: codes', await T('GET', '/accounting/tax/codes'))
  const GSTOUT = codes.find(c => c.kind === 'sales' && Number(c.rate) === 18), GSTIN = codes.find(c => c.kind === 'purchase' && Number(c.rate) === 18)
  const GOODS = codes.find(c => c.kind === 'wht_deducted' && c.section === '153(1)(a)' && !/steel|cement|cotton|rice/i.test(c.name)), HELD = codes.find(c => c.kind === 'wht_suffered')
  check('Tax: the codes this month needs are there', GSTOUT && GSTIN && GOODS && HELD, [GSTOUT?.name, GSTIN?.name, GOODS?.name, HELD?.name])

  // ── The month ──
  const cap = await post('1 Nov: capital 5,000,000', { formType: 'journal', date: FROM, memo: 'Capital', lines: [{ accountId: BANK, debit: 5000000 }, { accountId: CAPITAL, credit: 5000000 }] })
  const lap = await post('1 Nov: laptop 120,000 into the asset register', { formType: 'expense', date: FROM, memo: 'Laptop', paymentAccountId: BANK, lines: [{ accountId: LAPTOPS, amount: 120000, assets: [{ action: 'add', amount: 120000, asset: { name: 'Laptop', availableDate: FROM, method: 'slm', lifeMonths: 12 } }] }] })
  const cust = must('Customer', await T('POST', '/accounting/parties', { name: 'Month Customer', type: 'customer', taxNumber: '1234567-8' }))
  const vend = must('Vendor', await T('POST', '/accounting/parties', { name: 'Month Vendor', type: 'supplier', entityType: 'company', onAtl: true, taxNumber: '7654321-0' }))
  const sale = { partyId: cust.id, amountsAre: 'exclusive', memo: 'Call centre services', lines: [{ accountId: SALES, amount: 1000000, description: 'Call centre services', taxCodeId: GSTOUT.id }] }
  const quote = must('3 Nov: quote 1,000,000 plus GST', await T('POST', '/accounting/papers/quotes', { ...sale, date: '2026-11-03', dueDate: TO }))
  must('Quote accepted', await T('POST', `/accounting/papers/item/${quote.id}/status`, { status: 'accepted' }))
  const inv = must('5 Nov: the quote becomes an invoice', await T('POST', `/accounting/papers/item/${quote.id}/convert`, { ...sale, date: '2026-11-05', dueDate: TO, currency: 'PKR' }))
  const bill = await post('10 Nov: bill 200,000 plus GST', { formType: 'bill', date: '2026-11-10', memo: 'Supplies', partyId: vend.id, amountsAre: 'exclusive', lines: [{ accountId: RENT, amount: 200000, taxCodeId: GSTIN.id, description: 'Supplies' }] })
  same('Invoice 1,180,000 and bill 236,000', { inv: inv.total, bill: bill.total }, { inv: 1180000, bill: 236000 })
  const paid = must('15 Nov: bill paid, 5% withheld on goods', await T('POST', '/accounting/pay-bills', { paymentAccountId: BANK, date: '2026-11-15', applications: [{ targetId: bill.id, amount: 236000 }], withholding: [{ partyId: vend.id, codeId: GOODS.id }] }))[0]
  const held = await db.withholding.findMany({ where: { voucherId: paid.id } })
  same('Withheld 11,800', { tax: held[0]?.tax }, { tax: 11800 })
  const got = must('20 Nov: the customer pays, holding back tax', await T('POST', '/accounting/receive-payment', { partyId: cust.id, date: '2026-11-20', amount: 1180000, depositToId: BANK, whtCodeId: HELD.id, applications: [{ targetId: inv.id, amount: 1180000 }] }))
  const advance = r2(1180000 * Number(HELD.rate) / 100), received = 1180000 - advance
  must('Tax slip prepared', await T('POST', '/accounting/tax/deposits', { ids: held.map(h => h.id), each: 'section' }))
  const slips = must('Tax slips', await T('GET', `/accounting/tax/deposits?month=${MONTH}`))
  must('CPR typed in', await T('PUT', '/accounting/tax/deposits/numbers', { rows: slips.map((s, i) => ({ id: s.id, psid: `PSID${i}`, cprNo: `IT-20261128-0101-${i}` })) }))
  must('28 Nov: tax deposited', await T('POST', '/accounting/tax/deposits/pay', { ids: slips.map(s => s.id), date: '2026-11-28', paymentAccountId: BANK }))

  must('Payroll sent', await T('POST', `/payroll/runs/${MONTH}/submit`))
  must('Payroll approved', await ADMIN('POST', `/payroll/runs/${MONTH}/approve`))
  const slip = must('Payroll sheet', await T('GET', `/payroll/runs/${MONTH}`)).lines.find(l => l.userId === worker.id)
  const kept = Object.values(slip.items).reduce((t, n) => t + n, 0), onTop = Object.values(slip.employer).reduce((t, n) => t + n, 0)
  check('Payroll: 200,000 gross, tax, EOBI and fund taken, the company side on top', slip.gross === 200000 && slip.items.payroll_item_income_tax > 0 && slip.items.payroll_item_eobi === 400 && slip.items.payroll_item_pf === 16660
    && slip.employer.payroll_item_eobi_employer === 2000 && slip.net === 200000 - kept, slip)
  const owed = must('Payroll account', await T('GET', '/payroll/payable-account')).id
  must('30 Nov: salary paid', await T('POST', `/payroll/runs/${MONTH}/pay`, { people: [{ userId: worker.id, amount: slip.net }], voucher: { formType: 'expense', date: TO, currency: 'PKR', paymentAccountId: BANK, lines: [{ accountId: owed, amount: slip.net }] } }))
  must('Depreciation posted', await T('POST', '/accounting/fixed-assets/runs'))

  // ── The bank statement, as the bank would send it: one line, the charge, is not in the books yet ──
  const rows = [
    { date: FROM, amount: 5000000, description: 'CASH DEPOSIT' }, { date: '2026-11-02', amount: -120000, description: 'POS HALL ROAD' }, { date: '2026-11-16', amount: -224200, description: 'IBFT MONTH VENDOR' },
    { date: '2026-11-20', amount: received, description: 'IBFT MONTH CUSTOMER' }, { date: '2026-11-28', amount: -11800, description: 'FBR TAX' }, { date: TO, amount: -500, description: 'SERVICE CHARGES' }, { date: TO, amount: -slip.net, description: 'SALARY' },
  ]
  const closing = r2(rows.reduce((t, r) => t + r.amount, 0))
  same('Statement imported', must('Import', await T('POST', `/accounting/banking/${BANK}/import`, { rows })), { imported: 7 })
  const feed = must('For review', await T('GET', `/accounting/banking/${BANK}/lines?status=review`)).rows
  const known = feed.filter(r => r.matches?.length === 1), charge = feed.find(r => r.amount === -500)
  check('Six lines find their entry, the charge finds none', known.length === 6 && charge && !charge.matches?.length, feed.map(r => [r.description, r.matches?.length]))
  for (const r of known) must(`Matched: ${r.description}`, await T('POST', `/accounting/banking/lines/${r.id}/match`, { lineId: r.matches[0].lineId }))
  must('The charge added from the statement', await T('POST', `/accounting/banking/lines/${charge.id}/add`, { lines: [{ accountId: CHARGES, amount: 500 }] }))
  const R = `/accounting/banking/${BANK}/reconcile`
  const open = must('Reconciliation started', await T('POST', R, { statementDate: TO, endingBalance: closing }))
  check('Everything matched is already ticked', open.lines.length === 7 && open.lines.every(l => l.cleared), open.lines)
  must('Reconciled to 0.00', await T('POST', `${R}/finish`))

  // ── The month is closed ──
  must('Books locked to 30 Nov', await ADMIN('PUT', '/accounting/settings', { lockDate: TO }))
  const late = [
    ['a new entry', await T('POST', '/accounting/vouchers', { formType: 'journal', currency: 'PKR', date: TO, lines: [{ accountId: RENT, debit: 1 }, { accountId: BANK, credit: 1 }] })],
    ['deleting the invoice', await T('DELETE', `/accounting/vouchers/${inv.id}`)],
    ['taking payroll back', await ADMIN('POST', `/payroll/runs/${MONTH}/undo-approval`)],
  ]
  for (const [what, r] of late) check(`Locked: ${what} is refused`, r.status >= 400 && r.status < 500, r)

  // ── Every report says the same ──
  const get = async path => must(path.split('?')[0], await T('GET', path))
  const pack = async key => get(`/accounting/reports/pack/${key}?from=${FROM}&to=${TO}&asOf=${TO}`)
  const tb = await get(`/accounting/tb?from=${FROM}&asOf=${TO}`), pnl = await acc.pnlData(FROM, TO), bs = await get(`/accounting/reports/balance-sheet?asOf=${TO}`)
  const tbOf = id => { const r = tb.rows.find(x => x.accountId === id); return r ? r.clDebit - r.clCredit : 0 }
  const expense = 200000 + 10000 + 200000 + onTop + 500
  check('Trial balance: debits equal credits', tb.balanced && tb.totalClDebit > 0, tb)
  same('Profit and loss', pnl, { totalRevenue: 1000000, totalExpense: expense, netProfit: 1000000 - expense })
  const sheet = bs.current ?? bs
  same('Balance sheet: bank, GST paid, tax held back and the laptop less a month', sheet, { totalAssets: closing + 36000 + advance + 110000 })
  same('Balance sheet: assets equal liabilities and equity', { d: sheet.totalAssets - sheet.totalLiabilities - sheet.totalEquity, equity: sheet.totalEquity }, { d: 0, equity: 5000000 + 1000000 - expense })
  same('Liabilities: GST collected, and the payroll tax, EOBI, fund and gratuity', sheet, { totalLiabilities: 180000 + kept + onTop })
  same('The bank account is the statement', { bank: tbOf(BANK) }, { bank: closing })
  const cash = await pack('cash-flow'), line = k => cash.rows.find(r => r.item === k)?.amount
  check('Cash flow has nothing unexplained', !cash.note, cash.note)
  same('Cash flow ends on the bank balance', { change: line('Net change in cash'), end: line('Cash at 30 Nov 2026'), financing: line('Net cash from financing activities'), investing: line('Net cash from investing activities') }, { change: closing, end: closing, financing: 5000000, investing: -120000 })
  const tax = await get(`/accounting/tax/summary?from=${FROM}&to=${TO}`)
  same('Tax summary', tax, { output: 180000, input: 36000, payable: 144000, whtDeducted: 11800, whtSuffered: advance })
  const [months, equity, ar, ap] = [await pack('pnl-months'), await pack('equity'), await pack('open-invoices'), await pack('unpaid-bills')]
  same('P&L by month and changes in equity agree', { net: months.rows.find(r => r.account === 'Net profit')?.total, eq: equity.rows.find(r => r.account === 'Total equity')?.closing }, { net: 1000000 - expense, eq: sheet.totalEquity })
  check('No invoice and no bill left open', ![...ar.rows, ...ap.rows].some(r => r.number), [ar.rows, ap.rows])

  // ── Who did what ──
  const all = await db.voucher.findMany({ where: { status: 'posted' }, select: { id: true, voucherNumber: true } })
  const seen = await Promise.all(all.map(async v => [(await T('GET', `/accounting/vouchers/${v.id}/history`)).data, v.voucherNumber]))
  check(`Audit trail: all ${all.length} entries show who made them`, all.length >= 10 && seen.every(([h]) => h.some(g => /^Month FM-/.test(g.user) && g.rows.some(r => r.entity === 'vouchers' && r.action === 'insert'))), seen.filter(([h]) => !h.some(g => /^Month FM-/.test(g.user))).map(([, n]) => n))
  const trail = must('Audit trail', await T('GET', '/accounting/audit?page=1'))
  check('Audit trail: the lock is in it, with the admin who set it', JSON.stringify(trail).includes('lockDate') && (trail.data ?? trail).some?.(g => g.user === 'Month FM-ADM'), Object.keys(trail))
  check('The entries made from the capital, laptop and customer payment are three of them', [cap, lap, got].every(x => all.some(v => v.id === x.id)), 0)
} catch (e) { bad++; console.log('CRASH', e.message) }
console.log(`${ok} passed, ${bad} failed`)
await app.close()
process.exit(bad ? 1 : 0)
