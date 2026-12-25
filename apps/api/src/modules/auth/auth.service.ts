import { Injectable, UnauthorizedException, ForbiddenException, Logger, HttpException, HttpStatus } from '@nestjs/common'
import { JwtService }    from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { hashSecret, verifySecret, burnTime, newToken, tokenDigest } from '../../common/crypto/password'
import { writeEncryptedFile } from '../../common/crypto/crypto'
import * as crypto       from 'crypto'
import * as fs           from 'fs'
import * as path         from 'path'
import { v4 as uuidv4 }  from 'uuid'
import { Role, ManagerType } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { AttendanceService } from '../attendance/attendance.service'
import { readBank } from '../users/users.service'
import { readPersonFields, assertEmailReceivesMail, profileIssues } from '../../common/utils/profile-rules'
import { EmailService } from '../email/email.service'
import { companySettings } from '../../common/company'
import { uploadRoot, AVATAR_RE } from '../files/files.controller'
import { USER_SELECT } from '../users/users.service'
import { V, fail, defined } from '../../common/utils/validate'
import { dateOnly, fmtLongDate } from '../../common/utils/time'
import { cleanCode } from '../../common/utils/staff-code'
import { newTotpSecret, totpCheck, otpauthUrl, base32Encode } from '../../common/crypto/totp'
import * as QRCode from 'qrcode'

/** Who must use two-step sign-in when Accounting Settings asks for it: the people with the books */
const needsTwoStep = (u: { role: string; managerType: string | null }) =>
  u.role === Role.ADMIN || u.role === Role.DIRECTOR || (u.role === Role.MANAGER && u.managerType === ManagerType.ACCOUNTANT)
const recoveryCode = () => base32Encode(crypto.randomBytes(5)).replace(/(.{4})/, '$1-')   // e.g. K3QF-7ZXA

function clock12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

// Password reset: long enough to find the mail, short enough that a stolen code goes stale fast
const OTP_TTL_MIN   = 10
const RESET_TTL_MIN = 15   // time to type the new password once the code is accepted
const MAX_OTP_TRIES = 5

// Login limits (NIST SP 800-63B): an account locks for a while after failed attempts in a row, and
// one address cannot keep guessing across accounts. The office shares one address, so its limit is high.
const MAX_FAILED   = 10
const LOCK_MIN     = 15
const IP_MAX       = 100
const IP_WINDOW_MS = 15 * 60_000
const ipFails = new Map<string, { n: number; first: number }>()
function ipBlocked(ip: string) {
  const r = ipFails.get(ip)
  if (r && Date.now() - r.first > IP_WINDOW_MS) ipFails.delete(ip)
  return (ipFails.get(ip)?.n ?? 0) >= IP_MAX
}
function ipFailed(ip: string) {
  if (ipFails.size > 10_000) ipFails.clear()   // shortcut: per process memory, fine for one API process
  const r = ipFails.get(ip)
  if (!r || Date.now() - r.first > IP_WINDOW_MS) ipFails.set(ip, { n: 1, first: Date.now() })
  else r.n++
}
const tooMany = (min: number) => new HttpException(`Too many failed attempts. Try again in ${min} minute${min === 1 ? '' : 's'}.`, HttpStatus.TOO_MANY_REQUESTS)

// Password reset limits: one address and one account can only ask for and try so many codes an hour, so
// the 6-digit code cannot be brute-forced by requesting fresh codes over and over.
const RESET_WINDOW_MS = 60 * 60_000
const resetHits = new Map<string, { n: number; first: number }>()
function resetOverLimit(key: string, max: number) {
  if (resetHits.size > 10_000) resetHits.clear()   // shortcut: per process memory, fine for one API process
  const r = resetHits.get(key)
  if (!r || Date.now() - r.first > RESET_WINDOW_MS) { resetHits.set(key, { n: 1, first: Date.now() }); return false }
  r.n++
  return r.n > max
}

@Injectable()
export class AuthService {
  private logger = new Logger(AuthService.name)

  constructor(
    private prisma:     PrismaService,
    private jwt:        JwtService,
    private config:     ConfigService,
    private attendance: AttendanceService,
    private email:      EmailService,
  ) {}

  /** Expired sign-ins are never used again: cleared nightly so the table does not only grow (2026-12-14). */
  @Cron('20 3 * * *')
  async pruneExpiredTokens() {
    await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {})
  }

  /** markAttendance false: the asset tag scan page signs in, which is not coming to work */
  async login(identifier: string, password: string, ip = '', markAttendance = true) {
    const id = String(identifier ?? '').trim()
    if (!id || !password) throw new UnauthorizedException('Invalid credentials.')
    if (ipBlocked(ip)) throw tooMany(LOCK_MIN)
    const user = await this.prisma.user.findUnique({
      where: id.includes('@') ? { email: id.toLowerCase() } : { userCode: cleanCode(id) },
    })
    if (user?.lockedUntil && user.lockedUntil > new Date()) throw tooMany(Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000))
    const check = user ? await verifySecret(password, user.password) : (await burnTime(password), { ok: false, rehash: false })
    if (!user || !check.ok) {
      ipFailed(ip)
      if (user) {
        const n = user.failedLogins + 1
        await this.prisma.user.update({ where: { id: user.id }, data: n >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60_000) } : { failedLogins: n } })
      }
      throw new UnauthorizedException('Invalid credentials.')
    }
    if (!user.isActive) throw new ForbiddenException('Account is inactive.')
    if (user.role === 'SUPPORT') throw new ForbiddenException('Support staff do not sign in to the CRM.')
    // A good login clears the count; an old bcrypt hash is replaced by Argon2id now that we have the password
    if (user.failedLogins || user.lockedUntil || check.rehash) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, ...(check.rehash ? { password: await hashSecret(password) } : {}) } })
    }

    // Two-step sign-in on: the password alone gets a short challenge, swapped for the sign-in at POST /auth/2fa
    if (user.totpEnabled) {
      const challenge = await this.jwt.signAsync({ sub: user.id, scope: 'two-step', att: markAttendance }, { secret: this.twoStepSecret(), expiresIn: '5m' })
      return { twoFactor: true as const, challenge }
    }
    return this.finishLogin(user, markAttendance)
  }

  private twoStepSecret() { return crypto.createHmac('sha256', this.config.get<string>('jwt.accessSecret')!).update('two-step-challenge').digest('hex') }

  /** The second step: a code from the authenticator app, or a recovery code (each works once) */
  async verifyTwoFactor(challenge: string, codeIn: string, ip = '') {
    if (ipBlocked(ip)) throw tooMany(LOCK_MIN)
    let p: { sub: string; scope: string; att?: boolean }
    try { p = await this.jwt.verifyAsync(String(challenge ?? ''), { secret: this.twoStepSecret() }) } catch { throw new UnauthorizedException('The sign-in has expired. Enter your password again.') }
    if (p.scope !== 'two-step') throw new UnauthorizedException()
    const user = await this.prisma.user.findUnique({ where: { id: p.sub } })
    if (!user?.isActive || !user.totpEnabled || !user.totpSecret) throw new UnauthorizedException()
    if (user.lockedUntil && user.lockedUntil > new Date()) throw tooMany(Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000))
    const code = String(codeIn ?? '').replace(/\s/g, '').toUpperCase()
    const step = /^\d{6}$/.test(code) ? totpCheck(user.totpSecret, code, user.totpLastStep) : null
    const recovery = step == null && /^[A-Z2-7]{4}-?[A-Z2-7]{4}$/.test(code) ? tokenDigest(code.replace('-', '').replace(/(.{4})/, '$1-')) : null
    const usedRecovery = recovery != null && user.recoveryCodes.includes(recovery)
    if (step == null && !usedRecovery) {
      ipFailed(ip)
      const n = user.failedLogins + 1
      await this.prisma.user.update({ where: { id: user.id }, data: n >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60_000) } : { failedLogins: n } })
      throw new UnauthorizedException('The code is not right.')
    }
    await this.prisma.user.update({ where: { id: user.id }, data: {
      failedLogins: 0, lockedUntil: null,
      ...(step != null ? { totpLastStep: step } : { recoveryCodes: user.recoveryCodes.filter(c => c !== recovery) }),
    } })
    return this.finishLogin(user, p.att !== false)
  }

  /** Tokens, last seen and (for a working sign-in) attendance: the end of every successful sign-in */
  private async finishLogin(user: { id: string; email: string | null; role: Role | string }, markAttendance: boolean) {
    const tokens = await this.generateTokens(user.id, user.email ?? '', user.role)
    await this.saveRefreshToken(user.id, tokens.refreshToken)
    this.prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } }).catch(() => {})

    const marked = markAttendance ? await this.attendance.autoMarkOnLogin(user.id, user.role as Role).catch(() => null) : null
    const attendanceInfo = marked && 'loginTime' in marked && marked.loginTime && marked.date
      ? { time: clock12(marked.loginTime), date: fmtLongDate(marked.date), isLate: marked.isLate, lateMinutes: marked.lateMinutes }
      : null

    return {
      accessToken:  tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user:         await this.me(user.id),
      attendanceMarked: !!attendanceInfo,
      attendanceInfo,
    }
  }

  async refresh(refreshToken: string) {
    const stored = await this.prisma.refreshToken.findUnique({ where: { token: tokenDigest(refreshToken ?? '') }, include: { user: true } })
    if (!stored || stored.expiresAt < new Date()) throw new UnauthorizedException('Invalid or expired refresh token')
    if (!stored.user.isActive) throw new UnauthorizedException('Account is inactive')
    await this.prisma.refreshToken.delete({ where: { id: stored.id } })
    const tokens = await this.generateTokens(stored.user.id, stored.user.email ?? '', stored.user.role)
    // Rotated tokens keep the session's original login time; the early-login attendance batch reads it.
    await this.saveRefreshToken(stored.user.id, tokens.refreshToken, stored.createdAt)
    return tokens
  }

  async logout(refreshToken: string) {
    if (refreshToken) await this.prisma.refreshToken.deleteMany({ where: { token: tokenDigest(refreshToken) } })
    return { message: 'Logged out successfully.' }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT })
    if (!user) throw new UnauthorizedException()
    const t = await this.prisma.user.findUnique({ where: { id: userId }, select: { totpEnabled: true, role: true, managerType: true } })
    return { ...user, totpEnabled: !!t?.totpEnabled, twoFactorRequired: !!t && !t.totpEnabled && needsTwoStep(t) && (await this.twoStepRequired()) }
  }

  private async twoStepRequired() {
    const s = await this.prisma.appSetting.findUnique({ where: { key: 'accounting_settings' } })
    try { return s ? JSON.parse(s.value).require2fa === true : false } catch { return false }
  }

  // ── Two-step sign-in set-up, from the profile ──────────────────────────────

  async twoStepSetup(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { userCode: true, totpEnabled: true } })
    if (!u) throw new UnauthorizedException()
    if (u.totpEnabled) fail('Two-step sign-in is already on.')
    const secret = newTotpSecret()
    await this.prisma.user.update({ where: { id: userId }, data: { totpSecret: secret, totpLastStep: null } })
    const url = otpauthUrl(secret, u.userCode, (await companySettings(this.prisma)).companyName)
    return { secret, qr: await QRCode.toDataURL(url, { margin: 1, width: 240 }) }
  }

  /** Turns it on once the app shows the right code; the recovery codes are shown this once only */
  async twoStepEnable(userId: string, code: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpEnabled: true } })
    if (!u) throw new UnauthorizedException()
    if (u.totpEnabled) fail('Two-step sign-in is already on.')
    if (!u.totpSecret) fail('Start the set-up again.')
    const step = totpCheck(u.totpSecret, String(code ?? '').replace(/\s/g, ''), null)
    if (step == null) fail('The code is not right. Check the time on your phone and try the newest code.')
    const codes = Array.from({ length: 10 }, recoveryCode)
    await this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: true, totpLastStep: step, recoveryCodes: codes.map(tokenDigest) } })
    return { codes }
  }

  async twoStepDisable(userId: string, password: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { password: true, role: true, managerType: true } })
    if (!u) throw new UnauthorizedException()
    if (!password || !(await verifySecret(password, u.password)).ok) fail('The password is not right.')
    if (needsTwoStep(u) && (await this.twoStepRequired())) fail('Two-step sign-in is required for your role. It cannot be turned off.')
    await this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: false, totpSecret: null, totpLastStep: null, recoveryCodes: [] } })
    return { message: 'Two-step sign-in is off.' }
  }

  async updateProfile(userId: string, b: Record<string, any>) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profileLocked: true, bank: true } })
    if (!user) throw new UnauthorizedException()
    if (user.profileLocked) throw new ForbiddenException('Your profile is locked. Contact an administrator.')

    const person = readPersonFields(b, false)   // names, display name, email, phone, CNIC, experience, IBAN
    const email = person.email
    await assertEmailReceivesMail(email)
    if (email) {
      const taken = await this.prisma.user.findUnique({ where: { email }, select: { id: true } })
      if (taken && taken.id !== userId) fail('The email has already been taken.')
    }
    // Joining date, department and salary are admin-managed and never taken from the profile form.
    const dob = V.date(b.dateOfBirth, 'Date of birth')
    const extra = V.obj(b.extraFields, 'Extra fields')
    const data = defined({
      ...person,
      dateOfBirth:      dob === undefined ? undefined : dob === null ? null : dateOnly(dob),
      address:          V.str(b.address, 'Address'),
      permanentAddress: V.str(b.permanentAddress, 'Permanent address'),
      currentAddress:   V.str(b.currentAddress, 'Current address'),
      bank:             readBank(b.bank, user.bank),
      bankAccountNo:    V.str(b.bankAccountNo, 'Account number', { max: 100 }),
      extraFields:      extra === null ? Prisma.DbNull : (extra as Prisma.InputJsonValue | undefined),
    })
    return this.prisma.user.update({ where: { id: userId }, data: data as Prisma.UserUpdateInput, select: USER_SELECT })
  }

  /** Fields on this person's profile that break the rules (saved before they existed). */
  async profileIssues(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, email: true, phone: true, cnic: true, experience: true, ibanNo: true } })
    if (!u) throw new UnauthorizedException()
    return profileIssues(u)
  }

  async changePassword(userId: string, b: Record<string, any>) {
    const current = V.str(b.currentPassword, 'Current password', { required: true })!
    const next    = V.str(b.newPassword, 'New password', { required: true, min: 8 })!
    if (next !== b.newPasswordConfirmation) fail('The new password confirmation does not match.')
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new UnauthorizedException()
    if (!(await verifySecret(current, user.password)).ok) fail('Current password is incorrect.')
    await this.prisma.user.update({ where: { id: userId }, data: { password: await hashSecret(next) } })
    return { message: 'Password updated successfully.' }
  }

  // ── Profile photo (stored on the server, shown everywhere) ─────────────────

  /** Saves a small image sent as a data URL (the browser shrinks it first) and returns its file name. */
  async setAvatar(userId: string, image: unknown) {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(image ?? ''))
    if (!m) fail('Please choose a JPG, PNG or WebP image.')
    const bytes = Buffer.from(m![2], 'base64')
    if (bytes.length > 400 * 1024) fail('That image is too large.')
    const dir = path.join(uploadRoot(), 'avatars')
    fs.mkdirSync(dir, { recursive: true })
    const name = `${uuidv4()}.${m![1] === 'jpeg' ? 'jpg' : m![1]}`
    writeEncryptedFile(path.join(dir, name), bytes)   // AES-256-GCM at rest
    const before = await this.prisma.user.findUnique({ where: { id: userId }, select: { avatar: true } })
    await this.prisma.user.update({ where: { id: userId }, data: { avatar: name } })
    this.dropAvatarFile(before?.avatar)
    return { avatar: name }
  }

  async clearAvatar(userId: string) {
    const before = await this.prisma.user.findUnique({ where: { id: userId }, select: { avatar: true } })
    await this.prisma.user.update({ where: { id: userId }, data: { avatar: null } })
    this.dropAvatarFile(before?.avatar)
    return { avatar: null }
  }

  private dropAvatarFile(name?: string | null) {
    if (name && AVATAR_RE.test(name)) fs.rm(path.join(uploadRoot(), 'avatars', name), { force: true }, () => {})
  }

  // ── Forgot password by emailed code (the argroup flow) ──────────────────────

  /** Man****@****ample.com: enough for the owner to recognise, not enough for anyone else to learn. */
  private maskEmail(email: string): string {
    const at = email.lastIndexOf('@')
    if (at < 1) return '****'
    const local  = email.slice(0, at)
    const domain = email.slice(at + 1)
    const shown  = local.slice(0, Math.min(3, Math.max(1, local.length - 1)))
    const hide   = Math.min(4, Math.max(1, Math.floor(domain.length / 2)))
    return `${shown}****@****${domain.slice(hide)}`
  }

  /** Login takes an email or a User ID, so the reset does too. */
  private findByIdentifier(identifier: unknown) {
    const id = String(identifier ?? '').trim()
    if (!id) return Promise.resolve(null)
    return this.prisma.user.findUnique({ where: id.includes('@') ? { email: id.toLowerCase() } : { userCode: cleanCode(id) } })
  }

  /** Step 0: confirms the account and shows only a masked address, so the user picks the right one. */
  async lookupForReset(identifier: unknown) {
    // Until RESEND_API_KEY is set on the server no code can be emailed, so say so up front
    if (!this.email.enabled) fail('Password reset by email is not set up yet. Please ask your admin to reset your password.')
    const user = await this.findByIdentifier(identifier)
    if (!user) fail('No account found with that email or user ID.')
    if (!user!.isActive) fail('That account is inactive. Please contact your admin.')
    if (!user!.email) fail('That account has no email address on file. Please ask your admin to add one.')
    return { maskedEmail: this.maskEmail(user!.email!), name: user!.displayName }
  }

  /** Step 1: emails a 6-digit code. Answers the same either way, so it cannot reveal who has an account. */
  async forgotPassword(identifier: unknown, ip = '') {
    const generic = { message: 'If that account exists, a reset code has been sent to its email address.' }
    // Cap codes per address and per account per hour, so new codes cannot be requested without limit
    if (resetOverLimit(`forgot-ip:${ip}`, 20)) return generic
    const user = await this.findByIdentifier(identifier)
    // Inactive accounts are a deliberate lockout; a reset must not undo it
    if (!user || !user.isActive || !user.email) return generic
    if (resetOverLimit(`forgot-acct:${user.id}`, 5)) return generic

    const otp = String(crypto.randomInt(100000, 1000000))
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        resetOtpHash: await hashSecret(otp), resetOtpExp: new Date(Date.now() + OTP_TTL_MIN * 60_000), resetOtpTries: 0,
        resetToken: null, resetTokenExp: null,   // a fresh request voids any ticket already issued
      },
    })
    try {
      await this.email.sendPasswordResetOtp(user.email, user.displayName, otp, OTP_TTL_MIN)
    } catch {
      this.logger.error(`Failed to send reset code to user ${user.userCode}`)   // not surfaced: it would leak that the account exists
    }
    return generic
  }

  /** Step 2: a correct code buys a single-use ticket, so the new password never travels with the code. */
  async verifyResetOtp(identifier: unknown, otpIn: unknown, ip = '') {
    const otp = V.str(otpIn, 'Code', { required: true })!
    if (!/^\d{6}$/.test(otp)) fail('The code is 6 digits.')
    if (resetOverLimit(`verify-ip:${ip}`, 50)) throw tooMany(60)
    const user = await this.findByIdentifier(identifier)
    if (!user || !user.resetOtpHash || !user.resetOtpExp) fail('That code is not valid. Please check it and try again.')
    if (user!.resetOtpExp! < new Date()) fail('That code has expired. Please request a new one.')
    // Count the attempt first, then check: parallel guesses each get their own number, so at most
    // MAX_OTP_TRIES of them can ever reach the verify instead of all reading tries = 0 and passing.
    const tries = (await this.prisma.user.update({ where: { id: user!.id }, data: { resetOtpTries: { increment: 1 } }, select: { resetOtpTries: true } })).resetOtpTries
    if (tries > MAX_OTP_TRIES) fail('Too many incorrect attempts. Please request a new code.')
    if (!(await verifySecret(otp, user!.resetOtpHash!)).ok) {
      fail('That code is not valid. Please check it and try again.')
    }
    const resetToken = newToken()
    await this.prisma.user.update({
      where: { id: user!.id },
      data: { resetToken: tokenDigest(resetToken), resetTokenExp: new Date(Date.now() + RESET_TTL_MIN * 60_000), resetOtpHash: null, resetOtpExp: null, resetOtpTries: 0 },
    })
    return { resetToken }
  }

  /** Step 3: sets the new password and signs every existing session out. */
  async resetPassword(resetTokenIn: unknown, passwordIn: unknown) {
    const resetToken = V.str(resetTokenIn, 'Reset ticket', { required: true })!
    const password   = V.str(passwordIn, 'Password', { required: true, min: 8 })!
    const user = await this.prisma.user.findUnique({ where: { resetToken: tokenDigest(resetToken) } })
    if (!user || !user.resetTokenExp || user.resetTokenExp < new Date()) fail('This reset has expired. Please start again.')
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user!.id },
        data: { password: await hashSecret(password), resetToken: null, resetTokenExp: null, resetOtpHash: null, resetOtpExp: null, resetOtpTries: 0 },
      }),
      this.prisma.refreshToken.deleteMany({ where: { userId: user!.id } }),
    ])
    return { message: 'Password updated. You can now sign in with your new password.' }
  }

  private async generateTokens(userId: string, email: string, role: string) {
    const accessToken = await this.jwt.signAsync({ sub: userId, email, role }, {
      secret:    this.config.get('jwt.accessSecret'),
      expiresIn: this.config.get('jwt.accessExpiresIn'),
    })
    return { accessToken, refreshToken: newToken() }
  }

  private async saveRefreshToken(userId: string, token: string, createdAt?: Date) {
    const days = parseInt((this.config.get<string>('jwt.refreshExpiresIn') ?? '7d').replace('d', ''), 10)
    await this.prisma.refreshToken.create({ data: { userId, token: tokenDigest(token), expiresAt: new Date(Date.now() + days * 86_400_000), ...(createdAt ? { createdAt } : {}) } })
  }
}
