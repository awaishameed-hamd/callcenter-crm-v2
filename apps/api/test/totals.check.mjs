// Checks figures the database adds up against the same sales counted one by one: Revenue Report, chart by month, sidebar badges.
// Reads only. Against the LOCAL test database, never production.
// Run after `npx nest build`, with DATABASE_URL and MASTER_KEY_FILE set: node test/totals.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { InvoicingService } = require('../dist/modules/invoicing/invoicing.service.js')
const { InvoicesService } = require('../dist/modules/invoices/invoices.service.js')
const { DashboardService } = require('../dist/modules/dashboard/dashboard.service.js')
const { CustomersService } = require('../dist/modules/customers/customers.service.js')
const { AttendanceService } = require('../dist/modules/attendance/attendance.service.js')
const { BadgesService } = require('../dist/modules/badges/badges.service.js')

const db = applyEncryption(new PrismaClient())
const user = (id, role, extra = {}) => ({ id, role, managerType: null, agentType: null, ...extra })
const director = user('d', 'DIRECTOR'), qa = user('q', 'MANAGER', { managerType: 'QA Manager' }), accountant = user('c', 'MANAGER', { managerType: 'Accountant' })
const verifier = user('v', 'AGENT', { agentType: 'Verifier' }), fronter = user('f', 'AGENT', { agentType: 'Fronter' }), it = user('i', 'IT')
let fail = 0
const check = (name, ok, extra) => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)?.slice(0, 400)}`) }

try {
  const revenue = new InvoicingService(db), invoices = new InvoicesService(db), year = new Date().getFullYear()
  const report = async (type) => (await revenue.revenueReport({ type, period: 'custom', fromDate: `${year - 1}-01-01`, toDate: `${year}-12-31` })).rows
    .reduce((t, r) => t.map((x, i) => x + [r.expected, r.confirmed, r.invoice][i]), [0, 0, 0]).map(x => Math.round(x * 100) / 100)
  const each = await report('customer')   // one row for each sale
  for (const type of ['client', 'agent', 'vertical']) { const sums = await report(type); check(`Revenue Report by ${type}: the same totals as sale by sale`, String(sums) === String(each), [sums, each]) }

  const seen = { status: { notIn: ['WITH_VERIFIER', 'VERIFIER_REJECTED'] } }
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }), byMonth = {}
  for (const c of await db.customer.findMany({ where: seen, select: { createdAt: true } })) { const m = month.format(c.createdAt).slice(0, 7); byMonth[m] = (byMonth[m] ?? 0) + 1 }
  const { monthlyTrend } = await new DashboardService(db, { ids: () => [] }).stats(director, 'monthly')
  check('Dashboard by month: every sale in its business month', monthlyTrend.length === 12 && monthlyTrend.every(m => m.submissions === (byMonth[m.ym] ?? 0)), [monthlyTrend, byMonth])

  const n = (status) => db.customer.count({ where: { status } })
  const [pending, approved, waiting] = [await n('PENDING'), await n('APPROVED'), await n('WITH_VERIFIER')]
  const counts = await new CustomersService(db).counts(qa)
  check('counts: each status, without the verifiers\' ones', counts.PENDING === pending && counts.APPROVED === approved && counts.WITH_VERIFIER === 0 && counts.ALL === await db.customer.count({ where: seen }), counts)

  const down = () => Promise.reject(new Error('down')), badges = new BadgesService(db, new AttendanceService(db), { getUnreadCount: async () => 3 }, { counts: down }, invoices)
  const of = async (u) => Object.entries(await badges.all(u)).sort().map(([k, v]) => `${k} ${v}`).join(', ')
  const d = await badges.all(director)
  check('badges: a director gets their queue and the invoices due; the one that failed is left out', d.approvals === approved && d.invoicesDue === (await invoices.dueInvoices()).length && d.messages === 3 && 'general' in d && 'attApproval' in d && !('waInbox' in d) && !('fronted' in d), d)
  const m = await badges.all(qa)
  check('badges: a QA manager gets the sales to approve, nothing of the accounts', m.approvals === pending && !('invoicesDue' in m) && !('general' in m) && !('waInbox' in m), m)
  check('badges: an accountant gets no sales', !/approvals|attApproval|invoicesDue/.test(await of(accountant)) && /general/.test(await of(accountant)), await of(accountant))
  check('badges: verifiers see the waiting calls, a fronter and IT only their chats', await of(verifier) === `fronted ${waiting}, messages 3` && await of(fronter) === 'messages 3' && await of(it) === 'messages 3', [await of(verifier), await of(fronter), await of(it)])
} finally { await db.$disconnect() }
process.exit(fail ? 1 : 0)
