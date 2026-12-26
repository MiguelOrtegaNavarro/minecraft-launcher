import { contextBridge, ipcRenderer } from 'electron'
import type { Account, PublicConfig, Result, ReviewAction, SessionState, ZVApi } from '../shared/types'

const api: ZVApi = {
  getState: () => ipcRenderer.invoke('session:get') as Promise<SessionState>,
  saveConfig: (config: PublicConfig) => ipcRenderer.invoke('config:save', config) as Promise<Result<PublicConfig>>,
  login: () => ipcRenderer.invoke('login:microsoft') as Promise<Result<Account>>,
  cancelLogin: () => ipcRenderer.invoke('login:cancel') as Promise<Result<null>>,
  logout: () => ipcRenderer.invoke('session:logout') as Promise<Result<null>>,
  listUsers: () => ipcRenderer.invoke('users:list') as Promise<Result<Account[]>>,
  reviewUser: (id: string, action: ReviewAction) =>
    ipcRenderer.invoke('users:review', id, action) as Promise<Result<Account>>
}

contextBridge.exposeInMainWorld('zv', api)
