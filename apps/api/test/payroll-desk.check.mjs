// Checks who may enter what under Fines & Bonuses, entries that wait for approval or booking, and auto rules on the
// sheet (user, 2026-12-22). Against the LOCAL test database, never production.
// Run after `npx nest build`, with DATABASE_URL and MASTER_KEY_FILE set: node test/payroll-desk.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { PayrollService, entryScope } = require('../dist/modules/payroll/payroll.service.js')

const db = applyEncryption(new PrismaClient())
const svc = new PayrollService(db, {}, { create: async () => ({}) })
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return JSON.stringify(e.response ?? e.message) } }
const select = { id: true, role: true, managerType: true, agentType: true }
const one = (where) => db.user.findFirstOrThrow({ where: { isActive: true, ...where }, select })
const admin = await one({ role: 'ADMIN' }), director = await one({ role: 'DIRECTOR' }), agent = await one({ role: 'AGENT' })
const qa = await one({ role: 'MANAGER', managerType: 'QA Manager' })
const hr = { ...qa, managerType: 'HR Manager' }   // stand-ins: only the role and manager type decide
const acct = { ...qa, managerType: 'Accountant' }
const floor = await db.user.findFirst({ where: { isActive: true, role: 'MANAGER', managerType: 'Floor Manager' }, select }) ?? { ...qa, managerType: 'Floor Manager' }
const MONTH = '2027-03', BONUS = 'payroll_item_bonus'
const made = []
const add = async (who, itemId, userId = agent.id, amount = 1234) => { const r = await svc.addEntry(who, { month: MONTH, itemId, userId, amount }); const e = await db.payrollEntry.findFirst({ where: { month: MONTH, itemId, userId }, orderBy: { createdAt: 'desc' } }); if (e) made.push(e.id); return { ...r, id: e?.id } }
const bonusOn = async () => (await svc.sheet(MONTH)).lines.find(l => l.userId === agent.id)?.items?.[BONUS] ?? 0
const before = { ...(await db.payrollItem.findUnique({ where: { id: BONUS } })) }

try {
  // Who may enter what
  check('accountant, director, admin: everything', [acct, director, admin].every(a => entryScope(a) === null))
  check('QA manager: QA Dock only', JSON.stringify(entryScope(qa)) === JSON.stringify({ categories: ['dock'], items: ['payroll_item_qa_dock'] }))
  check('HR manager: bonuses and docks', JSON.stringify(entryScope(hr)?.categories) === '["bonus","dock"]')
  check('floor manager: bonuses, fines, docks', JSON.stringify(entryScope(floor)?.categories) === '["bonus","fine","dock"]')
  check('agent: nothing', (await refused(() => svc.desk(agent))).includes('not open'))
  const qaDesk = await svc.desk(qa)
  check('QA desk lists QA Dock only', qaDesk.items.map(i => i.id).join() === 'payroll_item_qa_dock', qaDesk.items.map(i => i.id))
  check('QA desk leaves directors, admin and themselves out', !qaDesk.people.some(p => [admin.id, director.id, qa.id].includes(p.userId)))
  const floorDesk = await svc.desk(floor)
  check('floor desk: no arrears, no advance', !floorDesk.items.some(i => ['arrears', 'advance'].includes(i.category)) && floorDesk.items.some(i => i.id === BONUS))

  check('floor manager cannot enter arrears', (await refused(() => add(floor, 'payroll_item_arrears'))).includes('cannot enter'))
  check('floor manager cannot book an advance', (await refused(() => add(floor, 'payroll_item_advance'))).includes('cannot enter'))
  check('QA manager cannot enter a bonus', (await refused(() => add(qa, BONUS))).includes('cannot enter'))
  check('a manager cannot enter for themselves', (await refused(() => add(floor, BONUS, floor.id))).includes('yourself'))
  check('a manager cannot enter for a director', (await refused(() => add(floor, BONUS, director.id))).includes('not on the payroll'))
  const q = await add(qa, 'payroll_item_qa_dock', agent.id, 500)
  check('QA manager enters a QA Dock, counted at once', q.status === 'approved', q)

  // Approval switch on Performance Bonus
  const base = await bonusOn()
  await db.payrollItem.update({ where: { id: BONUS }, data: { needsApproval: true } })
  const p = await add(floor, BONUS, agent.id, 1000)
  check('with approval on, a manager\'s bonus waits', p.status === 'pending', p)
  check('a waiting bonus is not on the sheet', await bonusOn() === base, await bonusOn())
  check('a director\'s own entry needs no approval', (await add(director, BONUS, agent.id, 1)).status === 'approved')
  const reqs = await svc.requests(director)
  check('General Approval lists it for the director', reqs.some(r => r.id === p.id))
  check('the floor manager has no General Approval', (await refused(() => svc.requests(floor))).includes('not open'))
  check('the accountant cannot approve it', (await refused(() => svc.decide(acct, p.id, true, null))).includes('director'))
  check('approved: on the sheet', (await svc.decide(director, p.id, true, null)).status === 'approved' && await bonusOn() === base + 1001, await bonusOn())
  check('decided twice is refused', (await refused(() => svc.decide(director, p.id, true, null))).includes('already'))
  const r = await add(floor, BONUS, agent.id, 700)
  check('turning down needs a reason', (await refused(() => svc.decide(admin, r.id, false, ''))).includes('why'))
  check('turned down: not on the sheet', (await svc.decide(admin, r.id, false, 'Not earned')).status === 'rejected' && await bonusOn() === base + 1001)
  const ed = await svc.updateEntry(floor, r.id, { month: MONTH, itemId: BONUS, userId: agent.id, amount: 800 })
  check('a turned down entry changed goes back for approval', ed.status === 'pending', ed)

  // A column with its own GL, entered by a manager: Accounting books it
  const gl = await db.account.findFirst({ where: { isPosting: true, isActive: true }, select: { id: true } })
  await db.payrollItem.update({ where: { id: BONUS }, data: { needsApproval: false, accountId: gl.id } })
  const g = await add(floor, BONUS, agent.id, 300)
  check('GL column from a manager waits for Accounting', g.status === 'posting', g)
  check('the accountant sees it', (await svc.requests(acct)).some(x => x.id === g.id))
  check('approve without booking is refused', (await refused(() => svc.decide(acct, g.id, true, null))).includes('Record Transaction'))
  check('a waiting-to-book entry is not on the sheet', await bonusOn() === base + 1001)
  await db.payrollItem.update({ where: { id: BONUS }, data: { needsApproval: true } })
  const ga = await add(floor, BONUS, agent.id, 50)
  check('approval first, then booking', (await svc.decide(director, ga.id, true, null)).status === 'posting')
  await db.payrollItem.update({ where: { id: BONUS }, data: { accountId: before.accountId, needsApproval: before.needsApproval } })

  // Auto rules on a real month of the local data, if one is still a draft
  const sale = await db.$queryRaw`SELECT c."agentId" AS id, to_char(c."createdAt", 'YYYY-MM') AS m FROM customers c JOIN users u ON u.id = c."agentId"
    WHERE c.status::text IN ('APPROVED','FINAL_APPROVED') AND u.role = 'AGENT' AND u."isActive" AND c."createdAt" < date_trunc('day', now()) - interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM payroll_runs r WHERE r.month = to_char(c."createdAt", 'YYYY-MM') AND r.status <> 'draft') LIMIT 1`
  if (sale.length) {
    const rule = await svc.createRule({ name: 'Check rule', itemId: 'payroll_item_attendance_bonus', agentTypes: [], period: 'day', measure: 'sales', min: 1, amount: 777, per: 'fixed', isActive: true })
    const line = (await svc.sheet(sale[0].m)).lines.find(l => l.userId === sale[0].id)
    check('an auto rule adds to its column with its reason', line?.items?.payroll_item_attendance_bonus >= 777 && line.auto.some(h => h.ruleId === rule.id), line?.auto)
    await svc.deleteRule(rule.id)
  } else console.log('SKIP auto rule on the sheet: no draft month with sales locally')
  check('a rule needs a bonus or deduction column', (await refused(() => svc.createRule({ name: 'x', itemId: 'payroll_item_travelling', period: 'month', measure: 'sales', per: 'fixed', amount: 1 }))).includes('column'))
  check('a column with a rule cannot be deleted', (await refused(() => svc.deleteItem('payroll_item_target_short'))).includes('auto rule'))
} finally {
  await db.payrollEntry.deleteMany({ where: { OR: [{ id: { in: made } }, { month: MONTH }] } })
  await db.payrollItem.update({ where: { id: BONUS }, data: { accountId: before.accountId, needsApproval: before.needsApproval } })
  await db.$disconnect()
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
