import { useEffect, useState } from 'react'
import { CANCEL_REASONS } from '@crm/shared'
import { apiGet } from '@/lib/api'

// What the company sets under Settings for sales and chats
export interface CrmOptions { cancelReasons: string[]; chatEditMinutes: number; cpaToCpl: number }
export const crmOptions = () => apiGet<CrmOptions>('/crm/options')

/** Why a sale is rejected or cancelled */
export function useCancelReasons() {
  const [list, setList] = useState<string[]>([...CANCEL_REASONS])
  useEffect(() => { crmOptions().then(o => setList(o.cancelReasons)).catch(() => {}) }, [])
  return list
}
