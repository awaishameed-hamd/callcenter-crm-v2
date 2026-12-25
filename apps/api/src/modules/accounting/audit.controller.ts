import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { AccountantGuard } from './accounting.controller'
import { PrismaService } from '../prisma/prisma.service'
import { V, pageArgs, toPage } from '../../common/utils/validate'
import { ENCRYPTED_FIELDS } from '../../common/crypto/prisma-encryption'

/**
 * The audit trail (user, 2026-12-23): rows written by database triggers on every change to the books
 * (migration 20261223180000_controls). Read only: there is no way to edit or delete them from the app.
 */
type Row = { id: bigint; at: Date; user_id: string | null; txid: bigint; entity: string; entity_id: string; group_id: string | null; action: string; before: any; after: any }

const ENTITIES = ['vouchers', 'voucher_lines', 'voucher_applications', 'accounts', 'accounting_parties', 'exchange_rates', 'fixed_assets', 'fixed_asset_classes', 'payroll_items', 'payroll_runs', 'payroll_lines', 'payroll_payments', 'payroll_loans', 'payroll_loan_repayments', 'payroll_settlements', 'app_settings', 'bank_reconciliations', 'bank_transactions', 'bank_rules', 'tax_codes', 'tax_code_rates', 'tax_deposits', 'fbr_invoices'] as const
const HIDDEN = new Set(['updatedAt', 'createdAt', 'id', ...ENCRYPTED_FIELDS.AccountingParty ?? [], ...ENCRYPTED_FIELDS.FbrInvoice])   // noise, or stored encrypted: shown as "changed" only
const PER = 100

/** Field by field what changed; settings rows hold JSON text, so their keys are compared instead */
function changes(r: Row) {
  const parse = (o: any) => (r.entity === 'app_settings' && o?.value ? (() => { try { return JSON.parse(o.value) } catch { return o } })() : o ?? {})
  const b = parse(r.before), a = parse(r.after)
  const out: { field: string; before: unknown; after: unknown }[] = []
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (HIDDEN.has(k) && !ENCRYPTED_FIELDS.AccountingParty?.includes(k)) continue
    const x = b[k] ?? null, y = a[k] ?? null
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    if (r.action === 'insert' && y === null) continue
    if (r.action === 'delete' && x === null) continue
    const secret = r.entity === 'accounting_parties' && ENCRYPTED_FIELDS.AccountingParty?.includes(k)
    out.push({ field: k, before: secret ? (x == null ? null : 'hidden') : x, after: secret ? (y == null ? null : 'hidden') : y })
  }
  return out
}

@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  /** Who did what, one database transaction per group, newest first */
  @Get('audit')
  async list(@Query() q: Record<string, any>) {
    const from = V.date(q.from, 'From'), to = V.date(q.to, 'To')
    const entity = V.oneOf(q.entity, 'Record', ENTITIES)
    const action = V.oneOf(q.action, 'Action', ['insert', 'update', 'delete'] as const)
    const user = V.str(q.userId, 'User')
    const where = Prisma.sql`WHERE TRUE
      ${from ? Prisma.sql`AND at >= ${from}::date::timestamp AT TIME ZONE 'Asia/Karachi'` : Prisma.empty}
      ${to ? Prisma.sql`AND at < (${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Karachi'` : Prisma.empty}
      ${entity ? Prisma.sql`AND entity = ${entity}` : Prisma.empty}
      ${action ? Prisma.sql`AND action = ${action}` : Prisma.empty}
      ${user === 'system' ? Prisma.sql`AND user_id IS NULL` : user ? Prisma.sql`AND user_id = ${user}` : Prisma.empty}`
    const { skip, page } = pageArgs(q.page, PER)
    const [count] = await this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(DISTINCT txid) AS n FROM audit_log ${where}`
    const txids = await this.prisma.$queryRaw<{ txid: bigint }[]>`SELECT txid FROM audit_log ${where} GROUP BY txid ORDER BY max(id) DESC LIMIT ${PER} OFFSET ${skip}`
    const rows = txids.length
      ? await this.prisma.$queryRaw<Row[]>`SELECT * FROM audit_log WHERE txid IN (${Prisma.join(txids.map(t => t.txid))}) ORDER BY id`
      : []
    return toPage(await this.groups(rows, txids.map(t => t.txid)), Number(count?.n ?? 0), page, PER)
  }

  /** One entry's whole life: the entry, its lines, and the payments or deposits applied to it */
  @Get('vouchers/:id/history')
  async history(@Param('id') id: string) {
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT * FROM audit_log WHERE (entity = 'vouchers' AND entity_id = ${id}) OR group_id = ${id} ORDER BY id`
    const order = [...new Set(rows.map(r => r.txid))].reverse()
    return this.groups(rows, order)
  }

  /** The people who appear in the trail, for the filter */
  @Get('audit/users')
  async users() {
    const ids = (await this.prisma.$queryRaw<{ user_id: string }[]>`SELECT DISTINCT user_id FROM audit_log WHERE user_id IS NOT NULL`).map(r => r.user_id)
    return this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, userCode: true, role: true, managerType: true } })
  }

  private async groups(rows: Row[], order: bigint[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.user_id).filter(Boolean) as string[])] } }, select: { id: true, displayName: true } })
    const name = new Map(users.map(u => [u.id, u.displayName]))
    // The entries each group touched, with their number (taken from the trail itself, so deleted ones show too)
    const byTx = new Map<string, Row[]>()
    for (const r of rows) byTx.set(String(r.txid), [...(byTx.get(String(r.txid)) ?? []), r])
    return order.map(t => {
      const list = byTx.get(String(t)) ?? []
      const vouchers = new Map<string, string | null>()
      for (const r of list) {
        if (r.entity === 'vouchers') vouchers.set(r.entity_id, (r.after ?? r.before)?.voucherNumber ?? null)
        else if (r.entity === 'voucher_lines' && r.group_id && !vouchers.has(r.group_id)) vouchers.set(r.group_id, null)
      }
      return {
        txid: String(t), at: list[list.length - 1]?.at ?? null,
        userId: list[0]?.user_id ?? null, user: list[0]?.user_id ? name.get(list[0].user_id) ?? 'Former user' : 'System',
        vouchers: [...vouchers].map(([id, voucherNumber]) => ({ id, voucherNumber })),
        rows: list.map(r => ({ id: String(r.id), at: r.at, entity: r.entity, entityId: r.entity_id, groupId: r.group_id, action: r.action, label: label(r), changes: changes(r) })),
      }
    })
  }
}

/** A short name for the record: entry number, account code and name, party name, setting key */
function label(r: Row) {
  const o = r.after ?? r.before ?? {}
  switch (r.entity) {
    case 'vouchers': return o.voucherNumber ?? o.formType ?? ''
    case 'voucher_lines': return o.description ?? ''
    case 'accounts': return o.accountName ?? ''
    case 'accounting_parties': case 'fixed_asset_classes': case 'payroll_items': return o.name ?? ''
    case 'fixed_assets': return o.code ?? o.name ?? ''
    case 'exchange_rates': return o.currency ?? ''
    case 'bank_reconciliations': return o.statementDate ? `Statement ${String(o.statementDate).slice(0, 10)}` : ''
    case 'bank_transactions': return o.description ?? ''
    case 'bank_rules': return o.name ?? ''
    case 'tax_codes': return o.name ?? ''
    case 'tax_code_rates': return `From ${String(o.from ?? '').slice(0, 10)}`
    case 'tax_deposits': return o.title ?? ''
    case 'fbr_invoices': return o.fbrNumber ?? o.status ?? ''
    case 'payroll_loans': case 'payroll_loan_repayments': return `PKR ${Number(o.amount ?? 0).toLocaleString('en-US')}`
    case 'payroll_settlements': return `Last day ${String(o.lastDay ?? '').slice(0, 10)}`
    case 'app_settings': return String(o.key ?? '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())   // "Accounting settings", never the raw key
    default: return ''
  }
}
