import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { FloatingTimerWindow } from './components/FloatingTimerWindow'

const isFloatingTimer = window.location.hash.startsWith('#/floating-timer')

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isFloatingTimer ? <FloatingTimerWindow /> : <App />}</StrictMode>
)
