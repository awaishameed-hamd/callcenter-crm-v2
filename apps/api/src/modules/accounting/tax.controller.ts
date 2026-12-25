import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { AccountantGuard } from './accounting.controller'
import { TaxService } from './tax.service'
import { WithholdingService } from './withholding.service'
import { CurrentUser } from '../../common/decorators/current-user.decorator'

type B = Record<string, any>

/** Sales tax and withholding: codes, sections, reports, certificates, and paying withheld tax to the government */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/tax')
export class TaxController {
  constructor(private tax: TaxService, private wht: WithholdingService) {}

  @Get('codes')               codes() { return this.tax.codes() }
  @Post('codes')              add(@Body() b: B) { return this.tax.codeSave(null, b) }
  @Put('codes/:id')           edit(@Param('id') id: string, @Body() b: B) { return this.tax.codeSave(id, b) }
  @Delete('codes/:id')        remove(@Param('id') id: string) { return this.tax.codeDelete(id) }
  @Get('summary')             summary(@Query() q: Record<string, string>) { return this.tax.summary(q) }
  @Get('detail')              detail(@Query() q: Record<string, string>) { return this.tax.detail(q) }
  @Get('certificate/:id')     certificate(@Param('id') id: string) { return this.tax.certificate(id) }

  // Withholding sections and payments
  @Post('codes/:id/rates')            rate(@Param('id') id: string, @Body() b: B) { return this.tax.rateSave(id, b) }
  @Delete('codes/:id/rates/:rateId')  rateRemove(@Param('id') id: string, @Param('rateId') r: string) { return this.tax.rateDelete(id, r) }
  @Post('suggest')                    suggest(@Body() b: B) { return this.wht.suggest(b) }
  @Post('preview')                    preview(@Body() b: B) { return this.wht.preview(b) }
  @Put('payees/:id')                  payee(@Param('id') id: string, @Body() b: B) { return this.wht.partyStatus(id, b) }
  @Post('review')                     review(@CurrentUser() u: any, @Body() b: B) { return this.wht.review(u.id, b) }

  // Tax deposits: payment slips (PSID) and their CPR numbers
  @Get('owed')                        owed() { return this.wht.owed() }
  @Get('payable')                     payable(@Query() q: Record<string, string>) { return this.wht.payable(q) }
  @Get('deposits')                    deposits(@Query() q: Record<string, string>) { return this.wht.deposits(q) }
  @Post('deposits')                   prepare(@CurrentUser() u: any, @Body() b: B) { return this.wht.prepare(u.id, b) }
  @Put('deposits/numbers')            numbers(@Body() b: B) { return this.wht.numbers(b) }
  @Post('deposits/pay')               pay(@CurrentUser() u: any, @Body() b: B) { return this.wht.pay(u.id, b) }
  @Get('deposits/:id')                deposit(@Param('id') id: string) { return this.wht.deposit(id) }
  @Delete('deposits/:id')             undo(@Param('id') id: string) { return this.wht.undo(id) }
}
