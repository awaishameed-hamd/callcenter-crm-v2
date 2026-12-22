// @ts-nocheck
'use client'

// Fines & Bonuses for managers (user, 2026-12-22), without the payroll sheet or anyone's salary: floor managers
// enter bonuses, fines and docks, HR bonuses and docks, the QA manager QA docks (shown as QA Dock). The server
// decides what each may enter; a type that needs approval waits in General Approval.

import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import Toast from '@/components/ui/Toast'
import { get, errText } from '@/components/accounting/arShared'
import { BackButton } from '@/components/ui/PageChrome'
import { F, P, TEAL, thisMonth } from './payrollShared'
import { EntriesView } from './PayrollTabs'

export default function FinesDeskPage() {
  const { user } = useAuth()
  const [desk, setDesk] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)
  const flash = (message, ok = true) => setToast({ message, type: ok ? 'success' : 'error' })
  useEffect(() => { get('/payroll/desk').then(setDesk).catch(e => setError(errText(e, 'Could not open Fines & Bonuses.'))) }, [])
  const title = user?.managerType === 'QA Manager' ? 'QA Dock' : 'Fines & Bonuses'

  return (
    <div className="min-h-screen" style={{ background: P.bgMain }}>
      <div className="px-6 pb-6" style={{ fontFamily: F }}>
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 52, marginBottom: 8 }}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: TEAL }}>{title}</h1>
          <span style={{ marginLeft: 'auto' }}><BackButton /></span>
        </div>
        {error && <div style={{ fontSize: 13, color: '#B91C1C' }}>{error}</div>}
        {desk && <EntriesView desk={{ ...desk, base: '/payroll/desk', title }} sheet={null} month={thisMonth()} items={[]} preset={null} flash={flash} onBack={null} onChanged={null} />}
      </div>
    </div>
  )
}
