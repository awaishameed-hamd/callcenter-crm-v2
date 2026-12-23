'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { RequiredTwoStep } from '@/components/profile/TwoStep'
import Sidebar from './Sidebar'
import RefreshButton from './RefreshButton'
import InterviewReminder from '@/components/interviews/InterviewReminder'
import { useCompact } from '@/hooks/useMediaQuery'
import { useAuth } from '@/contexts/AuthContext'
import { useIdleLogout } from '@/hooks/useIdleLogout'
import { roleBase, roleHome, managerRedirect } from '@/lib/roles'
import { apiGet } from '@/lib/api'
import { paintSaleHead } from '@/lib/saleHead'

interface LayoutCtx { sidebarCollapsed: boolean; setSidebarCollapsed: (v: boolean) => void; canBack: boolean }
const LayoutContext = createContext<LayoutCtx>({ sidebarCollapsed: false, setSidebarCollapsed: () => {}, canBack: false })

// The pages visited in this tab, so a page knows whether Back has somewhere to go. Going back to the page
// before is read as Back and drops the last one. shortcut: browser Forward is counted as a new visit, fine for a Back button
const NAV_KEY = 'mv_nav'
function visit(path: string): string[] {
  let s: string[] = []
  try { s = JSON.parse(sessionStorage.getItem(NAV_KEY) ?? '[]') } catch { /* fresh */ }
  if (s[s.length - 2] === path) s.pop()
  else if (s[s.length - 1] !== path) s.push(path)
  s = s.slice(-30)
  try { sessionStorage.setItem(NAV_KEY, JSON.stringify(s)) } catch { /* ignore */ }
  return s
}
export const useLayout = () => useContext(LayoutContext)

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false)
  const compact  = useCompact()
  const pathname = usePathname()
  const router   = useRouter()
  const { user, isLoading } = useAuth()
  useIdleLogout()

  const [canBack, setCanBack] = useState(false)
  useEffect(() => { setCanBack(visit(pathname).length > 1) }, [pathname])
  useEffect(() => { setCollapsed(compact) }, [compact])
  useEffect(() => { if (user?.id) apiGet<{ color: string | null }>('/crm/sale-head-color').then(r => paintSaleHead(r.color)).catch(() => {}) }, [user?.id])

  // Pages are grouped by role prefix; anything outside the signed-in user's area goes back home.
  useEffect(() => {
    if (isLoading) return
    if (!user) { router.replace('/login'); return }
    if (!(pathname === roleBase(user) || pathname.startsWith(roleBase(user) + '/'))) { router.replace(roleHome(user)); return }
    const redirect = managerRedirect(user, pathname)
    if (redirect) router.replace(redirect)
  }, [user, isLoading, pathname, router])

  const drawerOpen = compact && !collapsed
  const allowed = !!user && pathname.startsWith(roleBase(user)) && !managerRedirect(user, pathname)

  return (
    <LayoutContext.Provider value={{ sidebarCollapsed: collapsed, setSidebarCollapsed: setCollapsed, canBack }}>
      <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: '#EDF0F3' }}>
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} compact={compact} />
        <RequiredTwoStep />

        {drawerOpen && (
          <div onClick={() => setCollapsed(true)} aria-hidden
            style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(19,46,87,0.45)' }} />
        )}

        {/* Gutter kept so a page growing a scrollbar (Journal Entry's taller form) does not narrow (user, 2026-12-09) */}
        <main style={{ flex: 1, overflowY: 'auto', overflowX: compact ? 'auto' : 'visible', position: 'relative', minWidth: 0, background: '#EDF0F3', scrollbarGutter: 'stable' }}>
          {collapsed && (
            <button onClick={() => setCollapsed(false)} title="Expand sidebar" aria-label="Open menu"
              style={{
                position: compact ? 'fixed' : 'absolute', top: 12, left: 12, zIndex: 30,
                width: compact ? 40 : 32, height: compact ? 40 : 32, borderRadius: 8,
                background: '#EDF0F3', border: '1px solid #E0DDD5', color: '#132E57',
                display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                transition: 'background .2s, color .2s', boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#1E8496'; e.currentTarget.style.color = '#fff' }}
              onMouseLeave={e => { e.currentTarget.style.background = '#EDF0F3'; e.currentTarget.style.color = '#132E57' }}>
              {compact ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
                  <line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              )}
            </button>
          )}
          {allowed ? children : null}
        </main>

        {/* Sits above every page, so one control refreshes whichever is showing. */}
        {allowed && <RefreshButton compact={compact} />}
        {/* HR desk: "interview in 30 minutes, call the candidate" */}
        {allowed && <InterviewReminder />}
      </div>
    </LayoutContext.Provider>
  )
}
