export const APP_VERSION = '0.1.0'

export type Role = 'creator' | 'admin' | 'player'
export type AccountStatus = 'pending' | 'approved' | 'rejected'
export type ReviewAction = 'approve' | 'reject' | 'grant-admin' | 'revoke-admin'

export interface Account {
  id: string
  name: string
  role: Role
  status: AccountStatus
  createdAt: string
  lastLoginAt: string
}

export interface PublicConfig {
  apiUrl: string
  microsoftClientId: string
}

export interface SessionState {
  user: Account | null
  apiOnline: boolean
  config: PublicConfig
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string }

export interface ZVApi {
  getState(): Promise<SessionState>
  saveConfig(config: PublicConfig): Promise<Result<PublicConfig>>
  login(): Promise<Result<Account>>
  cancelLogin(): Promise<Result<null>>
  logout(): Promise<Result<null>>
  listUsers(): Promise<Result<Account[]>>
  reviewUser(id: string, action: ReviewAction): Promise<Result<Account>>
}
