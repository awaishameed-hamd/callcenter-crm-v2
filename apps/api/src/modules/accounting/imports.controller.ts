import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from './accounting.controller'
import { ImportsService } from './imports.service'

/** The import wizard: { rows, commit, date? }. Without commit it only checks the file (Phase 5) */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/imports')
export class ImportsController {
  constructor(private imports: ImportsService) {}

  @Post(':kind') run(@CurrentUser() u: any, @Param('kind') kind: string, @Body() b: Record<string, any>) { return this.imports.run(u.id, kind, b) }
}
