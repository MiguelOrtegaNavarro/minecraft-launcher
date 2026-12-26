import { useCallback, useEffect, useState } from 'react'
import type { Account, PublicConfig, ReviewAction, SessionState } from '../../shared/types'
import { AccountsScreen, GateScreen, LoginScreen, PlayScreen, Shell } from './ui'

const sampleDate = '2026-12-26T00:00:00.000Z'

function sample(name: string, role: Account['role'], status: Account['status'], id: string): Account {
  return { id, name, role, status, createdAt: sampleDate, lastLoginAt: sampleDate }
}

export function App() {
  const preview = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('preview') : null
  if (preview) return <Preview screen={preview} />
  if (!window.zv) return <DesktopOnly />
  return <Launcher />
}

function DesktopOnly() {
  return (
    <main className="gate">
      <h1>ZVLauncher</h1>
      <p className="lead">Ábrelo desde la aplicación de escritorio.</p>
    </main>
  )
}

function Launcher() {
  const [state, setState] = useState<SessionState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'play' | 'accounts'>('play')
  const [users, setUsers] = useState<Account[]>([])
  const [usersError, setUsersError] = useState<string | null>(null)
  const [busyUserId, setBusyUserId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const next = await window.zv.getState()
    setState(next)
    return next
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (state?.user?.status !== 'pending' && state?.user?.status !== 'rejected') return
    const timer = window.setInterval(() => {
      void refresh()
    }, 8000)
    return () => window.clearInterval(timer)
  }, [refresh, state?.user?.status])

  const loadUsers = useCallback(async () => {
    const result = await window.zv.listUsers()
    if (!result.ok) {
      setUsersError(result.error)
      return
    }
    setUsersError(null)
    setUsers(result.data)
  }, [])

  useEffect(() => {
    const staff = state?.user?.role === 'creator' || state?.user?.role === 'admin'
    if (!staff || state?.user?.status !== 'approved') return
    void loadUsers()
  }, [loadUsers, state?.user?.id, state?.user?.role, state?.user?.status])

  async function saveConfig(config: PublicConfig): Promise<string | null> {
    const result = await window.zv.saveConfig(config)
    if (!result.ok) return result.error
    await refresh()
    return null
  }

  async function login() {
    setError(null)
    setBusy(true)
    const finished = await window.zv.login()
    setBusy(false)
    if (!finished.ok) {
      if (finished.code !== 'cancelled') setError(finished.error)
      return
    }
    await refresh()
  }

  async function logout() {
    await window.zv.logout()
    setUsers([])
    setTab('play')
    setError(null)
    await refresh()
  }

  async function review(id: string, action: ReviewAction) {
    setBusyUserId(id)
    const result = await window.zv.reviewUser(id, action)
    setBusyUserId(null)
    if (!result.ok) {
      setUsersError(result.error)
      return
    }
    setUsers((current) => current.map((user) => (user.id === id ? result.data : user)))
  }

  if (!state) {
    return (
      <main className="gate">
        <p className="eyebrow">ZVLauncher</p>
        <h1>Cargando</h1>
      </main>
    )
  }

  const user = state.user
  if (!user) {
    return (
      <LoginScreen
        config={state.config}
        apiOnline={state.apiOnline}
        error={error}
        busy={busy}
        onConfig={saveConfig}
        onLogin={() => void login()}
        onRetry={() => void refresh()}
      />
    )
  }

  if (user.status !== 'approved') {
    return (
      <GateScreen
        account={user}
        rejected={user.status === 'rejected'}
        error={error}
        onRefresh={() => void refresh()}
        onLogout={() => void logout()}
      />
    )
  }

  const pendingCount = users.filter((account) => account.status === 'pending').length
  return (
    <Shell account={user} tab={tab} pendingCount={pendingCount} onTab={setTab} onLogout={() => void logout()}>
      {tab === 'accounts' ? (
        <AccountsScreen actor={user} users={users} error={usersError} busyId={busyUserId} onReview={(id, action) => void review(id, action)} />
      ) : (
        <PlayScreen account={user} />
      )}
    </Shell>
  )
}

function Preview({ screen }: { screen: string }) {
  const creator = sample('ZeVoo', 'creator', 'approved', '853c80ef-3c37-49fd-aa49-938b674adae6')
  const pending = sample('Steve', 'player', 'pending', '069a79f4-44e9-4726-a5be-fca90e38aaf5')
  const admin = sample('Alex', 'admin', 'approved', '853c80ef-3c37-49fd-aa49-938b674adae7')
  const rejected = sample('Notch', 'player', 'rejected', '069a79f4-44e9-4726-a5be-fca90e38aaf6')
  const config = { apiUrl: 'http://127.0.0.1:8787', microsoftClientId: '' }

  if (screen === 'pending') {
    return <GateScreen account={pending} rejected={false} error={null} onRefresh={() => undefined} onLogout={() => undefined} />
  }
  if (screen === 'rejected') {
    return <GateScreen account={rejected} rejected error={null} onRefresh={() => undefined} onLogout={() => undefined} />
  }
  if (screen === 'home') {
    return (
      <Shell account={creator} tab="play" pendingCount={1} onTab={() => undefined} onLogout={() => undefined}>
        <PlayScreen account={creator} />
      </Shell>
    )
  }
  if (screen === 'accounts') {
    return (
      <Shell account={creator} tab="accounts" pendingCount={1} onTab={() => undefined} onLogout={() => undefined}>
        <AccountsScreen actor={creator} users={[pending, admin, creator, rejected]} error={null} busyId={null} onReview={() => undefined} />
      </Shell>
    )
  }
  return (
    <LoginScreen
      config={config}
      apiOnline
      error={null}
      busy={false}
      onConfig={async () => null}
      onLogin={() => undefined}
      onRetry={() => undefined}
    />
  )
}
