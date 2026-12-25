// Checks the fronter's sale: fronter, then verifier, then manager. Against the LOCAL test database, never production.
// Run after `npx nest build`, with DATABASE_URL and MASTER_KEY_FILE set: node test/fronter-flow.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { CustomersService } = require('../dist/modules/customers/customers.service.js')
const { ReportsService } = require('../dist/modules/reports/reports.service.js')
const { DashboardService } = require('../dist/modules/dashboard/dashboard.service.js')
const { PerformanceService } = require('../dist/modules/performance/performance.service.js')
const { VerticalsService } = require('../dist/modules/verticals/verticals.service.js')

const db = applyEncryption(new PrismaClient())
const person = (where) => db.user.findFirstOrThrow({ where: { isActive: true, ...where }, select })
const select = { id: true, role: true, managerType: true, agentType: true }
const qa = await person({ role: 'MANAGER', managerType: 'QA Manager' }), admin = await person({ role: 'ADMIN' }), fronter = await person({ role: 'AGENT', agentType: 'Fronter' })
const [v1, v2] = await db.user.findMany({ where: { role: 'AGENT', isActive: true, agentType: 'Verifier' }, select, take: 2 })
const sales = new CustomersService(db, new VerticalsService(db)), reports = new ReportsService(db), dash = new DashboardService(db, { ids: () => [v1.id, fronter.id, qa.id, admin.id] }), perf = new PerformanceService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 400)}`) }
const refused = async (f) => { try { await f(); return '' } catch (e) { return JSON.stringify(e.response ?? e.message) } }
const line = await db.client.findFirstOrThrow({ where: { isActive: true, didCode: { not: null } } })
const made = [], madeUsers = []
const little = { firstName: 'Fronted', lastName: 'Call', phone: '5550109999', verticalType: line.campaign }
const full = { ...little, clientId: line.id, age: 70, state: 'TX', dateOfBirth: '1955-01-01', address: '1 Main', city: 'Austin', postalCode: '73301', didComments: 'ready' }
const send = async (b = little) => { const { customer } = await sales.create(fronter, b); made.push(customer.id); return customer.id }
const row = (id) => db.customer.findUnique({ where: { id } })

/** Everything that counts sales, for the people outside the verifier stage. */
async function outside() {
  const period = { by: 'agent' }, range = {}
  const [list, summary, lines, counts, approvals, d, mine, team] = await Promise.all([
    reports.list(admin, range), reports.summary(admin, period), reports.summary(admin, { by: 'line' }), sales.counts(qa), sales.findAll(qa, {}), dash.stats(admin, 'monthly'),
    reports.list(v1, range), perf.team(),
  ])
  const p = (id) => team.rows.find(r => r.agent.id === id)?.periods.find(x => x.key === 'month')?.submitted
  return JSON.stringify({
    list: list.total, sent: summary.rows.reduce((t, r) => t + r.sent, 0), lines: lines.rows.reduce((t, r) => t + r.sent, 0), all: counts.ALL, pending: counts.PENDING, approvals: approvals.total,
    dash: [d.stats.total, d.stats.pending, d.trend.reduce((t, x) => t + x.submissions, 0), d.monthlyTrend.reduce((t, x) => t + x.submissions, 0), d.leaderboard.reduce((t, x) => t + x.total, 0)],
    mine: mine.total, perf: [p(v1.id), p(fronter.id)],
  })
}

try {
  const before = await outside()
  const a = await send(), b = await send(), c = await send({ ...little, reason: 'Hangup', transferredFrom: 'Bots' })
  let s = await row(a)
  check('a fronter sends with names, phone and vertical only; it waits with the verifiers', s.status === 'WITH_VERIFIER' && s.fronterId === fronter.id && s.transferredFrom === 'Fronter' && !s.clientId, s)
  check('a fronter cannot cancel it or call it a Bots sale', (await row(c)).status === 'WITH_VERIFIER' && (await row(c)).reason === null && (await row(c)).transferredFrom === 'Fronter')
  check('a fronter must give a phone', /phone/i.test(await refused(() => sales.create(fronter, { ...little, phone: '' }))))
  check('nothing outside the verifier stage changes while it waits', before === await outside(), [before, await outside()])
  check('asking for the waiting status brings managers nothing', (await reports.list(admin, { status: 'WITH_VERIFIER' })).total === 0 && (await sales.findAll(qa, { status: 'WITH_VERIFIER' })).total === 0)

  const queue = await sales.fronted(v1)
  check('every verifier sees the waiting sales with the fronter', [a, b, c].every(id => queue.some(x => x.id === id && x.fronter.id === fronter.id)) && (await sales.counts(v2)).WITH_VERIFIER >= 3 && queue.every(x => !('recordingLink' in x) || x.recordingLink === null))
  check('a fronter cannot open the window, complete or reject', /verifier/.test(await refused(() => sales.fronted(fronter))) && /verifier/.test(await refused(() => sales.verify(fronter, a, full))) && /verifier/.test(await refused(() => sales.verifierReject(fronter, a, { reason: 'Hangup' }))))
  check('managers cannot open, approve, edit, reject or delete it', (await Promise.all([() => sales.update(qa, a, { city: 'X' }), () => sales.approve(qa, a, {}), () => sales.reject(qa, a, { reason: 'No LA', managerNote: 'x' }), () => sales.finalReject(admin, a), () => sales.remove(qa, a)].map(refused))).every(m => /not found/i.test(m)))
  check('the verifier must fill every required field', /client_id|DID/i.test(await refused(() => sales.verify(v1, a, little))) && (await row(a)).status === 'WITH_VERIFIER')
  check('rejecting needs a reason', /reason/i.test(await refused(() => sales.verifierReject(v1, b, {}))))

  // Two verifiers press at the same moment, several times over
  let once = 0
  const raced = []
  for (let i = 0; i < 12; i++) raced.push(await send({ ...little, lastName: `Race${i}` }))
  await Promise.all(raced.map(async id => { const r = await Promise.allSettled([sales.verify(v1, id, full), sales.verifierReject(v2, id, { reason: 'Hangup' }), sales.verify(v2, id, full)]); if (r.filter(x => x.status === 'fulfilled').length === 1) once++ }))
  check('only one verifier can take a sale', once === raced.length, once)
  await db.customer.deleteMany({ where: { id: { in: raced } } })

  const start = JSON.parse(await outside())
  await db.customer.update({ where: { id: a }, data: { createdAt: new Date(Date.now() - 3 * 86_400_000) } })
  await sales.verify(v1, a, { ...full, lastName: 'Done', reason: 'Hangup' })
  s = await row(a)
  check('completed: the verifier\'s sale, dated now, pending with the manager, fronter kept', s.status === 'PENDING' && s.agentId === v1.id && s.fronterId === fronter.id && s.clientId === line.id && s.reason === null && Date.now() - s.createdAt < 60_000, s)
  const [raw] = await db.$queryRawUnsafe('SELECT left("lastName", 4) AS n, left(phone, 4) AS p FROM customers WHERE id = $1', a)
  check('still encrypted, and found by its new name', raw.n === 'enc:' && raw.p === 'enc:' && (await reports.list(admin, { search: 'Done' })).data.some(x => x.id === a), raw)
  const now = JSON.parse(await outside())
  const up = { list: 1, lines: 1, all: 1, pending: 1, approvals: 1, mine: 1 }
  check('now it counts once everywhere', Object.entries(up).every(([k, n]) => now[k] === start[k] + n) && now.dash.every((n, i) => n === start.dash[i] + 1), [start, now])
  check('Agent Wise and Performance show it for the fronter and the verifier', now.sent === start.sent + 2 && now.perf.every((n, i) => n === start.perf[i] + 1), [start, now])

  await sales.verifierReject(v2, b, { reason: 'Hangup', didComments: 'left the line' })
  s = await row(b)
  check('rejected by the verifier, with the reason', s.status === 'VERIFIER_REJECTED' && s.reason === 'Hangup' && s.agentId === v2.id && s.didComments === 'left the line')
  check('a rejected one reaches no report', JSON.stringify(now) === await outside())

  const own = await reports.list(fronter, {}), st = Object.fromEntries(own.data.map(x => [x.id, x.status])), fd = await dash.stats(fronter, 'daily')
  check('the fronter sees all of them with their status, never the rate or link', st[a] === 'PENDING' && st[b] === 'VERIFIER_REJECTED' && st[c] === 'WITH_VERIFIER' && own.data.every(x => !('recordingLink' in x) && !('saleRateAmount' in x) && !x.client?.companyName), st)
  check('the fronter\'s dashboard splits them', fd.stats.total === fd.stats.approved + fd.stats.pending + fd.stats.rejected && fd.stats.pending >= 2 && fd.stats.rejectedByAgent >= 1, fd.stats)
  check('a verifier\'s My Sales has their own completed ones only', (await reports.list(v1, {})).data.every(x => x.agentId === v1.id && !['WITH_VERIFIER', 'VERIFIER_REJECTED'].includes(x.status)))

  const ids = async (q) => (await reports.list(admin, { search: 'Fronted', ...q })).data.map(x => x.id)
  const { customer: bots } = await sales.create(v1, { ...full, lastName: 'Bots', transferredFrom: 'Fronter' }); made.push(bots.id)
  check('a verifier\'s own sale is a Bots one and goes straight to the manager', (await row(bots.id)).transferredFrom === 'Bots' && (await row(bots.id)).status === 'PENDING')
  const f = await ids({ source: 'fronter' }), v = await ids({ source: 'verifier' })
  check('Fronters and Verifiers filter split the report', f.includes(a) && !f.includes(bots.id) && v.includes(bots.id) && !v.includes(a), [f, v])
  check('the agent filter finds it under both people', (await ids({ agentId: fronter.id })).includes(a) && (await ids({ agentId: v1.id })).includes(a))
  // Sales Approval's List View: its cards against its table
  const cards = await reports.counts(qa, { search: 'Fronted', status: 'APPROVED' }), added = Object.values(cards).reduce((t, x) => t + x, 0)
  check('List View cards: every status whatever stage is picked, the same sales as the table, none the verifier still has', added === (await reports.list(qa, { search: 'Fronted' })).total && cards.PENDING === (await reports.list(qa, { search: 'Fronted', status: 'PENDING' })).total && cards.PENDING >= 2 && !cards.WITH_VERIFIER && !cards.VERIFIER_REJECTED, cards)
  const wise = (q) => reports.summary(admin, { by: 'agent', ...q }), rowSum = (d) => d.rows.reduce((t, r) => t + r.sent, 0)
  const onlyF = await wise({ source: 'fronter' }), onlyV = await wise({ source: 'verifier' }), all = await wise({})
  const { customer: refusedByAgent } = await sales.create(v1, { ...full, lastName: 'Refused', reason: 'Hangup' }); made.push(refusedByAgent.id)
  check('Agent Wise, DID Wise and Line Wise: a sale the agent rejected is not in Sent', (await row(refusedByAgent.id)).status === 'AGENT_REJECTED' && (await wise({})).total.sent === all.total.sent
    && (await Promise.all(['did', 'line'].map(by => reports.summary(admin, { by })))).every(d => rowSum(d) === all.total.sent))
  const listed = (await reports.list(admin, { status: 'PENDING,APPROVED,DISAPPROVED,FINAL_APPROVED,FINAL_DISAPPROVED' })).total   // the sales a Sent count opens
  const onAll = (d) => Object.values(d.total.dids).reduce((t, [n]) => t + n, 0) === d.total.sent
  check('Agent Wise: Fronters and Verifiers add up to the sales the total opens', onlyF.total.sent + onlyV.total.sent === all.total.sent && all.total.sent === listed && [onlyF, onlyV, all].every(onAll), [onlyF.total.sent, onlyV.total.sent, all.total.sent, listed])
  check('Agent Wise: each filter\'s rows add up to its own total', rowSum(onlyF) === onlyF.total.sent && rowSum(onlyV) === onlyV.total.sent && onlyF.rows.some(r => r.key === fronter.id) && !onlyF.rows.some(r => r.key === v1.id), [rowSum(onlyF), rowSum(onlyV)])
  const byLine = await wise({ cols: 'line' }), lineRep = await reports.summary(admin, { by: 'line' }), names = (await db.client.findMany({ include: { company: true } })).map(l => l.companyName)
  check('Agent Wise by line: the same totals, under line names', byLine.total.sent === all.total.sent && onAll(byLine) && byLine.dids.includes(line.companyName) && byLine.dids.every(d => names.includes(d) || d === 'No line'), byLine.dids)
  const lr = lineRep.rows.find(r => r.name === line.companyName)
  check('Line Wise: each line with its client and DID', lr.codes.includes(line.didCode) && !!lr.client && lineRep.rows.reduce((t, r) => t + r.sent, 0) === all.total.sent, lr)
  const seen = JSON.stringify([await reports.summary(qa, { by: 'agent', cols: 'line' }), await reports.summary(qa, { by: 'did' })])
  check('a manager never gets a line or client name', !names.some(n => seen.includes(JSON.stringify(n))) && !/"client"|"codes"/.test(seen) && /forbidden/i.test(await refused(() => reports.summary(qa, { by: 'line' }))))

  // Live Board
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), at = { dateFrom: day, dateTo: day }, date = new Date(`${day}T00:00:00Z`)
  const { id: _i, createdAt: _c, updatedAt: _u, email: _e, userCode: _k, ...base } = await db.user.findUniqueOrThrow({ where: { id: v1.id } })
  const idle = await db.user.create({ data: { ...base, userCode: 'A09999', displayName: 'Board Check', cplTargets: base.cplTargets ?? undefined }, select: { id: true } }); madeUsers.push(idle.id)
  const has = (b, id) => b.rows.find(r => r.id === id), n = (r) => r.approved + r.pending
  const b1 = await reports.board(admin, at), counts = await db.customer.count({ where: { createdAt: { gte: new Date(Date.now() - 86_400_000) }, id: { in: [a, b, c, bots.id] }, status: 'PENDING' } })
  check('Live Board: a fronted sale is on both bars and once in the total; rejected and unverified ones are nowhere', counts === 2 && n(has(b1, v1.id)) >= 2 && n(has(b1, fronter.id)) >= 1 && b1.rows.reduce((t, r) => t + n(r), 0) > b1.approved + b1.pending && !b1.rows.some(r => r.id === v2.id && n(r) > 0), b1)
  check('Live Board: the best is on top', b1.rows.every((r, i) => !i || n(b1.rows[i - 1]) >= n(r)), b1.rows)
  check('Live Board: someone who did not come in is not on it', !has(b1, idle.id))
  const att = await db.attendance.create({ data: { userId: idle.id, date, status: 'LATE' } })
  check('Live Board: someone who came in shows with no sales', n(has(await reports.board(qa, at), idle.id) ?? { approved: 9, pending: 9 }) === 0)
  check('Live Board: not under another vertical', !has(await reports.board(qa, { ...at, verticalType: 'No such vertical' }), idle.id))
  await db.attendance.update({ where: { id: att.id }, data: { status: 'ABSENT' } })
  check('Live Board: absent is not there', !has(await reports.board(qa, at), idle.id))
  await db.attendance.delete({ where: { id: att.id } })
  const other = { ...at, companyName: 'No such line' }
  check('Live Board: line and client filters are for the director and admin only', (await reports.board(admin, other)).pending === 0 && (await reports.board(qa, other)).pending === b1.pending)
  const on = (await dash.stats(admin, 'daily')).online, theirs = (await dash.stats(qa, 'daily')).online
  check('Logged in now: the admin with the directors, never for an agent', on.total === 4 && on.agents === 2 && on.managers === 1 && on.directors === 1 && (await dash.stats(v1, 'daily')).online === null, on)
  check('Logged in now: a manager does not see the directors', theirs.total === 3 && theirs.directors === null, theirs)
  const one = await wise({ agentId: v1.id })
  check('Agent Wise for one verifier works with a fronter\'s sale', one.rows.length === 1 && one.rows[0].sent === one.total.sent)
  await sales.approve(qa, a, {})
  check('then the manager approves as usual', (await row(a)).status === 'APPROVED')
  await sales.update(qa, a, { city: 'Waco' })
  check('a manager may edit until the director approves', (await row(a)).city === 'Waco')
  await db.customer.update({ where: { id: a }, data: { status: 'FINAL_APPROVED' } })
  const shut = [await refused(() => sales.update(qa, a, { city: 'X' })), await refused(() => sales.update(qa, a, { reason: 'Hangup' })), await refused(() => sales.remove(qa, a))]
  check('then a manager can neither edit, reject nor delete it', shut.every(m => /director has approved/.test(m)) && (await row(a)).city === 'Waco' && (await row(a)).status === 'FINAL_APPROVED', shut)
  await sales.update(admin, a, { city: 'Plano' })
  check('the director or admin still can', (await row(a)).city === 'Plano')
  await sales.remove(qa, bots.id)
  check('a manager may delete one the director has not approved', (await row(bots.id)) === null)
  const x = await reports.exportRows(admin, { search: 'Done' })
  check('Excel names the fronter', /^Fronter \(.+\)$/.test(x.rows[0][x.headers.indexOf('Transferred From')]), x.rows[0])
} finally {
  await db.customer.deleteMany({ where: { id: { in: made } } })
  await db.user.deleteMany({ where: { id: { in: madeUsers } } })
  await db.$disconnect()
}
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
