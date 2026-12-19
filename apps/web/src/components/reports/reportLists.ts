import { useEffect, useState } from 'react'
import { apiGet } from '@/lib/api'
import type { PeriodKey } from '@/lib/format'
import type { Client } from '@/types'

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'week', label: 'This Week' }, { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom' },
]

/** Who a sale started with: a fronter, or the verifier who took the call themselves (user, 2026-12-19). */
export const SOURCES = [{ value: '', label: 'All Sales' }, { value: 'fronter', label: 'Fronters' }, { value: 'verifier', label: 'Verifiers' }]

type Agent = { id: string; displayName: string; firstName?: string | null; midName?: string | null; lastName?: string | null }

/** What the Sales Report filters offer: agents for managers and above, lines and their clients for final approvers only. */
export function useReportLists(canSeeAgent: boolean, canSeeCompany: boolean) {
  const [agents, setAgents]       = useState<Agent[]>([])
  const [dids, setDids]           = useState<{ id: string; didCode: string }[]>([])
  const [companies, setCompanies] = useState<string[]>([])
  const [owners, setOwners]       = useState<[string, string][]>([])   // [client id, client name]
  useEffect(() => {
    if (canSeeAgent) apiGet<Agent[]>('/users/agents').then(setAgents).catch(() => {})
    apiGet<{ id: string; didCode: string }[]>('/clients/dropdown').then(setDids).catch(() => {})
    if (canSeeCompany) {
      apiGet<Client[]>('/clients', { perPage: 'all' })
        .then(list => {
          setCompanies(Array.from(new Set(list.map(c => c.companyName))).sort())   // the lines
          setOwners([...new Map(list.filter(c => c.company).map(c => [c.company!.id, c.company!.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])))   // their clients
        })
        .catch(() => {})
    }
  }, [canSeeAgent, canSeeCompany])
  return { agents, dids, companies, owners }
}
