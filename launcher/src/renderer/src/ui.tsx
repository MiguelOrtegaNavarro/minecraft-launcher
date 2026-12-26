import { useState, type ReactNode } from 'react'
import { APP_VERSION, type Account, type PublicConfig, type ReviewAction } from '../../shared/types'

export function Mark({ size = 44 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#dff25a" />
      <path d="M16 16h32L28 34h18v14H16l18-16H16V16z" fill="#17180f" />
    </svg>
  )
}

function MicrosoftLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path fill="#f25022" d="M1 1h6.5v6.5H1z" />
      <path fill="#7fba00" d="M8.5 1H15v6.5H8.5z" />
      <path fill="#00a4ef" d="M1 8.5h6.5V15H1z" />
      <path fill="#ffb900" d="M8.5 8.5H15V15H8.5z" />
    </svg>
  )
}

export function roleLabel(role: Account['role']): string {
  if (role === 'creator') return 'Creador'
  if (role === 'admin') return 'Admin'
  return 'Jugador'
}

export function statusLabel(status: Account['status']): string {
  if (status === 'approved') return 'Aprobada'
  if (status === 'rejected') return 'Rechazada'
  return 'Pendiente'
}

function Avatar({ account }: { account: Account }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="avatar fallback">{account.name.slice(0, 1).toUpperCase()}</span>
  return (
    <img
      className="avatar"
      src={`https://crafatar.com/avatars/${account.id}?size=64&overlay`}
      alt=""
      onError={() => setFailed(true)}
    />
  )
}

export function LoginScreen({
  config,
  apiOnline,
  error,
  busy,
  onConfig,
  onLogin,
  onRetry
}: {
  config: PublicConfig
  apiOnline: boolean
  error: string | null
  busy: boolean
  onConfig: (config: PublicConfig) => Promise<string | null>
  onLogin: () => void
  onRetry: () => void
}) {
  const [apiUrl, setApiUrl] = useState(config.apiUrl)
  const [clientId, setClientId] = useState(config.microsoftClientId)
  const [configError, setConfigError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function saveConfig() {
    setSaved(false)
    const message = await onConfig({ apiUrl, microsoftClientId: clientId })
    setConfigError(message)
    setSaved(!message)
  }

  return (
    <main className="login">
      <section className="login-brand">
        <Mark size={72} />
        <p className="eyebrow">ZeVoo</p>
        <h1>ZVLauncher</h1>
        <p className="lead">Perfiles listos. Entras con tu cuenta y juegas.</p>
      </section>
      <section className="login-panel">
        <div className="card">
          <p className="eyebrow">Entrar</p>
          <h2>Elige tu cuenta de Minecraft</h2>
          <p className="muted">Se abre Microsoft para que elijas la cuenta. Tiene que tener Minecraft Java. ZeVoo aprueba quién puede usar el launcher.</p>
          {!apiOnline && (
            <p className="banner warn">
              La API no responde. Arráncala en este ordenador o cambia la dirección.
              <button className="text-button" type="button" onClick={onRetry}>
                Reintentar
              </button>
            </p>
          )}
          {error && <p className="banner danger">{error}</p>}
          <button className="button microsoft" type="button" disabled={!apiOnline || busy || !config.microsoftClientId} onClick={onLogin}>
            <MicrosoftLogo />
            {busy ? 'Esperando a Microsoft…' : 'Continuar con Microsoft'}
          </button>
          {!config.microsoftClientId && <p className="muted">Antes guarda el id de cliente de Azure, aquí debajo.</p>}
        </div>
        <details className="setup">
          <summary>Conexión y Azure</summary>
          <label>
            Dirección de la API
            <input value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} spellCheck={false} />
          </label>
          <label>
            Id de cliente de Azure
            <input value={clientId} onChange={(event) => setClientId(event.target.value)} spellCheck={false} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
          </label>
          <p className="muted">
            En Azure, registra una app para cuentas Microsoft personales, activa los flujos de cliente público y añade el permiso XboxLive.signin.
          </p>
          {configError && <p className="banner danger">{configError}</p>}
          {saved && <p className="banner ok">Guardado.</p>}
          <button className="button ghost" type="button" onClick={() => void saveConfig()}>
            Guardar
          </button>
        </details>
        <p className="version">ZVLauncher {APP_VERSION}</p>
      </section>
    </main>
  )
}

export function GateScreen({
  account,
  rejected,
  error,
  onRefresh,
  onLogout
}: {
  account: Account
  rejected: boolean
  error: string | null
  onRefresh: () => void
  onLogout: () => void
}) {
  return (
    <main className="gate">
      <Mark size={56} />
      <p className="eyebrow">{rejected ? 'Cuenta rechazada' : 'Pendiente de aprobación'}</p>
      <h1>{account.name}</h1>
      <p className="lead">
        {rejected
          ? 'ZeVoo no ha aceptado esta cuenta. Si crees que es un error, habla con él y vuelve a comprobarlo.'
          : 'Tu cuenta está creada. ZeVoo tiene que aprobarla antes de que puedas descargar perfiles y jugar.'}
      </p>
      {error && <p className="banner danger">{error}</p>}
      <div className="row center">
        <button className="button primary" type="button" onClick={onRefresh}>
          Comprobar de nuevo
        </button>
        <button className="button ghost" type="button" onClick={onLogout}>
          Cerrar sesión
        </button>
      </div>
    </main>
  )
}

export function Shell({
  account,
  tab,
  pendingCount,
  onTab,
  onLogout,
  children
}: {
  account: Account
  tab: 'play' | 'accounts'
  pendingCount: number
  onTab: (tab: 'play' | 'accounts') => void
  onLogout: () => void
  children: ReactNode
}) {
  const staff = account.role === 'creator' || account.role === 'admin'
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Mark size={34} />
          <strong>ZVLauncher</strong>
        </div>
        <nav>
          <button className={tab === 'play' ? 'tab active' : 'tab'} type="button" onClick={() => onTab('play')}>
            Jugar
          </button>
          {staff && (
            <button className={tab === 'accounts' ? 'tab active' : 'tab'} type="button" onClick={() => onTab('accounts')}>
              Cuentas
              {pendingCount > 0 && <span className="count">{pendingCount}</span>}
            </button>
          )}
        </nav>
        <div className="who">
          <Avatar account={account} />
          <span>
            <strong>{account.name}</strong>
            <small>{roleLabel(account.role)}</small>
          </span>
          <button className="button ghost compact" type="button" onClick={onLogout}>
            Salir
          </button>
        </div>
      </header>
      <div className="content">{children}</div>
    </div>
  )
}

export function PlayScreen({ account }: { account: Account }) {
  return (
    <section className="play">
      <p className="eyebrow">Perfiles</p>
      <h1>{account.role === 'player' ? 'Todavía no hay perfiles publicados.' : 'Aún no has publicado ningún perfil.'}</h1>
      <p className="lead">Cuando haya un perfil de Fabric, aquí se descarga y el botón Jugar entra solo al servidor.</p>
    </section>
  )
}

export function AccountsScreen({
  actor,
  users,
  error,
  busyId,
  onReview
}: {
  actor: Account
  users: Account[]
  error: string | null
  busyId: string | null
  onReview: (id: string, action: ReviewAction) => void
}) {
  return (
    <section className="accounts">
      <div className="section-head">
        <div>
          <p className="eyebrow">Comunidad</p>
          <h1>Cuentas</h1>
        </div>
        <p className="muted">{users.filter((user) => user.status === 'pending').length} pendientes</p>
      </div>
      {error && <p className="banner danger">{error}</p>}
      <ul className="account-list">
        {users.map((user) => (
          <li key={user.id}>
            <Avatar account={user} />
            <div>
              <strong>{user.name}</strong>
              <small>{user.id}</small>
            </div>
            <span className={`pill ${user.status}`}>{statusLabel(user.status)}</span>
            <span className={`pill role ${user.role}`}>{roleLabel(user.role)}</span>
            <div className="actions">
              {user.role !== 'creator' && user.id !== actor.id && user.status !== 'approved' && (
                <button className="button primary compact" type="button" disabled={busyId === user.id} onClick={() => onReview(user.id, 'approve')}>
                  Aprobar
                </button>
              )}
              {user.role !== 'creator' && user.id !== actor.id && user.status !== 'rejected' && (
                <button className="button ghost compact" type="button" disabled={busyId === user.id} onClick={() => onReview(user.id, 'reject')}>
                  Rechazar
                </button>
              )}
              {actor.role === 'creator' && user.role === 'player' && user.status === 'approved' && (
                <button className="button ghost compact" type="button" disabled={busyId === user.id} onClick={() => onReview(user.id, 'grant-admin')}>
                  Hacer admin
                </button>
              )}
              {actor.role === 'creator' && user.role === 'admin' && (
                <button className="button ghost compact" type="button" disabled={busyId === user.id} onClick={() => onReview(user.id, 'revoke-admin')}>
                  Quitar admin
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
