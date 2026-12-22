// Checks the Vendor Credit voucher (VC: credit memo on bills, user 2026-12-23) against the LOCAL test database, never production.
// Run after `npx nest build`: node test/vendor-credit.check.mjs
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
const expense = await db.account.findFirst({ where: { accountType: 'expense', isPosting: true, isActive: true, NOT: { accountName: { contains: 'bad debt', mode: 'insensitive' } } } })
const party = (name, currency, type = 'supplier') => db.accountingParty.create({ data: { name: `${name} ${RUN}`, type, currency, termsDays: 0 } })
const ven = await party('VC Vendor', 'PKR'), usd = await party('VC US Vendor', 'USD'), cust = await party('VC Customer', 'PKR', 'customer')
const bill = (p, amount, extra = {}) => acc.vouchersStore(user, { formType: 'bill', date, currency: p.currency, partyId: p.id, lines: [{ accountId: expense.id, amount }], ...extra })
const books = await arap.creditMemoAccounts()
check('written back and discount received accounts exist, once', books.writtenBack.accountType === 'revenue' && books.discountReceived.accountType === 'revenue' && (await arap.creditMemoAccounts()).writtenBack.id === books.writtenBack.id, books)
const vc = (p, reason, accountId, amount, applications = [], extra = {}) => arap.creditMemo(user, { side: 'vendor', partyId: p.id, date, currency: p.currency, reason, lines: [{ accountId, amount }], applications, ...extra })
const lines = (id) => db.voucherLine.findMany({ where: { voucherId: id }, include: { account: true } })
const detail = (p) => arap.partyDetail(p.id, 'vendor')
const bal = async (id) => { const t = (await acc.lineTotals({ accountId: id })).get(id) ?? { d: 0, c: 0 }; return t.d - t.c }

const b1 = await bill(ven, 80000), b2 = await bill(ven, 30000)
const wb0 = await bal(books.writtenBack.id)
const v1 = await vc(ven, 'Bill forgiven', books.writtenBack.id, 80000, [{ targetId: b1.id, amount: 80000 }])
check('own number, VC and the year', /^VC-2026-\d{5}$/.test(v1.voucherNumber), v1)
let ls = await lines(v1.id)
check('Dr Payable, Cr Liabilities Written Back, balanced', ls.length === 2 && near(ls.find(l => l.account.level3 === 'Accounts Payable')?.debitPkr, 80000) && near(ls.find(l => l.accountId === books.writtenBack.id)?.creditPkr, 80000) && near(wb0 - await bal(books.writtenBack.id), 80000), ls)
let d = await detail(ven)
const t = (id) => d.transactions.find(x => x.id === id)
check('bill 1 Credited, we owe 30,000', t(b1.id).status === 'Credited' && near(d.totals.balance, 30000) && t(v1.id).status === 'Applied' && t(v1.id).method === 'Bill forgiven', d.totals)

const v2 = await vc(ven, 'Discount received', books.discountReceived.id, 40000, [{ targetId: b2.id, amount: 30000 }])
d = await detail(ven)
check('more than the bill: 10,000 stays as credit with the vendor', near(d.totals.credit, 10000) && t(v2.id).status === 'Partially applied', d.totals)
const b3 = await bill(ven, 6000)
await arap.applyPayment(user, v2.id, { applications: [{ targetId: b3.id, amount: 6000 }] })
d = await detail(ven)
check('leftover applied to a later bill', t(b3.id).status === 'Credited' && near(d.totals.credit, 4000), d.totals)
check('not counted as money paid', near(d.totals.paid, 0), d.totals)

check('a customer reason is refused for a vendor', !!(await refused(() => vc(ven, 'Bad debt', books.writtenBack.id, 100))))
check('a customer is refused as the vendor', !!(await refused(() => vc(cust, 'Bill forgiven', books.writtenBack.id, 100))))
const inv = await acc.vouchersStore(user, { formType: 'invoice', date, currency: 'PKR', partyId: cust.id, lines: [{ accountId: books.discountReceived.id, amount: 500 }] })
check("an invoice can't take a vendor credit", !!(await refused(() => vc(ven, 'Other', books.writtenBack.id, 500, [{ targetId: inv.id, amount: 500 }]))))
check('a bill with a vendor credit on it cannot be reversed', !!(await refused(() => acc.vouchersReverse(user, b1.id))))
await acc.vouchersReverse(user, v1.id)
d = await detail(ven)
check('voiding it opens the bill again and empties Written Back', near(t(b1.id).open, 80000) && t(v1.id)?.status === 'Voided' && near(await bal(books.writtenBack.id) - wb0, 0), { open: t(b1.id).open, st: t(v1.id)?.status, wb: await bal(books.writtenBack.id) - wb0 })

const u = await bill(usd, 1000, { currency: 'USD', exchangeRate: 280 })
const ap = (await acc.systemAccount('ap')).id
const owe = async () => Number((await db.voucherLine.aggregate({ where: { accountId: ap, partyId: usd.id }, _sum: { debitPkr: true, creditPkr: true } }).then(r => Number(r._sum.creditPkr) - Number(r._sum.debitPkr))))
const v3 = await vc(usd, 'Bill reversal', expense.id, 1000, [{ targetId: u.id, amount: 1000 }], { exchangeRate: 285 })
check('USD at another rate: payable ends at zero', near(await owe(), 0) && near((await detail(usd)).totals.balance, 0), await owe())
await acc.vouchersReverse(user, v3.id)
check('voiding it brings back 280,000', near(await owe(), 280000), await owe())

const all = await db.voucherLine.groupBy({ by: ['voucherId'], where: { voucher: { partyId: { in: [ven.id, usd.id, cust.id] } } }, _sum: { debitPkr: true, creditPkr: true } })
check('every entry balances', all.every(v => near(v._sum.debitPkr, v._sum.creditPkr)), all)

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
