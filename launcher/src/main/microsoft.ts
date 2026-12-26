import { createHash, randomBytes } from 'node:crypto'

const AUTHORIZE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'
const TOKEN_URL_COMMON = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
const SCOPE = 'XboxLive.signin offline_access'
export const MICROSOFT_REDIRECT_URI = 'https://login.microsoftonline.com/common/oauth2/nativeclient'

export interface DeviceChallenge {
  deviceCode: string
  userCode: string
  verificationUri: string
  interval: number
  expiresIn: number
  message: string
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  error?: string
  error_description?: string
}

export function microsoftError(code: string | undefined, description: string | undefined): string {
  if (code === 'authorization_declined' || code === 'access_denied') return 'Has cancelado el inicio de sesión de Microsoft.'
  if (code === 'expired_token') return 'El código ha caducado. Vuelve a intentarlo.'
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return 'Azure ha rechazado el id de cliente. Activa los flujos de cliente público en esa aplicación.'
  }
  if (description) {
    const detail = description.split(' Trace ID:')[0]?.trim()
    if (detail) return `Microsoft ha rechazado el inicio de sesión: ${detail}`
  }
  return 'Microsoft no ha completado el inicio de sesión.'
}

interface XboxResponse {
  Token?: string
  DisplayClaims?: { xui?: { uhs?: string }[] }
  XErr?: number
}

function form(body: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body)
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

function tokenError(code: string | undefined, description?: string): string {
  return microsoftError(code, description)
}

function xboxError(code: number | undefined): string {
  if (code === 2148916233) return 'Esta cuenta de Microsoft no tiene perfil de Xbox.'
  if (code === 2148916238) return 'Esta cuenta es infantil y tiene que añadirse a una familia de Xbox para poder entrar.'
  if (code === 2148916235) return 'Xbox Live no está disponible para el país de esta cuenta.'
  return 'Xbox Live ha rechazado la cuenta.'
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export function microsoftAuthorizeUrl(clientId: string, challenge: string): string {
  const url = new URL(AUTHORIZE_URL)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', MICROSOFT_REDIRECT_URI)
  url.searchParams.set('scope', SCOPE)
  url.searchParams.set('prompt', 'select_account')
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

async function requestToken(body: Record<string, string>): Promise<TokenResponse> {
  const first = await fetch(TOKEN_URL, form(body))
  const firstData = (await readJson(first)) as TokenResponse
  if (first.ok && firstData.access_token) return firstData
  if (firstData.error_description?.includes('AADSTS7000012')) {
    const second = await fetch(TOKEN_URL_COMMON, form(body))
    return (await readJson(second)) as TokenResponse
  }
  return firstData
}

export async function exchangeMicrosoftCode(
  clientId: string,
  code: string,
  verifier: string
): Promise<{ accessToken: string; refreshToken: string | null }> {
  const data = await requestToken({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: MICROSOFT_REDIRECT_URI,
    code_verifier: verifier,
    scope: SCOPE
  })
  if (!data.access_token) throw new Error(tokenError(data.error, data.error_description))
  return { accessToken: data.access_token, refreshToken: data.refresh_token ?? null }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('LOGIN_CANCELLED'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('LOGIN_CANCELLED'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export async function pollDeviceCode(
  clientId: string,
  challenge: DeviceChallenge,
  signal: AbortSignal
): Promise<{ accessToken: string; refreshToken: string | null }> {
  const deadline = Date.now() + challenge.expiresIn * 1000
  let waitMs = Math.max(challenge.interval, 5) * 1000
  while (Date.now() < deadline) {
    await sleep(waitMs, signal)
    const response = await fetch(
      TOKEN_URL,
      form({
        client_id: clientId,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: challenge.deviceCode
      })
    )
    const data = (await readJson(response)) as TokenResponse
    if (response.ok && data.access_token) {
      return { accessToken: data.access_token, refreshToken: data.refresh_token ?? null }
    }
    if (data.error === 'authorization_pending') continue
    if (data.error === 'slow_down') {
      waitMs += 5000
      continue
    }
    throw new Error(tokenError(data.error))
  }
  throw new Error('El código ha caducado. Vuelve a intentarlo.')
}

export async function refreshMicrosoftToken(
  clientId: string,
  refreshToken: string
): Promise<{ accessToken: string; refreshToken: string }> {
  const data = await requestToken({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: SCOPE
  })
  if (!data.access_token) throw new Error(tokenError(data.error, data.error_description))
  return { accessToken: data.access_token, refreshToken: data.refresh_token ?? refreshToken }
}

async function xbox(url: string, body: unknown): Promise<XboxResponse> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body)
  })
  const data = (await readJson(response)) as XboxResponse
  if (!response.ok || !data.Token) throw new Error(xboxError(data.XErr))
  return data
}

export async function minecraftAccessToken(microsoftAccessToken: string): Promise<string> {
  const live = await xbox('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: {
      AuthMethod: 'RPS',
      SiteName: 'user.auth.xboxlive.com',
      RpsTicket: `d=${microsoftAccessToken}`
    },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT'
  })
  const xsts = await xbox('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [live.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT'
  })
  const userHash = xsts.DisplayClaims?.xui?.[0]?.uhs
  if (!userHash || !xsts.Token) throw new Error('Xbox Live no ha devuelto la identidad de la cuenta.')
  const response = await fetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identityToken: `XBL3.0 x=${userHash};${xsts.Token}` })
  })
  const data = (await readJson(response)) as { access_token?: string; errorMessage?: string; error?: string }
  if (!response.ok || !data.access_token) {
    const detail = data.errorMessage || data.error || ''
    if (/invalid app registration/i.test(detail)) {
      throw new Error('Mojang todavía no ha aprobado ZVLauncher. Hay que pedir la aprobación del id de Azure antes de poder entrar.')
    }
    throw new Error(detail ? `Minecraft ha rechazado el inicio de sesión: ${detail}` : 'Minecraft no ha aceptado la cuenta de Microsoft.')
  }
  return data.access_token
}
