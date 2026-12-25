// @ts-nocheck
'use client'

// Accounting module page: shows the section picked in the sidebar (listed under Accounting) or by a shortcut.
// Each section lives in its own file in this folder.
// Ported from the Laravel CRM's accountant/Accounting.jsx. Field names stay snake_case; accApi translates.

import { useCallback, useEffect, useState } from 'react'
import { P } from './shared'
import { useAccountingNav, goAccounting } from '@/lib/accountingNav'
import { CoaTab } from './ChartOfAccountsTab'
import { TransactionsTab } from './TransactionsTab'
import { PartyCentre } from './PartyCentre'
import { GLTab, VoucherView } from './GeneralLedgerTab'
import { TBTab } from './TrialBalanceTab'
import { ReportsTab } from './ReportsTab'
import { ClassificationsTab } from './ClassificationsTab'
import { DimensionsTab } from './DimensionsTab'
import { HomeTab } from './HomeTab'
import { FixedAssetsTab } from './FixedAssetsTab'
import { SettingsTab } from './SettingsTab'
import { AuditTab } from './AuditTab'
import { BankingTab } from './BankingTab'
import { TaxTab } from './TaxTab'
import { RecurringTab } from './papers'
import { ImportsTab } from './ImportsTab'
import { AccountingSearch } from './SearchBar'
import WhatsAppInboxPage from '@/components/inbox/WhatsAppInboxPage'

const LEDGERS = ['home', 'gl', 'tb', 'reports', 'audit']   // nothing is typed here, so they load again after an entry changes

export default function AccountingPage() {
  const { tab, intent, n, from } = useAccountingNav()
  // navigate(tabKey) or navigate(tabKey, formType)
  const navigate = useCallback((newTab, formType) => goAccounting(newTab, formType ?? null), [])
  // Back on a form a shortcut opened returns to that shortcut's page, not this section's list (user, 2026-12-18)
  const back = () => goAccounting(from?.tab ?? 'home', from?.intent ?? null)
  // An entry opened from the search bar. The screen under it is hidden, not closed, so what was being typed there is kept
  const [entry, setEntry] = useState(null), [changed, setChanged] = useState(0)
  useEffect(() => { setEntry(null) }, [n])

  return (
    <div className="min-h-screen" style={{ background: P.bg, '--hero-top': '-63px' /* 16 and the search bar's 47 */ }}>
      <AccountingSearch onEntry={setEntry} />
      {entry?.view && <VoucherView v={entry.view} onClose={() => setEntry(null)} />}
      {entry?.edit && (
        <div className="px-6 pt-4 pb-6">
          <TransactionsTab key={entry.edit.id} voucher={entry.edit} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); setChanged(x => x + 1) }} />
        </div>
      )}
      <div key={LEDGERS.includes(tab) ? changed : 0} className="px-6 pt-4 pb-6" style={{ display: entry?.edit ? 'none' : undefined }}>
        {tab === 'home'            && <HomeTab onNavigate={navigate} />}
        {tab === 'whatsapp'        && <WhatsAppInboxPage key={`w${n}`} embedded initialTab={intent} />}
        {tab === 'customers'       && <PartyCentre key={`c${n}`} side="customer" initialPanel={intent} changed={changed} onLeave={back} />}
        {tab === 'vendors'         && <PartyCentre key={`v${n}`} side="vendor" initialPanel={intent} changed={changed} onLeave={back} />}
        {tab === 'coa'             && <CoaTab />}
        {tab === 'classifications' && <ClassificationsTab />}
        {tab === 'transactions'    && <TransactionsTab key={`t${n}`} {...(intent === 'credit' || intent === 'writeoff' ? { screen: intent } : intent ? { initialFormType: intent } : {})} onClose={() => navigate('home')} />}
        {tab === 'gl'              && <GLTab key={`g${n}`} initial={intent} />}
        {tab === 'tb'              && <TBTab />}
        {tab === 'reports'         && <ReportsTab key={`r${n}`} initialReport={intent} />}
        {tab === 'dimensions'      && <DimensionsTab />}
        {tab === 'assets'          && <FixedAssetsTab key={`a${n}`} initial={intent} />}
        {tab === 'banking'         && <BankingTab key={`bk${n}`} initial={intent} />}
        {tab === 'tax'             && <TaxTab key={`tx${n}`} />}
        {tab === 'recurring'       && <RecurringTab key={`rc${n}`} />}
        {tab === 'imports'         && <ImportsTab key={`im${n}`} />}
        {tab === 'audit'           && <AuditTab key={`au${n}`} />}
        {tab === 'settings'        && <SettingsTab />}
      </div>
    </div>
  )
}
