import { createRoot } from 'react-dom/client'
import '@fontsource-variable/ibm-plex-sans/wght.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '@fontsource/barlow-condensed/latin-700-italic.css'
import './styles.css'
import { lazy, Suspense } from 'react'
import App from './App'
const Audit = lazy(() => import('./Audit'))
const audit = new URLSearchParams(location.search).has('audit')

createRoot(document.getElementById('root')!).render(
  audit ? (
    <Suspense fallback={null}>
      <Audit />
    </Suspense>
  ) : (
    <App />
  ),
)
