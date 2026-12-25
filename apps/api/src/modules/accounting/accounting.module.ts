import { BankingController } from './banking.controller'
import { BankingService } from './banking.service'
import { TaxController } from './tax.controller'
import { TaxService } from './tax.service'
import { WithholdingService } from './withholding.service'
import { FbrController } from './fbr.controller'
import { FbrService } from './fbr.service'
import { PapersController } from './papers.controller'
import { PapersService } from './papers.service'
import { ImportsController } from './imports.controller'
import { ImportsService } from './imports.service'
import { ReportsPackController } from './reports-pack.controller'
import { ReportsPackService } from './reports-pack.service'
import { AuditController } from './audit.controller'
import { SearchService } from './search.service'
import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { AuthModule } from '../auth/auth.module'
import { AssetScanController } from './asset-scan.controller'
import { AccountingController } from './accounting.controller'
import { AccountingService } from './accounting.service'
import { DimensionsController } from './dimensions.controller'
import { DimensionsService } from './dimensions.service'
import { ArApService } from './ar-ap.service'
import { FixedAssetsService } from './fixed-assets.service'
import { FixedAssetsController } from './fixed-assets.controller'

@Module({
  imports:     [JwtModule.register({}), AuthModule],
  controllers: [DimensionsController, FixedAssetsController, AssetScanController, AuditController, BankingController, TaxController, FbrController, PapersController, ImportsController, ReportsPackController, AccountingController],
  providers:   [AccountingService, DimensionsService, ArApService, FixedAssetsService, BankingService, TaxService, WithholdingService, FbrService, PapersService, ImportsService, ReportsPackService, SearchService],
  exports:     [AccountingService, ArApService],   // the WhatsApp Inbox saves its vouchers, bill payments and deposits through them
})
export class AccountingModule {}
