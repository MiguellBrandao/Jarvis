import type { JarvisApi } from './index.js'

declare global {
  interface Window {
    jarvis: JarvisApi
  }
}

export {}
