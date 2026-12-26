import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Account, PublicConfig, Result, ReviewAction } from '../shared/types'
import {
  MICROSOFT_REDIRECT_URI,
  createPkce,
  exchangeMicrosoftCode,
  microsoftAuthorizeUrl,
  minecraftAccessToken,
  microsoftError,
  refreshMicrosoftToken
} from './microsoft'
import { normalizeConfig, publicConfig, readStore, updateStore } from './store'

let loginWindow: BrowserWindow | null = null

function fail(error: unknown): Result<never> {
  if (error instanceof Error && error.message === 'LOGIN_CANCELLED') {
    return { ok: false, error: '', code: 'cancelled' }
  }
  const message = error instanceof Error ? error.message : 'Error inesperado.'
  if (message.includes('fetch failed') || message.includes('ECONNREFUSED') || message.includes('ENOTFOUND')) {
    return { ok: false, error: 'No se puede conectar con la API de ZVLauncher.' }
  }
  return { ok: false, error: message }
}

async function api(path: string, options: { method?: string; body?: unknown; token?: string | null } = {}): Promise<unknown> {
  const store = await readStore()
  let response: Response
  try {
    response = await fetch(new URL(path, store.apiUrl), {
      method: options.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {})
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    })
  } catch {
    throw new Error('No se puede conectar con la API de ZVLauncher.')
  }
  const text = await response.text()
  let data: { error?: string } | null = null
  if (text) {
    try {
      data = JSON.parse(text) as { error?: string }
    } catch {
      data = { error: 'La API ha contestado de una forma inesperada.' }
    }
  }
  if (!response.ok) throw new Error(data?.error || `La API ha respondido ${response.status}.`)
  return data
}

async function openSession(minecraftToken: string): Promise<Account> {
  const data = (await api('/v1/session', {
    method: 'POST',
    body: { minecraftAccessToken: minecraftToken }
  })) as { token: string; user: Account }
  await updateStore({ sessionToken: data.token })
  return data.user
}

async function restoreUser(): Promise<Account | null> {
  const store = await readStore()
  if (store.sessionToken) {
    try {
      const data = (await api('/v1/me', { token: store.sessionToken })) as { user: Account }
      return data.user
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message.includes('No se puede conectar')) throw error
      await updateStore({ sessionToken: null })
    }
  }

  const current = await readStore()
  if (!current.msRefreshToken || !current.microsoftClientId) return null
  try {
    const refreshed = await refreshMicrosoftToken(current.microsoftClientId, current.msRefreshToken)
    await updateStore({ msRefreshToken: refreshed.refreshToken })
    const minecraftToken = await minecraftAccessToken(refreshed.accessToken)
    return await openSession(minecraftToken)
  } catch {
    await updateStore({ sessionToken: null, msRefreshToken: null })
    return null
  }
}

function handle<T>(channel: string, fn: (...args: unknown[]) => Promise<T>): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) } satisfies Result<T>
    } catch (error) {
      return fail(error)
    }
  })
}

function registerIpc(): void {
  ipcMain.handle('session:get', async () => {
    const store = await readStore()
    const config = publicConfig(store)
    try {
      await api('/v1/health')
    } catch {
      return { user: null, apiOnline: false, config }
    }
    try {
      const user = await restoreUser()
      return { user, apiOnline: true, config: publicConfig(await readStore()) }
    } catch {
      return { user: null, apiOnline: false, config }
    }
  })

  handle('config:save', async (input) => {
    const config = normalizeConfig(input as PublicConfig)
    await updateStore(config)
    return config
  })

  handle('login:microsoft', async () => {
    const store = await readStore()
    if (!store.microsoftClientId) throw new Error('Falta el id de cliente de Azure.')
    const pkce = createPkce()
    const code = await waitForMicrosoftCode(microsoftAuthorizeUrl(store.microsoftClientId, pkce.challenge))
    const tokens = await exchangeMicrosoftCode(store.microsoftClientId, code, pkce.verifier)
    await updateStore({ msRefreshToken: tokens.refreshToken })
    const minecraftToken = await minecraftAccessToken(tokens.accessToken)
    return await openSession(minecraftToken)
  })

  handle('login:cancel', async () => {
    loginWindow?.close()
    loginWindow = null
    return null
  })

  handle('session:logout', async () => {
    loginWindow?.close()
    loginWindow = null
    await updateStore({ sessionToken: null, msRefreshToken: null })
    return null
  })

  handle('users:list', async () => {
    const store = await readStore()
    const data = (await api('/v1/users', { token: store.sessionToken })) as { users: Account[] }
    return data.users
  })

  handle('users:review', async (id, action) => {
    if (typeof id !== 'string') throw new Error('La cuenta no es válida.')
    const review = action as ReviewAction
    const store = await readStore()
    const data = (await api(`/v1/users/${id}/review`, {
      method: 'POST',
      token: store.sessionToken,
      body: { action: review }
    })) as { user: Account }
    return data.user
  })
}

function preloadPath(): string {
  const cjs = join(__dirname, '../preload/index.cjs')
  const js = join(__dirname, '../preload/index.js')
  const mjs = join(__dirname, '../preload/index.mjs')
  if (existsSync(cjs)) return cjs
  return existsSync(js) ? js : mjs
}

function waitForMicrosoftCode(authUrl: string): Promise<string> {
  loginWindow?.close()
  return new Promise((resolve, reject) => {
    let settled = false
    const partition = `microsoft-login-${Date.now()}`
    const window = new BrowserWindow({
      width: 520,
      height: 740,
      title: 'Elige tu cuenta de Microsoft',
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    })
    loginWindow = window

    const finish = (error: Error | null, code?: string) => {
      if (settled) return
      settled = true
      if (loginWindow === window) loginWindow = null
      if (!window.isDestroyed()) window.close()
      if (error) reject(error)
      else if (code) resolve(code)
      else reject(new Error('Microsoft no ha completado el inicio de sesión.'))
    }

    const capture = (url: string) => {
      if (!url.startsWith(MICROSOFT_REDIRECT_URI)) return
      const parsed = new URL(url)
      const code = parsed.searchParams.get('code')
      const oauthError = parsed.searchParams.get('error') ?? undefined
      const description = parsed.searchParams.get('error_description') ?? undefined
      if (code) finish(null, code)
      else if (oauthError) finish(new Error(microsoftError(oauthError, description)))
    }

    session.fromPartition(partition).webRequest.onBeforeRequest({ urls: [`${MICROSOFT_REDIRECT_URI}*`] }, (details, callback) => {
      capture(details.url)
      callback({})
    })
    window.webContents.on('will-redirect', (_event, url) => capture(url))
    window.webContents.on('will-navigate', (_event, url) => capture(url))
    window.webContents.on('did-navigate', (_event, url) => capture(url))
    window.webContents.on('did-fail-load', (_event, _code, _description, url) => capture(url))
    window.on('closed', () => finish(new Error('LOGIN_CANCELLED')))
    void window.loadURL(authUrl)
  })
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 980,
    minHeight: 660,
    backgroundColor: '#12130f',
    title: 'ZVLauncher',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.webContents.on('preload-error', (_event, path, error) => {
    console.error('Preload failed', path, error)
  })

  window.webContents.on('did-finish-load', () => {
    void window.webContents.executeJavaScript('Boolean(window.zv)').then((ready) => {
      console.log(ready ? 'ZVLauncher listo' : 'ZVLauncher sin puente de escritorio')
    })
  })

  window.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.setName('ZVLauncher')
if (process.platform === 'win32') app.setAppUserModelId('zevoo.zvlauncher')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.whenReady().then(() => {
    registerIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    app.quit()
  })
}
