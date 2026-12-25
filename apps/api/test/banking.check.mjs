// Phase 2 banking: reconciliation, statement lines for review, bank rules, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/banking.check.mjs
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
const made = { users: [], parties: [], rules: [] }
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
let bank = null, usdBank = null
try {
  const pw = 'Banking#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Banking ${code}`, role, managerType, attendanceApplicable: false } })
    made.users.push(u.id); return u
  }
  const accountant = await mk('ZBK1', 'MANAGER', 'Accountant')
  await mk('ZBK2', 'ADMIN'); await mk('ZBK3', 'AGENT')
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data?.accessToken
  const T = await signIn('ZBK1'), TA = await signIn('ZBK2'), TG = await signIn('ZBK3')
  check('Test users signed in', !!T && !!TA && !!TG)

  // A fresh PKR bank account, classified like an existing one
  const like = (await db.account.findMany({ where: { accountType: 'asset', isPosting: true, currency: 'PKR' } })).find(a => /bank/i.test(`${a.level3} ${a.level4 ?? ''}`) && a.level3 !== 'Undeposited Funds')
  bank = await db.account.create({ data: { accountCode: 'ZBK-001', accountName: 'Banking Check Bank', level1: like.level1, level2: like.level2, level3: like.level3, level4: like.level4, level5: like.level5, accountType: 'asset', normalBalance: 'debit', currency: 'PKR', parentId: like.parentId } })
  const exp = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'expense', currency: 'PKR' } })
  const inc = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'revenue', currency: 'PKR' } })
  const post = async body => { const r = await call('POST', '/accounting/vouchers', { token: T, body: { currency: 'PKR', memo: 'Banking check', ...body } }); return r }
  const dep = await post({ formType: 'bank_deposit', date: '2026-11-03', paymentAccountId: bank.id, lines: [{ accountId: inc.id, amount: 5000 }] })
  const spend = await post({ formType: 'expense', date: '2026-11-05', paymentAccountId: bank.id, lines: [{ accountId: exp.id, amount: 1000 }] })
  check('Two entries on the test bank posted', dep.status === 201 && spend.status === 201, JSON.stringify([dep.message, spend.message]))

  const accounts = await call('GET', '/accounting/banking/accounts', { token: T })
  const mine = accounts.data?.find?.(a => a.id === bank.id)
  check('Accounts: the test bank shows a book balance of 4,000', mine?.balance === 4000, JSON.stringify(mine))
  check('Accounts: an agent is refused', (await call('GET', '/accounting/banking/accounts', { token: TG })).status === 403)

  // ── Reconcile ─────────────────────────────────────────────────────────
  const R = `/accounting/banking/${bank.id}/reconcile`
  const st = await call('POST', R, { token: T, body: { statementDate: '2026-11-30', endingBalance: 3950, charge: { amount: 50, accountId: exp.id } } })
  check('Reconcile: started with a bank charge of 50', st.status === 201 && st.data?.open?.entries?.length === 1, JSON.stringify(st.message))
  const lines = st.data?.lines ?? []
  check('Reconcile: three lines up to the statement date, the charge already ticked', lines.length === 3 && lines.filter(l => l.cleared).length === 1 && lines.find(l => l.cleared)?.amount === -50, JSON.stringify(lines))
  check('Reconcile: beginning balance 0 the first time', st.data?.beginningBalance === 0)
  check('Reconcile: a second one at the same time is refused', (await call('POST', R, { token: T, body: { statementDate: '2026-11-30', endingBalance: 1 } })).status === 422)
  const early = await call('POST', `${R}/finish`, { token: T })
  check('Reconcile: finishing with a difference is refused', early.status === 422 && /difference is/i.test(early.message), JSON.stringify(early))
  const tick = await call('POST', `${R}/tick`, { token: T, body: { lineIds: lines.filter(l => !l.cleared).map(l => l.id), cleared: true } })
  check('Reconcile: two lines ticked', tick.data?.count === 2)
  const fin = await call('POST', `${R}/finish`, { token: T })
  check('Reconcile: finished at 0.00', fin.status === 201 && fin.data?.lines === 3, JSON.stringify(fin))
  check('Reconcile: the lines are reconciled', (await db.voucherLine.count({ where: { accountId: bank.id, cleared: 'reconciled' } })) === 3)

  const edit = await call('PUT', `/accounting/vouchers/${spend.data.id}`, { token: T, body: { formType: 'expense', date: '2026-11-05', currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: exp.id, amount: 1200 }] } })
  check('Reconciled: editing the entry is refused with words', edit.status === 409 && /finished bank reconciliation/.test(edit.message), JSON.stringify(edit))
  const del = await db.voucherLine.deleteMany({ where: { voucherId: spend.data.id } }).then(() => '', e => String(e.message))
  check('Reconciled: deleting its lines by hand is refused too', /RECONCILED/.test(del))
  check('Reconcile: a statement dated before the last one is refused', (await call('POST', R, { token: T, body: { statementDate: '2026-11-20', endingBalance: 0 } })).status === 422)

  const hist = await call('GET', `/accounting/banking/${bank.id}/reconciliations`, { token: T })
  check('History: one finished reconciliation', hist.data?.length === 1 && hist.data[0].endingBalance === 3950)
  const rep = await call('GET', `/accounting/banking/reconciliations/${hist.data[0].id}`, { token: T })
  check('Report: deposits 5,000 and payments 1,050 reconciled', rep.data?.deposits === 5000 && rep.data?.payments === -1050 && rep.data?.reconciled?.length === 3, JSON.stringify(rep.data))

  // Undo inside a books lock: ticks are not changes to the books
  const s = JSON.parse(before?.value ?? '{}')
  await db.appSetting.upsert({ where: { key: 'accounting_settings' }, update: { value: JSON.stringify({ ...s, lockDate: '2026-11-30' }) }, create: { key: 'accounting_settings', value: JSON.stringify({ lockDate: '2026-11-30' }) } })
  check('Undo: an accountant is refused', (await call('POST', `/accounting/banking/reconciliations/${hist.data[0].id}/undo`, { token: T })).status === 403)
  const undo = await call('POST', `/accounting/banking/reconciliations/${hist.data[0].id}/undo`, { token: TA })
  check('Undo: an admin reopens it, inside the books lock', undo.status === 201, JSON.stringify(undo))
  const reopened = await call('GET', R, { token: T })
  check('Undo: its lines are back to ticked, the reconciliation in progress again', reopened.data?.open && reopened.data.lines.filter(l => l.cleared).length === 3)
  check('Undo: finishing again works', (await call('POST', `${R}/finish`, { token: T })).status === 201)
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })

  // ── Statement lines ───────────────────────────────────────────────────
  const rows = [
    { date: '2026-12-02', amount: -2500, description: 'K-ELECTRIC BILL 123', reference: '0045' },
    { date: '2026-12-03', amount: 10000, description: 'IBFT FROM ACME' },
    { date: '2026-12-03', amount: -2500, description: 'K-ELECTRIC  bill 123', reference: '45' },
  ]
  const imp = await call('POST', `/accounting/banking/${bank.id}/import`, { token: T, body: { rows, mapping: { date: 0, amount: 2 } } })
  check('Import: three lines saved (two equal ones on different days stay two)', imp.data?.imported === 3, JSON.stringify(imp))
  const again = await call('POST', `/accounting/banking/${bank.id}/import`, { token: T, body: { rows } })
  check('Import: the same file again adds nothing', again.data?.imported === 0 && again.data?.skipped === 3, JSON.stringify(again.data))
  check('Import: the column mapping is remembered', (await call('GET', `/accounting/banking/${bank.id}/mapping`, { token: T })).data?.amount === 2)

  const rule = await call('POST', '/accounting/banking/rules', { token: T, body: { name: 'ZBK electricity', direction: 'out', textContains: 'k-electric', action: 'suggest', categoryId: exp.id, accountId: bank.id } })
  made.rules.push(rule.data?.id)
  check('Rules: saved', rule.status === 201, JSON.stringify(rule.message))
  check('Rules: a rule with nothing to look for is refused', (await call('POST', '/accounting/banking/rules', { token: T, body: { name: 'x', direction: 'out', action: 'exclude' } })).status === 422)

  const book = await post({ formType: 'bank_deposit', date: '2026-12-04', paymentAccountId: bank.id, lines: [{ accountId: inc.id, amount: 10000 }] })
  let feed = await call('GET', `/accounting/banking/${bank.id}/lines?status=review`, { token: T })
  const acme = feed.data?.rows?.find(r => r.amount === 10000), ke = feed.data?.rows?.filter(r => r.amount === -2500)
  check('Review: money in suggests the deposit already in the books', acme?.matches?.length === 1 && acme.matches[0].voucherId === book.data?.id, JSON.stringify(acme))
  check('Review: the electricity lines carry the rule', ke?.length === 2 && ke.every(r => r.rule?.categoryId === exp.id), JSON.stringify(ke))

  const m = await call('POST', `/accounting/banking/lines/${acme.id}/match`, { token: T, body: { lineId: acme.matches[0].lineId } })
  check('Match: done, the books line ticked', m.status === 201 && (await db.voucherLine.findUnique({ where: { id: acme.matches[0].lineId } })).cleared === 'cleared', JSON.stringify(m))
  check('Match: the same entry cannot take a second line', (await call('POST', `/accounting/banking/lines/${acme.id}/match`, { token: T, body: { lineId: acme.matches[0].lineId } })).status === 422)

  const bal = async () => (await call('GET', '/accounting/banking/accounts', { token: T })).data.find(a => a.id === bank.id).balance
  const b0 = await bal()
  const add = await call('POST', `/accounting/banking/lines/${ke[0].id}/add`, { token: T, body: { lines: [{ accountId: exp.id, amount: 2500 }] } })
  check('Add: a payment entry made from the line', add.status === 201 && !!add.data?.number, JSON.stringify(add))
  check('Add: the book balance falls by 2,500', (await bal()) === b0 - 2500)
  const wrong = await call('POST', `/accounting/banking/lines/${ke[1].id}/add`, { token: T, body: { lines: [{ accountId: exp.id, amount: 2000 }] } })
  check('Add: lines that do not add up to the statement are refused', wrong.status === 422 && /add up/.test(wrong.message))
  const acc1 = await call('POST', '/accounting/banking/lines/accept', { token: T, body: { ids: [ke[1].id] } })
  check('Accept: the second line goes in by its rule', acc1.data?.done === 1, JSON.stringify(acc1.data))

  const back = await call('POST', `/accounting/banking/lines/${ke[0].id}/undo`, { token: T })
  check('Undo: the added entry is deleted, the line back for review', back.status === 201 && !(await db.voucher.findUnique({ where: { id: add.data.id } })) && (await db.bankTransaction.findUnique({ where: { id: ke[0].id } })).status === 'review')
  await call('POST', '/accounting/banking/lines/exclude', { token: T, body: { ids: [ke[0].id] } })
  check('Exclude: the line is excluded', (await db.bankTransaction.findUnique({ where: { id: ke[0].id } })).status === 'excluded')

  // An open invoice: matching records the payment
  const cust = await call('POST', '/accounting/parties', { token: T, body: { name: 'Banking Customer ZBK', type: 'customer' } })
  made.parties.push(cust.data?.id)
  const inv = await post({ formType: 'invoice', date: '2026-12-01', partyId: cust.data?.id, lines: [{ accountId: inc.id, amount: 7500 }] })
  await call('POST', `/accounting/banking/${bank.id}/import`, { token: T, body: { rows: [{ date: '2026-12-10', amount: 7500, description: 'CHQ DEPOSIT ZBK' }] } })
  feed = await call('GET', `/accounting/banking/${bank.id}/lines?status=review`, { token: T })
  const chq = feed.data?.rows?.find(r => r.amount === 7500)
  check('Review: money in suggests the open invoice', chq?.documents?.some(d => d.id === inv.data?.id), JSON.stringify(chq))
  const paid = await call('POST', `/accounting/banking/lines/${chq.id}/match`, { token: T, body: { documentId: inv.data?.id } })
  check('Match invoice: a payment received is recorded', paid.status === 201 && /^RP/.test(paid.data?.number ?? ''), JSON.stringify(paid))
  const open = (await call('GET', `/accounting/open-items/customers/${cust.data?.id}`, { token: T })).data
  check('Match invoice: the invoice is paid', Array.isArray(open?.documents) && open.documents.length === 0, JSON.stringify(open))

  // Rule that adds by itself
  const auto = await call('POST', '/accounting/banking/rules', { token: T, body: { name: 'ZBK fees', direction: 'out', textContains: 'SMS FEE', action: 'add', categoryId: exp.id } })
  made.rules.push(auto.data?.id)
  const f2 = await call('POST', `/accounting/banking/${bank.id}/import`, { token: T, body: { rows: [{ date: '2026-12-11', amount: -150, description: 'SMS FEE DEC' }] } })
  check('Rule add: the fee is entered on import', f2.data?.added === 1, JSON.stringify(f2.data))

  // Currency: a PKR account takes a dollar entry at its rate, a dollar account never takes rupees
  const b1 = await bal(), fx = await post({ formType: "expense", date: "2026-12-12", currency: "USD", exchangeRate: 280, paymentAccountId: bank.id, lines: [{ accountId: exp.id, amount: 10 }] })
  check("Currency: USD 10 at 280 leaves a PKR bank as 2,800", fx.status === 201 && (await bal()) === b1 - 2800, JSON.stringify(fx))
  const { id: _i, createdAt: _c, updatedAt: _u, ...copy } = bank
  usdBank = await db.account.create({ data: { ...copy, accountCode: "ZBK-002", accountName: "Banking Check USD", currency: "USD" } })
  const pkr = await post({ formType: "expense", date: "2026-12-12", paymentAccountId: usdBank.id, lines: [{ accountId: exp.id, amount: 10 }] })
  check("Currency: a rupee entry on a dollar bank is refused", pkr.status === 422 && /is a USD account/.test(pkr.message), JSON.stringify(pkr))

  const trail = await db.$queryRaw`SELECT count(*)::int AS c FROM audit_log WHERE entity = 'bank_reconciliations' AND user_id = ${accountant.id}`
  check('Audit: reconciliations are on the trail with the accountant', trail[0].c > 0)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  if (usdBank) await db.account.delete({ where: { id: usdBank.id } }).catch(e => console.log('cleanup', e.message))
  if (bank) {
    const vs = await db.voucher.findMany({ where: { OR: [{ lines: { some: { accountId: bank.id } } }, { memo: 'Banking check' }, { partyId: { in: made.parties.filter(Boolean) } }] }, select: { id: true } })
    await db.voucherLine.updateMany({ where: { accountId: bank.id }, data: { cleared: 'uncleared', reconciliationId: null } })
    await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id))).catch(e => console.log('cleanup', e.message))
    await db.bankTransaction.deleteMany({ where: { accountId: bank.id } })
    await db.bankReconciliation.deleteMany({ where: { accountId: bank.id } })
    await db.bankConnection.deleteMany({ where: { accountId: bank.id } })
    await db.account.delete({ where: { id: bank.id } }).catch(e => console.log('cleanup', e.message))
  }
  await db.bankRule.deleteMany({ where: { id: { in: made.rules.filter(Boolean) } } })
  await db.accountingParty.deleteMany({ where: { id: { in: made.parties.filter(Boolean) } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
