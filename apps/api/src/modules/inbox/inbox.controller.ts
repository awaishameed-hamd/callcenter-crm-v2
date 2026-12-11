import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, UseGuards, CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Role, ManagerType } from '@crm/shared'
import { InboxService } from './inbox.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { AccountantGuard } from '../accounting/accounting.controller'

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

@UseGuards(JwtAuthGuard, InboxGuard, RolesGuard)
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

  // Settings and the WhatsApp link are for the Admin only (user, 2026-12-04)
  @Roles(Role.ADMIN) @Get('settings')  settings() { return this.inbox.settings() }
  @Roles(Role.ADMIN) @Put('settings')  saveSettings(@Body() b: Record<string, any>) { return this.inbox.saveSettings(b) }

  @Get('whatsapp')               whatsapp(@CurrentUser() u: any) { return this.inbox.whatsapp(u?.role === Role.ADMIN) }
  @Roles(Role.ADMIN) @Post('whatsapp/connect')      connect() { return this.inbox.connect() }
  @Roles(Role.ADMIN) @Post('whatsapp/pause')        pause() { return this.inbox.pause() }
  @Roles(Role.ADMIN) @Post('whatsapp/logout')       logout() { return this.inbox.logout() }
  @Roles(Role.ADMIN) @Post('whatsapp/refresh')      refresh() { return this.inbox.refresh() }
  @Roles(Role.ADMIN) @Patch('whatsapp/chats/:id')   linkChat(@Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.linkChat(id, b) }
  @Roles(Role.ADMIN) @Post('whatsapp/chats')        linkNumber(@Body() b: Record<string, any>) { return this.inbox.linkNumber(b) }

  @Patch(':id')        update(@Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.update(id, b) }
  @Post(':id/add')     add(@CurrentUser() u: any, @Param('id') id: string) { return this.inbox.add(id, u.id) }
  @Post(':id/post')    post(@CurrentUser() u: any, @Param('id') id: string) { return this.inbox.post(id, u.id) }
  // Recorded on the Accounting screens (Record Transaction, Pay Bills, Deposit): Admin and Accountant only, as Accounting itself
  @UseGuards(AccountantGuard) @Post(':id/record') record(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.inbox.record(id, u.id, b) }
  @Post(':id/back')    back(@Param('id') id: string) { return this.inbox.back(id) }
  @Post(':id/delete-draft') deleteDraft(@Param('id') id: string) { return this.inbox.deleteDraft(id) }
  @Post(':id/exclude') exclude(@Param('id') id: string) { return this.inbox.exclude(id) }
  @Post(':id/restore') restore(@Param('id') id: string) { return this.inbox.restore(id) }
  @UseGuards(AccountantGuard) @Post(':id/reopen') reopen(@Param('id') id: string) { return this.inbox.reopen(id) }
  @Post(':id/delete')  remove(@Param('id') id: string) { return this.inbox.remove(id) }
  @Post(':id/retry')   retry(@Param('id') id: string) { return this.inbox.retry(id) }
}
