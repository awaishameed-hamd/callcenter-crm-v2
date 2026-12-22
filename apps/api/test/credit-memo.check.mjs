// Checks the Credit Memo voucher (CM) against the LOCAL test database, never production.
// Run after `npx nest build`: node test/credit-memo.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { ArApService } = require('../dist/modules/accounting/ar-ap.service.js')

const db = new PrismaClient()
const acc = new AccountingService(db), arap = new ArApService(db, acc)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const RUN = Date.now().toString(36).toUpperCase(), date = '2026-12-19'
const user = (await db.user.findFirst({ select: { id: true } })).id
const income = await db.account.findFirst({ where: { accountType: 'revenue', isPosting: true, level2: 'Operating Revenue', NOT: { accountName: { contains: 'sales return', mode: 'insensitive' } } } })
const party = (name, currency) => db.accountingParty.create({ data: { name: `${name} ${RUN}`, type: 'customer', currency, termsDays: 0 } })
const cust = await party('CM Customer', 'PKR'), usd = await party('CM US Customer', 'USD'), other = await party('CM Other', 'PKR')
const invoice = (p, amount, extra = {}) => acc.vouchersStore(user, { formType: 'invoice', date, currency: p.currency, partyId: p.id, lines: [{ accountId: income.id, amount }], ...extra })
const { badDebt, salesReturn } = await arap.creditMemoAccounts()
check('bad debts and sales returns accounts exist, once', badDebt.accountType === 'expense' && salesReturn.accountType === 'revenue' && (await arap.creditMemoAccounts()).badDebt.id === badDebt.id, { badDebt, salesReturn })
const memo = (p, reason, accountId, amount, applications = [], extra = {}) => arap.creditMemo(user, { partyId: p.id, date, currency: p.currency, reason, lines: [{ accountId, amount }], applications, ...extra })
const lines = (id) => db.voucherLine.findMany({ where: { voucherId: id }, include: { account: true } })
const detail = (p) => arap.partyDetail(p.id, 'customer')
const bal = async (id) => { const t = (await acc.lineTotals({ accountId: id })).get(id) ?? { d: 0, c: 0 }; return t.d - t.c }

const i1 = await invoice(cust, 100000), i2 = await invoice(cust, 50000)
const bd0 = await bal(badDebt.id)
const cm1 = await memo(cust, 'Bad debt', badDebt.id, 100000, [{ targetId: i1.id, amount: 100000 }])
check('bad debt is a write-off: own number, WO and the year', /^WO-2026-\d{5}$/.test(cm1.voucherNumber), cm1)
let ls = await lines(cm1.id)
check('Dr Bad Debts, Cr Receivable, balanced', ls.length === 2 && near(ls.find(l => l.accountId === badDebt.id)?.debitPkr, 100000) && near(ls.find(l => l.account.level3 === 'Accounts Receivable')?.creditPkr, 100000) && near(await bal(badDebt.id) - bd0, 100000), ls)
let d = await detail(cust)
const t = (id) => d.transactions.find(x => x.id === id)
check('invoice 1 Written off, customer owes 50,000', t(i1.id).status === 'Written off' && near(d.totals.balance, 50000) && t(cm1.id).status === 'Written off' && t(cm1.id).method === 'Bad debt', d.totals)

const cm2 = await memo(cust, 'Sales return', salesReturn.id, 70000, [{ targetId: i2.id, amount: 50000 }])
d = await detail(cust)
check('more than the invoice: 20,000 stays as credit', near(d.totals.credit, 20000) && near(d.totals.balance, -20000) && t(cm2.id).status === 'Partially applied' && near(d.statement[0].balance, -20000), d.totals)
check('listed with the credits to apply', (await arap.openItems(cust.id, 'customer')).credits.some(c => c.id === cm2.id && near(c.unapplied, 20000)))
const i3 = await invoice(cust, 15000)
await arap.applyPayment(user, cm2.id, { applications: [{ targetId: i3.id, amount: 15000 }] })
d = await detail(cust)
check('leftover credit applied to a later invoice', t(i3.id).status === 'Credited' && near(d.totals.credit, 5000), d.totals)
check('not counted as money received', near(d.totals.paid, 0) && near((await arap.centre('customer', { search: cust.name })).summary.paid.amount, 0), d.totals)

const count = await db.voucher.count({ where: { partyId: { in: [cust.id, other.id] } } })
const i4 = await invoice(other, 1000)
check('over an invoice: refused, nothing saved', !!(await refused(() => memo(other, 'Bad debt', badDebt.id, 5000, [{ targetId: i4.id, amount: 1001 }]))) && (await db.voucher.count({ where: { partyId: { in: [cust.id, other.id] } } })) === count + 1)
check('applying more than the memo: refused', !!(await refused(() => memo(other, 'Bad debt', badDebt.id, 500, [{ targetId: i4.id, amount: 600 }]))))
check("another customer's invoice: refused", !!(await refused(() => memo(cust, 'Bad debt', badDebt.id, 500, [{ targetId: i4.id, amount: 500 }]))))
check('a write-off must sit wholly on invoices', !!(await refused(() => memo(other, 'Bad debt', badDebt.id, 800, [{ targetId: i4.id, amount: 500 }]))))
check('a reason is needed', !!(await refused(() => memo(other, undefined, badDebt.id, 500))))

check('an invoice with a credit memo on it cannot be reversed', !!(await refused(() => acc.vouchersReverse(user, i1.id))))
await acc.vouchersReverse(user, cm1.id)
d = await detail(cust)
check('voiding the memo opens the invoice again and empties Bad Debts', near(t(i1.id).open, 100000) && t(cm1.id).status === 'Voided' && near(await bal(badDebt.id) - bd0, 0), d.totals)

const u = await invoice(usd, 1000, { currency: 'USD', exchangeRate: 280 })
const ar = (await acc.systemAccount('ar')).id
const owed = async () => Number((await db.voucherLine.aggregate({ where: { accountId: ar, partyId: usd.id }, _sum: { debitPkr: true, creditPkr: true } }).then(r => Number(r._sum.debitPkr) - Number(r._sum.creditPkr))))
const cm3 = await memo(usd, 'Invoice reversal', income.id, 1000, [{ targetId: u.id, amount: 1000 }], { exchangeRate: 285 })
check('USD at another rate: receivable ends at zero', near(await owed(), 0) && near((await detail(usd)).totals.balance, 0), await owed())
await acc.vouchersReverse(user, cm3.id)
check('voiding it brings back 280,000', near(await owed(), 280000), await owed())

const all = await db.voucherLine.groupBy({ by: ['voucherId'], where: { voucher: { partyId: { in: [cust.id, usd.id, other.id] } } }, _sum: { debitPkr: true, creditPkr: true } })
check('every entry balances', all.every(v => near(v._sum.debitPkr, v._sum.creditPkr)), all)

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
