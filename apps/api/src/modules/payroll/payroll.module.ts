import { Module } from '@nestjs/common'
import { AccountingModule } from '../accounting/accounting.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { MyPayslipsController, PayrollController, PayrollDeskController, PayrollStatutoryController } from './payroll.controller'
import { PayrollService } from './payroll.service'
import { PayrollStatutoryService } from './payroll-statutory.service'

// Payroll posts its salary journal and payment vouchers through Accounting
@Module({
  imports:     [AccountingModule, NotificationsModule],
  controllers: [MyPayslipsController, PayrollDeskController, PayrollStatutoryController, PayrollController],
  providers:   [PayrollService, PayrollStatutoryService],
  exports:     [PayrollService],   // the WhatsApp Inbox checks payroll-linked ledgers before posting
})
export class PayrollModule {}
