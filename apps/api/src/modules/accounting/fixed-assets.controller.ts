import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from './accounting.controller'
import { FixedAssetsService } from './fixed-assets.service'

/** Fixed asset registers (PPE, intangibles, investment property) and the accounting settings they read */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting')
export class FixedAssetsController {
  constructor(private fa: FixedAssetsService) {}

  @Get('settings')                          settings() { return this.fa.settings() }
  @Put('settings')                          saveSettings(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.fa.saveSettings(b, u) }

  @Get('fixed-assets/classes')              classes() { return this.fa.classes() }
  @Put('fixed-assets/classes/:accountId')   saveClass(@Param('accountId') id: string, @Body() b: Record<string, any>) { return this.fa.saveClass(id, b) }
  @Get('fixed-assets/sub-locations')        subLocations() { return this.fa.subLocations() }
  @Post('fixed-assets/sub-locations')       addSubLocation(@Body() b: Record<string, any>) { return this.fa.saveSubLocation(null, b) }
  @Put('fixed-assets/sub-locations/:id')    saveSubLocation(@Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.saveSubLocation(id, b) }

  @Get('fixed-assets/runs')                 runs() { return this.fa.runs() }
  @Post('fixed-assets/runs')                postDue(@CurrentUser() u: any) { return this.fa.postDue(u.id) }
  @Get('fixed-assets/schedule')             schedule(@Query() q: Record<string, string>) { return this.fa.schedule(q) }
  @Get('fixed-assets/options')              options(@Query('accountId') accountId: string) { return this.fa.options(accountId) }
  @Post('fixed-assets/tags')                tags(@Body() b: Record<string, any>) { return this.fa.tags(b) }
  @Post('fixed-assets/preview')             preview(@Body() b: Record<string, any>) { return this.fa.preview(b) }
  @Post('fixed-assets/revalue')             revalue(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.fa.revalue(u.id, b) }
  @Post('fixed-assets/opening')             opening(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.fa.opening(u.id, b) }

  @Get('fixed-assets')                      list(@Query() q: Record<string, string>) { return this.fa.list(q) }
  @Post('fixed-assets')                     create(@CurrentUser() u: any, @Body() b: Record<string, any>) { return this.fa.create(u.id, b) }
  @Get('fixed-assets/:id')                  detail(@Param('id') id: string) { return this.fa.detail(id) }
  @Put('fixed-assets/:id')                  update(@Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.update(id, b) }
  @Delete('fixed-assets/:id')               remove(@Param('id') id: string) { return this.fa.remove(id) }
  @Post('fixed-assets/:id/files')           attach(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.attach(id, b, u.id) }
  @Delete('fixed-assets/:id/files/:fileId') detach(@Param('id') id: string, @Param('fileId') f: string) { return this.fa.detach(id, f) }
  @Post('fixed-assets/:id/estimate')        estimate(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.changeEstimate(u.id, id, b) }
  @Post('fixed-assets/:id/impairment')      impairment(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.impairment(u.id, id, b) }
  @Post('fixed-assets/:id/reversal')        reversal(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.reversal(u.id, id, b) }
  @Post('fixed-assets/:id/held-for-sale')   heldForSale(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.heldForSale(u.id, id, b) }
  @Post('fixed-assets/:id/back-in-use')     backInUse(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.cancelHeldForSale(u.id, id, b) }
  @Post('fixed-assets/:id/scrap')           scrap(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.scrap(u.id, id, b) }
  @Post('fixed-assets/:id/transfer')        transfer(@CurrentUser() u: any, @Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.transfer(u.id, id, b) }
  @Post('fixed-assets/:id/usage')           usage(@Param('id') id: string, @Body() b: Record<string, any>) { return this.fa.usage(id, b) }
}
