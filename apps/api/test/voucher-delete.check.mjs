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

// Editing a posted voucher in place (a posted WhatsApp entry opened on Record Transaction)
const bank = await db.account.findFirst({ where: { isPosting: true, level3: { contains: 'Bank', mode: 'insensitive' } }, select: { id: true } })
const exp = await db.account.findFirst({ where: { isPosting: true, accountType: 'expense' }, select: { id: true } })
const form = (amount, extra = {}) => ({ formType: 'expense', date: '2026-12-10', currency: 'PKR', paymentAccountId: bank.id, memo: 'edit check', lines: [{ accountId: exp.id, amount }], ...extra })
const bpv = await acc.vouchersStore(user.id, form(1000))
await db.accountingAttachment.create({ data: { attachableType: 'voucher', attachableId: bpv.id, filename: 'r.jpg', originalName: 'r.jpg', filePath: `t/${RUN}-e.jpg`, uploadedById: user.id } })
const edited = await acc.vouchersUpdate(user.id, bpv.id, form(2500, { memo: 'changed' }))
check('an edited voucher keeps its id and number', edited.id === bpv.id && edited.voucherNumber === bpv.voucherNumber, `${bpv.voucherNumber} became ${edited.voucherNumber}`)
const lines = await db.voucherLine.findMany({ where: { voucherId: bpv.id } })
check('  its lines are replaced with the new amount', lines.length === 2 && lines.every(l => Number(l.debitPkr) + Number(l.creditPkr) === 2500), JSON.stringify(lines.map(l => [String(l.debitPkr), String(l.creditPkr)])))
check('  its memo and total change', edited.memo === 'changed' && Number(edited.total) === 2500)
check('  its receipt stays', (await db.accountingAttachment.count({ where: { attachableId: bpv.id } })) === 1)
const asJv = await acc.vouchersUpdate(user.id, bpv.id, { formType: 'journal', date: '2026-12-10', currency: 'PKR', lines: [{ accountId: exp.id, debit: 2500 }, { accountId: bank.id, credit: 2500 }] })
check('  turned into a journal it gets a JV number and loses its payment account', asJv.voucherType === 'JV' && asJv.voucherNumber.startsWith('JV') && asJv.paymentAccountId === null)
await acc.attachFiles([bpv.id], [{ key: 'accounting/00000000-0000-4000-8000-000000000000.pdf', name: 'extra.pdf', size: 10, mimeType: 'application/pdf' }], user.id)
check('a file attached on the entry screen is added', (await db.accountingAttachment.count({ where: { attachableId: bpv.id } })) === 2)
let bad = ''
try { await acc.attachFiles([bpv.id], [{ key: 'accounting-inbox/../secret', name: 'x' }], user.id) } catch (e) { bad = e?.response?.message ?? e.message }
check('  a key from anywhere else is refused', /not a file uploaded here/.test(String(bad)), bad)
await db.$transaction(tx => acc.vouchersDeleteIn(tx, [bpv.id]))

// General Ledger by account: a payment of 700 then a receipt of 200 into the same bank, on a day of their own
const day = '2031-01-15'
const p1 = await acc.vouchersStore(user.id, form(700, { date: day }))
const r1 = await acc.vouchersStore(user.id, { formType: 'bank_deposit', date: day, currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: exp.id, amount: 200 }] })
const before = await acc.generalLedgerByAccount({ accountId: bank.id, to: '2031-01-14' })
const opening = before.groups[0]?.closing ?? 0
const gl = await acc.generalLedgerByAccount({ accountId: bank.id, from: day, to: day })
const g = gl.groups.find(x => x.accountId === bank.id)
check('the ledger brings the balance forward from before the period', g && Math.abs(g.opening - opening) < 0.01, JSON.stringify({ opening, got: g?.opening }))
check('  a bank paid out runs into credit, then back with the receipt', g && Math.abs(g.rows[0].balance - (opening - 700)) < 0.01 && Math.abs(g.rows[1].balance - (opening - 500)) < 0.01, JSON.stringify(g?.rows.map(r => r.balance)))
check('  its totals add up', g && g.debit === 200 && g.credit === 700 && Math.abs(g.closing - (opening - 500)) < 0.01, JSON.stringify({ d: g?.debit, c: g?.credit, closing: g?.closing }))
check('  each line names its voucher and type', g && g.rows[0].voucherNumber === p1.voucherNumber && g.rows[0].voucherType === p1.voucherType)
await db.$transaction(tx => acc.vouchersDeleteIn(tx, [p1.id, r1.id]))

await db.$disconnect()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
