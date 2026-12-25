import { Module } from '@nestjs/common'
import { InboxController } from './inbox.controller'
import { InboxService } from './inbox.service'
import { AccountingModule } from '../accounting/accounting.module'
import { PayrollModule } from '../payroll/payroll.module'

@Module({
  imports:     [AccountingModule, PayrollModule],   // vouchers are saved through the Accounting module
  controllers: [InboxController],
  providers:   [InboxService],
  exports:     [InboxService],   // the sidebar badges
})
export class InboxModule {}
