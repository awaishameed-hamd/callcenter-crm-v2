// Checks announcements (user, 2026-12-23) against the LOCAL test database, never production.
// Run after `npx nest build`: node test/broadcast.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { NotificationsService } = require('../dist/modules/notifications/notifications.service.js')

const db = new PrismaClient()
const svc = new NotificationsService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const one = (where) => db.user.findFirst({ where, select: { id: true, role: true } })
const [manager, agent, it, support, gone] = await Promise.all([
  one({ role: 'MANAGER', isActive: true }), one({ role: 'AGENT', isActive: true }), one({ role: 'IT' }), one({ role: 'SUPPORT' }), one({ isActive: false, role: { not: 'SUPPORT' } }),
])
const title = `Check ${Date.now().toString(36)}`
try {
  check('an agent cannot send', !!(await refused(() => svc.broadcast(agent, { title, body: 'x', userIds: [manager.id] }))))
  if (it) check('IT cannot send', !!(await refused(() => svc.broadcast(it, { title, body: 'x', userIds: [manager.id] }))))
  check('an agent cannot list people', !!(await refused(() => svc.broadcastPeople(agent))))
  const people = await svc.broadcastPeople(manager)
  check('people: no support staff, not inactive, not me', people.length > 0 && !people.some(p => p.role === 'SUPPORT' || p.id === manager.id || p.id === gone?.id), people.length)
  const ids = [agent.id, manager.id, support?.id, gone?.id, 'nobody'].filter(Boolean)
  const r = await svc.broadcast(manager, { title, body: '15 sales today gets 1,000 bonus.', userIds: ids })
  const got = await db.notification.findMany({ where: { title }, select: { userId: true, body: true } })
  check('only the agent gets it (not me, support, inactive or unknown)', r.sent === 1 && got.length === 1 && got[0].userId === agent.id, { r, got })
  check('the message says who sent it', /: 15 sales today gets 1,000 bonus\.$/.test(got[0]?.body ?? ''), got[0])
  check('title and message are needed', !!(await refused(() => svc.broadcast(manager, { title: '', body: 'x', userIds: [agent.id] }))) && !!(await refused(() => svc.broadcast(manager, { title, body: '', userIds: [agent.id] }))))
  check('someone must be chosen', !!(await refused(() => svc.broadcast(manager, { title, body: 'x', userIds: [] }))))
} finally {
  await db.notification.deleteMany({ where: { title } })   // test rows only
}
console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
