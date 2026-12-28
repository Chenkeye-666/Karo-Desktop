import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { FloatingTimerWindow } from './components/FloatingTimerWindow'
import { SnipOverlayWindow } from './components/SnipOverlayWindow'

const hash = window.location.hash
const RootComponent = hash.startsWith('#/floating-timer')
  ? FloatingTimerWindow
  : hash.startsWith('#/snip-overlay')
    ? SnipOverlayWindow
    : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootComponent />
  </StrictMode>
)
