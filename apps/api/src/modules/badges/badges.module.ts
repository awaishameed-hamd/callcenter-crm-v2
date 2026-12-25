import { Module } from '@nestjs/common'
import { BadgesController } from './badges.controller'
import { BadgesService }    from './badges.service'
import { AttendanceModule } from '../attendance/attendance.module'
import { ChatModule }       from '../chat/chat.module'
import { InboxModule }      from '../inbox/inbox.module'
import { InvoicesModule }   from '../invoices/invoices.module'

@Module({
  imports:     [AttendanceModule, ChatModule, InboxModule, InvoicesModule],
  controllers: [BadgesController],
  providers:   [BadgesService],
})
export class BadgesModule {}
