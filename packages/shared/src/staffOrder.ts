// The order staff are listed in everywhere (My Team, Payroll, Attendance), user 2026-12-14:
// admin, directors, managers, IT manager, support staff (part of management), then agents by type
// (verifiers, fronters, then any other type); inside each group by ID in sequence (A00001, A00002 ...).
// Written without newer methods because this package compiles for an older JS target.

const AGENT_TYPE_ORDER = ['Verifier', 'Fronter', 'Closer', 'Self Closer']
const ROLE_RANK: Record<string, number> = { ADMIN: 0, DIRECTOR: 1, MANAGER: 2, IT: 3, SUPPORT: 4, AGENT: 5 }

export interface StaffSortable { role?: string | null; agentType?: string | null; userCode?: string | null; displayName?: string | null }

export function staffRank(u: StaffSortable): number {
  const r = ROLE_RANK[String(u.role || '')]
  if (r === undefined) return 99
  if (u.role !== 'AGENT') return r
  const t = AGENT_TYPE_ORDER.indexOf(u.agentType || '')
  return r + (t < 0 ? AGENT_TYPE_ORDER.length : t)
}

export function byStaffOrder(a: StaffSortable, b: StaffSortable): number {
  return staffRank(a) - staffRank(b)
    || (a.userCode || '').localeCompare(b.userCode || '', 'en', { numeric: true })
    || (a.displayName || '').localeCompare(b.displayName || '')
}
