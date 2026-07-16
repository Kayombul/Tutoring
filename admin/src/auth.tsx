import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { api, setUnauthorizedHandler, tokens, type Staff } from './api'
import { Spinner } from './ui'

interface AuthCtx {
  staff: Staff | null
  isAdmin: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}
const Ctx = createContext<AuthCtx>(null!)
export const useAuth = () => useContext(Ctx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setUnauthorizedHandler(() => setStaff(null))
    if (tokens.access) {
      api.me().then(setStaff).catch(() => tokens.clear()).finally(() => setReady(true))
    } else {
      setReady(true)
    }
  }, [])

  const login = async (email: string, password: string) => {
    const r = await api.login(email, password)
    tokens.set(r.accessToken, r.refreshToken)
    setStaff(r.staff)
  }
  const logout = async () => {
    const rt = tokens.refresh
    tokens.clear()
    setStaff(null)
    if (rt) await api.logout(rt).catch(() => {})
  }

  if (!ready) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--ink-3)' }}>
        <Spinner />
      </div>
    )
  }
  return <Ctx.Provider value={{ staff, isAdmin: staff?.role === 'admin', login, logout }}>{children}</Ctx.Provider>
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { staff } = useAuth()
  if (!staff) return <Navigate to="/login" replace />
  return <>{children}</>
}
