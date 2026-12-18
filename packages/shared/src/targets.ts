// An agent's monthly CPL target by the month each one starts from, e.g. {"2026-12": 50, "2027-01": 90} (user, 2026-12-18).
export type Targets = Record<string, number | null>

/** The target for a month: the latest one set in or before it. The first one ever set also covers every month before it. */
export function targetFor(targets: unknown, month: string): number | null {
  const t = (targets ?? {}) as Targets, keys = Object.keys(t).sort()
  return t[keys.filter(k => k <= month).pop() ?? keys[0]] ?? null
}

/** The list once a target starts from a month: the months before it keep theirs, and so does a later change already set. */
export function withTarget(targets: unknown, month: string, value: number | null, thisMonth: string): Targets {
  const t = (targets ?? {}) as Targets
  // The first target covers all months, so it is kept from this month: changing a later month then leaves this one alone
  const next: Targets = { ...t, [Object.keys(t).length ? month : thisMonth]: value }, out: Targets = {}
  let last: number | null | undefined
  for (const k of Object.keys(next).sort()) { if (next[k] !== last) out[k] = next[k]; last = next[k] }
  return Object.keys(out).some(k => out[k] !== null) ? out : {}
}
