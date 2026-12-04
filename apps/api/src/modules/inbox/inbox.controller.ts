import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, UseGuards, CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Role, ManagerType } from '@crm/shared'
import { InboxService } from './inbox.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'

/** The WhatsApp Inbox is for Admins, Directors and Accountants (user, 2026-12-03). */
@Injectable()
export class InboxGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const u = ctx.switchToHttp().getRequest().user
    const ok = u?.role === Role.ADMIN || u?.role === Role.DIRECTOR || (u?.role === Role.MANAGER && u?.managerType === ManagerType.ACCOUNTANT)
    if (!ok) throw new ForbiddenException('WhatsApp Inbox access denied.')
    return true
  }
}

@UseGuards(JwtAuthGuard, InboxGuard)
@Controller('inbox')
export class InboxController {
  constructor(private inbox: InboxService) {}

  @Get()          list(@Query() q: Record<string, string>) { return this.inbox.list(q) }
  @Get('counts')  counts() { return this.inbox.counts() }
  @Get('options') options() { return this.inbox.options() }
  @Post('bulk')   bulk(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.inbox.bulk(b, u.id) }

  @Get('rules')                         rules() { return this.inbox.rules() }
  @Post('rules')                        createRule(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.inbox.saveRule(null, b, u.id) }
  @Get('rules/suggestions')             ruleSuggestions() { return this.inbox.ruleSuggestions() }
  @Post('rules/suggestions/dismiss')    dismissSuggestion(@Body() b: Record<string, any>) { return this.inbox.dismissSuggestion(b) }
  @Put('rules/:id')                     updateRule(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.saveRule(id, b, u.id) }
  @Delete('rules/:id')                  deleteRule(@Param('id') id: string) { return this.inbox.deleteRule(id) }

  @Get('settings')  settings() { return this.inbox.settings() }
  @Put('settings')  saveSettings(@Body() b: Record<string, any>) { return this.inbox.saveSettings(b) }

  @Get('whatsapp')               whatsapp() { return this.inbox.whatsapp() }
  @Post('whatsapp/connect')      connect() { return this.inbox.connect() }
  @Post('whatsapp/pause')        pause() { return this.inbox.pause() }
  @Post('whatsapp/logout')       logout() { return this.inbox.logout() }
  @Patch('whatsapp/chats/:id')   linkChat(@Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.linkChat(id, b) }

  @Patch(':id')        update(@Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.update(id, b) }
  @Post(':id/add')     add(@CurrentUser() u: any, @Param('id') id: string) { return this.inbox.add(id, u.id) }
  @Post(':id/post')    post(@Param('id') id: string) { return this.inbox.post(id) }
  @Post(':id/back')    back(@Param('id') id: string) { return this.inbox.back(id) }
  @Post(':id/delete-draft') deleteDraft(@Param('id') id: string) { return this.inbox.deleteDraft(id) }
  @Post(':id/exclude') exclude(@Param('id') id: string) { return this.inbox.exclude(id) }
  @Post(':id/restore') restore(@Param('id') id: string) { return this.inbox.restore(id) }
  @Post(':id/retry')   retry(@Param('id') id: string) { return this.inbox.retry(id) }
}
