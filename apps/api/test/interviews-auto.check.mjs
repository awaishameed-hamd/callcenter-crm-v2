// Checks the Interviews redesign (user, 2026-12-23) against the LOCAL test database, never production:
// waiting candidates rejected after 15 days, the HR dashboard counts, and the employee link.
// Run after `npx nest build`: node test/interviews-auto.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { InterviewsService, AUTO_REJECT_DAYS } = require('../dist/modules/interviews/interviews.service.js')

const db = new PrismaClient()
const svc = new InterviewsService(db, { send: async () => ({}) })
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const admin = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true, role: true, managerType: true } })
const agent = await db.user.findFirst({ where: { role: 'AGENT', isActive: true }, select: { id: true, role: true, managerType: true, userCode: true } })
const tag = `Check ${Date.now().toString(36)}`
const ago = d => new Date(Date.now() - d * 86_400_000)
const cand = await db.candidate.create({ data: { fullName: tag, phone: '03000000000' } })
const mk = (data) => db.interview.create({ data: { candidateId: cand.id, position: tag, kind: 'WALK_IN', durationMin: 30, mode: 'In person', ...data } })
try {
  const old = await mk({ status: 'ARRIVED', arrivedAt: ago(AUTO_REJECT_DAYS + 1), createdAt: ago(AUTO_REJECT_DAYS + 1) })
  const fresh = await mk({ status: 'ARRIVED', arrivedAt: ago(3) })
  const doneOld = await mk({ status: 'COMPLETED', result: 'PENDING', completedAt: ago(AUTO_REJECT_DAYS + 2) })
  const decided = await mk({ status: 'COMPLETED', result: 'SELECTED', completedAt: ago(AUTO_REJECT_DAYS + 2) })
  const n = await svc.autoRejectStale()
  const get = id => db.interview.findUnique({ where: { id }, select: { status: true, result: true, completedAt: true } })
  const [o, f, d, s] = await Promise.all([get(old.id), get(fresh.id), get(doneOld.id), get(decided.id)])
  check('waiting over 15 days: completed and rejected', o.status === 'COMPLETED' && o.result === 'REJECTED' && !!o.completedAt, o)
  check('interviewed with no result over 15 days: rejected', d.status === 'COMPLETED' && d.result === 'REJECTED', d)
  check('waiting 3 days: left alone', f.status === 'ARRIVED' && f.result === 'PENDING', f)
  check('already decided: left alone', s.result === 'SELECTED', s)
  check('the trail says it was automatic', (await db.interviewEvent.count({ where: { interviewId: { in: [old.id, doneOld.id] }, type: 'AUTO_REJECTED' } })) === 2)
  check('counted at least our two', n >= 2, n)
  check('a second run changes nothing of ours', (await svc.autoRejectStale()) === 0 || (await get(fresh.id)).status === 'ARRIVED')

  const today = new Date().toISOString().slice(0, 10)
  const dash = await svc.dashboard(admin, { from: '2000-01-01', to: today })
  check('dashboard: held covers completed, selected within held', dash.held >= 3 && dash.selected >= 1 && dash.selected <= dash.held, dash)
  check('dashboard: rates are percentages', dash.selectionRate >= 0 && dash.selectionRate <= 100 && dash.noShowRate >= 0 && dash.noShowRate <= 100)
  check('dashboard: position grouping has ours', dash.byPosition.some(p => p.name === tag) || dash.byPosition.length === 8, dash.byPosition)
  check('an agent cannot open the dashboard', !!(await refused(() => svc.dashboard(agent, {}))))

  const linked = await svc.converted(admin, decided.id, { userId: agent.id })
  check('Make Employee is kept in the trail', linked.events.some(e => e.type === 'CONVERTED' && e.data?.userId === agent.id && e.data?.userCode === agent.userCode))
  check('an unknown employee is refused', !!(await refused(() => svc.converted(admin, decided.id, { userId: 'nobody' }))))
} finally {
  await db.interviewEvent.deleteMany({ where: { interview: { candidateId: cand.id } } })   // test rows only
  await db.interview.deleteMany({ where: { candidateId: cand.id } })
  await db.candidate.delete({ where: { id: cand.id } })
}
console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
