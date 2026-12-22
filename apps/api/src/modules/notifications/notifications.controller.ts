import { Body, Controller, Get, Patch, Post, Delete, Param, Query, UseGuards } from '@nestjs/common'
import { NotificationsService } from './notifications.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  @Get()
  findAll(
    @CurrentUser() user: { id: string },
    @Query('unread') unread?: string,
  ) {
    return this.notificationsService.findForUser(user.id, unread === 'true')
  }

  // Announcements: who can be reached, and the send (managers and above, never IT; checked in the service)
  @Get('broadcast/people')
  people(@CurrentUser() user: { id: string; role: string }) {
    return this.notificationsService.broadcastPeople(user)
  }

  @Post('broadcast')
  broadcast(@CurrentUser() user: { id: string; role: string }, @Body() b: Record<string, unknown>) {
    return this.notificationsService.broadcast(user, b)
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: { id: string }) {
    return this.notificationsService.unreadCount(user.id)
  }

  @Patch(':id/read')
  markRead(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.notificationsService.markRead(id, user.id)
  }

  @Patch('read-all')
  markAllRead(@CurrentUser() user: { id: string }) {
    return this.notificationsService.markAllRead(user.id)
  }

  @Delete('all')
  deleteAll(@CurrentUser() user: { id: string }) {
    return this.notificationsService.deleteAll(user.id)
  }

  @Delete(':id')
  delete(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.notificationsService.delete(id, user.id)
  }
}
