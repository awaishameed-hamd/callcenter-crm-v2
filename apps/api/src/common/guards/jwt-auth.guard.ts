import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { Role } from '@crm/shared'

// The IT manager signs in only to mark attendance and see their own chats and profile (user, 2026-12-14).
// Every other API is closed to that role here, whatever the endpoint's own checks say.
const IT_ALLOWED = ['/api/auth', '/api/profile', '/api/chat', '/api/notifications', '/api/files', '/api/attendance/my', '/api/attendance/self-checkin', '/api/crm/form-fields/public']

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  handleRequest(err: any, user: any, info: any, context: ExecutionContext, status?: any) {
    const u = super.handleRequest(err, user, info, context, status)
    if (u?.role === Role.IT) {
      const p = String(context.switchToHttp().getRequest().path ?? '')
      if (!IT_ALLOWED.some(a => p === a || p.startsWith(a + '/'))) throw new ForbiddenException('Not available for your role.')
    }
    return u
  }
}
