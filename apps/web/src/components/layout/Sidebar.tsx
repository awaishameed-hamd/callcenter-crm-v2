'use client'

import { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Role, FRONTER } from '@crm/shared'
import { useAuth } from '@/contexts/AuthContext'
import api from '@/lib/api'
import { getSocket } from '@/lib/socket'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useAvatar } from '@/lib/avatar'
import { isHrManager, isAccountant, isFinalApprover, isSaleReviewer, roleLabel } from '@/lib/roles'
import { ACCOUNTING_SECTIONS, goAccounting, useAccountingNav } from '@/lib/accountingNav'

const C = {
  bg:        '#E8EAED',
  bgActive:  'rgba(242,172,24,0.26)',
  border:    '#E0DDD5',
  teal:      '#1E8496',
  tealDim:   'rgba(30,132,150,0.12)',
  navy:      '#132E57',
  slate:     '#5C5C5C',
  gray:      '#808080',
  iconMuted: '#9FA7B2',
  white:     '#FFFFFF',
}

const ICONS: Record<string, string> = {
  assets:      'm21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  settings:    'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  dashboard:   'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6',
  board:       'M6 20.25h12m-7.5-3v3m3-3v3m-10.125-3h17.25c.621 0 1.125-.504 1.125-1.125V4.875c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125Z',
  team:        'M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z',
  clients:     'M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21M3 3h12m-.75 4.5H21m-3.75 3.75h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008z',
  approvals:   'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  genApprovals: 'M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0118 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3l1.5 1.5 3-3.75',
  reports:     'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z',
  recLinks:    'M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244',
  mySales:     'M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z',
  performance: 'M7.5 14.25v2.25m3-4.5v4.5m3-6.75v6.75m3-9v9M6 20.25h12A2.25 2.25 0 0020.25 18V6A2.25 2.25 0 0018 3.75H6A2.25 2.25 0 003.75 6v12A2.25 2.25 0 006 20.25z',
  myAtt:       'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5',
  attReport:   'M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
  attApproval: 'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z',
  dailyAtt:    'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z',
  workingDays: 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5m-9-6h.008v.008H12v-.008zM12 15h.008v.008H12V15zm0 2.25h.008v.008H12v-.008zM9.75 15h.008v.008H9.75V15zm0 2.25h.008v.008H9.75v-.008zM7.5 15h.008v.008H7.5V15zm0 2.25h.008v.008H7.5v-.008zm6.75-4.5h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V15zm0 2.25h.008v.008h-.008v-.008zm2.25-4.5h.008v.008H16.5v-.008zm0 2.25h.008v.008H16.5V15z',
  myLeaves:    'M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0z',
  bank:        'M12 21v-8.25M15.75 21v-8.25M8.25 21v-8.25M3 9l9-6 9 6m-1.5 12V10.332A48.36 48.36 0 0 0 12 9.75c-2.551 0-5.056.2-7.5.582V21M3 21h18M12 6.75h.008v.008H12V6.75Z',
  tax:         'm9 14.25 6-6m4.5-3.493V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0c1.1.128 1.907 1.077 1.907 2.185ZM9.75 9h.008v.008H9.75V9Zm4.5 4.5h.008v.008h-.008V13.5Z',
  imports:     'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5',
  recurring:   'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99',
  payroll:     'M2.25 18.75a60.07 60.07 0 0115.8 2.1c.73.2 1.45-.34 1.45-1.1V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z',
  accounting:  'M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0118 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25',
  invoicing:   'm9 14.25 6-6m4.5-3.493V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0c1.1.128 1.907 1.077 1.907 2.185ZM9.75 9h.008v.008H9.75V9Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm4.125 4.5h.008v.008h-.008V13.5Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z',   // a receipt, apart from Payroll's banknotes (user, 2026-12-21)
  crm:         'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  messages:    'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z',
  interviews:  'M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 00.75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175a48.114 48.114 0 00-3.413-.387m4.5 8.006c-.194.165-.42.295-.673.38A23.978 23.978 0 0112 15.75c-2.648 0-5.195-.429-7.577-1.22a2.016 2.016 0 01-.673-.38m0 0A2.18 2.18 0 013 12.489V8.706c0-1.081.768-2.015 1.837-2.175a48.111 48.111 0 013.413-.387m7.5 0V5.25A2.25 2.25 0 0013.5 3h-3a2.25 2.25 0 00-2.25 2.25v.894m7.5 0a48.667 48.667 0 00-7.5 0M12 12.75h.008v.008H12v-.008z',
  profile:     'M17.982 18.725A7.488 7.488 0 0012 15.75a7.488 7.488 0 00-5.982 2.975m11.963 0a9 9 0 10-11.963 0m11.963 0A8.966 8.966 0 0112 21a8.966 8.966 0 01-5.982-2.275M15 9.75a3 3 0 11-6 0 3 3 0 016 0z',
  invoicesDue: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  ledgers:     'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  invDetails:  'M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 0 1 0 3.75H5.625a1.875 1.875 0 0 1 0-3.75Z',
  revenue:     'M2.25 18 9 11.25l4.306 4.306a11.95 11.95 0 0 1 5.814-5.518l2.74-1.22m0 0-5.94-2.281m5.94 2.28-2.28 5.941',
  waInbox:     'M9 3.75H6.912a2.25 2.25 0 00-2.15 1.588L2.35 13.177a2.25 2.25 0 00-.1.661V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18v-4.162c0-.224-.034-.447-.1-.661L19.24 5.338a2.25 2.25 0 00-2.15-1.588H15M2.25 13.5h3.86a2.25 2.25 0 012.012 1.244l.256.512a2.25 2.25 0 002.013 1.244h3.218a2.25 2.25 0 002.013-1.244l.256-.512a2.25 2.25 0 012.013-1.244h3.859M12 3v8.25m0 0l-3-3m3 3l3-3',
  logout:      'M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75',
}

interface NavItem { label: string; href: string; icon: string; key: string }

const it = (key: string, label: string, href: string, icon = key): NavItem => ({ key, label, href, icon })

function navFor(user: NonNullable<ReturnType<typeof useAuth>['user']>): NavItem[] {
  const b = `/${user.role.toLowerCase()}`
  switch (user.role) {
    case Role.ADMIN: return [
      it('dashboard', 'Sales', `${b}/dashboard`), it('board', 'Live Board', `${b}/live-board`),
      it('team', 'My Team', `${b}/users`),
      it('clients', 'Clients', `${b}/clients`),
      it('approvals', 'Sales Approval', `${b}/approvals`),
      it('genApprovals', 'General Approval', `${b}/approvals/general`),   // payroll now, more later (user, 2026-12-17)
      it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'team'), it('repLines', 'Line Wise', `${b}/reports/lines`, 'clients'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
      it('empPerf', 'Performance', `${b}/performance`, 'performance'),
      it('workingDays', 'Manage Working Days', `${b}/attendance/working-days`),
      it('attReport', 'Attendance Report', `${b}/attendance/report`),
      it('attApproval', 'Attendance Approval', `${b}/attendance/approval`),
      it('dailyAtt', 'Daily Attendance', `${b}/attendance/daily`),
      it('interviews', 'Interviews', `${b}/hr`),
      it('accounting', 'Accounting', `${b}/accounting`),   // WhatsApp Inbox lives under Accounting now (user, 2026-12-05)
      it('payroll', 'Payroll', `${b}/payroll`),
      it('invoicesDue', 'Invoices Due', `${b}/invoices-due`),
      it('ledgers', 'Clients Ledgers', `${b}/invoicing`),
      it('invDetails', 'Invoicing Details', `${b}/invoicing-details`),
      it('revenue', 'Revenue Report', `${b}/revenue-report`),
      it('messages', 'Chats', `${b}/messages`),
      it('profile', 'Profile', `${b}/profile`),
    ]
    case Role.DIRECTOR: return [
      it('dashboard', 'Sales', `${b}/dashboard`), it('board', 'Live Board', `${b}/live-board`),
      it('team', 'My Team', `${b}/users`),
      it('clients', 'Clients', `${b}/clients`),
      it('approvals', 'Sales Approval', `${b}/approvals`),
      it('genApprovals', 'General Approval', `${b}/approvals/general`),   // payroll now, more later (user, 2026-12-17)
      it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'team'), it('repLines', 'Line Wise', `${b}/reports/lines`, 'clients'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
      it('empPerf', 'Performance', `${b}/performance`, 'performance'),
      it('attReport', 'Attendance Report', `${b}/attendance/report`),
      it('attApproval', 'Attendance Approval', `${b}/attendance/approval`),
      it('dailyAtt', 'Daily Attendance', `${b}/attendance/daily`),
      it('interviews', 'Interviews', `${b}/hr`),
      it('accounting', 'Accounting', `${b}/accounting`),   // Directors have Accounting too, WhatsApp Inbox inside it (user, 2026-12-11)
      it('payroll', 'Payroll', `${b}/payroll`),
      it('invoicesDue', 'Invoices Due', `${b}/invoices-due`),
      it('ledgers', 'Clients Ledgers', `${b}/invoicing`),
      it('invDetails', 'Invoicing Details', `${b}/invoicing-details`),
      it('revenue', 'Revenue Report', `${b}/revenue-report`),
      it('messages', 'Chats', `${b}/messages`),
      it('profile', 'Profile', `${b}/profile`),
    ]
    case Role.MANAGER:
      if (isHrManager(user)) return [
        it('team', 'My Team', `${b}/team`),
        it('fines', 'Fines & Bonuses', `${b}/fines`, 'payroll'),   // bonuses and docks (user, 2026-12-22)
        it('empPerf', 'Performance', `${b}/performance`, 'performance'),
        it('interviews', 'Interviews', `${b}/hr`),
        it('workingDays', 'Manage Working Days', `${b}/attendance/working-days`),
        it('myAtt', 'My Attendance', `${b}/attendance`),
        it('myLeaves', 'Leave', `${b}/leaves`),
        it('attReport', 'Attendance Report', `${b}/attendance/report`),
        it('attApproval', 'Attendance Approval', `${b}/attendance/approval`),
        it('dailyAtt', 'Daily Attendance', `${b}/attendance/daily`),
        it('messages', 'Chats', `${b}/messages`),
        it('profile', 'Profile', `${b}/profile`),
      ]
      if (isAccountant(user)) return [
        it('dashboard', 'Sales', `${b}/dashboard`), it('board', 'Live Board', `${b}/live-board`),
        it('team', 'My Team', `${b}/team`),
        it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'team'), it('repDids', 'DID Wise', `${b}/reports/dids`, 'clients'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
        it('empPerf', 'Performance', `${b}/performance`, 'performance'),
        it('genApprovals', 'General Approval', `${b}/approvals/general`),   // fines and bonuses to book in Accounting (user, 2026-12-22)
        it('accounting', 'Accounting', `${b}/accounting`),
        it('payroll', 'Payroll', `${b}/payroll`),
        it('messages', 'Chats', `${b}/messages`),
        it('profile', 'Profile', `${b}/profile`),
      ]
      return [
        it('dashboard', 'Sales', `${b}/dashboard`), it('board', 'Live Board', `${b}/live-board`),
        it('team', 'My Team', `${b}/team`),
        it('approvals', 'Approvals', `${b}/approvals`),
        // Floor managers: bonuses, fines and docks; the QA manager: QA docks only (user, 2026-12-22)
        it('fines', user.managerType === 'QA Manager' ? 'QA Dock' : 'Fines & Bonuses', `${b}/fines`, 'payroll'),
        it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'team'), it('repDids', 'DID Wise', `${b}/reports/dids`, 'clients'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
        it('empPerf', 'Performance', `${b}/performance`, 'performance'),
        it('myAtt', 'My Attendance', `${b}/attendance`),
        it('myLeaves', 'Leave', `${b}/leaves`),
        // Attendance reports and approval are HR-only in the call center; Floor/QA managers approve agents' leaves.
        it('attApproval', 'Leave Approval', `${b}/attendance/approval`),
        it('messages', 'Chats', `${b}/messages`),
        it('profile', 'Profile', `${b}/profile`),
      ]
    // IT manager: marks attendance daily, nothing of sales, HR, accounts or the floor (user, 2026-12-14)
    case Role.IT: return [
      it('myAtt', 'My Attendance', `${b}/attendance`),
      it('messages', 'Chats', `${b}/messages`),
      it('profile', 'Profile', `${b}/profile`),
    ]
    default: return [
      it('dashboard', 'Dashboard', `${b}/dashboard`),
      // New Sale is the quick button above the nav (argroup's "+ New Task" spot)
      it('mySales', 'My Sales', `${b}/my-sales`),
      it('performance', 'Performance', `${b}/performance`),
      it('myAtt', 'My Attendance', `${b}/attendance`),
      it('myLeaves', 'Leave', `${b}/leaves`),
      it('messages', 'Chats', `${b}/messages`),
      it('profile', 'Profile', `${b}/profile`),
    ]
  }
}

const ATTENDANCE_KEYS = ['attApproval', 'myAtt', 'myLeaves', 'attReport', 'dailyAtt', 'workingDays']

// Items that sit under one heading on the sidebar and open in a flyout, in the order listed
// (Invoicing & Payments: Clients Ledgers on top, user 2026-11-16). The heading shows the badge named.
const GROUPS = [
  { id: 'dash', label: 'Dashboard', icon: 'dashboard', keys: ['dashboard', 'board'], badge: '' },   // Sales and Live Board under one heading (user, 2026-12-21)
  { id: 'approvals', label: 'Approvals', icon: 'approvals', keys: ['approvals', 'genApprovals'], badge: 'approvalsAll' },
  { id: 'salesReport', label: 'Sales Report', icon: 'reports', keys: ['reports', 'repAgents', 'repDids', 'repLines', 'recLinks', 'revenue'], badge: '' },
  { id: 'attendance', label: 'Attendance', icon: 'myAtt', keys: ATTENDANCE_KEYS, badge: 'attApproval' },
  { id: 'invoicing', label: 'Invoicing', icon: 'invoicing', keys: ['ledgers', 'invoicesDue', 'invDetails'], badge: 'invoicesDue' },
]
const groupOf = (key: string) => GROUPS.find(g => g.keys.includes(key))

// Icons for the Accounting flyout, borrowed from the nav set
const ACC_ICON: Record<string, string> = {
  home: 'dashboard', whatsapp: 'messages', customers: 'team', vendors: 'clients', transactions: 'invDetails', banking: 'bank', tax: 'tax', recurring: 'recurring', imports: 'imports', coa: 'ledgers',
  classifications: 'crm', gl: 'accounting', tb: 'approvals', reports: 'reports', dimensions: 'workingDays',
  assets: 'assets', audit: 'attReport', settings: 'settings',
}

function Badge({ n, active }: { n: number; active?: boolean }) {
  if (n <= 0) return null
  return (
    <span style={{
      minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
      background: active ? C.teal : '#E53935', color: '#fff',
      fontFamily: "'Aptos', sans-serif", letterSpacing: 0, fontSize: 10.5, fontWeight: 700, lineHeight: 1,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>{n > 99 ? '99+' : n}</span>
  )
}

function Icon({ d, active, size = 18 }: { d: string; active: boolean; size?: number }) {
  return (
    <svg width={size} height={size} fill="none" viewBox="0 0 24 24" strokeWidth={1.7} stroke={active ? C.teal : C.iconMuted} style={{ flexShrink: 0 }}>
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  )
}

interface SidebarProps { collapsed: boolean; onToggle: () => void; compact?: boolean }

export default function Sidebar({ collapsed, onToggle, compact = false }: SidebarProps) {
  const { user, logout } = useAuth()
  const pathname = usePathname()
  const router   = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)

  const { avatar, save: saveAvatar } = useAvatar()   // stored on the server (lib/avatar.ts)
  const accNav = useAccountingNav()

  // ── Group flyouts (Attendance, Invoicing & Payments) ──
  const triggerRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const panelRef   = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 })

  const openMenu = useCallback((id: string) => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null }
    const rect = triggerRefs.current[id]?.getBoundingClientRect()
    if (rect) setMenuPos({ top: rect.top, left: rect.right + 8 })
    setOpenGroup(id)
  }, [])
  const scheduleClose = useCallback(() => { closeTimer.current = setTimeout(() => setOpenGroup(null), 150) }, [])
  const cancelClose = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null }
  }, [])
  useEffect(() => { setOpenGroup(null) }, [pathname])

  // ── Notifications ──
  const [notifs, setNotifs] = useState<any[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [showNotifs, setShowNotifs] = useState(false)
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all')

  // The notifications open as a popup in the middle of the screen (user, 2026-12-14): Esc or a click outside closes it
  useEffect(() => {
    if (!showNotifs) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNotifs(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [showNotifs])

  useEffect(() => {
    if (!user) return
    api.get('/notifications').then(r => {
      const list = r.data?.data ?? r.data ?? []
      setNotifs(Array.isArray(list) ? list.slice(0, 20) : [])
      setUnreadCount(Array.isArray(list) ? list.filter((n: any) => !n.isRead).length : 0)
    }).catch(() => {})
    const sock = getSocket()
    const onNotif = (data: any) => {
      setUnreadCount(c => c + 1)
      setNotifs(prev => [{ id: Date.now().toString(), title: data.title ?? 'Notification', body: data.body ?? '', isRead: false, createdAt: new Date().toISOString() }, ...prev].slice(0, 20))
    }
    sock.on('notification', onNotif)
    return () => { sock.off('notification', onNotif) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const markAllReadOnOpen = () => {
    if (unreadCount === 0) return
    setNotifs(prev => prev.map(n => ({ ...n, isRead: true })))
    setUnreadCount(0)
    api.patch('/notifications/read-all').catch(() => {})
  }
  const deleteNotif = async (id: string) => {
    await api.delete(`/notifications/${id}`).catch(() => {})
    setNotifs(prev => {
      const target = prev.find(n => n.id === id)
      if (target && !target.isRead) setUnreadCount(c => Math.max(0, c - 1))
      return prev.filter(n => n.id !== id)
    })
  }
  const deleteAllNotifs = async () => {
    await api.delete('/notifications/all').catch(() => {})
    setNotifs([])
    setUnreadCount(0)
  }

  // ── Badges ──
  const [counts, setCounts] = useState({ attApproval: 0, messages: 0, approvals: 0, invoicesDue: 0, waInbox: 0, general: 0, fronted: 0 })
  const fetchCounts = useCallback(() => {
    if (!user) return
    // Approvals badge: the queue this user acts on (Manager Approval for QA/Floor managers,
    // Final Approval for directors and admins)
    // New Sale badge, for verifiers: fronters' calls waiting
    const fronted = user.role === Role.AGENT && user.agentType !== FRONTER
    const queue = isFinalApprover(user) ? 'APPROVED' : isSaleReviewer(user) ? 'PENDING' : fronted ? 'WITH_VERIFIER' : null
    if (queue) {
      api.get('/customers/counts').then(r => {
        const d = r.data?.data ?? r.data
        setCounts(c => ({ ...c, [fronted ? 'fronted' : 'approvals']: d?.[queue] ?? 0 }))
      }).catch(() => {})
    }
    // Invoices Due badge: clients whose billing period ended with sales still to invoice
    if (isFinalApprover(user)) {
      api.get('/invoices/due').then(r => {
        const d = r.data?.data ?? r.data
        setCounts(c => ({ ...c, invoicesDue: Array.isArray(d) ? d.length : 0 }))
      }).catch(() => {})
    }
    // General Approval badge: payroll months waiting for the director (user, 2026-12-17), and fines, bonuses and
    // docks waiting for approval or for the accountant to book them (user, 2026-12-22)
    if (isFinalApprover(user) || isAccountant(user)) {
      Promise.all([
        isFinalApprover(user) ? api.get('/payroll/history').then(r => r.data?.data ?? r.data).catch(() => []) : Promise.resolve([]),
        api.get('/payroll/desk/requests').then(r => r.data?.data ?? r.data).catch(() => []),
      ]).then(([runs, reqs]) => setCounts(c => ({ ...c,
        general: (Array.isArray(runs) ? runs.filter((x: any) => x.status === 'submitted').length : 0) + (Array.isArray(reqs) ? reqs.length : 0) })))
    }
    // WhatsApp Inbox badge: receipts and instructions waiting for review
    if (isFinalApprover(user) || isAccountant(user)) {
      api.get('/inbox/counts').then(r => {
        const d = r.data?.data ?? r.data
        setCounts(c => ({ ...c, waInbox: d?.review ?? 0 }))
      }).catch(() => {})
    }
    if (user.role !== Role.AGENT && user.role !== Role.IT && !isAccountant(user)) {
      api.get('/attendance/pending-count').then(r => {
        const d = r.data?.data ?? r.data
        setCounts(c => ({ ...c, attApproval: typeof d === 'number' ? d : (d?.count ?? 0) }))
      }).catch(() => {})
    }
    api.get('/chat/unread-count').then(r => {
      const d = r.data?.data ?? r.data
      setCounts(c => ({ ...c, messages: typeof d === 'number' ? d : (d?.count ?? 0) }))
    }).catch(() => {})
  }, [user])
  useEffect(() => { fetchCounts() }, [fetchCounts, pathname])
  useAutoRefresh(fetchCounts, { page: false, sales: true })

  const navItems = user ? navFor(user).filter(i => i.key !== 'myAtt' || user.attendanceApplicable !== false) : []
  const groupItems = (id: string) => {
    const g = GROUPS.find(x => x.id === id)
    return g ? navItems.filter(i => g.keys.includes(i.key)).sort((a, b) => g.keys.indexOf(a.key) - g.keys.indexOf(b.key)) : []
  }

  // A group's heading takes the place of its first item in the role's list
  type Entry = NavItem | { group: string }
  const entries: Entry[] = []
  const placed = new Set<string>()
  for (const item of navItems) {
    const g = groupOf(item.key)
    // A manager has Sales Approval alone: it stays a plain Approvals link; an agent's lone Dashboard the same
    if (g && ((g.id !== 'approvals' && g.id !== 'dash') || groupItems(g.id).length > 1)) {
      if (!placed.has(g.id)) { entries.push({ group: g.id }); placed.add(g.id) }
      continue
    }
    entries.push(item)
  }
  const accHref = navItems.find(i => i.key === 'accounting')?.href
  const flyoutItems = openGroup ? groupItems(openGroup) : []
  const flyoutGroup = GROUPS.find(g => g.id === openGroup)

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/')
  const exactActive = (item: NavItem) =>
    item.key === 'myAtt' || item.key === 'approvals' || item.key === 'reports' ? pathname === item.href : isActive(item.href)
  const itemBadge = (key: string) => key === 'attApproval' ? counts.attApproval : key === 'messages' ? counts.messages : key === 'approvals' ? counts.approvals : key === 'invoicesDue' ? counts.invoicesDue : key === 'waInbox' || key === 'accounting' ? counts.waInbox : key === 'genApprovals' ? counts.general : key === 'approvalsAll' ? counts.approvals + counts.general : 0

  useLayoutEffect(() => {
    if (!openGroup) return
    const trigger = triggerRefs.current[openGroup], panel = panelRef.current
    if (!trigger || !panel) return
    const margin = 8
    const t = trigger.getBoundingClientRect()
    const h = panel.offsetHeight, w = panel.offsetWidth
    let top = t.top
    if (h > window.innerHeight - t.top - margin && t.bottom - margin > window.innerHeight - t.top - margin) top = t.bottom - h
    top = Math.min(Math.max(top, margin), Math.max(margin, window.innerHeight - h - margin))
    let left = t.right + margin
    if (left + w > window.innerWidth - margin) left = t.left - w - margin
    left = Math.max(left, margin)
    setMenuPos(prev => (prev.top === top && prev.left === left ? prev : { top, left }))
  }, [openGroup, flyoutItems.length])

  function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) saveAvatar(file).catch(() => {})
    e.target.value = ''
  }

  async function handleLogout() {
    await logout()
    window.location.href = '/login'
  }

  // Labels stay on one line (user, 2026-12-04): long ones get a smaller font, and never wrap
  const oneLine = (text: string): React.CSSProperties => ({ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(text.length > 16 ? { fontSize: 14 } : {}) })

  const rowStyle = (active: boolean): React.CSSProperties => ({
    display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
    padding: compact ? '0.55rem 0.75rem' : '0.3rem 0.75rem', borderRadius: 8, marginBottom: 2,
    fontSize: 16, fontFamily: "'Rajdhani', sans-serif", fontWeight: 600, letterSpacing: '0.03em',
    textDecoration: 'none', transition: 'all .15s ease',
    background: active ? C.bgActive : 'transparent',
    color: active ? C.navy : C.slate,
  })

  return (
    <aside style={{
      display: 'flex', flexDirection: 'column', minHeight: '100vh', flexShrink: 0, overflow: 'hidden', background: C.bg,
      ...(compact
        ? { position: 'fixed' as const, top: 0, left: 0, bottom: 0, zIndex: 50, width: 256, transform: collapsed ? 'translateX(-100%)' : 'translateX(0)', transition: 'transform 0.2s', boxShadow: collapsed ? 'none' : '0 0 24px rgba(0,0,0,0.18)' }
        : { width: collapsed ? 0 : 256, transition: 'width 0.2s' }),
    }}>
      {/* Brand */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 52, padding: '0 12px', borderBottom: `1px solid ${C.border}`, flexShrink: 0, minWidth: 256 }}>
        <p style={{ margin: 0, fontFamily: "'Ethnocentric Rg', sans-serif", fontWeight: 300, fontSize: '1.15rem', color: C.navy, letterSpacing: '0.01em', whiteSpace: 'nowrap', lineHeight: 1 }}>
          META-VOICE
        </p>
      </div>

      {/* User badge */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 16px', borderBottom: `1px solid ${C.border}`, flexShrink: 0, minWidth: 256 }}>
        <input ref={fileRef} type="file" accept="image/*" onChange={handleAvatarChange} style={{ display: 'none' }} />
        <div onClick={() => fileRef.current?.click()} title="Change profile photo" style={{ position: 'relative', flexShrink: 0, cursor: 'pointer', width: 52, height: 52 }}>
          {avatar ? (
            <img src={avatar} alt="avatar" style={{ width: 52, height: 52, borderRadius: '50%', objectFit: 'cover', display: 'block' }} />
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', borderRadius: '50%', fontSize: 14, fontWeight: 700, textTransform: 'uppercase', background: C.teal, color: C.white }}>
              {user?.displayName?.charAt(0) ?? '?'}
            </div>
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 900, color: C.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.displayName}</p>
          <p style={{ margin: 0, fontSize: 14, color: C.slate, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{roleLabel(user)}</p>
        </div>
        <button onClick={onToggle} title="Hide sidebar"
          style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 6, border: 0, background: 'transparent', color: C.gray, cursor: 'pointer', transition: 'color .2s, background .2s' }}
          onMouseEnter={e => { e.currentTarget.style.color = C.navy; e.currentTarget.style.background = C.tealDim }}
          onMouseLeave={e => { e.currentTarget.style.color = C.gray; e.currentTarget.style.background = 'transparent' }}>
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        </button>
      </div>

      {/* New Sale quick button: agents are the only role that submits sales */}
      {user?.role === Role.AGENT && (
        <div style={{ padding: '8px 12px 4px', minWidth: 256, flexShrink: 0 }}>
          <button onClick={() => { router.push('/agent/new-sale'); if (compact && !collapsed) onToggle() }} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
            width: '100%', padding: '8px 14px', borderRadius: 10, border: 'none', cursor: 'pointer',
            background: '#7EC8D0',
            color: '#132E57', fontFamily: "'Ethnocentric Rg', sans-serif", fontSize: 14, fontWeight: 300,
            letterSpacing: '0.06em', boxShadow: 'none',
            transition: 'opacity .15s',
          }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.88')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            <svg width={15} height={15} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            New Sale
            <Badge n={counts.fronted} />
          </button>
        </div>
      )}

      {/* Navigation */}
      <nav style={{ flex: 1, overflowY: 'auto', padding: '8px 12px 16px', minWidth: 256 }}>
        {entries.map(entry => {
          if ('group' in entry) {
            const g = GROUPS.find(x => x.id === entry.group)!
            const active = groupItems(g.id).some(exactActive) || openGroup === g.id
            return (
              <div key={`group-${g.id}`} ref={el => { triggerRefs.current[g.id] = el }} onMouseEnter={() => openMenu(g.id)} onMouseLeave={scheduleClose}
                // Hover shows the flyout; a click opens its first item (user, 2026-12-04). Phones have no hover, so a tap opens the flyout there.
                onClick={() => { const first = groupItems(g.id)[0]; if (!compact && first) { setOpenGroup(null); router.push(first.href) } else openMenu(g.id) }} style={rowStyle(active)}>
                <Icon d={ICONS[g.icon] ?? ICONS.dashboard} active={active} />
                <span style={oneLine(g.label)}>{g.label}</span>
                <Badge n={itemBadge(g.badge)} active={false} />
              </div>
            )
          }
          const active = exactActive(entry)
          const accounting = entry.key === 'accounting'
          // Accounting opens its sections in a flyout, like the groups (they were a tab bar over the page)
          return (
            <div key={entry.href} ref={accounting ? el => { triggerRefs.current.accounting = el } : undefined}
              onMouseEnter={accounting ? () => openMenu('accounting') : undefined} onMouseLeave={accounting ? scheduleClose : undefined}>
              <Link href={entry.href} onClick={() => { if (accounting) goAccounting('home'); if (compact && !collapsed) onToggle() }} style={rowStyle(active || openGroup === entry.key)}
                onMouseEnter={e => { if (!active) { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.navy } }}
                onMouseLeave={e => { if (!active) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.slate } }}>
                <Icon d={ICONS[entry.icon] ?? ICONS.dashboard} active={active} />
                <span style={oneLine(entry.label)}>{entry.label}</span>
                <Badge n={itemBadge(entry.key)} active={active} />
              </Link>
            </div>
          )
        })}
      </nav>

      {/* Group flyout */}
      {flyoutGroup && flyoutItems.length > 0 && (
        <div ref={panelRef} onMouseEnter={cancelClose} onMouseLeave={scheduleClose}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, zIndex: 400, width: 220, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.14)', maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', overflowX: 'hidden' }}>
          <div style={{ padding: '8px 14px 6px', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.gray, fontFamily: "'Aptos', sans-serif" }}>{flyoutGroup.label}</div>
          {flyoutItems.map(item => {
            const active = exactActive(item)
            return (
              <Link key={item.href} href={item.href} onClick={() => { setOpenGroup(null); if (compact && !collapsed) onToggle() }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', textDecoration: 'none', fontSize: 14, fontFamily: "'Rajdhani', sans-serif", fontWeight: 600, letterSpacing: '0.02em', background: active ? C.bgActive : 'transparent', color: active ? C.navy : C.slate }}
                onMouseEnter={e => { if (!active) { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.navy } }}
                onMouseLeave={e => { if (!active) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.slate } }}>
                <Icon d={ICONS[item.icon] ?? ICONS.dashboard} active={active} size={16} />
                <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
                <Badge n={itemBadge(item.key)} active={active} />
              </Link>
            )
          })}
        </div>
      )}

      {/* Accounting flyout: its sections */}
      {openGroup === 'accounting' && accHref && (
        <div ref={panelRef} onMouseEnter={cancelClose} onMouseLeave={scheduleClose}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, zIndex: 400, width: 220, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.14)', maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', overflowX: 'hidden' }}>
          <div style={{ padding: '8px 14px 6px', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.gray, fontFamily: "'Aptos', sans-serif" }}>Accounting</div>
          {ACCOUNTING_SECTIONS.map(s => {
            const on = isActive(accHref) && accNav.tab === s.key
            return (
              <button key={s.key} onClick={() => { goAccounting(s.key); setOpenGroup(null); if (!isActive(accHref)) router.push(accHref); if (compact && !collapsed) onToggle() }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 14px', border: 0, cursor: 'pointer', textAlign: 'left', fontSize: 14, fontFamily: "'Rajdhani', sans-serif", fontWeight: 600, letterSpacing: '0.02em', background: on ? C.bgActive : 'transparent', color: on ? C.navy : C.slate }}
                onMouseEnter={e => { if (!on) { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.navy } }}
                onMouseLeave={e => { if (!on) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.slate } }}>
                <Icon d={ICONS[ACC_ICON[s.key]] ?? ICONS.accounting} active={on} size={16} />
                <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</span>
                {s.key === 'whatsapp' && <Badge n={counts.waInbox} active={on} />}
              </button>
            )
          })}
        </div>
      )}

      {/* Notifications */}
      <div style={{ position: 'relative', padding: '0 12px', minWidth: 256, flexShrink: 0 }}>
        {/* Portal: the sidebar slides with a transform on small screens, which would pin a fixed popup to it */}
        {showNotifs && createPortal(
          <div onMouseDown={() => setShowNotifs(false)}
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <div role="dialog" aria-label="Notifications" onMouseDown={e => e.stopPropagation()}
              style={{ width: '100%', maxWidth: 580, maxHeight: '80vh', background: '#fff', borderRadius: 16, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 30px 60px -20px rgba(19,46,87,0.45)', fontFamily: "'Aptos', sans-serif" }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px 12px', color: C.navy, flexShrink: 0 }}>
                <svg width={22} height={22} style={{ color: C.teal }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
                <span style={{ flex: 1, fontSize: 19, fontWeight: 800, letterSpacing: '0.02em' }}>Notifications</span>
                {/* Announcements: managers and above, never IT (user, 2026-12-23) */}
                {['ADMIN', 'DIRECTOR', 'MANAGER'].includes(String(user?.role)) && (
                  <button onClick={() => { setShowNotifs(false); router.push(`/${String(user!.role).toLowerCase()}/announce`) }}
                    style={{ padding: '5px 12px', borderRadius: 8, border: 0, background: C.teal, color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Send announcement</button>
                )}
                {notifs.length > 0 && (
                  <button onClick={deleteAllNotifs} style={{ padding: '5px 12px', borderRadius: 8, border: '1px solid #FECACA', background: '#fff', color: '#DC2626', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Delete all</button>
                )}
                <button onClick={() => setShowNotifs(false)} aria-label="Close" style={{ background: 'none', border: 0, color: C.slate, fontSize: 26, lineHeight: 1, cursor: 'pointer', padding: '0 2px' }}>×</button>
              </div>
              <div style={{ display: 'flex', gap: 8, padding: '0 20px 12px', flexShrink: 0, borderBottom: `1px solid ${C.border}` }}>
                {(['all', 'unread'] as const).map(f => {
                  const active = notifFilter === f
                  return (
                    <button key={f} onClick={() => setNotifFilter(f)}
                      style={{ border: 0, borderRadius: 14, padding: '5px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', background: active ? C.tealDim : '#F1F5F9', color: active ? C.teal : C.slate }}>
                      {f === 'all' ? 'All' : `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
                    </button>
                  )
                })}
              </div>
              <div style={{ overflowY: 'auto', flex: 1 }}>
                {(() => {
                  const filtered = notifFilter === 'unread' ? notifs.filter(n => !n.isRead) : notifs
                  if (filtered.length === 0) {
                    return <p style={{ margin: 0, padding: '36px 20px', fontSize: 14, color: C.gray, textAlign: 'center' }}>{notifFilter === 'unread' ? 'No unread notifications' : 'No notifications'}</p>
                  }
                  return filtered.map(n => (
                    <div key={n.id} style={{ position: 'relative', padding: '14px 48px 14px 20px', borderBottom: '1px solid #EEF2F6', background: n.isRead ? 'transparent' : '#EFF6FF', borderLeft: `4px solid ${n.isRead ? 'transparent' : C.teal}` }}>
                      <button onClick={e => { e.stopPropagation(); deleteNotif(n.id) }} title="Delete notification"
                        style={{ position: 'absolute', top: 12, right: 14, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: 6, background: 'transparent', color: C.gray, cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: 0 }}
                        onMouseEnter={e => { e.currentTarget.style.background = '#FEE2E2'; e.currentTarget.style.color = '#DC2626' }}
                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.gray }}>×</button>
                      <p style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: C.navy }}>{n.title}</p>
                      <p style={{ margin: '4px 0 0', fontSize: 14, color: C.slate, lineHeight: 1.55 }}>{n.body}</p>
                      <p style={{ margin: '6px 0 0', fontSize: 12, color: C.gray }}>
                        {new Date(n.createdAt).toLocaleString('en-PK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}
                      </p>
                    </div>
                  ))
                })()}
              </div>
            </div>
          </div>,
          document.body,
        )}
        <button onClick={() => { setShowNotifs(v => !v); markAllReadOnOpen() }} title="Notifications"
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '0.5rem 0.75rem', borderRadius: 8, border: 0, background: showNotifs ? C.tealDim : 'transparent', cursor: 'pointer', fontSize: 16, fontFamily: "'Rajdhani', sans-serif", fontWeight: 600, letterSpacing: '0.03em', color: showNotifs ? C.teal : C.slate, transition: 'background .15s, color .15s', position: 'relative' }}
          onMouseEnter={e => { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.teal }}
          onMouseLeave={e => { if (!showNotifs) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.slate } }}>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <svg width={18} height={18} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
            </svg>
            {unreadCount > 0 && (
              <span style={{ position: 'absolute', top: -4, right: -6, minWidth: 14, height: 14, borderRadius: 7, background: '#E53935', color: '#fff', fontSize: 9, fontWeight: 700, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' }}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </div>
          Notifications
        </button>
      </div>

      {/* Sign out */}
      <div style={{ padding: '4px 12px 16px', minWidth: 256 }}>
        <button onClick={handleLogout}
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '0.625rem 0.75rem', borderRadius: 8, border: 0, background: 'transparent', cursor: 'pointer', fontSize: 16, fontFamily: "'Rajdhani', sans-serif", fontWeight: 600, letterSpacing: '0.03em', color: C.slate, transition: 'background .15s, color .15s' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(214,40,40,0.1)'; e.currentTarget.style.color = '#D62828' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.slate }}>
          <svg width={18} height={18} fill="none" viewBox="0 0 24 24" strokeWidth={1.7} stroke="currentColor" style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d={ICONS.logout} /></svg>
          Sign Out
        </button>
      </div>
    </aside>
  )
}
