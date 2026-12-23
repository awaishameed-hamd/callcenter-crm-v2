import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { AccountantGuard } from './accounting.controller'
import { ReportsPackService } from './reports-pack.service'

/** One route for the whole reports pack; each report is a table the Reports screen renders and exports (Phase 6) */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/reports/pack')
export class ReportsPackController {
  constructor(private pack: ReportsPackService) {}

  @Get(':key') run(@Param('key') key: string, @Query() q: Record<string, string>) { return this.pack.run(key, q) }
}
