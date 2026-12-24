import { Controller, Post, Get, Put, Delete, Body, UseGuards, Req } from '@nestjs/common'
import type { Request } from 'express'
import { AuthService }  from './auth.service'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { CurrentUser }  from '../../common/decorators/current-user.decorator'

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('login')
  login(@Req() req: Request, @Body('identifier') identifier: string, @Body('password') password: string) {
    // nginx sets X-Real-IP; the API port is closed to the outside, so the header cannot be forged
    return this.auth.login(identifier, password, String(req.headers['x-real-ip'] ?? req.ip ?? ''))
  }

  @Post('refresh')
  refresh(@Body('refreshToken') token: string) { return this.auth.refresh(token) }

  /** Second step of sign-in: the challenge from /login and a code from the authenticator app (or a recovery code) */
  @Post('2fa')
  twoFactor(@Req() req: Request, @Body('challenge') challenge: string, @Body('code') code: string) {
    return this.auth.verifyTwoFactor(challenge, code, String(req.headers['x-real-ip'] ?? req.ip ?? ''))
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  logout(@Body('refreshToken') token: string) { return this.auth.logout(token) }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: any) { return this.auth.me(user.id) }

  // Forgot password: public by necessity (argroup flow: look up, email a code, check it, set password)
  @Post('forgot-password/lookup')
  lookupForReset(@Body('identifier') identifier: string) { return this.auth.lookupForReset(identifier) }

  @Post('forgot-password')
  forgotPassword(@Req() req: Request, @Body('identifier') identifier: string) { return this.auth.forgotPassword(identifier, String(req.headers['x-real-ip'] ?? req.ip ?? '')) }

  @Post('verify-reset-otp')
  verifyResetOtp(@Req() req: Request, @Body('identifier') identifier: string, @Body('otp') otp: string) { return this.auth.verifyResetOtp(identifier, otp, String(req.headers['x-real-ip'] ?? req.ip ?? '')) }

  @Post('reset-password')
  resetPassword(@Body('resetToken') resetToken: string, @Body('password') password: string) { return this.auth.resetPassword(resetToken, password) }
}

@UseGuards(JwtAuthGuard)
@Controller('profile')
export class ProfileController {
  constructor(private auth: AuthService) {}

  @Put()
  update(@CurrentUser() user: any, @Body() body: Record<string, any>) { return this.auth.updateProfile(user.id, body) }

  /** What on my profile still breaks the rules (e.g. an email that cannot receive mail). */
  @Get('issues')
  issues(@CurrentUser() user: any) { return this.auth.profileIssues(user.id) }

  @Post('2fa/setup')
  twoStepSetup(@CurrentUser() user: any) { return this.auth.twoStepSetup(user.id) }

  @Post('2fa/enable')
  twoStepEnable(@CurrentUser() user: any, @Body('code') code: string) { return this.auth.twoStepEnable(user.id, code) }

  @Post('2fa/disable')
  twoStepDisable(@CurrentUser() user: any, @Body('password') password: string) { return this.auth.twoStepDisable(user.id, password) }

  @Put('avatar')
  setAvatar(@CurrentUser() user: any, @Body('image') image: string) { return this.auth.setAvatar(user.id, image) }

  @Delete('avatar')
  clearAvatar(@CurrentUser() user: any) { return this.auth.clearAvatar(user.id) }

  @Put('password')
  changePassword(@CurrentUser() user: any, @Body() body: Record<string, any>) { return this.auth.changePassword(user.id, body) }
}
