import {
  Controller, Get, Post, Patch, Body, Param, Query,
  UseGuards, ParseIntPipe, DefaultValuePipe,
} from '@nestjs/common'
import { JwtAuthGuard }       from '../../common/guards/jwt-auth.guard'
import { RolesGuard }         from '../../common/guards/roles.guard'
import { Roles }              from '../../common/decorators/roles.decorator'
import { WorkingDaysService } from './working-days.service'
import { AttendanceService, workingDaysWindow } from '../attendance/attendance.service'
import { fail } from '../../common/utils/validate'
import { SetupWorkingDaysDto } from './dto/setup-working-days.dto'
import { Role } from '@crm/shared'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { assertHrDesk } from '../../common/utils/staff-policy'

@Controller('working-days')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkingDaysController {
  constructor(
    private readonly svc:        WorkingDaysService,
    private readonly attendance: AttendanceService,
  ) {}

  @Get()
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  getMonth(
    @Query('month', new DefaultValuePipe(new Date().getMonth() + 1), ParseIntPipe) month: number,
    @Query('year',  new DefaultValuePipe(new Date().getFullYear()),  ParseIntPipe) year:  number,
  ) {
    return this.svc.getMonth(month, year)
  }

  /** Editing Window (per role): refuses a role that is turned off. */
  private async windowFor(user: any) {
    const win = workingDaysWindow((await this.attendance.getSettings()).working_days_edit, user.role, user.managerType)
    if (!win) fail('Your role cannot change working days. An admin can allow it under Editing Window.')
    return win!
  }

  @Post('setup')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  async setup(@CurrentUser() user: any, @Body() dto: SetupWorkingDaysDto) {
    assertHrDesk(user)
    return this.svc.setupMonth(dto, await this.windowFor(user))
  }

  @Patch(':date/login-time')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  async updateLoginTime(
    @CurrentUser() user: any,
    @Param('date') date: string,
    @Body('login_time') loginTime: string,
  ) {
    assertHrDesk(user)
    const win = await this.windowFor(user)
    if (date < win.from || date > win.to) fail('This day is outside the working days editing window.')
    return this.svc.updateLoginTime(date, loginTime)
  }

  @Patch('settings/:key')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  updateSetting(
    @CurrentUser() user: any,
    @Param('key') key: string,
    @Body('value') value: string,
  ) {
    assertHrDesk(user)
    // Same rule as /attendance/settings: who edits attendance, and how far back, is an admin/director decision
    if ((key === 'edit_days' || key === 'working_days_edit') && user.role !== Role.ADMIN && user.role !== Role.DIRECTOR) fail('Only an admin or director can change who edits attendance.')
    return this.attendance.updateSetting(key, value)
  }
}
