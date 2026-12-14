import { Injectable } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { NotificationType } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'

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
