export type ThemeMode = 'system' | 'light' | 'dark'

const KEY = 'pt_theme_mode'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function resolve(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'system' ? (media.matches ? 'dark' : 'light') : mode
}

function apply(mode: ThemeMode) {
  const resolved = resolve(mode)
  document.documentElement.setAttribute('data-theme', resolved)
  document.documentElement.style.colorScheme = resolved
}

export function getThemeMode(): ThemeMode {
  const stored = localStorage.getItem(KEY)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
}

export function setThemeMode(mode: ThemeMode) {
  localStorage.setItem(KEY, mode)
  apply(mode)
}

// Re-apply on import so the SPA's live state matches the inline bootstrap script in
// index.html (which already set data-theme before React mounted, avoiding a flash).
apply(getThemeMode())

// Live-follow the OS theme while the user hasn't overridden it.
media.addEventListener('change', () => {
  if (getThemeMode() === 'system') apply('system')
})
