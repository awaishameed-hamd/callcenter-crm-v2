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
const payroll = new PayrollService(db, new AccountingService(db))
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const refuses = async (name, fn, text) => { try { await fn(); check(name, false, 'no error') } catch (e) { check(name, String(e.message).includes(text), e.message) } }

const MONTH = '2026-06'   // a month no other test touches
await db.payrollRun.deleteMany({ where: { month: MONTH, status: { not: 'approved' } } })
const old = await db.payrollRun.findUnique({ where: { month: MONTH } })
if (old) { console.log('Month already approved by an earlier run; pick another MONTH.'); process.exit(1) }
await db.payrollEntry.deleteMany({ where: { month: MONTH } })

const director = await db.user.findFirst({ where: { role: 'DIRECTOR' } })
const accountant = { id: director.id, role: 'MANAGER', managerType: 'Accountant' }
const agent = await db.user.findFirst({ where: { role: 'AGENT', isActive: true } })
await db.user.update({ where: { id: agent.id }, data: { basicSalary: 66000, punctualityAllowance: null, attendanceApplicable: false, dateOfJoining: null } })
const bank = (await payroll.paymentAccounts())[0]
check('a bank or cash account to pay from', !!bank)

const bonus = await db.payrollItem.findUnique({ where: { id: 'payroll_item_bonus' } })
const fine = await db.payrollItem.findUnique({ where: { id: 'payroll_item_fine' } })
await payroll.addEntry(accountant, { month: MONTH, userIds: [agent.id], itemId: bonus.id, amount: 4000, note: 'Target' })
await payroll.addEntry(accountant, { month: MONTH, userId: agent.id, itemId: fine.id, amount: 500, note: 'Late report' })

let sheet = await payroll.sheet(MONTH)
let me = sheet.lines.find(l => l.userId === agent.id)
check('draft sheet: basic + 5000 + bonus - fine', me && me.net === 66000 + 5000 + 4000 - 500, JSON.stringify(me && { net: me.net, items: me.items }))
check('bank details come from the profile, not the snapshot', 'accountNo' in me)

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
await payroll.submit(accountant, MONTH)
sheet = await payroll.approve(director, MONTH)
check('approved', sheet.status === 'approved' && !!sheet.meta.journal)
const jv = await db.voucher.findUnique({ where: { id: (await db.payrollRun.findUnique({ where: { month: MONTH } })).voucherId }, include: { lines: { include: { account: true } } } })
const dr = jv.lines.reduce((s, l) => s + Number(l.debitPkr), 0), cr = jv.lines.reduce((s, l) => s + Number(l.creditPkr), 0)
check('salary journal balances', Math.abs(dr - cr) < 0.01 && dr > 0, `${dr} vs ${cr}`)
check('salaries payable = net total', Math.abs(Number(jv.lines.find(l => l.account.accountCode === '352000001').creditPkr) - sheet.totals.net) < 0.01)

const paid = await payroll.pay(accountant, MONTH, { userIds: [agent.id], date: '2026-06-30', method: 'online_transfer', paymentAccountId: bank.id, reference: 'IBFT-1', attachments: [] })
check('one person paid', paid.count === 1 && paid.amount === 74500, JSON.stringify(paid))
await refuses('cannot pay twice', () => payroll.pay(accountant, MONTH, { userIds: [agent.id], date: '2026-06-30', method: 'cash', paymentAccountId: bank.id }), 'already been paid')
sheet = await payroll.sheet(MONTH)
check('payment listed with its voucher', sheet.payments.length === 1 && !!sheet.payments[0].voucher?.voucherNumber)
await payroll.undoPayment(accountant, sheet.payments[0].id)
sheet = await payroll.sheet(MONTH)
check('undo: unpaid again', !sheet.lines.find(l => l.userId === agent.id).paymentId && sheet.payments.length === 0)
const rest = await payroll.pay(accountant, MONTH, { all: true, date: '2026-06-30', method: 'cheque', paymentAccountId: bank.id, reference: '000123' })
check('pay everyone left in one go', rest.count === sheet.totals.toPay, `${rest.count} vs ${sheet.totals.toPay}`)

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
