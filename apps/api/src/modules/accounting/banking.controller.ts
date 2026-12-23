import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { Role } from '@crm/shared'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from './accounting.controller'
import { BankingService } from './banking.service'

type B = Record<string, any>

/** Banking: reconcile, statement lines for review and bank rules (user, 2026-12-24) */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/banking')
export class BankingController {
  constructor(private bank: BankingService) {}

  @Get('accounts')                         accounts() { return this.bank.accounts() }

  @Get('rules')                            rules() { return this.bank.rules() }
  @Post('rules')                           ruleAdd(@CurrentUser() u: any, @Body() b: B) { return this.bank.ruleSave(u.id, null, b) }
  @Put('rules/:id')                        ruleEdit(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { return this.bank.ruleSave(u.id, id, b) }
  @Delete('rules/:id')                     ruleDelete(@CurrentUser() u: any, @Param('id') id: string) { return this.bank.ruleDelete(u.id, id) }

  @Post('lines/exclude')                   exclude(@Body() b: B) { return this.bank.exclude(b.ids) }
  @Post('lines/accept')                    accept(@CurrentUser() u: any, @Body() b: B) { return this.bank.accept(u.id, b.ids) }
  @Post('lines/:id/add')                   add(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { return this.bank.add(u.id, id, b) }
  @Post('lines/:id/match')                 match(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { return this.bank.match(u.id, id, b) }
  @Post('lines/:id/undo')                  undo(@Param('id') id: string) { return this.bank.undo(id) }

  @Get('reconciliations/:id')              report(@Param('id') id: string) { return this.bank.report(id) }
  @Post('reconciliations/:id/undo')        reconcileUndo(@CurrentUser() u: any, @Param('id') id: string) {
    if (u.role !== Role.ADMIN && u.role !== Role.DIRECTOR) throw new ForbiddenException('Only an admin or director can undo a reconciliation.')
    return this.bank.reconcileUndo(id)
  }

  @Get(':accountId/lines')                 feed(@Param('accountId') id: string, @Query('status') s: string) { return this.bank.feed(id, s) }
  @Get(':accountId/mapping')               mapping(@Param('accountId') id: string) { return this.bank.mapping(id) }
  @Post(':accountId/import')               import(@CurrentUser() u: any, @Param('accountId') id: string, @Body() b: B) { return this.bank.import(u.id, id, b) }
  @Get(':accountId/reconcile')             reconcile(@Param('accountId') id: string) { return this.bank.reconcile(id) }
  @Post(':accountId/reconcile')            start(@CurrentUser() u: any, @Param('accountId') id: string, @Body() b: B) { return this.bank.reconcileStart(u.id, id, b) }
  @Put(':accountId/reconcile')             edit(@Param('accountId') id: string, @Body() b: B) { return this.bank.reconcileEdit(id, b) }
  @Delete(':accountId/reconcile')          cancel(@Param('accountId') id: string) { return this.bank.reconcileCancel(id) }
  @Post(':accountId/reconcile/tick')       tick(@Param('accountId') id: string, @Body() b: B) { return this.bank.reconcileTick(id, b) }
  @Post(':accountId/reconcile/finish')     finish(@CurrentUser() u: any, @Param('accountId') id: string) { return this.bank.reconcileFinish(u.id, id) }
  @Get(':accountId/reconciliations')       history(@Param('accountId') id: string) { return this.bank.history(id) }
}
