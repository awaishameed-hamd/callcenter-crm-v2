import { PrismaClient } from '@prisma/client'
import { dateOnly } from '../../common/utils/time'
import { cleanCode } from '../../common/utils/staff-code'

// Commands by WhatsApp (user, 2026-12-15): "Meta approve today's attendance". Only messages typed on the
// linked WhatsApp itself ("Me") may give them, and each runs as the Admin. A fixed list of what the CRM
// does, added to as the user names more; anything else gets a reply saying what it can do.

export type AiAction = { type?: string | null; date?: string | null; staff?: string[] | null }

/** What the AI may pick, as written into its prompt. */
export const ACTIONS_HELP =
  'approve_attendance (approve the attendance waiting for approval on "date": everyone, or only the staff codes in "staff")'

const CAN = 'From WhatsApp I can: approve attendance ("Meta approve today\'s attendance", or for some staff by name).'
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export async function runAction(db: PrismaClient, a: AiAction, today: string): Promise<string> {
  const admin = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } })
  if (!admin) return 'There is no active Admin to act as.'
  switch (a?.type) {
    case 'approve_attendance': {
      const ymd = /^\d{4}-\d{2}-\d{2}$/.test(a.date ?? '') ? a.date! : today
      if (ymd > today) return `${day(ymd)} has not come yet.`
      const codes = (Array.isArray(a.staff) ? a.staff : []).map(c => cleanCode(String(c))).filter(Boolean)
      // As the Attendance page's Approve: present or late, still waiting
      const { count } = await db.attendance.updateMany({
        where: { date: dateOnly(ymd), approvalStatus: 'pending', status: { in: ['PRESENT', 'LATE'] }, ...(codes.length ? { user: { userCode: { in: codes } } } : {}) },
        data: { approvalStatus: 'approved', approvedById: admin.id, approvedAt: new Date() },
      })
      return count ? `✓ Approved ${count} attendance ${count === 1 ? 'record' : 'records'} for ${day(ymd)}.` : `Nothing is waiting for approval on ${day(ymd)}.`
    }
  }
  return `I can't do that from WhatsApp yet. ${CAN}`
}
