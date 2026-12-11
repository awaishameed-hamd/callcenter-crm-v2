import { DayType } from '@prisma/client'

type Wd = { dayType: DayType | string; holidayFor?: string[] | null } | null | undefined

/** The day as one person sees it. A holiday set for some departments only (holidayFor) is a normal working
 *  day for everyone else; an empty list means the holiday is for all. No row: weekdays work, weekends off. */
export function dayTypeFor(wd: Wd, dow: number, department?: string | null): DayType {
  const t = (wd?.dayType ?? (dow === 0 || dow === 6 ? DayType.WEEKEND : DayType.WORKING_DAY)) as DayType
  if (t === DayType.HOLIDAY && wd?.holidayFor?.length && !(department && wd.holidayFor.includes(department))) return DayType.WORKING_DAY
  return t
}

/** True when the holiday is for some departments only, so the rest still work that day. */
export const partialHoliday = (wd: Wd) => wd?.dayType === DayType.HOLIDAY && !!wd.holidayFor?.length

/** Prisma user filter for "people who work on this day" when the holiday is partial (null department works). */
export const notOnHoliday = (wd: Wd) =>
  partialHoliday(wd) ? { OR: [{ department: null }, { department: { notIn: wd!.holidayFor! } }] } : {}
