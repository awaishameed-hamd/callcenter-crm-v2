// Checks AccountingService.vouchersDeleteIn (a deleted WhatsApp entry takes its voucher out of the books)
// against the LOCAL test database, never production. Run after `npx nest build`: node test/voucher-delete.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
const { PrismaClient } = require('@prisma/client')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')

const db = new PrismaClient()
const acc = new AccountingService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const RUN = Date.now().toString(36).toUpperCase()

const [a1, a2] = await db.account.findMany({ where: { isPosting: true }, take: 2, select: { id: true } })
const user = await db.user.findFirst({ select: { id: true } })
const voucher = (type, extra = {}) => db.voucher.create({ data: {
  voucherNumber: `T-${type}-${RUN}-${Math.random().toString(36).slice(2, 6)}`, voucherType: type, date: new Date(), status: 'posted', total: 100, ...extra,
  lines: { create: [{ accountId: a1.id, debitPkr: 100 }, { accountId: a2.id, creditPkr: 100 }] },
} })

const bill = await voucher('BILL')
const pay = await voucher('BP')
await db.voucherApplication.create({ data: { paymentId: pay.id, targetId: bill.id, amount: 100 } })
await db.accountingAttachment.create({ data: { attachableType: 'voucher', attachableId: pay.id, filename: 'r.jpg', originalName: 'r.jpg', filePath: `t/${RUN}.jpg`, uploadedById: user.id } })
const fx = await voucher('JV', { linkedVoucherId: pay.id })
const rev = await voucher('JV', { reversalOfId: pay.id })

let refused = ''
try { await db.$transaction(tx => acc.vouchersDeleteIn(tx, [bill.id])) } catch (e) { refused = e?.response?.message ?? e.message }
check('a bill with a payment applied is not deleted', /Payments are applied/.test(String(refused)), refused)
check('  and it is still there', !!(await db.voucher.findUnique({ where: { id: bill.id } })))

const out = await db.$transaction(tx => acc.vouchersDeleteIn(tx, [pay.id]))
check('the payment is deleted', !(await db.voucher.findUnique({ where: { id: pay.id } })), JSON.stringify(out))
check('  its lines go with it', (await db.voucherLine.count({ where: { voucherId: pay.id } })) === 0)
check('  its application goes, so the bill is open again', (await db.voucherApplication.count({ where: { targetId: bill.id } })) === 0)
check('  its receipt attachment goes', (await db.accountingAttachment.count({ where: { attachableId: pay.id } })) === 0)
check('  its exchange-difference journal and reversal go', !(await db.voucher.findUnique({ where: { id: fx.id } })) && !(await db.voucher.findUnique({ where: { id: rev.id } })))
check('  the bill stays', !!(await db.voucher.findUnique({ where: { id: bill.id } })))

await db.$transaction(tx => acc.vouchersDeleteIn(tx, [bill.id]))   // tidy up: nothing depends on it now
check('the bill can be deleted once nothing is applied to it', !(await db.voucher.findUnique({ where: { id: bill.id } })))

await db.$disconnect()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
