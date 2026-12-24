import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from './accounting.controller'
import { FbrService } from './fbr.service'

type B = Record<string, any>

/** FBR digital invoicing: tokens, checking and sending invoices, registration look-ups, and the withholding statement */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/fbr')
export class FbrController {
  constructor(private fbr: FbrService) {}

  @Get('tokens')               tokens() { return this.fbr.tokens() }
  @Put('tokens')               saveToken(@CurrentUser() u: any, @Body() b: B) { return this.fbr.saveToken(u, b) }
  @Get('invoices')             invoices(@Query() q: Record<string, string>) { return this.fbr.invoices(q) }
  @Post('invoices/check')      check(@Body() b: B) { return this.fbr.check(b) }
  @Post('invoices/send')       send(@CurrentUser() u: any, @Body() b: B) { return this.fbr.send(u.id, b) }
  @Post('invoices/:id/settle') settle(@Param('id') id: string, @Body() b: B) { return this.fbr.settle(id, b) }
  @Get('paper/:id')            paper(@Param('id') id: string) { return this.fbr.paper(id) }
  @Post('parties/check')       lookUp(@Body() b: B) { return this.fbr.lookUp(b) }
  @Get('statement')            statement(@Query() q: Record<string, string>) { return this.fbr.statement(q) }
}
