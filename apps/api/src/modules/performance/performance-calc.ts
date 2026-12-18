// The sums behind agents' performance (user, 2026-12-18). A month's CPL target is spread over its working days;
// what an agent should have by now is compared with the approved CPL they have.
import { addDays, monthEnd, weekStart } from '../../common/utils/time'

export type ByMonth = Record<string, number | null>
/** The value in force in a month: the latest one set in or before it, so past months keep the value they had. */
export function asOf(map: unknown, month: string): number | null {
  const m = (map ?? {}) as ByMonth
  const key = Object.keys(m).filter(k => k <= month).sort().pop()
  return key ? m[key] : null
}

export interface Counts { submitted: number; approved: number; pending: number; rejected: number; cpl: number; cpa: number }   // cpl and cpa: approved sales by the line's sale type
export const noSales = (): Counts => ({ submitted: 0, approved: 0, pending: 0, rejected: 0, cpl: 0, cpa: 0 })

export type Status = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'POOR' | 'STARTED' | 'OFF' | 'NONE'

/** The days to work out: the current month (with this week, which can reach into the next or last one) or a chosen range. */
export const daysNeeded = (today: string, range?: { from: string; to: string }) => {
  const first = `${today.slice(0, 7)}-01`, last = monthEnd(first), mon = weekStart(today), sun = addDays(mon, 6)
  return range ?? { from: mon < first ? mon : first, to: sun > last ? sun : last }
}

/** Day i of n working days: a whole number, and the days add up to the month's target exactly (user, 2026-12-19: 6.1 a day is not practical). */
const dayTarget = (target: number, i: number, n: number) => Math.round(target * (i + 1) / n) - Math.round(target * i / n)

/** A chart's point, a day or an hour; `over`: it has begun, so its sales count. */
export interface Point { at: string; achieved: number; target: number; working: boolean; over: boolean }

export const SHIFT_HOURS = 9   // 7 PM to 4 AM PKT, as on the dashboard
/** One day hour by hour: the shift, and any other hour with sales. Hours are counted from 7 PM; `now`: the hour running. */
export function hourly(target: number, sales: Map<number, number>, now: number): Point[] {
  const hours = [...new Set([...Array(SHIFT_HOURS).keys(), ...sales.keys()])].sort((a, b) => a - b)
  return hours.map(h => {
    const clock = (19 + h + 24) % 24
    return { at: `${clock % 12 || 12} ${clock < 12 ? 'AM' : 'PM'}`, achieved: sales.get(h) ?? 0, target: h >= 0 && h < SHIFT_HOURS ? dayTarget(target, h, SHIFT_HOURS) : 0, working: true, over: h <= now }
  })
}

export function performance(o: {
  today: string
  share: number                 // how much of today's shift is over, 0 to 1
  range?: { from: string; to: string }
  plan: (month: string) => { target: number | null; rate: number; dates: string[] }   // dates: the month's working days for their campaign
  joined?: string | null; left?: string | null   // a joiner or leaver has the target for their own days only
  sales: Map<string, Counts>    // by day
}) {
  const need = daysNeeded(o.today, o.range)
  const all: (Counts & { date: string; working: boolean; aimed: boolean; achieved: number; target: number; done: number })[] = []
  for (let d = need.from; d <= need.to; d = addDays(d, 1)) {
    const { target, rate, dates } = o.plan(d.slice(0, 7)), c = o.sales.get(d) ?? noSales()
    const working = dates.includes(d) && (!o.joined || d >= o.joined) && (!o.left || d < o.left)
    all.push({
      ...c, date: d, working, aimed: !!target, achieved: c.cpl + c.cpa * rate, target: working && target ? dayTarget(target, dates.indexOf(d), dates.length) : 0,
      done: !working || d > o.today ? 0 : d < o.today ? 1 : o.share,
    })
  }

  const span = (key: string, from: string, to: string) => {
    const days = all.filter(d => d.date >= from && d.date <= to), mine = days.filter(d => d.working)
    const sum = (f: (d: (typeof all)[number]) => number, list = days) => list.reduce((t, d) => t + f(d), 0)
    const achieved = sum(d => d.achieved), target = sum(d => d.target), expected = sum(d => d.target * d.done)
    const status = (): Status => {
      if (!days.some(d => d.aimed)) return 'NONE'
      if (!target) return mine.length ? 'NONE' : 'OFF'
      if (achieved >= target) return 'EXCELLENT'
      if (sum(d => d.done) < 1) return 'STARTED'   // not judged before one full shift is over
      const pace = expected ? achieved / expected : 1   // a small target can leave the first days with none
      return pace >= 1.1 ? 'EXCELLENT' : pace >= 0.9 ? 'GOOD' : pace >= 0.7 ? 'MODERATE' : 'POOR'
    }
    return {
      key, from, to, achieved, target, expected: Math.round(expected), status: status(),
      submitted: sum(d => d.submitted), approved: sum(d => d.approved), pending: sum(d => d.pending), rejected: sum(d => d.rejected), cpl: sum(d => d.cpl), cpa: sum(d => d.cpa),
      workingDays: mine.length, daysLeft: mine.filter(d => d.date >= o.today && d.done < 1).length,
    }
  }

  const month = o.today.slice(0, 7), first = o.range?.from ?? `${month}-01`, last = o.range?.to ?? monthEnd(`${month}-01`)
  const mon = weekStart(o.today)
  const periods = o.range
    ? [span('custom', first, last)]
    : [
        span('day', o.today, o.today),
        span('week', mon, addDays(mon, 6)),
        span('month', first, last),
        o.today <= `${month}-15` ? span('half', first, `${month}-15`) : span('half', `${month}-16`, last),
      ]

  // For the weekly table: the month, or the chosen range
  const weeks: ReturnType<typeof span>[] = []
  for (let d = first; d <= last;) { const sun = addDays(weekStart(d), 6), end = sun > last ? last : sun; weeks.push(span(d, d, end)); d = addDays(end, 1) }
  // For the charts: every day worked out, so this week's days in another month are there too
  const days: Point[] = all.map(d => ({ at: d.date, achieved: d.achieved, target: d.target, working: d.working, over: d.date <= o.today }))
  return { periods, weeks, days }
}
