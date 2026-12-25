// Checks what a company sets for itself in Accounting, Settings (user, 2026-12-25) against the LOCAL test database, never
// production: the values nothing saved gives, one thing saved at a time, the lists, and a financial year not starting in January.
// Run after `npx nest build`: node test/company-settings.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { FixedAssetsService } = require('../dist/modules/accounting/fixed-assets.service.js')
const { CrmService } = require('../dist/modules/crm/crm.service.js')
const { companySettings, yearStart, COMPANY_KEY } = require('../dist/common/company.js')

const db = new PrismaClient(), svc = new FixedAssetsService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const boss = { id: 'check', role: 'ADMIN', displayName: 'Check' }, KEY = { key: COMPANY_KEY }
const had = await db.appSetting.findUnique({ where: KEY }), OPT = { key: 'crm_options' }, hadOpt = await db.appSetting.findUnique({ where: OPT })
await db.appSetting.deleteMany({ where: OPT })
await db.appSetting.deleteMany({ where: KEY })   // put back at the end
try {
  const base = await companySettings(db)
  check('nothing saved: Metavoice as before', base.companyName === 'Meta Voice' && base.address.includes('LGFS-2') && base.logoKey === null && base.yearStart === 1 && base.matchDays === 7 && base.invoiceDays === 7 && base.paymentTerms.join() === '0,7,15,30,45,60', base)
  await svc.saveSettings({ companyName: 'Test Co', phone: '042 111' }, boss)
  const s = await svc.saveSettings({ matchDays: 3 }, boss)
  check('one thing saved leaves the rest', s.companyName === 'Test Co' && s.phone === '042 111' && s.matchDays === 3 && s.currencies[0] === 'PKR', s)
  await svc.saveSettings({ address: '' }, boss)
  check('an address emptied stays empty, it does not go back to the old one', (await companySettings(db)).address === null)
  const l = await svc.saveSettings({ paymentMethods: ['Cash', ' cash ', 'JazzCash'], paymentTerms: [90, 10, 10], creditReasons: ['Bad debt', 'Invoice reversal', 'Goodwill'] }, boss)
  check('lists: one spelling once, days by size', l.paymentMethods.join() === 'Cash,JazzCash' && l.paymentTerms.join() === '10,90' && l.creditReasons.includes('Goodwill'), l)
  const bad = [{ creditReasons: ['Goodwill'] }, { debitReasons: ['Other'] }, { paymentMethods: [] }, { paymentTerms: ['soon'] }, { paymentTerms: [400] }, { matchDays: 61 }, { yearStart: 13 }, { email: 'nobody' }, { logoKey: '../secret.png' }, { currencies: ['RUPEE'] }]
  const let_in = []
  for (const b of bad) if (!await refused(() => svc.saveSettings(b, boss))) let_in.push(b)
  check('what makes no sense is refused, and the reasons the books need stay', !let_in.length, let_in)
  const acc = { id: 'x', role: 'MANAGER', displayName: 'Accountant' }
  check('the books lock and the two-step rule stay with an admin or director', !!await refused(() => svc.saveSettings({ lockDate: '2001-01-01' }, acc)) && !!await refused(() => svc.saveSettings({ require2fa: true }, acc)))
  check('a year from July', yearStart('2026-06-30', 7) === '2025-07-01' && yearStart('2026-07-01', 7) === '2026-07-01' && yearStart('2026-03-05', 1) === '2026-01-01')
  const ends = (f, first) => svc.periodEnds('2026-01-15', '2027-06-30', f, first).join()
  check('depreciation periods follow that year', ends('yearly', 7) === '2026-06-30,2027-06-30' && ends('yearly', 1) === '2026-12-31', [ends('yearly', 7), ends('yearly', 1), ends('quarterly', 7)])
  const crm = new CrmService(db), o0 = await crm.companyOptions(), o1 = await crm.setOptions({ cancelReasons: ['Ringing', 'ringing ', 'Wrong number'] }), o2 = await crm.setOptions({ chatEditMinutes: 0 })
  check('reasons and chat minutes: as before until set, one at a time, 0 minutes kept', o0.cancelReasons.includes('XFER') && o0.chatEditMinutes === 15 && o1.cancelReasons.join() === 'Ringing,Wrong number' && o1.chatEditMinutes === 15 && o2.cancelReasons.length === 2 && o2.chatEditMinutes === 0, [o0, o1, o2])
  check('an empty reason list and a day and more are refused', !!await refused(() => crm.setOptions({ cancelReasons: [] })) && !!await refused(() => crm.setOptions({ chatEditMinutes: 1441 })))
} finally {
  await db.appSetting.deleteMany({ where: OPT })
  if (hadOpt) await db.appSetting.create({ data: hadOpt })
  await db.appSetting.deleteMany({ where: KEY })
  if (had) await db.appSetting.create({ data: had })
  await db.$disconnect()
}
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
