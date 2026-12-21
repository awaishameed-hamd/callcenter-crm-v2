// The calling shift, in whole hours PKT (user, 2026-12-19: changeable under Attendance Settings). It spreads a day's target over
// its hours and sets the hours on the charts. Saved by the day it starts from, so earlier days keep the hours they were worked in.
import { PrismaService } from '../modules/prisma/prisma.service'
import { fail } from './utils/validate'
import { BUSINESS_TZ, PKT_TZ, parseYmd, todayIn, zonedToUtc } from './utils/time'

export interface Shift { start: number; hours: number }   // start: 0 to 23
export const SHIFT_KEY = 'shift_hours'
export const DEFAULT_SHIFT: Shift = { start: 19, hours: 9 }   // 7 PM to 4 AM

// A sales day is the US Eastern day, which turns at 9 AM PKT in summer and 10 AM in winter: a shift must fit between
const TURN = 10
const read = (v: string): Shift => { const [a, b] = v.split('-').map(Number); return { start: a, hours: (b - a + 24) % 24 } }

/** "18-5", 6 PM to 5 AM, added to the hours saved before it. */
export function withShift(saved: string | undefined, value: string): string {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(value), [a, b] = m ? [Number(m[1]), Number(m[2])] : [-1, -1]
  if (a < 0 || a > 23 || b > 23) fail('Pick the hour the shift starts and the hour it ends.')
  if ((b - TURN + 24) % 24 <= (a - TURN + 24) % 24) fail('The shift must start at 10 AM or later and end by 9 AM the next morning, as a sales day changes then.')
  return JSON.stringify({ ...(saved ? JSON.parse(saved) : {}), [todayIn(BUSINESS_TZ)]: `${a}-${b}` })
}

export async function shiftOn(prisma: PrismaService, day: string): Promise<Shift> {
  const saved: Record<string, string> = JSON.parse((await prisma.attendanceSetting.findUnique({ where: { key: SHIFT_KEY } }))?.value ?? '{}')
  const from = Object.keys(saved).filter(k => k <= day).sort().pop()
  return from ? read(saved[from]) : DEFAULT_SHIFT
}

/** The moment a business day's shift starts; one starting after midnight PKT falls on the next PKT date. */
export function shiftStart(day: string, s: Shift): Date {
  const { y, m, d } = parseYmd(day)
  return zonedToUtc(y, m, d + (s.start < TURN ? 1 : 0), s.start, 0, 0, PKT_TZ)
}

export const hourLabel = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`
