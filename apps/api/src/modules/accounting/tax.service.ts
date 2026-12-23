import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, POSTED, SYSTEM_ACCOUNTS, toPkr } from './accounting.service'
import { V, fail } from '../../common/utils/validate'
import { fmtDateOnly, dateOnly } from '../../common/utils/time'
import { TAX_KINDS, TaxKind, SIGNS, signed, isWht } from './tax'

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
type SysKey = keyof typeof SYSTEM_ACCOUNTS

/**
 * Starting codes for Pakistan, made the first time the list opens. Every rate can be changed until a code is
 * used; after that a new rate is a new code (old entries keep the tax they were saved with).
 */
const DEFAULTS: [string, TaxKind, number, string | null, SysKey][] = [
  ['GST 18% on sales', 'sales', 18, null, 'outputTax'],
  ['GST 18% on purchases', 'purchase', 18, null, 'inputTax'],
  ['Sindh sales tax on services 15%', 'sales', 15, null, 'outputTax'],
  ['Punjab sales tax on services 16%', 'sales', 16, null, 'outputTax'],
  ['WHT on goods 153(1)(a)', 'wht_deducted', 5, '153(1)(a)', 'whtPayable'],
  ['WHT on services 153(1)(b)', 'wht_deducted', 9, '153(1)(b)', 'whtPayable'],
  ['WHT deducted by customers 153(1)(b)', 'wht_suffered', 9, '153(1)(b)', 'advanceTax'],
]

@Injectable()
export class TaxService {
  constructor(private prisma: PrismaService, private acc: AccountingService) {}

  // ══ Codes ════════════════════════════════════════════════════════════════════

  async codes() {
    if (!(await this.prisma.taxCode.count())) await this.seed()
    const [list, used] = await Promise.all([
      this.prisma.taxCode.findMany({ include: { account: { select: { id: true, accountName: true, accountCode: true } } }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
      this.prisma.voucherLine.groupBy({ by: ['taxCodeId'], where: { taxCodeId: { not: null } }, _count: { _all: true } }),
    ])
    return list.map(c => ({ ...c, rate: n(c.rate), used: used.find(u => u.taxCodeId === c.id)?._count._all ?? 0 }))
  }

  private async seed() {
    const accounts: Partial<Record<SysKey, string>> = {}
    for (const k of new Set(DEFAULTS.map(d => d[4]))) accounts[k] = (await this.acc.systemAccount(k)).id
    // shortcut: two first opens at the same moment could each add a tax account; names are unique, so the codes cannot double
    await this.prisma.taxCode.createMany({
      data: DEFAULTS.map(([name, kind, rate, section, acc]) => ({ name, kind, rate, section, accountId: accounts[acc]! })),
      skipDuplicates: true,
    })
  }

  private async readCode(b: Record<string, any>) {
    const name = V.str(b.name, 'Name', { required: true, max: 80 })!
    const kind = V.oneOf(b.kind, 'Kind', TAX_KINDS, { required: true })!
    const rate = V.num(b.rate, 'Rate', { required: true, min: 0 })!
    if (rate > 100) fail('The rate is a percentage, at most 100.')
    const accountId = V.str(b.accountId, 'Account', { required: true })!
    const account = await this.prisma.account.findUnique({ where: { id: accountId } })
    if (!account || !account.isPosting) fail('Choose an account that takes entries.')
    if (!['asset', 'liability'].includes(account!.accountType)) fail('Tax is held on the balance sheet. Choose an asset or liability account.')
    return { name, kind, rate: r2(rate * 10000) / 10000, accountId, section: isWht(kind) ? V.str(b.section, 'Section', { max: 30 }) ?? null : null, isActive: V.bool(b.isActive) ?? true }
  }

  async codeSave(id: string | null, b: Record<string, any>) {
    const data = await this.readCode(b)
    if (await this.prisma.taxCode.findFirst({ where: { name: { equals: data.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) } })) fail(`A tax code named ${data.name} already exists.`)
    if (!id) return this.prisma.taxCode.create({ data })
    const cur = await this.prisma.taxCode.findUnique({ where: { id } })
    if (!cur) throw new NotFoundException('Tax code not found.')
    const changed = n(cur.rate) !== data.rate || cur.kind !== data.kind || cur.accountId !== data.accountId
    // Closed months never change: entries keep the tax they were saved with, so a used code keeps its rate, kind and account
    if (changed && (await this.prisma.voucherLine.count({ where: { taxCodeId: id } }))) {
      fail(`${cur.name} is on entries already, so its rate, kind and account stay. Add a new code and switch this one off.`)
    }
    return this.prisma.taxCode.update({ where: { id }, data })
  }

  async codeDelete(id: string) {
    const cur = await this.prisma.taxCode.findUnique({ where: { id } })
    if (!cur) throw new NotFoundException('Tax code not found.')
    if (await this.prisma.voucherLine.count({ where: { taxCodeId: id } })) fail(`${cur.name} is on entries. Switch it off instead.`)
    await this.prisma.taxCode.delete({ where: { id } })
    return { ok: true }
  }

  // ══ Reports ══════════════════════════════════════════════════════════════════

  private range(q: Record<string, string | undefined>) {
    const from = V.date(q.from, 'From', { required: true })!
    const to = V.date(q.to, 'To', { required: true })!
    if (from > to) fail('From must be on or before To.')
    return { from, to, date: { gte: dateOnly(from), lte: dateOnly(to) } }
  }

  /**
   * Sales tax summary and withholding totals: per code the taxed amount and the tax, from the posted lines
   * (reversals included, so they net). Output less input is what is payable for the period.
   */
  async summary(q: Record<string, string | undefined>) {
    const { from, to, date } = this.range(q)
    const [codes, groups] = await Promise.all([
      this.prisma.taxCode.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
      this.prisma.voucherLine.groupBy({ by: ['taxCodeId', 'isTax'], where: { taxCodeId: { not: null }, voucher: { ...POSTED, date } }, _sum: { debitPkr: true, creditPkr: true } }),
    ])
    const rows = codes.map(c => {
      const s = SIGNS[c.kind as TaxKind]
      const pick = (isTax: boolean) => groups.find(g => g.taxCodeId === c.id && g.isTax === isTax)?._sum
      const b = pick(false), t = pick(true)
      return { id: c.id, name: c.name, kind: c.kind, rate: n(c.rate), section: c.section, base: signed(s.base, n(b?.debitPkr), n(b?.creditPkr)), tax: signed(s.tax, n(t?.debitPkr), n(t?.creditPkr)) }
    }).filter(r => r.base || r.tax)
    const total = (k: string) => r2(rows.filter(r => r.kind === k).reduce((s, r) => s + r.tax, 0))
    const output = total('sales'), input = total('purchase')
    return { from, to, rows, output, input, payable: r2(output - input), whtDeducted: total('wht_deducted'), whtSuffered: total('wht_suffered') }
  }

  /** Every taxed line in the period: the entry, the customer or vendor, the taxed amount and its tax, in rupees. */
  async detail(q: Record<string, string | undefined>) {
    const { from, to, date } = this.range(q)
    const kind = V.oneOf(q.kind, 'Kind', TAX_KINDS) ?? null
    const codeId = V.str(q.codeId, 'Tax code') ?? null
    const lines = await this.prisma.voucherLine.findMany({
      where: { isTax: false, taxCodeId: codeId ?? { not: null }, ...(kind ? { taxCode: { kind } } : {}), voucher: { ...POSTED, date } },
      include: {
        taxCode: { select: { id: true, name: true, kind: true, rate: true, section: true } },
        party: { select: { id: true, name: true, taxNumber: true } },
        voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, exchangeRate: true, status: true, party: { select: { id: true, name: true, taxNumber: true } } } },
      },
      orderBy: [{ voucher: { date: 'asc' } }, { voucher: { voucherNumber: 'asc' } }],
      take: 20000,
    })
    return lines.map(l => {
      const s = SIGNS[l.taxCode!.kind as TaxKind]
      const base = signed(s.base, n(l.debitPkr), n(l.creditPkr))
      // The tax line was converted from the same amount at the same rate, so this is its rupee figure
      const tax = r2(Math.sign(base || 1) * toPkr(Math.abs(n(l.taxAmount)), n(l.voucher.exchangeRate)))
      const party = l.voucher.party ?? l.party
      return {
        id: l.id, date: fmtDateOnly(l.voucher.date), voucherId: l.voucher.id, number: l.voucher.voucherNumber, type: l.voucher.voucherType,
        reversed: l.voucher.status === 'reversed', party: party?.name ?? null, ntn: party?.taxNumber ?? null,
        code: l.taxCode!.name, codeId: l.taxCode!.id, kind: l.taxCode!.kind, section: l.taxCode!.section, rate: n(l.taxCode!.rate),
        description: l.description, base, tax,
      }
    })
  }

  /** A withholding certificate for one payment: who was paid, under which section, the amount and the tax taken. */
  async certificate(voucherId: string) {
    const v = await this.prisma.voucher.findUnique({
      where: { id: voucherId },
      include: { party: true, lines: { where: { isTax: false, taxCode: { kind: { in: ['wht_deducted', 'wht_suffered'] } } }, include: { taxCode: true } } },
    })
    if (!v) throw new NotFoundException('Entry not found.')
    if (!v.lines.length) fail(`${v.voucherNumber} has no tax withheld.`)
    const company = await this.acc.fa.settings()
    return {
      number: v.voucherNumber, date: fmtDateOnly(v.date), currency: v.currency, status: v.status,
      company: { name: company.companyName, ntn: company.ntn, address: company.address },
      party: v.party ? { name: v.party.name, ntn: v.party.taxNumber, address: v.party.address } : null,
      // In the payment's own currency: the amount the tax was taken on, and the tax
      rows: v.lines.map(l => ({
        code: l.taxCode!.name, kind: l.taxCode!.kind, section: l.taxCode!.section, rate: n(l.taxCode!.rate),
        base: r2(v.currency === 'PKR' ? n(l.debitPkr) + n(l.creditPkr) : n(l.foreignDebit) + n(l.foreignCredit)), tax: Math.abs(n(l.taxAmount)),
      })),
    }
  }
}
