import { join } from 'node:path'
import { BrowserWindow, screen, shell } from 'electron'
import { is } from '@electron-toolkit/utils'
import type { OrbState } from '../shared/orb.js'

/**
 * Dimensões da janela HUD: o orb ao centro, a legenda por baixo, e o aviso de
 * configuração ancorado ao fundo sem lhes tocar.
 */
const WIDTH = 560
const HEIGHT = 700

let win: BrowserWindow | null = null

export function getWindow(): BrowserWindow | null {
  return win
}

export function createOrbWindow(): BrowserWindow {
  win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,

    // --- HUD flutuante sem fundo ---
    frame: false,
    transparent: true,
    // Sem isto, uma janela transparente projeta uma sombra visível no macOS.
    hasShadow: false,
    // Janelas transparentes redimensionáveis partem-se em alguns sistemas.
    resizable: false,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    // 'panel' faz a janela flutuar sobre apps em fullscreen e aparecer em todos os Spaces.
    type: process.platform === 'darwin' ? 'panel' : undefined,
    // Não roubar o foco à app onde o utilizador está a trabalhar.
    focusable: false,
    acceptFirstMouse: true,

    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // A janela fica escondida quando idle; sem isto o rAF continuaria a correr.
      backgroundThrottling: true
    }
  })

  // 'screen-saver' põe a janela acima de praticamente tudo, incluindo outros always-on-top.
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  // Por defeito os cliques atravessam a janela. O renderer liga a interatividade
  // quando o rato entra numa zona marcada com [data-interactive].
  // `forward: true` mantém os eventos de movimento a chegar ao renderer,
  // que é o que permite detetar o hover.
  win.setIgnoreMouseEvents(true, { forward: true })

  // Links externos abrem no browser, nunca dentro da HUD.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    win = null
  })

  return win
}

/** Centra a janela no ecrã onde o cursor está. */
function positionOnActiveDisplay(target: BrowserWindow): void {
  const cursor = screen.getCursorScreenPoint()
  const { workArea } = screen.getDisplayNearestPoint(cursor)

  target.setBounds({
    x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
    y: Math.round(workArea.y + (workArea.height - HEIGHT) / 2),
    width: WIDTH,
    height: HEIGHT
  })
}

export function showOrb(state: OrbState = 'idle'): void {
  if (!win) return
  positionOnActiveDisplay(win)
  win.showInactive() // mostra sem roubar o foco
  win.webContents.send('orb:state', state)
  win.webContents.send('orb:visibility', true)
}

export function hideOrb(): void {
  if (!win) return
  // Esconder (e não só tornar transparente) pára o requestAnimationFrame
  // do renderer — é o que evita compositar WebGL a 60 fps para sempre.
  win.hide()
  win.webContents.send('orb:state', 'idle')
  // O microfone tem de parar com a janela. Escondido, o Jarvis continuava a
  // ouvir e a responder do nada — e a gastar bateria e créditos a fazê-lo.
  win.webContents.send('orb:visibility', false)
}

export function toggleOrb(): boolean {
  if (!win) return false
  if (win.isVisible()) {
    hideOrb()
    return false
  }
  showOrb()
  return true
}

export function setOrbState(state: OrbState): void {
  if (!win) return
  if (!win.isVisible()) showOrb(state)
  else win.webContents.send('orb:state', state)
}

/**
 * Liga/desliga o click-through. Chamado pelo renderer quando o rato entra
 * ou sai de uma zona interativa.
 */
export function setInteractive(interactive: boolean): void {
  if (!win) return
  win.setIgnoreMouseEvents(!interactive, { forward: true })
  // A janela é `focusable: false` por defeito para não roubar foco. Só a
  // tornamos focável enquanto o utilizador está mesmo a interagir com ela.
  win.setFocusable(interactive)
}
