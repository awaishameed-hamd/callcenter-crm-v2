import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { CustomerStatus, Role, CANCEL_REASONS, FRONTER, UNVERIFIED_STATUSES } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail, defined, pageArgs, toPage, FieldErrors } from '../../common/utils/validate'
import { dateOnly, fmtStamp, PKT_TZ, US_TZ } from '../../common/utils/time'
import { assertSaleReviewer } from '../../common/utils/staff-policy'
import { VerticalsService } from '../verticals/verticals.service'
import { searchFilter } from '../../common/crypto/crypto'

type Actor = { id: string; role: Role; managerType?: string | null; agentType?: string | null }

const FINAL_ROLES: Role[] = [Role.ADMIN, Role.DIRECTOR]
const REVIEW_ROLES: Role[] = [Role.ADMIN, Role.DIRECTOR, Role.MANAGER]
const REJECTED: string[] = [CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED, CustomerStatus.AGENT_REJECTED]

export function clientSelect(role: Role) {
  const full = FINAL_ROLES.includes(role)
  return {
    select: {
      id: true, didCode: true, rateType: true, saleType: true,
      ...(full ? { companyName: true, rateOfSaleAmount: true } : {}),
    },
  } satisfies Prisma.Customer$clientArgs
}

const AGENT_SELECT = { select: { id: true, userCode: true, displayName: true } } satisfies Prisma.UserDefaultArgs

/**
 * The sales a person may see. Agents: the ones they sent, and a fronter the ones they started. Everyone else: only sales
 * that are past the verifier, so a fronter's sale shows in no report or count before that (user, 2026-12-19).
 */
export function saleScope(a: { id: string; role: Role }): Prisma.CustomerWhereInput {
  const sentOn = { status: { notIn: UNVERIFIED_STATUSES } }
  return a.role === Role.AGENT ? { OR: [{ fronterId: a.id }, { agentId: a.id, ...sentOn }] } : sentOn
}

/** A web address only: it is opened by a click in the reports, so nothing else may be saved as one. */
function readRecordingLink(v: unknown) {
  const link = V.str(v, 'Recording link', { max: 2000 })
  if (link && !/^https?:\/\/\S+$/i.test(link)) fail('Recording link must be one full link, starting with http:// or https://')
  return link
}

/** Snapshot fields are commercial data; managers and agents never receive them. */
function maskSnapshot<T extends Record<string, unknown>>(row: T, role: Role): T {
  if (FINAL_ROLES.includes(role)) return row
  const { saleCompanyName, saleRateAmount, saleRateType, recordingLink, ...rest } = row
  return (role === Role.AGENT ? rest : { ...rest, recordingLink }) as unknown as T
}

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService, private verticals: VerticalsService) {}

  private include(role: Role) {
    return { client: clientSelect(role), agent: AGENT_SELECT, fronter: AGENT_SELECT } satisfies Prisma.CustomerInclude
  }

  async findAll(actor: Actor, q: Record<string, string | undefined>) {
    const where: Prisma.CustomerWhereInput = { AND: [saleScope(actor)] }
    const status = q.status?.toUpperCase()
    if (status && status in CustomerStatus) where.status = status as CustomerStatus
    // Both open queues at once: waiting on a manager or waiting on final approval
    else if (status === 'AWAITING') where.status = { in: [CustomerStatus.PENDING, CustomerStatus.APPROVED] }
    if (q.search) {
      // Names and phones are encrypted: whole name words or the full phone number (keyed search tokens)
      where.searchIdx = searchFilter(q.search) ?? { has: 'none' }
    }
    if (q.did) where.client = { didCode: q.did }
    const { skip, take, page } = pageArgs(q.page, 100)
    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({ where, include: this.include(actor.role), orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.customer.count({ where }),
    ])
    return toPage(rows.map(r => maskSnapshot(r, actor.role)), total, page, take)
  }

  async counts(actor: Actor) {
    // Everyone's sales are counted one status at a time, each from its own part of the index: 8 times as fast on 300,000 sales
    const rows = actor.role === Role.AGENT
      ? (await this.prisma.customer.groupBy({ by: ['status'], where: saleScope(actor), _count: { _all: true } })).map(r => ({ status: r.status as string, n: r._count._all }))
      : await this.prisma.$queryRaw<{ status: string; n: number }[]>`
          SELECT s.status::text AS status, (SELECT COUNT(*)::int FROM customers c WHERE c.status = s.status) AS n
          FROM unnest(enum_range(NULL::"CustomerStatus")) s(status)
          WHERE s.status::text NOT IN (${Prisma.join(UNVERIFIED_STATUSES)})`
    const out: Record<string, number> = Object.fromEntries(Object.values(CustomerStatus).map(s => [s, 0]))
    for (const r of rows) out[r.status] = r.n
    out.ALL = rows.reduce((s, r) => s + r.n, 0)
    // A verifier's badge: every fronter's sale still waiting
    if (this.verifies(actor)) out.WITH_VERIFIER = await this.prisma.customer.count({ where: { status: CustomerStatus.WITH_VERIFIER } })
    return out
  }

  /**
   * The New Sale form, checked against the Sale Form settings. A fronter sends what the call gave them: names, phone and
   * vertical are enough. The verifier who completes it fills every required field.
   */
  private async readForm(b: Record<string, any>, fronter = false) {
    const settings = await this.prisma.formFieldSetting.findMany({ where: { formType: 'sale', isVisible: true } })
    const label = (key: string, fallback: string) => settings.find(s => s.fieldKey === key)?.label ?? fallback
    const required = new Set(fronter ? ['vertical_type', 'phone'] : settings.filter(s => s.isRequired).map(s => s.fieldKey))
    required.add('first_name').add('last_name')
    const req = (key: string) => required.has(key)

    const E = new FieldErrors()
    const verticalType = E.run('vertical_type', () => V.str(b.verticalType, label('vertical_type', 'Vertical type'), { required: req('vertical_type'), max: 50 }))
    const data = {
      firstName:       E.run('first_name',       () => V.str(b.firstName, label('first_name', 'First name'), { required: true, max: 100 })),
      midName:         E.run('mid_name',         () => V.str(b.midName, label('mid_name', 'Middle name'), { required: req('mid_name'), max: 100 })),
      lastName:        E.run('last_name',        () => V.str(b.lastName, label('last_name', 'Last name'), { required: true, max: 100 })),
      age:             E.run('age',              () => V.int(b.age, label('age', 'Age'), { required: req('age'), min: 0, max: 130 })),
      dateOfBirth:     E.run('date_of_birth',    () => V.date(b.dateOfBirth, label('date_of_birth', 'Date of birth'), { required: req('date_of_birth') })),
      phone:           E.run('phone',            () => V.str(b.phone, label('phone', 'Phone'), { required: req('phone'), max: 30 })),
      address:         E.run('address',          () => V.str(b.address, label('address', 'Address'), { required: req('address') })),
      city:            E.run('city',             () => V.str(b.city, label('city', 'City'), { required: req('city'), max: 100 })),
      state:           E.run('state',            () => V.str(b.state, label('state', 'State'), { required: req('state'), max: 100 })),
      postalCode:      E.run('postal_code',      () => V.str(b.postalCode, label('postal_code', 'Postal code'), { required: req('postal_code'), max: 20 })),
      verticalType,
      verticalOther:   E.run('vertical_other',   () => V.str(b.verticalOther, 'Vertical other', { max: 255 })),
      didComments:     E.run('did_comments',     () => V.str(b.didComments, label('did_comments', 'Comments'), { required: req('did_comments') })),
      reason:          E.run('reason',           () => V.str(b.reason, label('reason', 'Reason'), { required: req('reason'), max: 50 })),
    }
    // The vertical must be one of the active verticals; only the "Other" vertical goes without a DID
    const vertical = verticalType ? await this.verticals.find(verticalType) : null
    // Agents no longer submit to "Other" (user, 2026-12-14), so every new sale has a DID
    if (verticalType && (!vertical || !vertical.isActive || vertical.isOther)) E.add('vertical_type', 'Please choose one of the listed verticals.')
    const clientId = E.run('client_id', () => V.str(b.clientId, label('client_id', 'DID'), { required: !fronter }))
    if (clientId) {
      const client = await this.prisma.client.findUnique({ where: { id: clientId }, select: { isActive: true } })
      if (!client?.isActive) E.add('client_id', 'The selected DID is invalid.')
    }
    const extra = E.run('extra_fields', () => V.obj(b.extraFields, 'Extra fields'))
    E.throwIfAny()
    return {
      ...data,
      firstName:   data.firstName!,
      lastName:    data.lastName!,
      dateOfBirth: data.dateOfBirth ? dateOnly(data.dateOfBirth) : null,
      clientId:    clientId ?? null,
      extraFields: extra && Object.keys(extra).length ? (extra as Prisma.InputJsonValue) : undefined,
    }
  }

  private submittedNow() {
    const now = new Date()
    return { createdAt: now, submittedAtPak: fmtStamp(now, PKT_TZ, 'PKT'), submittedAtEst: fmtStamp(now, US_TZ, 'EST') }
  }

  async create(actor: Actor, b: Record<string, any>) {
    if (actor.role !== Role.AGENT) throw new ForbiddenException('Only agents can submit sales.')
    const fronter = actor.agentType === FRONTER
    const form = await this.readForm(b, fronter)
    const seq = await this.prisma.sequenceCounter.upsert({
      where:  { key: 'customerCode' },
      update: { value: { increment: 1 } },
      create: { key: 'customerCode', value: 1 },
    })

    const customer = await this.prisma.customer.create({
      data: {
        ...form, ...this.submittedNow(),
        customerCode:    `C${String(seq.value).padStart(7, '0')}`,
        agentId:         actor.id,
        // A fronter's sale waits for a verifier; only the verifier can cancel it
        ...(fronter
          ? { fronterId: actor.id, transferredFrom: FRONTER, reason: null, status: CustomerStatus.WITH_VERIFIER }
          : { transferredFrom: 'Bots', status: form.reason ? CustomerStatus.AGENT_REJECTED : CustomerStatus.PENDING }),
      },
      include: { client: { select: { id: true, didCode: true } } },
    })
    return { customer }
  }

  private verifies(actor: Actor) { return actor.role === Role.AGENT && actor.agentType !== FRONTER }
  private assertVerifier(actor: Actor) {
    if (!this.verifies(actor)) throw new ForbiddenException('Only a verifier can take a fronter\'s sale.')
  }

  /** Fronters' sales waiting for a verifier, newest first. */
  async fronted(actor: Actor) {
    this.assertVerifier(actor)
    // shortcut: the newest 200, as calls are taken within minutes; add pages if the queue ever grows past that
    return this.prisma.customer.findMany({ where: { status: CustomerStatus.WITH_VERIFIER }, include: this.include(actor.role), orderBy: { createdAt: 'desc' }, take: 200 })
  }

  /** Only while it is still waiting, so two verifiers cannot both take one sale. */
  private async take(actor: Actor, id: string, data: Prisma.CustomerUncheckedUpdateInput) {
    try {
      await this.prisma.customer.update({ where: { id, status: CustomerStatus.WITH_VERIFIER }, data: { ...data, agentId: actor.id } })
    } catch (e) {
      if ((e as { code?: string }).code === 'P2025') fail('This sale is no longer waiting. Another verifier has taken it.')
      throw e
    }
    return { id }
  }

  /** The verifier completes the fronter's form: the sale is theirs from here, dated now, and goes to the manager. */
  async verify(actor: Actor, id: string, b: Record<string, any>) {
    this.assertVerifier(actor)
    const form = await this.readForm(b)
    return this.take(actor, id, { ...form, ...this.submittedNow(), reason: null, status: CustomerStatus.PENDING })
  }

  async verifierReject(actor: Actor, id: string, b: Record<string, any>) {
    this.assertVerifier(actor)
    const reason = V.str(b.reason, 'Reason of cancellation', { required: true, max: 50 })!
    const didComments = V.str(b.didComments, 'Comments')
    return this.take(actor, id, { status: CustomerStatus.VERIFIER_REJECTED, reason, disapprovedAt: new Date(), ...(didComments ? { didComments } : {}) })
  }

  /** For managers and above: a sale still with the verifier is not theirs to open. */
  private async load(id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, include: { client: true } })
    if (!c || (UNVERIFIED_STATUSES as string[]).includes(c.status)) throw new NotFoundException('Customer not found.')
    return c
  }

  /** To edit or delete: once the director has approved a sale, managers may only look at it (user, 2026-12-19). */
  private async loadToChange(actor: Actor, id: string) {
    const c = await this.load(id)
    if (actor.role === Role.MANAGER && c.status === CustomerStatus.FINAL_APPROVED) throw new ForbiddenException('The director has approved this sale, so only a director or admin can change or delete it.')
    return c
  }

  private async respond(id: string, role: Role) {
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id }, include: this.include(role) })
    return { customer: maskSnapshot(customer, role) }
  }

  async update(actor: Actor, id: string, b: Record<string, any>) {
    if (!REVIEW_ROLES.includes(actor.role)) throw new ForbiddenException('Forbidden.')
    const current = await this.loadToChange(actor, id)
    const clientId = V.str(b.clientId, 'DID')
    if (clientId && !(await this.prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }))) fail('The selected DID is invalid.')
    const dob = V.date(b.dateOfBirth, 'Date of birth')
    // An edited sale may keep a vertical that has since been turned off, but it must exist
    const verticalType = V.str(b.verticalType, 'Vertical type', { max: 50 })
    if (verticalType && !(await this.verticals.find(verticalType))) fail('Please choose one of the listed verticals.')
    const data = defined({
      firstName:       V.str(b.firstName, 'First name', { max: 100 }) ?? undefined,
      midName:         V.str(b.midName, 'Middle name', { max: 100 }),
      lastName:        V.str(b.lastName, 'Last name', { max: 100 }) ?? undefined,
      dateOfBirth:     dob === undefined ? undefined : dob === null ? null : dateOnly(dob),
      phone:           V.str(b.phone, 'Phone', { max: 30 }),
      address:         V.str(b.address, 'Address'),
      city:            V.str(b.city, 'City', { max: 100 }),
      state:           V.str(b.state, 'State', { max: 100 }),
      postalCode:      V.str(b.postalCode, 'Postal code', { max: 20 }),
      verticalType:    verticalType,
      verticalOther:   V.str(b.verticalOther, 'Vertical other', { max: 255 }),
      clientId,
      didComments:     V.str(b.didComments, 'Comments'),
      transferredFrom: V.str(b.transferredFrom, 'Transferred from', { max: 255 }),
      verifiersPart:   V.str(b.verifiersPart, 'Verifiers part', { max: 255 }),
      leadIdTimestamp: V.str(b.leadIdTimestamp, 'Lead ID timestamp', { max: 255 }),
      reason:          V.str(b.reason, 'Reason', { max: 50 }),
      qaComments:      V.str(b.qaComments, 'QA comments', { max: 2000 }),
      recordingLink:   readRecordingLink(b.recordingLink),
    })
    await this.prisma.customer.update({ where: { id }, data: { ...data, ...(await this.rejectionByEdit(actor, current, data)) } as Prisma.CustomerUncheckedUpdateInput })
    return this.respond(id, actor.role)
  }

  /**
   * Choosing a Reason of Cancellation while editing rejects the sale: it becomes Rejected by
   * Manager, exactly as if the manager had pressed Reject with that reason. A sale that is already
   * rejected keeps its status; only its rejection reason follows the new choice.
   */
  private async rejectionByEdit(actor: Actor, c: Awaited<ReturnType<CustomersService['load']>>, data: { reason?: string | null; clientId?: string | null }) {
    const reason = data.reason
    if (!reason || reason === c.reason && REJECTED.includes(c.status)) return {}
    if (REJECTED.includes(c.status)) {
      // Keep any note typed after the old reason ("No LA: called twice" -> "Hangup: called twice")
      if (c.status !== CustomerStatus.DISAPPROVED) return {}
      const note = c.reason && c.managerNote?.startsWith(c.reason) ? c.managerNote.slice(c.reason.length) : ''
      return { managerNote: `${reason}${note}`.slice(0, 255) }
    }
    const billed = await this.prisma.invoiceItem.findFirst({ where: { customerId: c.id, invoice: { status: { not: 'CANCELLED' } } }, select: { invoice: { select: { invoiceNumber: true } } } })
    if (billed) fail(`This sale is on invoice ${billed.invoice.invoiceNumber}. Remove it from the invoice before rejecting it.`)
    const clientId = data.clientId !== undefined ? data.clientId : c.clientId
    const client = clientId ? await this.prisma.client.findUnique({ where: { id: clientId } }) : null
    return {
      status: CustomerStatus.DISAPPROVED, managerId: actor.id, managerNote: reason, disapprovedAt: new Date(),
      ...this.snapshot(client),
    }
  }

  async approve(actor: Actor, id: string, b: Record<string, any>) {
    assertSaleReviewer(actor)
    const c = await this.load(id)
    if (c.status !== CustomerStatus.PENDING) fail('Only pending customers can be approved.')
    const qaComments = V.str(b.qaComments, 'QA comments', { max: 2000 }) ?? null  // optional
    await this.prisma.customer.update({
      where: { id },
      data:  { status: CustomerStatus.APPROVED, managerId: actor.id, approvedAt: new Date(), qaComments, recordingLink: readRecordingLink(b.recordingLink) },
    })
    return this.respond(id, actor.role)
  }

  async reject(actor: Actor, id: string, b: Record<string, any>) {
    assertSaleReviewer(actor)
    const c = await this.load(id)
    if (c.status !== CustomerStatus.PENDING) fail('Only pending customers can be rejected.')
    const reason      = V.oneOf(b.reason, 'Reason of cancellation', CANCEL_REASONS)
    const managerNote = V.str(b.managerNote, 'Manager note', { required: true, max: 255 })!
    const qaComments  = V.str(b.qaComments, 'QA comments', { max: 2000 }) ?? null  // optional
    await this.prisma.customer.update({
      where: { id },
      data: {
        status: CustomerStatus.DISAPPROVED, managerId: actor.id, managerNote, qaComments, recordingLink: readRecordingLink(b.recordingLink),
        ...(reason ? { reason } : {}),
        disapprovedAt: new Date(),
        ...this.snapshot(c.client),
      },
    })
    return this.respond(id, actor.role)
  }

  async finalApprove(actor: Actor, id: string, b: Record<string, any>) {
    const c = await this.load(id)
    if (c.status !== CustomerStatus.APPROVED) fail('Customer must be manager-approved before final approval.')
    const variable = c.client?.rateType === 'variable'
    const entered = V.num(b.saleRateAmount, 'Rate amount', { required: variable, min: 0 })
    await this.prisma.customer.update({
      where: { id },
      data: {
        status: CustomerStatus.FINAL_APPROVED, directorId: actor.id, finalApprovedAt: new Date(),
        ...this.snapshot(c.client),
        saleRateAmount: variable ? entered! : c.client?.rateOfSaleAmount ?? null,
      },
    })
    return this.respond(id, actor.role)
  }

  async finalReject(actor: Actor, id: string) {
    const c = await this.load(id)
    if (c.status !== CustomerStatus.APPROVED && c.status !== CustomerStatus.PENDING) fail('Cannot final-reject this record.')
    await this.prisma.customer.update({
      where: { id },
      data: {
        status: CustomerStatus.FINAL_DISAPPROVED, directorId: actor.id,
        reason: 'Rejected by Client', finalNote: 'Rejected by Client', finalDisapprovedAt: new Date(),
        ...this.snapshot(c.client),
      },
    })
    return this.respond(id, actor.role)
  }

  async remove(actor: Actor, id: string) {
    await this.loadToChange(actor, id)
    // Deleting would silently take the sale off an invoice (the line cascades), so a billed sale stays
    const billed = await this.prisma.invoiceItem.findFirst({ where: { customerId: id, invoice: { status: { not: 'CANCELLED' } } }, select: { invoice: { select: { invoiceNumber: true } } } })
    if (billed) fail(`This sale is on invoice ${billed.invoice.invoiceNumber}. Remove it from the invoice first.`)
    await this.prisma.customer.delete({ where: { id } })
    return { message: 'Record permanently deleted.' }
  }

  private snapshot(client: SnapshotClient | null) { return clientSnapshot(client) }
}

type SnapshotClient = { didCode: string | null; companyName: string; rateOfSaleAmount: Prisma.Decimal | null; rateType: string }

/** The client as it was at the moment of a reject or final action, frozen on the sale. */
export function clientSnapshot(client: SnapshotClient | null) {
  return {
    saleDidCode:     client?.didCode ?? null,
    saleCompanyName: client?.companyName ?? null,
    saleRateAmount:  client?.rateOfSaleAmount ?? null,
    saleRateType:    client?.rateType ?? null,
  }
}
