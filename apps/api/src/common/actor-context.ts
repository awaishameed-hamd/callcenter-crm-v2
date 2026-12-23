import { AsyncLocalStorage } from 'async_hooks'
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Observable } from 'rxjs'

/**
 * Who is making the current request, for the audit trail (user, 2026-12-23). PrismaService puts this id into every
 * transaction (set_config 'app.user_id'), where the audit triggers read it. Crons and the WhatsApp worker have none:
 * their changes are recorded as System.
 */
export const actorStore = new AsyncLocalStorage<string>()

@Injectable()
export class ActorInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const id: string | undefined = ctx.switchToHttp().getRequest()?.user?.id
    if (!id) return next.handle()
    return new Observable(sub => actorStore.run(id, () => next.handle().subscribe(sub)))
  }
}
