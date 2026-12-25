import { randomBytes } from 'crypto'
import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common'
import { Prisma, Role } from '@prisma/client'
import { hashSecret } from '../../common/crypto/password'
import { ManagerType, MANAGER_TYPES, AGENT_TYPES, SUPPORT_TYPES, IT_TYPES, DIRECTOR_TYPES, findBank, bankCodeOf, byStaffOrder, targetFor, withTarget } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail, defined, pageArgs, toPage, csvRow } from '../../common/utils/validate'
import { BUSINESS_TZ, dateOnly, fmtDateOnly, todayIn } from '../../common/utils/time'
import { readPersonFields, assertEmailReceivesMail } from '../../common/utils/profile-rules'
import { cleanCode, staffCode } from '../../common/utils/staff-code'
import { assertHrDesk } from '../../common/utils/staff-policy'
import { NOT_IN_TEAM } from '../interviews/interviews.service'

// Support staff are last: whoever can add agents can add them (the controller keeps agents out)
const HIERARCHY: Role[] = [Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT]
const ROLE_PREFIX: Partial<Record<Role, string>> = { [Role.DIRECTOR]: 'D', [Role.MANAGER]: 'M', [Role.AGENT]: 'A', [Role.SUPPORT]: 'S', [Role.IT]: 'I' }

export const USER_SELECT = {
  id: true, userCode: true, role: true, displayName: true,
  firstName: true, midName: true, lastName: true, fatherName: true,
  email: true, phone: true, dateOfBirth: true, dateOfJoining: true,
  department: true, agentType: true, managerType: true, experience: true,
  cnic: true, permanentAddress: true, currentAddress: true, address: true,
  bank: true, accountTitle: true, bankAccountNo: true, ibanNo: true,
  basicSalary: true, punctualityAllowance: true, travellingAllowance: true, otherAllowance: true, cplTargets: true,
  isActive: true, inactiveSince: true, profileLocked: true, attendanceApplicable: true,
  avatar: true, createdAt: true, extraFields: true,
} satisfies Prisma.UserSelect
/** My Team also shows the interview a person was hired from */
const TEAM_SELECT = { ...USER_SELECT, hiredFrom: { select: { id: true, position: true, completedAt: true } } } satisfies Prisma.UserSelect

type Actor = { id: string; role: Role }

/**
 * Bank comes from the listed banks (HR's bank codes) and is saved by its listed name, so everyone
 * spells it the same. A name typed before the list existed may stay until it is changed.
 */
export function readBank(v: unknown, current?: string | null) {
  const s = V.str(v, 'Bank', { max: 255 })
  if (s === undefined || s === null) return s
  const listed = findBank(s)
  if (listed) return listed.name
  if (current && s === current) return s
  fail('Choose the bank from the list.')
}

export function rolesBelow(role: Role): Role[] {
  const i = HIERARCHY.indexOf(role)
  return i === -1 ? [] : HIERARCHY.slice(i + 1)
}

export function attendanceApplies(role: Role, managerType?: string | null) {
  return role === Role.AGENT || role === Role.SUPPORT || role === Role.IT || (role === Role.MANAGER && managerType !== ManagerType.ACCOUNTANT)
}

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async nextCode(role: string) {
    const prefix = ROLE_PREFIX[role as Role]
    if (!prefix) fail('Invalid role.')
    const users = await this.prisma.user.findMany({
      where: { userCode: { startsWith: prefix } },   // whatever their role is now: an ID is never given twice
      select: { userCode: true },
    })
    const max = users.reduce((m, u) => Math.max(m, parseInt(u.userCode.slice(1), 10) || 0), 0)
    return { code: staffCode(prefix!, max + 1) }
  }

  private scopeRoles(actor: Actor): Role[] {
    if (actor.role === Role.ADMIN)    return HIERARCHY
    if (actor.role === Role.DIRECTOR) return [Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT]
    if (actor.role === Role.MANAGER)  return [Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT]
    throw new ForbiddenException('Forbidden.')
  }

  private listWhere(actor: Actor, q: Record<string, string | undefined>): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = { role: { in: this.scopeRoles(actor) } }
    if (q.role) where.role = q.role as Role
    if (q.role && !this.scopeRoles(actor).includes(q.role as Role)) where.role = { in: [] }
    const status = q.status ?? 'active'
    if (status === 'active')   where.isActive = true
    if (status === 'inactive') where.isActive = false
    // The search box is applied after reading (findAll): names and phones are encrypted
    return where
  }

  // Directors, managers, support staff, then agents (verifiers, fronters); by ID inside each (shared byStaffOrder)
  private sortByHierarchy<T extends { role: Role; userCode: string; agentType: string | null }>(rows: T[]): T[] {
    return rows.sort(byStaffOrder)
  }

  /** One person, only from the roles this viewer's My Team lists. */
  async findOne(actor: Actor, id: string) {
    const u = await this.prisma.user.findFirst({ where: { id, role: { in: this.scopeRoles(actor) } }, select: TEAM_SELECT })
    if (!u) throw new NotFoundException('This profile is not open to you.')
    return u
  }

  async findAll(actor: Actor, q: Record<string, string | undefined>) {
    const where = this.listWhere(actor, q)
    const term = q.search?.trim().toLowerCase()
    const all = await this.prisma.user.findMany({ where, select: TEAM_SELECT })
    const rows = this.sortByHierarchy(term ? all.filter(u => [u.userCode, u.displayName, u.firstName, u.lastName, u.email, u.phone].some(v => v?.toLowerCase().includes(term))) : all)
    if (q.format === 'csv') return this.exportCsv(rows)
    if (q.perPage === 'all') return rows
    const { skip, take, page } = pageArgs(q.page, 50)
    return toPage(rows.slice(skip, skip + take), rows.length, page, take)
  }

  private exportCsv(users: Prisma.UserGetPayload<{ select: typeof USER_SELECT }>[]) {
    const lines = [csvRow([
      'User ID', 'Role', 'Role Type', 'Display Name', 'Status', 'Inactive Since',
      'First Name', 'Middle Name', 'Last Name', 'Father Name', 'Email', 'Phone', 'Date of Birth', 'Date of Joining',
      'Department', 'Experience', 'CNIC', 'Permanent Address', 'Current Address',
      'Bank', 'Bank Code', 'Account Title', 'Account No.', 'IBAN No.',
      'Basic Salary', 'Punctuality Allowance', 'Travelling Allowance', 'Other Allowance', 'Total Package',
    ])]
    for (const u of users) {
      const total = [u.basicSalary, u.punctualityAllowance, u.travellingAllowance, u.otherAllowance]
        .reduce((s, v) => s + Number(v ?? 0), 0)
      lines.push(csvRow([
        u.userCode, u.role.charAt(0) + u.role.slice(1).toLowerCase(), u.agentType ?? u.managerType ?? '',
        u.displayName, u.isActive ? 'Active' : 'Inactive', fmtDateOnly(u.inactiveSince) ?? '',
        u.firstName, u.midName ?? '', u.lastName, u.fatherName ?? '', u.email ?? '', u.phone ?? '',
        fmtDateOnly(u.dateOfBirth) ?? '', fmtDateOnly(u.dateOfJoining) ?? '',
        u.department ?? '', u.experience ?? '', u.cnic ?? '', u.permanentAddress ?? '', u.currentAddress ?? '',
        u.bank ?? '', bankCodeOf(u.bank), u.accountTitle ?? '', u.bankAccountNo ?? '', u.ibanNo ?? '',
        u.basicSalary ?? '', u.punctualityAllowance ?? '', u.travellingAllowance ?? '', u.otherAllowance ?? '',
        total > 0 ? total : '',
      ]))
    }
    return { csv: lines.join('\n'), filename: `Users ${new Date().toISOString().slice(0, 10)}.csv` }
  }

  /** Department is Management or an active vertical (not "Other"); a person keeps the one they have even if
   *  that vertical was later switched off. */
  private async assertDepartment(dept: string | null | undefined, current?: string | null) {
    if (!dept || dept === 'Management' || dept === current) return
    const v = await this.prisma.vertical.findUnique({ where: { name: dept } })
    if (!v || !v.isActive || v.isOther) fail('Department must be Management or one of the active verticals.')
  }

  /** Field readers shared by create and update. */
  private readProfile(b: Record<string, any>, creating: boolean, currentBank?: string | null, emailRequired = creating) {
    const extra = V.obj(b.extraFields, 'Extra fields')
    const person = readPersonFields(b, creating, emailRequired)   // names, display name, email, phone, CNIC, experience, IBAN
    return defined({
      ...person,
      dateOfBirth:          this.toDate(V.date(b.dateOfBirth, 'Date of birth')),
      dateOfJoining:        this.toDate(V.date(b.dateOfJoining, 'Date of joining', { required: creating })),
      address:              V.str(b.address, 'Address'),
      permanentAddress:     V.str(b.permanentAddress, 'Permanent address'),
      currentAddress:       V.str(b.currentAddress, 'Current address'),
      department:           V.str(b.department, 'Department', { max: 40 }),   // checked against the verticals in assertDepartment
      agentType:            V.oneOf(b.agentType, 'Type', [...AGENT_TYPES, ...SUPPORT_TYPES, ...IT_TYPES, ...DIRECTOR_TYPES]),   // an agent's type, a support staff designation, or an IT / director type
      managerType:          V.oneOf(b.managerType, 'Manager type', MANAGER_TYPES),
      bank:                 readBank(b.bank, currentBank),
      bankAccountNo:        V.str(b.bankAccountNo, 'Account number', { max: 100 }),
      basicSalary:          V.num(b.basicSalary, 'Basic salary', { min: 0 }),
      punctualityAllowance: V.num(b.punctualityAllowance, 'Punctuality allowance', { min: 0 }),
      travellingAllowance:  V.num(b.travellingAllowance, 'Travelling allowance', { min: 0 }),
      otherAllowance:       V.num(b.otherAllowance, 'Other allowance', { min: 0 }),
      extraFields:          extra === null ? Prisma.DbNull : (extra as Prisma.InputJsonValue | undefined),
    })
  }

  /** The monthly CPL target, from the month chosen on; earlier months keep the target they had (user, 2026-12-18). */
  private readTarget(b: Record<string, any>, current?: Prisma.JsonValue): { cplTargets?: Prisma.InputJsonValue } {
    const n = V.int(b.cplTarget, 'Monthly target', { min: 1, max: 100000 })
    const now = todayIn(BUSINESS_TZ).slice(0, 7), from = V.str(b.cplTargetFrom, 'Applies from') ?? now
    if (n === undefined || n === targetFor(current, from)) return {}
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(from) || from < now) fail('The target can start from this month or a later one. Past months keep their target.')
    return { cplTargets: withTarget(current, from, n, now) }
  }

  private toDate(s: string | null | undefined) {
    return s === undefined ? undefined : s === null ? null : dateOnly(s)
  }

  private async assertUnique(userCode?: string, email?: string | null, ignoreId?: string) {
    if (userCode) {
      const u = await this.prisma.user.findUnique({ where: { userCode }, select: { id: true } })
      if (u && u.id !== ignoreId) fail('The username has already been taken.')
    }
    if (email) {
      const u = await this.prisma.user.findUnique({ where: { email }, select: { id: true } })
      if (u && u.id !== ignoreId) fail('The email has already been taken.')
    }
  }

  async create(actor: Actor, b: Record<string, any>) {
    const allowed = rolesBelow(actor.role)
    if (!allowed.length) throw new ForbiddenException('You are not allowed to create users.')

    const role = V.oneOf(b.role, 'Role', allowed, { required: true }) as Role
    // Support staff never sign in: they get a random password nobody knows
    const password = role === Role.SUPPORT ? randomBytes(24).toString('base64url') : V.str(b.password, 'Password', { required: true, min: 8 })!
    const userCode = cleanCode(V.str(b.userCode, 'Username', { max: 100 }) ?? (await this.nextCode(role)).code)
    const data = this.readProfile(b, true, null, role !== Role.SUPPORT)   // support staff need no email: they never sign in
    await this.assertDepartment(data.department as string | null | undefined)
    await assertEmailReceivesMail(data.email as string | null | undefined)
    await this.assertUnique(userCode, data.email as string | null | undefined)
    const interviewId = V.str(b.fromInterviewId, 'Interview')   // a selected candidate added to My Team
    if (interviewId) assertHrDesk(actor)
    const hashed = await hashSecret(password)

    return this.prisma.$transaction(async tx => {
      const made = await tx.user.create({
        data: {
          ...(data as Prisma.UserCreateInput),
          ...(role === Role.AGENT ? this.readTarget(b) : {}),
          userCode,
          role,
          password: hashed,
          createdBy: { connect: { id: actor.id } },
          attendanceApplicable: attendanceApplies(role, data.managerType as string | undefined),
        },
        select: USER_SELECT,
      })
      if (interviewId) {
        const { count } = await tx.interview.updateMany({ where: { id: interviewId, ...NOT_IN_TEAM }, data: { employeeId: made.id } })
        if (!count) fail('This candidate is not selected, or is in My Team already.')
        await tx.interviewEvent.create({ data: { interviewId, type: 'CONVERTED', actorId: actor.id, note: `Added to My Team as ${userCode}.` } })
      }
      return made
    })
  }

  private canEdit(actor: Actor, target: { role: Role }) {
    if (actor.role === Role.ADMIN)    return true
    if (actor.role === Role.DIRECTOR) return target.role === Role.MANAGER || target.role === Role.AGENT || target.role === Role.SUPPORT || target.role === Role.IT
    if (actor.role === Role.MANAGER)  return target.role === Role.AGENT || target.role === Role.SUPPORT || target.role === Role.IT
    return false
  }

  private canToggleActive(actor: Actor, target: { role: Role }) {
    if (actor.role === Role.ADMIN)    return true
    if (actor.role === Role.DIRECTOR) return target.role !== Role.ADMIN
    if (actor.role === Role.MANAGER)  return target.role === Role.AGENT || target.role === Role.SUPPORT || target.role === Role.IT
    return false
  }

  private async target(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, managerType: true, profileLocked: true, bank: true, department: true, cplTargets: true } })
    if (!u) throw new NotFoundException('User not found.')
    return u
  }

  async update(actor: Actor, id: string, b: Record<string, any>) {
    const user = await this.target(id)
    if (!this.canEdit(actor, user)) throw new ForbiddenException('Forbidden.')

    let role: Role | undefined
    if (b.role !== undefined && b.role !== user.role) {
      if (user.id === actor.id) fail('You cannot change your own role.')
      role = V.oneOf(b.role, 'Role', rolesBelow(actor.role), { required: true }) as Role
    }

    const typedCode = V.str(b.userCode, 'Username', { max: 100 })
    const userCode = typedCode ? cleanCode(typedCode) : undefined
    const password = V.str(b.password, 'Password', { min: 8 })
    const data = this.readProfile(b, false, user.bank)
    await this.assertDepartment(data.department as string | null | undefined, user.department)
    await assertEmailReceivesMail(data.email as string | null | undefined)
    await this.assertUnique(userCode, data.email as string | null | undefined, id)

    const nextRole = role ?? user.role
    const nextManagerType = data.managerType !== undefined ? (data.managerType as string | null) : user.managerType

    return this.prisma.user.update({
      where: { id },
      data: {
        ...(data as Prisma.UserUpdateInput),
        ...(nextRole === Role.AGENT ? this.readTarget(b, user.cplTargets) : {}),
        ...(userCode ? { userCode } : {}),
        ...(role ? { role } : {}),
        ...(password ? { password: await hashSecret(password) } : {}),
        ...(role || data.managerType !== undefined ? { attendanceApplicable: attendanceApplies(nextRole, nextManagerType) } : {}),
      },
      select: USER_SELECT,
    })
  }

  async deactivate(actor: Actor, id: string, inactiveSince: unknown) {
    const user = await this.target(id)
    if (!this.canToggleActive(actor, user)) throw new ForbiddenException('Forbidden.')
    if (user.id === actor.id) fail('You cannot deactivate your own account.')
    const since = V.date(inactiveSince, 'Inactive since', { required: true })!
    await this.prisma.user.update({ where: { id }, data: { isActive: false, inactiveSince: dateOnly(since) } })
    await this.prisma.refreshToken.deleteMany({ where: { userId: id } })
    return { message: 'User disabled.' }
  }

  /**
   * Permanent delete (argroup's rule): only someone you could create, never yourself, and never a
   * user whose sales are on record; disable those instead so the Sales Report keeps the agent.
   */
  async deletePermanently(actor: Actor, id: string) {
    if (id === actor.id) fail('You cannot delete your own account.')
    const user = await this.prisma.user.findUnique({
      where: { id }, select: { id: true, role: true, displayName: true, _count: { select: { submittedSales: true, frontedSales: true, approvedSales: true, finalActedSales: true, payrollEntries: true, attendances: true, leaveApplications: true, invoicesCreated: true, paymentsRecorded: true, vouchersCreated: true } } },
    })
    if (!user) throw new NotFoundException('User not found.')
    if (!this.canEdit(actor, user)) throw new ForbiddenException('You do not have permission to delete this user.')
    // Anything other records lean on keeps the profile (user, 2026-12-18): even one sale, approval, payroll row,
    // attendance day, leave, invoice, payment or voucher. Payroll rows hold the user's id without a database link,
    // so deleting would leave them pointing at nobody. Only a profile made by mistake, with nothing on it, goes.
    const [payrollMonths, salaryPayments, loans, settlements] = await Promise.all([
      this.prisma.payrollLine.count({ where: { userId: id } }),
      this.prisma.payrollPaymentLine.count({ where: { userId: id } }),
      this.prisma.payrollLoan.count({ where: { userId: id } }),
      this.prisma.payrollSettlement.count({ where: { userId: id } }),
    ])
    const c = user._count, n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`
    const held = [
      c.submittedSales + c.frontedSales && n(c.submittedSales + c.frontedSales, 'sale', 'sales'),
      c.approvedSales + c.finalActedSales && n(c.approvedSales + c.finalActedSales, 'sale approval', 'sale approvals'),
      payrollMonths && n(payrollMonths, 'payroll month', 'payroll months'),
      salaryPayments && n(salaryPayments, 'salary payment', 'salary payments'),
      loans && n(loans, 'loan', 'loans'), settlements && n(settlements, 'final settlement', 'final settlements'),
      c.payrollEntries && n(c.payrollEntries, 'fine, bonus or advance', 'fines, bonuses or advances'),
      c.attendances && n(c.attendances, 'attendance day', 'attendance days'),
      c.leaveApplications && n(c.leaveApplications, 'leave request', 'leave requests'),
      c.invoicesCreated && n(c.invoicesCreated, 'invoice', 'invoices'),
      c.paymentsRecorded && n(c.paymentsRecorded, 'client payment', 'client payments'),
      c.vouchersCreated && n(c.vouchersCreated, 'accounting entry', 'accounting entries'),
    ].filter(Boolean)
    if (held.length) fail(`${user.displayName} has ${held.join(', ')} on record. Disable the account instead, so those records keep their person.`)

    await this.prisma.$transaction(async tx => {
      // Chat messages are tied to their sender and are not work, so they go
      await tx.message.deleteMany({ where: { senderId: id } })
      // Nothing of their own is left (checked above); leave reviews and attendance edits they made keep their
      // record with the name cleared; notifications, sessions and chat memberships go
      await tx.user.delete({ where: { id } })
    })
    return { message: 'User deleted permanently.' }
  }

  async activate(actor: Actor, id: string) {
    const user = await this.target(id)
    if (!this.canToggleActive(actor, user)) throw new ForbiddenException('Forbidden.')
    await this.prisma.user.update({ where: { id }, data: { isActive: true, inactiveSince: null } })
    return { message: 'User re-activated.' }
  }

  async toggleLock(actor: Actor, id: string) {
    if (actor.role !== Role.ADMIN) throw new ForbiddenException('Forbidden.')
    const user = await this.target(id)
    const updated = await this.prisma.user.update({ where: { id }, data: { profileLocked: !user.profileLocked }, select: { profileLocked: true } })
    return { profileLocked: updated.profileLocked }
  }

  async updateRole(actor: Actor, id: string, role: unknown) {
    if (actor.role !== Role.ADMIN) throw new ForbiddenException('Admin only.')
    const next = V.oneOf(role, 'Role', HIERARCHY, { required: true }) as Role
    const user = await this.target(id)
    const updated = await this.prisma.user.update({
      where: { id },
      data: { role: next, attendanceApplicable: attendanceApplies(next, user.managerType) },
      select: USER_SELECT,
    })
    return { message: 'Role updated.', user: updated }
  }

  agentsDropdown() {
    return this.prisma.user.findMany({
      where:   { role: Role.AGENT },
      select:  { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, isActive: true, role: true, agentType: true },
    }).then(rows => rows.sort(byStaffOrder))
  }
}
