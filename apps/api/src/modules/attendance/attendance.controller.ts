import {
  Controller, Get, Post, Patch, Put, Body, Param, Query,
  UseGuards, ParseIntPipe, DefaultValuePipe, ForbiddenException,
} from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard }   from '../../common/guards/roles.guard'
import { Roles }        from '../../common/decorators/roles.decorator'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'
import { AttendanceService } from './attendance.service'
import { UpdateAttendanceDto, CreateAttendanceDto } from './dto/update-attendance.dto'
import { Role } from '@crm/shared'
import { assertHrDesk } from '../../common/utils/staff-policy'
import { PKT_TZ, todayIn } from '../../common/utils/time'
import { V } from '../../common/utils/validate'

@Controller('attendance')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AttendanceController {
  constructor(private readonly svc: AttendanceService) {}

  @Post('self-checkin')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.AGENT)
  selfCheckin(@CurrentUser() user: any) {
    return this.svc.selfCheckin(user.id, user.role)
  }

  @Get('my')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.AGENT)
  getMyAttendance(
    @CurrentUser() user: any,
    @Query('month', new DefaultValuePipe(new Date().getMonth() + 1), ParseIntPipe) month: number,
    @Query('year',  new DefaultValuePipe(new Date().getFullYear()),  ParseIntPipe) year:  number,
  ) {
    return this.svc.getMyAttendance(user.id, month, year)
  }

  @Get('pending-count')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  getPendingCount(@CurrentUser() user: any) {
    return this.svc.pendingApprovalCount(user)
  }

  @Get('report')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  getReport(
    @CurrentUser() user: any,
    @Query('mode')   mode?: string,
    @Query('month',  new DefaultValuePipe(new Date().getMonth() + 1), ParseIntPipe) month: number = 0,
    @Query('year',   new DefaultValuePipe(new Date().getFullYear()),  ParseIntPipe) year:  number = 0,
    @Query('userId') userId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo')   dateTo?: string,
  ) {
    const all = mode === 'all'
    assertHrDesk(user)
    // A date range (Attendance Approval's Today, This Week, This Month or custom dates) wins over month and year
    const from = V.date(dateFrom, 'Date from'), to = V.date(dateTo, 'Date to')
    return this.svc.getReport(all ? null : month, all ? null : year, user, userId, from && to ? { from, to } : undefined)
  }

  @Get('daily')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  getDailyAttendance(
    @CurrentUser() user: any,
    @Query('date') date?: string,
  ) {
    const d = date ?? todayIn(PKT_TZ)
    assertHrDesk(user)
    return this.svc.getDailyAttendance(d, user)
  }

  @Get('opening')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  getOpeningBalances(@CurrentUser() user: any) {
    assertHrDesk(user)
    return this.svc.getOpeningBalances()
  }

  @Put('opening/:userId')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  upsertOpeningBalance(
    @CurrentUser() user: any,
    @Param('userId') userId: string,
    @Body() body: { presents: number; late: number; absents: number; leaves: number; workingDays: number },
  ) {
    assertHrDesk(user)
    return this.svc.upsertOpeningBalance(userId, body)
  }

  @Get('applicability')
  @Roles(Role.ADMIN, Role.DIRECTOR)
  getApplicability() {
    return this.svc.getApplicability()
  }

  @Patch('applicability/user/:userId')
  @Roles(Role.ADMIN, Role.DIRECTOR)
  setUserApplicability(@Param('userId') userId: string, @Body('applicable') applicable: boolean) {
    return this.svc.setUserApplicability(userId, applicable)
  }

  @Patch('applicability/role/:role')
  @Roles(Role.ADMIN, Role.DIRECTOR)
  setRoleApplicability(@Param('role') role: any, @Body('applicable') applicable: boolean) {
    return this.svc.setRoleApplicability(role, applicable)
  }

  @Get('settings')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.AGENT)
  getSettings() {
    return this.svc.getSettings()
  }

  @Patch('settings/:key')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  updateSetting(
    @CurrentUser() user: any,
    @Param('key') key: string,
    @Body('value') value: string,
    @Body('label') label?: string,
  ) {
    assertHrDesk(user)
    // Who may edit attendance, and how far back, is for an admin or director to decide
    if ((key === 'edit_days' || key === 'working_days_edit') && user.role !== Role.ADMIN && user.role !== Role.DIRECTOR) throw new ForbiddenException('Only an admin or director can change who edits attendance.')
    return this.svc.updateSetting(key, value, label)
  }

  @Post('create')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  createAttendance(@Body() dto: CreateAttendanceDto, @CurrentUser() user: any) {
    const { userId, date, ...fields } = dto
    return this.svc.createAttendance(userId, date, fields, user)
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  updateAttendance(
    @Param('id') id: string,
    @Body() dto: UpdateAttendanceDto,
    @CurrentUser() user: any,
  ) {
    return this.svc.updateAttendance(id, dto, user)
  }

  @Patch(':id/approve')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  approve(@Param('id') id: string, @CurrentUser() user: any) {
    return this.svc.approveAttendance(id, user, true)
  }

  @Patch(':id/reject')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  reject(@Param('id') id: string, @CurrentUser() user: any) {
    return this.svc.approveAttendance(id, user, false)
  }
}
