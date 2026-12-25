// Who may change working days, and how many past and upcoming days each (today always, when on). Per role since
// 2026-12-14 (user); a saved single window counts for every role. Same parsing as the API's workingDaysRules.
type DaysWin = { past: number; future: number } | null
const WD_ROLES: [string, string][] = [['ADMIN', 'Admin'], ['DIRECTOR', 'Director'], ['HR_MANAGER', 'HR Manager']]
const WD_DEFAULT = { past: 1, future: 365 }
export function workingDaysRules(raw?: string): Record<string, DaysWin> {
  let w: any = {}
  try { w = JSON.parse(raw ?? '{}') ?? {} } catch { /* defaults */ }
  const one = (x: any): DaysWin => (x === null ? null : { ...WD_DEFAULT, ...x })
  const single = 'past' in w || 'future' in w
  return Object.fromEntries(WD_ROLES.map(([r]) => [r, single ? one(w) : r in w ? one(w[r]) : { ...WD_DEFAULT }]))
}
export const workingDaysKey = (u: any) => (u?.role === 'MANAGER' ? 'HR_MANAGER' : u?.role)
