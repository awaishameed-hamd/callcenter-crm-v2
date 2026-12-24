// FBR digital invoicing against a stand-in for FBR's server and the LOCAL test database only (never the real FBR).
// Run after `npx nest build`, with the API env set:  node test/fbr.check.mjs
import { createRequire } from 'module'
import { createServer } from 'http'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/@localhost:5433\//.test(process.env.DATABASE_URL)) { console.error('Refusing: not the local test database.'); process.exit(1) }

// ── The stand-in: what it does depends on the invoice's first line ─────────────
const got = []
let seq = 1747119701000
const fake = createServer((req, res) => {
  let text = ''
  req.on('data', d => { text += d })
  req.on('end', () => {
    const body = JSON.parse(text || '{}'), say = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof o === 'string' ? o : JSON.stringify(o)) }
    got.push({ method: req.method, path: req.url, auth: req.headers.authorization, body })
    if (!/^Bearer (sandbox|production)-token$/.test(req.headers.authorization ?? '')) return say(401, {})
    if (req.url === '/dist/v1/Get_Reg_Type') return say(200, { statuscode: '00', REGISTRATION_NO: body.Registration_No, REGISTRATION_TYPE: body.Registration_No === '1111111' ? 'Registered' : 'unregistered' })
    if (req.url === '/dist/v1/statl') return say(200, { 'status code': '01', status: body.regno === '1111111' ? 'Active' : 'In-Active' })
    const what = body.items?.[0]?.productDescription ?? ''
    if (/HANG/.test(what)) return req.socket.destroy()
    if (/ERR500/.test(what)) return say(500, 'oops')
    if (/TOPBAD/.test(what)) return say(200, { dated: 'x', validationResponse: { statusCode: '01', status: 'Invalid', errorCode: '0052', error: 'Provide proper HS Code', invoiceStatuses: null } })
    if (/LINEBAD/.test(what)) return say(200, { dated: 'x', validationResponse: { statusCode: '00', status: 'invalid', error: '', invoiceStatuses: [{ itemSNo: '1', statusCode: '01', status: 'Invalid', invoiceNo: null, errorCode: '0046', error: 'Provide rate.' }] } })
    if (/NONUM/.test(what)) return say(200, { validationResponse: { statusCode: '00', status: 'Valid', error: '', invoiceStatuses: [{ itemSNo: '1', statusCode: '00', status: 'Valid' }] } })
    const number = /validate/.test(req.url) ? undefined : `7000007DI${++seq}`
    setTimeout(() => say(200, { ...(number ? { invoiceNumber: number } : {}), dated: '2026-12-10 10:00:00', validationResponse: { statusCode: '00', status: 'Valid', error: '', invoiceStatuses: body.items.map((_, i) => ({ itemSNo: String(i + 1), statusCode: '00', status: 'Valid', invoiceNo: number && `${number}-${i + 1}`, errorCode: '', error: '' })) } }), /SLOW/.test(what) ? 600 : 0)
  })
})
await new Promise(r => fake.listen(0, '127.0.0.1', r))
process.env.FBR_URL = `http://127.0.0.1:${fake.address().port}`

const { NestFactory } = require('@nestjs/core')
const { AppModule } = require('../dist/app.module.js')
const { TransformInterceptor } = require('../dist/common/interceptors/transform.interceptor.js')
const { GlobalExceptionFilter } = require('../dist/common/filters/http-exception.filter.js')
const { hashSecret } = require('../dist/common/crypto/password.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')
const { fbrId, readAnswer } = require('../dist/modules/accounting/fbr.js')

let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`) }
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005

check('NTN without its check digit, CNIC whole, anything else nothing', [fbrId('1234567-8'), fbrId('1234567'), fbrId('35201-1234567-1'), fbrId('12'), fbrId(null, '3520112345671')].join() === '1234567,1234567,3520112345671,,3520112345671')
check('An answer is good only when the whole of it is', !readAnswer({ invoiceNumber: 'x', validationResponse: { statusCode: '00', status: 'Valid', invoiceStatuses: [{ statusCode: '00', status: 'Valid' }, { itemSNo: '2', statusCode: '01', status: 'Invalid', error: 'no' }] } }).valid && !readAnswer({}).valid)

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
const made = { users: [], parties: [], accounts: [], codes: [], services: [] }
const KEYS = ['accounting_settings', 'fbr.token.sandbox', 'fbr.token.production']
const before = await db.$queryRaw`SELECT key, value FROM app_settings WHERE key IN ('accounting_settings', 'fbr.token.sandbox', 'fbr.token.production')`   // as stored
const reset = async () => { await db.fbrInvoice.deleteMany({ where: { voucher: { partyId: { in: made.parties.filter(Boolean) } } } }) }
try {
  const pw = 'FbrCheck#2026'
  for (const [code, role, managerType] of [['ZFB1', 'MANAGER', 'Accountant'], ['ZFB2', 'AGENT', null], ['ZFB3', 'DIRECTOR', null]]) {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Fbr ${code}`, role, managerType, attendanceApplicable: false } }); made.users.push(u.id)
  }
  const signIn = async c => (await call('POST', '/auth/login', { body: { identifier: c, password: pw } })).data?.accessToken
  const T = await signIn('ZFB1'), TA = await signIn('ZFB2'), TD = await signIn('ZFB3')
  const api = (m, p, body, token = T) => call(m, `/accounting${p}`, { token, body })

  // Who may do what
  const routes = [['GET', '/fbr/tokens'], ['PUT', '/fbr/tokens'], ['GET', '/fbr/invoices'], ['POST', '/fbr/invoices/check'], ['POST', '/fbr/invoices/send'], ['POST', '/fbr/invoices/x/settle'], ['GET', '/fbr/paper/x'], ['POST', '/fbr/parties/check'], ['GET', '/fbr/statement']]
  check('An agent is refused every FBR route', (await Promise.all(routes.map(([m, p]) => api(m, p, m === 'GET' ? undefined : {}, TA)))).every(r => r.status === 403))
  check('An accountant cannot switch FBR on', (await api('PUT', '/settings', { fbr: { on: true } })).status === 422)
  check('An accountant cannot change the token', (await api('PUT', '/fbr/tokens', { mode: 'sandbox', token: 'sandbox-token' })).status === 422)
  const set = (fbr, o = {}) => api('PUT', '/settings', { fbr, ...o }, TD)
  check('A bad HS code is refused', (await set({ hsCode: '98' })).status === 422)
  await set({ on: false })
  const off = await api('POST', '/fbr/invoices/send', { ids: ['x'] })
  check('Switched off, nothing is sent', off.status === 422 && /off/.test(off.message), off.message)
  const st = await set({ on: true, mode: 'sandbox', province: null, scenario: 'sn019', hsCode: '9815.6000', saleType: 'Services', uom: 'Numbers, pieces, units', salaryCode: '64020004' }, { companyName: 'Zfb Seller', ntn: '7000007-1', address: 'Lahore' })
  check('Settings are kept', st.data?.fbr?.on === true && st.data.fbr.scenario === 'SN019' && st.data.fbr.province === null, st.message)
  await db.appSetting.deleteMany({ where: { key: { in: KEYS.slice(1) } } })
  check('Without a token it says so', /no sandbox token/.test((await api('POST', '/fbr/invoices/send', { ids: ['x'] })).message))
  const tk = await api('PUT', '/fbr/tokens', { mode: 'sandbox', token: 'sandbox-token' }, TD); await api('PUT', '/fbr/tokens', { mode: 'production', token: 'production-token' }, TD)
  check('The token never comes back, and is encrypted in the table', !!tk.data?.sandbox && !JSON.stringify(tk.data).includes('sandbox-token') && String((await db.$queryRaw`SELECT left(value, 4) AS v FROM app_settings WHERE key = 'fbr.token.sandbox'`)[0].v) === 'enc:' && !JSON.stringify((await api('GET', '/settings')).data).includes('-token'), tk)

  // The books
  const mkAcc = async (code, name, type, l3) => { const a = await db.account.create({ data: { accountCode: code, accountName: name, level1: type === 'liability' ? 'Liabilities' : type === 'revenue' ? 'Income' : 'Assets', level2: type === 'liability' ? 'Current Liabilities' : type === 'revenue' ? 'Revenue' : 'Current Assets', level3: l3, accountType: type, normalBalance: type === 'asset' ? 'debit' : 'credit', isPosting: true } }); made.accounts.push(a.id); return a }
  const aTax = await mkAcc('ZFB-T', 'ZFB Output Tax', 'liability', 'Tax Liabilities'), income = await mkAcc('ZFB-R', 'ZFB Sales', 'revenue', 'Service Revenue')
  const GST = (await api('POST', '/tax/codes', { name: 'ZFB GST', kind: 'sales', rate: 18, accountId: aTax.id })).data; made.codes.push(GST?.id)
  const party = async (name, o = {}) => { const r = await api('POST', '/parties', { name, type: 'customer', ...o }); made.parties.push(r.data?.id); return r.data }
  const A = await party('Zfb Buyer Ltd'), W = await party('Zfb Walk in', { province: 'SINDH', fbrRegistered: false, address: 'Karachi' })
  check('A province FBR does not know is refused', (await api('POST', '/parties', { name: 'Zfb x', type: 'customer', province: 'Texas' })).status === 422)
  const sv = (await api('POST', '/dimensions/services', { name: 'ZFB hosting', hsCode: '9813.1000', saleType: 'Services', uom: 'Bill of lading' })).data; made.services.push(sv?.id)
  check('A service keeps its HS code', sv?.hsCode === '9813.1000', sv)
  const inv = async (partyId, lines, o = {}) => { const r = await api('POST', '/vouchers', { formType: 'invoice', date: '2026-12-10', currency: 'PKR', partyId, lines, ...o }); if (r.status !== 201) console.log('invoice', r.message); return r.data }
  const line = (description, amount, o = {}) => ({ accountId: income.id, amount, description, ...o })
  const one = await inv(A.id, [line('Calls', 1000, { taxCodeId: GST.id, serviceId: sv.id }), line('Set up', 500.5)], { amountsAre: 'exclusive' })
  const list = async () => (await api('GET', '/fbr/invoices?from=2026-12-01&to=2026-12-31')).data, row = async id => (await list()).find(x => x.id === id)
  const send = (ids, t = T) => api('POST', '/fbr/invoices/send', { ids }, t)

  let r = await row(one.id)
  check('The list says what is missing', r?.status === 'none' && ['your province (Settings, FBR)', 'if the customer is registered for sales tax', "the customer's province", "the customer's address"].every(m => r.missing.includes(m)) && r.total === 1680.5, r)
  const n0 = got.length, early = await send([one.id])
  check('Something missing: FBR is not asked, the reason is kept', got.length === n0 && early.data?.[0]?.ok === false && /Missing/.test(early.data[0].error) && (await row(one.id)).status === 'failed', early)
  await set({ province: 'PUNJAB' })
  await api('PUT', `/parties/${A.id}`, { name: A.name, type: 'customer', taxNumber: '1111111-9', address: 'Mall Road\nLahore', province: 'PUNJAB', fbrRegistered: true })
  check('Then nothing is', (await row(one.id)).missing.length === 0, await row(one.id))

  // Checking and sending in the sandbox
  const ck = await api('POST', '/fbr/invoices/check', { ids: [one.id] })
  check('Check asks and keeps nothing', ck.data?.[0]?.ok === true && got.at(-1).path === '/di_data/v1/di/validateinvoicedata_sb' && (await row(one.id)).status === 'failed', ck)
  const s1 = await send([one.id]); let g = got.at(-1)
  check('Sent to the sandbox, with its token and scenario', s1.data?.[0]?.ok === true && /^7000007DI\d{13}$/.test(s1.data[0].fbrNumber) && g.path === '/di_data/v1/di/postinvoicedata_sb' && g.auth === 'Bearer sandbox-token' && g.body.scenarioId === 'SN019', s1)
  const b = g.body, [i1, i2] = b.items
  check('Heads: seller and buyer as FBR numbers them', b.invoiceType === 'Sale Invoice' && b.invoiceDate === '2026-12-10' && b.sellerNTNCNIC === '7000007' && b.buyerNTNCNIC === '1111111' && b.buyerRegistrationType === 'Registered' && b.buyerProvince === 'PUNJAB' && b.buyerAddress === 'Mall Road Lahore', b)
  check('Lines: value, tax, rate, code and unit from the service', i1.valueSalesExcludingST === 1000 && i1.salesTaxApplicable === 180 && i1.totalValues === 1180 && i1.rate === '18%' && i1.hsCode === '9813.1000' && i1.uoM === 'Bill of lading' && i1.productDescription === 'Calls', i1)
  check('A line without tax goes at 0%, with the codes from Settings', i2.rate === '0%' && i2.salesTaxApplicable === 0 && i2.totalValues === 500.5 && i2.hsCode === '9815.6000', i2)
  check('What was sent is kept encrypted', String((await db.$queryRaw`SELECT left(request, 4) AS v FROM fbr_invoices WHERE "voucherId" = ${one.id}`)[0].v) === 'enc:')
  const pp = await api('GET', `/fbr/paper/${one.id}`)
  check('The paper has its number and a QR code, marked as a test', pp.data?.number === s1.data[0].fbrNumber && pp.data.test === true && pp.data.qr.startsWith('data:image/png'), pp.message)
  const ed = await api('PUT', `/vouchers/${one.id}`, { formType: 'invoice', date: '2026-12-10', currency: 'PKR', partyId: A.id, amountsAre: 'exclusive', lines: [line('Calls', 2000, { taxCodeId: GST.id })] })
  check('A sandbox test does not lock the invoice', ed.status === 200, ed.message)

  // The real one
  await set({ mode: 'production' })
  check('A sandbox number counts for nothing in production', (await row(one.id)).status === 'none')
  const s2 = await send([one.id]); g = got.at(-1)
  check('Production: its own address and token, no scenario, the edited amount', s2.data?.[0]?.ok === true && g.path === '/di_data/v1/di/postinvoicedata' && g.auth === 'Bearer production-token' && !('scenarioId' in g.body) && g.body.items[0].totalValues === 2360, s2)
  const n1 = got.length, again = await send([one.id])
  check('It is never sent twice', got.length === n1 && /at FBR already/.test(again.data?.[0]?.error), again)
  const no = []
  no.push(await api('PUT', `/vouchers/${one.id}`, { formType: 'invoice', date: '2026-12-10', currency: 'PKR', partyId: A.id, lines: [line('Calls', 1)] }), await api('POST', `/vouchers/${one.id}/reverse`))
  check('Edit and reverse are refused with its FBR number', no.every(x => x.status === 409 && x.message.includes(s2.data[0].fbrNumber)), no)
  const wiped = await db.$transaction(tx => acc.vouchersDeleteIn(tx, [one.id])).then(() => 'deleted', e => e.message)
  check('Nothing in the program can delete it', /AT_FBR/.test(wiped) && !!(await db.fbrInvoice.findUnique({ where: { voucherId: one.id } })), wiped)
  check('Its own notes still change', !!(await db.voucher.update({ where: { id: one.id }, data: { sentAt: new Date(), memo: 'x' } })))

  // Two people at once
  const slow = await inv(W.id, [line('SLOW calls', 100)]), n2 = got.length
  const two = await Promise.all([send([slow.id]), send([slow.id])])
  check('Two people sending at once: one goes, the other is told', got.length === n2 + 1 && two.filter(x => x.data?.[0]?.ok).length === 1, two)
  check('A walk in customer goes as Unregistered, without a number', got.at(-1).body.buyerRegistrationType === 'Unregistered' && got.at(-1).body.buyerNTNCNIC === '', got.at(-1).body)

  // Refusals and silence
  const [top, ln, hang, e500, nonum, good] = await Promise.all(['TOPBAD', 'LINEBAD', 'HANG', 'ERR500', 'NONUM', 'Fine'].map(d => inv(W.id, [line(d, 100)])))
  const many = (await send([top, ln, hang, e500, nonum, good].map(x => x.id))).data, by = id => many.find(x => x.id === id)
  check('Refused: FBR\'s own words are kept', by(top.id).error === '0052 Provide proper HS Code' && by(ln.id).error === 'Line 1: 0046 Provide rate.' && (await row(ln.id)).status === 'failed', many)
  check('No clear answer is never called sent or refused', (await Promise.all([hang, e500, nonum].map(x => row(x.id)))).every(x => x.status === 'unsure'), many)
  check('One bad invoice does not stop the next', by(good.id).ok === true)
  const n3 = got.length, blind = await send([hang.id])
  check('An unsure one is not sent again by itself', got.length === n3 && /IRIS/.test(blind.data[0].error))
  check('An unsure one is locked too', (await api('POST', `/vouchers/${hang.id}/reverse`)).status === 409)
  check('A refused one can be corrected', (await api('PUT', `/vouchers/${ln.id}`, { formType: 'invoice', date: '2026-12-10', currency: 'PKR', partyId: W.id, lines: [line('Fixed', 100)] })).status === 200)
  check('and sent again', (await send([ln.id])).data[0].ok === true)
  check('Settling needs a real number', (await api('POST', `/fbr/invoices/${hang.id}/settle`, { fbrNumber: '123' })).status === 422 && (await api('POST', `/fbr/invoices/${hang.id}/settle`, {})).status === 422)
  check('A number on another invoice is refused', (await api('POST', `/fbr/invoices/${hang.id}/settle`, { fbrNumber: s2.data[0].fbrNumber })).status === 422)
  await api('POST', `/fbr/invoices/${hang.id}/settle`, { fbrNumber: '7000007DI1747119999999' }); await api('POST', `/fbr/invoices/${e500.id}/settle`, { notThere: true })
  check('Found in IRIS: sent. Not there: free to go again', (await row(hang.id)).status === 'sent' && (await row(e500.id)).status === 'failed')
  check('A sent one is not settled', (await api('POST', `/fbr/invoices/${one.id}/settle`, { notThere: true })).status === 422)
  await db.$executeRaw`UPDATE fbr_invoices SET status = 'sending', "updatedAt" = now() - interval '1 day' WHERE "voucherId" = ${nonum.id}`
  check('Left half way by a restart: unsure, not lost', (await row(nonum.id)).status === 'unsure')
  await api('PUT', '/fbr/tokens', { mode: 'production', token: 'old' }, TD)
  const deny = await inv(W.id, [line('Denied', 100)]), d1 = (await send([deny.id])).data[0]
  check('A bad token is said plainly and nothing is at FBR', /token/.test(d1.error) && (await row(deny.id)).status === 'failed', d1)
  await api('PUT', '/fbr/tokens', { mode: 'production', token: 'production-token' }, TD)
  check('Only 10 at a time', (await send(Array.from({ length: 11 }, (_, i) => `x${i}`))).status === 422)
  check('Only invoices go', (await send(['nothing'])).data?.[0]?.ok === false)

  // Foreign invoice: rupees, with the paisa of rounding on the last line
  const usd = await party('Zfb Abroad', { currency: 'USD', province: 'PUNJAB', fbrRegistered: false, address: 'Lahore' })
  const fx = await inv(usd.id, [line('A', 33.33, { taxCodeId: GST.id }), line('B', 33.33, { taxCodeId: GST.id }), line('C', 33.35, { taxCodeId: GST.id })], { currency: 'USD', exchangeRate: 281.37, amountsAre: 'exclusive' })
  const f1 = await send([fx.id]), fb = got.at(-1).body, ar = (await db.voucherLine.findMany({ where: { voucherId: fx.id } })).reduce((x, l) => x + Number(l.debitPkr), 0)
  check('Foreign invoice goes in rupees and agrees with the ledger', f1.data[0].ok && near(fb.items.reduce((x, i) => x + i.totalValues, 0), ar), [fb.items, ar])

  // Who is registered
  const look = await api('POST', '/fbr/parties/check', { ids: [A.id, W.id, usd.id] })
  const a2 = await db.accountingParty.findUnique({ where: { id: A.id } })
  check('Registration: asked with a body on GET, kept on the customer', got.filter(x => x.path === '/dist/v1/statl').at(-1)?.method === 'GET' && got.filter(x => x.path === '/dist/v1/statl').at(-1).body.regno === '1111111' && a2.fbrRegistered === true && a2.salesTaxActive === true, look)
  check('Without an NTN it says so and changes nothing', look.data.find(x => x.id === W.id).error === 'It has no NTN or CNIC.' && (await db.accountingParty.findUnique({ where: { id: W.id } })).salesTaxActive === null)

  // The withholding statement
  const aWht = await mkAcc('ZFB-P', 'ZFB Withheld', 'liability', 'Tax Liabilities'), bank = await mkAcc('ZFB-B', 'ZFB Bank', 'asset', 'Cash at Bank')
  const sec = (await api('POST', '/tax/codes', { name: 'ZFB section', kind: 'wht_deducted', section: 'ZFB-1', accountId: aWht.id, fbrCode: '64060052' })).data; made.codes.push(sec.id)
  await api('POST', `/tax/codes/${sec.id}/rates`, { from: '2026-07-01', company: 5, companyNon: 10, other: 5, otherNon: 10 })
  const V1 = await party('Zfb Vendor', { type: 'supplier', entityType: 'company', onAtl: true, taxNumber: '0132145-3', address: 'Multan Road', city: 'Lahore' }), V2 = await party('Zfb Exempt', { type: 'supplier', entityType: 'individual', onAtl: true, cnic: '3520112345671', address: 'Gulberg', exemptNo: 'EX-9', exemptFrom: '2026-07-01' })
  const pay = (p, amount) => api('POST', '/vouchers', { formType: 'expense', currency: 'PKR', paymentAccountId: bank.id, date: '2026-12-05', partyId: p.id, lines: [{ accountId: income.id, amount }], withholding: [{ codeId: sec.id }] })
  const w1 = await pay(V1, 10000), w2 = await pay(V2, 7000)
  const stm = async () => (await api('GET', '/fbr/statement?from=2026-10&to=2026-12')).data ?? []
  let [x1, x2] = [w1, w2].map(w => w.data?.voucherNumber); let rows = await stm()
  let s_1 = rows.find(x => x.number === x1), s_2 = rows.find(x => x.number === x2)
  check('Statement: NTN with its check digit, code, whole rupees, Y', s_1?.idType === 'N' && s_1.ntn === '0132145-3' && s_1.code === '64060052' && s_1.amount === 10000 && s_1.rate === 5 && s_1.tax === 500 && s_1.deducted === 'Y' && s_1.deposited === 0 && s_1.missing.join() === 'CPR' && s_1.address === 'Multan Road, Lahore', s_1)
  check('Exempt: CNIC, N, and the certificate', s_2?.idType === 'C' && s_2.cnic === '35201-1234567-1' && s_2.deducted === 'N' && s_2.exemptNo === 'EX-9' && s_2.exemptFrom === '2026-07-01' && s_2.missing.length === 0, s_2)
  const owed = (await api('GET', '/tax/owed')).data.filter(o => o.payeeId === V1.id)
  await api('POST', '/tax/deposits', { ids: owed.map(o => o.id), each: 'section' })
  const dep = (await api('GET', '/tax/deposits?month=2026-12')).data.find(d => d.section === 'ZFB-1')
  await api('PUT', '/tax/deposits/numbers', { rows: [{ id: dep.id, cprNo: 'IT-20261220-ZFB-1', depositedOn: '2026-12-20' }] })
  s_1 = (await stm()).find(x => x.number === x1)
  check('Once the CPR is in, the statement has it with its day', s_1.cpr === 'IT-20261220-ZFB-1' && s_1.depositedOn === '2026-12-20' && s_1.deposited === 500 && s_1.missing.length === 0, s_1)
  await db.taxDeposit.deleteMany({ where: { id: dep.id } })

  const trail = await db.$queryRaw`SELECT count(*)::int AS c FROM audit_log WHERE entity = 'fbr_invoices' AND user_id = ${made.users[0]}`
  check('Audit: every send is on the trail with the person', trail[0].c > 10, trail)
  check('Audit: no token is on the trail', (await db.$queryRaw`SELECT count(*)::int AS c FROM audit_log WHERE entity = 'app_settings' AND (after::text LIKE '%-token%' OR entity_id LIKE 'fbr%')`)[0].c === 0)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  await reset()
  const parties = made.parties.filter(Boolean)
  const vs = await db.voucher.findMany({ where: { OR: [{ partyId: { in: parties } }, { lines: { some: { accountId: { in: made.accounts } } } }] }, select: { id: true } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id)), { timeout: 60000 }).catch(e => console.log('cleanup', e.message))
  await db.accountingParty.deleteMany({ where: { id: { in: parties } } })
  await db.taxCode.deleteMany({ where: { id: { in: made.codes.filter(Boolean) } } })
  await db.serviceItem.deleteMany({ where: { id: { in: made.services.filter(Boolean) } } })
  await db.account.deleteMany({ where: { id: { in: made.accounts } } }).catch(e => console.log('cleanup', e.message))
  for (const key of KEYS) {
    const was = before.find(x => x.key === key)
    if (was) await db.appSetting.upsert({ where: { key }, update: { value: was.value }, create: { key, value: was.value } }); else await db.appSetting.deleteMany({ where: { key } })
  }
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close(); fake.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
