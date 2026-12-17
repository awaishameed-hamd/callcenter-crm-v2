// Shapes the WhatsApp Inbox screens share (the API's /inbox responses).

export type InboxLine = { id?: string; accountId: string | null; amount: number; debit: number; credit: number; description: string | null }

export type InboxItem = {
  id: string
  kind: 'image' | 'pdf' | 'text' | 'voice'
  text: string | null
  fileKey: string | null
  fileName: string | null
  mimeType: string | null
  status: 'reading' | 'review' | 'draft' | 'posted' | 'excluded'
  error: string | null
  source: 'rule' | 'memory' | 'ai' | null
  confidence: number | null
  direction: 'payment' | 'receipt' | 'journal' | 'transfer' | null
  date: string | null
  amount: number | null
  currency: string
  exchangeRate: number
  payee: string | null
  partyId: string | null
  paymentAccountId: string | null
  reference: string | null
  memo: string | null
  duplicateOfId: string | null
  chatName: string
  senderName: string | null
  receivedAt: string
  lines: InboxLine[]
  voucherType: string | null
  voucher: { voucherNumber: string; status: string } | null
  ai?: { people?: { code?: string; amount?: number }[] } | null   // the AI's answer; people: staff an advance or salary is for
}

export type InboxAccount = { id: string; accountCode: string; accountName: string; accountType: string; level3: string }
export type InboxOptions = { accounts: InboxAccount[]; parties: { id: string; name: string }[] }

export type WaChat = { id: string; name: string; isGroup: boolean; linked: boolean; linkedAt: string | null; answers: boolean }
export type WaState = { running: boolean; status: 'off' | 'connecting' | 'qr' | 'connected'; qr: string | null; phone: string | null; error: string | null; wanted: boolean; chats: WaChat[] }
export type Words = { entry: string; question: string; action: string }   // the first word of a WhatsApp message: entry, question, command
export type InboxSettings = { geminiKey: string | null; groqKey: string | null; replies: boolean; words: Words }

export const fmtMoney = (v: number | null | undefined, currency = 'PKR') =>
  v === null || v === undefined ? '' : `${currency === 'PKR' ? 'Rs' : currency} ${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`

export const fmtDay = (ymd: string | null | undefined) =>
  ymd ? new Date(`${ymd.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''

export type InboxRule = {
  id: string; name: string; priority: number; isActive: boolean
  direction: 'payment' | 'receipt' | null; payeeContains: string | null; textContains: string | null
  minAmount: number | null; maxAmount: number | null
  accountId: string | null; paymentAccountId: string | null; partyId: string | null; memo: string | null; autoAdd: boolean
}
export type RuleSuggestion = { payee: string; payeeKey: string; direction: 'payment' | 'receipt'; accountId: string; accountName: string; times: number }
