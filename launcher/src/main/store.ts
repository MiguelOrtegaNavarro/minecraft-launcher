import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { PublicConfig } from '../shared/types'

export interface Store extends PublicConfig {
  sessionToken: string | null
  msRefreshToken: string | null
}

const defaults: Store = {
  apiUrl: 'http://127.0.0.1:8787',
  microsoftClientId: '189eff78-f39e-402e-ae3e-5f156b789b01',
  sessionToken: null,
  msRefreshToken: null
}

function filePath(): string {
  return join(app.getPath('userData'), 'zvlauncher.json')
}

export async function readStore(): Promise<Store> {
  try {
    const raw = await readFile(filePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<Store>
    return { ...defaults, ...parsed }
  } catch {
    return { ...defaults }
  }
}

let queue: Promise<unknown> = Promise.resolve()

export function updateStore(partial: Partial<Store>): Promise<Store> {
  const run = queue.then(async () => {
    const next = { ...(await readStore()), ...partial }
    await mkdir(app.getPath('userData'), { recursive: true })
    await writeFile(filePath(), JSON.stringify(next, null, 2), 'utf8')
    return next
  })
  queue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

export function publicConfig(store: Store): PublicConfig {
  return { apiUrl: store.apiUrl, microsoftClientId: store.microsoftClientId }
}

export function normalizeConfig(input: PublicConfig): PublicConfig {
  let apiUrl: URL
  try {
    apiUrl = new URL(input.apiUrl.trim())
  } catch {
    throw new Error('La dirección de la API no es válida.')
  }
  if (apiUrl.protocol !== 'http:' && apiUrl.protocol !== 'https:') {
    throw new Error('La dirección de la API tiene que empezar por http o https.')
  }
  const microsoftClientId = input.microsoftClientId.trim()
  if (microsoftClientId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(microsoftClientId)) {
    throw new Error('El id de cliente de Azure no tiene el formato correcto.')
  }
  return { apiUrl: apiUrl.origin, microsoftClientId }
}
