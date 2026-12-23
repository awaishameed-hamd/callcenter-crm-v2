import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import { createHmac } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import type { Request, Response } from 'express'
import { Role, ManagerType } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { tokenDigest } from '../../common/crypto/password'
import { readDecryptedFile } from '../../common/crypto/crypto'
import { uploadRoot } from '../files/files.controller'
import { FixedAssetsService } from './fixed-assets.service'
import { AuthService } from '../auth/auth.service'

/**
 * A scanned asset tag (user, 2026-12-23). The page asks for a sign-in, and only admins, directors and accountants
 * see the asset. A phone stays signed in from scan to scan with a scan pass: a token signed with its own secret, so
 * it opens these asset pages and nothing else in the CRM, and tied to the sign-in session it came from, so it ends
 * when that session ends (signed out, password reset, expired).
 */
@Controller('asset-scan')
export class AssetScanController {
  constructor(private fa: FixedAssetsService, private auth: AuthService, private jwt: JwtService, private config: ConfigService, private prisma: PrismaService) {}

  private passSecret() { return createHmac('sha256', this.config.get<string>('jwt.accessSecret')!).update('asset-scan-pass').digest('hex') }

  /** The same people as AccountantGuard: admins, directors, accountants */
  private allowed(u: { role: string; managerType: string | null }) {
    return u.role === Role.ADMIN || u.role === Role.DIRECTOR || (u.role === Role.MANAGER && u.managerType === ManagerType.ACCOUNTANT)
  }

  /** Who is asking: a scan pass; 401 to sign in, 403 for an account without access */
  private async actor(req: Request) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? ''
    let userId: string
    try {
      const p = await this.jwt.verifyAsync(token, { secret: this.passSecret() })
      if (p.scope !== 'asset-scan' || !(await this.prisma.refreshToken.findFirst({ where: { id: p.rt, userId: p.sub, expiresAt: { gt: new Date() } }, select: { id: true } }))) throw new Error()
      userId = p.sub
    } catch { throw new UnauthorizedException() }
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, managerType: true, isActive: true } })
    if (!u?.isActive) throw new UnauthorizedException()
    if (!this.allowed(u)) throw new ForbiddenException('Your account has no access to the asset register.')
  }

  /**
   * Sign-in on the scan page: the normal login (same lockouts), without marking attendance. The phone gets only the
   * scan pass, never CRM tokens; the session behind it lasts as long as a CRM sign-in does.
   */
  @Post('sign-in')
  async signIn(@Req() req: Request, @Body() b: Record<string, any>) {
    const res = await this.auth.login(String(b.identifier ?? ''), String(b.password ?? ''), String(req.headers['x-real-ip'] ?? req.ip ?? ''), false)
    if ('twoFactor' in res) return res   // two-step sign-in on: the page asks for the code, then calls sign-in/2fa
    return this.passFor(res.refreshToken)
  }

  /** Second step on the scan page: the code, then the same scan pass */
  @Post('sign-in/2fa')
  async signIn2fa(@Req() req: Request, @Body() b: Record<string, any>) {
    const res = await this.auth.verifyTwoFactor(String(b.challenge ?? ''), String(b.code ?? ''), String(req.headers['x-real-ip'] ?? req.ip ?? ''))
    return this.passFor(res.refreshToken)
  }

  /** A scan pass for the session a sign-in just made, or 403 (and that session gone) for an account without access */
  private async passFor(refreshToken: string) {
    const res = { refreshToken }
    const row = await this.prisma.refreshToken.findUnique({ where: { token: tokenDigest(res.refreshToken) }, select: { id: true, userId: true, expiresAt: true } })
    const u = row && (await this.prisma.user.findUnique({ where: { id: row.userId }, select: { role: true, managerType: true } }))
    if (!row || !u || !this.allowed(u)) {
      if (row) await this.prisma.refreshToken.delete({ where: { id: row.id } }).catch(() => {})   // no session left behind for an account that cannot use it
      throw new ForbiddenException('Your account has no access to the asset register.')
    }
    const pass = await this.jwt.signAsync({ sub: row.userId, scope: 'asset-scan', rt: row.id }, { secret: this.passSecret(), expiresIn: Math.max(60, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000)) })
    return { pass }
  }

  /** Signs the scan pass out: its session goes, so the pass no longer opens anything */
  @Post('sign-out')
  async signOut(@Req() req: Request) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? ''
    try {
      const p = await this.jwt.verifyAsync(token, { secret: this.passSecret(), ignoreExpiration: true })
      if (p.scope === 'asset-scan') await this.prisma.refreshToken.deleteMany({ where: { id: p.rt, userId: p.sub } })
    } catch { /* already unusable */ }
    return { message: 'Signed out.' }
  }

  @Get(':token')
  async view(@Req() req: Request, @Param('token') token: string) {
    await this.actor(req)
    return this.fa.scanView(token)
  }

  @Get(':token/photos/:fileId')
  async photo(@Req() req: Request, @Param('token') token: string, @Param('fileId') fileId: string, @Res() res: Response) {
    await this.actor(req)
    const f = await this.fa.scanPhoto(token, fileId)
    const file = path.join(uploadRoot(), f.filePath)
    if (!/^accounting\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/.test(f.filePath) || !fs.existsSync(file)) throw new NotFoundException('Not found.')
    res.setHeader('Cache-Control', 'private, no-store')
    res.type(f.mimeType || path.extname(file) || 'application/octet-stream')
    return res.send(readDecryptedFile(file))
  }
}
