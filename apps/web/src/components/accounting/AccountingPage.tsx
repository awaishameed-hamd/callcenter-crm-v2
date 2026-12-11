// @ts-nocheck
'use client'

// Accounting module page: shows the section picked in the sidebar (listed under Accounting) or by a shortcut.
// Each section lives in its own file in this folder.
// Ported from the Laravel CRM's accountant/Accounting.jsx. Field names stay snake_case; accApi translates.

import { useCallback } from 'react'
import { P } from './shared'
import { useAccountingNav, goAccounting } from '@/lib/accountingNav'
import { CoaTab } from './ChartOfAccountsTab'
import { TransactionsTab } from './TransactionsTab'
import { PartyCentre } from './PartyCentre'
import { GLTab } from './GeneralLedgerTab'
import { TBTab } from './TrialBalanceTab'
import { ReportsTab } from './ReportsTab'
import { ClassificationsTab } from './ClassificationsTab'
import { DimensionsTab } from './DimensionsTab'
import { HomeTab } from './HomeTab'
import WhatsAppInboxPage from '@/components/inbox/WhatsAppInboxPage'

export default function AccountingPage() {
  const { tab, intent, n } = useAccountingNav()
  // navigate(tabKey) or navigate(tabKey, formType)
  const navigate = useCallback((newTab, formType) => goAccounting(newTab, formType ?? null), [])

  return (
    <div className="min-h-screen" style={{ background: P.bg }}>
      <div className="px-6 pt-4 pb-6">
        {tab === 'home'            && <HomeTab onNavigate={navigate} />}
        {tab === 'whatsapp'        && <WhatsAppInboxPage key={`w${n}`} embedded initialTab={intent} />}
        {tab === 'customers'       && <PartyCentre key={`c${n}`} side="customer" initialPanel={intent} />}
        {tab === 'vendors'         && <PartyCentre key={`v${n}`} side="vendor" initialPanel={intent} />}
        {tab === 'coa'             && <CoaTab />}
        {tab === 'classifications' && <ClassificationsTab />}
        {tab === 'transactions'    && <TransactionsTab key={`t${n}`} initialFormType={intent ?? 'cash_payment'} onClose={() => navigate('home')} />}
        {tab === 'gl'              && <GLTab key={`g${n}`} initial={intent} />}
        {tab === 'tb'              && <TBTab />}
        {tab === 'reports'         && <ReportsTab key={`r${n}`} initialReport={intent} />}
        {tab === 'dimensions'      && <DimensionsTab />}
      </div>
    </div>
  )
}
