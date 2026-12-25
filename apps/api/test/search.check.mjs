// The Accounting search bar: what it finds, what it leaves out and who may use it, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/search.check.mjs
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
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')

const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService)
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + JSON.stringify(extra)?.slice(0, 400)}`) }
const call = async (path, { token, body } = {}) => {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j }
}
const users = [], vouchers = [], parties = []
let run, inbox, bank
try {
  const pw = 'Search#2026'
  const mk = async (code, name, role, managerType = null) => { const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: name, role, managerType, attendanceApplicable: false } }); users.push(u.id); return u }
  await mk('ZSR1', 'Zsearch Accountant', 'MANAGER', 'Accountant'); await mk('ZSR2', 'Zsearch Agent', 'AGENT')
  const one = await mk('ZSR3', 'Qavaisz Hameedz', 'AGENT'), two = await mk('ZSR4', 'Bilalz Hameedz', 'AGENT')
  const token = async code => (await call('/auth/login', { body: { identifier: code, password: pw } })).data.accessToken
  const acc = await token('ZSR1'), agent = await token('ZSR2')
  const find = async q => (await call(`/accounting/search?q=${encodeURIComponent(q)}`, { token: acc })).data
  const nums = r => r.rows.filter(x => x.kind === 'entry').map(x => x.number)

  const exp = await db.account.findFirst({ where: { isPosting: true, accountType: 'expense' } }), liab = await db.account.findFirst({ where: { isPosting: true, accountType: 'liability' } })
  const party = async (name, type) => { const p = await db.accountingParty.create({ data: { name, type } }); parties.push(p.id); return p }
  const vendor = await party('Qavaisz Traders', 'supplier'); await party('Zboth 100% Party', 'both')
  const entry = async (voucherNumber, voucherType, data, amount = 0, description = null) => {
    const v = await db.voucher.create({ data: { voucherNumber, voucherType, date: new Date('2026-03-05'), status: 'posted', ...data, ...(amount ? { lines: { create: [{ accountId: exp.id, debitPkr: amount, description }, { accountId: liab.id, creditPkr: amount }] } } : {}) } })
    vouchers.push(v.id); return v
  }
  await entry('ZSR-BILL-1', 'BILL', { partyId: vendor.id, total: 900 }, 900)
  await entry('ZSR-JV-1', 'JV', { memo: 'Month end' }, 78123.45, 'Lunch for qavaisz team')
  await entry('ZSR-JV-2', 'JV', { memo: 'Qavaisz voided', status: 'reversed' }, 10)
  await entry('ZSR-DR-1', 'BPV', { memo: 'Qavaisz draft', status: 'draft' }, 10)
  await entry('ZSR-QT-1', 'QT', { memo: 'Qavaisz quote', status: 'open', total: 50 })
  const pay = await entry('ZSR-BPV-1', 'BPV', { memo: 'March pay, 2 employees', total: 70000 }, 70000)
  run = await db.payrollRun.create({ data: { month: '1999-01' } })
  await db.payrollPayment.create({ data: { runId: run.id, date: new Date('2026-03-05'), method: 'cash', paymentAccountId: exp.id, amount: 70000, voucherId: pay.id, createdById: one.id, people: { create: [{ userId: one.id, amount: 30000 }, { userId: two.id, amount: 40000 }] } } })
  inbox = await db.inboxItem.create({ data: { messageId: 'zsr-1', chatJid: 'z', chatName: 'z', kind: 'image', status: 'review', payee: 'Qavaisz Khan', amount: 55, receivedAt: new Date() } })
  bank = await db.bankTransaction.create({ data: { accountId: exp.id, date: new Date('2026-03-05'), description: 'IBFT QAVAISZ', amount: -321.5, externalId: 'zsr-1' } })

  check('No sign-in is refused', (await call('/accounting/search?q=qavaisz')).status === 401)
  check('An agent is refused', (await call('/accounting/search?q=qavaisz', { token: agent })).status === 403)
  check('One letter looks for nothing', (await find('q')).rows.length === 0)

  const r = await find('qavaisz')
  check('A name finds the bill, the journal line and the salary', ['ZSR-BILL-1', 'ZSR-JV-1', 'ZSR-BPV-1'].every(x => nums(r).includes(x)), nums(r))
  check('A draft is not an entry', !nums(r).includes('ZSR-DR-1'))
  check('A voided entry is marked', r.rows.find(x => x.number === 'ZSR-JV-2')?.voided === true)
  check('The vendor, quote, Inbox item and bank line are listed', ['vendor', 'QT', 'inbox', 'bank'].every(k => r.rows.some(x => x.kind === k)), r.rows.map(x => x.kind))
  check('The salary says whose and how much of it', /Qavaisz Hameedz 30,000\.00/.test(r.rows.find(x => x.number === 'ZSR-BPV-1')?.text) && !/Bilalz/.test(r.rows.find(x => x.number === 'ZSR-BPV-1')?.text), r.rows.find(x => x.number === 'ZSR-BPV-1'))
  check('The journal line that has it is shown, with the journal amount', /Lunch for qavaisz/.test(r.rows.find(x => x.number === 'ZSR-JV-1')?.text) && r.rows.find(x => x.number === 'ZSR-JV-1')?.amount === 78123.45)
  check('Part of a name is enough', nums(await find('avais')).includes('ZSR-BPV-1'))
  check('Every word must be there', nums(await find('qavaisz lunch')).join() === 'ZSR-JV-1')
  check('First and last name find that person only', /Qavaisz/.test((await find('qavaisz hameedz')).rows.find(x => x.number === 'ZSR-BPV-1')?.text) && !(await find('bilalz traders')).rows.length)
  check('A type narrows a name', nums(await find('bill qavaisz')).join() === 'ZSR-BILL-1' && nums(await find('salary qavaisz')).join() === 'ZSR-BPV-1')
  check('An amount with commas finds its entry', nums(await find('78,123.45')).includes('ZSR-JV-1'))
  check('Money out on the bank line is found by its amount', (await find('321.50')).rows.some(x => x.kind === 'bank'))
  check('A voucher number is found', nums(await find('zsr-bill-1')).join() === 'ZSR-BILL-1')
  check('% and _ are plain characters', (await find('0%')).rows.some(x => x.text === 'Zboth 100% Party') && !nums(await find('%%')).length && !nums(await find('__')).length)
  check('A party that is both opens as either', (await find('zboth')).rows.map(x => x.kind).join() === 'customer,vendor')
  check('Quotes and brackets do no harm', (await find(`'"); drop --`)).total === 0)

  await db.voucher.createMany({ data: Array.from({ length: 53 }, (_, i) => ({ voucherNumber: `ZSR-M-${i}`, voucherType: 'JV', date: new Date('2026-03-06'), status: 'posted', memo: 'zmanyz' })) })
  const many = await find('zmanyz')
  check('The newest 50 are listed and the rest counted', many.rows.length === 50 && many.total === 53, [many.rows.length, many.total])
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  if (run) { await db.payrollPayment.deleteMany({ where: { runId: run.id } }); await db.payrollRun.delete({ where: { id: run.id } }) }
  if (inbox) await db.inboxItem.delete({ where: { id: inbox.id } })
  if (bank) await db.bankTransaction.delete({ where: { id: bank.id } })
  await db.voucherLine.deleteMany({ where: { voucherId: { in: vouchers } } })
  await db.voucher.deleteMany({ where: { OR: [{ id: { in: vouchers } }, { voucherNumber: { startsWith: 'ZSR-' } }] } })
  await db.accountingParty.deleteMany({ where: { id: { in: parties } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: users } } })
  await db.user.deleteMany({ where: { id: { in: users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
