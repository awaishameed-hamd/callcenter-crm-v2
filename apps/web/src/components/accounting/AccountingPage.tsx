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
import { FixedAssetsTab } from './FixedAssetsTab'
import { SettingsTab } from './SettingsTab'
import { BankingTab } from './BankingTab'
import { TaxTab } from './TaxTab'
import { WithholdingTab } from './WithholdingTab'
import { RecurringTab } from './papers'
import WhatsAppInboxPage from '@/components/inbox/WhatsAppInboxPage'

export default function AccountingPage() {
  const { tab, intent, n, from } = useAccountingNav()
  // navigate(tabKey) or navigate(tabKey, formType)
  const navigate = useCallback((newTab, formType) => goAccounting(newTab, formType ?? null), [])
  // Back on a form a shortcut opened returns to that shortcut's page, not this section's list (user, 2026-12-18)
  const back = () => goAccounting(from?.tab ?? 'home', from?.intent ?? null)

  // These two have a sidebar of their own and fill the page
  if (tab === 'reports') return <ReportsTab report={intent} n={n} />
  if (tab === 'settings') return <SettingsTab page={intent} n={n} />

  return (
    <div className="min-h-screen" style={{ background: P.bg }}>
      <div className="px-6 pt-4 pb-6">
        {tab === 'home'            && <HomeTab key={`h${n}`} onNavigate={navigate} />}
        {tab === 'whatsapp'        && <WhatsAppInboxPage key={`w${n}`} embedded initialTab={intent} />}
        {tab === 'customers'       && <PartyCentre key={`c${n}`} side="customer" initialPanel={intent} onLeave={back} />}
        {tab === 'vendors'         && <PartyCentre key={`v${n}`} side="vendor" initialPanel={intent} onLeave={back} />}
        {tab === 'coa'             && <CoaTab />}
        {tab === 'classifications' && <ClassificationsTab />}
        {tab === 'transactions'    && <TransactionsTab key={`t${n}`} {...(intent === 'credit' || intent === 'writeoff' ? { screen: intent } : intent ? { initialFormType: intent } : {})} onClose={() => navigate('home')} />}
        {tab === 'gl'              && <GLTab key={`g${n}`} initial={intent} />}
        {tab === 'tb'              && <TBTab />}
        {tab === 'dimensions'      && <DimensionsTab />}
        {tab === 'assets'          && <FixedAssetsTab key={`a${n}`} initial={intent} />}
        {tab === 'banking'         && <BankingTab key={`bk${n}`} initial={intent} />}
        {tab === 'tax'             && <TaxTab key={`tx${n}`} />}
        {tab === 'withholding'     && <WithholdingTab key={`wt${n}`} />}
        {tab === 'recurring'       && <RecurringTab key={`rc${n}`} />}
      </div>
    </div>
  )
}
