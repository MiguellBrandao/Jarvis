import { globalShortcut } from 'electron'
import { getWindow, hideOrb, toggleOrb } from './window.js'

/**
 * Atalho de invocação. ⌘Space é o Spotlight, por isso ⌥Space costuma estar livre.
 * Fase 3: tornar configurável + duplo-toque num modificador (precisa de
 * `uiohook-napi`, que exige a permissão de Acessibilidade — o `globalShortcut`
 * do Electron não consegue detetar double-tap).
 */
export const HOTKEY = 'Alt+Space'
export const HOTKEY_LABEL = 'Alt+Space'

let escapeRegistered = false

/**
 * O Escape só é capturado enquanto o orb está visível, e é libertado logo a
 * seguir. Registá-lo permanentemente seria hostil (roubava o Esc ao Vim, etc.).
 */
function syncEscape(visible: boolean): void {
  if (visible && !escapeRegistered) {
    escapeRegistered = globalShortcut.register('Escape', () => {
      hideOrb()
      syncEscape(false)
      onVisibilityChange?.(false)
    })
  } else if (!visible && escapeRegistered) {
    globalShortcut.unregister('Escape')
    escapeRegistered = false
  }
}

let onVisibilityChange: ((visible: boolean) => void) | undefined

export function registerShortcuts(options: {
  onVisibilityChange?: (visible: boolean) => void
}): void {
  onVisibilityChange = options.onVisibilityChange

  const ok = globalShortcut.register(HOTKEY, () => {
    const visible = toggleOrb()
    syncEscape(visible)
    onVisibilityChange?.(visible)
  })

  if (!ok) {
    console.warn(
      `[jarvis] Não foi possível registar ${HOTKEY} — provavelmente já está ocupado por outra app.`
    )
  }
}

/** Mantém o Escape em sincronia quando a visibilidade muda fora do atalho (tray, IPC). */
export function syncEscapeWithWindow(): void {
  syncEscape(getWindow()?.isVisible() ?? false)
}

export function unregisterShortcuts(): void {
  globalShortcut.unregisterAll()
  escapeRegistered = false
}
