// Phase 3 tax engine: sales tax on entries, withholding on payments, tax reports, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/tax.check.mjs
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
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')
const { taxOn } = require('../dist/modules/accounting/tax.js')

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
const made = { users: [], parties: [], accounts: [], codes: [] }
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
try {
  // Pure maths first
  check('Maths: exclusive 1,000 at 18% is 180', taxOn(1000, 18, 'sales', 'exclusive').tax === 180)
  const inc = taxOn(1000, 18, 'sales', 'inclusive')
  check('Maths: inclusive 1,000 at 18% is 847.46 + 152.54', inc.net === 847.46 && inc.tax === 152.54, JSON.stringify(inc))
  check('Maths: 333.33 at 18% rounds to 60.00', taxOn(333.33, 18, 'sales', 'exclusive').tax === 60)
  check('Maths: withholding 10% of 1,000 is -100 whatever the amounts setting', taxOn(1000, 10, 'wht_deducted', 'inclusive').tax === -100)

  const pw = 'TaxCheck#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Tax ${code}`, role, managerType, attendanceApplicable: false } })
    made.users.push(u.id); return u
  }
  await mk('ZTX1', 'MANAGER', 'Accountant'); await mk('ZTX3', 'AGENT')
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data?.accessToken
  const T = await signIn('ZTX1'), TG = await signIn('ZTX3')
  check('Test users signed in', !!T && !!TG)

  const list = await call('GET', '/accounting/tax/codes', { token: T })
  check('Codes: the starting Pakistan codes are there', Array.isArray(list.data) && list.data.some(c => c.name === 'GST 18% on sales') && list.data.some(c => c.kind === 'wht_deducted'), JSON.stringify(list.message))
  check('Codes: an agent is refused', (await call('GET', '/accounting/tax/codes', { token: TG })).status === 403)

  // Test tax accounts and codes of our own, so the ledger can be tied out exactly
  const mkAcc = async (code, name, type, l3) => {
    const a = await db.account.create({ data: { accountCode: code, accountName: name, level1: type === 'asset' ? 'Assets' : 'Liabilities', level2: type === 'asset' ? 'Current Assets' : 'Current Liabilities', level3: l3, accountType: type, normalBalance: type === 'asset' ? 'debit' : 'credit', currency: 'PKR' } })
    made.accounts.push(a.id); return a
  }
  const aOut = await mkAcc('ZTX-OUT', 'ZTX Output Tax', 'liability', 'Tax Liabilities')
  const aIn = await mkAcc('ZTX-IN', 'ZTX Input Tax', 'asset', 'Other Current Assets')
  const aWht = await mkAcc('ZTX-WHT', 'ZTX WHT Payable', 'liability', 'Tax Liabilities')
  const aAdv = await mkAcc('ZTX-ADV', 'ZTX Advance Tax', 'asset', 'Other Current Assets')
  const mkCode = async body => { const r = await call('POST', '/accounting/tax/codes', { token: T, body }); made.codes.push(r.data?.id); return r }
  const cOut = await mkCode({ name: 'ZTX GST 18 sales', kind: 'sales', rate: 18, accountId: aOut.id })
  const cIn = await mkCode({ name: 'ZTX GST 18 purchases', kind: 'purchase', rate: 18, accountId: aIn.id })
  const cWht = await mkCode({ name: 'ZTX WHT 10', kind: 'wht_deducted', section: '153(1)(b) ZTX', accountId: aWht.id })
  await call('POST', `/accounting/tax/codes/${cWht.data.id}/rates`, { token: T, body: { from: '2026-07-01', company: 10, companyNon: 10, other: 10, otherNon: 10 } })
  const cAdv = await mkCode({ name: 'ZTX WHT 5 suffered', kind: 'wht_suffered', rate: 5, section: '153(1)(b)', accountId: aAdv.id })
  check('Codes: four test codes saved', [cOut, cIn, cWht, cAdv].every(r => r.status === 201), JSON.stringify([cOut.message, cIn.message, cWht.message, cAdv.message]))
  check('Codes: a duplicate name is refused', (await call('POST', '/accounting/tax/codes', { token: T, body: { name: 'ztx gst 18 sales', kind: 'sales', rate: 17, accountId: aOut.id } })).status === 422)
  check('Codes: an income account is refused', (await call('POST', '/accounting/tax/codes', { token: T, body: { name: 'ZTX bad', kind: 'sales', rate: 5, accountId: (await db.account.findFirst({ where: { accountType: 'revenue', isPosting: true } })).id } })).status === 422)

  const income = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'revenue', currency: 'PKR' } })
  const expense = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'expense', currency: 'PKR' } })
  const bank = (await db.account.findMany({ where: { accountType: 'asset', isPosting: true, isActive: true, currency: 'PKR' } })).find(a => /bank/i.test(`${a.level3} ${a.level4 ?? ''}`) && a.level3 !== 'Undeposited Funds')
  const cust = await call('POST', '/accounting/parties', { token: T, body: { name: 'Tax Customer ZTX', type: 'customer', taxNumber: '1234567-8' } })
  const vend = await call('POST', '/accounting/parties', { token: T, body: { name: 'Tax Vendor ZTX', type: 'supplier', taxNumber: '7654321-0' } })
  made.parties.push(cust.data?.id, vend.data?.id)
  const post = body => call('POST', '/accounting/vouchers', { token: T, body: { currency: 'PKR', memo: 'Tax check', ...body } })
  const linesOf = async id => db.voucherLine.findMany({ where: { voucherId: id }, include: { account: { select: { id: true } } } })
  const on = (ls, accountId) => ls.filter(l => l.accountId === accountId).reduce((s, l) => s + Number(l.debitPkr) - Number(l.creditPkr), 0)
  const ar = await acc.systemAccount('ar'), ap = await acc.systemAccount('ap')

  // ── Entries ──────────────────────────────────────────────────────────
  const invA = await post({ formType: 'invoice', date: '2026-12-05', partyId: cust.data.id, amountsAre: 'exclusive', lines: [{ accountId: income.id, amount: 1000, taxCodeId: cOut.data.id }] })
  let ls = await linesOf(invA.data?.id)
  check('Exclusive invoice: AR 1,180, income 1,000, output tax 180', invA.status === 201 && near(on(ls, ar.id), 1180) && near(on(ls, income.id), -1000) && near(on(ls, aOut.id), -180), JSON.stringify(invA.message))
  check('Exclusive invoice: the total is 1,180 and amounts are exclusive', Number(invA.data?.total) === 1180 && invA.data?.amountsAre === 'exclusive')

  const invB = await post({ formType: 'invoice', date: '2026-12-06', partyId: cust.data.id, amountsAre: 'inclusive', lines: [{ accountId: income.id, amount: 1000, taxCodeId: cOut.data.id }] })
  ls = await linesOf(invB.data?.id)
  check('Inclusive invoice: AR 1,000, income 847.46, output tax 152.54', near(on(ls, ar.id), 1000) && near(on(ls, income.id), -847.46) && near(on(ls, aOut.id), -152.54), JSON.stringify(invB.message))

  const invC = await post({ formType: 'invoice', date: '2026-12-07', partyId: cust.data.id, amountsAre: 'exclusive', lines: [{ accountId: income.id, amount: 333.33, taxCodeId: cOut.data.id }, { accountId: income.id, amount: 100 }] })
  ls = await linesOf(invC.data?.id)
  check('Mixed invoice: tax only on the taxed line (60.00), AR 493.33', near(on(ls, aOut.id), -60) && near(on(ls, ar.id), 493.33), JSON.stringify(invC.message))

  const cm = await post({ formType: 'credit_memo', date: '2026-12-08', partyId: cust.data.id, paymentMethod: 'Sales return', amountsAre: 'exclusive', lines: [{ accountId: income.id, amount: 500, taxCodeId: cOut.data.id }] })
  ls = await linesOf(cm.data?.id)
  check('Credit memo: takes 90 off output tax and 590 off AR', near(on(ls, aOut.id), 90) && near(on(ls, ar.id), -590), JSON.stringify(cm.message))

  const bill = await post({ formType: 'bill', date: '2026-12-09', partyId: vend.data.id, amountsAre: 'exclusive', lines: [{ accountId: expense.id, amount: 1000, taxCodeId: cIn.data.id }] })
  const billEdit = await call('PUT', `/accounting/vouchers/${bill.data?.id}`, { token: T, body: { formType: 'bill', currency: 'PKR', memo: 'Tax check', date: '2026-12-09', partyId: vend.data.id, amountsAre: 'exclusive', lines: [{ accountId: expense.id, amount: 2000, taxCodeId: cIn.data.id }] } })
  ls = await linesOf(bill.data?.id)
  check('Bill edited to 2,000: input tax 360, AP 2,360', billEdit.status === 200 && near(on(ls, aIn.id), 360) && near(on(ls, ap.id), -2360) && ls.filter(l => l.isTax).length === 1, JSON.stringify(billEdit.message))

  const spend = await post({ formType: 'expense', date: '2026-12-10', paymentAccountId: bank.id, partyId: vend.data.id, lines: [{ accountId: expense.id, amount: 1000 }], withholding: [{ codeId: cWht.data.id }] })
  ls = await linesOf(spend.data?.id)
  check('Expense with withholding: expense 1,000, WHT payable 100, bank 900', near(on(ls, expense.id), 1000) && near(on(ls, aWht.id), -100) && near(on(ls, bank.id), -900), JSON.stringify(spend.message))

  const r1 = await post({ formType: 'invoice', date: '2026-12-10', partyId: cust.data.id, lines: [{ accountId: income.id, amount: 100, taxCodeId: cAdv.data.id }] })
  check('Withholding on an invoice is refused with words', r1.status === 422 && /Receive Payment/.test(r1.message ?? ''), r1.message)
  const r2 = await post({ formType: 'bill', date: '2026-12-10', partyId: vend.data.id, amountsAre: 'exclusive', lines: [{ accountId: expense.id, amount: 100, taxCodeId: cOut.data.id }] })
  check('A sales code on a bill is refused', r2.status === 422, r2.message)
  const r3 = await post({ formType: 'invoice', date: '2026-12-10', partyId: cust.data.id, amountsAre: 'none', lines: [{ accountId: income.id, amount: 100, taxCodeId: cOut.data.id }] })
  check('Out of scope with a sales code is refused', r3.status === 422, r3.message)
  const r4 = await post({ formType: 'journal', date: '2026-12-10', lines: [{ accountId: expense.id, debit: 100, taxCodeId: cIn.data.id }, { accountId: bank.id, credit: 100 }] })
  check('Tax on a journal is refused', r4.status === 422, r4.message)

  // ── Payments with withholding ────────────────────────────────────────
  const pay = await call('POST', '/accounting/pay-bills', { token: T, body: { paymentAccountId: bank.id, date: '2026-12-12', withholding: [{ partyId: vend.data.id, codeId: cWht.data.id }], applications: [{ targetId: bill.data.id, amount: 1000 }] } })
  const bp = pay.data?.[0]
  ls = bp ? await linesOf(bp.id) : []
  check('Pay Bills part payment with WHT: AP 1,000, bank 900, WHT 100', near(on(ls, ap.id), 1000) && near(on(ls, bank.id), -900) && near(on(ls, aWht.id), -100), JSON.stringify(pay.message))
  const vOpen = (await call('GET', `/accounting/open-items/vendors/${vend.data.id}`, { token: T })).data
  check('Pay Bills: the bill has 1,360 open', near(vOpen?.documents?.find(d => d.id === bill.data.id)?.open, 1360), JSON.stringify(vOpen?.documents))
  check('Pay Bills: a wrong-kind code is refused', (await call('POST', '/accounting/pay-bills', { token: T, body: { paymentAccountId: bank.id, date: '2026-12-12', withholding: [{ partyId: vend.data.id, codeId: cAdv.data.id }], applications: [{ targetId: bill.data.id, amount: 10 }] } })).status === 422)

  const rp = await call('POST', '/accounting/receive-payment', { token: T, body: { partyId: cust.data.id, date: '2026-12-13', amount: 1180, whtCodeId: cAdv.data.id, applications: [{ targetId: invA.data.id, amount: 1180 }] } })
  ls = rp.data?.id ? await linesOf(rp.data.id) : []
  const uf = await acc.systemAccount('uf')
  check('Receive payment with WHT: AR 1,180, Undeposited 1,121, advance tax 59', near(on(ls, ar.id), -1180) && near(on(ls, uf.id), 1121) && near(on(ls, aAdv.id), 59), JSON.stringify(rp.message))
  const undep = (await call('GET', '/accounting/undeposited', { token: T })).data?.find?.(u => u.id === rp.data?.id)
  check('Undeposited shows the 1,121 that arrived', near(undep?.total, 1121) && near(undep?.amountPkr, 1121), JSON.stringify(undep))
  const bar = (await call('GET', `/accounting/centre/customers?search=${encodeURIComponent(cust.data.name)}`, { token: T })).data?.summary
  check('Customers money bar: Not deposited is the 1,121 that arrived', near(bar?.undeposited?.amount, 1121), JSON.stringify(bar))
  const dep = await call('POST', '/accounting/deposits', { token: T, body: { bankAccountId: bank.id, date: '2026-12-14', paymentIds: [rp.data?.id] } })
  ls = dep.data?.id ? await linesOf(dep.data.id) : []
  check('Deposit takes 1,121 to the bank and clears Undeposited', near(on(ls, bank.id), 1121) && near(on(ls, uf.id), -1121), JSON.stringify(dep.message))

  const rp2 = await call('POST', '/accounting/receive-payment', { token: T, body: { partyId: cust.data.id, date: '2026-12-13', amount: 493.33, depositToId: bank.id, whtCodeId: cAdv.data.id, whtAmount: 40, applications: [{ targetId: invC.data.id, amount: 493.33 }] } })
  ls = rp2.data?.id ? await linesOf(rp2.data.id) : []
  check('Typed WHT 40: bank 453.33, advance tax 40', near(on(ls, bank.id), 453.33) && near(on(ls, aAdv.id), 40), JSON.stringify(rp2.message))
  const big = await call('POST', '/accounting/receive-payment', { token: T, body: { partyId: cust.data.id, date: '2026-12-13', amount: 100, whtCodeId: cAdv.data.id, whtAmount: 100 } })
  check('WHT as large as the payment is refused', big.status === 422, big.message)

  const rev = await call('POST', `/accounting/vouchers/${invB.data.id}/reverse`, { token: T })
  check('The inclusive invoice is reversed', rev.status === 201, rev.message)

  // ── Codes once used ──────────────────────────────────────────────────
  const rateEdit = await call('PUT', `/accounting/tax/codes/${cOut.data.id}`, { token: T, body: { name: 'ZTX GST 18 sales', kind: 'sales', rate: 17, accountId: aOut.id } })
  check('A used code keeps its rate', rateEdit.status === 422 && /new code/.test(rateEdit.message ?? ''), rateEdit.message)
  const off = await call('PUT', `/accounting/tax/codes/${cOut.data.id}`, { token: T, body: { name: 'ZTX GST 18 sales', kind: 'sales', rate: 18, accountId: aOut.id, isActive: false } })
  check('A used code can be switched off', off.status === 200 && off.data?.isActive === false, off.message)
  check('A used code cannot be deleted', (await call('DELETE', `/accounting/tax/codes/${cOut.data.id}`, { token: T })).status === 422)
  const offUse = await post({ formType: 'invoice', date: '2026-12-15', partyId: cust.data.id, amountsAre: 'exclusive', lines: [{ accountId: income.id, amount: 100, taxCodeId: cOut.data.id }] })
  check('A switched-off code is refused on a new entry', offUse.status === 422, offUse.message)
  await call('PUT', `/accounting/tax/codes/${cOut.data.id}`, { token: T, body: { name: 'ZTX GST 18 sales', kind: 'sales', rate: 18, accountId: aOut.id, isActive: true } })

  // ── Reports tie to the ledger ────────────────────────────────────────
  const S = (await call('GET', '/accounting/tax/summary?from=2026-12-01&to=2026-12-31', { token: T })).data
  const row = id => S?.rows?.find(r => r.id === id)
  const bal = async (id, sign) => { const t = await db.voucherLine.aggregate({ where: { accountId: id, voucher: { status: { in: ['posted', 'reversed'] } } }, _sum: { debitPkr: true, creditPkr: true } }); return Math.round(sign * (Number(t._sum.creditPkr ?? 0) - Number(t._sum.debitPkr ?? 0)) * 100) / 100 }
  check('Summary: output tax 150 (180 + 60 - 90, the reversed invoice nets to 0)', near(row(cOut.data.id)?.tax, 150), JSON.stringify(row(cOut.data.id)))
  check('Summary: output tax equals the output tax account', near(row(cOut.data.id)?.tax, await bal(aOut.id, 1)))
  check('Summary: input tax 360 equals the input tax account', near(row(cIn.data.id)?.tax, 360) && near(await bal(aIn.id, -1), 360))
  check('Summary: WHT deducted 200 equals the WHT payable account', near(row(cWht.data.id)?.tax, 200) && near(await bal(aWht.id, 1), 200), JSON.stringify(row(cWht.data.id)))
  check('Summary: WHT suffered 99 equals advance tax', near(row(cAdv.data.id)?.tax, 99) && near(await bal(aAdv.id, -1), 99), JSON.stringify(row(cAdv.data.id)))
  check('Summary: taxed sales 833.33 (1,000 + 333.33 - 500)', near(row(cOut.data.id)?.base, 833.33), JSON.stringify(row(cOut.data.id)))
  const D = (await call('GET', `/accounting/tax/detail?from=2026-12-01&to=2026-12-31&codeId=${cOut.data.id}`, { token: T })).data
  check('Detail: the rows add up to the summary tax', Array.isArray(D) && near(D.reduce((s, r) => s + r.tax, 0), 150), JSON.stringify(D?.map?.(r => [r.number, r.tax])))
  const W = (await call('GET', '/accounting/tax/detail?from=2026-12-01&to=2026-12-31&kind=wht_deducted', { token: T })).data
  check('Detail: WHT deducted rows carry the vendor NTN and section', W?.length >= 2 && W.every(r => r.section === '153(1)(b) ZTX') && W.some(r => r.ntn === '7654321-0'), JSON.stringify(W))

  const cert = await call('GET', `/accounting/tax/certificate/${bp?.id}`, { token: T })
  check('Certificate: the bill payment shows 1,000 paid and 100 withheld', near(cert.data?.rows?.[0]?.base, 1000) && near(cert.data?.rows?.[0]?.tax, 100) && cert.data?.party?.ntn === '7654321-0', JSON.stringify(cert.data))

  const set = await call('PUT', '/accounting/settings', { token: T, body: { taxEnabled: true } })
  check('Settings: tax can be switched on', set.status === 200 && set.data?.taxEnabled === true, set.message)

  const trail = await db.$queryRaw`SELECT count(*)::int AS c FROM audit_log WHERE entity = 'tax_codes' AND entity_id = ${cWht.data.id}`
  check('Audit: tax codes are on the trail', trail[0].c > 0)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  const vs = await db.voucher.findMany({ where: { OR: [{ memo: { in: ['Tax check', 'Received with bank deposit'] } }, { partyId: { in: made.parties.filter(Boolean) } }, { lines: { some: { accountId: { in: made.accounts } } } }] }, select: { id: true } })
  const all = new Set(vs.map(v => v.id))
  for (const r of await db.voucher.findMany({ where: { OR: [{ reversalOfId: { in: [...all] } }, { linkedVoucherId: { in: [...all] } }, { deposited: { some: { id: { in: [...all] } } } }] }, select: { id: true } })) all.add(r.id)
  await db.voucher.updateMany({ where: { depositId: { in: [...all] } }, data: { depositId: null } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, [...all])).catch(e => console.log('cleanup', e.message))
  await db.taxCode.deleteMany({ where: { id: { in: made.codes.filter(Boolean) } } })
  await db.account.deleteMany({ where: { id: { in: made.accounts } } }).catch(e => console.log('cleanup', e.message))
  await db.accountingParty.deleteMany({ where: { id: { in: made.parties.filter(Boolean) } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
