import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { startTelemetry } from './lib/telemetry'

// Not in development: test runs and hot reloads are not use.
if (import.meta.env.PROD) startTelemetry()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Offline shell, so the app opens at a range with no signal. Photo reading
// still needs a connection; marking by hand does not.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js')
  })
}
