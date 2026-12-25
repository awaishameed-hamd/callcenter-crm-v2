'use client'

// The sale columns of the General Report and of Sales Approval's List View

import { CustomerStatus, fullName } from '@crm/shared'
import { P } from '@/lib/palette'
import { STATUS_BADGE, STATUS_LABEL, stampTime, BUSINESS_TZ } from '@/lib/format'
import { RecordingLink } from '@/components/sales/saleUi'
import type { Customer } from '@/types'

const FROZEN: string[] = [CustomerStatus.FINAL_APPROVED, CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED]
export type Col = { key: string; label: string; w: number; show: boolean; minW?: number }

export const snapDid     = (c: Customer) => (FROZEN.includes(c.status) && c.saleDidCode ? c.saleDidCode : c.client?.didCode) ?? null
export const snapCompany = (c: Customer) => (FROZEN.includes(c.status) && c.saleCompanyName ? c.saleCompanyName : c.client?.companyName) ?? null
export const snapRateType = (c: Customer) => (FROZEN.includes(c.status) && c.saleRateType ? c.saleRateType : c.client?.rateType) ?? null
export function snapRate(c: Customer) {
  if (FROZEN.includes(c.status) && c.saleRateType) return c.saleRateAmount != null ? `$${Number(c.saleRateAmount).toLocaleString()}` : 'N/A'
  if (!c.client) return 'N/A'
  if (c.client.rateType === 'variable') return 'Variable'
  return c.client.rateOfSaleAmount ? `$${Number(c.client.rateOfSaleAmount).toLocaleString()}` : 'N/A'
}
export function rejectionReason(c: Customer) {
  if (c.status === CustomerStatus.AGENT_REJECTED || c.status === CustomerStatus.VERIFIER_REJECTED) return c.reason ?? 'N/A'
  if (c.status === CustomerStatus.DISAPPROVED)       return c.managerNote ?? 'N/A'
  if (c.status === CustomerStatus.FINAL_DISAPPROVED) return c.finalNote ?? 'N/A'
  return 'N/A'
}

export function buildCols(canSeeAgent: boolean, canSeeCompany: boolean): Col[] {
  const cols: Col[] = [
    { key: 'name', label: 'Name', w: 165, show: true },
    { key: 'phone', label: 'Phone', w: 120, show: true },
    { key: 'status', label: 'Status', w: 158, show: true },
    { key: 'vertical', label: 'Vertical', w: 115, show: true },
  ]
  if (canSeeAgent) cols.push({ key: 'agent', label: 'Agent', w: 165, show: true })
  cols.push({ key: 'did', label: 'DID', w: 78, show: true }, { key: 'saleType', label: 'Sale Type', w: 80, show: true })
  if (canSeeCompany) cols.push({ key: 'client', label: 'Line', w: 140, show: true }, { key: 'rateType', label: 'Rate Type', w: 88, show: true }, { key: 'rate', label: 'Rate', w: 88, show: true })
  cols.push(
    { key: 'rejReason', label: 'Rejection Reason', w: 155, show: true },
    { key: 'pakTime', label: 'Pak Time', w: 88, show: true },
    { key: 'estTime', label: 'USA Time', w: 88, show: true },
    { key: 'date', label: 'Date', w: 90, show: true, minW: 90 },
  )
  if (canSeeAgent) cols.push({ key: 'recording', label: 'Recording Link', w: 170, show: true })   // not for agents
  return cols
}

export function SaleTypePill({ v }: { v?: string | null }) {
  if (!v) return <span className="text-gray-400 text-xs">N/A</span>
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${v === 'CPA' ? 'bg-violet-100 text-violet-700' : 'bg-teal-100 text-teal-700'}`}>{v}</span>
}
export function RateTypePill({ v }: { v?: string | null }) {
  if (!v) return <span className="text-gray-400 text-xs">N/A</span>
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${v === 'fixed' ? 'bg-slate-100 text-slate-700' : 'bg-orange-100 text-orange-700'}`}>{v === 'fixed' ? 'Fixed' : 'Variable'}</span>
}

export function cell(col: Col, c: Customer) {
  switch (col.key) {
    case 'name':     return <span style={{ fontWeight: 600, color: P.textHeading }}>{c.firstName} {c.lastName}</span>
    case 'phone':    return <span className="text-xs text-gray-700 whitespace-nowrap">{c.phone || 'N/A'}</span>
    case 'status':   return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${STATUS_BADGE[c.status] ?? 'bg-gray-100 text-gray-600'}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
    case 'vertical': return <span className="truncate block text-xs text-gray-600">{c.verticalType ?? 'N/A'}</span>
    case 'agent':    return <span className="truncate block text-xs font-bold text-gray-700" title={fullName(c.agent)}>{fullName(c.agent) || 'N/A'}</span>
    case 'did':      return <span className="text-xs text-gray-700">{snapDid(c) ?? 'N/A'}</span>
    case 'saleType': return <SaleTypePill v={c.client?.saleType} />
    case 'client':   return <span className="truncate block text-xs text-gray-700">{snapCompany(c) ?? 'N/A'}</span>
    case 'rateType': return <RateTypePill v={snapRateType(c)} />
    case 'rate':     return <span className="text-xs text-gray-700">{snapRate(c)}</span>
    case 'rejReason': {
      const r = rejectionReason(c)
      return <span className={`truncate block text-xs font-medium ${r !== 'N/A' ? 'text-red-600' : 'text-gray-400'}`}>{r}</span>
    }
    case 'pakTime':  return <span className="text-xs text-gray-600 whitespace-nowrap">{stampTime(c.submittedAtPak)}</span>
    case 'estTime':  return <span className="text-xs text-gray-600 whitespace-nowrap">{stampTime(c.submittedAtEst)}</span>
    case 'date':     return <span className="text-xs text-gray-600 whitespace-nowrap">{new Date(c.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: BUSINESS_TZ })}</span>
    case 'recording': return c.recordingLink ? <span className="text-xs"><RecordingLink href={c.recordingLink} /></span> : <span className="text-xs text-gray-400">N/A</span>
    default:         return null
  }
}
