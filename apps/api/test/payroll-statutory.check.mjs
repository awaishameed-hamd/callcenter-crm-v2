// Statutory payroll (income tax, EOBI, PESSI, provident fund, gratuity), employee loans and final settlements.
// The sums first, then the whole cycle on the LOCAL test database, never production.
// Run after `npx nest build`: node test/payroll-statutory.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.DATABASE_URL.includes('localhost')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { PayrollService } = require('../dist/modules/payroll/payroll.service.js')
const { PayrollStatutoryService } = require('../dist/modules/payroll/payroll-statutory.service.js')
const calc = require('../dist/modules/payroll/payroll-calc.js')
const { computeLine, annualTax, monthTax, taxYearOf, taxYearMonths, slabsFor, gratuityFor, loanDue, DEFAULT_SETTINGS, DEFAULT_STATUTORY } = calc

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)}`) }
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want })
const near = (a, b) => Math.abs(a - b) < 0.011
const refused = async (name, fn, re) => { try { await fn(); check(name, false, 'was allowed') } catch (e) { const m = JSON.stringify(e.response ?? e.message); check(name, re.test(m), m) } }

// ── The sums ──
const slabs = DEFAULT_STATUTORY.tax.years[2027]
same('tax at every slab boundary (tax card 2027, Finance Act 2026)', [0, 600000, 600100, 1200000, 2200000, 3200000, 4100000, 5600000, 7000000, 10000000, 12000000].map(x => Math.round(annualTax(x, slabs))),
  [0, 0, 1, 6000, 116000, 316000, 541000, 976000, 1424000, 2474000, 3174000])
same('tax years', [taxYearOf('2026-06'), taxYearOf('2026-07'), taxYearOf('2027-06')], [2026, 2027, 2027])
same('a tax year is July to June', [taxYearMonths(2027)[0], taxYearMonths(2027)[5], taxYearMonths(2027)[6], taxYearMonths(2027)[11]], ['2026-07', '2026-12', '2027-01', '2027-06'])
same('no slabs for a later year: the latest are used, and said so', [slabsFor(DEFAULT_STATUTORY.tax, 2028).own, slabsFor(DEFAULT_STATUTORY.tax, 2028).slabs.length, slabsFor(DEFAULT_STATUTORY.tax, 2026).slabs.length], [false, 8, 0])
same('steady 200,000 a month: a twelfth of 156,000', monthTax({ slabs, taxable: 200000, regular: 200000, so: { taxable: 0, tax: 0, before: 0, after: 11 } }), 13000)
{ // Twelve uneven months end on exactly the year's tax
  const pay = [200000, 200000, 260000, 200000, 150000, 200000, 200000, 420000, 200000, 200000, 180000, 200000]
  let so = { taxable: 0, tax: 0, before: 0, after: 11 }
  for (const p of pay) { const t = monthTax({ slabs, taxable: p, regular: 200000, so }); so = { taxable: so.taxable + p, tax: so.tax + t, before: 0, after: Math.max(0, so.after - 1) } }
  const want = Math.round(annualTax(pay.reduce((a, b) => a + b, 0), slabs))
  check('year to date settles exactly by June', Math.abs(so.tax - want) <= 1, { got: so.tax, want })
}
same('tax is never negative', monthTax({ slabs, taxable: 10000, regular: 0, so: { taxable: 700000, tax: 90000, before: 0, after: 0 } }), 0)
const g = DEFAULT_STATUTORY.gratuity
same('gratuity: under a year, a year, 3 years 7 months, 3 years 5 months, no joining date',
  [['2026-01-01', '2026-11-30'], ['2026-01-01', '2026-12-31'], ['2023-01-01', '2026-07-31'], ['2023-01-01', '2026-05-31'], [null, '2026-05-31']].map(([a, b]) => gratuityFor(60000, a, b, g).amount), [0, 60000, 240000, 180000, 0])
const L = { amount: 100000, instalment: 30000, startMonth: '2026-08', skipMonths: ['2026-10'], returned: 0 }
same('loan: before the start, first, skipped, last part, done', [loanDue(L, '2026-07', []), loanDue(L, '2026-08', []), loanDue(L, '2026-10', []), loanDue({ ...L, returned: 90000 }, '2026-12', []), loanDue({ ...L, returned: 100000 }, '2027-01', [])], [0, 30000, 0, 10000, 0])
same('loan: months not sent yet are planned for', loanDue(L, '2026-12', ['2026-08', '2026-09', '2026-10', '2026-11']), 10000)

const working = ['2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06']
const staff = (o = {}) => ({ id: 'u1', role: 'AGENT', department: 'Auto', basic: 40000, punctuality: 0, travelling: 0, other: 0, attendance: false, joined: null, left: null, ...o })
const run = (o = {}) => computeLine({ staff: staff(o.staff), workingDates: working, days: new Map(), today: '2026-12-31', settings: { ...DEFAULT_SETTINGS, ...o.settings }, items: o.items ?? [], entries: o.entries ?? {}, ...(o.statutory ? { statutory: o.statutory } : {}) })
const items = Object.entries(calc.STATUTORY).map(([id, s]) => ({ id, kind: s.kind, method: s.method, amount: 0, roles: [], departments: [], accountId: `acc-${id}` }))
const on = { ...DEFAULT_STATUTORY }
const S0 = { slabs, so: { taxable: 0, tax: 0, before: 0, after: 11 }, loans: [] }
same('everything off: the line is byte for byte what it was', run({ settings: { statutory: DEFAULT_STATUTORY } }), run())
let l = run({ settings: { statutory: on }, items, statutory: S0 })
same('EOBI 1% and 5% of 40,000, PESSI 6%, fund 8.33% both, gratuity a twelfth', [l.items.payroll_item_eobi, l.employer.payroll_item_eobi_employer, l.employer.payroll_item_pessi, l.items.payroll_item_pf, l.employer.payroll_item_pf_employer, l.employer.payroll_item_gratuity], [400, 2000, 2400, 3332, 3332, 3333])
check('what the company pays on top never touches the net', l.net === l.gross - l.deductions && l.deductions === 400 + 3332 + l.items.payroll_item_income_tax, l)
check('PESSI stops above the ceiling', run({ staff: { basic: 40001 }, settings: { statutory: on }, items, statutory: S0 }).employer.payroll_item_pessi === 0)
l = run({ settings: { statutory: { ...on, exempt: { eobi: ['u1'], pf: ['u1'] } } }, items, statutory: S0 })
check('exempt people: neither side', !l.items.payroll_item_eobi && !l.items.payroll_item_pf && l.employer.payroll_item_eobi_employer === undefined && l.employer.payroll_item_pf_employer === undefined, l)
l = run({ settings: { statutory: on }, items, statutory: { ...S0, loans: [{ id: 'a', due: 30000 }, { id: 'b', due: 30000 }] } })
check('a loan never takes the pay below zero', l.net === 0 && l.loans.length === 2 && l.loans[0].amount === 30000 && l.loans[1].amount < 30000, [l.net, l.loans])

// ── The whole cycle ──
const db = applyEncryption(new PrismaClient())
const acc = new AccountingService(db), payroll = new PayrollService(db, acc, { create: async () => {} }), svc = new PayrollStatutoryService(db, acc, payroll)
const admin = await db.user.findFirst({ where: { role: 'ADMIN' } }), accountant = { ...admin, role: 'ACCOUNTANT' }
const MARK = 'E2ESTAT', M = ['2041-07', '2041-08', '2041-09']
const person = (n, data = {}) => db.user.create({ data: { userCode: `${MARK}${n}`, displayName: `Stat ${n}`, password: 'x', role: 'AGENT', isActive: true, attendanceApplicable: false, basicSalary: 200000, ...data } })
const SETTINGS = await db.appSetting.findUnique({ where: { key: 'payroll_settings' } })
const ITEMS = await db.payrollItem.findMany({ where: { id: { in: Object.keys(calc.STATUTORY) } } })
const clean = async () => {
  const ids = (await db.user.findMany({ where: { userCode: { startsWith: MARK } }, select: { id: true } })).map(u => u.id)
  const runs = await db.payrollRun.findMany({ where: { month: { in: M } } })
  const [loans, back, sets] = [await db.payrollLoan.findMany({ where: { userId: { in: ids } } }), await db.payrollLoanRepayment.findMany({ where: { loan: { userId: { in: ids } } } }), await db.payrollSettlement.findMany({ where: { userId: { in: ids } } })]
  await db.payrollLine.deleteMany({ where: { runId: { in: runs.map(r => r.id) } } })
  await db.payrollRun.deleteMany({ where: { month: { in: M } } })
  await db.payrollLoanRepayment.deleteMany({ where: { loan: { userId: { in: ids } } } })
  await db.payrollLoan.deleteMany({ where: { userId: { in: ids } } })
  await db.payrollSettlement.deleteMany({ where: { userId: { in: ids } } })
  const v = [...runs.map(r => r.voucherId), ...loans.map(x => x.voucherId), ...back.map(x => x.voucherId), ...sets.flatMap(s => [s.voucherId, s.paymentVoucherId])].filter(Boolean)
  await db.voucherLine.deleteMany({ where: { voucherId: { in: v } } })
  await db.voucher.deleteMany({ where: { id: { in: v } } })
  await db.payrollEntry.deleteMany({ where: { userId: { in: ids } } })
  await db.user.deleteMany({ where: { id: { in: ids } } })
}
const balance = async accountId => { const s = await db.voucherLine.aggregate({ where: { accountId, voucher: { status: 'posted' } }, _sum: { debitPkr: true, creditPkr: true } }); return Number(s._sum.debitPkr ?? 0) - Number(s._sum.creditPkr ?? 0) }
const lineOf = async (month, id) => (await payroll.sheet(month)).lines.find(x => x.userId === id)
await clean()
const vouchersBefore = await db.voucher.count()

try {
  const a = await person(1, { dateOfJoining: new Date('2038-07-01') }), low = await person(2, { basicSalary: 40000 })
  const plain = await lineOf(M[0], a.id)
  check('switched off: no statutory column on the sheet', !(await payroll.sheet(M[0])).columns.some(c => c.id in calc.STATUTORY) && plain.net === 200000 && !plain.employer, plain)
  await refused('loans are refused while off', () => svc.createLoan(admin, { userId: a.id, date: '2026-12-01', amount: 1000, instalment: 1000, startMonth: M[0], inBooks: true }), /switched off/)

  const base = await svc.setup()
  await refused('slabs must rise', () => svc.save({ ...base, tax: { ...base.tax, on: true, years: { 2027: [{ over: 0, rate: 0 }, { over: 0, rate: 5 }] } } }), /start above/)
  await refused('a rate over 100 is refused', () => svc.save({ ...base, eobi: { ...base.eobi, employee: 101 } }), /EOBI/)
  const all = { ...base, ...Object.fromEntries(['tax', 'eobi', 'pessi', 'pf', 'gratuity', 'loans', 'settlement'].map(k => [k, { ...base[k], on: true }])) }
  const st = await svc.save(all)
  check('every item got its own accounts', Object.values(st.accounts).every(x => x.accountId && (x.kind !== 'employer' || x.expenseAccountId)), st.accounts)
  const col = id => st.accounts[id].accountId

  let x = await lineOf(M[0], a.id)
  same('July: tax 13,000, EOBI 400, fund 16,660', [x.items.payroll_item_income_tax, x.items.payroll_item_eobi, x.items.payroll_item_pf, x.net], [13000, 400, 16660, 169940])
  same('low pay: no tax over 480,000 a year, and PESSI for them only', [(await lineOf(M[0], low.id)).items.payroll_item_income_tax, (await lineOf(M[0], low.id)).employer.payroll_item_pessi, x.employer.payroll_item_pessi], [0, 2400, 0])

  // A loan from the bank, taken back monthly
  const bank = (await payroll.paymentAccounts())[0], startLoan = await balance(col('payroll_item_loan'))
  await svc.createLoan(admin, { userId: a.id, date: '2026-12-01', amount: 100000, instalment: 40000, startMonth: M[0], paymentAccountId: bank.id })
  const loan = (await svc.loans({ userId: a.id }))[0]
  check('the loan is an asset', near(await balance(col('payroll_item_loan')) - startLoan, 100000) && loan.balance === 100000, loan)
  await refused('its voucher is edited from the loan, not the books', () => acc.vouchersReverse(admin.id, loan.voucherId), /loan/i)
  await refused('the monthly amount cannot be more than the loan', () => svc.updateLoan(loan.id, { instalment: 100001 }), /more than the loan/)
  same('July takes 40,000', (await lineOf(M[0], a.id)).items.payroll_item_loan, 40000)

  await payroll.submit(admin, M[0]); await payroll.approve(admin, M[0])
  const jv = async m => { const r = await db.payrollRun.findUnique({ where: { month: m } }); return db.voucher.findUnique({ where: { id: r.voucherId }, include: { lines: true } }) }
  let v = await jv(M[0])
  const sum = (lines, k) => lines.reduce((t, y) => t + Number(y[k]), 0)
  check('the salary journal balances with the company side in it', near(sum(v.lines, 'debitPkr'), sum(v.lines, 'creditPkr')) && v.lines.some(y => y.accountId === st.accounts.payroll_item_eobi_employer.expenseAccountId), [sum(v.lines, 'debitPkr'), sum(v.lines, 'creditPkr')])
  check('the loan went down by what payroll took', near(await balance(col('payroll_item_loan')) - startLoan, 60000))
  await refused('a sent month cannot be a loan start', () => svc.updateLoan(loan.id, { instalment: 40000, startMonth: M[0], skipMonths: [M[0]] }), /already been sent/)
  await refused('a loan with money back cannot be deleted', () => svc.deleteLoan(loan.id), /cannot be deleted/)

  // Year to date, skip a month, pay some back in cash
  same('August tax follows on from July', (await lineOf(M[1], a.id)).items.payroll_item_income_tax, 13000)
  await svc.updateLoan(loan.id, { instalment: 40000, skipMonths: [M[1]] })
  same('a skipped month takes nothing', (await lineOf(M[1], a.id)).items.payroll_item_loan, 0)
  await svc.updateLoan(loan.id, { instalment: 40000, skipMonths: [] })
  await refused('more than is left cannot be paid back', () => svc.repay(admin, loan.id, { date: '2026-12-02', amount: 60001, paymentAccountId: bank.id }), /60,000 is left/)
  await svc.repay(admin, loan.id, { date: '2026-12-02', amount: 35000, paymentAccountId: bank.id })
  same('August takes only the last 25,000', (await lineOf(M[1], a.id)).items.payroll_item_loan, 25000)
  const rep = (await svc.loans({ userId: a.id }))[0].repayments[0]
  await svc.deleteRepayment(rep.id)
  same('that payment undone: 60,000 left again', (await svc.loans({ userId: a.id }))[0].balance, 60000)

  // The opening figures from an earlier employer
  await svc.save({ ...all, tax: { ...all.tax, opening: { 2042: { [a.id]: { taxable: 1200000, tax: 100000 } } } } })
  const want = Math.round((annualTax(1200000 + 200000 * 12, slabs) - 100000 - 13000) / 11)
  same('an earlier employer this year is counted', (await lineOf(M[1], a.id)).items.payroll_item_income_tax, want)
  await svc.save(all)

  // Leaving on 15 August: salary to that day, leave, gratuity, fund, loan
  const ask = { userId: a.id, lastDay: `${M[1]}-15`, leaveDays: 6, others: [{ name: 'Laptop kept', kind: 'deduction', amount: 5000 }] }
  const w = await svc.preview(ask)
  same('leave at basic over 30, gratuity for 3 years, fund both sides', [w.leavePay, w.gratuityRule.years, w.gratuity, w.pf], [Math.round(6 * 6667), 3, 600000, 2 * (16660 + w.line.items.payroll_item_pf)])
  same('no loan is taken in the last salary, all of it from the total', [w.line.items.payroll_item_loan ?? 0, w.loanTaken], [0, 60000])
  same('the net adds up', w.net, w.line.net + w.leavePay + w.gratuity + w.pf - 5000 - 60000)
  check('its journal balances', near(sum(w.journal, 'debit'), sum(w.journal, 'credit')), w.journal)
  const saved = await svc.saveSettlement(accountant, ask)
  await refused('one settlement at a time for a person', () => svc.saveSettlement(accountant, ask), /already has a settlement/)
  await refused('an accountant cannot approve it', () => svc.approveSettlement(accountant, saved.id), /director or admin/)
  check('still on the sheet until approved', !!(await lineOf(M[1], a.id)))
  const fund = await balance(col('payroll_item_pf')), setAside = await balance(col('payroll_item_gratuity'))
  const twice = await Promise.allSettled([svc.approveSettlement(admin, saved.id), svc.approveSettlement(admin, saved.id)])
  check('two clicks approve once', twice.filter(t => t.status === 'fulfilled').length === 1, twice.map(t => t.reason?.message))
  check('off the payroll from that month', !(await lineOf(M[1], a.id)) && !(await lineOf(M[2], a.id)) && !!(await lineOf(M[1], low.id)))
  same('the loan is closed', (await svc.loans({ userId: a.id }))[0].balance, 0)
  check('the loan account is back where it was', near(await balance(col('payroll_item_loan')), startLoan), await balance(col('payroll_item_loan')))
  check("the person's fund and gratuity set aside are used up", near(await balance(col('payroll_item_pf')) - fund, 2 * 16660) && near(await balance(col('payroll_item_gratuity')) - setAside, 16667), [await balance(col('payroll_item_pf')) - fund, await balance(col('payroll_item_gratuity')) - setAside, w.provided])

  // The reports: July as approved, and the last salary in the settlement
  const { ReportsPackService } = require('../dist/modules/accounting/reports-pack.service.js')
  const pack = new ReportsPackService(db, acc, null), span = { from: '2041-07-01', to: '2041-08-31' }
  const rep1 = async (key, name) => (await pack.run(key, span)).rows.find(r => (r.name ?? r.month) === name)
  const last = w.line.items, tax = await rep1('payroll-tax', 'Stat 1'), eobi = await rep1('payroll-eobi', 'Stat 1'), pessi = await rep1('payroll-pessi', 'Stat 2')
  same('tax report: July and the last salary, with the leave paid out', [tax.months, tax.taxable, tax.tax], [2, 200000 + w.line.gross + w.leavePay, 13000 + last.payroll_item_income_tax])
  const cert = await svc.certificate(a.id, 2042)
  same('the yearly certificate says the same', [cert.rows.length, cert.rows.reduce((t, r) => t + r.taxable, 0), cert.rows.reduce((t, r) => t + r.tax, 0)], [2, tax.taxable, tax.tax])
  await refused('no certificate for a year with no payroll', () => svc.certificate(a.id, 2030), /no payroll/)
  same('EOBI report: both sides', [eobi.own, eobi.company, eobi.total], [400 + last.payroll_item_eobi, 2000 + w.line.employer.payroll_item_eobi_employer, 2400 + last.payroll_item_eobi + w.line.employer.payroll_item_eobi_employer])
  same('social security report: only the low paid person', [pessi.wages, pessi.paid, await rep1('payroll-pessi', 'Stat 1') ?? null], [40000, 2400, null])
  const july = await rep1('payroll-summary', 'Jul 2041'), topUp = v.lines.filter(y => Object.values(st.accounts).some(x => x.expenseAccountId === y.accountId))
  const payableId = (await payroll.payableAccount()).id
  check('payroll summary ties to the July entry', near(july.net, sum(v.lines.filter(y => y.accountId === payableId), 'creditPkr')) && near(july.top, sum(topUp, 'debitPkr')), [july, sum(topUp, 'debitPkr')])
  const lent = await rep1('staff-loans', 'Stat 1')
  same('loans report: taken, paid back, left', [lent.amount, lent.recovered, lent.repaid, lent.balance], [100000, 40000, 60000, 0])

  const one = (await svc.settlements()).find(s => s.id === saved.id)
  await refused('its voucher cannot be reversed in the books', () => acc.vouchersReverse(admin.id, one.voucherId), /settlement/i)
  await svc.paySettlement(admin, saved.id, { date: '2026-12-03', paymentAccountId: bank.id })
  await refused('paid once only', () => svc.paySettlement(admin, saved.id, { date: '2026-12-03', paymentAccountId: bank.id }), /already/)
  await refused('undo needs the payment undone first', () => svc.undoSettlement(admin, saved.id), /Undo the payment first/)
  await svc.undoSettlementPayment(saved.id)

  // August goes out without them; then the settlement cannot be undone under it
  await payroll.submit(admin, M[1]); await payroll.approve(admin, M[1])
  await refused('undo is refused once that payroll was sent without them', () => svc.undoSettlement(admin, saved.id), /sent without this salary/)
  await payroll.undoApproval(admin, M[1])
  await svc.undoSettlement(admin, saved.id)
  check('undone: on the sheet again, loan owed again, entry gone', !!(await lineOf(M[1], a.id)) && (await svc.loans({ userId: a.id }))[0].balance === 60000 && !await db.voucher.count({ where: { id: one.voucherId } }))
  await svc.deleteSettlement(saved.id)

  // Off again: a sent month keeps its figures, drafts go back to plain
  await svc.save(base)
  same('switched off again: August is plain', [(await lineOf(M[1], a.id)).net, (await payroll.sheet(M[1])).columns.some(c => c.id in calc.STATUTORY)], [200000, false])
  same('July, already approved, keeps what it was sent with', (await lineOf(M[0], a.id)).items.payroll_item_income_tax, 13000)
} catch (e) { check('ran to the end', false, e.response ?? e.stack) } finally {
  if (SETTINGS) await db.appSetting.update({ where: { key: 'payroll_settings' }, data: { value: SETTINGS.value } }); else await db.appSetting.deleteMany({ where: { key: 'payroll_settings' } })
  await clean()
  for (const id of Object.keys(calc.STATUTORY)) { const old = ITEMS.find(i => i.id === id); if (!old) await db.payrollItem.deleteMany({ where: { id } }); else { const { id: _, ...data } = old; await db.payrollItem.update({ where: { id }, data }) } }
}
same('no voucher left behind', await db.voucher.count(), vouchersBefore)

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
