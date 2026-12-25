// Checks the Interviews redesign (user, 2026-12-23) against the LOCAL test database, never production:
// waiting candidates rejected after 15 days, the HR dashboard counts, and the employee link.
// Run after `npx nest build`: node test/interviews-auto.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { InterviewsService } = require('../dist/modules/interviews/interviews.service.js')
const { INTERVIEW_DEFAULTS, interviewSettings } = require('../dist/modules/interviews/interview-settings.js')
const { EmailService } = require('../dist/modules/email/email.service.js')
const AUTO_REJECT_DAYS = INTERVIEW_DEFAULTS.autoRejectDays
const { UsersService } = require('../dist/modules/users/users.service.js')

const db = new PrismaClient()
const svc = new InterviewsService(db, { send: async () => ({}) }), users = new UsersService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 300)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return e.message || 'refused' } }
const admin = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true, role: true, managerType: true } })
const agent = await db.user.findFirst({ where: { role: 'AGENT', isActive: true }, select: { id: true, role: true, managerType: true, userCode: true } })
const KEY = { key: 'interview_settings' }, hadSettings = await db.appSetting.findUnique({ where: KEY })
if (hadSettings) await db.appSetting.delete({ where: KEY })   // put back at the end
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
  // Settings (user, 2026-12-25)
  const base = await interviewSettings(db), set = p => svc.saveSettings({ ...base, ...p })
  check('nothing saved: the values the module was built with, and the office from the company profile', JSON.stringify({ ...base, office: '' }) === JSON.stringify({ ...INTERVIEW_DEFAULTS, office: '' }) && base.office.includes('LGFS-2'), base)
  const six = await mk({ status: 'ARRIVED', arrivedAt: ago(6), createdAt: ago(6) }), four = await mk({ status: 'ARRIVED', arrivedAt: ago(4), createdAt: ago(4) })
  const resultOf = async iv => (await db.interview.findUnique({ where: { id: iv.id }, select: { result: true } })).result
  await set({ autoRejectDays: 0 }); await svc.autoRejectStale()
  check('0 days: nobody is rejected automatically', await resultOf(six) === 'PENDING')
  await set({ autoRejectDays: 5 }); await svc.autoRejectStale()
  check('5 days: the one waiting 6 is rejected, the one waiting 4 is not', await resultOf(six) === 'REJECTED' && await resultOf(four) === 'PENDING')
  const mails = [], mailer = new InterviewsService(db, { enabled: true, sendInterviewEmail: async (kind, to, d) => { mails.push(d) } })
  await db.candidate.update({ where: { id: cand.id }, data: { email: 'check@example.com' } })
  await set({ office: '5 Test Road', emailNote: 'Bring a pen.' })
  await mailer.mail(four.id, 'invite', admin.id)
  await db.interview.update({ where: { id: four.id }, data: { mode: 'Phone' } }); await mailer.mail(four.id, 'invite', admin.id)
  check('the invitation carries the office and the closing lines, a phone interview no office', mails[0]?.location === '5 Test Road' && mails[0].note === 'Bring a pen.' && !mails[1]?.location, mails)
  const bad = [{ headColor: 'red' }, { colors: { SELECTED: 'url(x)' } }, { heads: { form: 'blue' } }, { bars: { form: '#12' } }, { office: 'x'.repeat(256) }, { emails: { invite: 'x'.repeat(1001) } }, { autoRejectDays: -1 }, { reminderMinutes: 1 }]
  const let_in = []
  for (const p of bad) if (!await refused(() => set(p))) let_in.push(p)
  check('settings that make no sense are refused', !let_in.length, let_in)
  const ok = await set({ headColor: '#112233', heads: { walkin: '#445566', other: '#000000' }, colors: { SELECTED: '#00FF00', OTHER: '#000000' }, bars: { form: '#778899', other: '#000000' }, sources: ['Not here'], office: ' ', emails: { cancel: '' } })
  check('colours are kept, cleaned; a text left empty goes back to the standard one, and the dropdowns are not changed from here', ok.headColor === '#112233' && JSON.stringify(ok.heads) === '{"walkin":"#445566"}' && JSON.stringify(ok.colors) === '{"SELECTED":"#00FF00"}' && JSON.stringify(ok.bars) === '{"form":"#778899"}' && ok.sources.join() === base.sources.join() && ok.office === base.office && ok.emails.cancel === base.emails.cancel && (await svc.meta(admin)).settings.headColor === '#112233', ok)

  const hr = { id: admin.id, role: 'MANAGER', managerType: 'HR Manager' }, choose = (b, who = hr) => svc.changeChoice(who, { list: 'sources', ...b })
  await Promise.all(['Friend', 'Job Fair', 'friend '].map(value => choose({ value })))
  const added = (await interviewSettings(db)).sources.slice(base.sources.length).map(x => x.toLowerCase()).sort().join()
  check('HR adds choices, two at once both kept, one spelling once', added === 'friend,job fair', added)
  const less = await choose({ value: 'FRIEND', remove: true })
  check('HR removes a choice, and the colours stay', !less.sources.some(x => /friend/i.test(x)) && less.headColor === '#112233', less)
  const wrong = [() => choose({ value: 'X' }, { ...agent }), () => choose({ value: 'X' }, { ...hr, managerType: 'Floor Manager' }), () => choose({ value: ' ' }), () => choose({ value: 'x'.repeat(61) }), () => choose({ list: 'office', value: 'X' })]
  const passed = []
  for (const [i, f] of wrong.entries()) if (!await refused(f)) passed.push(i)
  check('an agent, a floor manager, an empty or too long choice and another setting are refused', !passed.length, passed)
  const ways = await choose({ list: 'modes', values: ['Video', 'Phone', 'Home visit'] }), lens = await choose({ list: 'durations', values: [75, 20] })
  check('a whole list is kept in its order, lengths by size, and both reach the form', ways.modes.join() === 'Video,Phone,Home visit' && lens.durations.join() === '20,75' && (await svc.meta(admin)).modes.join() === ways.modes.join() && lens.headColor === '#112233', lens)
  check('an empty list and a length that makes no sense are refused', !!await refused(() => choose({ list: 'modes', values: [] })) && !!await refused(() => choose({ list: 'durations', values: [0] })))

  const post = new EmailService({ get: () => undefined }, db), to = { name: 'Ali', position: 'Agent <b>', when: 'Mon 3 PM', mode: 'In person', location: base.office }
  const invite = post.interviewEmail('invite', { ...to, lead: base.emails.invite, note: base.emailNote }), gone = post.interviewEmail('cancel', { ...to, lead: base.emails.cancel, note: base.emails.cancelEnd })
  check('the standard emails read as before, with the office address', invite.text.includes('interview for the Agent <b> position at Meta Voice.') && invite.text.includes(`Where: ${base.office}`) && gone.text.includes('position at Meta Voice, set for Mon 3 PM, has been cancelled.') && !gone.text.includes('Where:'), [invite.text, gone.text])
  const odd1 = post.interviewEmail('invite', { ...to, lead: '<script>x</script> {position}\nSecond line', note: 'End {when}' }).html
  check('typed wording is never HTML; line breaks are kept', !odd1.includes('<script>') && odd1.includes('<strong>Agent &lt;b&gt;</strong><br>Second line') && odd1.includes('End Mon 3 PM'))
  const shown = await new InterviewsService(db, post).previewEmail({ kind: 'reschedule', emails: { reschedule: 'Moved, {position}.' } })
  check('the preview shows the wording being typed', shown.html.includes('Moved, <strong>Auto Insurance Agent</strong>.') && shown.html.includes('LGFS-2') && /New time/.test(shown.subject), shown.subject)

  const odd = `Spelling ${tag}`
  for (const position of [odd, odd, `${odd.toLowerCase()} `]) await mk({ position, status: 'ARRIVED', createdAt: new Date('2001-01-05T08:00:00Z') })
  const spelt = (await svc.dashboard(admin, { from: '2001-01-01', to: '2001-01-31' })).byPosition
  check('one position in two spellings is counted once, under the usual one', spelt.length === 1 && spelt[0].total === 3 && spelt[0].name === odd, spelt)

  const { recent } = await svc.dashboard(admin, {})
  check('recent activity: the hire is there with the name, automatic steps are not', recent.some(e => e.type === 'CONVERTED' && e.interview.candidate.fullName === tag) && recent.length <= 8 && !recent.some(e => e.type === 'AUTO_REJECTED'), recent)
  check('the interview of an employee cannot be deleted', /My Team/.test(await refused(() => svc.remove(admin, decided.id))))
  await users.deletePermanently(admin, hired.id)
  check('a profile deleted as a mistake frees the candidate', (await svc.get(admin, decided.id)).employee === null)
} finally {
  await db.appSetting.deleteMany({ where: KEY })
  if (hadSettings) await db.appSetting.create({ data: hadSettings })
  await db.user.deleteMany({ where: { id: { in: made } } })
  await db.interviewEvent.deleteMany({ where: { interview: { candidateId: cand.id } } })   // test rows only
  await db.interview.deleteMany({ where: { candidateId: cand.id } })
  await db.candidate.delete({ where: { id: cand.id } })
}
console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
