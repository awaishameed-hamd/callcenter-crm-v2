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
const { UsersService } = require('../dist/modules/users/users.service.js')

const db = new PrismaClient()
const svc = new InterviewsService(db, { send: async () => ({}) }), users = new UsersService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const admin = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true, role: true, managerType: true } })
const agent = await db.user.findFirst({ where: { role: 'AGENT', isActive: true }, select: { id: true, role: true, managerType: true, userCode: true } })
const tag = `Check ${Date.now().toString(36)}`
const ago = d => new Date(Date.now() - d * 86_400_000)
const cand = await db.candidate.create({ data: { fullName: tag, phone: '03000000000' } })
const made = []   // profiles this check creates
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
  check('dashboard: days to decide leaves out the automatic ones', dash.autoRejected >= 2 && dash.decidedByHr >= 1 && dash.decidedByHr + dash.autoRejected + dash.undecided <= dash.held, dash)
  check('dashboard: position grouping has ours', dash.byPosition.some(p => p.name === tag) || dash.byPosition.length === 8, dash.byPosition)
  check('an agent cannot open the dashboard', !!(await refused(() => svc.dashboard(agent, {}))))

  check('dashboard: every candidate counted once', dash.selected + dash.onHold + dash.rejected + dash.undecided + dash.arrived + dash.scheduled + dash.noShows + dash.cancelled === dash.total, dash)

  // Selected candidate to My Team, and back again (user, 2026-12-25)
  const add = async (actor, fromInterviewId, userCode) => {
    const u = await users.create(actor, { role: 'SUPPORT', agentType: 'Office Boy', displayName: 'Hirecheck', firstName: 'Hire', lastName: 'Check', dateOfJoining: today, userCode, fromInterviewId })
    made.push(u.id); return u
  }
  const code = i => `S9${String(Date.now()).slice(-4)}${i}`, NOT = /not selected, or is in My Team already/
  const before = await db.user.count()
  check('a rejected candidate cannot be added', NOT.test(await refused(() => add(admin, old.id, code(1)))))
  check('an unknown interview is refused', NOT.test(await refused(() => add(admin, 'nothing', code(2)))))
  check('a floor manager cannot add from interviews', /HR Manager/.test(await refused(() => add({ id: admin.id, role: 'MANAGER', managerType: 'Floor Manager' }, decided.id, code(3)))))
  check('a refused add leaves no profile behind', (await db.user.count()) === before)
  const both = await Promise.allSettled([add(admin, decided.id, code(4)), add(admin, decided.id, code(5))])
  check('two people adding the same candidate at once: one profile', both.filter(x => x.status === 'fulfilled').length === 1 && (await db.user.count()) === before + 1, both)
  const hired = both.find(x => x.status === 'fulfilled').value
  const full = await svc.get(admin, decided.id), person = await users.findOne(admin, hired.id)
  check('the interview names the employee', full.employee?.id === hired.id && full.events.filter(e => e.type === 'CONVERTED').length === 1, full.employee)
  check('the profile names the interview', person.hiredFrom?.id === decided.id && person.hiredFrom.position === tag, person.hiredFrom)
  const { recent } = await svc.dashboard(admin, {})
  check('recent activity: the hire is there with the name, automatic steps are not', recent.some(e => e.type === 'CONVERTED' && e.interview.candidate.fullName === tag) && recent.length <= 8 && !recent.some(e => e.type === 'AUTO_REJECTED'), recent)
  check('the interview of an employee cannot be deleted', /My Team/.test(await refused(() => svc.remove(admin, decided.id))))
  await users.deletePermanently(admin, hired.id)
  check('a profile deleted as a mistake frees the candidate', (await svc.get(admin, decided.id)).employee === null)
} finally {
  await db.user.deleteMany({ where: { id: { in: made } } })
  await db.interviewEvent.deleteMany({ where: { interview: { candidateId: cand.id } } })   // test rows only
  await db.interview.deleteMany({ where: { candidateId: cand.id } })
  await db.candidate.delete({ where: { id: cand.id } })
}
console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
