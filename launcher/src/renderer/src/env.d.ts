/// <reference types="vite/client" />

import type { ZVApi } from '../../shared/types'

declare global {
  interface Window {
    zv: ZVApi
  }
}

export {}
