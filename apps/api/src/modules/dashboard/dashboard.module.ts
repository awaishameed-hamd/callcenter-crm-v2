import { Module } from '@nestjs/common'
import { DashboardController } from './dashboard.controller'
import { DashboardService }    from './dashboard.service'
import { ChatModule }          from '../chat/chat.module'

@Module({
  imports:     [ChatModule],   // who is online
  controllers: [DashboardController],
  providers:   [DashboardService],
})
export class DashboardModule {}
