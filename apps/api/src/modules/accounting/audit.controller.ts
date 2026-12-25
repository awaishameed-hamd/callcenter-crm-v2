import { Controller, Get, NotFoundException, Param, Query, UseGuards } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { AccountantGuard } from './accounting.controller'
import { PrismaService } from '../prisma/prisma.service'
import { V, pageArgs, toPage } from '../../common/utils/validate'
import { AREAS, ENTITIES, amountOf, entryOf, fieldsOf, idsIn, lineChanges, many, money, monthName, summaryOf, titleOf, type Names, type Row } from './audit-words'

/**
 * The audit trail (user, 2026-12-23; redesigned 2026-12-25): rows written by database triggers on every change to the books
 * (migration 20261223180000_controls). Read only: there is no way to edit or delete them from the app.
 * One save (a database transaction) is one line of the list, named after its main record; opening it shows all of them.
 */
const PER = 100
type Size = { txid: bigint; entity: string; action: string; entry: string | null; n: bigint | number; debit: Prisma.Decimal | number | null }
// The record a save is named after: a payroll step before the entry it posts, an entry added or deleted before the ones it only touches
const RANK = Prisma.sql`CASE
  WHEN entity IN ('payroll_runs', 'payroll_settlements', 'payroll_payments', 'payroll_loans', 'payroll_loan_repayments', 'bank_reconciliations') THEN 0
  WHEN entity = 'vouchers' AND action <> 'update' THEN 1
  WHEN entity = 'vouchers' THEN 2
  WHEN entity IN ('voucher_applications', 'voucher_lines', 'payroll_lines', 'tax_code_rates') THEN 4
  ELSE 3 END`
// Lines written without the entry itself changing are an edit of that entry, though each line is deleted and added again
const DID = Prisma.sql`CASE WHEN a.entity = 'voucher_lines' THEN 'update' ELSE a.action END`

@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  /** Who did what, newest first, with how many saves added, changed and deleted something */
  @Get('audit')
  async list(@Query() q: Record<string, any>) {
    const from = V.date(q.from, 'From'), to = V.date(q.to, 'To')
    const area = V.oneOf(q.area, 'Area', Object.keys(AREAS))
    const action = V.oneOf(q.action, 'Action', ['insert', 'update', 'delete'] as const)
    const user = V.str(q.userId, 'User'), search = V.str(q.search, 'Search', { max: 100 })
    const when = Prisma.sql`TRUE
      ${from ? Prisma.sql`AND at >= ${from}::date::timestamp AT TIME ZONE 'Asia/Karachi'` : Prisma.empty}
      ${to ? Prisma.sql`AND at < (${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Karachi'` : Prisma.empty}`
    const main = Prisma.sql`SELECT DISTINCT ON (txid) id FROM audit_log WHERE ${when}
      ${user === 'system' ? Prisma.sql`AND user_id IS NULL` : user ? Prisma.sql`AND user_id = ${user}` : Prisma.empty}
      ${area ? Prisma.sql`AND txid IN (SELECT txid FROM audit_log WHERE ${when} AND entity = ANY(${AREAS[area].entities}))` : Prisma.empty}
      ${search ? Prisma.sql`AND txid IN (${this.found(when, search)})` : Prisma.empty}
      ORDER BY txid, ${RANK}, id`
    const { skip, page } = pageArgs(q.page, PER)
    const [counted, mains] = await Promise.all([
      this.prisma.$queryRaw<{ action: string; n: bigint }[]>`WITH m AS (${main}) SELECT ${DID} AS action, count(*) AS n FROM m JOIN audit_log a USING (id) GROUP BY 1`,
      this.prisma.$queryRaw<Row[]>`WITH m AS (${main}) SELECT a.* FROM m JOIN audit_log a USING (id) ${action ? Prisma.sql`WHERE ${DID} = ${action}` : Prisma.empty} ORDER BY a.id DESC LIMIT ${PER} OFFSET ${skip}`,
    ])
    const counts = { insert: 0, update: 0, delete: 0 } as Record<string, number>
    for (const c of counted) counts[c.action] = Number(c.n)
    // How many records of each kind a save holds, what an entry's debits add up to, and the first few of them to name it by
    const txids = Prisma.join(mains.length ? mains.map(m => m.txid) : [0])
    const [sizes, first] = await Promise.all([
      this.prisma.$queryRaw<Size[]>`SELECT txid, entity, action, CASE WHEN entity = 'voucher_lines' THEN group_id END AS entry, count(*) AS n, sum((coalesce(after, before)->>'debitPkr')::numeric) AS debit FROM audit_log WHERE txid IN (${txids}) GROUP BY 1, 2, 3, 4`,
      this.prisma.$queryRaw<Row[]>`SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY txid, entity, action, CASE WHEN entity = 'voucher_lines' THEN group_id END ORDER BY id) AS nth FROM audit_log WHERE txid IN (${txids})) x WHERE nth <= 3 ORDER BY id`,
    ])
    const [names, people] = await Promise.all([this.names([...mains, ...first]), this.people(mains)])
    const data = mains.map(m => this.head(m, names, people, sizes.filter(s => s.txid === m.txid), first.filter(r => r.txid === m.txid)))
    return { ...toPage(data, action ? counts[action] : counts.insert + counts.update + counts.delete, page, PER), counts }
  }

  /** What the filters offer: the areas, and the people who appear in the trail */
  @Get('audit/filters')
  async filters() {
    const ids = (await this.prisma.$queryRaw<{ user_id: string }[]>`SELECT DISTINCT user_id FROM audit_log WHERE user_id IS NOT NULL`).map(r => r.user_id)
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })
    return { areas: Object.entries(AREAS).map(([value, a]) => ({ value, label: a.label })), users: users.sort((a, b) => a.displayName.localeCompare(b.displayName)) }
  }

  /** One save in full */
  @Get('audit/:txid')
  async one(@Param('txid') txid: string) {
    const rows = /^\d{1,18}$/.test(txid) ? await this.prisma.$queryRaw<Row[]>`SELECT * FROM audit_log WHERE txid = ${BigInt(txid)} ORDER BY ${RANK}, id` : []
    if (!rows.length) throw new NotFoundException('That change is not in the audit trail.')
    return (await this.saves(rows))[0]
  }

  /** One entry's whole life, newest first: the entry, its lines, and the payments or deposits applied to it */
  @Get('vouchers/:id/history')
  async history(@Param('id') id: string) {
    return this.saves(await this.prisma.$queryRaw<Row[]>`SELECT * FROM audit_log WHERE (entity = 'vouchers' AND entity_id = ${id}) OR group_id = ${id} ORDER BY txid DESC, ${RANK}, id`)
  }

  /** The saves a search finds: a number, name, memo or reference in any record they touched, the party or employee it is for, or an amount */
  private found(when: Prisma.Sql, search: string) {
    const amount = Number(search.replace(/,/g, '')), text = ['voucherNumber', 'referenceNumber', 'memo', 'name', 'accountName', 'accountCode', 'description', 'title', 'code', 'note', 'cprNo']
    const o = Prisma.sql`coalesce(after, before)`
    return Prisma.sql`SELECT txid FROM audit_log WHERE ${when} AND (
      position(lower(${search}) in lower(concat_ws(' ', ${Prisma.join(text.map(k => Prisma.sql`${o}->>${k}`))}))) > 0
      OR ${o}->>'partyId' IN (SELECT id FROM accounting_parties WHERE position(lower(${search}) in lower(name)) > 0)
      ${search.trim() && Number.isFinite(amount) ? Prisma.sql`OR ${String(amount)}::numeric IN (abs((${o}->>'total')::numeric), abs((${o}->>'amount')::numeric), (${o}->>'net')::numeric)` : Prisma.empty})`
  }

  private head(m: Row, names: Names, people: Names, sizes: Size[], rows: Row[]) {
    const alike = Number(sizes.find(s => s.entity === m.entity && s.action === m.action)?.n ?? 1), { kind, name } = titleOf(m, names)
    const save = { txid: String(m.txid), at: m.at, userId: m.user_id, user: m.user_id ? people.get(m.user_id) ?? 'Former user' : 'System', action: m.action, kind }
    const some = (list: Row[], of: number) => { const n = [...new Set(list.slice(0, 3).map(r => titleOf(r, names).name).filter(Boolean))]; return n.join(', ') + (n.length && of > 3 ? ` and ${of - 3} more` : '') }
    if (m.entity === 'voucher_lines') {
      const now = ['insert', 'update', 'delete'].flatMap(a => sizes.filter(s => s.entry === m.group_id && s.action === a))[0], entry = entryOf(names.get(m.group_id ?? ''))
      return { ...save, ...entry, action: 'update', summary: `Lines: ${some(rows.filter(r => r.entity === 'voucher_lines' && r.group_id === m.group_id && r.action === now?.action), Number(now?.n ?? 0))}`, amount: Number(now?.debit) ? money(now!.debit) : '' }
    }
    // 87 tax codes added at once are "87 tax codes", with the first few by name
    if (alike > 1 && m.entity !== 'vouchers') return { ...save, name: many(m.entity, alike), summary: some(rows.filter(r => r.entity === m.entity && r.action === m.action), alike), amount: '' }
    // An edit deletes an entry's lines and writes them again, so its lines are the new ones
    const lines = sizes.find(s => s.entry === m.entity_id && s.action === (m.action === 'delete' ? 'delete' : 'insert'))
    const accounts = lines ? some(rows.filter(r => r.entity === 'voucher_lines' && r.group_id === m.entity_id && r.action === lines.action), Number(lines.n)) : ''
    return {
      ...save, name, amount: amountOf(m) || (lines && Number(lines.debit) ? money(lines.debit) : ''),
      summary: summaryOf(m, fieldsOf(m, names, sizes.some(s => s.entry === m.entity_id)), name) || (m.action !== 'update' ? accounts : accounts ? `Lines: ${accounts}` : 'Saved again, nothing different'),
    }
  }

  /** Rows, already in order, as whole saves: the head, every record in words, and the lines of each entry before and after */
  private async saves(rows: Row[]) {
    const [names, people] = await Promise.all([this.names(rows), this.people(rows)])
    const groups = new Map<string, Row[]>()
    for (const r of rows) groups.set(String(r.txid), [...(groups.get(String(r.txid)) ?? []), r])
    const kept = new Set((await this.prisma.voucher.findMany({ where: { id: { in: rows.filter(r => r.entity === 'vouchers').map(r => r.entity_id) }, voucherType: { notIn: ['QT', 'PO', 'RT'] } }, select: { id: true } })).map(v => v.id))   // still there, and on the ledger: quotes, orders and templates open elsewhere
    return [...groups.values()].map(list => {
      const lineRows = list.filter(r => r.entity === 'voucher_lines'), others = list.filter(r => r.entity !== 'voucher_lines' || r.action === 'update')   // a line changed in place can differ in more than its amount
      const has = (id: string) => lineRows.some(l => l.group_id === id)
      return {
        ...this.head(list[0], names, people, this.count(list), list),
        records: others.map(r => {
          const fields = fieldsOf(r, names, has(r.entity_id))
          return { id: String(r.id), entity: r.entity, entityId: r.entity_id, action: r.action, ...titleOf(r, names), amount: amountOf(r), summary: summaryOf(r, fields, titleOf(r, names).name), fields, open: kept.has(r.entity_id) }
        }),
        entries: [...new Set(lineRows.map(l => l.group_id ?? ''))].map(id => ({ id, number: names.get(id) ?? '', lines: lineChanges(lineRows.filter(l => l.group_id === id), names) })),
      }
    })
  }

  /** The same count the list asks the database for, over rows already read */
  private count(rows: Row[]): Size[] {
    const out = new Map<string, Size>()
    for (const r of rows) {
      const entry = r.entity === 'voucher_lines' ? r.group_id : null, key = [r.entity, r.action, entry].join(), s = out.get(key) ?? { txid: r.txid, entity: r.entity, action: r.action, entry, n: 0, debit: 0 }
      out.set(key, { ...s, n: Number(s.n) + 1, debit: Number(s.debit) + Number((r.after ?? r.before)?.debitPkr ?? 0) })
    }
    return [...out.values()]
  }

  private async people(rows: Row[]): Promise<Names> {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.user_id).filter(Boolean) as string[])] } }, select: { id: true, displayName: true } })
    return new Map(users.map(u => [u.id, u.displayName]))
  }

  /** What every id in these rows is called; a record deleted since takes its name from the trail itself */
  private async names(rows: Row[]): Promise<Names> {
    const ids = [...new Set(rows.flatMap(r => [...idsIn(r), ...(r.entity === 'voucher_lines' && r.group_id ? [r.group_id] : [])]))], names: Names = new Map()
    if (!ids.length) return names
    const where = { id: { in: ids } }, p = this.prisma, named = { where, select: { id: true, name: true } }
    const [users, accounts, vouchers, runs, loans, ...rest] = await Promise.all([
      p.user.findMany({ where, select: { id: true, displayName: true } }), p.account.findMany({ where, select: { id: true, accountName: true } }),
      p.voucher.findMany({ where, select: { id: true, voucherNumber: true } }), p.payrollRun.findMany({ where, select: { id: true, month: true } }),
      p.payrollLoan.findMany({ where, select: { id: true, user: { select: { displayName: true } } } }),
      p.accountingParty.findMany(named), p.payrollItem.findMany(named), p.taxCode.findMany(named), p.fixedAsset.findMany(named), p.bankRule.findMany(named),
      p.project.findMany(named), p.location.findMany(named), p.costCentre.findMany(named), p.serviceItem.findMany(named),
    ])
    for (const u of users) names.set(u.id, u.displayName)
    for (const a of accounts) names.set(a.id, a.accountName)
    for (const v of vouchers) names.set(v.id, v.voucherNumber)
    for (const r of runs) names.set(r.id, monthName(r.month))
    for (const l of loans) names.set(l.id, l.user.displayName)
    for (const x of rest.flat()) names.set(x.id, x.name)
    const gone = ids.filter(id => !names.has(id))
    if (gone.length) {
      const last = await p.$queryRaw<Row[]>`SELECT DISTINCT ON (entity_id) * FROM audit_log WHERE entity = ANY(${ENTITIES}) AND entity_id = ANY(${gone}) ORDER BY entity_id, id DESC`
      for (const r of last) { const { kind, name } = titleOf(r, names); names.set(r.entity_id, name || kind) }
    }
    return names
  }
}
