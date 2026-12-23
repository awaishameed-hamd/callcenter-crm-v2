import { Prisma, PrismaClient } from '@prisma/client'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { payeeKey } from './inbox-core'

// "Meta ..." questions from WhatsApp chats allowed to ask (user, 2026-12-03). The AI only says WHAT was
// asked (one of the types below, a name, dates); every number and entry here is read from POSTED
// vouchers (drafts never count) or, for clients, from Billing's issued invoices. Nothing is made up.

export type Question = {
  type?: string   // balance | ledger | entries | total | cash | pnl | top | creditors | debtors | search | trial_balance | pending | client_outstanding
  target?: string | null
  targetKind?: string | null   // account | party
  from?: string | null
  to?: string | null
  limit?: number | null
  text?: string | null         // search: words to look for
  amount?: number | null       // search: an amount
  metric?: string | null       // top: expense (default) or revenue
}
export type Answer = { text: string; pdf?: { data: Buffer; fileName: string } }

export const HELP = [
  'Ask me anything about the CRM, for example:',
  '• Meta balance of Ahsan',
  '• Meta VoIP Expense ledger from 1 Jan to 31 Jan (PDF)',
  '• Meta last entry of Advertising expense',
  '• Meta total VoIP expense in January',
  '• Meta cash and bank balance',
  '• Meta profit and loss for November (PDF)',
  '• Meta top 5 expenses this month',
  '• Meta creditors list / Meta debtors list',
  '• Meta find 45,000  or  Meta find PTCL',
  '• Meta trial balance (PDF)',
  '• Meta pending entries',
  '• Meta Centerfield outstanding (Billing, USD)',
  'Or send a voice note that starts with "Meta".',
].join('\n')

const POSTED: Prisma.VoucherWhereInput = { status: { in: ['posted', 'reversed'] } }
const BILLABLE = ['SENT', 'OVERDUE', 'PARTIALLY_PAID', 'PAID']
const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`)
const fmtDay = (d: Date | string) => new Date(typeof d === 'string' ? `${d}T00:00:00Z` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const money = (v: number) => `Rs ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const f2 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0)
const short = (s: string | null | undefined, max = 70) => (s ?? '').split('\n')[0].slice(0, max)
const fileName = (s: string) => `${s}.pdf`.replace(/[\\/:*?"<>|]/g, ' ')

type Target = { kind: 'account'; id: string; name: string; normal: string } | { kind: 'party'; id: string; name: string }

// Words that say nothing about WHICH account: "VoIP expense" should find "VoIP / Dialer Costs"
const GENERIC = new Set(['expense', 'expenses', 'exp', 'account', 'accounts', 'cost', 'costs', 'charges', 'ledger', 'of', 'and', 'ac'])
const words = (s: string | null) => (s ?? '').split(' ').filter(w => w && !GENERIC.has(w))
const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

/**
 * The account or party a question names. The AI is asked to give the exact name from the books; if it
 * does not, the one sharing the most words wins (a tie lists them to choose from).
 */
async function findTarget(db: PrismaClient, name: string, kind: string | null | undefined): Promise<Target | { many: string[] } | null> {
  const key = payeeKey(name)
  if (!key) return null
  const [accounts, parties] = await Promise.all([
    db.account.findMany({ where: { isPosting: true }, select: { id: true, accountCode: true, accountName: true, normalBalance: true } }),
    db.accountingParty.findMany({ where: { isActive: true }, select: { id: true, name: true } }),
  ])
  const acc = accounts.map(a => ({ t: { kind: 'account' as const, id: a.id, name: a.accountName, normal: a.normalBalance }, k: payeeKey(a.accountName), code: a.accountCode }))
  const par = parties.map(p => ({ t: { kind: 'party' as const, id: p.id, name: p.name }, k: payeeKey(p.name), code: '' }))
  const pools = kind === 'party' ? [par, acc] : kind === 'account' ? [acc, par] : [[...acc, ...par]]
  const asked = words(key)
  for (const pool of pools) {
    const exact = pool.filter(x => x.k === key || x.code === name.trim())
    if (exact.length === 1) return exact[0].t
    const scored = pool.map(x => ({ x, s: words(x.k).filter(w => asked.some(a => sameWord(a, w))).length })).filter(r => r.s > 0)
    const best = Math.max(0, ...scored.map(r => r.s))
    const top = scored.filter(r => r.s === best)
    if (top.length === 1) return top[0].x.t
    if (top.length > 1) return { many: top.slice(0, 5).map(r => r.x.t.name) }
  }
  return null
}

/** The voucher lines of an account, or of a party (the lines the party is on). */
const linesOf = (t: Target, date: Prisma.DateTimeFilter): Prisma.VoucherLineWhereInput =>
  t.kind === 'account' ? { accountId: t.id, voucher: { ...POSTED, date } } : { partyId: t.id, voucher: { ...POSTED, date } }

async function sums(db: PrismaClient, where: Prisma.VoucherLineWhereInput) {
  const s = await db.voucherLine.aggregate({ where, _sum: { debitPkr: true, creditPkr: true }, _count: { _all: true } })
  return { d: n(s._sum.debitPkr), c: n(s._sum.creditPkr), count: s._count._all }
}

async function byAccount(db: PrismaClient, where: Prisma.VoucherLineWhereInput) {
  const rows = await db.voucherLine.groupBy({ by: ['accountId'], where, _sum: { debitPkr: true, creditPkr: true } })
  return new Map(rows.map(r => [r.accountId, { d: n(r._sum.debitPkr), c: n(r._sum.creditPkr) }]))
}

/** Debit-normal accounts (assets, expenses) grow with debits; the rest with credits. A party: debits. */
const net = (t: Target, s: { d: number; c: number }) => (t.kind === 'account' && t.normal === 'credit' ? s.c - s.d : s.d - s.c)

const lineInclude = { voucher: { include: { party: { select: { name: true } } } }, party: { select: { name: true } }, account: { select: { accountName: true, level3: true } } } satisfies Prisma.VoucherLineInclude
type LineRow = Prisma.VoucherLineGetPayload<{ include: typeof lineInclude }>
const entryText = (l: LineRow, showAccount: boolean) => {
  const amt = n(l.debitPkr) || n(l.creditPkr)
  const who = l.party?.name ?? l.voucher.party?.name
  const memo = short(l.description || l.voucher.memo, 80)
  return [fmtDay(l.voucher.date), l.voucher.voucherNumber, money(amt), showAccount ? l.account.accountName : null, who ? `vendor ${who}` : null, memo ? `"${memo}"` : null].filter(Boolean).join(', ')
}

export async function answer(db: PrismaClient, q: Question): Promise<Answer> {
  const to = isYmd(q.to) ? q.to : today()
  const from = isYmd(q.from) ? q.from : `${to.slice(0, 8)}01`
  const range: Prisma.DateTimeFilter = { gte: day(from), lte: day(to) }
  const period = `${fmtDay(from)} to ${fmtDay(to)}`

  // ── Questions about the whole books ──
  switch (q.type) {
    case 'cash': {
      const accs = (await db.account.findMany({ where: { isPosting: true, isActive: true }, select: { id: true, accountName: true, level3: true } })).filter(a => /cash|bank/i.test(a.level3))
      const m = await byAccount(db, { accountId: { in: accs.map(a => a.id) }, voucher: { ...POSTED, date: { lte: day(to) } } })
      const rows = accs.map(a => ({ name: a.accountName, bal: (m.get(a.id)?.d ?? 0) - (m.get(a.id)?.c ?? 0) })).sort((a, b) => b.bal - a.bal)
      const total = rows.reduce((s, r) => s + r.bal, 0)
      return { text: `Cash and bank as of ${fmtDay(to)}:\n${rows.map(r => `• ${r.name}: ${money(r.bal)}`).join('\n')}\nTotal: ${money(total)}` }
    }

    case 'pnl': {
      const accs = await db.account.findMany({ where: { isPosting: true, accountType: { in: ['revenue', 'expense'] } }, select: { id: true, accountName: true, accountType: true } })
      const m = await byAccount(db, { accountId: { in: accs.map(a => a.id) }, voucher: { ...POSTED, date: range } })
      const rows = accs.map(a => ({ ...a, v: a.accountType === 'revenue' ? (m.get(a.id)?.c ?? 0) - (m.get(a.id)?.d ?? 0) : (m.get(a.id)?.d ?? 0) - (m.get(a.id)?.c ?? 0) })).filter(r => Math.abs(r.v) > 0.004)
      const inc = rows.filter(r => r.accountType === 'revenue').sort((a, b) => b.v - a.v)
      const exp = rows.filter(r => r.accountType === 'expense').sort((a, b) => b.v - a.v)
      const ti = inc.reduce((s, r) => s + r.v, 0), te = exp.reduce((s, r) => s + r.v, 0), np = ti - te
      const pdf = tablePdf('Profit and loss', period, ['Account', 'Amount (PKR)'], [
        [{ content: 'Income', styles: { fontStyle: 'bold' } }, ''], ...inc.map(r => [r.accountName, f2(r.v)]), [{ content: 'Total income', styles: { fontStyle: 'bold' } }, { content: f2(ti), styles: { fontStyle: 'bold' } }],
        [{ content: 'Expenses', styles: { fontStyle: 'bold' } }, ''], ...exp.map(r => [r.accountName, f2(r.v)]), [{ content: 'Total expenses', styles: { fontStyle: 'bold' } }, { content: f2(te), styles: { fontStyle: 'bold' } }],
      ], [np >= 0 ? 'Net profit' : 'Net loss', f2(Math.abs(np))], [1])
      return {
        text: `Profit and loss, ${period}:\nIncome: ${money(ti)}\nExpenses: ${money(te)}\n${np >= 0 ? 'Net profit' : 'Net loss'}: ${money(Math.abs(np))}${exp.length ? `\nTop expenses: ${exp.slice(0, 3).map(r => `${r.accountName} ${money(r.v)}`).join(', ')}` : ''}`,
        pdf: { data: pdf, fileName: fileName(`Profit and loss ${from} to ${to}`) },
      }
    }

    case 'top': {
      const revenue = /rev|inc|sale/i.test(q.metric ?? '')
      const limit = Math.min(15, Math.max(1, Math.round(Number(q.limit) || 5)))
      const accs = await db.account.findMany({ where: { isPosting: true, accountType: revenue ? 'revenue' : 'expense' }, select: { id: true, accountName: true } })
      const m = await byAccount(db, { accountId: { in: accs.map(a => a.id) }, voucher: { ...POSTED, date: range } })
      const rows = accs.map(a => ({ name: a.accountName, v: revenue ? (m.get(a.id)?.c ?? 0) - (m.get(a.id)?.d ?? 0) : (m.get(a.id)?.d ?? 0) - (m.get(a.id)?.c ?? 0) }))
        .filter(r => r.v > 0.004).sort((a, b) => b.v - a.v).slice(0, limit)
      if (!rows.length) return { text: `No posted ${revenue ? 'income' : 'expenses'} in ${period}.` }
      return { text: `Top ${rows.length} ${revenue ? 'income' : 'expenses'}, ${period}:\n${rows.map((r, i) => `${i + 1}. ${r.name}: ${money(r.v)}`).join('\n')}` }
    }

    case 'creditors':
    case 'debtors': {
      const ap = q.type === 'creditors'
      const lines = await db.voucherLine.findMany({
        where: { account: { level3: ap ? 'Accounts Payable' : 'Accounts Receivable' }, voucher: { ...POSTED, date: { lte: day(to) } } },
        select: { debitPkr: true, creditPkr: true, partyId: true, party: { select: { name: true } }, voucher: { select: { partyId: true, party: { select: { name: true } } } } },
      })
      const bal = new Map<string, { name: string; v: number }>()
      for (const l of lines) {
        const id = l.partyId ?? l.voucher.partyId
        if (!id) continue
        const row = bal.get(id) ?? { name: l.party?.name ?? l.voucher.party?.name ?? 'Unknown', v: 0 }
        row.v += ap ? n(l.creditPkr) - n(l.debitPkr) : n(l.debitPkr) - n(l.creditPkr)
        bal.set(id, row)
      }
      const rows = [...bal.values()].filter(r => r.v > 0.004).sort((a, b) => b.v - a.v)
      if (!rows.length) return { text: ap ? `We owe no one, as of ${fmtDay(to)}.` : `No one owes us, as of ${fmtDay(to)}.` }
      const total = rows.reduce((s, r) => s + r.v, 0)
      return { text: `${ap ? 'Creditors (we owe)' : 'Debtors (owe us)'}, as of ${fmtDay(to)}:\n${rows.slice(0, 15).map((r, i) => `${i + 1}. ${r.name}: ${money(r.v)}`).join('\n')}${rows.length > 15 ? `\n...and ${rows.length - 15} more` : ''}\nTotal: ${money(total)}` }
    }

    case 'search': {
      const words = (q.text ?? '').toString().trim().slice(0, 60)
      const amount = Number(q.amount) > 0 ? Number(q.amount) : null
      if (!words && !amount) return { text: 'What should I look for? For example: Meta find 45,000, or Meta find PTCL.' }
      const s = { contains: words, mode: 'insensitive' as const }
      const lines = await db.voucherLine.findMany({
        where: {
          voucher: { ...POSTED, ...(isYmd(q.from) || isYmd(q.to) ? { date: range } : {}) },
          AND: [
            ...(amount ? [{ OR: [{ debitPkr: amount }, { creditPkr: amount }] }] : []),
            ...(words ? [{ OR: [{ description: s }, { party: { name: s } }, { account: { accountName: s } }, { voucher: { OR: [{ memo: s }, { voucherNumber: s }, { referenceNumber: s }, { party: { name: s } }] } }] }] : []),
          ],
        },
        include: lineInclude, orderBy: [{ voucher: { date: 'desc' } }, { createdAt: 'desc' }], take: 60,
      })
      const seen = new Set<string>()   // one line per voucher, preferring the side that is not cash or bank
      const picked = [...lines].sort((a, b) => Number(/cash|bank/i.test(a.account.level3)) - Number(/cash|bank/i.test(b.account.level3)))
        .filter(l => !seen.has(l.voucherId) && seen.add(l.voucherId))
        .sort((a, b) => b.voucher.date.getTime() - a.voucher.date.getTime()).slice(0, 10)
      if (!picked.length) return { text: `Nothing found for ${[amount ? money(amount) : null, words ? `"${words}"` : null].filter(Boolean).join(' and ')}.` }
      return { text: `Found ${picked.length}${picked.length === 10 ? ' (latest 10)' : ''}:\n${picked.map((l, i) => `${i + 1}. ${entryText(l, true)}`).join('\n')}` }
    }

    case 'trial_balance': {
      const accs = await db.account.findMany({ where: { isPosting: true }, select: { id: true, accountCode: true, accountName: true }, orderBy: { accountCode: 'asc' } })
      const m = await byAccount(db, { voucher: { ...POSTED, date: { lte: day(to) } } })
      let td = 0, tc = 0
      const body = accs.flatMap(a => {
        const s = m.get(a.id); if (!s) return []
        const v = s.d - s.c
        if (Math.abs(v) < 0.005) return []
        if (v > 0) td += v; else tc += -v
        return [[a.accountCode, a.accountName, v > 0 ? f2(v) : '', v < 0 ? f2(-v) : '']]
      })
      const ok = Math.abs(td - tc) < 0.01
      const pdf = tablePdf('Trial balance', `As of ${fmtDay(to)}`, ['Code', 'Account', 'Debit', 'Credit'], body, ['', 'Total', f2(td), f2(tc)], [2, 3])
      return { text: `Trial balance as of ${fmtDay(to)}: debits ${money(td)}, credits ${money(tc)}${ok ? ', balanced ✓' : ', NOT balanced'}.`, pdf: { data: pdf, fileName: fileName(`Trial balance ${to}`) } }
    }

    case 'pending': {
      const rows = await db.inboxItem.groupBy({ by: ['status'], _count: { _all: true } })
      const c = (s: string) => rows.find(r => r.status === s)?._count._all ?? 0
      const review = c('review') + c('reading')
      return { text: `WhatsApp Inbox: ${review} waiting for review${c('reading') ? ` (${c('reading')} still being read)` : ''}, ${c('draft')} draft${c('draft') === 1 ? '' : 's'} waiting to be posted.` }
    }

    case 'client_outstanding': {
      const name = payeeKey(q.target)
      const clients = await db.company.findMany({ select: { id: true, name: true, lines: { select: { companyName: true } } } })
      const hit = name ? clients.filter(c => [c.name, ...c.lines.map(l => l.companyName)].some(x => { const k = payeeKey(x); return k && (k === name || k.includes(name) || name.includes(k)) })) : clients
      if (name && !hit.length) return { text: `I could not find a client called "${q.target}".` }
      const inv = await db.invoice.findMany({ where: { companyId: { in: hit.map(c => c.id) }, status: { in: BILLABLE } }, select: { companyId: true, totalAmount: true, amountPaid: true, discountTotal: true, status: true } })
      const rows = hit.map(c => {
        const mine = inv.filter(i => i.companyId === c.id)
        return { name: c.name, due: mine.reduce((s, i) => s + n(i.totalAmount) - n(i.amountPaid) - n(i.discountTotal), 0), overdue: mine.filter(i => i.status === 'OVERDUE').length }
      }).filter(r => name || r.due > 0.004).sort((a, b) => b.due - a.due)
      if (!rows.length) return { text: 'No client has an unpaid invoice.' }
      return { text: rows.map(r => `${r.name}: ${usd(r.due)} outstanding${r.overdue ? `, ${r.overdue} overdue invoice${r.overdue === 1 ? '' : 's'}` : ''}`).join('\n') }
    }
  }

  // ── Questions about one account or party ──
  const name = (q.target ?? '').toString().trim()
  if (!name) return { text: HELP }
  const found = await findTarget(db, name, q.targetKind)
  if (!found) return { text: `I could not find an account or party called "${name}".` }
  if ('many' in found) return { text: `Several match "${name}": ${found.many.join(', ')}. Which one?` }
  const t = found

  switch (q.type) {
    case 'balance': {
      if (t.kind === 'account') return { text: `${t.name}: ${money(net(t, await sums(db, linesOf(t, { lte: day(to) }))))} as of ${fmtDay(to)}.` }
      // A party's balance lives on the receivable and payable accounts
      const party: Prisma.VoucherLineWhereInput = { OR: [{ partyId: t.id }, { voucher: { partyId: t.id } }], voucher: { ...POSTED, date: { lte: day(to) } } }
      const [ap, ar] = await Promise.all([
        sums(db, { ...party, account: { level3: 'Accounts Payable' } }),
        sums(db, { ...party, account: { level3: 'Accounts Receivable' } }),
      ])
      const owe = ap.c - ap.d, owed = ar.d - ar.c
      const parts = [
        owe > 0.004 ? `we owe ${money(owe)}` : owe < -0.004 ? `we paid ${money(-owe)} in advance` : null,
        owed > 0.004 ? `owes us ${money(owed)}` : owed < -0.004 ? `has paid us ${money(-owed)} in advance` : null,
      ].filter(Boolean)
      return { text: `${t.name}: ${parts.length ? parts.join(', and ') : 'no balance'} as of ${fmtDay(to)}.` }
    }

    case 'total': {
      const s = await sums(db, linesOf(t, range))
      return { text: `${t.name}, ${period}: ${money(Math.abs(net(t, s)))} (${s.count} ${s.count === 1 ? 'entry' : 'entries'}).` }
    }

    case 'entries': {
      const limit = Math.min(10, Math.max(1, Math.round(Number(q.limit) || 1)))
      const rows = await db.voucherLine.findMany({
        where: linesOf(t, isYmd(q.from) || isYmd(q.to) ? range : { lte: day(to) }),
        include: lineInclude, orderBy: [{ voucher: { date: 'desc' } }, { createdAt: 'desc' }], take: limit,
      })
      if (!rows.length) return { text: `No posted entries for ${t.name}.` }
      const list = rows.map(l => entryText(l, t.kind === 'party'))
      return { text: limit === 1 ? `Last entry of ${t.name}: ${list[0]}.` : `Last ${rows.length} entries of ${t.name}:\n${list.map((x, i) => `${i + 1}. ${x}`).join('\n')}` }
    }

    case 'ledger': {
      const opening = t.kind === 'account' ? net(t, await sums(db, linesOf(t, { lt: day(from) }))) : 0
      const rows = await db.voucherLine.findMany({ where: linesOf(t, range), include: lineInclude, orderBy: [{ voucher: { date: 'asc' } }, { createdAt: 'asc' }], take: 3000 })
      let bal = opening
      const body = rows.map(l => {
        bal += net(t, { d: n(l.debitPkr), c: n(l.creditPkr) })
        return [
          fmtDay(l.voucher.date), l.voucher.voucherNumber,
          short(t.kind === 'party' ? l.account.accountName : l.party?.name ?? l.voucher.party?.name, 40),
          short(l.description || l.voucher.memo),
          n(l.debitPkr) ? f2(n(l.debitPkr)) : '', n(l.creditPkr) ? f2(n(l.creditPkr)) : '', f2(bal),
        ]
      })
      const pdf = tablePdf(`${t.kind === 'party' ? 'Party' : 'Account'} ledger: ${t.name}`, period,
        ['Date', 'Voucher', t.kind === 'party' ? 'Account' : 'Party', 'Description', 'Debit', 'Credit', 'Balance'],
        [['', '', '', 'Opening balance', '', '', f2(opening)], ...body], ['', '', '', 'Closing balance', '', '', f2(bal)], [4, 5, 6])
      return { text: `${t.name} ledger, ${period}: ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}, closing ${money(bal)}.`, pdf: { data: pdf, fileName: fileName(`${t.name} ledger ${from} to ${to}`) } }
    }
  }
  return { text: HELP }
}

/** One branded table report, landscape A4: navy heading, data rows with no fill (user, 2026-12-24). */
function tablePdf(title: string, subtitle: string, head: string[], body: any[][], foot: any[] | null, rightCols: number[]) {
  const doc = new jsPDF({ orientation: head.length > 4 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' })
  const w = doc.internal.pageSize.getWidth()
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(19, 46, 87)
  doc.text('META VOICE', 14, 16)
  doc.setFontSize(12); doc.text(title, 14, 24)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(90, 90, 90)
  doc.text(subtitle, 14, 30)
  doc.text(`Generated ${fmtDay(today())} from posted vouchers (PKR)`, w - 14, 16, { align: 'right' })
  autoTable(doc, {
    startY: 35, head: [head], body, ...(foot ? { foot: [foot] } : {}),
    theme: 'grid', styles: { fontSize: 8.5, cellPadding: 1.8, lineColor: [221, 228, 234], lineWidth: 0.1 },
    headStyles: { fillColor: [19, 46, 87], textColor: [255, 255, 255], halign: 'center' },
    footStyles: { fillColor: [30, 132, 150], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: Object.fromEntries(rightCols.map(i => [i, { halign: 'right' as const }])),
    didDrawPage: () => {
      doc.setFontSize(8); doc.setTextColor(150, 150, 150)
      doc.text(`${title} · page ${doc.getNumberOfPages()}`, w / 2, doc.internal.pageSize.getHeight() - 6, { align: 'center' })
    },
  })
  return Buffer.from(doc.output('arraybuffer'))
}
