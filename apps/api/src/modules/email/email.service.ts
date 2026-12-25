import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaService } from '../prisma/prisma.service'
import { companySettings } from '../../common/company'

type InterviewMail = 'invite' | 'reschedule' | 'cancel'
/** `lead` opens the email and `note` ends it, as worded in Interviews, Settings */
interface InterviewMailData { company?: string; logo?: string; name: string; position: string; when: string; mode: string; location?: string | null; reason?: string | null; lead: string; note: string }

/**
 * Outgoing email through Resend (resend.com), the same provider argroup uses. It calls Resend's
 * REST API directly, so no SDK is needed. Without RESEND_API_KEY nothing is sent and a warning is
 * logged instead.
 */
@Injectable()
export class EmailService {
  private apiKey: string
  private address: string
  /** Public site the email pulls its logo from; it must be reachable by recipients. */
  private appUrl: string
  private logger = new Logger(EmailService.name)

  constructor(config: ConfigService, private prisma: PrismaService) {
    this.apiKey = config.get<string>('resend.apiKey') ?? ''
    if (!this.apiKey) this.logger.warn('RESEND_API_KEY not set, email sending is disabled')
    this.address = config.get('resend.fromEmail') ?? 'noreply@metavoice.cloud'
    this.appUrl = (config.get<string>('clientUrl') ?? 'https://metavoice.cloud').replace(/\/+$/, '')
  }

  get enabled() { return !!this.apiKey }

  /** The company as Accounting, Settings has it: its name, and its logo where a mail program can fetch it */
  async brand() {
    const c = await companySettings(this.prisma)
    return { company: c.companyName, logo: c.logoKey ? `${this.appUrl}/api/brand/logo?v=${c.logoKey.slice(11, 19)}` : `${this.appUrl}/logo.png` }
  }
  private from(company: string) { return `${company.replace(/[<>"\r\n]/g, '').slice(0, 80)} <${this.address}>` }

  private async send(company: string, to: string | string[], subject: string, html: string, text: string, extra: Record<string, unknown> = {}) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from(company), to, subject, html, text, ...extra }),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      this.logger.error(`Resend refused "${subject}" (${res.status}): ${detail.slice(0, 300)}`)
      throw new Error('Email not sent')
    }
  }

  /** Interview invitation, new time, or cancellation for a candidate. */
  async sendInterviewEmail(kind: InterviewMail, to: string, d: InterviewMailData) {
    if (!this.apiKey) throw new Error('Email is not configured')
    const b = await this.brand(), { subject, html, text } = this.interviewEmail(kind, { ...b, ...d })
    await this.send(b.company, to, subject, html, text)
  }

  /** The email itself, also shown in Interviews, Settings. */
  interviewEmail(kind: InterviewMail, d: InterviewMailData) {
    const co = d.company ?? 'Meta Voice', at = d.location ? ` (${d.location})` : ''
    const where = d.mode === 'In person' ? (d.location || `the ${co} office`) : d.mode === 'Phone' ? 'over the phone (we will call you)' : d.mode === 'Video' ? `by video call${at}` : `${d.mode}${at}`
    const subject = kind === 'invite' ? `Your interview at ${co}: ${d.when}`
      : kind === 'reschedule' ? `New time for your ${co} interview: ${d.when}`
      : `Your ${co} interview has been cancelled`
    const rows = kind === 'cancel' ? [] : [['Position', d.position], ['Date and time', `${d.when} (Pakistan time)`], ['Where', where]]
    // {position}, {when} and {company} of the wording; what is typed is never taken as HTML
    const words = { position: d.position, when: d.when, company: co }, fill = (t: string) => t.replace(/\{(position|when|company)\}/g, (_, k: keyof typeof words) => words[k])
    const rich = (t: string) => this.esc(t).replace(/\{(position|when|company)\}/g, (_, k: keyof typeof words) => (k === 'position' ? `<strong>${this.esc(d.position)}</strong>` : this.esc(words[k]))).replace(/\r?\n/g, '<br>')
    const text = [`Dear ${d.name},`, '', fill(d.lead), ...rows.map(([k, v]) => `${k}: ${v}`), ...(d.reason ? [`Note: ${d.reason}`] : []), '', fill(d.note), '', `${co} HR`].join('\n')
    return { subject, text, html: this.interviewHtml({ company: co, logo: d.logo ?? `${this.appUrl}/logo.png` }, d.name, rich(d.lead), rows, d.reason ?? null, rich(d.note)) }
  }

  /**
   * A paper for a customer or vendor (invoice, statement, quote, reminder): sent in the company's name from the
   * no-reply address, replies going to the company's own email, with the PDF attached when there is one.
   */
  async sendDocument(d: { to: string[]; cc?: string[]; replyTo?: string | null; subject: string; message: string; company: string; attachment?: { filename: string; content: string } | null }) {
    if (!this.apiKey) throw new Error('Email is not configured')
    const FONT = "'Aptos','Segoe UI',Helvetica,Arial,sans-serif", NAVY = '#132E57', TEAL = '#1E8496', BODY = '#44526B', BORDER = '#E4E8EF'
    const paras = d.message.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
    const html = `<div style="background:#F4F6F9;padding:24px 12px;font-family:${FONT};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid ${BORDER};border-radius:10px;">
<tr><td style="padding:22px 28px;border-bottom:3px solid ${TEAL};"><div style="font-size:20px;font-weight:700;color:${NAVY};">${this.esc(d.company)}</div></td></tr>
<tr><td style="padding:22px 28px;font-size:14px;line-height:1.6;color:${BODY};">${paras.map(p => `<p style="margin:0 0 14px;">${this.esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</td></tr>
</table></div>`
    await this.send(d.company, d.to, d.subject, html, d.message, {
      ...(d.cc?.length ? { cc: d.cc } : {}), ...(d.replyTo ? { reply_to: d.replyTo } : {}),
      ...(d.attachment ? { attachments: [{ filename: d.attachment.filename, content: d.attachment.content }] } : {}),
    })
  }

  private esc(s: string) { return s.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!)) }

  /** `lead` and `tail` come as safe HTML */
  private interviewHtml(b: { company: string; logo: string }, name: string, lead: string, rows: string[][], reason: string | null, tail: string) {
    const FONT = "'Aptos','Segoe UI',Helvetica,Arial,sans-serif", NAVY = '#132E57', TEAL = '#1E8496', BODY = '#44526B', MUTED = '#8A97AB', BORDER = '#E4E8EF'
    const table = rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px;border:1px solid ${BORDER};border-radius:8px;">${rows.map(([k, v], i) =>
      `<tr><td style="padding:10px 14px;font-family:${FONT};font-size:9.5pt;color:${MUTED};width:120px;${i ? `border-top:1px solid ${BORDER};` : ''}">${this.esc(k)}</td><td style="padding:10px 14px;font-family:${FONT};font-size:10.5pt;font-weight:600;color:${NAVY};${i ? `border-top:1px solid ${BORDER};` : ''}">${this.esc(v)}</td></tr>`).join('')}</table>` : ''
    return `<!doctype html><html><body style="margin:0;padding:0;background:#F4F6F9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6F9;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#FFFFFF;border:1px solid ${BORDER};border-radius:10px;">
<tr><td align="center" style="padding:30px 40px 4px;"><img src="${b.logo}" alt="${this.esc(b.company)}" width="100" style="width:100px;max-width:40%;height:auto;display:block;border:0;" /></td></tr>
<tr><td style="padding:18px 40px 0;font-family:${FONT};font-size:11pt;line-height:1.65;color:${BODY};">
<p style="margin:0 0 12px;color:${NAVY};">Dear <strong>${this.esc(name)}</strong>,</p><p style="margin:0;">${lead}</p>${table}
${reason ? `<p style="margin:12px 0 0;padding:10px 14px;background:#F4F8FA;border-left:3px solid ${TEAL};border-radius:4px;">${this.esc(reason)}</p>` : ''}
<p style="margin:16px 0 0;">${tail}</p></td></tr>
<tr><td style="padding:22px 40px 30px;"><div style="border-top:1px solid ${BORDER};padding-top:14px;font-family:${FONT};font-size:9pt;color:${MUTED};"><p style="margin:0;color:${NAVY};font-weight:600;">${this.esc(b.company)} HR</p></div></td></tr>
</table></td></tr></table></body></html>`
  }

  async sendPasswordResetOtp(to: string, name: string, otp: string, minutes: number) {
    if (!this.apiKey) {
      this.logger.warn(`Skipped password reset code to ${to}, email is not configured`)
      return
    }
    const b = await this.brand()
    await this.send(b.company, to, `${otp} is your ${b.company} password reset code`, this.otpHtml(b, name, otp, minutes), [
      `Dear ${name},`,
      '',
      `Your ${b.company} password reset code is ${otp}`,
      '',
      `The code expires in ${minutes} minutes and can be used once.`,
      'If you did not ask to reset your password, you can ignore this email and nothing will change.',
      '',
      b.company,
    ].join('\n'))
  }

  /**
   * Tables and inline styles on purpose: Outlook and Gmail strip <style> blocks, flexbox and most
   * modern CSS. Aptos is not a web font in mail clients; recipients without Office fall through to
   * Segoe UI or Helvetica.
   */
  private otpHtml(b: { company: string; logo: string }, name: string, otp: string, minutes: number): string {
    const FONT   = "'Aptos','Segoe UI',Helvetica,Arial,sans-serif"
    const NAVY   = '#132E57'
    const TEAL   = '#1E8496'
    const BODY   = '#44526B'
    const MUTED  = '#8A97AB'
    const BORDER = '#E4E8EF'
    const safe   = name.replace(/[<>&"]/g, '')

    return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#F4F6F9;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6F9;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid ${BORDER};border-radius:10px;">
            <tr>
              <td align="center" style="padding:32px 40px 4px;">
                <img src="${b.logo}" alt="${this.esc(b.company)}" width="110" style="width:110px;max-width:40%;height:auto;display:block;border:0;" />
              </td>
            </tr>
            <tr>
              <td style="padding:18px 40px 0;font-family:${FONT};font-size:11pt;line-height:1.65;color:${BODY};">
                <p style="margin:0 0 14px;color:${NAVY};font-size:11pt;">Dear <strong>${safe}</strong>,</p>
                <p style="margin:0;">Use the code below to reset your ${this.esc(b.company)} password.</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:24px 40px 4px;">
                <div style="display:inline-block;background:#F4F8FA;border:1px solid ${BORDER};border-radius:8px;padding:14px 28px;">
                  <span style="font-family:${FONT};font-size:26pt;font-weight:700;letter-spacing:0.18em;color:${TEAL};">${otp}</span>
                </div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:10px 40px 0;font-family:${FONT};font-size:10pt;color:${MUTED};">
                This code expires in ${minutes} minutes and can be used once.
              </td>
            </tr>
            <tr>
              <td style="padding:22px 40px 32px;">
                <div style="border-top:1px solid ${BORDER};padding-top:16px;font-family:${FONT};font-size:9pt;line-height:1.6;color:${MUTED};">
                  <p style="margin:0 0 3px;">If you did not ask to reset your password you can ignore this email, nothing will change. Never share this code with anyone.</p>
                  <p style="margin:0;color:${NAVY};font-weight:600;">${this.esc(b.company)}</p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
  }
}
