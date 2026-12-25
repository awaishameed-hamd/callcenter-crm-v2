// Withholding tax: sections by date and payee, yearly minimum, rent slabs, suggestions, deposits and CPR numbers,
// against the LOCAL test database only. Run after `npx nest build`, with the API env set:  node test/withholding.check.mjs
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
const { withhold, rateFor, byWords, taxYearRange } = require('../dist/modules/accounting/tax.js')
const { WHT_CARD, CARD_FROM } = require('../dist/modules/accounting/wht-card.js')
const { readSection } = require('../dist/modules/accounting/withholding.js')
const { callAi } = require('../dist/modules/inbox/inbox-core.js')

let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`) }
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005

// ── The card and the maths, with no database ───────────────────────────────────
const card = (section, name) => { const c = WHT_CARD.find(x => x.section === section && x.name === name); return { ...c, endsOn: null, rates: [{ from: CARD_FROM, ...c.rate }] } }
const none = { paid: 0, base: 0, tax: 0 }
const co = { name: 'X', company: true, filer: true, exempt: null }, person = { ...co, company: false }, coNon = { ...co, filer: false }, personNon = { ...person, filer: false }
const w = (section, amount, payee = co, year = none, o = {}) => withhold({ section, date: '2026-12-01', amount, salesTax: 0, payee, year, ...o })
check('Card: every name is there once and short enough', new Set(WHT_CARD.map(c => c.name)).size === WHT_CARD.length && WHT_CARD.every(c => c.name.length <= 80 && c.section.length <= 30))
{ // The free models answer in three shapes; no real one is called here
  const say = async (text) => { const real = globalThis.fetch; globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })); try { return await callAi({ gemini: 'x' }, 'q', null, { list: true }) } finally { globalThis.fetch = real } }
  const two = [{ i: 1, section: 1 }, { i: 2, section: 0 }]
  check('AI: a bare list is read like { items }', (await say(JSON.stringify(two))).items?.length === 2 && (await say(JSON.stringify({ items: two }))).items?.length === 2)
  const only = WHT_CARD.find(c => WHT_CARD.filter(x => x.section === c.section).length === 1), i = WHT_CARD.indexOf(only)
  check('AI: a section by its line number, or by a code only one has', readSection(i + 1, WHT_CARD) === only && readSection(String(i + 1), WHT_CARD) === only && readSection(only.section, WHT_CARD) === only)
  check('AI: a code several share, zero, nothing or nonsense picks none', ['153(1)(b)', 0, '', null, undefined, 'x', 9999].every(v => readSection(v, WHT_CARD) === undefined))
}
const goods = card('153(1)(a)', 'Goods')
check('Goods 100,000: 5,000 / 10,000 / 5,500 / 11,000 by payee', [w(goods, 100000), w(goods, 100000, coNon), w(goods, 100000, person), w(goods, 100000, personNon)].map(x => x.tax).join() === '5000,10000,5500,11000')
check('Goods 74,999 is below the yearly minimum, 75,000 is not', w(goods, 74999).tax === 0 && /Below 75,000/.test(w(goods, 74999).why) && w(goods, 75000).tax === 3750)
const cross = w(goods, 20000, co, { paid: 60000, base: 0, tax: 0 })
check('Crossing the minimum also taxes the 60,000 before it', cross.base === 80000 && cross.tax === 4000 && /60,000/.test(cross.why), cross)
check('After crossing, only the payment itself', w(goods, 10000, co, { paid: 80000, base: 80000, tax: 4000 }).tax === 500)
check('Unknown payee: goods ask who it is', w(goods, 100000, { ...co, company: null }).ask === 'status')
const spec = card('153(1)(b)', 'Specified services')
check('7 and 14 for everybody needs only the filer status', w(spec, 100000, { ...co, company: null }).tax === 7000 && w(spec, 100000, { ...co, filer: null }).ask === 'status')
check('No rate for a payee is said, never guessed', /no rate/.test(w(card('153(1)(a)', 'Goods, distributors of cigarettes'), 100000, coNon).problem))
const rent = card('155', 'Rent of property')
check('Rent: a person at 300,000 / 600,000 / 2,000,000 / 2,400,000 pays 0 / 15,000 / 155,000 / 255,000', [300000, 600000, 2000000, 2400000].map(a => w(rent, a, person).tax).join() === '0,15000,155000,255000')
check('Rent: not on the list pays double', [300000, 600000, 2000000].map(a => w(rent, a, personNon).tax).join() === '0,30000,310000')
let yr = { ...none }; const months = []
for (let i = 0; i < 12; i++) { const m = w(rent, 100000, person, yr); months.push(m.tax); yr = { paid: yr.paid + 100000, base: yr.base + m.base, tax: yr.tax + m.tax } }
check('Rent: 12 months of 100,000 add up to the tax on 1,200,000 (75,000)', yr.tax === 75000 && months.slice(0, 3).every(t => t === 0) && months[3] === 5000 && months[6] === 10000, months)
check('Rent: a company pays 15% from the first rupee', w(rent, 100000).tax === 15000)
check('An exemption certificate takes the tax to 0', w(goods, 500000, { ...co, exempt: 'EX-1' }).tax === 0)
const pra = card('Sales tax', 'Punjab, active company')
check('Sales tax: 20% of the 1,600 inside the payment', w(pra, 11600, co, none, { salesTax: 1600 }).tax === 320)
check('A date before the first rate is said', /no rate for this date/.test(w(goods, 100000, co, none, { date: '2026-06-30' }).problem))
check('An ended section is refused after its last day only', /ended/.test(w({ ...goods, endsOn: '2026-11-30' }, 100000).problem) && w({ ...goods, endsOn: '2026-12-01' }, 100000).tax === 5000)
const two = [{ from: '2026-07-01', company: 5 }, { from: '2027-01-01', company: 6 }]
check('A rate change starts on its own date', rateFor(two, '2026-12-31').company === 5 && rateFor(two, '2027-01-01').company === 6)
check('Whole rupees', w(spec, 33333.33).tax === 2333)
check('Tax year: June ends one, July starts the next', taxYearRange('2027-06-30').from === '2026-07-01' && taxYearRange('2027-07-01').from === '2027-07-01')
const income = WHT_CARD.filter(c => c.levy === 'income')
const by = t => { const m = byWords(income, t); return m && `${m.section.section} ${m.section.name}` }
const words = {
  'City Computers. 4 laptops for the floor': '153(1)(a) Goods', 'Office rent December': '155 Rent of property', 'Rent a car for the client visit': '153(1)(b) Specified services',
  'Audit fee 2026': '153(1)(b) Independent professional services', 'Website hosting renewal': '153(1)(b) IT and IT enabled services', 'Office renovation, civil work': '153(1)(c) Contracts',
  'Daily Jang newspaper ad': '153(1)(b) Advertising in print and electronic media', 'Security guards November': '153(1)(b) Specified services', 'Brokerage on the new office': '233 Commission and brokerage',
}
const wrong = Object.entries(words).filter(([t, s]) => by(t) !== s).map(([t, s]) => `${t}: ${by(t)}, not ${s}`)
check('Words: nine plain descriptions find their section', !wrong.length, wrong.join(' | '))
check('Words: a part of another word is no match', by('Current account, parental support') === null, by('Current account, parental support') ?? '')

// ── On the books ───────────────────────────────────────────────────────────────
const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService), acc = app.get(AccountingService)
const call = async (method, path, { token, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j, message: j?.message }
}
const made = { users: [], parties: [], accounts: [], codes: [], runs: [], deposits: [] }
try {
  const pw = 'WhtCheck#2026'
  for (const [code, role, managerType] of [['ZWH1', 'MANAGER', 'Accountant'], ['ZWH2', 'AGENT', null], ['ZWH3', 'AGENT', null]]) {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Wht ${code}`, role, managerType, attendanceApplicable: false } }); made.users.push(u.id)
  }
  const signIn = async c => (await call('POST', '/auth/login', { body: { identifier: c, password: pw } })).data?.accessToken
  const T = await signIn('ZWH1'), TA = await signIn('ZWH2')
  const api = (m, p, body) => call(m, `/accounting${p}`, { token: T, body })

  const codes = (await api('GET', '/tax/codes')).data
  const seeded = codes.filter(c => c.kind === 'wht_deducted' && c.sort > 0)
  check('Codes: the whole card is on the books with its rates', seeded.length === WHT_CARD.length && seeded.every(c => c.rates.length >= 1), `${seeded.length} of ${WHT_CARD.length}`)
  check('Codes: opening the list again adds nothing', (await api('GET', '/tax/codes')).data.length === codes.length)
  for (const [m, p] of [['POST', '/tax/suggest'], ['POST', '/tax/preview'], ['GET', '/tax/owed'], ['GET', '/tax/deposits'], ['PUT', '/tax/deposits/numbers'], ['POST', '/tax/deposits/pay']]) {
    const r = await call(m, `/accounting${p}`, { token: TA, body: m === 'GET' ? undefined : {} }); if (r.status !== 403) check(`An agent is refused ${p}`, false, r.status)
  }
  check('An agent is refused every withholding route', true)

  const mkAcc = async (code, name, type, l3) => { const a = await db.account.create({ data: { accountCode: code, accountName: name, level1: type === 'liability' ? 'Liabilities' : type === 'expense' ? 'Expenses' : 'Assets', level2: type === 'liability' ? 'Current Liabilities' : type === 'expense' ? 'Operating Expenses' : 'Current Assets', level3: l3, accountType: type, normalBalance: type === 'liability' ? 'credit' : 'debit', currency: 'PKR', isPosting: true } }); made.accounts.push(a.id); return a }
  const aWht = await mkAcc('ZWH-P', 'ZWH Tax Payable', 'liability', 'Tax Liabilities'), aIn = await mkAcc('ZWH-I', 'ZWH Input Tax', 'asset', 'Other Current Assets')
  const bank = await mkAcc('ZWH-B', 'ZWH Bank', 'asset', 'Cash at Bank'), cost = await mkAcc('ZWH-E', 'ZWH Costs', 'expense', 'Other Operating Expenses')
  const mk = async (body, rates) => { const r = await api('POST', '/tax/codes', { accountId: aWht.id, ...body }); made.codes.push(r.data?.id); if (rates) await api('POST', `/tax/codes/${r.data.id}/rates`, { from: '2026-07-01', ...rates }); return r.data }
  const G = await mk({ name: 'ZWH goods', kind: 'wht_deducted', section: 'ZWH-A', floor: 75000, hints: 'zwhwidget' }, { company: 5, companyNon: 10, other: 5.5, otherNon: 11 })
  const G2 = await mk({ name: 'ZWH goods special', kind: 'wht_deducted', section: 'ZWH-A', floor: 75000 }, { company: 1, companyNon: 2, other: 1, otherNon: 2 })
  const K = await mk({ name: 'ZWH contracts', kind: 'wht_deducted', section: 'ZWH-C' }, { company: 7.5, companyNon: 15, other: 8, otherNon: 16 })
  const R = await mk({ name: 'ZWH rent', kind: 'wht_deducted', section: 'ZWH-R', basis: 'rent' }, { company: 15, companyNon: 30, slabs: { filer: [{ over: 0, rate: 0 }, { over: 300000, rate: 5 }], non: [{ over: 0, rate: 0 }, { over: 300000, rate: 10 }] } })
  const ST = await mk({ name: 'ZWH sales tax', kind: 'wht_deducted', section: 'Sales tax', levy: 'sales', basis: 'sales_tax' }, { company: 20, companyNon: 20, other: 20, otherNon: 20 })
  const GST = await mk({ name: 'ZWH GST', kind: 'purchase', rate: 18, accountId: aIn.id })
  check('Slabs that do not start at 0 are refused', (await api('POST', `/tax/codes/${R.id}/rates`, { from: '2028-07-01', slabs: { filer: [{ over: 5, rate: 5 }], non: [{ over: 0, rate: 0 }] } })).status === 422)

  const party = async (name, o = {}) => { const r = await api('POST', '/parties', { name, type: 'supplier', ...o }); made.parties.push(r.data?.id); return r.data }
  const A = await party('Zwh Traders Pvt Ltd'), B = await party('Zwh Landlord', { entityType: 'individual', onAtl: true, cnic: '3520112345671' }), C = await party('Zwh Builders', { entityType: 'company', onAtl: true })
  check('CNIC is kept with dashes, encrypted in the table', B.cnic === '35201-1234567-1' && String((await db.$queryRaw`SELECT left(cnic, 4) AS c FROM accounting_parties WHERE id = ${B.id}`)[0].c) === 'enc:', B.cnic)
  check('A short CNIC is refused', (await api('PUT', `/tax/payees/${A.id}`, { cnic: '123' })).status === 422)
  const on = async (id, accountId) => (await db.voucherLine.findMany({ where: { voucherId: id, accountId } })).reduce((s, l) => s + Number(l.debitPkr) - Number(l.creditPkr), 0)
  const held = id => db.withholding.findMany({ where: { voucherId: id }, orderBy: { createdAt: 'asc' } })
  const spend = (o) => api('POST', '/vouchers', { formType: 'expense', currency: 'PKR', memo: 'Wht check', paymentAccountId: bank.id, ...o })

  // Expense, the minimum and who is paid
  const e0 = await spend({ date: '2026-12-01', partyId: A.id, lines: [{ accountId: cost.id, amount: 60000 }], withholding: [{ codeId: G.id }] })
  check('Nobody said who the vendor is: refused with words', e0.status === 422 && /Active Taxpayers List/.test(e0.message), e0.message)
  const st = await api('PUT', `/tax/payees/${A.id}`, { entityType: 'company', onAtl: true, salesTaxActive: true })
  check('Status is set from the payment screen, with the day it was checked', st.data?.entityType === 'company' && st.data?.onAtl === true && !!st.data?.atlCheckedAt, st)
  const e1 = await spend({ date: '2026-12-01', partyId: A.id, lines: [{ accountId: cost.id, amount: 60000 }], withholding: [{ codeId: G.id, by: 'rules' }] })
  let h = await held(e1.data?.id)
  check('Below the minimum: paid in full, the reason kept, no tax line', e1.status === 201 && near(await on(e1.data.id, bank.id), -60000) && h.length === 1 && Number(h[0].tax) === 0 && /Below 75,000/.test(h[0].why), h)
  const pv = await api('POST', '/tax/preview', { date: '2026-12-02', items: [{ key: 'x', partyId: A.id, amount: 20000, withholding: [{ codeId: G.id }] }] })
  check('Preview: crossing shows 4,000 on 80,000 before saving', pv.data?.[0]?.rows?.[0]?.tax === 4000 && pv.data[0].rows[0].base === 80000, pv.data)
  const e2 = await spend({ date: '2026-12-02', partyId: A.id, lines: [{ accountId: cost.id, amount: 20000 }], withholding: [{ codeId: G.id, by: 'ai' }] })
  check('Saving gives the same: tax 4,000, bank 16,000, expense 20,000', near(await on(e2.data?.id, aWht.id), -4000) && near(await on(e2.data?.id, bank.id), -16000) && near(await on(e2.data?.id, cost.id), 20000), e2.message)
  const e3 = await spend({ date: '2026-12-03', partyId: A.id, lines: [{ accountId: cost.id, amount: 10000 }], withholding: [{ codeId: G2.id }] })
  check('Another section of the same law shares the minimum: 1% of 10,000 only', near(await on(e3.data?.id, aWht.id), -100), e3.message)
  check('The vendor remembers the section used last', (await db.accountingParty.findUnique({ where: { id: A.id } })).whtCodeId === G2.id)
  const split = await spend({ date: '2026-12-03', partyId: C.id, lines: [{ accountId: cost.id, amount: 200000 }], withholding: [{ codeId: K.id, on: 120000 }, { codeId: G.id, on: 80000 }] })
  h = await held(split.data?.id)
  check('One payment under two sections: 9,000 + 4,000', h.map(x => Number(x.tax)).sort((a, b) => a - b).join() === '4000,9000' && near(await on(split.data.id, bank.id), -187000), split.message)
  check('Sections that add up to more than the payment are refused', (await spend({ date: '2026-12-03', partyId: C.id, lines: [{ accountId: cost.id, amount: 100 }], withholding: [{ codeId: K.id, on: 90 }, { codeId: G.id, on: 20 }] })).status === 422)
  // The payment form names the payee on its lines, never on the entry
  const onLine = await spend({ date: '2026-12-03', lines: [{ accountId: cost.id, amount: 5000, partyId: C.id }], withholding: [{ codeId: K.id }] })
  check('The payee on the line is who the tax is kept against', onLine.status === 201 && (await db.withholding.findFirst({ where: { voucherId: onLine.data?.id } }))?.partyId === C.id, JSON.stringify(onLine.data?.message))
  check('Its certificate names that payee', (await api('GET', `/tax/certificate/${onLine.data?.id}`)).data?.party?.name === C.name)
  check('It is taken back so later figures stay', (await api('POST', `/vouchers/${onLine.data?.id}/reverse`, {})).status < 300)
  check('Two payees on one payment with tax is refused', /one payee/.test((await spend({ date: '2026-12-03', lines: [{ accountId: cost.id, amount: 5000, partyId: C.id }, { accountId: cost.id, amount: 5000, partyId: A.id }], withholding: [{ codeId: K.id }] })).data?.message ?? ''))
  check('Tax as large as the payment is refused', (await spend({ date: '2026-12-03', partyId: C.id, lines: [{ accountId: cost.id, amount: 100 }], withholding: [{ codeId: K.id, amount: 100 }] })).status === 422)
  check('No payee: refused', /Choose the payee/.test((await spend({ date: '2026-12-03', lines: [{ accountId: cost.id, amount: 100 }], withholding: [{ codeId: K.id }] })).message))
  check('A section on a line is refused with where it goes', /Tax Withheld/.test((await spend({ date: '2026-12-03', partyId: C.id, lines: [{ accountId: cost.id, amount: 100, taxCodeId: K.id }] })).message))
  check('On a bill it is refused', (await api('POST', '/vouchers', { formType: 'bill', currency: 'PKR', memo: 'Wht check', date: '2026-12-03', partyId: C.id, lines: [{ accountId: cost.id, amount: 100 }], withholding: [{ codeId: K.id }] })).status === 422)

  // An edit replaces what was withheld and does not count itself twice
  const edit = await api('PUT', `/vouchers/${e2.data.id}`, { formType: 'expense', currency: 'PKR', memo: 'Wht check', paymentAccountId: bank.id, date: '2026-12-02', partyId: A.id, lines: [{ accountId: cost.id, amount: 30000 }], withholding: [{ codeId: G.id, by: 'person' }] })
  h = await held(e2.data.id)
  check('Edited to 30,000: 5% of 30,000 + the 60,000 before, once', edit.status === 200 && h.length === 1 && Number(h[0].tax) === 4500 && near(await on(e2.data.id, aWht.id), -4500), [edit.message, h])

  // Rent by the year
  const r1 = await spend({ date: '2026-12-01', partyId: B.id, lines: [{ accountId: cost.id, amount: 280000 }], withholding: [{ codeId: R.id }] })
  const r2 = await spend({ date: '2026-12-15', partyId: B.id, lines: [{ accountId: cost.id, amount: 100000 }], withholding: [{ codeId: R.id }] })
  check('Rent: 280,000 takes nothing, the next 100,000 takes 5% of the 80,000 over 300,000', Number((await held(r1.data?.id))[0]?.tax) === 0 && Number((await held(r2.data?.id))[0]?.tax) === 4000, [r1.message, r2.message])

  // Pay Bills: income tax and sales tax together, a part payment, two vendors
  const mkBill = async (p, amount, tax) => (await api('POST', '/vouchers', { formType: 'bill', currency: 'PKR', memo: 'Wht check', date: '2026-12-04', partyId: p.id, amountsAre: 'exclusive', lines: [{ accountId: cost.id, amount, description: 'zwhwidget', ...(tax ? { taxCodeId: GST.id } : {}) }] })).data
  const b1 = await mkBill(A, 100000, true), b2 = await mkBill(C, 50000, false)
  const sg = await api('POST', '/tax/suggest', { items: [{ key: 'a', partyId: A.id, billIds: [b1.id] }, { key: 'n', partyId: (await party('Zwh New')).id, billIds: [b1.id] }] })
  check('Suggest: last time first, then the words on the bill', sg.data?.suggestions?.[0]?.income?.by === 'last' && sg.data.suggestions[1].income?.codeId === G.id && sg.data.suggestions[1].income.by === 'rules', sg.data)
  const pay = await api('POST', '/pay-bills', { paymentAccountId: bank.id, date: '2026-12-10', applications: [{ targetId: b1.id, amount: 59000 }, { targetId: b2.id, amount: 50000 }],
    withholding: [{ partyId: A.id, codeId: G.id, by: 'last' }, { partyId: A.id, codeId: ST.id }, { partyId: C.id, codeId: K.id }] })
  const payA = pay.data?.[0], payC = pay.data?.[1]
  h = payA ? await held(payA.id) : []
  check('Pay Bills: half of a 118,000 bill takes 2,950 income tax and 1,800 sales tax (20% of 9,000)', h.map(x => Number(x.tax)).join() === '2950,1800' && near(await on(payA.id, bank.id), -(59000 - 4750)), [pay.message, h.map(x => Number(x.tax))])
  check('Pay Bills: the other vendor has its own 3,750', near(await on(payC?.id, aWht.id), -3750))
  const row = (await api('GET', `/open-items/vendors/${A.id}`)).data
  check('The bill is paid in full by the part, tax included: 59,000 open', near(row?.documents?.find(d => d.id === b1.id)?.open, 59000))
  const bp = (await api('GET', `/vouchers/${payA.id}`)).data
  check('The payment carries its sections for the screen', bp?.withholdings?.length === 2 && bp.withholdings.every(x => x.taxCode?.name))
  check('A vendor who is not paid here is refused', (await api('POST', '/pay-bills', { paymentAccountId: bank.id, date: '2026-12-10', applications: [{ targetId: b1.id, amount: 1000 }], withholding: [{ partyId: C.id, codeId: K.id }] })).status === 422)

  // Exemption certificate
  await api('PUT', `/tax/payees/${C.id}`, { exemptNo: 'EX-9', exemptFrom: '2026-12-01', exemptUntil: '2026-12-20' })
  const x1 = await spend({ date: '2026-12-20', partyId: C.id, lines: [{ accountId: cost.id, amount: 10000 }], withholding: [{ codeId: K.id }] }), x2 = await spend({ date: '2026-12-21', partyId: C.id, lines: [{ accountId: cost.id, amount: 10000 }], withholding: [{ codeId: K.id }] })
  check('A certificate works to its last day, and not after', Number((await held(x1.data.id))[0].tax) === 0 && Number((await held(x2.data.id))[0].tax) === 750)

  // Rates by date, and what is used stays
  check('A used rate cannot be changed', (await api('POST', `/tax/codes/${K.id}/rates`, { from: '2026-07-01', company: 9 })).status === 422)
  await api('POST', `/tax/codes/${K.id}/rates`, { from: '2027-01-01', company: 9, companyNon: 18, other: 9, otherNon: 18 })
  const n1 = await spend({ date: '2027-01-02', partyId: C.id, lines: [{ accountId: cost.id, amount: 10000 }], withholding: [{ codeId: K.id }] })
  check('A new rate applies from its date: 9% in January', Number((await held(n1.data.id))[0]?.tax) === 900, n1.message)
  check('December stays at 7.5%', Number((await held(x2.data.id))[0].tax) === 750)
  check('A used section cannot be deleted, it is ended', /End it/.test((await api('DELETE', `/tax/codes/${K.id}`)).message))
  await api('PUT', `/tax/codes/${K.id}`, { ...K, floor: null, endsOn: '2027-01-31' })
  check('An ended section is refused after its last day', /ended/.test((await spend({ date: '2027-02-01', partyId: C.id, lines: [{ accountId: cost.id, amount: 10000 }], withholding: [{ codeId: K.id }] })).message))

  // Reversal
  const rev = await api('POST', `/vouchers/${n1.data.id}/reverse`)
  const back = await held(rev.data?.id)
  check('Reversed: the tax is taken back too', rev.status === 201 && Number(back[0]?.tax) === -900 && back[0].reversesId, rev.message)
  const sum = async from => (await api('GET', `/tax/summary?from=${from}&to=2027-12-31`)).data.rows.filter(r => made.codes.includes(r.id) && r.kind === 'wht_deducted').reduce((s, r) => s + r.tax, 0)
  const ledger = async () => { const t = await db.voucherLine.aggregate({ where: { accountId: aWht.id, voucher: { status: { in: ['posted', 'reversed'] } } }, _sum: { debitPkr: true, creditPkr: true } }); return Number(t._sum.creditPkr) - Number(t._sum.debitPkr) }
  check('Report: withheld equals the ledger account', near(await sum('2026-07-01'), await ledger()), [await sum('2026-07-01'), await ledger()])

  // Review
  const list = (await api('GET', '/tax/detail?from=2026-12-01&to=2026-12-31&kind=wht_deducted')).data.filter(x => made.parties.includes(x.partyId))
  const ai = list.find(x => x.pickedBy === 'last')
  await api('POST', '/tax/review', { ids: [ai.id] })
  check('Reviewed is kept with who did it', !!(await db.withholding.findUnique({ where: { id: ai.id } })).reviewedById)

  // Deposits
  const mine = async () => (await api('GET', '/tax/owed')).data.filter(o => made.parties.includes(o.payeeId))
  let owed = await mine()
  check('To deposit: nothing at 0 and nothing reversed', owed.length > 0 && owed.every(o => o.tax > 0) && !owed.some(o => o.voucherId === n1.data.id))
  const dec = owed.filter(o => o.month === '2026-12')
  const prep = await api('POST', '/tax/deposits', { ids: dec.map(o => o.id), each: 'section' })
  const all = async () => (await api('GET', '/tax/deposits?month=2026-12')).data.filter(d => d.title.includes('ZWH'))
  let ds = await all()
  check('One slip for each section', prep.status === 201 && ds.length === new Set(dec.map(o => o.codeId)).size && near(ds.reduce((s, d) => s + d.amount, 0), dec.reduce((s, o) => s + o.tax, 0)), [prep.message, ds.length])
  check('The same tax cannot go in two slips', (await api('POST', '/tax/deposits', { ids: [dec[0].id] })).status === 422)
  const e2del = await api('POST', `/vouchers/${e2.data.id}/reverse`)
  check('A payment whose tax is in a slip cannot be reversed', e2del.status === 422 && /payment slip/.test(e2del.message), e2del.message)
  const e2edit = await api('PUT', `/vouchers/${e2.data.id}`, { formType: 'expense', currency: 'PKR', memo: 'Wht check', paymentAccountId: bank.id, date: '2026-12-02', partyId: A.id, lines: [{ accountId: cost.id, amount: 5 }] })
  check('Nor edited (the database refuses)', e2edit.status === 409 && /payment slip/.test(e2edit.message), e2edit)
  const nums = await api('PUT', '/tax/deposits/numbers', { rows: ds.map((d, i) => ({ id: d.id, psid: `PS${i}`, cprNo: `it-20261224-zwh-${i}` })) })
  ds = await all()
  check('CPR numbers for every slip in one go', nums.status === 200 && ds.every(d => /^IT-20261224-ZWH-\d$/.test(d.cprNo) && d.psid), nums.message)
  check('Two slips cannot share a CPR', (await api('PUT', '/tax/deposits/numbers', { rows: [{ id: ds[0].id, cprNo: ds[1].cprNo }] })).status === 422)
  const swap = await api('PUT', '/tax/deposits/numbers', { rows: [{ id: ds[0].id, cprNo: ds[1].cprNo }, { id: ds[1].id, cprNo: ds[0].cprNo }] })
  check('Two CPR numbers can change places', swap.status === 200, swap.message)
  const before = await ledger()
  const paid = await api('POST', '/tax/deposits/pay', { ids: ds.map(d => d.id), date: '2026-12-15', paymentAccountId: bank.id })
  ds = await all()
  check('Paid: the tax account goes down by the slips, each has its entry', paid.status === 201 && ds.every(d => d.voucherNumber && d.depositedOn === '2026-12-15') && near(before - (await ledger()), ds.reduce((s, d) => s + d.amount, 0)), paid.message)
  check('A slip is not paid twice', (await api('POST', '/tax/deposits/pay', { ids: [ds[0].id], date: '2026-12-15', paymentAccountId: bank.id })).status === 422)
  check('A paid slip cannot be taken apart', (await api('DELETE', `/tax/deposits/${ds[0].id}`)).status === 422)
  check('Its bank entry is not edited without saying which tax it pays', /pays withheld tax/.test((await api('PUT', `/vouchers/${ds[0].voucherId}`, { formType: 'expense' })).message))
  const cert = (await api('GET', `/tax/certificate/${payA.id}`)).data
  check('The certificate shows the CPR and the deposit date', cert?.rows?.length === 2 && cert.rows.every(r => r.cprNo && r.depositedOn === '2026-12-15'), cert)
  const det = (await api('GET', `/tax/deposits/${ds[0].id}`)).data
  check('A slip lists its payees, adding up to its amount', det?.rows?.length > 0 && near(det.rows.reduce((s, r) => s + r.tax, 0), det.amount))
  await api('POST', `/vouchers/${ds[0].voucherId}/reverse`)
  check('Payment reversed, then the slip comes apart and its tax is owed again', (await api('DELETE', `/tax/deposits/${ds[0].id}`)).status === 200 && (await mine()).filter(o => o.month === '2026-12').length === det.rows.length)

  // ── Paid from an entry: the tax is ticked on it, as salaries are (user, 2026-12-25) ──
  await api('PUT', `/tax/payees/${C.id}`, { exemptNo: null, exemptFrom: null, exemptUntil: null })
  for (const [codeId, amount] of [[K.id, 10000], [K.id, 20000], [G2.id, 300000], [G.id, 100000]]) await spend({ date: '2026-12-16', partyId: C.id, lines: [{ accountId: cost.id, amount }], withholding: [{ codeId }] })
  const open = async (id = '') => (await api('GET', `/tax/payable?voucherId=${id}`)).data
  const due = async (id) => (await open(id)).rows.filter(r => r.accountId === aWht.id)
  let rows = await due()
  const sumOf = l => Math.round(l.reduce((s, r) => s + r.tax, 0) * 100) / 100
  check('The tax ledgers and what can be paid on them', (await open()).accounts.includes(aWht.id) && rows.length >= 5 && rows.every(r => r.tax > 0 && r.payee), rows)
  const three = rows.filter(r => !r.id.startsWith('slip:')).slice(0, 3)
  const payTax = (o) => spend({ date: '2026-12-16', lines: [{ accountId: aWht.id, amount: sumOf(three) }], taxPaid: three.map(r => r.id), ...o })
  check('Ticks that do not add up to the ledger line are refused', /must match/.test((await payTax({ lines: [{ accountId: aWht.id, amount: sumOf(three) + 1 }] })).message))
  check('Ticks with no line on the tax ledger are refused', /another ledger/.test((await payTax({ lines: [{ accountId: cost.id, amount: sumOf(three) }] })).message))
  check('A bill cannot pay withheld tax', (await api('POST', '/vouchers', { formType: 'bill', currency: 'PKR', memo: 'Wht check', date: '2026-12-16', partyId: C.id, lines: [{ accountId: aWht.id, amount: sumOf(three) }], taxPaid: three.map(r => r.id) })).status === 422)
  const l0 = await ledger(), tp = await payTax()
  const slipsOf = id => db.taxDeposit.findMany({ where: { voucherId: id }, include: { withholdings: true } })
  let own = tp.data?.id ? await slipsOf(tp.data.id) : []
  check('The entry pays them: a slip for each section and month, all on the one entry', tp.status === 201 && own.length === new Set(three.map(r => `${r.name}${r.month}`)).size && near(sumOf(own.map(d => ({ tax: Number(d.amount) }))), sumOf(three)) && near(l0 - (await ledger()), sumOf(three)), tp.message)
  check('What is paid is on no other list', !(await due()).some(r => three.some(t => t.id === r.id)))
  check('The same tax is not paid twice', /paid already/.test((await payTax()).message))
  rows = await due(tp.data.id)
  check('Opened again, the entry shows what it pays as ticked', near(sumOf(rows.filter(r => r.on)), sumOf(three)) && rows.filter(r => r.on).length === own.length)
  // Edited: one slip less, one loose row more
  const [drop, ...stay] = rows.filter(r => r.on), more = rows.find(r => !r.on && !r.id.startsWith('slip:'))
  const next = [...stay, ...(more ? [more] : [])]
  const ed = next.length ? await api('PUT', `/vouchers/${tp.data.id}`, { formType: 'expense', currency: 'PKR', memo: 'Wht check', paymentAccountId: bank.id, date: '2026-12-17', lines: [{ accountId: aWht.id, amount: sumOf(next) }], taxPaid: next.map(r => r.id) }) : { status: 200 }
  own = await slipsOf(tp.data.id)
  check('Edited: what was unticked is owed again, the rest is paid on the new date', ed.status === 200 && near(sumOf(own.map(d => ({ tax: Number(d.amount) }))), sumOf(next)) && own.every(d => d.depositedOn.toISOString().startsWith('2026-12-17')) && (await due()).some(r => r.id === drop.id), ed.message)
  await api('POST', `/vouchers/${tp.data.id}/reverse`)
  check('Reversed: its slips wait to be paid again', (await due()).filter(r => own.some(d => r.id === `slip:${d.id}`)).length === own.length && own.length > 0)
  const left = await due(), jv = await api('POST', '/vouchers', { formType: 'journal', currency: 'PKR', memo: 'Wht check', date: '2026-12-18', lines: [{ accountId: aWht.id, debit: sumOf(left) }, { accountId: bank.id, credit: sumOf(left) }], taxPaid: left.map(r => r.id) })
  check('A journal pays everything left, slips and loose tax together', jv.status === 201 && (await due()).length === 0, jv.message)

  // Nobody's tax is withheld without a name, and staff can be the name
  const jw = (partyId) => api('POST', '/vouchers', { formType: 'journal', currency: 'PKR', memo: 'Wht check', date: '2026-12-18', lines: [{ accountId: cost.id, debit: 500 }, { accountId: aWht.id, credit: 500, partyId }] })
  check('A journal that withholds tax must say from whom', /employee, a vendor or a customer/.test((await jw()).message))
  check('With the payee it is saved', (await jw(C.id)).status === 201)
  const sp1 = (await api('POST', '/payees/staff', { userId: made.users[1] })).data, sp2 = (await api('POST', '/payees/staff', { userId: made.users[1] })).data
  made.parties.push(sp1.id)
  check('An employee is a payee, once', sp1.type === 'employee' && sp1.entityType === 'individual' && sp1.id === sp2.id && (await api('GET', '/payees/staff')).data.some(x => x.userId === made.users[1] && x.partyId === sp1.id), sp1)
  await api('PUT', `/tax/payees/${sp1.id}`, { onAtl: true })
  const es = await spend({ date: '2026-12-19', lines: [{ accountId: cost.id, amount: 10000, partyId: sp1.id }], withholding: [{ codeId: K.id }] })
  check('Tax is withheld from an employee: 8% of 10,000', Number((await held(es.data?.id))[0]?.tax) === 800, es.message)
  check('An employee is not in the customers or vendors', !(await api('GET', '/parties?type=supplier')).data.some(p => p.id === sp1.id))

  // Any section, the other way round: a customer withholds from us under it
  const cu = await party('Zwh Customer', { type: 'customer' }), hr = await acc.systemAccount('advanceTax'), sth = await acc.systemAccount('salesTaxHeld')
  const rc = (o) => api('POST', '/vouchers', { formType: 'sales_receipt', currency: 'PKR', memo: 'Wht check', date: '2026-12-20', paymentAccountId: bank.id, ...o })
  check('A receipt with tax taken from us must say who took it', /Choose who withheld/.test((await rc({ lines: [{ accountId: cost.id, amount: 10000, taxCodeId: G2.id }] })).message))
  const s1 = await rc({ lines: [{ accountId: cost.id, amount: 10000, taxCodeId: G2.id, partyId: cu.id }] })
  check('Our own rate that day (1%), on advance income tax, never on what we owe', near(await on(s1.data?.id, hr.id), 100) && near(await on(s1.data?.id, aWht.id), 0) && near(await on(s1.data?.id, bank.id), 9900), s1.message)
  const rcv = (o) => api('POST', '/receive-payment', { partyId: cu.id, date: '2026-12-20', amount: 11800, depositToId: bank.id, ...o })
  check('Sales tax withheld has to be typed', /Type the tax withheld/.test((await rcv({ whtCodeId: ST.id })).message))
  const s2 = await rcv({ whtCodeId: ST.id, whtAmount: 360 })
  check('Typed, it waits on its own ledger', near(await on(s2.data?.id, sth.id), 360) && near(await on(s2.data?.id, bank.id), 11440), s2.message)
  const us = (await api('GET', '/tax/detail?from=2026-12-01&to=2026-12-31&kind=wht_suffered')).data.filter(x => made.codes.includes(x.codeId))
  check('Both are under Deducted from us, with their rate', us.length === 2 && us.every(x => x.kind === 'wht_suffered' && x.party === 'Zwh Customer') && us.find(x => x.codeId === G2.id).rate === 1, us)
  const byUs = (await api('GET', '/tax/detail?from=2026-12-01&to=2026-12-31&kind=wht_deducted')).data
  check('Under We deducted there are only payments that lost tax, and none of those two', byUs.every(x => x.tax !== 0) && !byUs.some(x => [s1.data.id, s2.data.id].includes(x.voucherId)))
  const both = (await api('GET', '/tax/summary?from=2026-12-01&to=2026-12-31')).data.rows.filter(x => x.id === ST.id)
  check('A section used both ways has a row for each in the summary', both.some(x => x.kind === 'wht_suffered' && x.tax === 360) && both.some(x => x.kind === 'wht_deducted'), both)
  const c2 = (await api('GET', `/tax/certificate/${s1.data.id}`)).data
  check('The receipt has its certificate, from the customer', c2?.party?.name === 'Zwh Customer' && c2.rows[0].tax === 100 && c2.rows[0].kind === 'wht_suffered', c2)

  // Salaries: 60 people in one slip, or one each
  const month = '2031-02'
  const columns = [{ id: 'payroll_item_income_tax', name: 'Income Tax', kind: 'deduction', accountId: null }]
  const line = (tax) => ({ gross: 200000, lateDock: 0, net: 200000 - tax, excluded: false, held: false, items: { payroll_item_income_tax: tax }, loans: [] })
  const run = await db.payrollRun.create({ data: { month, status: 'approved', columns, settings: {} } }).catch(e => { console.log('run', e.message.slice(-300)); return null })
  if (run) {
    made.runs.push(run.id)
    await db.payrollLine.createMany({ data: made.users.map((userId, i) => ({ runId: run.id, userId, data: line(1000 * (i + 1)), net: 1 })) })
    const sal = (await api('GET', '/tax/owed')).data.filter(o => o.kind === 'salary' && o.month === month)
    check('Salary tax waits to be deposited, person by person', sal.length === 3 && sal.reduce((s, o) => s + o.tax, 0) === 6000, sal)
    const sp = await api('POST', '/tax/deposits', { ids: sal.map(o => o.id), each: 'payee' })
    const sd = (await api('GET', `/tax/deposits?month=${month}`)).data
    made.deposits.push(...sd.map(d => d.id))
    check('One slip each for salaries, under section 149', sp.data?.count === 3 && sd.every(d => d.section === '149' && d.payees === 1), sp.message)
    const del = await db.payrollLine.deleteMany({ where: { runId: run.id } }).then(() => 'deleted', e => e.message)
    check('A payroll month whose tax is in a slip cannot be sent back', /TAX_DEPOSITED/.test(del), del)
    await api('PUT', '/tax/deposits/numbers', { rows: sd.map((d, i) => ({ id: d.id, cprNo: `IT-2031-${i}` })) })
    for (const d of sd) await api('DELETE', `/tax/deposits/${d.id}`)
    check('Taken apart, the month is free again', (await db.payrollLine.deleteMany({ where: { runId: run.id } })).count === 3)
  } else check('Payroll run for the salary checks', false)

  const trail = await db.$queryRaw`SELECT count(*)::int AS c FROM audit_log WHERE entity IN ('tax_code_rates', 'tax_deposits') AND user_id = ${made.users[0]}`
  check('Audit: rates and deposits are on the trail with the person', trail[0].c > 5, trail)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  const parties = made.parties.filter(Boolean)
  const vs = await db.voucher.findMany({ where: { OR: [{ partyId: { in: parties } }, { lines: { some: { accountId: { in: made.accounts } } } }] }, select: { id: true } })
  await db.withholding.updateMany({ where: { partyId: { in: parties } }, data: { depositId: null } })
  await db.payrollLine.updateMany({ where: { runId: { in: made.runs } }, data: { taxDepositId: null } })
  await db.taxDeposit.deleteMany({ where: { OR: [{ createdById: { in: made.users } }, { id: { in: made.deposits } }] } })
  await db.payrollRun.deleteMany({ where: { id: { in: made.runs } } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id)), { timeout: 60000 }).catch(e => console.log('cleanup', e.message))
  await db.accountingParty.deleteMany({ where: { id: { in: parties } } })
  await db.taxCode.deleteMany({ where: { id: { in: made.codes.filter(Boolean) } } })
  await db.account.deleteMany({ where: { id: { in: made.accounts } } }).catch(e => console.log('cleanup', e.message))
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
