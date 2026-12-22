import { ForbiddenException, Injectable } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { NotificationType, byStaffOrder, fullName } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { Role } from '@prisma/client'
import { V, fail } from '../../common/utils/validate'
import { pushToUser } from '../live/user-events'

interface CreateNotificationDto {
  userId: string
  title:  string
  body:   string
  type:   string
  data?:  Record<string, unknown>
}

@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}

  /** Notifications older than 10 days are deleted for good, every night (user, 2026-12-15). */
  @Cron('40 3 * * *')
  async pruneOld() {
    await this.prisma.notification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) } } }).catch(() => {})
  }

  async create(dto: CreateNotificationDto) {
    return this.prisma.notification.create({
      data: {
        userId: dto.userId,
        title:  dto.title,
        body:   dto.body,
        type:   dto.type as NotificationType,
        data:   dto.data as any,
      },
    })
  }

  /** Announcements are sent by managers and above: Admin, Director, any Manager. Never IT, agents or support staff. */
  private assertSender(u: { role: string }) {
    if (!([Role.ADMIN, Role.DIRECTOR, Role.MANAGER] as string[]).includes(u.role)) throw new ForbiddenException('Managers and above send announcements.')
  }

  /** Everyone an announcement can reach: active staff who sign in (support staff do not), in the staff order. */
  async broadcastPeople(u: { id: string; role: string }) {
    this.assertSender(u)
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, role: { not: Role.SUPPORT }, id: { not: u.id } },
      select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, role: true, department: true, agentType: true, managerType: true },
    })
    return rows.sort(byStaffOrder).map(r => ({ id: r.id, name: fullName(r), role: r.role, department: r.department, agentType: r.agentType, managerType: r.managerType }))
  }

  /** Sends one announcement to each chosen person, as a notification with a live pop (user, 2026-12-23). */
  async broadcast(u: { id: string; role: string }, b: Record<string, unknown>) {
    this.assertSender(u)
    const title = V.str(b.title, 'Title', { required: true, max: 120 })!
    const message = V.str(b.body, 'Message', { required: true, max: 1000 })!
    const ids = Array.isArray(b.userIds) ? [...new Set(b.userIds.map(String))] : []
    if (!ids.length) fail('Choose who gets it.')
    if (ids.length > 5000) fail('Too many people.')
    const [me, to] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: u.id }, select: { displayName: true, firstName: true, midName: true, lastName: true } }),
      this.prisma.user.findMany({ where: { id: { in: ids, not: u.id }, isActive: true, role: { not: Role.SUPPORT } }, select: { id: true } }),
    ])
    if (!to.length) fail('None of them can get it.')
    const from = fullName(me), body = `${from}: ${message}`
    await this.prisma.notification.createMany({ data: to.map(t => ({ userId: t.id, title, body, type: NotificationType.SYSTEM, data: { kind: 'broadcast', fromId: u.id } })) })
    for (const t of to) pushToUser(t.id, 'notification', { title, body })
    return { sent: to.length }
  }

  async findForUser(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where:   { userId, ...(unreadOnly && { isRead: false }) },
      orderBy: { createdAt: 'desc' },
      take:    50,
    })
  }

  async markRead(id: string, userId: string) {
    return this.prisma.notification.updateMany({
      where: { id, userId },
      data:  { isRead: true },
    })
  }

  async markAllRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data:  { isRead: true },
    })
  }

  async unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { userId, isRead: false } })
  }

  async delete(id: string, userId: string) {
    return this.prisma.notification.deleteMany({ where: { id, userId } })
  }

  async deleteAll(userId: string) {
    return this.prisma.notification.deleteMany({ where: { userId } })
  }
}
