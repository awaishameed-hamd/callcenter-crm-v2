import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { EmailService } from '../email/email.service'
import { Actor, assertHrDesk, isHrManager } from '../../common/utils/staff-policy'
import { V, fail, pageArgs, toPage } from '../../common/utils/validate'
import { assertEmailReceivesMail } from '../../common/utils/profile-rules'
import { properCase, isValidEmailFormat, PROFILE_RULE_MESSAGES } from '@crm/shared'

/** Candidate names auto-corrected to "Awais Ali" case, as staff names are */
const cap = (v: string | null | undefined) => (v ? properCase(v) : v)
import { PKT_TZ, todayIn, isYmd, parseYmd, zonedToUtc, dayRangeUtc, monthStart, addDays, dateOnly } from '../../common/utils/time'
import { byDisplayName } from '../../common/crypto/prisma-encryption'
import { searchFilter } from '../../common/crypto/crypto'
import { interviewSettings, saveInterviewSettings, changeInterviewChoice, emailWords } from './interview-settings'

export const KINDS    = ['SCHEDULED', 'WALK_IN'] as const
export const STATUSES = ['SCHEDULED', 'ARRIVED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'] as const
export const RESULTS  = ['PENDING', 'SELECTED', 'REJECTED', 'ON_HOLD'] as const
export const MODES    = ['In person', 'Phone', 'Video'] as const
export const QUESTION_TYPES = ['text', 'textarea', 'rating', 'yesno', 'choice', 'number'] as const
const GENDERS  = ['Male', 'Female', 'Other']
const CV_KEY_RE = /^cv\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/

export type Question = { id: string; label: string; type: string; options?: string[]; required?: boolean }

const CANDIDATE_LIST = { id: true, fullName: true, phone: true, email: true, city: true, cvKey: true, cvName: true }
const PERSON = { select: { id: true, displayName: true } }
const EMPLOYEE = { select: { id: true, userCode: true, displayName: true } }
/** Selected, and neither this interview nor another of the same candidate made an employee yet */
export const NOT_IN_TEAM = { status: 'COMPLETED', result: 'SELECTED', employeeId: null, candidate: { interviews: { none: { employeeId: { not: null } } } } } satisfies Prisma.InterviewWhereInput

/** "Monday, 27 October 2026 at 7:30 PM" in Pakistan time */
export function fmtWhen(d: Date) {
  const date = d.toLocaleDateString('en-GB', { timeZone: PKT_TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { timeZone: PKT_TZ, hour: 'numeric', minute: '2-digit' })
  return `${date} at ${time}`
}

@Injectable()
export class InterviewsService {
  private logger = new Logger(InterviewsService.name)

  constructor(private prisma: PrismaService, private email: EmailService) {}

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /** Date and time are typed in Pakistan time; stored as UTC. */
  private when(date: unknown, time: unknown, label = 'Interview time') {
    if (!isYmd(date)) fail(`${label}: choose a date.`)
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? ''))
    if (!m || +m[1] > 23 || +m[2] > 59) fail(`${label}: choose a time.`)
    const { y, m: mo, d } = parseYmd(date as string)
    const at = zonedToUtc(y, mo, d, +m![1], +m![2], 0, PKT_TZ)
    if (at.getTime() < Date.now() - 5 * 60_000) fail(`${label} is in the past.`)
    return at
  }

  private candidateData(b: Record<string, any>, creating: boolean) {
    const email = V.email(b.email, 'Email')
    if (email && !isValidEmailFormat(email)) fail(PROFILE_RULE_MESSAGES.email)
    const cvKey = V.str(b.cvKey, 'CV', { max: 120 })
    if (cvKey && !CV_KEY_RE.test(cvKey)) fail('The CV upload is not valid. Please upload it again.')
    const gender = V.str(b.gender, 'Gender')
    if (gender && !GENDERS.includes(gender)) fail('Choose a gender from the list.')
    const num = (v: unknown, label: string, max: number) => {
      const n = V.num(v, label)
      if (n !== undefined && n !== null && (n < 0 || n > max)) fail(`${label} must be between 0 and ${max}.`)
      return n
    }
    const date = (v: unknown, label: string) => { const s = V.date(v, label); return s === undefined ? undefined : s === null ? null : dateOnly(s) }
    const data = {
      fullName:        cap(V.str(b.fullName, 'Full name', { required: creating, max: 120 })) ?? undefined,
      fatherName:      cap(V.str(b.fatherName, 'Father name', { max: 120 })),
      email,
      phone:           V.str(b.phone, 'Phone', { required: creating, max: 30 }) ?? undefined,
      altPhone:        V.str(b.altPhone, 'Alternate phone', { max: 30 }),
      cnic:            V.str(b.cnic, 'CNIC', { max: 20 }),
      gender,
      dateOfBirth:     date(b.dateOfBirth, 'Date of birth'),
      city:            V.str(b.city, 'City', { max: 80 }),
      address:         V.str(b.address, 'Address', { max: 255 }),
      education:       V.str(b.education, 'Education', { max: 80 }),
      experienceYears: num(b.experienceYears, 'Total experience', 60),
      callCenterYears: num(b.callCenterYears, 'Call center experience', 60),
      lastCompany:     V.str(b.lastCompany, 'Last company', { max: 120 }),
      lastDesignation: V.str(b.lastDesignation, 'Last designation', { max: 120 }),
      currentSalary:   V.int(b.currentSalary, 'Current salary', { min: 0 }),
      expectedSalary:  V.int(b.expectedSalary, 'Expected salary', { min: 0 }),
      preferredShift:  V.str(b.preferredShift, 'Preferred shift', { max: 40 }),
      availableFrom:   date(b.availableFrom, 'Available from'),
      source:          V.str(b.source, 'Source', { max: 60 }),
      referredBy:      V.str(b.referredBy, 'Referred by', { max: 120 }),
      cvKey,
      cvName:          V.str(b.cvName, 'CV file name', { max: 255 }),
      notes:           V.str(b.notes, 'Notes', { max: 5000 }),
    }
    return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined))
  }

  private async details(b: Record<string, any>, kind: string) {
    const formId = V.str(b.formId, 'Interview form')
    let formName: string | undefined
    if (formId) {
      const f = await this.prisma.interviewForm.findUnique({ where: { id: formId }, select: { name: true } })
      if (!f) fail('Choose an interview form from the list.')
      formName = f!.name
    }
    const position = V.str(b.position, 'Position', { max: 120 }) ?? formName
    if (!position) fail('Choose the position.')
    const interviewerId = V.str(b.interviewerId, 'Interviewer')
    if (interviewerId && !(await this.prisma.user.findUnique({ where: { id: interviewerId }, select: { id: true } }))) fail('Choose an interviewer from the list.')
    const mode = V.str(b.mode, 'Mode') ?? 'In person'
    if (!MODES.includes(mode as any)) fail('Choose how the interview happens.')
    const durationMin = V.int(b.durationMin, 'Duration', { min: 5, max: 480 }) ?? 30
    return { formId: formId ?? null, position: position!, interviewerId: interviewerId ?? null, mode, durationMin, location: V.str(b.location, 'Location', { max: 255 }) ?? null, kind }
  }

  private event(interviewId: string, type: string, actorId: string | null, note?: string | null, data?: Record<string, unknown>) {
    return this.prisma.interviewEvent.create({ data: { interviewId, type, actorId, note: note ?? null, data: (data ?? undefined) as any } })
  }

  private async load(id: string) {
    const iv = await this.prisma.interview.findUnique({ where: { id }, include: { candidate: true } })
    if (!iv) throw new NotFoundException('Interview not found.')
    return iv
  }

  /** Sends the invite / reschedule / cancellation email and records how it went in the trail. */
  private async mail(interviewId: string, kind: 'invite' | 'reschedule' | 'cancel', actorId: string | null, reason?: string | null) {
    const [iv, s] = await Promise.all([this.load(interviewId), interviewSettings(this.prisma)])
    const to = iv.candidate.email
    if (!to) return
    if (!this.email.enabled) { await this.event(interviewId, 'EMAIL_FAILED', actorId, 'Email is not set up on the server.'); return }
    try {
      await this.email.sendInterviewEmail(kind, to, {
        name: iv.candidate.fullName, position: iv.position, when: iv.scheduledAt ? fmtWhen(iv.scheduledAt) : '',
        mode: iv.mode, location: iv.location || (iv.mode === 'In person' ? s.office : null), reason: reason ?? null,
        lead: s.emails[kind], note: kind === 'cancel' ? s.emails.cancelEnd : s.emailNote,
      })
      await this.event(interviewId, 'EMAIL_SENT', actorId, `${kind === 'invite' ? 'Invitation' : kind === 'reschedule' ? 'New time' : 'Cancellation'} emailed to ${to}`)
    } catch {
      await this.event(interviewId, 'EMAIL_FAILED', actorId, `Could not email ${to}`)
    }
  }

  // ── Reading ─────────────────────────────────────────────────────────────────

  async list(actor: Actor, q: Record<string, any>) {
    assertHrDesk(actor)
    const view = String(q.view ?? 'upcoming')
    const now = new Date()
    const today = dayRangeUtc(todayIn(PKT_TZ), addDays(todayIn(PKT_TZ), 1), PKT_TZ)
    const where: Prisma.InterviewWhereInput = {}
    if (view === 'today') where.OR = [{ scheduledAt: today }, { kind: 'WALK_IN', createdAt: today }]
    else if (view === 'upcoming') Object.assign(where, { status: 'SCHEDULED', scheduledAt: { gte: new Date(now.getTime() - 60 * 60_000) } })
    else if (view === 'scheduled') where.status = 'SCHEDULED'
    else if (view === 'awaiting') where.status = 'ARRIVED'
    else if (view === 'completed') where.status = 'COMPLETED'
    else if (view === 'no_show') where.status = 'NO_SHOW'
    else if (view === 'cancelled') where.status = 'CANCELLED'
    else if (view === 'walk_in') where.kind = 'WALK_IN'
    else if (view === 'to_add') Object.assign(where, NOT_IN_TEAM)
    else if (view === 'in_team') where.employeeId = { not: null }
    if (q.result && RESULTS.includes(q.result)) where.result = q.result
    if (q.kind && KINDS.includes(q.kind)) where.kind = q.kind
    if (q.interviewerId) where.interviewerId = String(q.interviewerId)
    if (isYmd(q.from) || isYmd(q.to)) {
      const range = dayRangeUtc(isYmd(q.from) ? q.from : '2000-01-01', addDays(isYmd(q.to) ? q.to : '2100-01-01', 1), PKT_TZ)
      where.AND = [{ OR: [{ scheduledAt: range }, { scheduledAt: null, createdAt: range }] }]
    }
    if (q.search) {
      const s = { contains: String(q.search).trim(), mode: 'insensitive' as const }
      const byToken = searchFilter(String(q.search))   // name, phone and CNIC are encrypted: whole words or numbers
      where.AND = [...((where.AND as any[]) ?? []), { OR: [{ position: s }, { candidate: { email: s } }, ...(byToken ? [{ candidate: { searchIdx: byToken } }] : [])] }]
    }
    const soonFirst = view === 'upcoming' || view === 'today' || view === 'scheduled'
    const { skip, take, page } = pageArgs(q.page, 100)
    const [rows, total] = await Promise.all([
      this.prisma.interview.findMany({
        where, skip, take,
        orderBy: soonFirst ? [{ scheduledAt: 'asc' }, { createdAt: 'asc' }] : [{ updatedAt: 'desc' }],
        include: { candidate: { select: CANDIDATE_LIST }, interviewer: PERSON, employee: EMPLOYEE, form: { select: { id: true, name: true } } },
      }),
      this.prisma.interview.count({ where }),
    ])
    return toPage(rows, total, page, take)
  }

  async stats(actor: Actor) {
    assertHrDesk(actor)
    const t = todayIn(PKT_TZ)
    const today = dayRangeUtc(t, addDays(t, 1), PKT_TZ)
    const month = dayRangeUtc(monthStart(t), addDays(t, 1), PKT_TZ)
    const [todayCount, upcoming, awaiting, completed, selected, noShows] = await Promise.all([
      this.prisma.interview.count({ where: { OR: [{ scheduledAt: today }, { kind: 'WALK_IN', createdAt: today }], status: { not: 'CANCELLED' } } }),
      this.prisma.interview.count({ where: { status: 'SCHEDULED', scheduledAt: { gte: new Date() } } }),
      this.prisma.interview.count({ where: { status: 'ARRIVED' } }),
      this.prisma.interview.count({ where: { status: 'COMPLETED', completedAt: month } }),
      this.prisma.interview.count({ where: { result: 'SELECTED', completedAt: month } }),
      this.prisma.interview.count({ where: { status: 'NO_SHOW', updatedAt: month } }),
    ])
    return { today: todayCount, upcoming, awaiting, completedThisMonth: completed, selectedThisMonth: selected, noShowsThisMonth: noShows }
  }

  /**
   * The Interviews dashboard: what is on the desk now, and what became of the candidates of a period. A candidate belongs
   * to the day they were booked for (a walk-in to the day they came), the same date the list filters by, so every figure
   * adds up and opens exactly the interviews it counts. Default: this month.
   */
  async dashboard(actor: Actor, q: Record<string, any>) {
    assertHrDesk(actor)
    const t = todayIn(PKT_TZ)
    const from = isYmd(q.from) ? q.from : monthStart(t), to = isYmd(q.to) ? q.to : t
    const range = dayRangeUtc(from, addDays(to, 1), PKT_TZ)
    const today = dayRangeUtc(t, addDays(t, 1), PKT_TZ)
    const [todayCount, waiting, upcoming, toDecide, recent, rows] = await Promise.all([
      this.prisma.interview.count({ where: { OR: [{ scheduledAt: today }, { kind: 'WALK_IN', createdAt: today }], status: { not: 'CANCELLED' } } }),
      this.prisma.interview.count({ where: { status: 'ARRIVED' } }),
      this.prisma.interview.count({ where: { status: 'SCHEDULED', scheduledAt: { gte: new Date(Date.now() - 60 * 60_000) } } }),
      this.prisma.interview.count({ where: { status: 'COMPLETED', result: 'PENDING' } }),
      // What people did last; the system's own steps (emails, automatic rejections) are left out
      this.prisma.interviewEvent.findMany({
        where: { actorId: { not: null }, type: { notIn: ['REMINDER_SEEN', 'EMAIL_SENT', 'EMAIL_FAILED', 'EVALUATION_SAVED'] } }, orderBy: { createdAt: 'desc' }, take: 8,
        select: { id: true, type: true, note: true, createdAt: true, interview: { select: { id: true, position: true, candidate: { select: { fullName: true } } } } },
      }),
      // shortcut: reads the period's interviews into memory; fine for a few thousand a month, aggregate in SQL beyond that
      this.prisma.interview.findMany({
        where: { OR: [{ scheduledAt: range }, { scheduledAt: null, createdAt: range }] },
        select: {
          kind: true, status: true, result: true, position: true, createdAt: true, arrivedAt: true, completedAt: true, scheduledAt: true, employeeId: true, interviewer: PERSON,
          candidate: { select: { source: true } }, events: { where: { type: 'AUTO_REJECTED' }, select: { id: true }, take: 1 },
        },
      }),
    ])
    const held = rows.filter(r => r.status === 'COMPLETED')
    const auto = (r: (typeof rows)[number]) => r.result === 'REJECTED' && r.events.length > 0
    // How long HR takes: from arrival to the result. Candidates the system rejected for waiting too long were never decided by HR
    const byHr = held.filter(r => r.result !== 'PENDING' && !auto(r) && r.completedAt)
    const waited = byHr.reduce((s, r) => s + Math.max(0, r.completedAt!.getTime() - (r.arrivedAt ?? r.createdAt).getTime()), 0)
    const result = (k: string) => held.filter(r => r.result === k).length
    const status = (k: string) => rows.filter(r => r.status === k).length
    const days: { date: string; candidates: number; held: number }[] = []
    for (let d = from; d <= to && days.length < 400; d = addDays(d, 1)) days.push({ date: d, candidates: 0, held: 0 })
    const at = new Map(days.map(x => [x.date, x]))
    for (const r of rows) {
      const x = at.get(todayIn(PKT_TZ, r.scheduledAt ?? r.createdAt))
      if (x) { x.candidates++; if (r.status === 'COMPLETED') x.held++ }
    }
    const group = (list: typeof rows, key: (r: (typeof rows)[number]) => { id?: string; name?: string | null } | null) => {
      // "auto insurance agent" and "Auto Insurance Agent" are one, shown as most people wrote it
      const m = new Map<string, { id: string; total: number; selected: number; names: Record<string, number> }>()
      for (const r of list) {
        const k = key(r), name = k?.name?.trim() || 'Not set', id = k?.id ?? (k?.name ?? '').trim().toLowerCase(), g = m.get(id) ?? { id, total: 0, selected: 0, names: {} }
        g.total++; g.names[name] = (g.names[name] ?? 0) + 1; if (r.result === 'SELECTED') g.selected++; m.set(id, g)
      }
      return [...m.values()].sort((a, b) => b.total - a.total).map(({ names, ...g }) => ({ ...g, name: Object.keys(names).sort((a, b) => names[b] - names[a])[0] }))
    }
    return {
      from, to, autoRejectDays: (await interviewSettings(this.prisma)).autoRejectDays,
      today: todayCount, waiting, upcoming, toDecide, recent,
      total: rows.length, walkIns: rows.filter(r => r.kind === 'WALK_IN').length, held: held.length,
      selected: result('SELECTED'), inTeam: held.filter(r => r.employeeId).length, onHold: result('ON_HOLD'), rejected: result('REJECTED'), autoRejected: held.filter(auto).length, undecided: result('PENDING'),
      arrived: status('ARRIVED'), scheduled: status('SCHEDULED'), noShows: status('NO_SHOW'), cancelled: status('CANCELLED'),
      decidedByHr: byHr.length, daysToDecide: byHr.length ? Math.round((waited / byHr.length / 86_400_000) * 10) / 10 : null,
      days, byInterviewer: group(held, r => r.interviewer && { id: r.interviewer.id, name: r.interviewer.displayName }),
      bySource: group(rows, r => ({ name: r.candidate.source })).slice(0, 8), byPosition: group(rows, r => ({ name: r.position })).slice(0, 8),
    }
  }

  /**
   * Waiting too long (user, 2026-12-23): a candidate who arrived, or was interviewed without a result, and heard nothing
   * for the days set in Settings (0: never) is moved to Rejected, with a step in the trail saying so. Hourly, so a restart never skips it.
   */
  @Cron('0 7 * * * *')
  async autoRejectStale() {
    const { autoRejectDays } = await interviewSettings(this.prisma)
    if (!autoRejectDays) return 0
    const cut = new Date(Date.now() - autoRejectDays * 86_400_000)
    const stale = await this.prisma.interview.findMany({
      where: { result: 'PENDING', OR: [{ status: 'ARRIVED', OR: [{ arrivedAt: { lt: cut } }, { arrivedAt: null, createdAt: { lt: cut } }] }, { status: 'COMPLETED', completedAt: { lt: cut } }] },
      select: { id: true }, take: 500,
    })
    if (!stale.length) return 0
    const ids = stale.map(s => s.id), now = new Date()
    await this.prisma.$transaction([
      this.prisma.interview.updateMany({ where: { id: { in: ids }, status: 'COMPLETED' }, data: { result: 'REJECTED' } }),
      this.prisma.interview.updateMany({ where: { id: { in: ids }, status: 'ARRIVED' }, data: { status: 'COMPLETED', result: 'REJECTED', completedAt: now } }),
      this.prisma.interviewEvent.createMany({ data: ids.map(interviewId => ({ interviewId, type: 'AUTO_REJECTED', note: `No decision for ${autoRejectDays} days, so moved to Rejected automatically.` })) }),
    ])
    this.logger.log(`Auto-rejected ${ids.length} interviews waiting over ${autoRejectDays} days`)
    return ids.length
  }

  /** Admin only: the controller's role check. */
  saveSettings(b: Record<string, any>) { return saveInterviewSettings(this.prisma, b) }

  /** The email as a candidate would get it, with the wording being typed in Settings. Admin only, as above. */
  previewEmail(b: Record<string, any>) {
    const kind = b.kind === 'cancel' || b.kind === 'reschedule' ? b.kind : 'invite', s = emailWords(b)
    const { subject, html } = this.email.interviewEmail(kind, {
      name: 'Candidate Name', position: 'Auto Insurance Agent', when: fmtWhen(new Date(Date.now() + 86_400_000)), mode: 'In person', location: s.office,
      lead: s.emails[kind as 'invite'], note: kind === 'cancel' ? s.emails.cancelEnd : s.emailNote,
    })
    return { subject, html }
  }

  /** A choice added to or removed from a dropdown of the candidate form, by anyone on the HR desk. */
  changeChoice(actor: Actor, b: Record<string, any>) {
    assertHrDesk(actor)
    return changeInterviewChoice(this.prisma, b)
  }

  /** Forms, staff and settings for the Interviews screens. */
  async meta(actor: Actor) {
    assertHrDesk(actor)
    const [settings, forms, interviewers] = await Promise.all([
      interviewSettings(this.prisma),
      this.prisma.interviewForm.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, kind: true, description: true } }),
      this.prisma.user.findMany({ where: { isActive: true, role: { in: ['ADMIN', 'DIRECTOR', 'MANAGER'] } }, select: { id: true, displayName: true, role: true, managerType: true } }),
    ])
    return { forms, interviewers: interviewers.sort(byDisplayName), modes: MODES, settings }
  }

  async get(actor: Actor, id: string) {
    assertHrDesk(actor)
    const iv = await this.prisma.interview.findUnique({
      where: { id },
      include: {
        candidate: true, interviewer: PERSON, createdBy: PERSON, employee: EMPLOYEE,
        form: { select: { id: true, name: true, kind: true, questions: true, isActive: true } },
        events: { orderBy: { createdAt: 'asc' }, include: { actor: PERSON } },
      },
    })
    if (!iv) throw new NotFoundException('Interview not found.')
    const history = await this.prisma.interview.findMany({
      where: { candidateId: iv.candidateId, id: { not: id } }, orderBy: { createdAt: 'desc' },
      select: { id: true, position: true, kind: true, status: true, result: true, scheduledAt: true, createdAt: true },
    })
    return { ...iv, history }
  }

  // ── Scheduling ──────────────────────────────────────────────────────────────

  async schedule(actor: Actor, b: Record<string, any>) {
    assertHrDesk(actor)
    await assertEmailReceivesMail(typeof b.email === 'string' ? b.email.trim() : null)
    const at = this.when(b.date, b.time)
    const det = await this.details(b, 'SCHEDULED')
    const candidateId = V.str(b.candidateId, 'Candidate')
    const created = await this.prisma.$transaction(async tx => {
      const cand = candidateId
        ? await tx.candidate.update({ where: { id: candidateId }, data: this.candidateData(b, false) as any })
        : await tx.candidate.create({ data: { ...(this.candidateData(b, true) as any), createdById: actor.id } })
      const iv = await tx.interview.create({ data: { ...det, candidateId: cand.id, scheduledAt: at, status: 'SCHEDULED', createdById: actor.id } })
      await tx.interviewEvent.create({ data: { interviewId: iv.id, type: 'SCHEDULED', actorId: actor.id, note: `${det.position} interview on ${fmtWhen(at)}`, data: { scheduledAt: at.toISOString() } } })
      return iv
    })
    if (V.bool(b.sendEmail) !== false) await this.mail(created.id, 'invite', actor.id)
    return this.get(actor, created.id)
  }

  async walkIn(actor: Actor, b: Record<string, any>) {
    assertHrDesk(actor)
    await assertEmailReceivesMail(typeof b.email === 'string' ? b.email.trim() : null)
    const det = await this.details(b, 'WALK_IN')
    const created = await this.prisma.$transaction(async tx => {
      const cand = await tx.candidate.create({ data: { ...(this.candidateData(b, true) as any), createdById: actor.id } })
      const now = new Date()
      const iv = await tx.interview.create({ data: { ...det, candidateId: cand.id, status: 'ARRIVED', arrivedAt: now, createdById: actor.id } })
      await tx.interviewEvent.create({ data: { interviewId: iv.id, type: 'WALK_IN', actorId: actor.id, note: `Walked in for ${det.position}` } })
      return iv
    })
    return this.get(actor, created.id)
  }

  async updateCandidate(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    await assertEmailReceivesMail(typeof b.email === 'string' ? b.email.trim() : null)
    const iv = await this.load(id)
    const data = this.candidateData(b, false)
    if (!Object.keys(data).length) fail('Nothing to update.')
    await this.prisma.candidate.update({ where: { id: iv.candidateId }, data: data as any })
    await this.event(id, 'CANDIDATE_UPDATED', actor.id, `Updated: ${Object.keys(data).join(', ')}`)
    return this.get(actor, id)
  }

  async updateDetails(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    const det = await this.details({ position: iv.position, formId: iv.formId, mode: iv.mode, durationMin: iv.durationMin, location: iv.location, interviewerId: iv.interviewerId, ...b }, iv.kind)
    await this.prisma.interview.update({ where: { id }, data: det })
    await this.event(id, 'NOTE', actor.id, 'Interview details updated')
    return this.get(actor, id)
  }

  async reschedule(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.status === 'COMPLETED') fail('A completed interview cannot be rescheduled.')
    const at = this.when(b.date, b.time, 'New time')
    const reason = V.str(b.reason, 'Reason', { max: 500 })
    await this.prisma.interview.update({
      where: { id },
      data: { scheduledAt: at, status: 'SCHEDULED', kind: 'SCHEDULED', rescheduleCount: { increment: 1 }, reminderSentAt: null, arrivedAt: null },
    })
    await this.event(id, 'RESCHEDULED', actor.id, reason ?? null, { from: iv.scheduledAt?.toISOString() ?? null, to: at.toISOString() })
    if (V.bool(b.sendEmail) !== false) await this.mail(id, 'reschedule', actor.id, reason)
    return this.get(actor, id)
  }

  async arrived(actor: Actor, id: string) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.status !== 'SCHEDULED' && iv.status !== 'NO_SHOW') fail('Only a scheduled interview can be marked as arrived.')
    const now = new Date()
    const late = iv.scheduledAt ? Math.round((now.getTime() - iv.scheduledAt.getTime()) / 60_000) : 0
    await this.prisma.interview.update({ where: { id }, data: { status: 'ARRIVED', arrivedAt: now } })
    await this.event(id, 'ARRIVED', actor.id, late > 5 ? `Arrived ${late} minutes late` : late < -5 ? `Arrived ${-late} minutes early` : 'Arrived on time', { minutesLate: late })
    return this.get(actor, id)
  }

  async noShow(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.status !== 'SCHEDULED') fail('Only a scheduled interview can be marked as a no-show.')
    await this.prisma.interview.update({ where: { id }, data: { status: 'NO_SHOW' } })
    await this.event(id, 'NO_SHOW', actor.id, V.str(b.note, 'Note', { max: 500 }) ?? 'Did not come')
    return this.get(actor, id)
  }

  async cancel(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.status === 'COMPLETED') fail('A completed interview cannot be cancelled.')
    const reason = V.str(b.reason, 'Reason', { max: 500 })
    await this.prisma.interview.update({ where: { id }, data: { status: 'CANCELLED' } })
    await this.event(id, 'CANCELLED', actor.id, reason ?? null)
    if (V.bool(b.sendEmail) === true && iv.scheduledAt) await this.mail(id, 'cancel', actor.id, reason)
    return this.get(actor, id)
  }

  async resendEmail(actor: Actor, id: string) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (!iv.candidate.email) fail('This candidate has no email address.')
    if (iv.status !== 'SCHEDULED' || !iv.scheduledAt) fail('Only an upcoming interview can be emailed.')
    await this.mail(id, 'invite', actor.id)
    return this.get(actor, id)
  }

  async addNote(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    await this.load(id)
    const type = b.type === 'CALLED' ? 'CALLED' : 'NOTE'
    const note = V.str(b.note, 'Note', { required: type === 'NOTE', max: 2000 })
    await this.event(id, type, actor.id, note ?? 'Called the candidate')
    return this.get(actor, id)
  }

  async remove(actor: Actor, id: string) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.employeeId) fail('This candidate is in My Team now, so the interview stays as the record of how they were hired.')
    await this.prisma.interview.delete({ where: { id } })
    const others = await this.prisma.interview.count({ where: { candidateId: iv.candidateId } })
    if (!others) await this.prisma.candidate.delete({ where: { id: iv.candidateId } })
    return { message: 'Interview deleted.' }
  }

  // ── The interview itself ────────────────────────────────────────────────────

  /** Saves answers as they are given; with complete: true it records the result and closes it. */
  async evaluate(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    const iv = await this.load(id)
    if (iv.status === 'CANCELLED') fail('This interview was cancelled.')
    const formId = V.str(b.formId, 'Interview form') ?? iv.formId
    if (!formId) fail('Choose an interview form first.')
    const form = await this.prisma.interviewForm.findUnique({ where: { id: formId! } })
    if (!form) fail('Choose an interview form from the list.')
    // Once answered, the questions are kept with the interview so later form edits do not change it
    const questions: Question[] = iv.formId === formId && iv.formSnapshot ? (iv.formSnapshot as any) : (form!.questions as any)
    const raw = (b.answers && typeof b.answers === 'object') ? b.answers as Record<string, unknown> : {}
    const answers: Record<string, unknown> = {}
    for (const q of questions) {
      const v = raw[q.id]
      if (v === undefined || v === null || v === '') continue
      if (q.type === 'rating') { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) fail(`"${q.label}" needs a rating from 1 to 5.`); answers[q.id] = n }
      else if (q.type === 'number') { const n = Number(v); if (!Number.isFinite(n)) fail(`"${q.label}" needs a number.`); answers[q.id] = n }
      else if (q.type === 'yesno') answers[q.id] = v === true || v === 'yes' ? 'yes' : 'no'
      else if (q.type === 'choice') { if (!(q.options ?? []).includes(String(v))) fail(`Choose an option for "${q.label}".`); answers[q.id] = String(v) }
      else answers[q.id] = String(v).slice(0, 5000)
    }
    const rating = V.int(b.rating, 'Overall rating', { min: 1, max: 5 })
    const remarks = V.str(b.remarks, 'Remarks', { max: 5000 })
    const interviewerId = V.str(b.interviewerId, 'Interviewer') ?? iv.interviewerId
    const complete = V.bool(b.complete) === true
    const result = V.str(b.result, 'Result')
    if (result && !RESULTS.includes(result as any)) fail('Choose a result.')
    if (iv.employeeId && result && result !== 'SELECTED') fail('This candidate is in My Team now, so the result stays Selected.')
    if (complete) {
      if (!result || result === 'PENDING') fail('Choose the result: Selected, Rejected or On hold.')
      const missing = questions.filter(q => q.required && answers[q.id] === undefined).map(q => q.label)
      if (missing.length) fail(`Answer the required questions: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '...' : ''}`)
    }
    const now = new Date()
    await this.prisma.interview.update({
      where: { id },
      data: {
        formId: formId!, formSnapshot: questions as any, answers: answers as any,
        rating: rating ?? null, remarks: remarks ?? null, interviewerId: interviewerId ?? null,
        ...(result ? { result } : {}),
        ...(complete ? { status: 'COMPLETED', completedAt: iv.completedAt ?? now, arrivedAt: iv.arrivedAt ?? now } : {}),
      },
    })
    if (complete) await this.event(id, 'COMPLETED', actor.id, `Result: ${result!.replace('_', ' ').toLowerCase()}${rating ? `, rated ${rating}/5` : ''}`, { result, rating })
    else await this.event(id, 'EVALUATION_SAVED', actor.id, `${Object.keys(answers).length} of ${questions.length} questions answered`)
    return this.get(actor, id)
  }

  // ── Reminders (30 minutes before, or as set in Settings) ───────────────────────────────────────────

  /** Reminders this HR manager still has to see: sent, interview not started yet, not acknowledged by them. */
  async pendingReminders(actor: Actor) {
    assertHrDesk(actor)
    if (!isHrManager(actor)) return []   // the reminder is for HR managers only
    const rows = await this.prisma.interview.findMany({
      where: {
        status: 'SCHEDULED', reminderSentAt: { not: null },
        scheduledAt: { gt: new Date(Date.now() - 15 * 60_000) },
        NOT: { events: { some: { actorId: actor.id, type: { in: ['CALLED', 'REMINDER_SEEN'] } } } },
      },
      orderBy: { scheduledAt: 'asc' },
      include: { candidate: { select: { fullName: true, phone: true, altPhone: true } } },
    })
    return rows.map(r => ({ id: r.id, position: r.position, scheduledAt: r.scheduledAt, mode: r.mode, candidate: r.candidate }))
  }

  async ackReminder(actor: Actor, id: string, b: Record<string, any>) {
    assertHrDesk(actor)
    await this.load(id)
    await this.event(id, V.bool(b.called) ? 'CALLED' : 'REMINDER_SEEN', actor.id, V.bool(b.called) ? 'Called the candidate before the interview' : 'Saw the reminder')
    return { ok: true }
  }

  // ── Forms ───────────────────────────────────────────────────────────────────

  private questions(v: unknown): Question[] {
    if (!Array.isArray(v) || !v.length) fail('Add at least one question.')
    if ((v as unknown[]).length > 80) fail('A form can have up to 80 questions.')
    const seen = new Set<string>()
    return (v as any[]).map((q, i) => {
      const label = V.str(q?.label, `Question ${i + 1}`, { required: true, max: 300 })!
      const type = String(q?.type ?? 'text')
      if (!QUESTION_TYPES.includes(type as any)) fail(`Question ${i + 1}: choose a valid answer type.`)
      let id = typeof q?.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(q.id) ? q.id : `q_${randomUUID().slice(0, 8)}`
      if (seen.has(id)) id = `q_${randomUUID().slice(0, 8)}`
      seen.add(id)
      const out: Question = { id, label, type, required: q?.required === true }
      if (type === 'choice') {
        const opts = (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => String(o).trim()).filter(Boolean)
        if (opts.length < 2) fail(`Question ${i + 1}: give at least two options.`)
        out.options = Array.from(new Set(opts)).slice(0, 20) as string[]
      }
      return out
    })
  }

  async listForms(actor: Actor) {
    assertHrDesk(actor)
    // One kind of form for walk-in and scheduled interviews alike (user, 2026-12-23); the kind column is kept, not shown
    const forms = await this.prisma.interviewForm.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { _count: { select: { interviews: true } } } })
    return forms.map(({ _count, ...f }) => ({ ...f, used: _count.interviews }))
  }

  async saveForm(actor: Actor, id: string | null, b: Record<string, any>) {
    assertHrDesk(actor)
    const kind = V.str(b.kind, 'Type') ?? 'SCHEDULED'
    if (!KINDS.includes(kind as any)) fail('Choose Scheduled or Walk-in.')
    const data = {
      name: V.str(b.name, 'Form name', { required: true, max: 120 })!,
      kind,
      description: V.str(b.description, 'Description', { max: 300 }) ?? null,
      questions: this.questions(b.questions) as any,
      ...(b.isActive !== undefined ? { isActive: V.bool(b.isActive) !== false } : {}),
    }
    if (id) {
      if (!(await this.prisma.interviewForm.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Form not found.')
      return this.prisma.interviewForm.update({ where: { id }, data })
    }
    const last = await this.prisma.interviewForm.aggregate({ _max: { sortOrder: true } })
    return this.prisma.interviewForm.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } })
  }

  async duplicateForm(actor: Actor, id: string) {
    assertHrDesk(actor)
    const f = await this.prisma.interviewForm.findUnique({ where: { id } })
    if (!f) throw new NotFoundException('Form not found.')
    return this.saveForm(actor, null, { name: `${f.name} (copy)`, kind: f.kind, description: f.description, questions: f.questions })
  }

  /** A form already used keeps its history and is turned off; an unused one is deleted. */
  async removeForm(actor: Actor, id: string) {
    assertHrDesk(actor)
    const used = await this.prisma.interview.count({ where: { formId: id } })
    if (used) {
      await this.prisma.interviewForm.update({ where: { id }, data: { isActive: false } })
      return { message: 'This form has interviews on record, so it was turned off instead of deleted.' }
    }
    await this.prisma.interviewForm.delete({ where: { id } }).catch(() => { throw new NotFoundException('Form not found.') })
    return { message: 'Form deleted.' }
  }
}
