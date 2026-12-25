import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { Role } from '@crm/shared'
import { ReportsService } from './reports.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard }   from '../../common/guards/roles.guard'
import { Roles }        from '../../common/decorators/roles.decorator'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Get()
  list(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.list(actor, q) }

  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Get('counts')
  counts(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.counts(actor, q) }

  /** Sales sent and approved, by agent, DID or line (lines: directors and admins). */
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Get('summary')
  summary(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.summary(actor, q) }

  /** The Live Board for the big screen: who is working and their sales. */
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Get('board')
  board(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.board(actor, q) }

  /** All sales matching the filters, not just one page; the browser turns them into the Excel file. */
  @Get('export')
  export(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.reports.exportRows(actor, q) }
}
