import { Module } from '@nestjs/common'
import { AccountingModule } from '../accounting/accounting.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { PayrollController } from './payroll.controller'
import { PayrollService } from './payroll.service'

// Payroll posts its salary journal and payment vouchers through Accounting
@Module({
  imports:     [AccountingModule, NotificationsModule],
  controllers: [PayrollController],
  providers:   [PayrollService],
  exports:     [PayrollService],   // the WhatsApp Inbox checks payroll-linked ledgers before posting
})
export class PayrollModule {}
