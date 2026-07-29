import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Icon, initials, ThemeToggle, ToastHost } from '../ui'

const NAV = [
  { to: '/', end: true, icon: 'dashboard', label: 'Dashboard', count: () => 0 },
  { to: '/moderation', icon: 'flag', label: 'Moderation', count: (c: Counts) => c.openReports + c.flaggedSessions },
  { to: '/verifications', icon: 'verify', label: 'Verifications', count: (c: Counts) => c.pendingVerifications },
  { to: '/users', icon: 'users', label: 'Users', count: () => 0 },
  { to: '/subscriptions', icon: 'card', label: 'Subscriptions', count: () => 0 },
  { to: '/group-sessions', icon: 'users', label: 'Group Sessions', count: () => 0 },
  { to: '/catalog', icon: 'search', label: 'Catalog', count: () => 0 },
  { to: '/audit', icon: 'audit', label: 'Audit log', count: () => 0 },
] as const

type Counts = { openReports: number; flaggedSessions: number; pendingVerifications: number }
const TITLES: Record<string, string> = {
  '/': 'Dashboard', '/moderation': 'Moderation queue', '/verifications': 'Verification review',
  '/users': 'Users', '/subscriptions': 'Subscriptions', '/group-sessions': 'Group Sessions',
  '/catalog': 'Pending programs & courses', '/audit': 'Audit log',
}

export function Layout() {
  const { staff, logout } = useAuth()
  const loc = useLocation()
  const [counts, setCounts] = useState<Counts>({ openReports: 0, flaggedSessions: 0, pendingVerifications: 0 })
  const [drawer, setDrawer] = useState(false)

  // Refresh queue depths on every navigation so the rail reflects work just actioned.
  useEffect(() => {
    let live = true
    api.dashboard()
      .then((d) => live && setCounts(d))
      .catch(() => {})
    setDrawer(false)
    return () => { live = false }
  }, [loc.pathname])

  return (
    <div className="app">
      <div className={`rail-scrim ${drawer ? 'show' : ''}`} onClick={() => setDrawer(false)} />
      <aside className={`rail ${drawer ? 'open' : ''}`}>
        <div className="rail-brand">
          <span className="mark"><Icon name="verify" /></span>
          <span className="wordmark">PeerTute<small>Console</small></span>
        </div>
        <nav className="rail-scroll">
          <div className="rail-group-label">Operations</div>
          {NAV.map((n) => {
            const c = n.count(counts)
            return (
              <NavLink key={n.to} to={n.to} end={'end' in n ? n.end : false}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                <Icon name={n.icon} className="nav-ic" />
                <span className="label">{n.label}</span>
                {c > 0 && <span className={`nav-count ${c > 0 && n.icon === 'flag' ? 'alert' : ''}`}>{c}</span>}
              </NavLink>
            )
          })}
        </nav>
        <div className="rail-foot">
          Signed in as <b style={{ color: 'var(--rail-ink)' }}>{staff?.name}</b><br />
          <span className="mono">{staff?.role}</span>
        </div>
      </aside>

      <div className="col">
        <header className="topbar">
          <button className="hamburger" aria-label="Menu" onClick={() => setDrawer((d) => !d)}><Icon name="menu" /></button>
          <h1>{TITLES[loc.pathname] ?? 'Console'}</h1>
          <span className="spacer" />
          <div className="who">
            <div className="avatar">{initials(staff?.name ?? '')}</div>
            <div className="mobile-hide" style={{ lineHeight: 1.2 }}>
              <div className="name">{staff?.name}</div>
            </div>
            <span className={`role-tag ${staff?.role === 'moderator' ? 'mod' : ''}`}>{staff?.role}</span>
          </div>
          <ThemeToggle />
          <button className="btn ghost sm" onClick={logout} title="Sign out"><Icon name="logout" /></button>
        </header>
        <main className="main">
          <Outlet />
        </main>
      </div>
      <ToastHost />
    </div>
  )
}
