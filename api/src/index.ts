export interface Env {
  DB: D1Database
  SESSION_SECRET: string
  CREATOR_GAMERTAG?: string
}

type Role = 'creator' | 'admin' | 'player'
type AccountStatus = 'pending' | 'approved' | 'rejected'
type ReviewAction = 'approve' | 'reject' | 'grant-admin' | 'revoke-admin'

interface UserRow {
  id: string
  name: string
  role: Role
  status: AccountStatus
  created_at: string
  updated_at: string
  last_login_at: string
}

interface Account {
  id: string
  name: string
  role: Role
  status: AccountStatus
  createdAt: string
  lastLoginAt: string
}

const encoder = new TextEncoder()
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  })
}

function b64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function b64urlText(value: string): string {
  return b64url(encoder.encode(value))
}

function decodeB64url(value: string): string {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4))
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return b64url(new Uint8Array(signature))
}

function signaturesMatch(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return diff === 0
}

async function issueToken(secret: string, userId: string): Promise<string> {
  const body = b64urlText(
    JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })
  )
  return `${body}.${await hmac(secret, body)}`
}

async function userIdFromRequest(request: Request, secret: string): Promise<string | null> {
  const header = request.headers.get('authorization')
  if (!header?.startsWith('Bearer ')) return null
  const token = header.slice('Bearer '.length)
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  const signature = token.slice(dot + 1)
  if (!signaturesMatch(await hmac(secret, body), signature)) return null
  try {
    const payload = JSON.parse(decodeB64url(body)) as { sub?: unknown; exp?: unknown }
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null
    if (payload.exp < Date.now() / 1000) return null
    return payload.sub
  } catch {
    return null
  }
}

function dashedUuid(id: string): string {
  const hex = id.replace(/-/g, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('El perfil de Minecraft no tiene un identificador válido.')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function toAccount(row: UserRow): Account {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at
  }
}

function creatorNames(env: Env): string[] {
  return (env.CREATOR_GAMERTAG || 'ZeVoo')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
}

async function minecraftProfile(accessToken: string): Promise<{ id: string; name: string } | 'invalid' | 'unowned'> {
  const response = await fetch('https://api.minecraftservices.com/minecraft/profile', {
    headers: { authorization: `Bearer ${accessToken}` }
  })
  if (response.status === 401 || response.status === 403) return 'invalid'
  if (response.status === 404) return 'unowned'
  if (!response.ok) throw new Error('No se ha podido comprobar el perfil de Minecraft.')
  const profile = (await response.json()) as { id?: unknown; name?: unknown }
  if (typeof profile.id !== 'string' || typeof profile.name !== 'string' || !profile.name.trim()) {
    throw new Error('La respuesta de Minecraft no incluye el perfil.')
  }
  return { id: dashedUuid(profile.id), name: profile.name.trim() }
}

async function loadUser(env: Env, id: string): Promise<UserRow | null> {
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>()
}

async function upsertFromMinecraft(env: Env, profile: { id: string; name: string }): Promise<UserRow> {
  const now = new Date().toISOString()
  const existing = await loadUser(env, profile.id)
  const nameMatchesCreator = creatorNames(env).includes(profile.name.toLowerCase())
  const creator = nameMatchesCreator
    ? await env.DB.prepare("SELECT id FROM users WHERE role = 'creator' AND id != ?")
        .bind(profile.id)
        .first<{ id: string }>()
    : { id: 'taken' }

  if (!existing) {
    const isCreator = nameMatchesCreator && !creator
    const role: Role = isCreator ? 'creator' : 'player'
    const status: AccountStatus = isCreator ? 'approved' : 'pending'
    await env.DB.prepare(
      `INSERT INTO users (id, name, role, status, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(profile.id, profile.name, role, status, now, now, now)
      .run()
  } else {
    let role = existing.role
    let status = existing.status
    if (nameMatchesCreator && !creator && role !== 'creator') {
      role = 'creator'
      status = 'approved'
    }
    await env.DB.prepare(
      'UPDATE users SET name = ?, role = ?, status = ?, updated_at = ?, last_login_at = ? WHERE id = ?'
    )
      .bind(profile.name, role, status, now, now, profile.id)
      .run()
  }

  const saved = await loadUser(env, profile.id)
  if (!saved) throw new Error('No se ha podido guardar la cuenta.')
  return saved
}

function reviewError(actor: UserRow, target: UserRow, action: ReviewAction): string | null {
  if (actor.status !== 'approved' || (actor.role !== 'creator' && actor.role !== 'admin')) {
    return 'No tienes permiso.'
  }
  if (actor.id === target.id) return 'No puedes modificar tu propia cuenta.'
  if (target.role === 'creator') return 'La cuenta del creador no se puede modificar.'
  if ((action === 'grant-admin' || action === 'revoke-admin') && actor.role !== 'creator') {
    return 'Solo el creador puede cambiar los admins.'
  }
  if (action === 'grant-admin' && target.status !== 'approved') {
    return 'Solo una cuenta aprobada puede ser admin.'
  }
  if (action === 'grant-admin' && target.role === 'admin') return 'Esa cuenta ya es admin.'
  if (action === 'revoke-admin' && target.role !== 'admin') return 'Esa cuenta no es admin.'
  return null
}

function reviewed(target: UserRow, action: ReviewAction): { role: Role; status: AccountStatus } {
  if (action === 'approve') return { role: target.role === 'admin' ? 'admin' : 'player', status: 'approved' }
  if (action === 'reject') return { role: 'player', status: 'rejected' }
  if (action === 'grant-admin') return { role: 'admin', status: 'approved' }
  return { role: 'player', status: 'approved' }
}

async function authorizedUser(request: Request, env: Env): Promise<UserRow | Response> {
  if (!env.SESSION_SECRET) return json({ error: 'La API no tiene SESSION_SECRET.' }, 500)
  const userId = await userIdFromRequest(request, env.SESSION_SECRET)
  if (!userId) return json({ error: 'La sesión no es válida.' }, 401)
  const user = await loadUser(env, userId)
  if (!user) return json({ error: 'La cuenta ya no existe.' }, 401)
  return user
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 })

    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean)

    try {
      if (request.method === 'GET' && url.pathname === '/v1/health') {
        await env.DB.prepare('SELECT 1 AS ok').first()
        return json({ ok: true, service: 'zvlauncher' })
      }

      if (request.method === 'POST' && url.pathname === '/v1/session') {
        if (!env.SESSION_SECRET) return json({ error: 'La API no tiene SESSION_SECRET.' }, 500)
        const body = (await request.json().catch(() => null)) as { minecraftAccessToken?: unknown } | null
        const minecraftAccessToken = body?.minecraftAccessToken
        if (typeof minecraftAccessToken !== 'string' || minecraftAccessToken.length < 20 || minecraftAccessToken.length > 8000) {
          return json({ error: 'Falta el acceso de Minecraft.' }, 400)
        }
        const profile = await minecraftProfile(minecraftAccessToken)
        if (profile === 'invalid') return json({ error: 'Microsoft no ha aceptado el inicio de sesión.' }, 401)
        if (profile === 'unowned') {
          return json({ error: 'Esta cuenta de Microsoft no tiene Minecraft Java.' }, 403)
        }
        const user = await upsertFromMinecraft(env, profile)
        return json({ token: await issueToken(env.SESSION_SECRET, user.id), user: toAccount(user) })
      }

      if (request.method === 'GET' && url.pathname === '/v1/me') {
        const actor = await authorizedUser(request, env)
        if (actor instanceof Response) return actor
        return json({ user: toAccount(actor) })
      }

      if (request.method === 'GET' && url.pathname === '/v1/users') {
        const actor = await authorizedUser(request, env)
        if (actor instanceof Response) return actor
        if (actor.status !== 'approved' || (actor.role !== 'creator' && actor.role !== 'admin')) {
          return json({ error: 'No tienes permiso.' }, 403)
        }
        const { results } = await env.DB.prepare(
          `SELECT * FROM users
           ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                    CASE role WHEN 'creator' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                    name COLLATE NOCASE`
        ).all<UserRow>()
        return json({ users: results.map(toAccount) })
      }

      if (request.method === 'POST' && parts[0] === 'v1' && parts[1] === 'users' && parts[3] === 'review') {
        const actor = await authorizedUser(request, env)
        if (actor instanceof Response) return actor
        const target = await loadUser(env, parts[2] ?? '')
        if (!target) return json({ error: 'Esa cuenta no existe.' }, 404)
        const body = (await request.json().catch(() => null)) as { action?: unknown } | null
        const action = body?.action
        if (action !== 'approve' && action !== 'reject' && action !== 'grant-admin' && action !== 'revoke-admin') {
          return json({ error: 'La acción no es válida.' }, 400)
        }
        const error = reviewError(actor, target, action)
        if (error) return json({ error }, actor.role === 'player' || actor.status !== 'approved' ? 403 : 400)
        const next = reviewed(target, action)
        const now = new Date().toISOString()
        await env.DB.prepare('UPDATE users SET role = ?, status = ?, updated_at = ? WHERE id = ?')
          .bind(next.role, next.status, now, target.id)
          .run()
        const saved = await loadUser(env, target.id)
        if (!saved) return json({ error: 'No se ha podido guardar la cuenta.' }, 500)
        return json({ user: toAccount(saved) })
      }

      return json({ error: 'No encontrado.' }, 404)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error inesperado.'
      return json({ error: message }, 500)
    }
  }
}
