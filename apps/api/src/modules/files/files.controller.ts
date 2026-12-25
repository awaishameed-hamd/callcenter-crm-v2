import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Req, Res, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import type { Request, Response } from 'express'
import { memoryStorage } from 'multer'
import { v4 as uuidv4 } from 'uuid'
import * as fs from 'fs'
import * as path from 'path'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { writeEncryptedFile, readDecryptedFile } from '../../common/crypto/crypto'

// cv: candidate CVs for HR > Interviews; payment-proofs: Receive Payment; accounting: files attached on the Accounting entry screens
const FOLDERS = ['chat', 'misc', 'cv', 'payment-proofs', 'accounting'] as const
const MAX_BYTES = 25 * 1024 * 1024
// accounting-inbox: receipts from the WhatsApp Inbox (written by the worker)
const KEY_RE = /^(chat|misc|cv|payment-proofs|accounting|accounting-inbox)\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/
export const AVATAR_RE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/

export const uploadRoot = () => path.resolve(process.env.UPLOAD_DIR ?? 'uploads')

// Voice notes from MediaRecorder arrive without a usable filename, so the type decides the extension.
function extensionFor(originalName: string, mime: string) {
  const fromName = path.extname(originalName || '').toLowerCase()
  if (/^\.[a-z0-9]{1,8}$/.test(fromName)) return fromName
  if (mime.includes('webm')) return '.webm'
  if (mime.includes('ogg'))  return '.ogg'
  if (mime.includes('mp4'))  return '.m4a'
  if (mime.includes('wav'))  return '.wav'
  if (mime.includes('png'))  return '.png'
  if (mime.includes('jpeg')) return '.jpg'
  if (mime.includes('pdf'))  return '.pdf'
  return ''
}

/**
 * Files are stored encrypted (AES-256-GCM) and decrypted only while being sent. Byte ranges are
 * answered from the decrypted bytes, so audio and video can still seek (Safari needs this).
 */
// Only these open in the browser; everything else (html, svg, scripts) downloads, so an uploaded
// file can never run as a page on the CRM's own domain and steal the logged-in user's token.
const INLINE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif', '.pdf', '.mp3', '.m4a', '.wav', '.ogg', '.webm', '.mp4', '.mov'])
const canInline = (file: string) => INLINE_EXT.has(path.extname(file).toLowerCase())

/** A file name safe for a header: ASCII fallback plus RFC 5987 UTF-8 for names with Urdu or other non-ASCII letters. */
function dispositionName(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\\r\n]/g, '')
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export function sendDecrypted(req: Request, res: Response, file: string) {
  const data = readDecryptedFile(file)
  res.type(path.extname(file) || 'application/octet-stream')
  // A browser must not sniff a type we did not set, and a served file may not run scripts or frame anything.
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox; frame-ancestors 'none'")
  res.setHeader('Accept-Ranges', 'bytes')
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
  if (!m || (!m[1] && !m[2])) return res.send(data)
  const size = data.length
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = Math.min(m[1] && m[2] ? Number(m[2]) : size - 1, size - 1)
  if (start >= size || end < start) { res.status(416).setHeader('Content-Range', `bytes */${size}`); return res.end() }
  res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
  return res.send(data.subarray(start, end + 1))
}

@Controller('files')
export class FilesController {
  constructor(private jwt: JwtService, private config: ConfigService) {}

  @UseGuards(JwtAuthGuard)
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: MAX_BYTES },
    storage: memoryStorage(),   // encrypted before it touches the disk
  }))
  upload(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
    if (!file) throw new BadRequestException('No file uploaded.')
    const dir = FOLDERS.includes((folder ?? '') as any) ? folder! : 'misc'
    fs.mkdirSync(path.join(uploadRoot(), dir), { recursive: true })
    const filename = `${uuidv4()}${extensionFor(file.originalname, file.mimetype)}`
    writeEncryptedFile(path.join(uploadRoot(), dir, filename), file.buffer)
    return { key: `${dir}/${filename}`, fileName: file.originalname, mimeType: file.mimetype, size: file.size }
  }

  // Profile photos are shown everywhere (sidebar, chat), so they are served without a token. Each
  // upload gets a new random name, which also lets browsers cache it for good.
  @Get('avatar/:name')
  avatar(@Req() req: Request, @Param('name') name: string, @Res() res: Response) {
    if (!AVATAR_RE.test(name ?? '')) throw new BadRequestException('Invalid photo.')
    const file = path.join(uploadRoot(), 'avatars', name)
    if (!fs.existsSync(file)) throw new NotFoundException('Photo not found.')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    return sendDecrypted(req, res, file)
  }

  // <img>, <audio> and <a> cannot send an Authorization header, so the token may ride in ?t=.
  @Get('open')
  async open(
    @Req() req: Request,
    @Query('key') key: string,
    @Query('name') name: string | undefined,
    @Query('download') download: string | undefined,
    @Query('t') t: string | undefined,
    @Res() res: Response,
  ) {
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    const token = header || t
    if (!token) throw new UnauthorizedException()
    try {
      await this.jwt.verifyAsync(token, { secret: this.config.get<string>('jwt.accessSecret') })
    } catch {
      throw new UnauthorizedException()
    }
    if (!key || !KEY_RE.test(key)) throw new BadRequestException('Invalid file key.')
    const file = path.join(uploadRoot(), key)
    if (!fs.existsSync(file)) throw new NotFoundException('File not found.')

    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    const inline = download !== 'true' && canInline(file)
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; ${dispositionName(name ?? path.basename(file))}`)
    return sendDecrypted(req, res, file)
  }
}
