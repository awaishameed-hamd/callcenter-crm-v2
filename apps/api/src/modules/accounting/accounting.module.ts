import { Module } from '@nestjs/common'
import { AccountingController } from './accounting.controller'
import { AccountingService } from './accounting.service'
import { DimensionsController } from './dimensions.controller'
import { DimensionsService } from './dimensions.service'

@Module({
  controllers: [DimensionsController, AccountingController],
  providers:   [AccountingService, DimensionsService],
  exports:     [AccountingService],   // the WhatsApp Inbox saves its vouchers through it
})
export class AccountingModule {}
