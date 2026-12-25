// Checks Batch Approve: several lines in one report, close phone matches, each sale's own rate. Against the LOCAL test database, never production.
// Run after `npx nest build`, with DATABASE_URL and MASTER_KEY set: node test/final-batch.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { FinalBatchService, phoneDigits, phonePattern, phoneMatch } = require('../dist/modules/customers/final-batch.service.js')

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 500)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return JSON.stringify(e.response ?? e.message) } }

// ── The number itself ──
const styles = ['4788361234', '478-836-1234', '(478) 836-1234', '478 836 1234', '478.836.1234', '+1 478 836 1234', '1-478-836-1234', '001 478 836 1234', '( 478 8361234 )', '0478 8361234']
check('every way of typing one number is the same number, 100%', styles.every(s => phoneDigits(s) === '4788361234' && phoneMatch(phonePattern(s), '4788361234') === 100), styles.map(s => [phoneDigits(s), phonePattern(s)]))
check('0340 5046681, 0340-5046681, (0340 5046681) and +92 340 5046681 agree', ['0340 5046681', '0340-5046681', '(0340 5046681)', '+92 340 5046681', '00923405046681'].every(s => phonePattern(s) === phoneDigits('03405046681')))
const pct = (a, b = '4788361234') => phoneMatch(phonePattern(a), b)
check('one digit wrong, swapped, missing or extra is about 90%', [pct('4788361235'), pct('4788361243'), pct('478836134'), pct('47888361234')].join() === '90,90,90,91', [pct('4788361235'), pct('4788361243'), pct('478836134'), pct('47888361234')])
check('two wrong 80%, three 70%, another number far below', pct('4788361299') === 80 && pct('4788361999') === 70 && pct('4782917560') < 70, [pct('4788361299'), pct('4788361999'), pct('4782917560')])
check('hidden digits count as not confirmed', pct('478-836-XXXX') === 60 && pct('478-836-12**') === 80 && pct('478-837-XXXX') < 70, [pct('478-836-XXXX'), pct('478-836-12**'), pct('478-837-XXXX')])
check('too little to go on is refused', phonePattern('47883') === null && phonePattern('XXX-836-1234') === null && phonePattern('4788361234 / 4788369999') === null)

// ── Against sales ──
const db = applyEncryption(new PrismaClient()), batch = new FinalBatchService(db)
const admin = await db.user.findFirstOrThrow({ where: { role: 'ADMIN', isActive: true }, select: { id: true, role: true } })
const agent = await db.user.findFirstOrThrow({ where: { role: 'AGENT', isActive: true }, select: { id: true } })
const companies = [], lines = [], sales = []
const mkLine = async (company, name, data) => { const l = await db.client.create({ data: { companyId: company.id, lineName: name, companyName: `${company.name} ${name}`, didCode: name, ...data } }); lines.push(l); return l }
const sale = async (line, phone, status = 'APPROVED', lastName = 'Batch') => { const c = await db.customer.create({ data: { firstName: 'Check', lastName, phone, status, agentId: agent.id, clientId: line.id } }); sales.push(c.id); return c.id }
const row = (id) => db.customer.findUnique({ where: { id } })
try {
  for (const name of ['Batch Check One', 'Batch Check Two']) companies.push(await db.company.create({ data: { name } }))
  const A = await mkLine(companies[0], 'BCA', { rateType: 'variable' }), B = await mkLine(companies[0], 'BCB', { rateType: 'fixed', rateOfSaleAmount: 25 })
  const C = await mkLine(companies[1], 'BCC', { rateType: 'variable' }), other = await mkLine(companies[1], 'BCD', { rateType: 'variable' })
  const a1 = await sale(A, '(212) 555-0101'), a2 = await sale(A, '2125550202'), b1 = await sale(B, '+1 312 555 0303'), c1 = await sale(C, '713-555-0404')
  const gone = await sale(A, '2125557777', 'FINAL_APPROVED'), notMine = await sale(other, '8175550505'), withVerifier = await sale(A, '9175550606', 'WITH_VERIFIER')
  const twin1 = await sale(C, '6025550711'), twin2 = await sale(C, '6025550722')
  const sheet = [
    { row: 2, phone: '212 555 0101', rate: '20', date: null }, { row: 3, phone: '2125550203', rate: '21.5', date: null },
    { row: 4, phone: '312-555-0303', rate: null, date: null }, { row: 5, phone: '713.555.0404', rate: '30', date: null },
    { row: 6, phone: '8175550505', rate: '30', date: null }, { row: 7, phone: '9175550606', rate: '30', date: null },
    { row: 8, phone: '2125557778', rate: '30', date: null }, { row: 9, phone: '6025550712', rate: '30', date: null }, { row: 10, phone: '2125550101', rate: '30', date: null },
  ]
  const p = await batch.preview(admin, { clientIds: [A.id, B.id, C.id], rows: sheet })
  const at = (n) => p.rows.find(r => r.row === n)
  check('three lines of two clients are matched together', at(2).customer?.id === a1 && at(4).customer?.id === b1 && at(5).customer?.id === c1 && [2, 4, 5].every(n => at(n).state === 'ready' && at(n).customer.match === 100), p.rows)
  check('each sale takes its own line\'s rate: the sheet\'s, or the fixed one', at(2).rate === 20 && at(4).rate === 25 && at(5).rate === 30, p.rows.map(r => r.rate))
  check('a digit off is offered with its percent, never made ready', at(3).state === 'similar' && !at(3).customer && at(3).options[0].id === a2 && at(3).options[0].match === 90, at(3))
  check('the closest sale comes first when several are close', at(9).state === 'similar' && at(9).options[0].id === twin1 && at(9).options.some(o => o.id === twin2) && at(9).options[0].match > at(9).options.find(o => o.id === twin2).match - 1, at(9))
  check('a close sale that is already approved says so', at(8).state === 'already' && at(8).customer.id === gone && at(8).customer.match === 90, at(8))
  check('a sale of a line that was not picked, or still with the verifiers, is not in the record', at(6).state === 'not_found' && at(7).state === 'not_found', [at(6), at(7)])
  check('a second row with the same number is a duplicate', at(10).state === 'duplicate', at(10))
  check('no line, or one that does not exist, is refused', !!(await refused(() => batch.preview(admin, { clientIds: [], rows: sheet }))) && /not found/i.test(await refused(() => batch.preview(admin, { clientIds: [A.id, 'nope'], rows: sheet }))))

  check('a variable line\'s sale needs a rate, and then nothing at all is approved', /rate/i.test(await refused(() => batch.approve(admin, { clientIds: [A.id, B.id], items: [{ customerId: b1 }, { customerId: a1 }] }))) && (await row(b1)).status === 'APPROVED')
  const res = await batch.approve(admin, { clientIds: [A.id, B.id, C.id], items: [{ customerId: a1, rate: 20 }, { customerId: a2, rate: 21.5 }, { customerId: b1, rate: 999 }, { customerId: c1, rate: 30 }, { customerId: notMine, rate: 30 }, { customerId: gone, rate: 30 }, { customerId: withVerifier, rate: 30 }] })
  check('approves the four, skips another line\'s, a finished and a verifier\'s sale', res.approved === 4 && res.skipped === 3 && [a1, a2, b1, c1].every(id => res.approvedIds.includes(id)), res)
  const done = await Promise.all([a1, a2, b1, c1].map(row))
  check('each is frozen with its own line, rate type and rate', done.every(s => s.status === 'FINAL_APPROVED' && s.directorId === admin.id) && done.map(s => Number(s.saleRateAmount)).join() === '20,21.5,25,30' && done.map(s => s.saleDidCode).join() === 'BCA,BCA,BCB,BCC' && done.map(s => s.saleRateType).join() === 'variable,variable,fixed,variable', done.map(s => [s.status, s.saleRateAmount, s.saleDidCode, s.saleRateType]))
  check('the others did not move', (await row(notMine)).status === 'APPROVED' && (await row(withVerifier)).status === 'WITH_VERIFIER' && (await row(gone)).saleRateAmount === null)
  check('Batch Reject still works on its one line', (await batch.reject(admin, { clientId: C.id, ids: [twin2, notMine] })).rejected === 1 && (await row(notMine)).status === 'APPROVED')

  // Speed: a full sheet of numbers nobody has, against a busy line
  const rnd = (n) => String(2000000000 + ((n * 48271 * 7919) % 7999999999))
  await db.customer.createMany({ data: Array.from({ length: 3000 }, (_, i) => ({ firstName: 'Check', lastName: 'Speed', phone: rnd(i + 1), status: 'APPROVED', agentId: agent.id, clientId: other.id })) })
  const t = Date.now()
  await batch.preview(admin, { clientIds: [other.id], rows: Array.from({ length: 5000 }, (_, i) => ({ row: i + 2, phone: rnd(i + 90001), rate: '1', date: null })) })
  check('5,000 unknown numbers against 3,000 sales in under 5 seconds', Date.now() - t < 5000, Date.now() - t)
  console.log(`     took ${Date.now() - t} ms`)
} finally {
  const ids = lines.map(l => l.id)
  await db.customer.deleteMany({ where: { OR: [{ id: { in: sales } }, { clientId: { in: ids } }] } })
  await db.client.deleteMany({ where: { id: { in: ids } } })
  await db.company.deleteMany({ where: { id: { in: companies.map(c => c.id) } } })
  await db.$disconnect()
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
