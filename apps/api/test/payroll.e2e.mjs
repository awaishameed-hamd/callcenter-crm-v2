// Payroll end to end against the LOCAL test database, never production: entries, sheet, submit,
// director approval (salary journal), payment (voucher + slip) and undo. Run after `npx nest build`: node test/payroll.e2e.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.DATABASE_URL.includes('localhost')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { PayrollService } = require('../dist/modules/payroll/payroll.service.js')

const db = new PrismaClient()
const payroll = new PayrollService(db, new AccountingService(db), { create: async () => {} })   // notifications: none in tests
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const refuses = async (name, fn, text) => { try { await fn(); check(name, false, 'no error') } catch (e) { check(name, String(e.message).includes(text), e.message) } }

// The first 2026 month with no approved payroll yet (each run approves one month); payments are dated inside it
const approved = new Set((await db.payrollRun.findMany({ where: { status: 'approved' }, select: { month: true } })).map(r => r.month))
// ...whose next month is open too, since held salaries are added to it as arrears
const MONTHS = Array.from({ length: 36 }, (_, i) => `${2026 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`)
const MONTH = MONTHS.slice(0, -1).find((m, i) => !approved.has(m) && !approved.has(MONTHS[i + 1]))
if (!MONTH) throw new Error('Every month to 2028 is approved in the test database.')
const DAY = (d) => `${MONTH}-${d}`
const stale = await db.payrollRun.findMany({ where: { month: MONTH, status: { not: 'approved' } }, select: { id: true } })
await db.payrollPayment.deleteMany({ where: { runId: { in: stale.map(r => r.id) } } })
await db.payrollRun.deleteMany({ where: { id: { in: stale.map(r => r.id) } } })
await db.payrollEntry.deleteMany({ where: { month: MONTH } })
const NEXT = MONTHS[MONTHS.indexOf(MONTH) + 1]
await db.payrollEntry.deleteMany({ where: { month: NEXT } })
const staleNext = await db.payrollRun.findMany({ where: { month: NEXT, status: { not: 'approved' } }, select: { id: true } })
await db.payrollPayment.deleteMany({ where: { runId: { in: staleNext.map(r => r.id) } } })
await db.payrollRun.deleteMany({ where: { id: { in: staleNext.map(r => r.id) } } })

const director = await db.user.findFirst({ where: { role: 'DIRECTOR' } })
const accountant = { id: director.id, role: 'MANAGER', managerType: 'Accountant' }
const agent = await db.user.findFirst({ where: { role: 'AGENT', isActive: true } })
await db.user.update({ where: { id: agent.id }, data: { basicSalary: 66000, punctualityAllowance: 5000, attendanceApplicable: false, dateOfJoining: null } })
const bank = (await payroll.paymentAccounts())[0]
check('a bank or cash account to pay from', !!bank)

const bonus = await db.payrollItem.findUnique({ where: { id: 'payroll_item_bonus' } })
await db.payrollItem.update({ where: { id: 'payroll_item_fine' }, data: { isActive: true } })   // off by default since 2026-12-12
const fine = await db.payrollItem.findUnique({ where: { id: 'payroll_item_fine' } })
await payroll.addEntry(accountant, { month: MONTH, userIds: [agent.id], itemId: bonus.id, amount: 4000, note: 'Target' })
await payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: fine.id, amount: 500, note: 'Late report' })

// Information column: the person's sales in the month, shown on the sheet but not counted in pay
await db.payrollItem.deleteMany({ where: { name: 'E2E Sales Submitted' } })
const infoCol = await payroll.createItem({ name: 'E2E Sales Submitted', kind: 'info', method: 'sales_submitted', roles: [], departments: [] })
const { gte, lt } = (await import('../dist/common/utils/time.js')).dayRangeUtc(`${MONTH}-01`, `${MONTH}-28`, 'America/New_York')
const sold = await db.customer.count({ where: { agentId: agent.id, createdAt: { gte, lt } } })
let sheet = await payroll.sheet(MONTH)
{
  const l = sheet.lines.find(x => x.userId === agent.id)
  check('information column: sales count on the sheet', typeof l?.info?.[infoCol.id] === 'number' && l.info[infoCol.id] >= sold, JSON.stringify(l?.info))
}
await refuses('no amounts for an information column', () => payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: infoCol.id, amount: 5 }), 'turned on')
await payroll.deleteItem(infoCol.id)
// A Late coming entry under Fines & Bonuses adds to that person's late cut
await payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: 'payroll_item_late', amount: 300, note: 'E2E late' })
{
  const l = (await payroll.sheet(MONTH)).lines.find(x => x.userId === agent.id)
  check('late coming entry: in the late cut, not a column of its own', l.lateDock === 300 && !('payroll_item_late' in l.items), JSON.stringify({ lateDock: l.lateDock, items: l.items }))
}
await db.payrollEntry.deleteMany({ where: { month: MONTH, itemId: 'payroll_item_late' } })
sheet = await payroll.sheet(MONTH)
let me = sheet.lines.find(l => l.userId === agent.id)
check('draft sheet: basic + 5000 + bonus - fine', me && me.net === 66000 + 5000 + 4000 - 500, JSON.stringify(me && { net: me.net, items: me.items }))
check('bank details come from the profile, not the snapshot', 'accountNo' in me)

// Payments do not wait for approval: pay half in the draft, then a fine shows as a smaller balance
const early = await payroll.pay(accountant, MONTH, { userIds: [agent.id], date: DAY('14'), method: 'cash', paymentAccountId: bank.id })
check('paid while still a draft', early.count === 1 && early.amount === 74500, JSON.stringify(early))
await payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: fine.id, amount: 1000, note: 'After payment' })
me = (await payroll.sheet(MONTH)).lines.find(l => l.userId === agent.id)
check('fine after payment: paid 74500, balance -1000', me.paid === 74500 && me.balance === -1000, JSON.stringify({ paid: me.paid, balance: me.balance }))
await refuses('nothing left to pay for them', () => payroll.pay(accountant, MONTH, { userIds: [agent.id], date: DAY('14'), method: 'cash', paymentAccountId: bank.id }), 'already been paid')
await payroll.undoPayment(accountant, (await payroll.sheet(MONTH)).payments[0].id)
await db.payrollEntry.deleteMany({ where: { month: MONTH, note: 'After payment' } })
me = (await payroll.sheet(MONTH)).lines.find(l => l.userId === agent.id)
check('undo in draft: balance back to net', me.paid === 0 && me.balance === me.net)

await payroll.setOverride(MONTH, agent.id, { extraPaidLeaves: 2 })
check('override saved', (await payroll.sheet(MONTH)).lines.find(l => l.userId === agent.id).extraPaidLeaves === 2)

await refuses('accountant cannot approve', () => payroll.approve(accountant, MONTH), 'Only a director')
sheet = await payroll.submit(accountant, MONTH)
check('submitted and frozen', sheet.status === 'submitted' && sheet.lines.length > 0)
const frozen = await db.payrollLine.findFirst({ where: { run: { month: MONTH }, userId: agent.id } })
check('frozen line keeps no name or bank number', !('name' in frozen.data) && !('accountNo' in frozen.data))
await refuses('no new entries once sent', () => payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: bonus.id, amount: 1 }), 'waiting for the director')

sheet = await payroll.sendBack(director, MONTH, 'Check the bonus')
check('sent back to draft with the reason', sheet.status === 'draft' && sheet.returnNote === 'Check the bonus')

// Held salary: left out this month, added to next month as arrears on approval
const agent2 = await db.user.findFirst({ where: { role: { in: ['AGENT', 'MANAGER'] }, isActive: true, id: { not: agent.id } } })
await db.user.update({ where: { id: agent2.id }, data: { basicSalary: 30000, attendanceApplicable: false, dateOfJoining: null } })
await payroll.setOverride(MONTH, agent2.id, { held: true })
const held = (await payroll.sheet(MONTH)).lines.find(l => l.userId === agent2.id)
check('held: left out of this month', held?.held && held.excluded && held.balance === 0 && held.net > 0, JSON.stringify(held && { held: held.held, net: held.net }))
// Salary not applicable: off the sheet altogether
const s0 = await payroll.settings()
await payroll.saveSettings({ ...s0, notOnPayroll: [agent2.id] })
check('salary not applicable: off the sheet', !(await payroll.sheet(MONTH)).lines.some(l => l.userId === agent2.id))
await payroll.saveSettings({ ...s0, notOnPayroll: [] })

await payroll.submit(accountant, MONTH)
sheet = await payroll.approve(director, MONTH)
const arrears = await db.payrollEntry.findFirst({ where: { month: NEXT, userId: agent2.id, itemId: 'payroll_item_arrears' } })
check('held salary added to next month as arrears', !!arrears && Number(arrears.amount) === held.net, JSON.stringify(arrears))
check('approved', sheet.status === 'approved' && !!sheet.meta.journal)
const jv = await db.voucher.findUnique({ where: { id: (await db.payrollRun.findUnique({ where: { month: MONTH } })).voucherId }, include: { lines: { include: { account: true } } } })
const dr = jv.lines.reduce((s, l) => s + Number(l.debitPkr), 0), cr = jv.lines.reduce((s, l) => s + Number(l.creditPkr), 0)
check('salary journal balances', Math.abs(dr - cr) < 0.01 && dr > 0, `${dr} vs ${cr}`)
check('salaries payable = net total', Math.abs(Number(jv.lines.find(l => l.account.accountCode === '352000001').creditPkr) - sheet.totals.net) < 0.01)

const paid = await payroll.pay(accountant, MONTH, { userIds: [agent.id], date: DAY('28'), method: 'online_transfer', paymentAccountId: bank.id, reference: 'IBFT-1', attachments: [] })
check('one person paid', paid.count === 1 && paid.amount === 74500, JSON.stringify(paid))
await refuses('cannot pay twice', () => payroll.pay(accountant, MONTH, { userIds: [agent.id], date: DAY('28'), method: 'cash', paymentAccountId: bank.id }), 'already been paid')
sheet = await payroll.sheet(MONTH)
check('payment listed with its voucher', sheet.payments.length === 1 && !!sheet.payments[0].voucher?.voucherNumber)
await payroll.undoPayment(accountant, sheet.payments[0].id)
sheet = await payroll.sheet(MONTH)
check('undo: unpaid again', sheet.lines.find(l => l.userId === agent.id).paid === 0 && sheet.payments.length === 0)
const rest = await payroll.pay(accountant, MONTH, { all: true, date: DAY('28'), method: 'cheque', paymentAccountId: bank.id, reference: '000123' })
check('pay everyone left in one go', rest.count === sheet.totals.toPay, `${rest.count} vs ${sheet.totals.toPay}`)

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
