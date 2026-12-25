// Phase 4 papers: quotes, purchase orders, recurring templates, emailing and reminders, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/papers.check.mjs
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
const { PapersService, occurrence } = require('../dist/modules/accounting/papers.service.js')
const { EmailService } = require('../dist/modules/email/email.service.js')

const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService), acc = app.get(AccountingService), papers = app.get(PapersService), mail = app.get(EmailService)
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`) }
const call = async (method, path, { token, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j, message: j?.message }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005
const made = { users: [], parties: [] }
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
const setSettings = async patch => {
  const cur = JSON.parse((await db.appSetting.findUnique({ where: { key: 'accounting_settings' } }))?.value ?? '{}')
  await db.appSetting.upsert({ where: { key: 'accounting_settings' }, update: { value: JSON.stringify({ ...cur, ...patch }) }, create: { key: 'accounting_settings', value: JSON.stringify(patch) } })
}
// No real email leaves: the sender is swapped for a list
const sent = []
Object.defineProperty(mail, 'enabled', { get: () => true })
mail.sendDocument = async d => { sent.push(d) }
try {
  check('Schedule: 31 Jan monthly gives 28 Feb then 31 Mar', occurrence('2027-01-31', 'monthly', 1) === '2027-02-28' && occurrence('2027-01-31', 'monthly', 2) === '2027-03-31')
  check('Schedule: quarterly from 30 Nov gives 28 Feb, weekly adds 7 days, yearly from 29 Feb gives 28 Feb',
    occurrence('2026-11-30', 'quarterly', 1) === '2027-02-28' && occurrence('2026-12-24', 'weekly', 2) === '2027-01-07' && occurrence('2028-02-29', 'yearly', 1) === '2029-02-28')

  const pw = 'PaperCheck#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Paper ${code}`, role, managerType, attendanceApplicable: false } })
    made.users.push(u.id); return u
  }
  await mk('ZPP1', 'MANAGER', 'Accountant'); await mk('ZPP3', 'AGENT')
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data?.accessToken
  const T = await signIn('ZPP1'), TG = await signIn('ZPP3')
  check('Test users signed in', !!T && !!TG)
  check('Quotes: an agent is refused', (await call('GET', '/accounting/papers/quotes', { token: TG })).status === 403)

  const cust = await call('POST', '/accounting/parties', { token: T, body: { name: 'Paper Customer ZPP', type: 'customer', email: 'buyer@example.com' } })
  const quiet = await call('POST', '/accounting/parties', { token: T, body: { name: 'Paper Quiet ZPP', type: 'customer' } })
  const vend = await call('POST', '/accounting/parties', { token: T, body: { name: 'Paper Vendor ZPP', type: 'supplier' } })
  made.parties.push(cust.data?.id, quiet.data?.id, vend.data?.id)
  const inc = await db.account.findFirst({ where: { accountType: 'revenue', isPosting: true, isActive: true, currency: 'PKR' } })
  const exp = await db.account.findFirst({ where: { accountType: 'expense', isPosting: true, isActive: true, currency: 'PKR' } })
  const ar = await acc.systemAccount('ar')

  // ── Quotes ──
  const qBody = { partyId: cust.data.id, date: '2026-12-10', dueDate: '2026-12-31', memo: 'Paper check', lines: [{ accountId: inc.id, amount: 1000, description: 'Setup' }, { accountId: inc.id, amount: 500, description: 'Support' }] }
  const q = await call('POST', '/accounting/papers/quotes', { token: T, body: qBody })
  check('Quote: saved with its own number and a total of 1,500', /^QT-2026-\d{5}$/.test(q.data?.voucherNumber ?? '') && near(q.data?.total, 1500), JSON.stringify(q.message))
  check('Quote: nothing reaches the ledger', (await db.voucherLine.count({ where: { voucherId: q.data?.id } })) === 0)
  check('Quote: a vendor is refused', (await call('POST', '/accounting/papers/quotes', { token: T, body: { ...qBody, partyId: vend.data.id } })).status === 422)
  check('Quote: a receivables line is refused', (await call('POST', '/accounting/papers/quotes', { token: T, body: { ...qBody, lines: [{ accountId: ar.id, amount: 5 }] } })).status === 422)
  const shown = await call('GET', `/accounting/papers/item/${q.data?.id}`, { token: T })
  check('Quote: opens with its lines and account names', shown.data?.lines?.length === 2 && !!shown.data.lines[0].account?.accountName && shown.data.status === 'Open', JSON.stringify(shown.data?.status))
  const edited = await call('PUT', `/accounting/papers/item/${q.data?.id}`, { token: T, body: { ...qBody, kind: 'quote', lines: [{ accountId: inc.id, amount: 1200, description: 'Setup' }] } })
  check('Quote: can be changed while open (now 1,200)', near(edited.data?.total, 1200), JSON.stringify(edited.message))
  check('Quote: marked accepted', (await call('POST', `/accounting/papers/item/${q.data?.id}/status`, { token: T, body: { status: 'accepted' } })).data?.status === 'accepted')
  const old = await call('POST', '/accounting/papers/quotes', { token: T, body: { ...qBody, date: '2026-11-01', dueDate: '2026-11-15' } })
  check('Quote: past its expiry it shows Expired', (await call('GET', '/accounting/papers/quotes', { token: T })).data?.find?.(r => r.id === old.data?.id)?.status === 'Expired')
  check('Quote: one with no invoice can be deleted', (await call('DELETE', `/accounting/papers/item/${old.data?.id}`, { token: T })).data?.deleted === true)

  const invBody = { partyId: cust.data.id, date: '2026-12-12', currency: 'PKR', memo: 'Paper check', lines: [{ accountId: inc.id, amount: 1200, description: 'Setup' }] }
  check('Convert: another customer is refused', (await call('POST', `/accounting/papers/item/${q.data?.id}/convert`, { token: T, body: { ...invBody, partyId: quiet.data.id } })).status === 422)
  const inv = await call('POST', `/accounting/papers/item/${q.data?.id}/convert`, { token: T, body: invBody })
  const invRow = inv.data?.id ? await db.voucher.findUnique({ where: { id: inv.data.id } }) : null
  check('Convert: the quote becomes a posted invoice tied to it', invRow?.voucherType === 'INV' && invRow.status === 'posted' && invRow.sourceId === q.data?.id, JSON.stringify(inv.message))
  check('Convert: the quote now shows Converted', (await call('GET', `/accounting/papers/item/${q.data?.id}`, { token: T })).data?.status === 'Converted')
  const entries = await call('GET', '/accounting/vouchers?perPage=10000', { token: T })
  const entryList = entries.data?.data ?? entries.data
  check('Quote: only its invoice is listed among entries', Array.isArray(entryList) && entryList.some(v => v.id === inv.data?.id) && !entryList.some(v => v.id === q.data?.id), JSON.stringify(entries.message))
  check('Convert: twice is refused', (await call('POST', `/accounting/papers/item/${q.data?.id}/convert`, { token: T, body: invBody })).status === 422)
  check('Convert: the converted quote cannot change or be deleted',
    (await call('PUT', `/accounting/papers/item/${q.data?.id}`, { token: T, body: { ...qBody, kind: 'quote' } })).status === 422 && (await call('DELETE', `/accounting/papers/item/${q.data?.id}`, { token: T })).status === 422)

  // ── Purchase orders ──
  const poBody = { partyId: vend.data.id, date: '2026-12-05', memo: 'Paper check', lines: [{ accountId: exp.id, amount: 2000, description: 'Chairs' }] }
  const po = await call('POST', '/accounting/papers/orders', { token: T, body: poBody })
  check('Order: saved as a purchase order', /^PO-2026-\d{5}$/.test(po.data?.voucherNumber ?? ''), JSON.stringify(po.message))
  const billBody = amount => ({ partyId: vend.data.id, date: '2026-12-15', currency: 'PKR', memo: 'Paper check', lines: [{ accountId: exp.id, amount, description: 'Chairs' }] })
  const b1 = await call('POST', `/accounting/papers/item/${po.data?.id}/convert`, { token: T, body: billBody(1200) })
  const poRow = async () => (await call('GET', '/accounting/papers/orders', { token: T })).data?.find?.(r => r.id === po.data?.id)
  let row = await poRow()
  check('Order: a part bill leaves it Partly billed with 800 to go', b1.data?.id && row?.status === 'Partly billed' && near(row.remaining, 800), JSON.stringify([b1.message, row]))
  check('Order: with a bill it cannot be deleted', (await call('DELETE', `/accounting/papers/item/${po.data?.id}`, { token: T })).status === 422)
  await call('POST', `/accounting/papers/item/${po.data?.id}/convert`, { token: T, body: billBody(800) })
  row = await poRow()
  check('Order: the second bill closes it', row?.status === 'Closed' && near(row.remaining, 0), JSON.stringify(row))
  check('Order: a fully billed order takes no more bills', (await call('POST', `/accounting/papers/item/${po.data?.id}/convert`, { token: T, body: billBody(10) })).status === 422)
  const po2 = await call('POST', '/accounting/papers/orders', { token: T, body: poBody })
  await call('POST', `/accounting/papers/item/${po2.data?.id}/status`, { token: T, body: { status: 'closed' } })
  check('Order: a closed order takes no bill', (await call('POST', `/accounting/papers/item/${po2.data?.id}/convert`, { token: T, body: billBody(10) })).status === 422)

  // ── Recurring ──
  const countAll = () => db.voucher.count({ where: { partyId: cust.data.id } })
  const n0 = await countAll()
  check('Repeat: a bad frequency saves neither the entry nor a template',
    (await call('POST', '/accounting/vouchers', { token: T, body: { ...invBody, formType: 'invoice', recurring: { frequency: 'daily' } } })).status === 422 && (await countAll()) === n0)
  const first = await call('POST', '/accounting/vouchers', { token: T, body: { formType: 'invoice', partyId: cust.data.id, date: '2026-10-31', dueDate: '2026-11-10', currency: 'PKR', memo: 'Paper check', lines: [{ accountId: inc.id, amount: 300, description: 'Hosting' }], recurring: { frequency: 'monthly', endDate: '2027-01-15', name: 'ZPP hosting' } } })
  const firstRow = first.data?.id ? await db.voucher.findUnique({ where: { id: first.data.id } }) : null
  const tpl = firstRow?.sourceId ? await db.voucher.findUnique({ where: { id: firstRow.sourceId } }) : null
  check('Repeat: the entry saves with a template due 30 Nov', tpl?.voucherType === 'RT' && tpl.status === 'active' && tpl.recurringNext?.toISOString().slice(0, 10) === '2026-11-30', JSON.stringify(first.message))
  const r1 = await papers.runDue('2026-12-24')
  const copies = async () => db.voucher.findMany({ where: { sourceId: tpl?.id, status: 'posted', date: { gt: new Date('2026-10-31T00:00:00Z') } }, orderBy: { date: 'asc' } })
  let cs = await copies()
  check('Run: makes 30 Nov, due 10 days later like the first, and stops before 31 Dec',
    cs.length === 1 && cs[0].date.toISOString().slice(0, 10) === '2026-11-30' && cs[0].dueDate?.toISOString().slice(0, 10) === '2026-12-10', JSON.stringify([r1, cs.map(c => c.date)]))
  await papers.runDue('2026-12-24')
  check('Run: a second run the same day makes nothing more', (await copies()).length === 1)
  await call('PUT', `/accounting/papers/recurring/${tpl?.id}`, { token: T, body: { next: '2026-12-01' } })
  await Promise.all([papers.runOne(tpl.id), papers.runOne(tpl.id), papers.runOne(tpl.id)])
  check('Run: three at once make 1 Dec exactly once', (await db.voucher.count({ where: { sourceId: tpl?.id, date: new Date('2026-12-01T00:00:00Z') } })) === 1)
  await setSettings({ lockDate: '2027-01-02' })
  await call('PUT', `/accounting/papers/recurring/${tpl?.id}`, { token: T, body: { next: '2026-12-31' } })
  await papers.runDue('2026-12-31')
  let t = (await call('GET', '/accounting/papers/recurring', { token: T })).data?.find?.(x => x.id === tpl?.id)
  check('Run: a locked date stays due and says why', t?.next === '2026-12-31' && /lock|locked/i.test(t?.lastError ?? ''), JSON.stringify(t))
  await setSettings({ lockDate: null })
  await papers.runDue('2026-12-31')
  t = (await call('GET', '/accounting/papers/recurring', { token: T })).data?.find?.(x => x.id === tpl?.id)
  check('Run: unlocked it makes 31 Dec and ends (next date past 15 Jan)', t?.status === 'ended' && !t.lastError && t.made === 4, JSON.stringify(t))
  check('Run: an ended template cannot be resumed', (await call('POST', `/accounting/papers/recurring/${tpl?.id}/status`, { token: T, body: { status: 'active' } })).status === 422)
  await call('PUT', `/accounting/papers/recurring/${tpl?.id}`, { token: T, body: { next: '2027-02-01', endDate: '2027-12-31' } })
  await call('POST', `/accounting/papers/recurring/${tpl?.id}/status`, { token: T, body: { status: 'paused' } })
  check('Pause: a paused template makes nothing and refuses Make now',
    (await papers.runDue('2027-03-01')).made === 0 && (await call('POST', `/accounting/papers/recurring/${tpl?.id}/run`, { token: T })).status === 422)
  const nCopies = (await copies()).length
  check('Delete: the template goes, the entries it made stay', (await call('DELETE', `/accounting/papers/recurring/${tpl?.id}`, { token: T })).data?.deleted === true
    && (await db.voucher.count({ where: { id: { in: [first.data.id] }, status: 'posted' } })) === 1 && nCopies === 3)

  // Every so many days
  const daily = { formType: 'invoice', partyId: cust.data.id, date: '2026-10-25', dueDate: '2026-10-30', currency: 'PKR', lines: [{ accountId: inc.id, amount: 50, description: 'Hosting' }] }
  const n1 = await countAll()
  for (const f of ['days:', 'days:0', 'days:366', 'days:1.5', 'days:-3'])
    check(`Repeat: ${f} is refused`, (await call('POST', '/accounting/vouchers', { token: T, body: { ...daily, recurring: { frequency: f } } })).status === 422)
  check('Repeat: a refused number of days saves nothing', (await countAll()) === n1)
  const every = await call('POST', '/accounting/vouchers', { token: T, body: { ...daily, recurring: { frequency: 'days:10', endDate: '2026-11-20', name: 'ZPP ten days' } } })
  const everyTpl = every.data?.id ? (await db.voucher.findUnique({ where: { id: every.data.id } }))?.sourceId : null
  await papers.runDue('2026-12-24')
  const tens = (await db.voucher.findMany({ where: { sourceId: everyTpl ?? 'none' }, orderBy: { date: 'asc' } })).map(v => v.date.toISOString().slice(0, 10))
  check('Repeat: every 10 days makes 4 and 14 Nov, then ends before 24 Nov', tens.join() === '2026-10-25,2026-11-04,2026-11-14' && (await db.voucher.findUnique({ where: { id: everyTpl } }))?.status === 'ended', JSON.stringify([every.message, tens]))
  await call('PUT', `/accounting/papers/recurring/${everyTpl}`, { token: T, body: { frequency: 'days:45', next: '2027-01-01', endDate: '2027-12-31' } })
  await papers.runOne(everyTpl)
  check('Repeat: changed to every 45 days, the next after 1 Jan is 15 Feb', (await db.voucher.findUnique({ where: { id: everyTpl } }))?.recurringNext?.toISOString().slice(0, 10) === '2027-02-15')

  // ── Email and reminders ──
  check('Email: a bad address is refused', (await call('POST', '/accounting/papers/email', { token: T, body: { to: 'nope', subject: 'x', message: 'y' } })).status === 422)
  check('Email: more than 5 addresses are refused', (await call('POST', '/accounting/papers/email', { token: T, body: { to: 'a@x.co,b@x.co,c@x.co,d@x.co,e@x.co,f@x.co', subject: 'x', message: 'y' } })).status === 422)
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64')
  const e1 = await call('POST', '/accounting/papers/email', { token: T, body: { to: 'Buyer@Example.com', subject: `Invoice ${invRow?.voucherNumber}`, message: 'Please find it attached.', pdf, filename: 'Invoice INV 1', voucherId: inv.data?.id } })
  const last = sent.at(-1)
  check('Email: sent with the PDF attached, the address cleaned', e1.status < 300 && last?.to?.[0] === 'buyer@example.com' && last.attachment?.filename === 'Invoice INV 1.pdf' && last.attachment.content === pdf, JSON.stringify(e1.message))
  check('Email: the invoice remembers when and to whom', !!(await db.voucher.findUnique({ where: { id: inv.data.id } }))?.sentAt)
  check('Email: a broken PDF is refused', (await call('POST', '/accounting/papers/email', { token: T, body: { to: 'buyer@example.com', subject: 'x', message: 'y', pdf: '<<bad>>' } })).status === 422)

  const quietInv = await call('POST', '/accounting/vouchers', { token: T, body: { formType: 'invoice', partyId: quiet.data.id, date: '2026-11-01', dueDate: '2026-11-05', currency: 'PKR', memo: 'Paper check', lines: [{ accountId: inc.id, amount: 100 }] } })
  check('Remind: a customer with no email is refused', (await call('POST', `/accounting/papers/remind/${quietInv.data?.id}`, { token: T, body: {} })).status === 422)
  await setSettings({ lockDate: '2026-12-20' })
  const rm = await call('POST', `/accounting/papers/remind/${inv.data?.id}`, { token: T, body: {} })
  check('Remind: goes to the customer, even with the month locked', rm.status < 300 && /reminder/i.test(sent.at(-1)?.subject ?? '') && !!(await db.voucher.findUnique({ where: { id: inv.data.id } }))?.remindedAt, JSON.stringify(rm.message))
  await setSettings({ lockDate: null })
  check('Settings: reminder days 0 is refused', (await call('PUT', '/accounting/settings', { token: T, body: { reminderDays: 0 } })).status === 422)
  check('Settings: reminder days saved', (await call('PUT', '/accounting/settings', { token: T, body: { reminderDays: 3 } })).data?.reminderDays === 3)
  const sentBefore = sent.length
  const auto1 = await papers.autoRemind('2026-12-15')
  const mine = sent.slice(sentBefore).filter(s => s.to[0] === 'buyer@example.com')
  check('Auto reminders: one each for the customer\'s overdue invoices not yet reminded', mine.length >= 1 && mine.every(s => /reminder/i.test(s.subject)), JSON.stringify(auto1))
  const auto2 = await papers.autoRemind('2026-12-15')
  check('Auto reminders: a second run sends nothing new to them', sent.slice(sentBefore + auto1.sent).filter(s => s.to[0] === 'buyer@example.com').length === 0 && auto2.sent === 0, JSON.stringify(auto2))
  check('Auto reminders: an invoice already a month late is left alone', !(await db.voucher.findUnique({ where: { id: first.data.id } })).remindedAt)

  const audit = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM audit_log WHERE entity = 'vouchers' AND entity_id = $1`, q.data.id)
  check('Audit: the quote has its history', audit[0].n >= 3, JSON.stringify(audit))
} finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  const ids = made.parties.filter(Boolean)
  await db.voucher.deleteMany({ where: { partyId: { in: ids }, voucherType: { in: ['QT', 'PO', 'RT'] } } })
  const vs = await db.voucher.findMany({ where: { partyId: { in: ids } }, select: { id: true } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, vs.map(v => v.id))).catch(e => console.log('cleanup', e.message))
  await db.accountingParty.deleteMany({ where: { id: { in: ids } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
