import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WsException,
} from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { JwtService } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import { ChatService } from './chat.service'
import { PresenceService } from './presence.service'
import { NotificationsService } from '../notifications/notifications.service'
import { salesChanged$ } from '../live/sales-events'
import { userEvents$ } from '../live/user-events'
import { chatKicks$ } from '../live/chat-events'

interface AuthenticatedSocket extends Socket {
  userId: string
  userRole: string
}

@WebSocketGateway({
  cors: {
    origin: true,
    credentials: true,
  },
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server

  constructor(
    private chatService:   ChatService,
    private jwt:           JwtService,
    private config:        ConfigService,
    private presence:      PresenceService,
    private notifications: NotificationsService,
  ) {}

  // Live dashboards and reports: every sale write ticks here (at most once a second) and each open
  // tab refetches what it may see. It rides this websocket on purpose: a separate stream per tab
  // (SSE) took one of the browser's 6 connections per site on HTTP/1.1 and stalled page loads.
  afterInit() {
    salesChanged$.subscribe(() => this.server.emit('sales_changed'))
    // Pushes meant for one user from other modules (e.g. the 30 minute interview reminder)
    userEvents$.subscribe(e => this.emitToUser(e.userId, e.event, e.data))
    // Someone removed from a group (or who left) is taken out of its room now, so they stop receiving it
    chatKicks$.subscribe(async k => {
      try {
        const sockets = await this.server.in(`conv:${k.conversationId}`).fetchSockets()
        for (const s of sockets) if ((s as any).userId === k.userId) s.leave(`conv:${k.conversationId}`)
      } catch (err) { console.error('chat kick failed', err) }
    })
  }

  async handleConnection(client: AuthenticatedSocket) {
    try {
      const token = client.handshake.auth.token as string
      if (!token) throw new WsException('No token')

      const payload = this.jwt.verify(token, {
        secret: this.config.get('jwt.accessSecret'),
      }) as { sub: string; role: string }

      client.userId   = payload.sub
      client.userRole = payload.role
      client.join(`user:${payload.sub}`)
      client.join(payload.role === 'AGENT' ? 'verifiers' : 'reviewers')   // who has which sale open: New Sale's Fronters window, Approvals

      this.presence.addSocket(payload.sub, client.id)
      this.server.emit('presence_update', { userId: payload.sub, online: true })
    } catch {
      client.disconnect()
    }
  }

  async handleDisconnect(client: AuthenticatedSocket) {
    if (!client.userId) return
    if (this.viewing.delete(client.id)) this.broadcastViewers(client)   // a closed tab lets go of its sale
    const wentOffline = this.presence.removeSocket(client.userId, client.id)
    if (!wentOffline) return
    // Lifecycle hooks run outside Nest's exception filters: an error here would be an
    // unhandled rejection and take the whole API process down, so it is contained.
    try {
      const lastSeenAt = await this.chatService.updateLastSeen(client.userId)
      this.server.emit('presence_update', { userId: client.userId, online: false, lastSeenAt })
    } catch (err) {
      console.error('presence update on disconnect failed', err)
    }
  }

  // ── Approvals: which sale each reviewer has open, so two managers do not work the same sale ──
  // Verifiers have the same over the fronters' sales. Kept per connection in memory (one API process); agents and
  // reviewers each see only their own side.
  private viewing = new Map<string, { agent: boolean; userId: string; customerId: string; name: string; fullName: string }>()
  private names = new Map<string, { name: string; fullName: string }>()

  private viewersSnapshot(agent: boolean) {
    const out: Record<string, { userId: string; name: string; fullName: string }[]> = {}
    for (const v of this.viewing.values()) {
      if (v.agent !== agent) continue
      const list = out[v.customerId] ?? (out[v.customerId] = [])
      if (!list.some(x => x.userId === v.userId)) list.push({ userId: v.userId, name: v.name, fullName: v.fullName })
    }
    return out
  }

  private broadcastViewers(client: AuthenticatedSocket) {
    const agent = client.userRole === 'AGENT'
    this.server.to(agent ? 'verifiers' : 'reviewers').emit('sale_viewers', this.viewersSnapshot(agent))
  }

  /** The sale this tab has open in Approvals or the Fronters window (null when none). */
  @SubscribeMessage('sale_view')
  async saleView(@MessageBody() data: { customerId?: string | null }, @ConnectedSocket() client: AuthenticatedSocket) {
    if (!client.userId) return { ok: false }
    const id = typeof data?.customerId === 'string' && data.customerId.length <= 40 ? data.customerId : null
    if ((this.viewing.get(client.id)?.customerId ?? null) === id) return { ok: true }
    if (id) {
      let n = this.names.get(client.userId)
      if (!n) {
        try { n = await this.chatService.userNames(client.userId) } catch { n = { name: 'Someone', fullName: 'Someone' } }
        this.names.set(client.userId, n)
      }
      this.viewing.set(client.id, { agent: client.userRole === 'AGENT', userId: client.userId, customerId: id, ...n })
    } else {
      this.viewing.delete(client.id)
    }
    this.broadcastViewers(client)
    return { ok: true }
  }

  @SubscribeMessage('sale_viewers_get')
  saleViewersGet(@ConnectedSocket() client: AuthenticatedSocket) {
    return this.viewersSnapshot(client.userRole === 'AGENT')
  }

  @SubscribeMessage('join_conversation')
  async joinConversation(
    @MessageBody() data: { conversationId: string },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    // Only a member may join the room, or an outsider who knew the id would receive every message
    const members = await this.chatService.getConversationParticipants(data.conversationId)
    if (!members.some(p => p.userId === client.userId)) return { error: 'You are not part of this conversation' }
    client.join(`conv:${data.conversationId}`)
    const lastReadAt = await this.chatService.markRead(data.conversationId, client.userId)
    this.server.to(`conv:${data.conversationId}`).emit('read_receipt', {
      conversationId: data.conversationId,
      userId:         client.userId,
      lastReadAt,
    })
    return { joined: data.conversationId }
  }

  @SubscribeMessage('send_message')
  async sendMessage(
    @MessageBody() data: { conversationId: string; content: string; type?: string; attachmentUrl?: string; replyToId?: string; mentions?: string[] },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    const message = await this.chatService.saveMessage(
      data.conversationId,
      client.userId,
      data.content,
      data.type,
      data.attachmentUrl,
      data.replyToId,
      data.mentions,
    )

    this.server.to(`conv:${data.conversationId}`).emit('new_message', message)

    const participants = await this.chatService.getConversationParticipants(data.conversationId)
    const senderName   = (message as any).sender?.displayName ?? 'Someone'
    const snippet      = data.content?.substring(0, 80) ?? 'You have a new message'
    const tagged       = new Set(message.mentions)

    for (const p of participants) {
      if (p.userId === client.userId) continue
      // Someone tagged with @ is told so, as on WhatsApp
      const title = tagged.has(p.userId) ? `${senderName} mentioned you` : `New Message from ${senderName}`
      await this.notifications.create({
        userId: p.userId,
        title,
        body:   snippet,
        type:   'NEW_MESSAGE',
        data:   { conversationId: data.conversationId, senderId: client.userId, ...(tagged.has(p.userId) ? { mention: true } : {}) },
      })
      this.emitToUser(p.userId, 'notification', {
        title,
        body:           snippet,
        conversationId: data.conversationId,
      })
    }

    return message
  }

  // Edit and react answer through the acknowledgement, so the browser can show why one was refused
  @SubscribeMessage('edit_message')
  async editMessage(
    @MessageBody() data: { messageId: string; content: string; mentions?: string[] },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const message = await this.chatService.editMessage(data.messageId, client.userId, data.content, data.mentions)
      this.server.to(`conv:${message.conversationId}`).emit('message_edited', message)
      return { ok: true }
    } catch (e: any) {
      return { error: e?.message ?? 'Could not edit the message' }
    }
  }

  @SubscribeMessage('react_message')
  async reactMessage(
    @MessageBody() data: { messageId: string; emoji: string | null },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    try {
      const result = await this.chatService.reactToMessage(data.messageId, client.userId, data.emoji)
      this.server.to(`conv:${result.conversationId}`).emit('message_reactions', result)
      return { ok: true }
    } catch (e: any) {
      return { error: e?.message ?? 'Could not add the reaction' }
    }
  }

  @SubscribeMessage('delete_message')
  async deleteMessage(
    @MessageBody() data: { messageId: string },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    const { conversationId } = await this.chatService.deleteMessage(data.messageId, client.userId)
    this.emitToUser(client.userId, 'message_deleted', { messageId: data.messageId, conversationId })
    return { ok: true }
  }

  @SubscribeMessage('mark_read')
  async markRead(
    @MessageBody() data: { conversationId: string },
    @ConnectedSocket() client: AuthenticatedSocket,
  ) {
    const lastReadAt = await this.chatService.markRead(data.conversationId, client.userId)
    this.server.to(`conv:${data.conversationId}`).emit('read_receipt', {
      conversationId: data.conversationId,
      userId:         client.userId,
      lastReadAt,
    })
    return { ok: true }
  }

  emitToUser(userId: string, event: string, data: unknown) {
    this.server.to(`user:${userId}`).emit(event, data)
  }
}
