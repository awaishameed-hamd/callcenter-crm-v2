import { Injectable } from '@nestjs/common'
import { CustomerStatus, FRONTER, Role } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { AttendanceService } from '../attendance/attendance.service'
import { ChatService } from '../chat/chat.service'
import { InboxService } from '../inbox/inbox.service'
import { InvoicesService } from '../invoices/invoices.service'
import { isAccountant, isSaleReviewer } from '../../common/utils/staff-policy'

type Actor = { id: string; role: Role; managerType?: string | null; agentType?: string | null }

@Injectable()
export class BadgesService {
  constructor(private prisma: PrismaService, private attendance: AttendanceService, private chat: ChatService, private inbox: InboxService, private invoices: InvoicesService) {}

  // shortcut: up to 15 seconds old, the same for every director; it looks through each line's whole history
  private due: { at: number; n: Promise<number> } | null = null
  private dueCount() {
    if (!this.due || Date.now() - this.due.at > 15_000) {
      const n = this.invoices.dueCount()
      this.due = { at: Date.now(), n }
      n.catch(() => { this.due = null })
    }
    return this.due.n
  }

  /**
   * Every sidebar badge of one person in one answer: each open tab asks every 10 seconds, and it used to be 7 requests.
   * A badge that is not theirs, or that fails, is left out and the sidebar keeps the number it had.
   */
  async all(a: Actor) {
    const final = a.role === Role.ADMIN || a.role === Role.DIRECTOR, books = final || isAccountant(a)
    const sales = (status: CustomerStatus) => this.prisma.customer.count({ where: { status } })
    const jobs: Record<string, false | (() => Promise<number>)> = {
      messages:    () => this.chat.getUnreadCount(a.id),
      // The queue this user acts on: Final Approval for directors and admins, Manager Approval for QA and Floor managers
      approvals:   (final && (() => sales(CustomerStatus.APPROVED))) || (isSaleReviewer(a) && (() => sales(CustomerStatus.PENDING))),
      // New Sale badge, for verifiers: fronters' calls waiting
      fronted:     a.role === Role.AGENT && a.agentType !== FRONTER && (() => sales(CustomerStatus.WITH_VERIFIER)),
      invoicesDue: final && (() => this.dueCount()),
      // Payroll months waiting for the director (user, 2026-12-17), and fines, bonuses and docks waiting for approval or
      // for the accountant to book them (user, 2026-12-22)
      general:     books && (async () => {
        const [runs, entries] = await Promise.all([
          final ? this.prisma.payrollRun.count({ where: { status: 'submitted' } }) : 0,
          this.prisma.payrollEntry.count({ where: { status: { in: final ? ['pending', 'posting'] : ['posting'] } } }),
        ])
        return runs + entries
      }),
      waInbox:     books && (async () => (await this.inbox.counts()).review),
      attApproval: a.role !== Role.AGENT && a.role !== Role.IT && !isAccountant(a) && (() => this.attendance.pendingApprovalCount(a as any)),
    }
    const out: Record<string, number> = {}
    await Promise.all(Object.entries(jobs).map(async ([key, job]) => { if (job) await job().then(n => { out[key] = n }, () => {}) }))
    return out
  }
}
