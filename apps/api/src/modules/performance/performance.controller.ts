import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common'
import { Role } from '@crm/shared'
import { PerformanceService } from './performance.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard }   from '../../common/guards/roles.guard'
import { Roles }        from '../../common/decorators/roles.decorator'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('performance')
export class PerformanceController {
  constructor(private performance: PerformanceService) {}

  @Roles(Role.AGENT)
  @Get('me')
  me(@CurrentUser() actor: any, @Query('from') from?: string, @Query('to') to?: string) { return this.performance.one(actor.id, from, to) }

  @Roles(Role.ADMIN, Role.DIRECTOR)
  @Put('rate')
  setRate(@Body() b: Record<string, unknown>) { return this.performance.setRate(b) }

  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Get()
  team(@Query('from') from?: string, @Query('to') to?: string) { return this.performance.team(from, to) }

  // The same people who set the target in My Team
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Put(':id/target')
  setTarget(@Param('id') id: string, @Body() b: Record<string, unknown>) { return this.performance.setTarget(id, b) }

  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Get(':id')
  one(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) { return this.performance.one(id, from, to) }
}
