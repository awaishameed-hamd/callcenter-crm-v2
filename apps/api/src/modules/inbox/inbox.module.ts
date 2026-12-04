import { Module } from '@nestjs/common'
import { InboxController } from './inbox.controller'
import { InboxService } from './inbox.service'
import { AccountingModule } from '../accounting/accounting.module'

@Module({
  imports:     [AccountingModule],   // vouchers are saved through the Accounting module
  controllers: [InboxController],
  providers:   [InboxService],
})
export class InboxModule {}
