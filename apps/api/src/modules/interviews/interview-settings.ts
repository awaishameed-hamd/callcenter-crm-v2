import { OFFICE_ADDRESS } from '@crm/shared'
import type { PrismaService } from '../prisma/prisma.service'
import { V, fail } from '../../common/utils/validate'

const KEY = 'interview_settings'
/** What a status or result colour can be picked for */
const TONES = ['SELECTED', 'ON_HOLD', 'REJECTED', 'PENDING', 'SCHEDULED', 'ARRIVED', 'COMPLETED', 'NO_SHOW', 'CANCELLED']
/** Screens whose headings can have a colour of their own */
const HEADS = ['schedule', 'walkin', 'form']

/** Dropdowns of the candidate form that HR adds to on the form itself (user, 2026-12-25): name, and the letters the candidate's own field holds */
const LISTS = { sources: ['How they found us', 60], shifts: ['Preferred shift', 40], education: ['Education', 80] } as const
type List = keyof typeof LISTS

/** What Admin can change on Interviews, Settings (user, 2026-12-25), with what applies until someone does. */
export const INTERVIEW_DEFAULTS = {
  /** Empty: the company's heading colour from Sale Form */
  headColor: '',
  /** By screen; a screen not in it takes headColor */
  heads: {} as Record<string, string>,
  /** The strip behind the candidate's name, by screen; teal until picked */
  bars: {} as Record<string, string>,
  colors: {} as Record<string, string>,
  /** A candidate left waiting (arrived, or interviewed with no result) this many days is rejected automatically (user, 2026-12-23); 0 is never */
  autoRejectDays: 15,
  reminderMinutes: 30,
  durationMin: 30,
  sources: ['Walk-in', 'Referral', 'Facebook', 'LinkedIn', 'Indeed', 'Rozee.pk', 'Website', 'Other'],
  shifts: ['Day', 'Evening', 'Night', 'Any'],
  education: ['Matric', 'Intermediate', 'Bachelors', 'Masters', 'Other'],
  /** Where an in-person interview is, when the booking names no place */
  office: OFFICE_ADDRESS,
  /** What each email opens with, and how a cancellation ends; {position} and {when} are the interview's own */
  emails: {
    invite: 'Thank you for applying. We would like to invite you for an interview for the {position} position at Meta Voice.',
    reschedule: 'Your interview for the {position} position at Meta Voice has been moved to a new time.',
    cancel: 'Your interview for the {position} position at Meta Voice, set for {when}, has been cancelled.',
    cancelEnd: 'We will contact you if a new time is arranged.',
  },
  /** How an invitation and a new time end */
  emailNote: 'Please bring your CNIC and an updated CV, and arrive 10 minutes early. If you cannot make it, reply to this email or call us so we can arrange another time.',
}
export type InterviewSettings = typeof INTERVIEW_DEFAULTS

export async function interviewSettings(prisma: Pick<PrismaService, 'appSetting'>): Promise<InterviewSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }), saved = row ? JSON.parse(row.value) : {}
  return { ...INTERVIEW_DEFAULTS, ...saved, office: saved.office || INTERVIEW_DEFAULTS.office }
}

/** Reads, changes and writes the one row; two changes at once wait for each other. */
function change(prisma: PrismaService, next: (now: InterviewSettings) => InterviewSettings) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM app_settings WHERE key = ${KEY} FOR UPDATE`
    const s = next(await interviewSettings(tx)), value = JSON.stringify(s)
    await tx.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } })
    return s
  })
}

const hex = (v: unknown, label: string) => {
  if (!/^#[0-9a-f]{6}$/i.test(String(v))) fail(`${label} must be a hex value like #1E8496.`)
  return String(v)
}
const palette = (v: unknown, keys: string[]) => Object.fromEntries(Object.entries(v ?? {}).filter(([k, c]) => keys.includes(k) && c).map(([k, c]) => [k, hex(c, 'Colour')]))
/** The wording of the emails; a text left empty goes back to the standard one */
export function emailWords(b: Record<string, any>) {
  const { emails, emailNote, office } = INTERVIEW_DEFAULTS
  const text = (v: unknown, or: string) => V.str(v, 'A text of the email', { max: 1000 }) ?? or
  return {
    office: V.str(b.office, 'Office address', { max: 255 }) ?? office,
    emails: { invite: text(b.emails?.invite, emails.invite), reschedule: text(b.emails?.reschedule, emails.reschedule), cancel: text(b.emails?.cancel, emails.cancel), cancelEnd: text(b.emails?.cancelEnd, emails.cancelEnd) },
    emailNote: text(b.emailNote, emailNote),
  }
}

/** Adds one choice to a dropdown of the candidate form, or removes it; candidates who have a removed one keep it. */
export function changeInterviewChoice(prisma: PrismaService, b: Record<string, any>): Promise<InterviewSettings> {
  if (!Object.keys(LISTS).includes(b.list)) fail('Unknown list.')
  const list = b.list as List, [label, max] = LISTS[list]
  const value = V.str(b.value, label, { required: true, max })!, same = (x: string) => x.toLowerCase() === value.toLowerCase()
  return change(prisma, now => {
    const had = now[list], next = b.remove ? had.filter(x => !same(x)) : had.some(same) ? had : [...had, value]
    if (!next.length || next.length > 30) fail(`${label}: keep between 1 and 30 choices.`)
    return { ...now, [list]: next }
  })
}

export async function saveInterviewSettings(prisma: PrismaService, b: Record<string, any>): Promise<InterviewSettings> {
  const int = (k: 'autoRejectDays' | 'reminderMinutes' | 'durationMin', label: string, min: number, max: number) => V.int(b[k], label, { min, max }) ?? INTERVIEW_DEFAULTS[k]
  const next = {
    headColor: b.headColor ? hex(b.headColor, 'Heading colour') : '',
    heads: palette(b.heads, HEADS),
    bars: palette(b.bars, HEADS),
    colors: palette(b.colors, TONES),
    autoRejectDays: int('autoRejectDays', 'Days before a candidate is rejected', 0, 365),
    reminderMinutes: int('reminderMinutes', 'Reminder minutes', 5, 240),
    durationMin: int('durationMin', 'Interview length', 5, 480),
    ...emailWords(b),
  }
  return change(prisma, now => ({ ...next, sources: now.sources, shifts: now.shifts, education: now.education }))
}
