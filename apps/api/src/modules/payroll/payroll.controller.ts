import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from '../accounting/accounting.controller'
import { PayrollService } from './payroll.service'

// Anyone signed in: their own pay slips only, for the Profile page (user, 2026-12-17)
@UseGuards(JwtAuthGuard)
@Controller('payroll/mine')
export class MyPayslipsController {
  constructor(private payroll: PayrollService) {}

  @Get()       list(@CurrentUser() u: any) { return this.payroll.mySlips(u.id) }
  @Get(':month') one(@CurrentUser() u: any, @Param('month') month: string) { return this.payroll.mySlip(u.id, month) }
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

  @Get('entries')         entries(@Query('month') month: string) { return this.payroll.entries(month) }
  @Post('entries')        addEntry(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.payroll.addEntry(u, b) }
  @Put('entries/:id')     updateEntry(@Param('id') id: string, @Body() b: Record<string, any>) { return this.payroll.updateEntry(id, b) }
  @Delete('entries/:id')  deleteEntry(@Param('id') id: string) { return this.payroll.deleteEntry(id) }

  @Get('history')         history() { return this.payroll.history() }
  @Get('staff')           staff() { return this.payroll.staff() }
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
