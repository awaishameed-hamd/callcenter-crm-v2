import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import * as path from 'path'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService } from '../accounting/accounting.service'
import { PayrollService } from '../payroll/payroll.service'
import { ArApService } from '../accounting/ar-ap.service'
import { V, fail, pageArgs, toPage } from '../../common/utils/validate'
import { dateOnly, fmtDateOnly } from '../../common/utils/time'
import { payeeKey, voucherTypeOf, isCashOrBank, journalAsCash, loadWords, WORD_KEYS } from './inbox-core'

// WhatsApp Inbox (user, 2026-12-03): review what the WhatsApp worker read, edit or split it, then Add
// (a Draft voucher with the receipt attached), Post (its real number, into the books) or Send back.
// Admin, Accountant and Director. Nothing here waits on WhatsApp or the AI: the worker does that.

const STATUSES = ['review', 'draft', 'posted', 'excluded'] as const
const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0)


/** Text and voice notes: instructions, questions or commands. */
const SPOKEN = ['text', 'voice']
@Injectable()
export class InboxService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private arAp: ArApService, private payroll: PayrollService) {}

  private async setting(key: string) { return (await this.prisma.appSetting.findUnique({ where: { key } }))?.value ?? null }
  private save(key: string, value: string) { return this.prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } }) }

  // ── Listing ─────────────────────────────────────────────────────────────────

  async counts() {
    const rows = await this.prisma.inboxItem.groupBy({ by: ['status', 'kind'], _count: { _all: true } })
    // A text or voice note being read is not counted: it may be a question or a command, which never become entries (user, 2026-12-15)
    const n = (s: string) => rows.filter(r => r.status === s && !(s === 'reading' && SPOKEN.includes(r.kind))).reduce((t, r) => t + r._count._all, 0)
    // No separate Drafts list (user, 2026-12-05): drafts (from older Adds or rules that add by themselves) wait in For review
    return { review: n('review') + n('reading') + n('draft'), reading: n('reading'), draft: n('draft'), posted: n('posted'), excluded: n('excluded') }
  }

  async list(q: Record<string, string | undefined>) {
    const status = STATUSES.includes(q.status as any) ? q.status! : 'review'
    const where: Prisma.InboxItemWhereInput = status === 'review'
      ? { OR: [{ status: { in: ['review', 'draft'] } }, { status: 'reading', kind: { notIn: SPOKEN } }] } : { status }
    if (q.search) {
      const s = { contains: q.search, mode: 'insensitive' as const }
      where.AND = [{ OR: [{ payee: s }, { memo: s }, { chatName: s }, { senderName: s }, { reference: s }] }]   // text is encrypted
    }
    const { skip, take, page } = pageArgs(q.page, 50)
    const [rows, total, payAccs] = await Promise.all([
      this.prisma.inboxItem.findMany({ where, include: { lines: { orderBy: { sort: 'asc' } } }, orderBy: { receivedAt: 'desc' }, skip, take }),
      this.prisma.inboxItem.count({ where }),
      this.prisma.account.findMany({ where: { isPosting: true }, select: { id: true, level3: true } }),
    ])
    const level3 = new Map(payAccs.map(a => [a.id, a]))
    const vouchers = await this.prisma.voucher.findMany({ where: { id: { in: rows.map(r => r.voucherId).filter((x): x is string => !!x) } }, select: { id: true, voucherNumber: true, status: true, voucherType: true } })
    const byId = new Map(vouchers.map(v => [v.id, v]))
    return toPage(rows.map(r => this.shape(r, level3, byId)), total, page, 50)
  }

  private shape(r: Prisma.InboxItemGetPayload<{ include: { lines: true } }>, accs: Map<string, { level3: string }>, vouchers: Map<string, { voucherNumber: string; status: string; voucherType: string }>) {
    const lines = r.lines.map(l => ({ ...l, amount: num(l.amount), debit: num(l.debit), credit: num(l.credit) }))
    const voucher = r.voucherId ? vouchers.get(r.voucherId) ?? null : null
    // The type the entry gets: the voucher's own once added, else what Add would make of it
    const asCash = r.direction === 'journal' ? journalAsCash(lines, id => !!accs.get(id) && isCashOrBank(accs.get(id)!)) : null
    const voucherType = voucher?.voucherType
      ?? (asCash ? voucherTypeOf(asCash.direction, accs.get(asCash.paymentAccountId)) : voucherTypeOf(r.direction, r.paymentAccountId ? accs.get(r.paymentAccountId) : null))
    return { ...r, date: fmtDateOnly(r.date), amount: r.amount === null ? null : num(r.amount), exchangeRate: num(r.exchangeRate), lines, voucherType, voucher }
  }

  /** What the review form chooses from (Directors have no Accounting access, so it comes from here). */
  async options() {
    const [accounts, parties] = await Promise.all([
      this.prisma.account.findMany({ where: { isPosting: true, isActive: true }, select: { id: true, accountCode: true, accountName: true, accountType: true, level3: true }, orderBy: { accountCode: 'asc' } }),
      this.prisma.accountingParty.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ])
    return { accounts, parties }
  }

  // ── Review ──────────────────────────────────────────────────────────────────

  private async item(id: string) {
    const item = await this.prisma.inboxItem.findUnique({ where: { id }, include: { lines: { orderBy: { sort: 'asc' } } } })
    if (!item) throw new NotFoundException('Item not found.')
    return item
  }

  /** Saves the reviewer's edits: the entry and its lines (several lines = a split). */
  async update(id: string, b: Record<string, any>) {
    const item = await this.item(id)
    if (item.status !== 'review') fail('Only items waiting for review can be edited.')
    const direction = V.oneOf(b.direction, 'Type', ['payment', 'receipt', 'journal', 'transfer'] as const) ?? item.direction ?? 'payment'
    const payee = b.payee !== undefined ? V.str(b.payee, 'Payee', { max: 200 }) : item.payee
    const lines = Array.isArray(b.lines)
      ? (b.lines as any[]).map((l, i) => ({
          accountId: V.str(l.accountId, `Line ${i + 1} account`) ?? null,
          amount: direction === 'journal' ? 0 : r2(V.num(l.amount, `Line ${i + 1} amount`, { min: 0 }) ?? 0),
          debit: direction === 'journal' ? r2(V.num(l.debit, `Line ${i + 1} debit`, { min: 0 }) ?? 0) : 0,
          credit: direction === 'journal' ? r2(V.num(l.credit, `Line ${i + 1} credit`, { min: 0 }) ?? 0) : 0,
          description: V.str(l.description, `Line ${i + 1} description`, { max: 300 }) ?? null,
          sort: i,
        }))
      : null
    const date = V.date(b.date, 'Date')
    const amount = V.num(b.amount, 'Amount', { min: 0 })
    await this.prisma.$transaction(async tx => {
      if (lines) {
        await tx.inboxLine.deleteMany({ where: { itemId: id } })
        if (lines.length) await tx.inboxLine.createMany({ data: lines.map(l => ({ ...l, itemId: id })) })
      }
      await tx.inboxItem.update({
        where: { id },
        data: {
          direction, payee, payeeKey: payeeKey(payee),
          ...(date ? { date: dateOnly(date) } : {}),
          ...(amount !== undefined ? { amount: amount === null ? null : r2(amount) } : {}),
          ...(b.currency !== undefined ? { currency: V.oneOf(b.currency, 'Currency', ['PKR', 'USD', 'GBP', 'EUR'] as const) ?? 'PKR' } : {}),
          ...(b.exchangeRate !== undefined ? { exchangeRate: V.num(b.exchangeRate, 'Exchange rate', { min: 0 }) ?? 1 } : {}),
          ...(b.partyId !== undefined ? { partyId: V.str(b.partyId, 'Party') ?? null } : {}),
          ...(b.paymentAccountId !== undefined ? { paymentAccountId: direction === 'journal' ? null : V.str(b.paymentAccountId, 'Debit or Credit account') ?? null } : {}),
          ...(b.reference !== undefined ? { reference: V.str(b.reference, 'Reference', { max: 100 }) ?? null } : {}),
          ...(b.memo !== undefined ? { memo: V.str(b.memo, 'Memo', { max: 2000 }) ?? null } : {}),
        },
      })
    })
    return this.one(id)
  }

  private async one(id: string) {
    const r = await this.item(id)
    const ids = [r.paymentAccountId, ...r.lines.map(l => l.accountId)].filter((x): x is string => !!x)
    const accs = await this.prisma.account.findMany({ where: { id: { in: ids } }, select: { id: true, level3: true } })
    const v = r.voucherId ? await this.prisma.voucher.findUnique({ where: { id: r.voucherId }, select: { id: true, voucherNumber: true, status: true, voucherType: true } }) : null
    return this.shape(r, new Map(accs.map(a => [a.id, a])), new Map(v ? [[v.id, v]] : []))
  }

  /**
   * Add: the item becomes a Draft voucher (CPV, BPV, CRV, BRV by its cash or bank account; JV for a journal or when the other side is another account),
   * with the receipt attached. Amounts in another currency go in at the item's exchange rate; the
   * voucher converts them to PKR (as the voucher form does).
   */
  async add(id: string, userId: string) {
    const item = await this.item(id)
    if (item.status !== 'review') fail('Only items waiting for review can be added.')
    if (!item.date) fail('Set the date.')
    if (item.lines.some(l => !l.accountId)) fail('Every line needs an account.')
    if (!item.lines.length) fail('Add at least one line.')
    const rate = item.currency === 'PKR' ? 1 : num(item.exchangeRate) || 1
    // Amounts stay in the item's currency: vouchersStore turns them into rupees at the rate (once)
    const amt = (v: number) => r2(v)
    const memo = [item.memo, item.currency !== 'PKR' ? `${item.currency} ${num(item.amount).toLocaleString('en-US')} at ${rate}` : null, `From WhatsApp: ${item.chatName}${item.senderName ? `, ${item.senderName}` : ''}`].filter(Boolean).join('\n')
    const common = { date: fmtDateOnly(item.date), currency: item.currency, exchangeRate: rate, memo, referenceNumber: item.reference, partyId: item.partyId }
    let body: Record<string, any>
    if (item.direction === 'journal') {
      const dr = item.lines.reduce((s, l) => s + num(l.debit), 0), cr = item.lines.reduce((s, l) => s + num(l.credit), 0)
      if (Math.abs(dr - cr) > 0.01 || dr === 0) fail('Debits and credits must be equal.')
      // Cash or bank alone on one side: it goes in as CPV, BPV, CRV or BRV, not JV
      const cbIds = new Set((await this.prisma.account.findMany({ where: { id: { in: item.lines.map(l => l.accountId!) } }, select: { id: true, level3: true } })).filter(isCashOrBank).map(a => a.id))
      const asCash = journalAsCash(item.lines.map(l => ({ ...l, debit: num(l.debit), credit: num(l.credit) })), id => cbIds.has(id))
      body = asCash
        ? { ...common, formType: asCash.direction === 'receipt' ? 'sales_receipt' : 'expense', paymentAccountId: asCash.paymentAccountId, lines: asCash.lines.map(l => ({ accountId: l.accountId, amount: amt(l.amount), description: l.description, partyId: item.partyId })) }
        : { ...common, formType: 'journal', lines: item.lines.map(l => ({ accountId: l.accountId, debit: amt(num(l.debit)), credit: amt(num(l.credit)), description: l.description, partyId: item.partyId })) }
    } else {
      const receipt = item.direction === 'receipt'
      if (!item.paymentAccountId) fail(receipt ? 'Choose the Debit account the money went into.' : 'Choose the Credit account it was paid from.')
      if (item.lines.some(l => l.accountId === item.paymentAccountId)) fail('The Debit and Credit accounts must be different.')
      const total = item.lines.reduce((s, l) => s + num(l.amount), 0)
      if (item.amount !== null && Math.abs(total - num(item.amount)) > 0.01) fail(`The lines add up to ${r2(total)}, not ${num(item.amount)}.`)
      const other = await this.prisma.account.findUnique({ where: { id: item.paymentAccountId! }, select: { level3: true } })
      if (!other) fail('The Debit or Credit account no longer exists.')
      if (isCashOrBank(other!) || item.direction === 'transfer') {   // a transfer's ends are checked by vouchersStore
        body = {
          ...common, formType: item.direction === 'transfer' ? 'transfer' : receipt ? 'sales_receipt' : 'expense', paymentAccountId: item.paymentAccountId,
          lines: item.lines.map(l => ({ accountId: l.accountId, amount: amt(num(l.amount)), description: l.description, partyId: item.partyId })),
        }
      } else {
        // Paid by (or into) a person's or another account, not cash or bank: a JV with the same two sides
        const side = (l: { amount: Prisma.Decimal }) => (receipt ? { debit: 0, credit: amt(num(l.amount)) } : { debit: amt(num(l.amount)), credit: 0 })
        const lines = item.lines.map(l => ({ accountId: l.accountId, ...side(l), description: l.description, partyId: item.partyId }))
        const otherAmt = lines.reduce((s, l) => s + l.debit + l.credit, 0)
        lines[receipt ? 'unshift' : 'push']({ accountId: item.paymentAccountId, debit: receipt ? r2(otherAmt) : 0, credit: receipt ? 0 : r2(otherAmt), description: item.payee, partyId: item.partyId })
        body = { ...common, formType: 'journal', lines }
      }
    }
    const voucher = await this.acc.vouchersStore(userId, body, { draft: true })
    await this.attach(item, [voucher.id], userId)
    await this.prisma.inboxItem.update({ where: { id }, data: { status: 'draft', voucherId: voucher.id, reviewedById: userId, error: null } })
    return this.one(id)
  }

  /** The receipt goes with every voucher made from the item. */
  private async attach(item: { fileKey: string | null; fileName: string | null; fileSize: number | null; mimeType: string | null }, voucherIds: string[], userId: string) {
    if (!item.fileKey) return
    await this.prisma.accountingAttachment.createMany({
      data: voucherIds.map(attachableId => ({
        attachableType: 'voucher', attachableId, filename: path.basename(item.fileKey!),
        originalName: item.fileName ?? `Receipt${path.extname(item.fileKey!)}`, filePath: item.fileKey!,
        fileSize: item.fileSize ?? 0, mimeType: item.mimeType, uploadedById: userId,
      })),
    })
  }

  /**
   * Record (user, 2026-12-09): the item posted from the Accounting screens instead of the review form:
   * Record Transaction (`voucher`, with cost centre, project, location and payee per line), Pay Bills or
   * Deposit. The receipt is attached to what they made and the item links to it. What Record
   * Transaction saved becomes the item's entry, so memory and rule suggestions learn the corrected accounts.
   */
  async record(id: string, userId: string, b: Record<string, any>) {
    const item = await this.item(id)
    // Excluded entries are recorded from the same screens; a posted one's voucher is edited there (user, 2026-12-11)
    if (!['review', 'draft', 'excluded', 'posted'].includes(item.status)) fail('This entry is still being read.')
    const kind = V.oneOf(b.kind, 'Kind', ['voucher', 'pay-bills', 'credit-memo', 'deposit'] as const, { required: true })!
    const body: Record<string, any> = b.body && typeof b.body === 'object' ? b.body : {}
    const editing = item.status === 'posted'
    if (editing && (kind !== 'voucher' || !item.voucherId)) fail('A posted entry is changed on Record Transaction.')
    const made: { id: string }[] = editing ? [await this.acc.vouchersUpdate(userId, item.voucherId!, body)]
      : kind === 'voucher' ? [await this.acc.vouchersStore(userId, body)]
      : kind === 'pay-bills' ? await this.arAp.payBills(userId, body)
      : kind === 'credit-memo' ? [await this.arAp.creditMemo(userId, body)]
      : [await this.arAp.deposit(userId, body)]
    if (item.status === 'draft') await this.dropDraft(id, 'review')   // an older draft gives way, once the new entry is in
    if (!editing) await this.attach(item, made.map(v => v.id), userId)   // an edited voucher has the receipt already
    await this.acc.attachFiles(made.map(v => v.id), body.attachments, userId)
    const journal = body.formType === 'journal'
    // A bill teaches nothing: the same vendor's next receipt is usually the payment of it
    const learned = kind !== 'voucher' || body.formType === 'bill' ? {} : {
      direction: journal ? 'journal' : body.formType === 'expense' ? 'payment' : body.formType === 'transfer' ? 'transfer' : 'receipt',
      paymentAccountId: journal ? null : body.paymentAccountId ?? null,
      lines: {
        deleteMany: {},
        create: (body.lines as Record<string, any>[]).filter(l => l.accountId).map((l, i) => ({
          accountId: l.accountId, amount: journal ? 0 : r2(Number(l.amount) || 0), debit: journal ? r2(Number(l.debit) || 0) : 0,
          credit: journal ? r2(Number(l.credit) || 0) : 0, description: l.description || null, sort: i,
        })),
      },
    }
    await this.prisma.inboxItem.update({ where: { id }, data: { ...learned, status: 'posted', voucherId: made[0].id, reviewedById: userId, error: null } })
    return this.one(id)
  }

  /** Post: the voucher gets its real number and goes into the books. An item still in review is added first, in one step. */
  async post(id: string, userId: string) {
    let item = await this.item(id)
    if (item.status === 'review') { await this.add(id, userId); item = await this.item(id) }   // if posting then fails, it waits in For review as a draft
    if (item.status !== 'draft' || !item.voucherId) fail('Only items waiting for review can be posted.')
    // An entry on a payroll-linked ledger needs its employees picked, which only Record Transaction asks (user, 2026-12-14)
    const links = await this.payroll.links()
    const linked = new Set([links.payableGlId, ...links.items.map(i => i.accountId)])
    if (await this.prisma.voucherLine.findFirst({ where: { voucherId: item.voucherId!, accountId: { in: [...linked].filter((x): x is string => !!x) } }, select: { id: true } })) {
      fail('This entry is on a ledger linked to payroll. Open it to pick the employees it is for, then post it there.')
    }
    await this.acc.vouchersPost(item.voucherId!)
    await this.prisma.inboxItem.update({ where: { id }, data: { status: 'posted' } })
    return this.one(id)
  }

  /** Send back: the draft voucher is removed (it was never posted) and the item returns to review. */
  back(id: string) { return this.dropDraft(id, 'review') }

  /** Delete draft: the draft voucher is removed; the WhatsApp item (and its receipt) moves to Excluded, where it can be restored. */
  deleteDraft(id: string) { return this.dropDraft(id, 'excluded') }

  private async dropDraft(id: string, status: 'review' | 'excluded') {
    const item = await this.item(id)
    if (item.status !== 'draft' || !item.voucherId) fail('Only drafts can be sent back or deleted.')
    const v = await this.prisma.voucher.findUnique({ where: { id: item.voucherId! }, select: { status: true } })
    if (v && v.status !== 'draft') fail('This voucher is already posted.')
    await this.prisma.$transaction([
      this.prisma.accountingAttachment.deleteMany({ where: { attachableType: 'voucher', attachableId: item.voucherId! } }),
      ...(v ? [this.prisma.voucher.delete({ where: { id: item.voucherId! } })] : []),
      this.prisma.inboxItem.update({ where: { id }, data: { status, voucherId: null } }),
    ])
    return this.one(id)
  }

  /** Exclude: an item waiting for review, or a posted one (user, 2026-12-11), whose vouchers then leave the books, so Restore cannot post it twice. */
  async exclude(id: string) {
    const item = await this.item(id)
    if (!['review', 'reading', 'posted'].includes(item.status)) fail('Only items waiting for review or posted can be excluded.')
    await this.prisma.$transaction(async tx => {
      await this.dropVouchers(tx, item)
      await tx.inboxItem.update({ where: { id }, data: { status: 'excluded', voucherId: null } })
    })
    return this.one(id)
  }

  /**
   * Reopen (user, 2026-12-11): a posted entry made on Pay Bills or Deposit, which are not edited in place,
   * goes back to For review with its vouchers out of the books, to be recorded again on the same screens.
   */
  async reopen(id: string) {
    const item = await this.item(id)
    if (item.status !== 'posted') fail('Only posted entries can be reopened.')
    await this.prisma.$transaction(async tx => {
      await this.dropVouchers(tx, item)
      await tx.inboxItem.update({ where: { id }, data: { status: 'review', voucherId: null } })
    })
    return this.one(id)
  }

  /** Takes every voucher an item made out of the books (Pay Bills makes one per vendor, each with the receipt). */
  private async dropVouchers(tx: Prisma.TransactionClient, item: { voucherId: string | null; fileKey: string | null }) {
    if (!item.voucherId) return []
    const ids = new Set([item.voucherId])
    if (item.fileKey) {
      for (const a of await tx.accountingAttachment.findMany({ where: { attachableType: 'voucher', filePath: item.fileKey }, select: { attachableId: true } })) ids.add(a.attachableId)
    }
    return this.acc.vouchersDeleteIn(tx, [...ids])
  }

  /**
   * Delete (user, 2026-12-11): a posted or excluded item leaves the inbox for good, and a posted one's
   * vouchers leave the books with it. The inbox row is kept as 'deleted'. A 'deleted' item still holding a voucher (deleted before
   * vouchers went too) may be deleted again to take it out.
   */
  async remove(id: string) {
    const item = await this.item(id)
    if (!['posted', 'excluded'].includes(item.status) && !(item.status === 'deleted' && item.voucherId)) fail('Only posted or excluded items can be deleted.')
    return this.prisma.$transaction(async tx => {
      const vouchers = await this.dropVouchers(tx, item)
      await tx.inboxItem.update({ where: { id }, data: { status: 'deleted', voucherId: null } })
      return { id, vouchers }
    })
  }

  async restore(id: string) {
    const item = await this.item(id)
    if (item.status !== 'excluded') fail('Only excluded items can be restored.')
    await this.prisma.inboxItem.update({ where: { id }, data: { status: 'review', error: null } })
    return this.one(id)
  }

  /** Read again: the worker asks the AI once more (for example after a key was added). */
  async retry(id: string) {
    const item = await this.item(id)
    if (item.status !== 'review') fail('Only items waiting for review can be read again.')
    await this.prisma.inboxItem.update({ where: { id }, data: { status: 'reading', attempts: 0, error: null, nextTryAt: new Date() } })
    return this.one(id)
  }

  /** Add, post or exclude several at once; each one succeeds or reports why not. */
  async bulk(b: Record<string, any>, userId: string) {
    const action = V.oneOf(b.action, 'Action', ['add', 'post', 'exclude', 'delete'] as const, { required: true })!
    const ids: string[] = Array.isArray(b.ids) ? b.ids.filter((x: unknown) => typeof x === 'string').slice(0, 200) : []
    const results: { id: string; ok: boolean; error?: string }[] = []
    for (const id of ids) {
      try {
        if (action === 'add') await this.add(id, userId)
        else if (action === 'post') await this.post(id, userId)
        else if (action === 'delete') await this.deleteDraft(id)
        else await this.exclude(id)
        results.push({ id, ok: true })
      } catch (e: any) {
        results.push({ id, ok: false, error: e?.response?.message ?? e?.message ?? 'Failed' })
      }
    }
    return { done: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok) }
  }

  // ── Rules (like QuickBooks bank rules) ──────────────────────────────────────

  async rules() {
    const rows = await this.prisma.inboxRule.findMany({ orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] })
    return rows.map(r => ({ ...r, minAmount: r.minAmount === null ? null : num(r.minAmount), maxAmount: r.maxAmount === null ? null : num(r.maxAmount) }))
  }

  /** Creates or edits a rule. It needs something to match on (payee, words or an amount) and something to set. */
  async saveRule(id: string | null, b: Record<string, any>, userId: string) {
    const data = {
      name: V.str(b.name, 'Name', { required: true, max: 120 })!,
      priority: V.int(b.priority, 'Priority', { min: 1 }) ?? 100,
      isActive: V.bool(b.isActive) ?? true,
      direction: V.oneOf(b.direction, 'Type', ['payment', 'receipt'] as const) ?? null,
      payeeContains: V.str(b.payeeContains, 'Payee contains', { max: 120 }) ?? null,
      textContains: V.str(b.textContains, 'Description contains', { max: 120 }) ?? null,
      minAmount: V.num(b.minAmount, 'Amount from', { min: 0 }) ?? null,
      maxAmount: V.num(b.maxAmount, 'Amount to', { min: 0 }) ?? null,
      accountId: V.str(b.accountId, 'Account') ?? null,
      paymentAccountId: V.str(b.paymentAccountId, 'Paid from or into account') ?? null,
      partyId: V.str(b.partyId, 'Party') ?? null,
      memo: V.str(b.memo, 'Memo', { max: 500 }) ?? null,
      autoAdd: V.bool(b.autoAdd) ?? false,
    }
    if (!data.payeeContains && !data.textContains && data.minAmount === null && data.maxAmount === null) fail('Set at least one condition: payee, words in the description, or an amount.')
    if (!data.accountId && !data.paymentAccountId && !data.partyId) fail('Set what the rule chooses: an account, the paid from or into account, or a party.')
    if (data.minAmount !== null && data.maxAmount !== null && data.minAmount > data.maxAmount) fail('"Amount from" is more than "Amount to".')
    if (data.autoAdd && (!data.accountId || !data.paymentAccountId)) fail('To add by itself the rule needs both the account and the paid from or into account.')
    if (id) {
      if (!(await this.prisma.inboxRule.findUnique({ where: { id } }))) throw new NotFoundException('Rule not found.')
      await this.prisma.inboxRule.update({ where: { id }, data })
    } else {
      await this.prisma.inboxRule.create({ data: { ...data, createdById: userId } })
    }
    return this.rules()
  }

  async deleteRule(id: string) {
    if (!(await this.prisma.inboxRule.findUnique({ where: { id } }))) throw new NotFoundException('Rule not found.')
    await this.prisma.inboxRule.delete({ where: { id } })
    return this.rules()
  }

  /**
   * "Make this a rule?": payees whose last 3 added items all went to the same account, with no rule
   * for them yet and not dismissed.
   */
  async ruleSuggestions() {
    const [items, rules, dismissedRaw] = await Promise.all([
      this.prisma.inboxItem.findMany({
        where: { status: { in: ['draft', 'posted'] }, payeeKey: { not: null }, direction: { in: ['payment', 'receipt'] } },
        select: { payee: true, payeeKey: true, direction: true, lines: { select: { accountId: true, amount: true }, orderBy: { amount: 'desc' }, take: 1 } },
        orderBy: { updatedAt: 'desc' }, take: 2000,
      }),
      this.prisma.inboxRule.findMany({ select: { payeeContains: true } }),
      this.setting('rules.dismissed'),
    ])
    const dismissed: string[] = (() => { try { return JSON.parse(dismissedRaw ?? '[]') } catch { return [] } })()
    const covered = (payee: string) => rules.some(r => r.payeeContains && payee.toLowerCase().includes(r.payeeContains.toLowerCase()))
    const byPayee = new Map<string, typeof items>()
    for (const i of items) byPayee.set(i.payeeKey!, [...(byPayee.get(i.payeeKey!) ?? []), i])
    const out: { payee: string; payeeKey: string; direction: string; accountId: string; times: number }[] = []
    for (const [key, list] of byPayee) {
      const last3 = list.slice(0, 3), acc = last3[0]?.lines[0]?.accountId
      if (last3.length < 3 || !acc || last3.some(i => i.lines[0]?.accountId !== acc || i.direction !== last3[0].direction)) continue
      if (dismissed.includes(key) || covered(last3[0].payee ?? key)) continue
      out.push({ payee: last3[0].payee ?? key, payeeKey: key, direction: last3[0].direction!, accountId: acc, times: list.length })
    }
    const names = new Map((await this.prisma.account.findMany({ where: { id: { in: out.map(o => o.accountId) } }, select: { id: true, accountName: true } })).map(a => [a.id, a.accountName]))
    return out.slice(0, 5).map(o => ({ ...o, accountName: names.get(o.accountId) ?? '' }))
  }

  async dismissSuggestion(b: Record<string, any>) {
    const key = V.str(b.payeeKey, 'Payee', { required: true, max: 200 })!
    const current: string[] = []
    try { current.push(...JSON.parse((await this.setting('rules.dismissed')) ?? '[]')) } catch { /* start a new list */ }
    await this.save('rules.dismissed', JSON.stringify([...new Set([...current, key])].slice(-500)))
    return this.ruleSuggestions()
  }

  // ── Settings and the WhatsApp link ──────────────────────────────────────────

  async settings() {
    const [gemini, groq, replies, words] = await Promise.all([this.setting('gemini.key'), this.setting('groq.key'), this.setting('inbox.replies'), loadWords(this.prisma)])
    const masked = (k: string | null) => (k ? `••••${k.slice(-4)}` : null)
    return { geminiKey: masked(gemini), groqKey: masked(groq), replies: replies !== 'off', words }
  }

  async saveSettings(b: Record<string, any>) {
    for (const [field, key] of [['geminiKey', 'gemini.key'], ['groqKey', 'groq.key']] as const) {
      if (b[field] === undefined) continue
      const v = V.str(b[field], field === 'geminiKey' ? 'Gemini key' : 'Groq key', { max: 200 })
      await this.save(key, (v ?? '').trim())
    }
    if (b.replies !== undefined) await this.save('inbox.replies', V.bool(b.replies) === false ? 'off' : 'on')
    // The three first words (user, 2026-12-15): one word each, all different, never "Skip"
    if (b.words !== undefined) {
      const w = V.obj(b.words, 'Words') ?? {}
      const next = { ...(await loadWords(this.prisma)) }
      for (const i of ['entry', 'question', 'action'] as const) {
        if (w[i] === undefined) continue
        const v = String(w[i] ?? '').trim()
        if (!/^[A-Za-z][A-Za-z0-9]{1,19}$/.test(v)) fail('Each word must be one word of 2 to 20 letters or digits, starting with a letter.')
        if (v.toLowerCase() === 'skip') fail('"Skip" is kept for messages to leave out.')
        next[i] = v
      }
      if (new Set(Object.values(next).map(v => v.toLowerCase())).size < 3) fail('The three words must be different.')
      for (const i of ['entry', 'question', 'action'] as const) await this.save(WORD_KEYS[i], next[i])
    }
    return this.settings()
  }

  /** The link state. Only the Admin gets the QR, the phone and the full chat list; others see if it runs. */
  async whatsapp(admin = true) {
    const keys = ['wa.status', 'wa.qr', 'wa.phone', 'wa.error', 'wa.heartbeat', 'wa.wanted']
    const rows = await this.prisma.appSetting.findMany({ where: { key: { in: keys } } })
    const get = (k: string) => rows.find(r => r.key === k)?.value ?? ''
    const beat = Date.parse(get('wa.heartbeat'))
    const chats = await this.prisma.waChat.findMany({ where: admin ? {} : { linked: true }, orderBy: [{ linked: 'desc' }, { isGroup: 'desc' }, { name: 'asc' }] })
    return {
      running: !!beat && Date.now() - beat < 30_000,   // the worker writes a heartbeat every 3 s
      status: get('wa.status') || 'off', qr: admin ? get('wa.qr') || null : null, phone: admin ? get('wa.phone') || null : null,
      error: get('wa.error') || null, wanted: get('wa.wanted') === 'on',
      chats: chats.map(c => ({ id: c.id, name: c.name, isGroup: c.isGroup, linked: c.linked, linkedAt: c.linkedAt, answers: c.answers })),
    }
  }

  async connect() { await this.save('wa.wanted', 'on'); await this.save('wa.error', ''); return this.whatsapp() }
  async pause() { await this.save('wa.wanted', 'off'); return this.whatsapp() }
  async logout() { await this.save('wa.logout', '1'); return this.whatsapp() }
  /** Asks the worker to fetch the groups and saved contacts again, without a new link. */
  async refresh() { await this.save('wa.refresh', '1'); return this.whatsapp() }

  /**
   * Link or unlink a chat (only messages sent after it was linked are read), and whether it may ask
   * questions about the books (off until allowed; unlinking switches it off too).
   */
  async linkChat(id: string, b: Record<string, any>) {
    const chat = await this.prisma.waChat.findUnique({ where: { id } })
    if (!chat) throw new NotFoundException('Chat not found.')
    const linked = b.linked !== undefined ? V.bool(b.linked) ?? false : chat.linked
    const answers = linked && (b.answers !== undefined ? V.bool(b.answers) ?? false : chat.answers)
    await this.prisma.waChat.update({ where: { id }, data: { linked, answers, linkedAt: linked ? (chat.linked ? chat.linkedAt : new Date()) : null } })
    return this.whatsapp()
  }

  /** Links a person's chat by phone number (with country code), for one WhatsApp has not named yet. */
  async linkNumber(b: Record<string, any>) {
    const digits = String(b.phone ?? '').replace(/\D/g, '').replace(/^00/, '')
    if (digits.length < 8 || digits.length > 15) throw new BadRequestException('Type the number with its country code, for example 923001234567.')
    const jid = `${digits}@s.whatsapp.net`
    const chat = await this.prisma.waChat.findUnique({ where: { jid } })
    if (chat) return this.linkChat(chat.id, { linked: true })
    await this.prisma.waChat.create({ data: { jid, name: `+${digits}`, isGroup: false, linked: true, linkedAt: new Date() } })
    return this.whatsapp()
  }
}
