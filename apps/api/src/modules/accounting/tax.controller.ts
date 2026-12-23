import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { AccountantGuard } from './accounting.controller'
import { TaxService } from './tax.service'

type B = Record<string, any>

/** Sales tax and withholding: codes, reports and withholding certificates (Phase 3) */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/tax')
export class TaxController {
  constructor(private tax: TaxService) {}

  @Get('codes')               codes() { return this.tax.codes() }
  @Post('codes')              add(@Body() b: B) { return this.tax.codeSave(null, b) }
  @Put('codes/:id')           edit(@Param('id') id: string, @Body() b: B) { return this.tax.codeSave(id, b) }
  @Delete('codes/:id')        remove(@Param('id') id: string) { return this.tax.codeDelete(id) }
  @Get('summary')             summary(@Query() q: Record<string, string>) { return this.tax.summary(q) }
  @Get('detail')              detail(@Query() q: Record<string, string>) { return this.tax.detail(q) }
  @Get('certificate/:id')     certificate(@Param('id') id: string) { return this.tax.certificate(id) }
}
