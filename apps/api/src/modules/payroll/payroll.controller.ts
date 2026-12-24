import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from '../accounting/accounting.controller'
import { PayrollService } from './payroll.service'
import { PayrollStatutoryService } from './payroll-statutory.service'

// Anyone signed in: their own pay slips only, for the Profile page (user, 2026-12-17)
@UseGuards(JwtAuthGuard)
@Controller('payroll/mine')
export class MyPayslipsController {
  constructor(private payroll: PayrollService) {}

  @Get()       list(@CurrentUser() u: any) { return this.payroll.mySlips(u.id) }
  @Get('entries') entries(@CurrentUser() u: any) { return this.payroll.myEntries(u.id) }   // before ':month', which would take it
  @Get(':month') one(@CurrentUser() u: any, @Param('month') month: string) { return this.payroll.mySlip(u.id, month) }
}

// Fines & Bonuses for managers, and the requests in General Approval (user, 2026-12-22). Who may do what is checked
// in the service: floor managers bonuses, fines and docks; HR bonuses and docks; QA its QA docks; Accounting all.
@UseGuards(JwtAuthGuard)
@Controller('payroll/desk')
export class PayrollDeskController {
  constructor(private payroll: PayrollService) {}

  @Get()                       desk(@CurrentUser() u: any) { return this.payroll.desk(u) }
  @Get('entries')              entries(@CurrentUser() u: any, @Query('month') month: string) { return this.payroll.entries(u, month) }
  @Post('entries')             add(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.payroll.addEntry(u, b) }
  @Put('entries/:id')          update(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.payroll.updateEntry(u, id, b) }
  @Delete('entries/:id')       remove(@CurrentUser() u: any, @Param('id') id: string) { return this.payroll.deleteEntry(u, id) }
  @Get('requests')             requests(@CurrentUser() u: any) { return this.payroll.requests(u) }
  @Post('requests/:id/approve') approve(@CurrentUser() u: any, @Param('id') id: string) { return this.payroll.decide(u, id, true, null) }
  @Post('requests/:id/reject')  reject(@CurrentUser() u: any, @Param('id') id: string, @Body('note') note: unknown) { return this.payroll.decide(u, id, false, note) }
}

// Statutory deductions, employee loans and final settlements (Phase 7): Accountant, Director and Admin.
// Approving or undoing a settlement is the director's (checked in the service).
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('payroll')
export class PayrollStatutoryController {
  constructor(private st: PayrollStatutoryService) {}

  @Get('statutory')                     setup() { return this.st.setup() }
  @Put('statutory')                     save(@Body() b: Record<string, any>) { return this.st.save(b) }

  @Get('certificate/:userId')           certificate(@Param('userId') id: string, @Query('year') year: string) { return this.st.certificate(id, year) }

  @Get('loans')                         loans() { return this.st.loans() }
  @Post('loans')                        createLoan(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.st.createLoan(u, b) }
  @Delete('loans/repayments/:id')       deleteRepayment(@Param('id') id: string) { return this.st.deleteRepayment(id) }
  @Put('loans/:id')                     updateLoan(@Param('id') id: string, @Body() b: Record<string, any>) { return this.st.updateLoan(id, b) }
  @Post('loans/:id/repay')              repay(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.st.repay(u, id, b) }
  @Delete('loans/:id')                  deleteLoan(@Param('id') id: string) { return this.st.deleteLoan(id) }

  @Get('settlements')                   settlements() { return this.st.settlements() }
  @Post('settlements/preview')          preview(@Body() b: Record<string, any>) { return this.st.preview(b) }
  @Post('settlements')                  createSettlement(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.st.saveSettlement(u, b) }
  @Put('settlements/:id')               updateSettlement(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.st.saveSettlement(u, b, id) }
  @Delete('settlements/:id')            deleteSettlement(@Param('id') id: string) { return this.st.deleteSettlement(id) }
  @Post('settlements/:id/approve')      approve(@CurrentUser() u: any, @Param('id') id: string) { return this.st.approveSettlement(u, id) }
  @Post('settlements/:id/undo')         undo(@CurrentUser() u: any, @Param('id') id: string) { return this.st.undoSettlement(u, id) }
  @Post('settlements/:id/pay')          pay(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.st.paySettlement(u, id, b) }
  @Post('settlements/:id/undo-payment') undoPayment(@Param('id') id: string) { return this.st.undoSettlementPayment(id) }
}

// Payroll: Accountant, Director and Admin, as Accounting. Approving or sending back is the director's (checked in the service).
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('payroll')
export class PayrollController {
  constructor(private payroll: PayrollService) {}

  @Get('settings')        settings() { return this.payroll.settings() }
  @Put('settings')        saveSettings(@Body() b: Record<string, any>) { return this.payroll.saveSettings(b) }

  @Get('items')           items() { return this.payroll.items() }
  @Post('items')          createItem(@Body() b: Record<string, any>) { return this.payroll.createItem(b) }
  @Put('items/:id')       updateItem(@Param('id') id: string, @Body() b: Record<string, any>) { return this.payroll.updateItem(id, b) }
  @Delete('items/:id')    deleteItem(@Param('id') id: string) { return this.payroll.deleteItem(id) }

  @Get('entries')         entries(@CurrentUser() u: any, @Query('month') month: string) { return this.payroll.entries(u, month) }
  @Post('entries')        addEntry(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.payroll.addEntry(u, b) }
  @Put('entries/:id')     updateEntry(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.payroll.updateEntry(u, id, b) }
  @Delete('entries/:id')  deleteEntry(@CurrentUser() u: any, @Param('id') id: string) { return this.payroll.deleteEntry(u, id) }

  // Auto bonuses and deductions from sales (user, 2026-12-22)
  @Get('rules')           rules() { return this.payroll.rules() }
  @Post('rules')          createRule(@Body() b: Record<string, any>) { return this.payroll.createRule(b) }
  @Put('rules/:id')       updateRule(@Param('id') id: string, @Body() b: Record<string, any>) { return this.payroll.updateRule(id, b) }
  @Delete('rules/:id')    deleteRule(@Param('id') id: string) { return this.payroll.deleteRule(id) }

  @Get('history')         history() { return this.payroll.history() }
  @Get('staff')           staff(@Query('all') all?: string) { return this.payroll.staff(!!all) }
  @Get('payment-accounts') paymentAccounts() { return this.payroll.paymentAccounts() }
  @Get('links')            links() { return this.payroll.links() }
  @Get('by-voucher/:id')   byVoucher(@Param('id') id: string) { return this.payroll.byVoucher(id) }
  @Delete('by-voucher/:id') unlinkVoucher(@Param('id') id: string) { return this.payroll.unlinkVoucher(id) }
  @Get('payable')          payable(@Query('month') month: string, @Query('mode') mode?: string, @Query('except') except?: string) { return this.payroll.payable(month, mode, except) }
  @Get('payable-account')  payableAccount() { return this.payroll.payableAccount() }
  @Put('payable-account')  setPayableAccount(@Body() b: Record<string, any>) { return this.payroll.setPayableAccount(b) }
  @Get('journal-accounts') journalSetup() { return this.payroll.journalSetup() }
  @Put('journal-accounts') setJournalLine(@Body() b: Record<string, any>) { return this.payroll.setJournalLine(b) }

  @Get('runs/:month')                       sheet(@Param('month') month: string) { return this.payroll.sheet(month) }
  @Put('runs/:month/staff/:userId')         setOverride(@Param('month') month: string, @Param('userId') userId: string, @Body() b: Record<string, any>) { return this.payroll.setOverride(month, userId, b) }
  @Get('runs/:month/journal')               journal(@Param('month') month: string) { return this.payroll.journalPreview(month) }
  @Put('runs/:month/journal')               setJournal(@Param('month') month: string, @Body() b: Record<string, any>) { return this.payroll.setJournal(month, b) }
  @Post('runs/:month/submit')               submit(@CurrentUser() u: any, @Param('month') month: string) { return this.payroll.submit(u, month) }
  @Post('runs/:month/send-back')            sendBack(@CurrentUser() u: any, @Param('month') month: string, @Body('note') note: unknown) { return this.payroll.sendBack(u, month, note) }
  @Post('runs/:month/undo-approval')        undoApproval(@CurrentUser() u: any, @Param('month') month: string) { return this.payroll.undoApproval(u, month) }
  @Post('runs/:month/approve')              approve(@CurrentUser() u: any, @Param('month') month: string) { return this.payroll.approve(u, month) }
  @Post('runs/:month/publish')              publish(@Param('month') month: string) { return this.payroll.publish(month, true) }
  @Post('runs/:month/unpublish')            unpublish(@Param('month') month: string) { return this.payroll.publish(month, false) }
  @Post('runs/:month/pay')                  pay(@CurrentUser() u: any, @Param('month') month: string, @Body() b: Record<string, any>) { return this.payroll.pay(u, month, b) }

  @Post('payments/:id/attachments')         attach(@CurrentUser() u: any, @Param('id') id: string, @Body('attachments') files: unknown) { return this.payroll.attach(u, id, files) }
  @Delete('payments/:id')                   undoPayment(@CurrentUser() u: any, @Param('id') id: string) { return this.payroll.undoPayment(u, id) }
}
