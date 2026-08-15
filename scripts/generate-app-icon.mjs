/**
 * Gera o ícone da aplicação (`build/icon.icns`) a partir do orb.
 *
 *   node scripts/generate-app-icon.mjs
 *
 * O ícone é o orb no estado `idle`, com as cores do próprio tema — não uma
 * aproximação desenhada à mão. Se o tema mudar, correr isto outra vez põe o
 * ícone de acordo com o que a app mostra.
 *
 * Não é uma esfera renderizada em 3D: é a mesma matemática que o shader faz por
 * pixel (lambert + fresnel), calculada aqui em CPU. Chega, porque o orb parado
 * não tem deslocamento de ruído visível a este tamanho.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodePng } from './png.mjs'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Amostras por eixo dentro de cada pixel. */
const SUPERSAMPLE = 3

// --- cores, tiradas de src/renderer/src/orb/theme.ts (estado idle) ---
const COR_A = [0x14, 0x15, 0x39] // vales
const COR_B = [0x43, 0x35, 0xa0] // cristas
const COR_RIM = [0x7c, 0x66, 0xe4] // rim light do fresnel
const FUNDO_TOPO = [0x0d, 0x0d, 0x24]
const FUNDO_BASE = [0x04, 0x04, 0x0c]

const FRESNEL_POWER = 2.6
const RIM_STRENGTH = 0.85

/**
 * Direção da luz, em espaço de ecrã (y cresce para baixo). Vem de cima e da
 * esquerda, que é a convenção dos ícones do macOS — luz de outro lado faz o
 * ícone parecer deslocado ao lado dos do sistema.
 */
const LUZ = normalizar([-0.35, -0.5, 0.79])

function normalizar([x, y, z]) {
  const n = Math.hypot(x, y, z)
  return [x / n, y / n, z / n]
}

const mix = (a, b, t) => a + (b - a) * t
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * Máscara do "squircle" do macOS: uma superelipse, não um retângulo de cantos
 * redondos. O expoente 5 é o que aproxima a forma do Big Sur — com um
 * `border-radius` normal o ícone destoa visivelmente dos outros na Dock.
 */
function dentroDoSquircle(x, y, centro, meio) {
  const dx = Math.abs(x - centro) / meio
  const dy = Math.abs(y - centro) / meio
  return Math.pow(dx, 5) + Math.pow(dy, 5) <= 1
}

/**
 * Cor e opacidade de um ponto do orb, ou `null` se cair fora da esfera.
 *
 * A variante escolhida (docs/orb/a-translucido) é **só fresnel**: o interior é
 * quase transparente e quem desenha a forma é o anel luminoso na borda. Uma
 * esfera bem iluminada, com difusa a dominar, dá uma bola de bilhar e deixa de
 * se parecer com a app.
 */
function corDaEsfera(dx, dy) {
  const d2 = dx * dx + dy * dy
  if (d2 > 1) return null

  const z = Math.sqrt(1 - d2)

  // 0 no centro, 1 na silhueta.
  const fresnel = Math.pow(1 - z, FRESNEL_POWER)
  // Termo mais apertado por cima do outro: sozinho, o fresnel dá um degradê
  // largo em vez do anel fino que o shader mostra.
  const anel = Math.pow(1 - z, 9)

  // Luz direcional fraca, só para o interior não ser um disco chapado. É o
  // defeito conhecido desta variante, e num ícone parado nota-se mais.
  const lambert = clamp01(dx * LUZ[0] + dy * LUZ[1] + z * LUZ[2])
  // O piso de 0.35 é o que impede o interior de se confundir com o fundo. Sem
  // ele o ícone fica um anel a flutuar no escuro, que a 32 px desaparece.
  const corpo = [0, 1, 2].map(
    (c) => mix(COR_A[c], COR_B[c], 0.35 + Math.pow(lambert, 1.6) * 0.5) / 255
  )

  const brilho = clamp01(fresnel * RIM_STRENGTH + anel * 0.9)
  const cor = corpo.map((v, c) => clamp01(mix(v, COR_RIM[c] / 255, brilho)))

  // Translúcido no meio, opaco na borda — é isto que faz ler como luz contida
  // e não como objeto.
  const alpha = clamp01(0.72 + 0.28 * Math.pow(1 - z, 1.8))

  return { cor, alpha }
}

function desenhar(size) {
  const rgba = new Uint8Array(size * size * 4)
  const centro = size / 2

  // A arte de um ícone do macOS não enche a tela: ~82% do lado, com margem à
  // volta. Sem isso fica maior do que os vizinhos na Dock.
  const meioSquircle = size * 0.41
  const raioOrb = size * 0.255

  const passo = 1 / SUPERSAMPLE
  const amostras = SUPERSAMPLE * SUPERSAMPLE

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0

      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const px = x + (sx + 0.5) * passo
          const py = y + (sy + 0.5) * passo
          if (!dentroDoSquircle(px, py, centro, meioSquircle)) continue

          // Fundo: gradiente vertical, mais claro em cima.
          const t = py / size
          let cor = [0, 1, 2].map((c) => mix(FUNDO_TOPO[c], FUNDO_BASE[c], t) / 255)

          const dx = (px - centro) / raioOrb
          const dy = (py - centro) / raioOrb

          // Halo primeiro: o orb translúcido é composto por cima dele, senão o
          // interior transparente deixava ver o fundo sem brilho nenhum.
          const dist = Math.hypot(dx, dy)
          if (dist > 1) {
            const halo = Math.exp(-(dist - 1) * 4.5) * 0.5
            cor = cor.map((v, c) => clamp01(v + (COR_RIM[c] / 255) * halo))
          } else {
            const halo = 0.16 * (1 - dist * 0.5)
            cor = cor.map((v, c) => clamp01(v + (COR_RIM[c] / 255) * halo))
          }

          const orb = corDaEsfera(dx, dy)
          if (orb) {
            cor = cor.map((v, c) => mix(v, orb.cor[c], orb.alpha))
          }

          r += cor[0]
          g += cor[1]
          b += cor[2]
          a += 1
        }
      }

      const i = (y * size + x) * 4
      // Divide pela cobertura, não pelo total: senão as bordas do squircle
      // escureciam em vez de ficarem translúcidas.
      const cobertura = a || 1
      rgba[i] = Math.round((r / cobertura) * 255)
      rgba[i + 1] = Math.round((g / cobertura) * 255)
      rgba[i + 2] = Math.round((b / cobertura) * 255)
      rgba[i + 3] = Math.round((a / amostras) * 255)
    }
  }

  return encodePng(size, size, rgba)
}

// O `iconutil` exige exatamente estes nomes.
const VARIANTES = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024]
]

const iconset = join(RAIZ, 'build', 'icon.iconset')
rmSync(iconset, { recursive: true, force: true })
mkdirSync(iconset, { recursive: true })

// Cada tamanho é desenhado de raiz em vez de reduzido a partir de 1024: a
// 16 px, uma redução do desenho grande fica com o rim esborratado.
const cache = new Map()
for (const [nome, size] of VARIANTES) {
  if (!cache.has(size)) cache.set(size, desenhar(size))
  writeFileSync(join(iconset, nome), cache.get(size))
}

execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(RAIZ, 'build', 'icon.icns')])
rmSync(iconset, { recursive: true, force: true })

// O PNG de 1024 fica para quem precise dele fora do macOS.
writeFileSync(join(RAIZ, 'build', 'icon.png'), cache.get(1024))
console.log('Ícone gerado em build/icon.icns e build/icon.png')
