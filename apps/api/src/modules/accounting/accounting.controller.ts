import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Query, UseGuards, CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Role, ManagerType } from '@crm/shared'
import { AccountingService } from './accounting.service'
import { ArApService } from './ar-ap.service'
import type { Side } from './ar-ap.service'

const side = (s: string): Side => (s === 'vendors' ? 'vendor' : 'customer')
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'
import { PapersService } from './papers.service'
import { SearchService } from './search.service'

@Injectable()
export class AccountantGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const user = ctx.switchToHttp().getRequest().user
    const ok = user?.role === Role.ADMIN || user?.role === Role.DIRECTOR || (user?.role === Role.MANAGER && user?.managerType === ManagerType.ACCOUNTANT)   // Director too (user, 2026-12-11)
    if (!ok) throw new ForbiddenException('Accounting module access denied.')
    return true
  }
}

@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting')
export class AccountingController {
  constructor(private acc: AccountingService, private arap: ArApService, private papers: PapersService, private find: SearchService) {}

  @Get('search')                             search(@Query('q') q?: string) { return this.find.search(q) }

  // Customers and vendors, QuickBooks style (ar-ap.service)
  @Get('dashboard')                          dashboard() { return this.arap.dashboard() }
  @Get('centre/:side(customers|vendors)')    centre(@Param('side') s: string, @Query() q: Record<string, string>) { return this.arap.centre(side(s), q) }
  @Get('centre/:side(customers|vendors)/:id') partyDetail(@Param('side') s: string, @Param('id') id: string) { return this.arap.partyDetail(id, side(s)) }
  @Get('open-items/:side(customers|vendors)/:id') openItems(@Param('side') s: string, @Param('id') id: string) { return this.arap.openItems(id, side(s)) }
  @Get('open-documents/:side(customers|vendors)') openDocuments(@Param('side') s: string) { return this.arap.openDocuments(side(s)) }
  @Get('undeposited')                        undeposited() { return this.arap.undeposited() }
  // Each entry screen may send `attachments` (user, 2026-12-11): they go on what it made
  @Post('receive-payment')                   async receivePayment(@CurrentUser() u: any, @Body() b: Record<string, any>) { const r = await this.arap.receivePayment(u.id, b); await this.acc.attachFiles([r.id], b.attachments, u.id); return r }
  @Post('pay-bills')                         async payBills(@CurrentUser() u: any, @Body() b: Record<string, any>) { const r = await this.arap.payBills(u.id, b); await this.acc.attachFiles(r.map(v => v.id), b.attachments, u.id); return r }
  @Get('credit-memo-accounts')               creditMemoAccounts() { return this.arap.creditMemoAccounts() }
  @Post('credit-memos')                      async creditMemo(@CurrentUser() u: any, @Body() b: Record<string, any>) { const r = await this.arap.creditMemo(u.id, b); await this.acc.attachFiles([r.id], b.attachments, u.id); return r }
  @Post('payments/:id/apply')                applyPayment(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.arap.applyPayment(u.id, id, b) }
  @Delete('applications/:id')                unapply(@CurrentUser() u: any, @Param('id') id: string) { return this.arap.unapply(u.id, id) }
  @Post('deposits')                          async deposit(@CurrentUser() u: any, @Body() b: Record<string, any>) { const r = await this.arap.deposit(u.id, b); await this.acc.attachFiles([r.id], b.attachments, u.id); return r }

  // Chart of accounts
  @Get('accounts')                coaIndex(@Query() q: Record<string, string>) { return this.acc.coaIndex(q) }
  @Post('accounts/load-defaults') loadDefaults() { return this.acc.loadDefaults() }
  @Post('accounts')               coaStore(@Body() b: Record<string, any>) { return this.acc.coaStore(b) }
  @Put('accounts/:id')            coaUpdate(@Param('id') id: string, @Body() b: Record<string, any>) { return this.acc.coaUpdate(id, b) }
  @Delete('accounts/:id')         coaDestroy(@Param('id') id: string) { return this.acc.coaDestroy(id) }
  @Get('accounts/:id/balance')    coaBalance(@Param('id') id: string) { return this.acc.coaBalance(id) }

  // Classifications
  @Get('classes')               classIndex() { return this.acc.classIndex() }
  @Post('classes')              classStore(@Body() b: Record<string, any>) { return this.acc.classStore(b) }
  @Put('classes/:id')           classUpdate(@Param('id') id: string, @Body() b: Record<string, any>) { return this.acc.classUpdate(id, b) }
  @Patch('classes/:id/toggle')  classToggle(@Param('id') id: string) { return this.acc.classToggle(id) }
  @Delete('classes/:id')        classDelete(@Param('id') id: string) { return this.acc.classDelete(id) }

  // Parties
  @Get('parties')     partiesIndex(@Query() q: Record<string, string>) { return this.acc.partiesIndex(q) }
  @Get('payees/staff')  staffPayees() { return this.acc.staffPayees() }
  @Post('payees/staff') staffPayee(@Body() b: Record<string, any>) { return this.acc.staffPayee(b) }
  @Post('parties')    partiesStore(@Body() b: Record<string, any>) { return this.acc.partiesStore(b) }
  @Put('parties/:id') partiesUpdate(@Param('id') id: string, @Body() b: Record<string, any>) { return this.acc.partiesUpdate(id, b) }

  // Exchange rates
  @Get('exchange-rates/for-date') rateForDate(@Query('currency') currency?: string, @Query('date') date?: string) { return this.acc.rateForDate(currency, date) }
  @Get('exchange-rates')          ratesIndex() { return this.acc.ratesIndex() }
  @Post('exchange-rates')         ratesStore(@Body() b: Record<string, any>) { return this.acc.ratesStore(b) }

  // Vouchers
  @Get('vouchers')              vouchersIndex(@Query() q: Record<string, string>) { return this.acc.vouchersIndex(q) }
  @Post('vouchers')             async vouchersStore(@CurrentUser() u: any, @Body() b: Record<string, any>) {
    // "Repeat" on the form: the recurring template is saved with the entry, or neither is
    const repeat = this.papers.readRepeat(b.recurring)
    this.acc.validateAttachments(b.attachments)   // refuse a bad file before the entry is posted, not after
    const v = await this.acc.vouchersStore(u.id, b, repeat ? { after: (tx, x) => this.papers.templateIn(tx, u.id, b, x, repeat) } : {})
    await this.acc.attachFiles([v.id], b.attachments, u.id); return v
  }
  @Get('vouchers/:id')          vouchersShow(@Param('id') id: string) { return this.acc.vouchersShow(id) }
  @Post('vouchers/:id/reverse') vouchersReverse(@CurrentUser() u: any, @Param('id') id: string) { return this.acc.vouchersReverse(u.id, id) }
  // Opened from the General Ledger on its entry screen and saved there (user, 2026-12-11)
  @Delete('vouchers/:id/attachments/:fileId') detachFile(@Param('id') id: string, @Param('fileId') fileId: string) { return this.acc.detachFile(id, fileId) }
  @Put('vouchers/:id')          async vouchersUpdate(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { this.acc.validateAttachments(b.attachments); const v = await this.acc.vouchersUpdate(u.id, id, b); await this.acc.attachFiles([v.id], b.attachments, u.id); return v }

  // Ledgers
  @Get('gl') generalLedger(@Query() q: Record<string, string>) { return this.acc.generalLedger(q) }
  @Get('gl/accounts') generalLedgerByAccount(@Query() q: Record<string, string>) { return this.acc.generalLedgerByAccount(q) }
  @Get('tb') trialBalance(@Query() q: Record<string, string>) { return this.acc.trialBalance(q) }

  // Reports
  @Get('reports/pnl')               pnl(@Query() q: Record<string, string>) { return this.acc.profitAndLoss(q) }
  @Get('reports/balance-sheet')     balanceSheet(@Query() q: Record<string, string>) { return this.acc.balanceSheet(q) }
  @Get('reports/ar-ageing')         arAgeing(@Query() q: Record<string, string>) { return this.arap.ageing('customer', q) }
  @Get('reports/ap-ageing')         apAgeing(@Query() q: Record<string, string>) { return this.arap.ageing('vendor', q) }
  @Get('reports/by-segment')        bySegment(@Query() q: Record<string, string>) { return this.acc.segmentReport(q) }
}
