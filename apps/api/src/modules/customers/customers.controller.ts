import { Controller, Get, Post, Put, Delete, Param, Body, Query, UseGuards } from '@nestjs/common'
import { Role } from '@crm/shared'
import { CustomersService } from './customers.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard }   from '../../common/guards/roles.guard'
import { Roles }        from '../../common/decorators/roles.decorator'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('customers')
export class CustomersController {
  constructor(private customers: CustomersService) {}

  @Get()
  findAll(@CurrentUser() actor: any, @Query() q: Record<string, string>) { return this.customers.findAll(actor, q) }

  /** Records per status for the Approvals and My Sales pills (agents count only their own). */
  @Get('counts')
  counts(@CurrentUser() actor: any) { return this.customers.counts(actor) }

  @Roles(Role.AGENT)
  @Post()
  create(@CurrentUser() actor: any, @Body() body: Record<string, any>) { return this.customers.create(actor, body) }

  /** Fronters' sales waiting for a verifier (checked in the service: any agent but a fronter). */
  @Roles(Role.AGENT)
  @Get('fronted')
  fronted(@CurrentUser() actor: any) { return this.customers.fronted(actor) }

  @Roles(Role.AGENT)
  @Post(':id/verify')
  verify(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) { return this.customers.verify(actor, id, body) }

  @Roles(Role.AGENT)
  @Post(':id/verifier-reject')
  verifierReject(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) { return this.customers.verifierReject(actor, id, body) }

  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Put(':id')
  update(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.customers.update(actor, id, body)
  }

  // Stage one: QA and Floor managers only (checked in the service)
  @Roles(Role.MANAGER)
  @Post(':id/approve')
  approve(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.customers.approve(actor, id, body)
  }

  // Stage one: QA and Floor managers only (checked in the service)
  @Roles(Role.MANAGER)
  @Post(':id/reject')
  reject(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.customers.reject(actor, id, body)
  }

  @Roles(Role.ADMIN, Role.DIRECTOR)
  @Post(':id/final-approve')
  finalApprove(@CurrentUser() actor: any, @Param('id') id: string, @Body() body: Record<string, any>) {
    return this.customers.finalApprove(actor, id, body)
  }

  @Roles(Role.ADMIN, Role.DIRECTOR)
  @Post(':id/final-reject')
  finalReject(@CurrentUser() actor: any, @Param('id') id: string) { return this.customers.finalReject(actor, id) }

  // Managers and above (Sales Report and Approvals); agents never edit or delete sales
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  @Delete(':id')
  remove(@CurrentUser() actor: any, @Param('id') id: string) { return this.customers.remove(actor, id) }
}
