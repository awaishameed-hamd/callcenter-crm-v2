import { Subject } from 'rxjs'

/**
 * Takes one user's sockets out of a conversation room when they are removed from a group or leave it,
 * so they stop receiving its messages at once instead of on their next reconnect. The gateway holds
 * the sockets, so services publish here and the gateway does the leaving (no circular dependency).
 */
export interface ChatKick { conversationId: string; userId: string }

const kicks = new Subject<ChatKick>()

export const kickFromConversation = (conversationId: string, userId: string) => kicks.next({ conversationId, userId })
export const chatKicks$ = kicks.asObservable()
