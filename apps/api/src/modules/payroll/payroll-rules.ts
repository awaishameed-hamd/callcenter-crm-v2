// Automatic bonuses and deductions worked out from each agent's sales (user, 2026-12-22). Free of the database
// so it can be checked on its own (test/payroll-rules.check.mjs). Management gets manual entries only.
//
// Counted sales: the manager approved them and the director has not rejected them since (APPROVED or
// FINAL_APPROVED), by the day they were submitted, for the closer and the fronter alike, as on Performance.
// Against a target, sales count in target points (a CPA sale is worth the CPL-per-CPA rate), as on Performance.
import { addDays, diffDays } from '../../common/utils/time'

export const RULE_PERIODS = ['month', 'day', 'days'] as const
export const RULE_MEASURES = ['target_pct', 'sales', 'over_target', 'short_target'] as const
export const RULE_PER = ['fixed', 'per_sale', 'basic_rate'] as const

export interface RuleIn {
  id: string; name: string; itemId: string
  agentTypes: string[]          // Verifier, Fronter...; empty = every agent
  period: string; days: number | null   // month | day | days (blocks of N days from the cycle start)
  measure: string               // target_pct | sales | over_target | short_target
  min: number | null; max: number | null   // reached at min, not at max (max null = no upper end)
  amount: number | null; per: string       // fixed per period | per counted sale | basic salary / target per sale
}
export interface RuleHit { ruleId: string; name: string; itemId: string; amount: number; note: string }
export interface RulePerson {
  agentType: string | null; basic: number; target: number | null; rate: number
  from: string; to: string; today: string    // the cycle, and today: a period counts once it is over
  working: string[]                          // the cycle's working days for this person
  own?: Map<string, number | null>           // days whose target was set by hand (ownDays), null = nothing expected
  joined: string | null; left: string | null
  sales: Map<string, { cpl: number; cpa: number }>   // counted sales by day
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')

/** The periods a cycle splits into: the whole cycle, each day, or blocks of N days (a short last block joins the one before). */
export function blocks(from: string, to: string, period: string, days: number | null): { from: string; to: string }[] {
  if (period === 'month') return [{ from, to }]
  const n = period === 'day' ? 1 : Math.max(1, Math.floor(days ?? 1))
  const out: { from: string; to: string }[] = []
  for (let d = from; d <= to; d = addDays(d, n)) out.push({ from: d, to: addDays(d, n - 1) < to ? addDays(d, n - 1) : to })
  const last = out[out.length - 1]
  if (out.length > 1 && diffDays(last.from, last.to) + 1 < n) { out.pop(); out[out.length - 1].to = to }
  return out
}

export function ruleHits(rules: RuleIn[], p: RulePerson): RuleHit[] {
  const hits: RuleHit[] = []
  const employed = (d: string) => (!p.joined || d >= p.joined) && (!p.left || d <= p.left)
  for (const r of rules) {
    if (r.agentTypes.length && !r.agentTypes.includes(p.agentType ?? '')) continue
    const needsTarget = r.measure !== 'sales' || r.per === 'basic_rate'
    if (needsTarget && !(p.target && p.target > 0)) continue
    const rate = r.per === 'basic_rate' ? p.basic / p.target! : r.amount ?? 0
    let total = 0, times = 0, units = 0
    for (const b of blocks(p.from, p.to, r.period, r.days)) {
      if (b.to >= p.today) continue   // not over yet
      let sales = 0, points = 0
      for (let d = b.from; d <= b.to; d = addDays(d, 1)) {
        const s = p.sales.get(d)
        if (s) { sales += s.cpl + s.cpa; points += s.cpl + s.cpa * p.rate }
      }
      // A period's share of the month's target, by the working days in it while employed
      const mine = needsTarget ? p.working.filter(d => d >= b.from && d <= b.to && employed(d)) : [], usual = mine.filter(d => !p.own?.has(d))
      const target = mine.length ? p.target! * usual.length / p.working.length + mine.reduce((t, d) => t + (p.own?.get(d) ?? 0), 0) : 0
      if (needsTarget && target <= 0) continue
      const value = r.measure === 'sales' ? sales : r.measure === 'target_pct' ? points / target * 100
        : r.measure === 'over_target' ? points - target : target - points
      if (value < (r.min ?? (r.measure === 'over_target' || r.measure === 'short_target' ? 1 : 0)) || (r.max != null && value >= r.max)) continue
      const n = r.measure === 'sales' ? sales : r.measure === 'target_pct' ? points : Math.round(value)
      times++; units += n
      total += r.per === 'fixed' ? rate : rate * n
    }
    const amount = Math.round(total)
    if (amount <= 0) continue
    const what = r.measure === 'short_target' ? 'short of target' : r.measure === 'over_target' ? 'over target' : 'counted'
    const note = r.per === 'fixed'
      ? `${times} ${r.period === 'month' ? 'month' : r.period === 'day' ? (times === 1 ? 'day' : 'days') : (times === 1 ? 'period' : 'periods')} x ${fmt(rate)}`
      : `${fmt(units)} ${what} x ${fmt(rate)}`
    hits.push({ ruleId: r.id, name: r.name, itemId: r.itemId, amount, note })
  }
  return hits
}
