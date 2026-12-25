import type { PrismaService } from '../prisma/prisma.service'
import { V, fail } from '../../common/utils/validate'

const KEY = 'interview_settings'
/** What a status or result colour can be picked for */
const TONES = ['SELECTED', 'ON_HOLD', 'REJECTED', 'PENDING', 'SCHEDULED', 'ARRIVED', 'COMPLETED', 'NO_SHOW', 'CANCELLED']
/** Screens whose headings can have a colour of their own */
const HEADS = ['schedule', 'walkin', 'form']

/** What Admin can change on Interviews, Settings (user, 2026-12-25), with what applies until someone does. */
export const INTERVIEW_DEFAULTS = {
  /** Empty: the company's heading colour from Sale Form */
  headColor: '',
  /** By screen; a screen not in it takes headColor */
  heads: {} as Record<string, string>,
  colors: {} as Record<string, string>,
  /** A candidate left waiting (arrived, or interviewed with no result) this many days is rejected automatically (user, 2026-12-23); 0 is never */
  autoRejectDays: 15,
  reminderMinutes: 30,
  durationMin: 30,
  sources: ['Walk-in', 'Referral', 'Facebook', 'LinkedIn', 'Indeed', 'Rozee.pk', 'Website', 'Other'],
  shifts: ['Day', 'Evening', 'Night', 'Any'],
  education: ['Matric', 'Intermediate', 'Bachelors', 'Masters', 'Other'],
  /** Where an in-person interview is, when the booking names no place */
  office: '',
  emailNote: 'Please bring your CNIC and an updated CV, and arrive 10 minutes early. If you cannot make it, reply to this email or call us so we can arrange another time.',
}
export type InterviewSettings = typeof INTERVIEW_DEFAULTS

export async function interviewSettings(prisma: PrismaService): Promise<InterviewSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
  return { ...INTERVIEW_DEFAULTS, ...(row ? JSON.parse(row.value) : {}) }
}

const hex = (v: unknown, label: string) => {
  if (!/^#[0-9a-f]{6}$/i.test(String(v))) fail(`${label} must be a hex value like #1E8496.`)
  return String(v)
}
const palette = (v: unknown, keys: string[]) => Object.fromEntries(Object.entries(v ?? {}).filter(([k, c]) => keys.includes(k) && c).map(([k, c]) => [k, hex(c, 'Colour')]))
/** `max` is what the candidate's own field holds */
const options = (v: unknown, label: string, max: number) => {
  const out = [...new Set((Array.isArray(v) ? v : []).map(x => String(x ?? '').trim()).filter(Boolean))]
  if (!out.length || out.length > 30) fail(`${label}: keep between 1 and 30 options.`)
  if (out.some(x => x.length > max)) fail(`${label}: an option can have ${max} letters at most.`)
  return out
}

export async function saveInterviewSettings(prisma: PrismaService, b: Record<string, any>): Promise<InterviewSettings> {
  const int = (k: 'autoRejectDays' | 'reminderMinutes' | 'durationMin', label: string, min: number, max: number) => V.int(b[k], label, { min, max }) ?? INTERVIEW_DEFAULTS[k]
  const next: InterviewSettings = {
    headColor: b.headColor ? hex(b.headColor, 'Heading colour') : '',
    heads: palette(b.heads, HEADS),
    colors: palette(b.colors, TONES),
    autoRejectDays: int('autoRejectDays', 'Days before a candidate is rejected', 0, 365),
    reminderMinutes: int('reminderMinutes', 'Reminder minutes', 5, 240),
    durationMin: int('durationMin', 'Interview length', 5, 480),
    sources: options(b.sources, 'How they found us', 60),
    shifts: options(b.shifts, 'Preferred shift', 40),
    education: options(b.education, 'Education', 80),
    office: V.str(b.office, 'Office address', { max: 255 }) ?? '',
    emailNote: V.str(b.emailNote, 'Closing lines of the email', { max: 1000 }) ?? INTERVIEW_DEFAULTS.emailNote,
  }
  const value = JSON.stringify(next)
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } })
  return next
}
