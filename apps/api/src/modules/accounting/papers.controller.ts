import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AccountantGuard } from './accounting.controller'
import { AccountingService } from './accounting.service'
import { PapersService } from './papers.service'

type B = Record<string, any>
const kind = (k: string) => (k === 'quotes' ? 'quote' : 'order') as 'quote' | 'order'

/** Quotes, purchase orders, recurring templates, emailing papers and payment reminders (Phase 4) */
@UseGuards(JwtAuthGuard, AccountantGuard)
@Controller('accounting/papers')
export class PapersController {
  constructor(private papers: PapersService, private acc: AccountingService) {}

  @Get('recurring')               templates() { return this.papers.templates() }
  @Put('recurring/:id')           templateSave(@Param('id') id: string, @Body() b: B) { return this.papers.templateSave(id, b) }
  @Post('recurring/:id/status')   templateStatus(@Param('id') id: string, @Body() b: B) { return this.papers.templateStatus(id, b) }
  @Post('recurring/:id/run')      run(@Param('id') id: string) { return this.papers.runOne(id, true) }
  @Delete('recurring/:id')        templateDelete(@Param('id') id: string) { return this.papers.templateDelete(id) }

  @Post('email')                  send(@CurrentUser() u: any, @Body() b: B) { return this.papers.send(u.id, b) }
  @Post('remind/:id')             remind(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { return this.papers.remind(u.id, id, b) }

  @Get('item/:id')                show(@Param('id') id: string) { return this.papers.show(id) }
  @Put('item/:id')                update(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { return this.papers.save(u.id, this.kindOf(b), id, b) }
  @Post('item/:id/status')        status(@Param('id') id: string, @Body() b: B) { return this.papers.setStatus(id, b) }
  @Delete('item/:id')             remove(@Param('id') id: string) { return this.papers.remove(id) }
  @Post('item/:id/convert')       async convert(@CurrentUser() u: any, @Param('id') id: string, @Body() b: B) { const v = await this.papers.convert(u.id, id, b); await this.acc.attachFiles([v.id], b.attachments, u.id); return v }

  @Get(':kind(quotes|orders)')    list(@Param('kind') k: string, @Query() q: B) { return this.papers.list(kind(k), q) }
  @Post(':kind(quotes|orders)')   create(@CurrentUser() u: any, @Param('kind') k: string, @Body() b: B) { return this.papers.save(u.id, kind(k), null, b) }

  private kindOf(b: B) { return b.kind === 'order' ? 'order' : 'quote' }
}
