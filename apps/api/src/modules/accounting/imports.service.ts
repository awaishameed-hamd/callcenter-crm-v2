import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService } from './accounting.service'
import { FixedAssetsService } from './fixed-assets.service'
import { V, fail } from '../../common/utils/validate'

type Tx = Prisma.TransactionClient
type B = Record<string, any>
type Problem = { row: number; message: string }
type Row = B & { _row: number }
type Out = { message: string; added: number; skipped: number }

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const money = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plural = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`

export const IMPORT_KINDS = ['accounts', 'parties', 'opening', 'open-items', 'journals', 'assets', 'budgets'] as const
type Kind = (typeof IMPORT_KINDS)[number]
const OPENING_MEMO = 'Opening balances (imported)'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const LEVEL1: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', revenue: 'Revenue', expense: 'Expenses' }
const word = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ')
const TYPE_WORDS: Record<string, string> = { asset: 'asset', assets: 'asset', liability: 'liability', liabilities: 'liability', equity: 'equity', revenue: 'revenue', income: 'revenue', expense: 'expense', expenses: 'expense' }
const PAYEE_WORDS: Record<string, string> = { company: 'company', individual: 'individual', aop: 'aop', partnership: 'aop', 'association of persons': 'aop' }
const YES_WORDS: Record<string, boolean> = { yes: true, y: true, active: true, no: false, n: false, inactive: false, 'not active': false }
const PARTY_WORDS: Record<string, string> = { customer: 'customer', supplier: 'supplier', vendor: 'supplier', both: 'both' }
const METHOD_WORDS: Record<string, string> = { slm: 'slm', 'straight line': 'slm', wdv: 'wdv', 'written down value': 'wdv', 'reducing balance': 'wdv', uop: 'uop', 'units of production': 'uop', none: 'none', 'no depreciation': 'none' }

class Rollback extends Error {}

/** A check rolls back, so its message says what the import will do, without the entry number it will not keep */
const future = (m: string) => m
  .replace(/^[A-Z]+-\d{4}-\d+ posted with/, 'One journal to post with').replace(/ \([A-Z]+-\d{4}-\d+\)/, '')
  .replace(/ added\b/, ' to add').replace(/ posted\b/, ' to post').replace(/ brought in\b/, ' to bring in').replace(/ saved\b/, ' to save').replace(/ went to /, ' goes to ')

/** A refused journal names its line; point the problem at that row of the file instead */
function relabel(p: Problem | undefined, lineRows: number[], prefix = '') {
  if (!p) return
  const m = p.message.match(/^Line (\d+)(:\s*)?(.*)$/)
  if (m && lineRows[+m[1] - 1]) { p.row = lineRows[+m[1] - 1]; if (m[2]) p.message = m[3] }
  if (/fixed asset account|kept by the fixed asset register/.test(p.message)) p.message = 'This account is kept by the fixed asset register. Bring fixed assets in with the Fixed asset register import.'
  p.message = prefix + p.message
}

/** The plain message of a refused row; a books lock reads as a sentence */
function reason(e: any) {
  const r = e?.response?.message ?? e?.message ?? String(e)
  const raw = Array.isArray(r) ? r.join(' ') : String(r)
  const lock = raw.match(/BOOKS_LOCKED:(\d{4}-\d{2}-\d{2})/)
  return lock ? `The books are locked up to ${lock[1]}.` : (raw.split('\n').map(s => s.trim()).filter(Boolean).at(-1) ?? raw).slice(0, 300)
}

/**
 * The import wizard (Phase 5): chart of accounts, customers and vendors, opening balances, open invoices and
 * bills, journals, the opening fixed asset register and budgets. Every file runs inside one transaction. The
 * check rolls it back at the end, so it finds exactly what the real import would; the import keeps it only
 * when no row was refused, so a file lands whole or not at all.
 */
@Injectable()
export class ImportsService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private fa: FixedAssetsService) {}

  async run(actorId: string, kind: string, b: B) {
    const k = V.oneOf(kind, 'Import', IMPORT_KINDS, { required: true })! as Kind
    const raw: B[] = Array.isArray(b.rows) ? b.rows : []
    if (!raw.length) fail('The file has no rows.')
    if (raw.length > 5000) fail('Bring in at most 5,000 rows at a time.')
    const commit = V.bool(b.commit) ?? false
    // Row numbers are the file's own, so a problem points at the line the user sees in Excel
    const rows: Row[] = raw.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), _row: Number.isInteger(r?.row) && r.row > 0 ? r.row : i + 2 }))
    const problems: Problem[] = []
    let out: Out = { message: '', added: 0, skipped: 0 }
    try {
      // shortcut: one transaction holds the whole file (5,000 rows); past that, split the file
      await this.prisma.$transaction(async tx => {
        out = await this.handlers[k](tx, actorId, rows, problems, b)
        if (problems.length || !commit) throw new Rollback()
      }, { timeout: 600000, maxWait: 15000 })
    } catch (e) {
      if (!(e instanceof Rollback)) throw e
    }
    problems.sort((x, y) => x.row - y.row)
    return { ok: !problems.length, committed: commit && !problems.length, problemCount: problems.length, problems: problems.slice(0, 500), ...out, message: commit ? out.message : future(out.message) }
  }

  private handlers: Record<Kind, (tx: Tx, actorId: string, rows: Row[], problems: Problem[], b: B) => Promise<Out>> = {
    accounts: (tx, _a, rows, p) => this.accounts(tx, rows, p),
    parties: (tx, _a, rows, p) => this.parties(tx, rows, p),
    opening: (tx, a, rows, p, b) => this.opening(tx, a, rows, p, b),
    'open-items': (tx, a, rows, p) => this.openItems(tx, a, rows, p),
    journals: (tx, a, rows, p) => this.journals(tx, a, rows, p),
    assets: (tx, a, rows, p, b) => this.assets(tx, a, rows, p, b),
    budgets: (tx, _a, rows, p) => this.budgets(tx, rows, p),
  }

  /** One row's writes, behind a savepoint: a refused row is undone alone and the rest of the file is still checked */
  private async step<T>(tx: Tx, problems: Problem[], row: number, fn: () => Promise<T>, keep = true): Promise<T | null> {
    await tx.$executeRawUnsafe('SAVEPOINT import_row')
    try {
      const r = await fn()
      await tx.$executeRawUnsafe(keep ? 'RELEASE SAVEPOINT import_row' : 'ROLLBACK TO SAVEPOINT import_row')
      return r
    } catch (e) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT import_row')
      problems.push({ row, message: reason(e) })
      return null
    }
  }

  private async accountsByCode(tx: Tx) {
    return new Map((await tx.account.findMany({ select: { id: true, accountCode: true, accountName: true, accountType: true, level3: true, isPosting: true, isActive: true } })).map(a => [a.accountCode, a]))
  }

  private posting(byCode: Awaited<ReturnType<ImportsService['accountsByCode']>>, code: unknown, label = 'Account code') {
    const c = V.str(code, label, { required: true })!
    const a = byCode.get(c)
    if (!a) fail(`No account has the code ${c}.`)
    if (!a.isPosting) fail(`${c} ${a.accountName} is a heading with sub-accounts. Use one of its sub-accounts.`)
    if (!a.isActive) fail(`${c} ${a.accountName} is switched off.`)
    return a
  }

  // ══ Chart of accounts ═══════════════════════════════════════════════════════

  /** A code already in the chart is left as it is, so the same file can be brought in twice */
  private async accounts(tx: Tx, rows: Row[], problems: Problem[]): Promise<Out> {
    let added = 0, skipped = 0
    for (const r of rows) {
      const done = await this.step(tx, problems, r._row, async () => {
        const parentCode = V.str(r.parent, 'Parent code') ?? null
        if (parentCode) {
          const parent = await tx.account.findUnique({ where: { accountCode: parentCode }, select: { id: true } })
          if (!parent) fail(`No account has the parent code ${parentCode}.`)
          const name = V.str(r.name, 'Account name', { required: true, max: 255 })!
          if (await tx.account.findFirst({ where: { parentId: parent.id, accountName: { equals: name, mode: 'insensitive' } }, select: { id: true } })) return 'skip'
          await this.acc.coaStore({ parentId: parent.id, accountName: name, currency: V.str(r.currency, 'Currency') ?? undefined, description: r.description }, tx)
          return 'add'
        }
        const code = V.str(r.code, 'Account code', { required: true, max: 20 })!
        if (await tx.account.findUnique({ where: { accountCode: code }, select: { id: true } })) return 'skip'
        const type = TYPE_WORDS[word(r.type)]
        if (!type) fail('Type must be Asset, Liability, Equity, Revenue or Expense.')
        await this.acc.coaStore({
          accountCode: code, accountName: r.name, accountType: type, level1: LEVEL1[type],
          level2: r.level2, level3: r.level3, level4: r.level4, level5: r.level5,
          currency: V.str(r.currency, 'Currency') ?? 'PKR', description: r.description, isPosting: true,
        }, tx)
        return 'add'
      })
      if (done === 'add') added++
      else if (done === 'skip') skipped++
    }
    return { added, skipped, message: `${plural(added, 'account')} added${skipped ? `, ${plural(skipped, 'was', 'were')} already in the chart` : ''}.` }
  }

  // ══ Customers and vendors ═══════════════════════════════════════════════════

  private async parties(tx: Tx, rows: Row[], problems: Problem[]): Promise<Out> {
    const currencies = await this.acc.currencies()
    let added = 0, skipped = 0
    for (const r of rows) {
      const done = await this.step(tx, problems, r._row, async () => {
        const type = PARTY_WORDS[word(r.type)]
        if (!type) fail('Type must be Customer, Vendor or Both.')
        const entityType = word(r.entityType) ? PAYEE_WORDS[word(r.entityType)] : undefined, onAtl = word(r.onAtl) ? YES_WORDS[word(r.onAtl)] : undefined
        if (word(r.entityType) && !entityType) fail('Kind of payee must be Company, Individual or AOP.')
        if (word(r.onAtl) && onAtl === undefined) fail('Active taxpayer must be Yes or No.')
        const data = this.acc.readParty({ ...r, type, entityType, onAtl }, currencies)
        if (await tx.accountingParty.findFirst({ where: { type, name: { equals: data.name, mode: 'insensitive' } }, select: { id: true } })) return 'skip'
        await tx.accountingParty.create({ data })
        return 'add'
      })
      if (done === 'add') added++
      else if (done === 'skip') skipped++
    }
    return { added, skipped, message: `${plural(added, 'customer or vendor', 'customers and vendors')} added${skipped ? `, ${plural(skipped, 'was', 'were')} already there` : ''}.` }
  }

  // ══ Opening balances ════════════════════════════════════════════════════════

  /**
   * A trial balance on the opening date, posted as one journal. Whatever the rows leave unbalanced goes to
   * Opening Balances Brought Forward, as QuickBooks does with Opening Balance Equity. What customers and vendors
   * owe comes in as open invoices and bills instead, so it is there to be paid and aged.
   */
  private async opening(tx: Tx, actorId: string, rows: Row[], problems: Problem[], b: B): Promise<Out> {
    const date = V.date(b.date, 'Opening date', { required: true })!
    const done = await tx.voucher.findFirst({ where: { memo: OPENING_MEMO, status: 'posted' }, select: { voucherNumber: true } })
    if (done) fail(`Opening balances were already brought in (${done.voucherNumber}). Reverse that entry to bring them in again.`)
    const byCode = await this.accountsByCode(tx)
    const ob = await this.acc.systemAccount('openingBf')
    const lines: B[] = [], lineRows: number[] = []
    for (const r of rows) {
      try {
        const a = this.posting(byCode, r.code)
        if (['Accounts Receivable', 'Accounts Payable'].includes(a.level3)) fail(`Bring in what customers and vendors owe with Open invoices and bills, not on ${a.accountName}.`)
        const debit = V.num(r.debit, 'Debit', { min: 0 }) ?? 0, credit = V.num(r.credit, 'Credit', { min: 0 }) ?? 0
        if (debit && credit) fail('Put the balance in Debit or Credit, not both.')
        if (debit || credit) { lines.push({ accountId: a.id, debit, credit, description: V.str(r.description, 'Description') ?? 'Opening balance' }); lineRows.push(r._row) }
      } catch (e) { problems.push({ row: r._row, message: reason(e) }) }
    }
    if (problems.length) return { added: 0, skipped: 0, message: '' }
    if (!lines.length) fail('Every balance in the file is zero.')
    const gap = r2(lines.reduce((s, l) => s + l.debit - l.credit, 0))
    if (gap) lines.push({ accountId: ob.id, debit: gap < 0 ? -gap : 0, credit: gap > 0 ? gap : 0, description: 'Difference to opening balances brought forward' })
    const before = problems.length
    const v = await this.step(tx, problems, 0, () => this.acc.vouchersStore(actorId, { formType: 'journal', date, currency: 'PKR', memo: OPENING_MEMO, lines }, { tx, opening: true }))
    relabel(problems[before], lineRows)
    return { added: v ? 1 : 0, skipped: 0, message: v ? `${v.voucherNumber} posted with ${plural(rows.length, 'balance')}${gap ? `; ${money(Math.abs(gap))} went to ${ob.accountName}` : ''}.` : '' }
  }

  // ══ Open invoices and bills ═════════════════════════════════════════════════

  /** Each is a real invoice or bill against Opening Balances Brought Forward; one already brought in (same party, type and number) is left alone */
  private async openItems(tx: Tx, actorId: string, rows: Row[], problems: Problem[]): Promise<Out> {
    const ob = await this.acc.systemAccount('openingBf')
    let added = 0, skipped = 0
    for (const r of rows) {
      const done = await this.step(tx, problems, r._row, async () => {
        const type = ({ invoice: 'INV', bill: 'BILL' } as Record<string, string>)[word(r.type)]
        if (!type) fail('Type must be Invoice or Bill.')
        const name = V.str(r.party, type === 'INV' ? 'Customer' : 'Vendor', { required: true })!
        const party = await tx.accountingParty.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, type: { in: [type === 'INV' ? 'customer' : 'supplier', 'both'] } } })
        if (!party) fail(`No ${type === 'INV' ? 'customer' : 'vendor'} is called ${name}. Bring in customers and vendors first.`)
        const number = V.str(r.number, 'Number', { required: true, max: 100 })!
        if (await tx.voucher.findFirst({ where: { voucherType: type, partyId: party.id, referenceNumber: number, status: 'posted' }, select: { id: true } })) return 'skip'
        await this.acc.vouchersStore(actorId, {
          formType: type === 'INV' ? 'invoice' : 'bill', partyId: party.id, date: r.date, dueDate: r.dueDate,
          currency: party.currency, exchangeRate: r.rate, referenceNumber: number, memo: 'Opening balance',
          lines: [{ accountId: ob.id, amount: r.amount, description: V.str(r.description, 'Description') ?? `Opening balance, ${number}` }],
        }, { tx })
        return 'add'
      })
      if (done === 'add') added++
      else if (done === 'skip') skipped++
    }
    return { added, skipped, message: `${plural(added, 'open invoice or bill', 'open invoices and bills')} brought in${skipped ? `, ${plural(skipped, 'was', 'were')} already there` : ''}.` }
  }

  // ══ Journals ════════════════════════════════════════════════════════════════

  /** Rows with the same Entry make one journal; it must balance on its own */
  private async journals(tx: Tx, actorId: string, rows: Row[], problems: Problem[]): Promise<Out> {
    const byCode = await this.accountsByCode(tx)
    const groups = new Map<string, Row[]>()
    for (const r of rows) {
      const key = String(r.entry ?? '').trim()
      if (!key) { problems.push({ row: r._row, message: 'Entry is required: rows with the same Entry make one journal.' }); continue }
      groups.set(key, [...(groups.get(key) ?? []), r])
    }
    if (groups.size > 2000) fail('Bring in at most 2,000 journals at a time.')
    let added = 0
    for (const [key, g] of groups) {
      const lines: B[] = []
      let bad = false
      for (const r of g) {
        try {
          if (String(r.date ?? '').trim() && String(r.date).trim() !== String(g[0].date ?? '').trim()) fail(`Entry ${key} has more than one date.`)
          const a = this.posting(byCode, r.code)
          lines.push({ accountId: a.id, debit: V.num(r.debit, 'Debit', { min: 0 }) ?? 0, credit: V.num(r.credit, 'Credit', { min: 0 }) ?? 0, description: V.str(r.description, 'Description') ?? null })
        } catch (e) { problems.push({ row: r._row, message: reason(e) }); bad = true }
      }
      if (bad) continue
      const memo = g.map(r => V.str(r.memo, 'Memo')).find(Boolean) ?? null
      const ref = g.map(r => V.str(r.reference, 'Reference', { max: 100 })).find(Boolean) ?? null
      const before = problems.length
      const v = await this.step(tx, problems, g[0]._row, () => this.acc.vouchersStore(actorId, { formType: 'journal', date: g[0].date, currency: 'PKR', memo, referenceNumber: ref, lines }, { tx }))
      if (v) added++
      else relabel(problems[before], g.map(r => r._row), `Entry ${key}: `)
    }
    return { added, skipped: 0, message: `${plural(added, 'journal')} posted.` }
  }

  // ══ Opening fixed asset register ════════════════════════════════════════════

  /** Each asset is first tried on its own, so every bad row is reported; then all post as one journal through the register */
  private async assets(tx: Tx, actorId: string, rows: Row[], problems: Problem[], b: B): Promise<Out> {
    const date = V.date(b.date, 'Opening date', { required: true })!
    if (rows.length > 500) fail('Bring in at most 500 assets at a time.')
    const byCode = await this.accountsByCode(tx)
    const ready: { row: number; body: B }[] = []
    for (const r of rows) {
      try {
        const cls = this.posting(byCode, r.classCode, 'Class code')
        const method = r.method === undefined || r.method === '' ? undefined : METHOD_WORDS[word(r.method)]
        if (r.method && !method) fail('Method must be Straight line, Written down value, Units of production or None.')
        const serial = V.str(r.serialNo, 'Serial or tag number', { max: 100 }) ?? null
        if (serial && (await tx.fixedAsset.findFirst({ where: { serialNo: serial }, select: { code: true } }))) fail(`An asset with the serial number ${serial} is already in the register.`)
        ready.push({ row: r._row, body: { ...r, accountId: cls.id, method } })
      } catch (e) { problems.push({ row: r._row, message: reason(e) }) }
    }
    for (const x of ready) await this.step(tx, problems, x.row, () => this.fa.opening(actorId, { date, rows: [x.body] }, tx), false)
    if (problems.length) return { added: 0, skipped: 0, message: '' }
    const res = await this.step(tx, problems, 0, () => this.fa.opening(actorId, { date, rows: ready.map(x => x.body) }, tx))
    return { added: res ? ready.length : 0, skipped: 0, message: res?.message ?? '' }
  }

  // ══ Budgets ═════════════════════════════════════════════════════════════════

  /** One row per account and year with a column per month; a blank month keeps what is there */
  private async budgets(tx: Tx, rows: Row[], problems: Problem[]): Promise<Out> {
    const byCode = await this.accountsByCode(tx)
    let added = 0
    for (const r of rows) {
      const k = await this.step(tx, problems, r._row, async () => {
        const a = this.posting(byCode, r.code)
        if (!['revenue', 'expense'].includes(a.accountType)) fail(`Budgets are for revenue and expense accounts; ${a.accountName} is not one.`)
        const year = V.int(r.year, 'Year', { required: true, min: 2000, max: 2100 })!
        let k = 0
        for (const [i, m] of MONTHS.entries()) {
          const amount = V.num(r[m], m[0].toUpperCase() + m.slice(1), { min: 0 })
          if (amount === null || amount === undefined) continue
          await tx.accountingBudget.upsert({
            where: { accountId_fiscalYear_month: { accountId: a.id, fiscalYear: year, month: i + 1 } },
            update: { amount }, create: { accountId: a.id, fiscalYear: year, month: i + 1, amount },
          })
          k++
        }
        if (!k) fail('Every month is blank.')
        return k
      })
      added += n(k)
    }
    return { added, skipped: 0, message: `${plural(added, 'budget month')} saved.` }
  }
}
