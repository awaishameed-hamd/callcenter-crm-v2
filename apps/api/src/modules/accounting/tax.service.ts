import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, POSTED, SYSTEM_ACCOUNTS, toPkr } from './accounting.service'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, fmtDateOnly, dateOnly, todayIn } from '../../common/utils/time'
import { TAX_KINDS, TaxKind, SIGNS, signed, isWht, rateFor } from './tax'
import { toSection } from './withholding'
import { CARD_FROM, WHT_CARD } from './wht-card'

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
  ['Export of services, PSEB registered', 'wht_suffered', 0.25, '154A', 'advanceTax'],
  ['Export of services', 'wht_suffered', 1, '154A', 'advanceTax'],
  ['IT services, deducted by a customer', 'wht_suffered', 4, '153(1)(b)', 'advanceTax'],
  ['Other services, deducted by a customer', 'wht_suffered', 14, '153(1)(b)', 'advanceTax'],
]

@Injectable()
export class TaxService {
  constructor(private prisma: PrismaService, private acc: AccountingService) {}

  // ══ Codes ════════════════════════════════════════════════════════════════════

  async codes() {
    if (!(await this.prisma.taxCode.count())) await this.seed()
    if (!(await this.prisma.taxCode.count({ where: { sort: { gt: 0 } } }))) await this.seedCard()
    const [list, used, held] = await Promise.all([
      this.prisma.taxCode.findMany({ include: { account: { select: { id: true, accountName: true, accountCode: true } }, rates: { orderBy: { from: 'desc' } } }, orderBy: [{ kind: 'asc' }, { sort: 'asc' }, { name: 'asc' }] }),
      this.prisma.voucherLine.groupBy({ by: ['taxCodeId'], where: { taxCodeId: { not: null } }, _count: { _all: true } }),
      this.prisma.withholding.groupBy({ by: ['taxCodeId'], _count: { _all: true } }),
    ])
    const today = todayIn(PKT_TZ)
    return list.map(c => {
      const s = toSection(c)
      return {
        ...c, rate: n(c.rate), floor: s.floor, endsOn: s.endsOn, ended: !!s.endsOn && s.endsOn < today,
        rates: s.rates.map((r, i) => ({ ...r, id: c.rates[i].id })), now: rateFor(s.rates, today) ?? null,
        used: Math.max(used.find(u => u.taxCodeId === c.id)?._count._all ?? 0, held.find(u => u.taxCodeId === c.id)?._count._all ?? 0),
      }
    })
  }

  /** The firm's withholding card, once: until a section from it exists. */
  private async seedCard() {
    const accountId = (await this.acc.systemAccount('whtPayable')).id
    await this.prisma.$transaction(async tx => {
      await tx.taxCode.createMany({
        data: WHT_CARD.map(({ rate: _r, ...c }, i) => ({ ...c, kind: 'wht_deducted', rate: 0, accountId, sort: i + 1, hints: c.hints || null })),
        skipDuplicates: true,
      })
      const made = await tx.taxCode.findMany({ where: { sort: { gt: 0 } }, select: { id: true, name: true } })
      await tx.taxCodeRate.createMany({
        data: WHT_CARD.flatMap(c => { const m = made.find(x => x.name === c.name); return m ? [{ taxCodeId: m.id, from: dateOnly(CARD_FROM), ...c.rate, slabs: (c.rate.slabs ?? undefined) as any }] : [] }),
        skipDuplicates: true,
      })
    })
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
    const section = kind === 'wht_deducted'
    const rate = section ? 0 : V.num(b.rate, 'Rate', { required: true, min: 0 })!   // a section's rates are kept by date
    if (rate > 100) fail('The rate is a percentage, at most 100.')
    const accountId = V.str(b.accountId, 'Account', { required: true })!
    const account = await this.prisma.account.findUnique({ where: { id: accountId } })
    if (!account || !account.isPosting) fail('Choose an account that takes entries.')
    if (!['asset', 'liability'].includes(account!.accountType)) fail('Tax is held on the balance sheet. Choose an asset or liability account.')
    return { name, kind, rate: r2(rate * 10000) / 10000, accountId, section: isWht(kind) ? V.str(b.section, 'Section', { max: 30 }) ?? null : null, isActive: V.bool(b.isActive) ?? true,
      ...(section ? {
        levy: V.oneOf(b.levy, 'Tax', ['income', 'sales'] as const) ?? 'income', authority: V.str(b.authority, 'Paid to', { max: 20 }) ?? 'FBR',
        basis: V.oneOf(b.basis, 'Worked out on', ['amount', 'sales_tax', 'rent'] as const) ?? 'amount', floor: V.num(b.floor, 'Yearly minimum', { min: 0 }) || null,
        hints: V.str(b.hints, 'Words', { max: 2000 }) ?? null, note: V.str(b.note, 'Note', { max: 1000 }) ?? null,
        endsOn: (d => (d ? dateOnly(d) : null))(V.date(b.endsOn, 'Last day')), ...(b.fbrCode !== undefined ? { fbrCode: V.str(b.fbrCode, 'FBR code', { max: 20 }) ?? null } : {}),
      } : {}),
    }
  }

  /**
   * A section's rates from a date on. Payments keep the tax they were made with; a rate already used on a payment
   * stays as it is, and a change gets its own Applies From date.
   */
  async rateSave(codeId: string, b: Record<string, any>) {
    const c = await this.prisma.taxCode.findUnique({ where: { id: codeId }, include: { rates: true } })
    if (!c || c.kind !== 'wht_deducted') throw new NotFoundException('Withholding section not found.')
    const from = V.date(b.from, 'Applies from', { required: true })!
    const pct = (k: string, label: string) => { const v = V.num(b[k], label, { min: 0, max: 100 }) ?? null; return v === null ? null : r2(v * 10000) / 10000 }
    const data = { company: pct('company', 'Company rate'), companyNon: pct('companyNon', 'Company rate, not active'), other: pct('other', 'Others rate'), otherNon: pct('otherNon', 'Others rate, not active') }
    const slabs = c.basis === 'rent' ? this.readSlabs(b.slabs) : null
    if (!slabs && Object.values(data).every(v => v === null)) fail('Enter at least one rate.')
    await this.unusedRate(c, from)
    const row = { ...data, slabs: (slabs ?? Prisma.DbNull) as any }
    await this.prisma.taxCodeRate.upsert({ where: { taxCodeId_from: { taxCodeId: codeId, from: dateOnly(from) } }, create: { taxCodeId: codeId, from: dateOnly(from), ...row }, update: row })
    return { ok: true }
  }

  async rateDelete(codeId: string, rateId: string) {
    const c = await this.prisma.taxCode.findUnique({ where: { id: codeId }, include: { rates: true } })
    const r = c?.rates.find(x => x.id === rateId)
    if (!c || !r) throw new NotFoundException('Rate not found.')
    await this.unusedRate(c, fmtDateOnly(r.from)!)
    await this.prisma.taxCodeRate.delete({ where: { id: rateId } })
    return { ok: true }
  }

  /** Refuses touching a rate that payments were already worked out with. */
  private async unusedRate(c: { id: string; name: string; rates: { from: Date }[] }, from: string) {
    if (!c.rates.some(r => fmtDateOnly(r.from) === from)) return
    const next = c.rates.map(r => fmtDateOnly(r.from)!).filter(d => d > from).sort()[0]
    const used = await this.prisma.withholding.count({ where: { taxCodeId: c.id, date: { gte: dateOnly(from), ...(next ? { lt: dateOnly(next) } : {}) } } })
    if (used) fail(`${used} ${used === 1 ? 'payment was' : 'payments were'} worked out with this rate, so it stays. Add the new rate with its own Applies From date.`)
  }

  private readSlabs(raw: any) {
    const read = (list: unknown, label: string) => {
      const out = (Array.isArray(list) ? list : []).map((s: any) => ({ over: V.num(s?.over, `${label} slab`, { required: true, min: 0 })!, rate: V.num(s?.rate, `${label} rate`, { required: true, min: 0, max: 100 })! })).sort((a, b) => a.over - b.over)
      if (!out.length || out[0].over !== 0) fail(`The slabs for ${label} must start at 0.`)
      if (new Set(out.map(s => s.over)).size !== out.length) fail(`Two slabs for ${label} start at the same amount.`)
      return out
    }
    return { filer: read(raw?.filer, 'active taxpayers'), non: read(raw?.non, 'those not on the list') }
  }

  async codeSave(id: string | null, b: Record<string, any>) {
    const data = await this.readCode(b)
    if (await this.prisma.taxCode.findFirst({ where: { name: { equals: data.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) } })) fail(`A tax code named ${data.name} already exists.`)
    if (!id) return this.prisma.taxCode.create({ data })
    const cur = await this.prisma.taxCode.findUnique({ where: { id } })
    if (!cur) throw new NotFoundException('Tax code not found.')
    const changed = n(cur.rate) !== data.rate || cur.kind !== data.kind || cur.accountId !== data.accountId || (data.basis !== undefined && (cur.basis !== data.basis || cur.levy !== data.levy))
    // Closed months never change: entries keep the tax they were saved with, so a used code keeps its rate, kind and account
    if (changed && (await this.used(id))) {
      if (cur.kind === 'wht_deducted') fail(`${cur.name} is on payments already, so its tax, basis and account stay. End it and add a new section.`)
      fail(`${cur.name} is on entries already, so its rate, kind and account stay. Add a new code and switch this one off.`)
    }
    return this.prisma.taxCode.update({ where: { id }, data })
  }

  async codeDelete(id: string) {
    const cur = await this.prisma.taxCode.findUnique({ where: { id } })
    if (!cur) throw new NotFoundException('Tax code not found.')
    if (await this.used(id)) fail(`${cur.name} is on entries. ${cur.kind === 'wht_deducted' ? 'End' : 'Switch'} it ${cur.kind === 'wht_deducted' ? '' : 'off '}instead.`)
    await this.prisma.taxCode.delete({ where: { id } })
    return { ok: true }
  }

  private async used(id: string) {
    return (await this.prisma.voucherLine.count({ where: { taxCodeId: id } })) + (await this.prisma.withholding.count({ where: { taxCodeId: id } }))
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
    const [codes, groups, held, fromUs] = await Promise.all([
      this.prisma.taxCode.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
      this.prisma.voucherLine.groupBy({ by: ['taxCodeId', 'isTax'], where: { taxCodeId: { not: null }, voucher: { ...POSTED, date } }, _sum: { debitPkr: true, creditPkr: true } }),
      this.prisma.withholding.groupBy({ by: ['taxCodeId'], where: { date, voucher: POSTED }, _sum: { base: true, tax: true } }),
      this.detail({ from, to, kind: 'wht_suffered' }),
    ])
    const rows = codes.flatMap(c => {
      // Tax taken from us, under a code of our own or a withholding section
      const own = fromUs.filter(x => x.codeId === c.id), taken = own.length ? [{ id: c.id, name: c.name, kind: 'wht_suffered', rate: c.kind === 'wht_suffered' ? n(c.rate) : null, section: c.section, base: r2(own.reduce((t, x) => t + x.base, 0)), tax: r2(own.reduce((t, x) => t + x.tax, 0)) }] : []
      if (c.kind === 'wht_suffered') return taken
      if (c.kind === 'wht_deducted') {   // kept with its reason in withholdings; the ledger line only has the money
        const h = held.find(x => x.taxCodeId === c.id)?._sum
        return [{ id: c.id, name: c.name, kind: c.kind, rate: null, section: c.section, base: n(h?.base), tax: n(h?.tax) }, ...taken]
      }
      const s = SIGNS[c.kind as TaxKind]
      const pick = (isTax: boolean) => groups.find(g => g.taxCodeId === c.id && g.isTax === isTax)?._sum
      const b = pick(false), t = pick(true)
      return [{ id: c.id, name: c.name, kind: c.kind, rate: n(c.rate), section: c.section, base: signed(s.base, n(b?.debitPkr), n(b?.creditPkr)), tax: signed(s.tax, n(t?.debitPkr), n(t?.creditPkr)) }]
    }).filter(r => r.base || r.tax)
    const total = (k: string) => r2(rows.filter(r => r.kind === k).reduce((s, r) => s + r.tax, 0))
    const output = total('sales'), input = total('purchase')
    return { from, to, rows, output, input, payable: r2(output - input), whtDeducted: total('wht_deducted'), whtSuffered: total('wht_suffered') }
  }

  /** Every taxed line in the period: the entry, the customer or vendor, the taxed amount and its tax, in rupees. */
  async detail(q: Record<string, string | undefined>) {
    const { date } = this.range(q)
    const kind = V.oneOf(q.kind, 'Kind', TAX_KINDS) ?? null
    const codeId = V.str(q.codeId, 'Tax code') ?? null
    if (kind === 'wht_deducted') return this.withheld(date, codeId)
    const lines = await this.prisma.voucherLine.findMany({
      where: { isTax: false, taxCodeId: codeId ?? { not: null }, ...(kind ? { taxCode: { kind: kind === 'wht_suffered' ? { in: ['wht_suffered', 'wht_deducted'] } : kind } } : {}), voucher: { ...POSTED, date } },
      include: {
        taxCode: { select: { id: true, name: true, kind: true, rate: true, section: true, levy: true } },
        party: { select: { id: true, name: true, taxNumber: true } },
        voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, exchangeRate: true, status: true, party: { select: { id: true, name: true, taxNumber: true } } } },
      },
      orderBy: [{ voucher: { date: 'asc' } }, { voucher: { voucherNumber: 'asc' } }],
      take: 20000,
    })
    return lines.map(l => {
      // What we withhold is a line of tax alone, kept in withholdings: a section on an amount is tax taken from us
      const section = l.taxCode!.kind === 'wht_deducted', as = section ? 'wht_suffered' : (l.taxCode!.kind as TaxKind), s = SIGNS[as]
      const base = signed(s.base, n(l.debitPkr), n(l.creditPkr))
      // The tax line was converted from the same amount at the same rate, so this is its rupee figure
      const tax = r2(Math.sign(base || 1) * toPkr(Math.abs(n(l.taxAmount)), n(l.voucher.exchangeRate)))
      const party = l.voucher.party ?? l.party
      return {
        id: l.id, date: fmtDateOnly(l.voucher.date), voucherId: l.voucher.id, number: l.voucher.voucherNumber, type: l.voucher.voucherType,
        reversed: l.voucher.status === 'reversed', party: party?.name ?? null, ntn: party?.taxNumber ?? null,
        code: l.taxCode!.name, codeId: l.taxCode!.id, kind: as as string, section: l.taxCode!.section, levy: l.taxCode!.levy ?? 'income', rate: isWht(as) && base ? r2((tax / base) * 100) : n(l.taxCode!.rate),
        description: l.description, base, tax,
      }
    }).filter(r => r.tax || !isWht(r.kind))
  }

  /** Every payment tax was withheld on (a payment that owed none is left out: user, 2026-12-25): the section, the reason, whether it was reviewed, and its CPR. */
  private async withheld(date: { gte: Date; lte: Date }, codeId: string | null) {
    const rows = await this.prisma.withholding.findMany({
      where: { date, tax: { not: 0 }, voucher: POSTED, ...(codeId ? { taxCodeId: codeId } : {}) },
      include: {
        taxCode: { select: { id: true, name: true, section: true, levy: true, authority: true } }, party: { select: { id: true, name: true, taxNumber: true, cnic: true } },
        voucher: { select: { id: true, voucherNumber: true, voucherType: true, status: true, memo: true } }, deposit: { select: { id: true, title: true, psid: true, cprNo: true, depositedOn: true } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], take: 20000,
    })
    return rows.map(w => ({
      id: w.id, date: fmtDateOnly(w.date), voucherId: w.voucher.id, number: w.voucher.voucherNumber, type: w.voucher.voucherType,
      reversed: w.voucher.status === 'reversed', reversal: !!w.reversesId, party: w.party.name, partyId: w.party.id, ntn: w.party.taxNumber ?? w.party.cnic,
      code: w.taxCode.name, codeId: w.taxCode.id, kind: 'wht_deducted', section: w.taxCode.section, levy: w.taxCode.levy, authority: w.taxCode.authority,
      rate: n(w.rate), description: w.voucher.memo, base: n(w.amount), taxedOn: n(w.base), tax: n(w.tax),
      company: w.company, filer: w.filer, why: w.why, pickedBy: w.pickedBy, reviewed: !!w.reviewedAt,
      deposit: w.deposit && { ...w.deposit, depositedOn: fmtDateOnly(w.deposit.depositedOn) },
    }))
  }

  /** A withholding certificate for one payment: who was paid, under which section, the amount, the tax taken and its CPR. */
  async certificate(voucherId: string) {
    const v = await this.prisma.voucher.findUnique({
      where: { id: voucherId },
      include: {
        party: true, lines: { where: { isTax: false, taxAmount: { not: 0 }, taxCode: { kind: { in: ['wht_suffered', 'wht_deducted'] } } }, include: { taxCode: true, party: true } },
        withholdings: { where: { tax: { not: 0 } }, include: { taxCode: true, deposit: true, party: true }, orderBy: { createdAt: 'asc' } },
      },
    })
    if (!v) throw new NotFoundException('Entry not found.')
    if (v.withholdings.length) {
      const company = await this.acc.fa.settings(), paid = v.withholdings[0].party   // the entry itself has no party when the payee is on its lines
      return {
        number: v.voucherNumber, date: fmtDateOnly(v.date), currency: 'PKR', status: v.status, company: { name: company.companyName, ntn: company.ntn, address: company.address },
        party: { name: paid.name, ntn: paid.taxNumber ?? paid.cnic, address: paid.address },
        rows: v.withholdings.map(w => ({
          code: w.taxCode.name, kind: 'wht_deducted', section: w.taxCode.section, rate: n(w.rate), base: n(w.base), tax: n(w.tax),
          cprNo: w.deposit?.cprNo ?? null, depositedOn: fmtDateOnly(w.deposit?.depositedOn),
        })),
      }
    }
    if (!v.lines.length) fail(`${v.voucherNumber} has no tax withheld.`)
    const company = await this.acc.fa.settings(), from = v.party ?? v.lines[0].party   // a receipt names the customer on its lines
    return {
      number: v.voucherNumber, date: fmtDateOnly(v.date), currency: v.currency, status: v.status,
      company: { name: company.companyName, ntn: company.ntn, address: company.address },
      party: from ? { name: from.name, ntn: from.taxNumber, address: from.address } : null,
      // In the payment's own currency: the amount the tax was taken on, and the tax
      rows: v.lines.map(l => {
        const base = r2(v.currency === 'PKR' ? n(l.debitPkr) + n(l.creditPkr) : n(l.foreignDebit) + n(l.foreignCredit)), tax = Math.abs(n(l.taxAmount))
        return { code: l.taxCode!.name, kind: 'wht_suffered', section: l.taxCode!.section, rate: base ? r2((tax / base) * 100) : 0, base, tax, cprNo: null, depositedOn: null }
      }),
    }
  }
}
