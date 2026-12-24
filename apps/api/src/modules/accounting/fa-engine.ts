/**
 * Depreciation and amortisation for the fixed asset registers (IAS 16, IAS 38, IAS 40 cost model), as a pure
 * function so the money can be tested on its own.
 *
 * Time is measured in months: a date's position is year*12 + month + (day-1)/days-in-month, so a full month is
 * exactly 1 and a part month counts by its days. An event dated D happens at the start of D; "up to period end E"
 * means up to the start of the day after E.
 *
 * Every charge is worked out on what is left (IAS 16.50, IAS 36.63, IAS 8.38): straight line spreads the carrying
 * amount less residual over the months left to the end of the useful life, so additions, impairments, revaluations
 * and prospective changes in estimate all carry forward on their own. Written down value applies the yearly rate to
 * the carrying amount at the start of each month. Units of production charges (carrying amount - residual) x units
 * used / units left, at each month end.
 */

export type Method = 'slm' | 'wdv' | 'uop' | 'none'
export type Params = { method: Method; lifeMonths: number | null; rate: number | null; totalUnits: number | null; residual: number }
/** A ledger movement other than depreciation: cost = debit - credit on the cost account; acc = credit - debit on accumulated depreciation and impairment */
export type Ev = { pos: number; cost: number; acc: number; kind: string }
export type EngineIn = {
  /** Available for use (null: under construction, nothing is charged) */
  start: number | null
  base: Params
  /** Prospective changes in estimate, from their date */
  changes: { pos: number; params: Params }[]
  events: Ev[]
  /** Units used in a month, counted at the start of the next month */
  usage: { pos: number; units: number }[]
  /** Held for sale from here (IFRS 5.25): nothing is charged after it */
  heldFrom: number | null
  /** Event kinds left out: ['revaluation'] gives the cost-model figures, ['impairment', 'reversal'] the no-impairment figures */
  skip?: string[]
}
export type EngineOut = { dep: number; cost: number; acc: number; ca: number; lifeEnded: boolean }

const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()   // m is 1-12

/** A YYYY-MM-DD date as a month position (start of that day) */
export function posOf(ymd: string): number {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
  return y * 12 + (m - 1) + (d - 1) / dim(y, m)
}

/** Start of the day after `ymd`: where "up to and including ymd" ends */
export function posAfter(ymd: string): number {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + 1))
  return posOf(t.toISOString().slice(0, 10))
}

const EPS = 1e-9

export function runEngine(e: EngineIn, upTo: number): EngineOut {
  const skip = new Set(e.skip ?? [])
  const events = e.events.filter(v => !skip.has(v.kind) && v.pos <= upTo + EPS).sort((a, b) => a.pos - b.pos)   // the ledger lines come in no set order
  const changes = e.changes.filter(c => c.pos <= upTo + EPS).sort((a, b) => a.pos - b.pos)
  const usage = e.usage.filter(u => u.pos <= upTo + EPS).sort((a, b) => a.pos - b.pos)
  const first = Math.min(upTo, ...events.map(v => v.pos), ...changes.map(c => c.pos), ...(e.start != null ? [e.start] : []))

  // Break points: every event, change, usage, month boundary, the start, held-for-sale and the end
  const pts = new Set<number>([upTo])
  for (const v of events) pts.add(v.pos)
  for (const c of changes) pts.add(c.pos)
  for (const u of usage) pts.add(u.pos)
  if (e.start != null && e.start < upTo) pts.add(e.start)
  if (e.heldFrom != null && e.heldFrom < upTo) pts.add(e.heldFrom)
  for (let m = Math.ceil(first); m < upTo; m++) pts.add(m)
  const points = [...pts].filter(p => p >= first - EPS && p <= upTo + EPS).sort((a, b) => a - b)

  let cost = 0, acc = 0, dep = 0, lifeEnded = false
  let params = e.base
  const endOf = (p: Params) => (e.start != null && p.lifeMonths ? e.start + p.lifeMonths : null)
  let end = endOf(params)
  let unitsLeft = params.totalUnits ?? 0
  let ei = 0, ci = 0, ui = 0
  const active = (p: number) => e.start != null && p >= e.start - EPS && !(e.heldFrom != null && p >= e.heldFrom - EPS)
  const charge = (x: number) => { if (x > 0) { dep += x; acc += x } }

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    while (ei < events.length && events[ei].pos <= p + EPS) { cost += events[ei].cost; acc += events[ei].acc; ei++ }
    while (ci < changes.length && changes[ci].pos <= p + EPS) {
      params = changes[ci].params; end = endOf(params); unitsLeft = params.totalUnits ?? 0; ci++
    }
    const res = params.residual
    // Units of production: the month's units, at its end
    while (ui < usage.length && usage[ui].pos <= p + EPS) {
      const u = usage[ui++]
      if (params.method === 'uop' && e.start != null && u.pos > e.start + EPS && !(e.heldFrom != null && u.pos > e.heldFrom + EPS) && u.units > 0) {
        const left = cost - acc - res
        if (left > 0) charge(unitsLeft > u.units ? left * (u.units / unitsLeft) : left)
        unitsLeft = Math.max(0, unitsLeft - u.units)
      }
    }
    const q = points[i + 1]
    if (q == null || q <= p + EPS || !active(p)) continue
    const left = cost - acc - res
    if (params.method === 'slm' && end != null) {
      if (end > p + EPS) { if (left > 0) charge(left * (Math.min(q, end) - p) / (end - p)) }
      else if (left > 0.005) lifeEnded = true
    } else if (params.method === 'wdv' && params.rate) {
      if (left > 0) charge(Math.min(left, (cost - acc) * (params.rate / 100) * (q - p) / 12))
    }
  }
  // Events dated exactly at the end are in the figures too
  while (ei < events.length) { cost += events[ei].cost; acc += events[ei].acc; ei++ }
  return { dep, cost, acc, ca: cost - acc, lifeEnded }
}
