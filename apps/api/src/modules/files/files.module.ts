import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { FilesController } from './files.controller'
import { BrandController } from './brand.controller'

@Module({
  imports:     [JwtModule.register({})],
  controllers: [FilesController, BrandController],
})
export class FilesModule {}
