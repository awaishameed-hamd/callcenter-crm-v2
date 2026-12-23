import type { Metadata } from 'next'
import AssetScan from '@/components/accounting/AssetScan'

// A scanned asset tag lands here (user, 2026-12-23). Outside the CRM layout: it shows one asset and nothing else.
export const metadata: Metadata = { title: 'Asset', robots: { index: false, follow: false } }

export default function Page({ params }: { params: { token: string } }) {
  return <AssetScan token={params.token} />
}
