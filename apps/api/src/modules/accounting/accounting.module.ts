import { Module } from '@nestjs/common'
import { AccountingController } from './accounting.controller'
import { AccountingService } from './accounting.service'
import { DimensionsController } from './dimensions.controller'
import { DimensionsService } from './dimensions.service'
import { ArApService } from './ar-ap.service'

@Module({
  controllers: [DimensionsController, AccountingController],
  providers:   [AccountingService, DimensionsService, ArApService],
  exports:     [AccountingService, ArApService],   // the WhatsApp Inbox saves its vouchers, bill payments and deposits through them
})
export class AccountingModule {}
