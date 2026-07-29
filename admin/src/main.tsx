import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './styles.css'
import './theme'
import { AuthProvider, RequireAuth } from './auth'
import { Layout } from './app/Layout'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Moderation } from './pages/Moderation'
import { Verifications } from './pages/Verifications'
import { Users } from './pages/Users'
import { Subscriptions } from './pages/Subscriptions'
import { GroupSessions } from './pages/GroupSessions'
import { PendingCatalog } from './pages/PendingCatalog'
import { Audit } from './pages/Audit'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="moderation" element={<Moderation />} />
            <Route path="verifications" element={<Verifications />} />
            <Route path="users" element={<Users />} />
            <Route path="subscriptions" element={<Subscriptions />} />
            <Route path="group-sessions" element={<GroupSessions />} />
            <Route path="catalog" element={<PendingCatalog />} />
            <Route path="audit" element={<Audit />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
