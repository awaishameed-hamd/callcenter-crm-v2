import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Request, Response } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { companySettings } from '../../common/company'
import { PrismaService } from '../prisma/prisma.service'
import { sendDecrypted, uploadRoot } from './files.controller'

/** The company's profile (Accounting, Settings) for every screen, paper and email that carries its name or logo. */
@Controller('brand')
export class BrandController {
  constructor(private prisma: PrismaService, private config: ConfigService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  async brand() {
    const { companyName, address, phone, email, logoKey } = await companySettings(this.prisma)
    return { name: companyName, address, phone, email, logoKey }
  }

  /** Open to all, as emails and the sign-in page show it. Only the logo itself is ever served from here. */
  @Get('logo')
  async logo(@Req() req: Request, @Res() res: Response) {
    const { logoKey } = await companySettings(this.prisma)
    const file = logoKey && /^accounting\/[0-9a-f-]{36}\.(png|jpg|jpeg|webp)$/i.test(logoKey) ? path.join(uploadRoot(), logoKey) : null
    res.setHeader('Cache-Control', 'public, max-age=300')
    if (file && fs.existsSync(file)) { res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); return sendDecrypted(req, res, file) }
    return res.redirect(`${(this.config.get<string>('clientUrl') ?? 'https://metavoice.cloud').replace(/\/+$/, '')}/logo.png`)
  }
}
