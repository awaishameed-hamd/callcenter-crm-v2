// Checks the sale's recording link and the Recording Links report against the LOCAL test database, never production.
// Run after `npx nest build`, with DATABASE_URL and MASTER_KEY_FILE set: node test/recording-link.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { CustomersService } = require('../dist/modules/customers/customers.service.js')
const { ReportsService } = require('../dist/modules/reports/reports.service.js')
const { VerticalsService } = require('../dist/modules/verticals/verticals.service.js')

const db = applyEncryption(new PrismaClient())
const sales = new CustomersService(db, new VerticalsService(db)), reports = new ReportsService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const person = (where) => db.user.findFirstOrThrow({ where, select: { id: true, role: true, managerType: true } })
const qa = await person({ role: 'MANAGER', managerType: 'QA Manager' }), admin = await person({ role: 'ADMIN' }), agent = await person({ role: 'AGENT', isActive: true })
const line = await db.client.findFirstOrThrow({ where: { isActive: true, didCode: { not: null } } })
const made = []
const sale = async (lastName) => { const { customer } = await sales.create(agent, { firstName: 'Link', lastName, phone: '5550102030', verticalType: line.campaign, clientId: line.id, age: 70, state: 'TX', dateOfBirth: '1955-01-01', address: '1 Main', city: 'Austin', postalCode: '73301', didComments: 'x', transferredFrom: 'x' }); made.push(customer.id); return customer.id }
const link = 'https://dialer.example.com/rec/5550102030-all.mp3?a=1&b=2'

try {
  const a = await sale('Approved'), b = await sale('Rejected'), c = await sale('Nolink')
  check('not a web address is refused and the sale stays pending', /full link/.test(await refused(() => sales.approve(qa, a, { recordingLink: 'javascript:alert(1)' }))) && (await db.customer.findUnique({ where: { id: a } })).status === 'PENDING')
  check('two links in the box are refused', /full link/.test(await refused(() => sales.approve(qa, a, { recordingLink: `${link} ${link}` }))))
  const ok = await sales.approve(qa, a, { qaComments: 'good', recordingLink: `  ${link} ` })
  check('approving saves the link', ok.customer.recordingLink === link && ok.customer.status === 'APPROVED', ok)
  const no = await sales.reject(qa, b, { reason: 'No LA', managerNote: 'No LA', recordingLink: link })
  check('rejecting saves the link', no.customer.recordingLink === link && no.customer.status === 'DISAPPROVED', no)
  await sales.approve(qa, c, { recordingLink: '' })
  check('a blank link is saved as none', (await db.customer.findUnique({ where: { id: c } })).recordingLink === null)
  const [raw] = await db.$queryRawUnsafe('SELECT left("recordingLink", 4) AS v FROM customers WHERE id = $1', a)
  check('encrypted in the database', raw.v === 'enc:', raw)
  await sales.update(qa, a, { city: 'Dallas' })
  check('an edit that does not send the link keeps it', (await db.customer.findUnique({ where: { id: a } })).recordingLink === link)

  const all = { search: 'Link' }
  for (const [who, actor] of [['manager', qa], ['admin', admin]]) {
    const l = await reports.list(actor, { ...all, withLink: '1' })
    const ids = l.data.map(r => r.id)
    check(`${who}: the report lists only sales with a link`, ids.includes(a) && ids.includes(b) && !ids.includes(c) && l.data.every(r => r.recordingLink), ids)
    const g = await reports.list(actor, all)
    check(`${who}: the General Report still lists all`, g.data.some(r => r.id === c))
    const x = await reports.exportRows(actor, { ...all, withLink: '1' })
    check(`${who}: Recording Link is the last Excel column`, x.headers.at(-1) === 'Recording Link' && x.rows.every(r => r.length === x.headers.length && /^https?:/.test(r.at(-1))), x.headers)
  }
  check('filters work with it', (await reports.list(admin, { ...all, withLink: '1', status: 'DISAPPROVED' })).data.every(r => r.status === 'DISAPPROVED') && (await reports.list(admin, { ...all, withLink: '1', clientId: 'none' })).total === 0)
  await sales.update(qa, b, { recordingLink: null })
  check('clearing it takes the sale off the report', !(await reports.list(qa, { ...all, withLink: '1' })).data.some(r => r.id === b))
} finally {
  await db.customer.deleteMany({ where: { id: { in: made } } })
  await db.$disconnect()
}
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
