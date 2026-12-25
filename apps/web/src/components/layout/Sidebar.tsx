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
import { goAccounting, setAccountingMenu, useAccountingMenu, useAccountingNav } from '@/lib/accountingNav'

const C = {
  bg:        '#E8EAED',
  bgActive:  'rgba(242,172,24,0.26)',
  border:    '#E0DDD5',
  teal:      '#1E8496',
  tealDim:   'rgba(30,132,150,0.12)',
  navy:      '#132E57',
  slate:     '#5C5C5C',
  gray:      '#808080',
  ink:       '#1F2430',
  icon:      '#454B59',
  white:     '#FFFFFF',
}
const FONT = "'DM Sans', 'Aptos', sans-serif"

// Phosphor icons (phosphoricons.com, MIT), regular weight, filled shapes on a 256 grid (user, 2026-12-25)
const ICONS: Record<string, string> = {
  assets:         'M223.68,66.15,135.68,18h0a15.88,15.88,0,0,0-15.36,0l-88,48.17a16,16,0,0,0-8.32,14v95.64a16,16,0,0,0,8.32,14l88,48.17a15.88,15.88,0,0,0,15.36,0l88-48.17a16,16,0,0,0,8.32-14V80.18A16,16,0,0,0,223.68,66.15ZM128,32h0l80.34,44L128,120,47.66,76ZM40,90l80,43.78v85.79L40,175.82Zm96,129.57V133.82L216,90v85.78Z',   // cube
  settings:       'M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm109.94-52.79a8,8,0,0,0-3.89-5.4l-29.83-17-.12-33.62a8,8,0,0,0-2.83-6.08,111.91,111.91,0,0,0-36.72-20.67,8,8,0,0,0-6.46.59L128,41.85,97.88,25a8,8,0,0,0-6.47-.6A112.1,112.1,0,0,0,54.73,45.15a8,8,0,0,0-2.83,6.07l-.15,33.65-29.83,17a8,8,0,0,0-3.89,5.4,106.47,106.47,0,0,0,0,41.56,8,8,0,0,0,3.89,5.4l29.83,17,.12,33.62a8,8,0,0,0,2.83,6.08,111.91,111.91,0,0,0,36.72,20.67,8,8,0,0,0,6.46-.59L128,214.15,158.12,231a7.91,7.91,0,0,0,3.9,1,8.09,8.09,0,0,0,2.57-.42,112.1,112.1,0,0,0,36.68-20.73,8,8,0,0,0,2.83-6.07l.15-33.65,29.83-17a8,8,0,0,0,3.89-5.4A106.47,106.47,0,0,0,237.94,107.21Zm-15,34.91-28.57,16.25a8,8,0,0,0-3,3c-.58,1-1.19,2.06-1.81,3.06a7.94,7.94,0,0,0-1.22,4.21l-.15,32.25a95.89,95.89,0,0,1-25.37,14.3L134,199.13a8,8,0,0,0-3.91-1h-.19c-1.21,0-2.43,0-3.64,0a8.08,8.08,0,0,0-4.1,1l-28.84,16.1A96,96,0,0,1,67.88,201l-.11-32.2a8,8,0,0,0-1.22-4.22c-.62-1-1.23-2-1.8-3.06a8.09,8.09,0,0,0-3-3.06l-28.6-16.29a90.49,90.49,0,0,1,0-28.26L61.67,97.63a8,8,0,0,0,3-3c.58-1,1.19-2.06,1.81-3.06a7.94,7.94,0,0,0,1.22-4.21l.15-32.25a95.89,95.89,0,0,1,25.37-14.3L122,56.87a8,8,0,0,0,4.1,1c1.21,0,2.43,0,3.64,0a8.08,8.08,0,0,0,4.1-1l28.84-16.1A96,96,0,0,1,188.12,55l.11,32.2a8,8,0,0,0,1.22,4.22c.62,1,1.23,2,1.8,3.06a8.09,8.09,0,0,0,3,3.06l28.6,16.29A90.49,90.49,0,0,1,222.9,142.12Z',   // gear-six
  dashboard:      'M219.31,108.68l-80-80a16,16,0,0,0-22.62,0l-80,80A15.87,15.87,0,0,0,32,120v96a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V160h32v56a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V120A15.87,15.87,0,0,0,219.31,108.68ZM208,208H160V152a8,8,0,0,0-8-8H104a8,8,0,0,0-8,8v56H48V120l80-80,80,80Z',   // house
  board:          'M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Zm-48,48a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,224Zm-3.56-110.66-48-32A8,8,0,0,0,104,88v64a8,8,0,0,0,12.44,6.66l48-32a8,8,0,0,0,0-13.32ZM120,137.05V103l25.58,17Z',   // monitor-play
  team:           'M244.8,150.4a8,8,0,0,1-11.2-1.6A51.6,51.6,0,0,0,192,128a8,8,0,0,1-7.37-4.89,8,8,0,0,1,0-6.22A8,8,0,0,1,192,112a24,24,0,1,0-23.24-30,8,8,0,1,1-15.5-4A40,40,0,1,1,219,117.51a67.94,67.94,0,0,1,27.43,21.68A8,8,0,0,1,244.8,150.4ZM190.92,212a8,8,0,1,1-13.84,8,57,57,0,0,0-98.16,0,8,8,0,1,1-13.84-8,72.06,72.06,0,0,1,33.74-29.92,48,48,0,1,1,58.36,0A72.06,72.06,0,0,1,190.92,212ZM128,176a32,32,0,1,0-32-32A32,32,0,0,0,128,176ZM72,120a8,8,0,0,0-8-8A24,24,0,1,1,87.24,82a8,8,0,1,0,15.5-4A40,40,0,1,0,37,117.51,67.94,67.94,0,0,0,9.6,139.19a8,8,0,1,0,12.8,9.61A51.6,51.6,0,0,1,64,128,8,8,0,0,0,72,120Z',   // users-three
  clients:        'M240,208H224V96a16,16,0,0,0-16-16H144V32a16,16,0,0,0-24.88-13.32L39.12,72A16,16,0,0,0,32,85.34V208H16a8,8,0,0,0,0,16H240a8,8,0,0,0,0-16ZM208,96V208H144V96ZM48,85.34,128,32V208H48ZM112,112v16a8,8,0,0,1-16,0V112a8,8,0,1,1,16,0Zm-32,0v16a8,8,0,0,1-16,0V112a8,8,0,1,1,16,0Zm0,56v16a8,8,0,0,1-16,0V168a8,8,0,0,1,16,0Zm32,0v16a8,8,0,0,1-16,0V168a8,8,0,0,1,16,0Z',   // buildings
  approvals:      'M225.86,102.82c-3.77-3.94-7.67-8-9.14-11.57-1.36-3.27-1.44-8.69-1.52-13.94-.15-9.76-.31-20.82-8-28.51s-18.75-7.85-28.51-8c-5.25-.08-10.67-.16-13.94-1.52-3.56-1.47-7.63-5.37-11.57-9.14C146.28,23.51,138.44,16,128,16s-18.27,7.51-25.18,14.14c-3.94,3.77-8,7.67-11.57,9.14C88,40.64,82.56,40.72,77.31,40.8c-9.76.15-20.82.31-28.51,8S41,67.55,40.8,77.31c-.08,5.25-.16,10.67-1.52,13.94-1.47,3.56-5.37,7.63-9.14,11.57C23.51,109.72,16,117.56,16,128s7.51,18.27,14.14,25.18c3.77,3.94,7.67,8,9.14,11.57,1.36,3.27,1.44,8.69,1.52,13.94.15,9.76.31,20.82,8,28.51s18.75,7.85,28.51,8c5.25.08,10.67.16,13.94,1.52,3.56,1.47,7.63,5.37,11.57,9.14C109.72,232.49,117.56,240,128,240s18.27-7.51,25.18-14.14c3.94-3.77,8-7.67,11.57-9.14,3.27-1.36,8.69-1.44,13.94-1.52,9.76-.15,20.82-.31,28.51-8s7.85-18.75,8-28.51c.08-5.25.16-10.67,1.52-13.94,1.47-3.56,5.37-7.63,9.14-11.57C232.49,146.28,240,138.44,240,128S232.49,109.73,225.86,102.82Zm-11.55,39.29c-4.79,5-9.75,10.17-12.38,16.52-2.52,6.1-2.63,13.07-2.73,19.82-.1,7-.21,14.33-3.32,17.43s-10.39,3.22-17.43,3.32c-6.75.1-13.72.21-19.82,2.73-6.35,2.63-11.52,7.59-16.52,12.38S132,224,128,224s-9.15-4.92-14.11-9.69-10.17-9.75-16.52-12.38c-6.1-2.52-13.07-2.63-19.82-2.73-7-.1-14.33-.21-17.43-3.32s-3.22-10.39-3.32-17.43c-.1-6.75-.21-13.72-2.73-19.82-2.63-6.35-7.59-11.52-12.38-16.52S32,132,32,128s4.92-9.15,9.69-14.11,9.75-10.17,12.38-16.52c2.52-6.1,2.63-13.07,2.73-19.82.1-7,.21-14.33,3.32-17.43S70.51,56.9,77.55,56.8c6.75-.1,13.72-.21,19.82-2.73,6.35-2.63,11.52-7.59,16.52-12.38S124,32,128,32s9.15,4.92,14.11,9.69,10.17,9.75,16.52,12.38c6.1,2.52,13.07,2.63,19.82,2.73,7,.1,14.33.21,17.43,3.32s3.22,10.39,3.32,17.43c.1,6.75.21,13.72,2.73,19.82,2.63,6.35,7.59,11.52,12.38,16.52S224,124,224,128,219.08,137.15,214.31,142.11ZM173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34Z',   // seal-check
  genApprovals:   'M168,152a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,152Zm-8-40H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16Zm56-64V216a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V48A16,16,0,0,1,56,32H92.26a47.92,47.92,0,0,1,71.48,0H200A16,16,0,0,1,216,48ZM96,64h64a32,32,0,0,0-64,0ZM200,48H173.25A47.93,47.93,0,0,1,176,64v8a8,8,0,0,1-8,8H88a8,8,0,0,1-8-8V64a47.93,47.93,0,0,1,2.75-16H56V216H200Z',   // clipboard-text
  reports:        'M224,200h-8V40a8,8,0,0,0-8-8H152a8,8,0,0,0-8,8V80H96a8,8,0,0,0-8,8v40H48a8,8,0,0,0-8,8v64H32a8,8,0,0,0,0,16H224a8,8,0,0,0,0-16ZM160,48h40V200H160ZM104,96h40V200H104ZM56,144H88v56H56Z',   // chart-bar
  agents:         'M201.89,54.66A103.43,103.43,0,0,0,128.79,24H128A104,104,0,0,0,24,128v56a24,24,0,0,0,24,24H64a24,24,0,0,0,24-24V144a24,24,0,0,0-24-24H40.36A88.12,88.12,0,0,1,190.54,65.93,87.39,87.39,0,0,1,215.65,120H192a24,24,0,0,0-24,24v40a24,24,0,0,0,24,24h24a24,24,0,0,1-24,24H136a8,8,0,0,0,0,16h56a40,40,0,0,0,40-40V128A103.41,103.41,0,0,0,201.89,54.66ZM64,136a8,8,0,0,1,8,8v40a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V136Zm128,56a8,8,0,0,1-8-8V144a8,8,0,0,1,8-8h24v56Z',   // headset
  lines:          'M214.36,166.46l-47.1-21.11-.12-.06a16,16,0,0,0-15.18,1.4,8.12,8.12,0,0,0-.75.56L126.87,168c-15.42-7.49-31.34-23.29-38.83-38.51l20.78-24.71c.2-.25.39-.5.57-.77a16,16,0,0,0,1.32-15.06.61.61,0,0,1,0-.12L89.54,41.64a16,16,0,0,0-16.62-9.52A56.26,56.26,0,0,0,24,88c0,79.4,64.6,144,144,144a56.26,56.26,0,0,0,55.88-48.92A16,16,0,0,0,214.36,166.46ZM168,216A128.14,128.14,0,0,1,40,88,40.2,40.2,0,0,1,74.87,48a.61.61,0,0,0,0,.12l21,47L75.2,119.86a6.13,6.13,0,0,0-.57.77,16,16,0,0,0-1,15.7c9.06,18.53,27.73,37.06,46.46,46.11a16,16,0,0,0,15.75-1.14,6.92,6.92,0,0,0,.74-.57L160.89,160l47,21.06h0s.08,0,.11,0A40.21,40.21,0,0,1,168,216ZM136,64a8,8,0,0,1,8-8h64a8,8,0,0,1,0,16H144A8,8,0,0,1,136,64Zm0,40a8,8,0,0,1,8-8h64a8,8,0,0,1,0,16H144A8,8,0,0,1,136,104Z',   // phone-list
  recLinks:       'M165.66,90.34a8,8,0,0,1,0,11.32l-64,64a8,8,0,0,1-11.32-11.32l64-64A8,8,0,0,1,165.66,90.34ZM215.6,40.4a56,56,0,0,0-79.2,0L106.34,70.45a8,8,0,0,0,11.32,11.32l30.06-30a40,40,0,0,1,56.57,56.56l-30.07,30.06a8,8,0,0,0,11.31,11.32L215.6,119.6a56,56,0,0,0,0-79.2ZM138.34,174.22l-30.06,30.06a40,40,0,1,1-56.56-56.57l30.05-30.05a8,8,0,0,0-11.32-11.32L40.4,136.4a56,56,0,0,0,79.2,79.2l30.06-30.07a8,8,0,0,0-11.32-11.31Z',   // link-simple
  mySales:        'M254.3,107.91,228.78,56.85a16,16,0,0,0-21.47-7.15L182.44,62.13,130.05,48.27a8.14,8.14,0,0,0-4.1,0L73.56,62.13,48.69,49.7a16,16,0,0,0-21.47,7.15L1.7,107.9a16,16,0,0,0,7.15,21.47l27,13.51,55.49,39.63a8.06,8.06,0,0,0,2.71,1.25l64,16a8,8,0,0,0,7.6-2.1l55.07-55.08,26.42-13.21a16,16,0,0,0,7.15-21.46Zm-54.89,33.37L165,113.72a8,8,0,0,0-10.68.61C136.51,132.27,116.66,130,104,122L147.24,80h31.81l27.21,54.41ZM41.53,64,62,74.22,36.43,125.27,16,115.06Zm116,119.13L99.42,168.61l-49.2-35.14,28-56L128,64.28l9.8,2.59-45,43.68-.08.09a16,16,0,0,0,2.72,24.81c20.56,13.13,45.37,11,64.91-5L188,152.66Zm62-57.87-25.52-51L214.47,64,240,115.06Zm-87.75,92.67a8,8,0,0,1-7.75,6.06,8.13,8.13,0,0,1-1.95-.24L80.41,213.33a7.89,7.89,0,0,1-2.71-1.25L51.35,193.26a8,8,0,0,1,9.3-13l25.11,17.94L126,208.24A8,8,0,0,1,131.82,217.94Z',   // handshake
  performance:    'M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V48a8,8,0,0,1,16,0V156.69l50.34-50.35a8,8,0,0,1,11.32,0L128,132.69,180.69,80H160a8,8,0,0,1,0-16h40a8,8,0,0,1,8,8v40a8,8,0,0,1-16,0V91.31l-58.34,58.35a8,8,0,0,1-11.32,0L96,123.31l-56,56V200H224A8,8,0,0,1,232,208Z',   // chart-line-up
  myAtt:          'M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Zm-38.34-85.66a8,8,0,0,1,0,11.32l-48,48a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L116,164.69l42.34-42.35A8,8,0,0,1,169.66,122.34Z',   // calendar-check
  attReport:      'M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z',   // file-text
  attApproval:    'M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z',   // shield-check
  dailyAtt:       'M144,157.68a68,68,0,1,0-71.9,0c-20.65,6.76-39.23,19.39-54.17,37.17a8,8,0,0,0,12.25,10.3C50.25,181.19,77.91,168,108,168s57.75,13.19,77.87,37.15a8,8,0,0,0,12.25-10.3C183.18,177.07,164.6,164.44,144,157.68ZM56,100a52,52,0,1,1,52,52A52.06,52.06,0,0,1,56,100Zm197.66,33.66-32,32a8,8,0,0,1-11.32,0l-16-16a8,8,0,0,1,11.32-11.32L216,148.69l26.34-26.35a8,8,0,0,1,11.32,11.32Z',   // user-check
  workingDays:    'M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Zm-68-76a12,12,0,1,1-12-12A12,12,0,0,1,140,132Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,132ZM96,172a12,12,0,1,1-12-12A12,12,0,0,1,96,172Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,140,172Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,172Z',   // calendar-dots
  myLeaves:       'M240,152H199.55a73.54,73.54,0,0,0,.45-8,72,72,0,0,0-144,0,73.54,73.54,0,0,0,.45,8H16a8,8,0,0,0,0,16H240a8,8,0,0,0,0-16ZM72,144a56,56,0,1,1,111.41,8H72.59A56.13,56.13,0,0,1,72,144Zm144,56a8,8,0,0,1-8,8H48a8,8,0,0,1,0-16H208A8,8,0,0,1,216,200ZM72.84,43.58a8,8,0,0,1,14.32-7.16l8,16a8,8,0,0,1-14.32,7.16Zm-56,48.84a8,8,0,0,1,10.74-3.57l16,8a8,8,0,0,1-7.16,14.31l-16-8A8,8,0,0,1,16.84,92.42Zm192,15.16a8,8,0,0,1,3.58-10.73l16-8a8,8,0,1,1,7.16,14.31l-16,8a8,8,0,0,1-10.74-3.58Zm-48-55.16,8-16a8,8,0,0,1,14.32,7.16l-8,16a8,8,0,1,1-14.32-7.16Z',   // sun-horizon
  bank:           'M24,104H48v64H32a8,8,0,0,0,0,16H224a8,8,0,0,0,0-16H208V104h24a8,8,0,0,0,4.19-14.81l-104-64a8,8,0,0,0-8.38,0l-104,64A8,8,0,0,0,24,104Zm40,0H96v64H64Zm80,0v64H112V104Zm48,64H160V104h32ZM128,41.39,203.74,88H52.26ZM248,208a8,8,0,0,1-8,8H16a8,8,0,0,1,0-16H240A8,8,0,0,1,248,208Z',   // bank
  tax:            'M205.66,61.64l-144,144a8,8,0,0,1-11.32-11.32l144-144a8,8,0,0,1,11.32,11.31ZM50.54,101.44a36,36,0,0,1,50.92-50.91h0a36,36,0,0,1-50.92,50.91ZM56,76A20,20,0,1,0,90.14,61.84h0A20,20,0,0,0,56,76ZM216,180a36,36,0,1,1-10.54-25.46h0A35.76,35.76,0,0,1,216,180Zm-16,0a20,20,0,1,0-5.86,14.14A19.87,19.87,0,0,0,200,180Z',   // percent
  imports:        'M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z',   // upload-simple
  recurring:      'M224,48V96a8,8,0,0,1-8,8H168a8,8,0,0,1,0-16h28.69L182.06,73.37a79.56,79.56,0,0,0-56.13-23.43h-.45A79.52,79.52,0,0,0,69.59,72.71,8,8,0,0,1,58.41,61.27a96,96,0,0,1,135,.79L208,76.69V48a8,8,0,0,1,16,0ZM186.41,183.29a80,80,0,0,1-112.47-.66L59.31,168H88a8,8,0,0,0,0-16H40a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V179.31l14.63,14.63A95.43,95.43,0,0,0,130,222.06h.53a95.36,95.36,0,0,0,67.07-27.33,8,8,0,0,0-11.18-11.44Z',   // arrows-clockwise
  payroll:        'M244.24,60a8,8,0,0,0-7.75-.4c-42.93,21-73.59,11.16-106,.78-34-10.89-69.25-22.14-117.95,1.64A8,8,0,0,0,8,69.24V189.17a8,8,0,0,0,11.51,7.19c42.93-21,73.59-11.16,106.05-.78,19.24,6.15,38.84,12.42,61,12.42,17.09,0,35.73-3.72,56.91-14.06a8,8,0,0,0,4.49-7.18V66.83A8,8,0,0,0,244.24,60ZM232,181.67c-40.6,18.17-70.25,8.69-101.56-1.32-19.24-6.15-38.84-12.42-61-12.42a122,122,0,0,0-45.4,9V74.33c40.6-18.17,70.25-8.69,101.56,1.32S189.14,96,232,79.09ZM128,96a32,32,0,1,0,32,32A32,32,0,0,0,128,96Zm0,48a16,16,0,1,1,16-16A16,16,0,0,1,128,144ZM56,96v48a8,8,0,0,1-16,0V96a8,8,0,1,1,16,0Zm144,64V112a8,8,0,1,1,16,0v48a8,8,0,1,1-16,0Z',   // money-wavy
  fines:          'M184,89.57V84c0-25.08-37.83-44-88-44S8,58.92,8,84v40c0,20.89,26.25,37.49,64,42.46V172c0,25.08,37.83,44,88,44s88-18.92,88-44V132C248,111.3,222.58,94.68,184,89.57ZM232,132c0,13.22-30.79,28-72,28-3.73,0-7.43-.13-11.08-.37C170.49,151.77,184,139,184,124V105.74C213.87,110.19,232,122.27,232,132ZM72,150.25V126.46A183.74,183.74,0,0,0,96,128a183.74,183.74,0,0,0,24-1.54v23.79A163,163,0,0,1,96,152,163,163,0,0,1,72,150.25Zm96-40.32V124c0,8.39-12.41,17.4-32,22.87V123.5C148.91,120.37,159.84,115.71,168,109.93ZM96,56c41.21,0,72,14.78,72,28s-30.79,28-72,28S24,97.22,24,84,54.79,56,96,56ZM24,124V109.93c8.16,5.78,19.09,10.44,32,13.57v23.37C36.41,141.4,24,132.39,24,124Zm64,48v-4.17c2.63.1,5.29.17,8,.17,3.88,0,7.67-.13,11.39-.35A121.92,121.92,0,0,0,120,171.41v23.46C100.41,189.4,88,180.39,88,172Zm48,26.25V174.4a179.48,179.48,0,0,0,24,1.6,183.74,183.74,0,0,0,24-1.54v23.79a165.45,165.45,0,0,1-48,0Zm64-3.38V171.5c12.91-3.13,23.84-7.79,32-13.57V172C232,180.39,219.59,189.4,200,194.87Z',   // coins
  accounting:     'M80,120h96a8,8,0,0,0,8-8V64a8,8,0,0,0-8-8H80a8,8,0,0,0-8,8v48A8,8,0,0,0,80,120Zm8-48h80v32H88ZM200,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V40A16,16,0,0,0,200,24Zm0,192H56V40H200ZM100,148a12,12,0,1,1-12-12A12,12,0,0,1,100,148Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,140,148Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,180,148Zm-80,40a12,12,0,1,1-12-12A12,12,0,0,1,100,188Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,140,188Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,180,188Z',   // calculator
  invoicing:      'M28,128a8,8,0,0,1,0-16H56a8,8,0,0,0,0-16H40a24,24,0,0,1,0-48,8,8,0,0,1,16,0h8a8,8,0,0,1,0,16H40a8,8,0,0,0,0,16H56a24,24,0,0,1,0,48,8,8,0,0,1-16,0ZM232,56V192a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V152a8,8,0,0,1,16,0v40H160V160H80a8,8,0,0,1,0-16h80V112H104a8,8,0,0,1,0-16H216V64H96a8,8,0,0,1,0-16H224A8,8,0,0,1,232,56Zm-56,88h40V112H176Zm40,48V160H176v32Z',   // invoice
  messages:       'M232.07,186.76a80,80,0,0,0-62.5-114.17A80,80,0,1,0,23.93,138.76l-7.27,24.71a16,16,0,0,0,19.87,19.87l24.71-7.27a80.39,80.39,0,0,0,25.18,7.35,80,80,0,0,0,108.34,40.65l24.71,7.27a16,16,0,0,0,19.87-19.86ZM62,159.5a8.28,8.28,0,0,0-2.26.32L32,168l8.17-27.76a8,8,0,0,0-.63-6,64,64,0,1,1,26.26,26.26A8,8,0,0,0,62,159.5Zm153.79,28.73L224,216l-27.76-8.17a8,8,0,0,0-6,.63,64.05,64.05,0,0,1-85.87-24.88A79.93,79.93,0,0,0,174.7,89.71a64,64,0,0,1,41.75,92.48A8,8,0,0,0,215.82,188.23Z',   // chats-circle
  whatsapp:       'M187.58,144.84l-32-16a8,8,0,0,0-8,.5l-14.69,9.8a40.55,40.55,0,0,1-16-16l9.8-14.69a8,8,0,0,0,.5-8l-16-32A8,8,0,0,0,104,64a40,40,0,0,0-40,40,88.1,88.1,0,0,0,88,88,40,40,0,0,0,40-40A8,8,0,0,0,187.58,144.84ZM152,176a72.08,72.08,0,0,1-72-72A24,24,0,0,1,99.29,80.46l11.48,23L101,118a8,8,0,0,0-.73,7.51,56.47,56.47,0,0,0,30.15,30.15A8,8,0,0,0,138,155l14.61-9.74,23,11.48A24,24,0,0,1,152,176ZM128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z',   // whatsapp-logo
  interviews:     'M216,56H176V48a24,24,0,0,0-24-24H104A24,24,0,0,0,80,48v8H40A16,16,0,0,0,24,72V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V72A16,16,0,0,0,216,56ZM96,48a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96ZM216,72v41.61A184,184,0,0,1,128,136a184.07,184.07,0,0,1-88-22.38V72Zm0,128H40V131.64A200.19,200.19,0,0,0,128,152a200.25,200.25,0,0,0,88-20.37V200ZM104,112a8,8,0,0,1,8-8h32a8,8,0,0,1,0,16H112A8,8,0,0,1,104,112Z',   // briefcase
  profile:        'M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24ZM74.08,197.5a64,64,0,0,1,107.84,0,87.83,87.83,0,0,1-107.84,0ZM96,120a32,32,0,1,1,32,32A32,32,0,0,1,96,120Zm97.76,66.41a79.66,79.66,0,0,0-36.06-28.75,48,48,0,1,0-59.4,0,79.66,79.66,0,0,0-36.06,28.75,88,88,0,1,1,131.52,0Z',   // user-circle
  invoicesDue:    'M232,136.66A104.12,104.12,0,1,1,119.34,24,8,8,0,0,1,120.66,40,88.12,88.12,0,1,0,216,135.34,8,8,0,0,1,232,136.66ZM120,72v56a8,8,0,0,0,8,8h56a8,8,0,0,0,0-16H136V72a8,8,0,0,0-16,0Zm40-24a12,12,0,1,0-12-12A12,12,0,0,0,160,48Zm36,24a12,12,0,1,0-12-12A12,12,0,0,0,196,72Zm24,36a12,12,0,1,0-12-12A12,12,0,0,0,220,108Z',   // clock-countdown
  ledgers:        'M184,112a8,8,0,0,1-8,8H112a8,8,0,0,1,0-16h64A8,8,0,0,1,184,112Zm-8,24H112a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16Zm48-88V208a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32H208A16,16,0,0,1,224,48ZM48,208H72V48H48Zm160,0V48H88V208H208Z',   // notebook
  invDetails:     'M32,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H40A8,8,0,0,1,32,64Zm8,72h72a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16Zm88,48H40a8,8,0,0,0,0,16h88a8,8,0,0,0,0-16Zm109.66,13.66a8,8,0,0,1-11.32,0L206,177.36A40,40,0,1,1,217.36,166l20.3,20.3A8,8,0,0,1,237.66,197.66ZM184,168a24,24,0,1,0-24-24A24,24,0,0,0,184,168Z',   // list-magnifying-glass
  revenue:        'M240,56v64a8,8,0,0,1-16,0V75.31l-82.34,82.35a8,8,0,0,1-11.32,0L96,123.31,29.66,189.66a8,8,0,0,1-11.32-11.32l72-72a8,8,0,0,1,11.32,0L136,140.69,212.69,64H168a8,8,0,0,1,0-16h64A8,8,0,0,1,240,56Z',   // trend-up
  vendors:        'M232,96a7.89,7.89,0,0,0-.3-2.2L217.35,43.6A16.07,16.07,0,0,0,202,32H54A16.07,16.07,0,0,0,38.65,43.6L24.31,93.8A7.89,7.89,0,0,0,24,96h0v16a40,40,0,0,0,16,32v72a8,8,0,0,0,8,8H208a8,8,0,0,0,8-8V144a40,40,0,0,0,16-32V96ZM54,48H202l11.42,40H42.61Zm50,56h48v8a24,24,0,0,1-48,0Zm-16,0v8a24,24,0,0,1-35.12,21.26,7.88,7.88,0,0,0-1.82-1.06A24,24,0,0,1,40,112v-8ZM200,208H56V151.2a40.57,40.57,0,0,0,8,.8,40,40,0,0,0,32-16,40,40,0,0,0,64,0,40,40,0,0,0,32,16,40.57,40.57,0,0,0,8-.8Zm4.93-75.8a8.08,8.08,0,0,0-1.8,1.05A24,24,0,0,1,168,112v-8h48v8A24,24,0,0,1,204.93,132.2Z',   // storefront
  transactions:   'M213.66,181.66l-32,32a8,8,0,0,1-11.32-11.32L188.69,184H48a8,8,0,0,1,0-16H188.69l-18.35-18.34a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,213.66,181.66Zm-139.32-64a8,8,0,0,0,11.32-11.32L67.31,88H208a8,8,0,0,0,0-16H67.31L85.66,53.66A8,8,0,0,0,74.34,42.34l-32,32a8,8,0,0,0,0,11.32Z',   // arrows-left-right
  coa:            'M224,128a8,8,0,0,1-8,8H104a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM104,72H216a8,8,0,0,0,0-16H104a8,8,0,0,0,0,16ZM216,184H104a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16ZM43.58,55.16,48,52.94V104a8,8,0,0,0,16,0V40a8,8,0,0,0-11.58-7.16l-16,8a8,8,0,0,0,7.16,14.32ZM79.77,156.72a23.73,23.73,0,0,0-9.6-15.95,24.86,24.86,0,0,0-34.11,4.7,23.63,23.63,0,0,0-3.57,6.46,8,8,0,1,0,15,5.47,7.84,7.84,0,0,1,1.18-2.13,8.76,8.76,0,0,1,12-1.59A7.91,7.91,0,0,1,63.93,159a7.64,7.64,0,0,1-1.57,5.78,1,1,0,0,0-.08.11L33.59,203.21A8,8,0,0,0,40,216H72a8,8,0,0,0,0-16H56l19.08-25.53A23.47,23.47,0,0,0,79.77,156.72Z',   // list-numbers
  classifications:'M243.31,136,144,36.69A15.86,15.86,0,0,0,132.69,32H40a8,8,0,0,0-8,8v92.69A15.86,15.86,0,0,0,36.69,144L136,243.31a16,16,0,0,0,22.63,0l84.68-84.68a16,16,0,0,0,0-22.63Zm-96,96L48,132.69V48h84.69L232,147.31ZM96,84A12,12,0,1,1,84,72,12,12,0,0,1,96,84Z',   // tag
  gl:             'M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64ZM160,88h40a8,8,0,0,1,0,16H160a8,8,0,0,1,0-16Zm48,40a8,8,0,0,1-8,8H160a8,8,0,0,1,0-16h40A8,8,0,0,1,208,128Zm0,32a8,8,0,0,1-8,8H160a8,8,0,0,1,0-16h40A8,8,0,0,1,208,160Z',   // book-open-text
  tb:             'M239.43,133l-32-80h0a8,8,0,0,0-9.16-4.84L136,62V40a8,8,0,0,0-16,0V65.58L54.26,80.19A8,8,0,0,0,48.57,85h0v.06L16.57,165a7.92,7.92,0,0,0-.57,3c0,23.31,24.54,32,40,32s40-8.69,40-32a7.92,7.92,0,0,0-.57-3L66.92,93.77,120,82V208H104a8,8,0,0,0,0,16h48a8,8,0,0,0,0-16H136V78.42L187,67.1,160.57,133a7.92,7.92,0,0,0-.57,3c0,23.31,24.54,32,40,32s40-8.69,40-32A7.92,7.92,0,0,0,239.43,133ZM56,184c-7.53,0-22.76-3.61-23.93-14.64L56,109.54l23.93,59.82C78.76,180.39,63.53,184,56,184Zm144-32c-7.53,0-22.76-3.61-23.93-14.64L200,77.54l23.93,59.82C222.76,148.39,207.53,152,200,152Z',   // scales
  dimensions:     'M128,64a40,40,0,1,0,40,40A40,40,0,0,0,128,64Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,128Zm0-112a88.1,88.1,0,0,0-88,88c0,31.4,14.51,64.68,42,96.25a254.19,254.19,0,0,0,41.45,38.3,8,8,0,0,0,9.18,0A254.19,254.19,0,0,0,174,200.25c27.45-31.57,42-64.85,42-96.25A88.1,88.1,0,0,0,128,16Zm0,206c-16.53-13-72-60.75-72-118a72,72,0,0,1,144,0C200,161.23,144.53,209,128,222Z',   // map-pin
  audit:          'M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z',   // clock-counter-clockwise
  bell:           'M221.8,175.94C216.25,166.38,208,139.33,208,104a80,80,0,1,0-160,0c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.81a40,40,0,0,0,78.38,0H208a16,16,0,0,0,13.8-24.06ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a64,64,0,1,1,128,0c0,36.05,8.28,66.73,16,80Z',   // bell
  logout:         'M120,216a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V40a8,8,0,0,1,8-8h64a8,8,0,0,1,0,16H56V208h56A8,8,0,0,1,120,216Zm109.66-93.66-40-40a8,8,0,0,0-11.32,11.32L204.69,120H112a8,8,0,0,0,0,16h92.69l-26.35,26.34a8,8,0,0,0,11.32,11.32l40-40A8,8,0,0,0,229.66,122.34Z',   // sign-out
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
      it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'agents'), it('repLines', 'Line Wise', `${b}/reports/lines`, 'lines'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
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
      it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'agents'), it('repLines', 'Line Wise', `${b}/reports/lines`, 'lines'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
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
        it('fines', 'Fines & Bonuses', `${b}/fines`),   // bonuses and docks (user, 2026-12-22)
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
        it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'agents'), it('repDids', 'DID Wise', `${b}/reports/dids`, 'lines'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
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
        it('fines', user.managerType === 'QA Manager' ? 'QA Dock' : 'Fines & Bonuses', `${b}/fines`),
        it('reports', 'General Report', `${b}/reports`), it('repAgents', 'Agent Wise', `${b}/reports/agents`, 'agents'), it('repDids', 'DID Wise', `${b}/reports/dids`, 'lines'), it('recLinks', 'Recording Links', `${b}/reports/recordings`),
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

// Accounting flyout sections whose icon goes by another name than their own key
const ACC_ICON: Record<string, string> = { home: 'dashboard', customers: 'team', banking: 'bank' }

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

/** An active item's icon is drawn bolder: the same shape with an outline. */
function Icon({ d, active, size = 21, color = active ? C.teal : C.icon }: { d: string; active?: boolean; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" fill={color} stroke={color} strokeWidth={active ? 7 : 0} style={{ flexShrink: 0 }} aria-hidden>
      <path d={d} />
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
  const accNav = useAccountingNav(), accMenu = useAccountingMenu()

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
  useEffect(() => { if (accHref) api.get('/accounting/settings').then(r => setAccountingMenu(r.data?.data ?? r.data)).catch(() => {}) }, [accHref])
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

  // Labels stay on one line (user, 2026-12-04)
  const oneLine: React.CSSProperties = { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

  const rowStyle = (active: boolean): React.CSSProperties => ({
    display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer',
    padding: compact ? '0.55rem 0.75rem' : '0.36rem 0.75rem', borderRadius: 10, marginBottom: 2,
    fontSize: 15, fontFamily: FONT, fontWeight: active ? 700 : 500, letterSpacing: 0,
    textDecoration: 'none', transition: 'all .15s ease',
    background: active ? C.bgActive : 'transparent',
    color: active ? C.navy : C.ink,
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
          <p style={{ margin: 0, fontSize: 15.5, fontFamily: FONT, fontWeight: 700, color: C.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.displayName}</p>
          <p style={{ margin: 0, fontSize: 13.5, fontFamily: FONT, color: C.slate, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{roleLabel(user)}</p>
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
                <span style={oneLine}>{g.label}</span>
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
                onMouseLeave={e => { if (!active) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.ink } }}>
                <Icon d={ICONS[entry.icon] ?? ICONS.dashboard} active={active} />
                <span style={oneLine}>{entry.label}</span>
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
          <div style={{ padding: '8px 14px 6px', fontSize: 12.5, fontWeight: 600, color: C.slate, fontFamily: FONT }}>{flyoutGroup.label}</div>
          {flyoutItems.map(item => {
            const active = exactActive(item)
            return (
              <Link key={item.href} href={item.href} onClick={() => { setOpenGroup(null); if (compact && !collapsed) onToggle() }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', textDecoration: 'none', fontSize: 14, fontFamily: FONT, fontWeight: 500, letterSpacing: 0, background: active ? C.bgActive : 'transparent', color: active ? C.navy : C.ink }}
                onMouseEnter={e => { if (!active) { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.navy } }}
                onMouseLeave={e => { if (!active) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.ink } }}>
                <Icon d={ICONS[item.icon] ?? ICONS.dashboard} active={active} size={18} />
                <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
                <Badge n={itemBadge(item.key)} active={active} />
              </Link>
            )
          })}
        </div>
      )}

      {/* Accounting flyout: its sections */}
      {openGroup === 'accounting' && accHref && accMenu.length > 0 && (
        <div ref={panelRef} onMouseEnter={cancelClose} onMouseLeave={scheduleClose}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, zIndex: 400, width: 220, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.14)', maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', overflowX: 'hidden' }}>
          <div style={{ padding: '8px 14px 6px', fontSize: 12.5, fontWeight: 600, color: C.slate, fontFamily: FONT }}>Accounting</div>
          {accMenu.map(s => {
            const on = isActive(accHref) && accNav.tab === s.key
            return (
              <button key={s.key} onClick={() => { goAccounting(s.key); setOpenGroup(null); if (!isActive(accHref)) router.push(accHref); if (compact && !collapsed) onToggle() }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 14px', border: 0, cursor: 'pointer', textAlign: 'left', fontSize: 14, fontFamily: FONT, fontWeight: 500, letterSpacing: 0, background: on ? C.bgActive : 'transparent', color: on ? C.navy : C.ink }}
                onMouseEnter={e => { if (!on) { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.navy } }}
                onMouseLeave={e => { if (!on) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.ink } }}>
                <Icon d={ICONS[ACC_ICON[s.key] ?? s.key] ?? ICONS.accounting} active={on} size={18} />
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
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '0.5rem 0.75rem', borderRadius: 8, border: 0, background: showNotifs ? C.tealDim : 'transparent', cursor: 'pointer', fontSize: 15, fontFamily: FONT, fontWeight: 500, letterSpacing: 0, color: showNotifs ? C.teal : C.ink, transition: 'background .15s, color .15s', position: 'relative' }}
          onMouseEnter={e => { e.currentTarget.style.background = C.tealDim; e.currentTarget.style.color = C.teal }}
          onMouseLeave={e => { if (!showNotifs) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.ink } }}>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <Icon d={ICONS.bell} color="currentColor" />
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
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '0.625rem 0.75rem', borderRadius: 8, border: 0, background: 'transparent', cursor: 'pointer', fontSize: 15, fontFamily: FONT, fontWeight: 500, letterSpacing: 0, color: C.ink, transition: 'background .15s, color .15s' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(214,40,40,0.1)'; e.currentTarget.style.color = '#D62828' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = C.ink }}>
          <Icon d={ICONS.logout} color="currentColor" />
          Sign Out
        </button>
      </div>
    </aside>
  )
}
