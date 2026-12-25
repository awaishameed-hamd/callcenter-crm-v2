// An agent's CPL targets, all in one list (user, 2026-12-18 and 2026-12-25):
//   by the month each one starts from   {"2026-12": 50, "2027-01": 90}      a monthly target
//   for days chosen by hand             {"2026-12-05/2026-12-12": 0}        the total for those days together; 0 = nothing expected, as on leave
// Chosen days win over the month they are in.
export type Targets = Record<string, number | null>

export const addMonth = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n)).toISOString().slice(0, 7) }
/** The months a target starts from, oldest first. */
export const targetMonths = (targets: unknown) => Object.keys((targets ?? {}) as Targets).filter(k => k.length === 7).sort()
/** The days chosen by hand, oldest first. */
export const targetDays = (targets: unknown) => Object.keys((targets ?? {}) as Targets).filter(k => k.length > 7).sort()
  .map(key => ({ key, from: key.slice(0, 10), to: key.slice(11), cpl: (targets as Targets)[key] ?? 0 }))

/** The target for a month: the latest one set in or before it. The first one ever set also covers every month before it. */
export function targetFor(targets: unknown, month: string): number | null {
  const t = (targets ?? {}) as Targets, keys = targetMonths(t)
  return t[keys.filter(k => k <= month).pop() ?? keys[0]] ?? null
}

/** The months without repeats, and the chosen days as they were. */
function tidy(months: Targets, targets: unknown): Targets {
  const out: Targets = {}
  let last: number | null | undefined
  for (const k of Object.keys(months).sort()) { if (months[k] !== last) out[k] = months[k]; last = months[k] }
  const kept: Targets = Object.keys(out).some(k => out[k] !== null) ? out : {}
  for (const d of targetDays(targets)) kept[d.key] = d.cpl
  return kept
}

/** The list once a target starts from a month: the months before it keep theirs, and so does a later change already set. */
export function withTarget(targets: unknown, month: string, value: number | null, thisMonth: string): Targets {
  const t = (targets ?? {}) as Targets, keys = targetMonths(t), next: Targets = {}
  for (const k of keys) next[k] = t[k]
  // The first target covers all months, so it is kept from this month: changing a later month then leaves this one alone
  next[keys.length ? month : thisMonth] = value
  return tidy(next, t)
}

/** The list once chosen months have a target, past ones too; every other month keeps its own. No `from`: from the start. No `to`: onward. */
export function withMonths(targets: unknown, from: string | null, to: string | null, value: number | null, thisMonth: string): Targets {
  const t = (targets ?? {}) as Targets, next: Targets = {}
  for (const k of targetMonths(t)) if ((from && k < from) || (to && k > to)) next[k] = t[k]
  if (from) next[addMonth(from, -1)] = targetFor(t, addMonth(from, -1))
  if (to) next[addMonth(to, 1)] = targetFor(t, addMonth(to, 1))
  next[from ?? to ?? thisMonth] = value
  return tidy(next, t)
}
