/**
 * Gera os ícones da menu bar (template images do macOS) sem dependências.
 *
 * Uma template image tem de ser preta com alpha variável — o macOS ignora a cor
 * e inverte-a automaticamente conforme o tema da barra. O nome do ficheiro tem
 * de terminar em `Template` para o Electron a tratar como tal.
 *
 *   node scripts/generate-tray-icon.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodePng } from './png.mjs'

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources')

/** Amostras por eixo dentro de cada pixel, para anti-aliasing. */
const SUPERSAMPLE = 4

/**
 * Alturas das barras, em fração da altura do ícone. Simétricas e com o pico ao
 * centro: lê-se como voz mesmo a 22 px, ao contrário de um círculo, que a esse
 * tamanho é indistinguível de qualquer outro ícone redondo da barra.
 *
 * Nenhuma chega perto de 1: os ícones da menu bar do macOS têm margem, e sem
 * ela este ficava visivelmente maior do que os do sistema ao lado.
 */
const BARS = [0.28, 0.5, 0.72, 0.5, 0.28]

/** Distância a um segmento de reta — dá barras com extremidades arredondadas. */
function distanceToSegment(px, py, x, y0, y1) {
  const clampedY = Math.max(y0, Math.min(y1, py))
  return Math.hypot(px - x, py - clampedY)
}

/**
 * Desenha um medidor de áudio: cinco barras verticais de extremidades
 * arredondadas. Todas as medidas são em fração do tamanho, para escalar entre
 * @1x e @2x.
 */
function drawMeter(size) {
  const rgba = new Uint8Array(size * size * 4)
  const c = size / 2

  const radius = size * 0.058
  const gap = size * 0.093
  const pitch = radius * 2 + gap
  const firstX = c - (pitch * (BARS.length - 1)) / 2

  // Centro de cada barra e meio-comprimento do seu eixo (o raio faz o resto).
  const bars = BARS.map((height, i) => {
    const half = Math.max(0, (size * height) / 2 - radius)
    return { x: firstX + i * pitch, y0: c - half, y1: c + half }
  })

  const step = 1 / SUPERSAMPLE
  const samples = SUPERSAMPLE * SUPERSAMPLE

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const px = x + (sx + 0.5) * step
          const py = y + (sy + 0.5) * step
          if (bars.some((b) => distanceToSegment(px, py, b.x, b.y0, b.y1) <= radius)) hits++
        }
      }
      const i = (y * size + x) * 4
      // Template image: RGB a preto, só o alpha importa.
      rgba[i] = 0
      rgba[i + 1] = 0
      rgba[i + 2] = 0
      rgba[i + 3] = Math.round((hits / samples) * 255)
    }
  }

  return encodePng(size, size, rgba)
}

mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(join(OUT_DIR, 'trayTemplate.png'), drawMeter(22))
writeFileSync(join(OUT_DIR, 'trayTemplate@2x.png'), drawMeter(44))
console.log('Ícones da tray gerados em resources/')
