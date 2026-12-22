import { Role, ManagerType, CustomerStatus } from '@crm/shared'

type U = { role: Role | string; managerType?: string | null } | null | undefined

export const isHrManager    = (u: U) => u?.role === Role.MANAGER && u?.managerType === ManagerType.HR
export const isAccountant   = (u: U) => u?.role === Role.MANAGER && u?.managerType === ManagerType.ACCOUNTANT
export const isFinalApprover = (u: U) => u?.role === Role.ADMIN || u?.role === Role.DIRECTOR
/** First approval stage: only Floor Managers and QA Managers (same rule as the API). */
export const isSaleReviewer = (u: U) =>
  u?.role === Role.MANAGER && (u?.managerType === ManagerType.FLOOR || u?.managerType === ManagerType.QA)

/** Who may edit or delete a sale: managers and above, but managers not once the director approved it (same rule as the API). */
export const canChangeSale = (u: U, sale: { status: string }) =>
  isFinalApprover(u) || (u?.role === Role.MANAGER && sale.status !== CustomerStatus.FINAL_APPROVED)

export const roleBase = (u: U) => `/${String(u?.role ?? '').toLowerCase()}`

/** Landing page after login: HR managers start on their team, everyone else on the dashboard. */
export function roleHome(u: U) {
  if (!u) return '/login'
  if (u.role === Role.IT) return '/it/attendance'   // IT manager: attendance, chats and profile only, no dashboard
  return isHrManager(u) ? '/manager/team' : `${roleBase(u)}/dashboard`
}

export const ROLE_NAME: Record<string, string> = { ADMIN: 'Admin', DIRECTOR: 'Director', MANAGER: 'Manager', AGENT: 'Agent', SUPPORT: 'Support staff', IT: 'IT Team' }

/** Call-center role with its manager or agent type, e.g. "Manager (HR Manager)", "Agent (Closer)". */
export function staffRole(role?: string | null, type?: string | null) {
  const name = ROLE_NAME[String(role ?? '')] ?? String(role ?? '')
  return type && type !== name ? `${name} (${type})` : name   // IT Team, not "IT Team (IT Team)"
}

const ROLE_PILL: Record<string, { bg: string; color: string }> = {
  ADMIN: { bg: '#EDE9FE', color: '#6D28D9' }, DIRECTOR: { bg: '#DBEAFE', color: '#1D4ED8' },
  MANAGER: { bg: '#E0E7FF', color: '#4338CA' }, AGENT: { bg: '#CFFAFE', color: '#0E7490' },
  SUPPORT: { bg: '#FEF3C7', color: '#92400E' }, IT: { bg: '#DCFCE7', color: '#166534' },
}
export const rolePill = (role?: string | null) => ROLE_PILL[String(role ?? '')] ?? { bg: '#F3F4F6', color: '#374151' }

// Same rules as the API's staff-policy (Laravel call-center rules): attendance belongs to the HR desk
// (Admin, Director, HR Manager); Floor/QA managers only approve their agents' leaves.
type Actor = { id?: string; role: Role | string; managerType?: string | null } | null | undefined
export const hasHrDesk = (u: Actor) => u?.role === Role.ADMIN || u?.role === Role.DIRECTOR || isHrManager(u)
export function attendanceRoles(u: Actor): string[] {
  // Support staff too: they are edited from the Attendance Report (user, 2026-12-14), as the API allows
  if (u?.role === Role.ADMIN) return [Role.DIRECTOR, Role.MANAGER, Role.AGENT, Role.SUPPORT, Role.IT]
  return hasHrDesk(u) ? [Role.MANAGER, Role.AGENT, Role.SUPPORT, Role.IT] : []
}
/** Whether the user may edit this staff member's attendance (never their own). */
export const canManageAttendance = (u: Actor, target: { id?: string; role?: string | null }) =>
  !!u && target.id !== u.id && attendanceRoles(u).includes(String(target.role))

export function roleLabel(u: U) {
  if (!u) return ''
  if (isHrManager(u)) return 'HR Manager'
  if (isAccountant(u)) return 'Accountant'
  return ({ ADMIN: 'Administrator', DIRECTOR: 'Director', MANAGER: 'Manager', AGENT: 'Sales Agent', SUPPORT: 'Support Staff', IT: 'IT Team' } as Record<string, string>)[String(u.role)] ?? String(u.role)
}

/** Manager sub-type restrictions carried over from the Laravel routes. */
export function managerRedirect(u: U, pathname: string): string | null {
  if (u?.role !== Role.MANAGER) return null
  const hrOnly = ['/manager/attendance/working-days', '/manager/attendance/report', '/manager/attendance/daily', '/manager/interviews', '/manager/hr']
  const noHr   = ['/manager/dashboard', '/manager/live-board', '/manager/approvals', '/manager/reports']
  const accountantOnly = ['/manager/accounting', '/manager/payroll']
  // Accountants have no attendance, leave or sale-approval duties in the call center.
  const notAccountant = ['/manager/attendance', '/manager/leaves', '/manager/approvals']
  const match = (list: string[]) => list.some(p => pathname === p || pathname.startsWith(p + '/'))
  // General Approval is the accountant's too: fines and bonuses waiting to be booked (user, 2026-12-22)
  if (match(notAccountant) && isAccountant(u) && !match(['/manager/approvals/general'])) return '/manager/dashboard'
  if (match(hrOnly) && !isHrManager(u)) return '/manager/dashboard'
  if (match(noHr) && isHrManager(u)) return '/manager/team'
  if (match(accountantOnly) && !isAccountant(u)) return isHrManager(u) ? '/manager/team' : '/manager/dashboard'
  return null
}
