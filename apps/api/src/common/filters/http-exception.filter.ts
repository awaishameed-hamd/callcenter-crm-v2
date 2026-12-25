import {
  ExceptionFilter, Catch, ArgumentsHost,
  HttpException, HttpStatus, Logger,
} from '@nestjs/common'
import { Response } from 'express'
import { fmtLongDate } from '../utils/time'

/** Database refusals raised by triggers (migration 20261223180000_controls), turned into words for the user */
function fromTrigger(exception: unknown): string | null {
  const msg = exception instanceof Error ? exception.message : ''
  const locked = /BOOKS_LOCKED:(\d{4}-\d{2}-\d{2})/.exec(msg)
  if (locked) return `The books are locked up to ${fmtLongDate(locked[1])}. Nothing dated on or before it can be added, changed or deleted. An admin can move the lock date in Accounting Settings.`
  const rec = /RECONCILED:([^\s]*)/.exec(msg)
  if (rec) return `${rec[1] || 'This entry'} is in a finished bank reconciliation, so it cannot be changed or deleted. Undo that reconciliation first (Banking, Reconcile, History).`
  if (msg.includes('TAX_DEPOSITED:')) return 'The tax on this is in a payment slip already, so it cannot be changed or deleted. Take that slip apart in Withholding Tax, Payment Slips first.'
  const fbr = /AT_FBR:([0-9DI]*)/.exec(msg)
  if (fbr) return `This invoice is at FBR${fbr[1] ? ` as ${fbr[1]}` : ''}, so it cannot be edited, reversed or deleted. Make a credit note for it instead.`
  return null
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx      = host.switchToHttp()
    const response = ctx.getResponse<Response>()
    const request  = ctx.getRequest()
    const refused  = fromTrigger(exception)
    if (refused) {
      return response.status(HttpStatus.CONFLICT).json({ success: false, statusCode: HttpStatus.CONFLICT, message: refused, timestamp: new Date().toISOString(), path: request.url })
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR

    const body = exception instanceof HttpException ? (exception.getResponse() as any) : null
    const message =
      exception instanceof HttpException
        ? body?.message ?? exception.message
        : 'Internal server error'
    const errors = body && typeof body === 'object' && body.errors ? body.errors : undefined

    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception))
    }

    response.status(status).json({
      success:    false,
      statusCode: status,
      message,
      ...(errors ? { errors } : {}),
      timestamp:  new Date().toISOString(),
      path:       request.url,
    })
  }
}
