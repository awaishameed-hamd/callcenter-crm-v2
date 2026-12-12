import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { ReportsService } from './reports.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'

@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Get()
  list(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.list(actor, q) }

  /** All sales matching the filters, not just one page; the browser turns them into the Excel file. */
  @Get('export')
  export(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.exportRows(actor, q) }
}
