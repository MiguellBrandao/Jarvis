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
import { crc32, deflateSync } from 'node:zlib'

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources')

/** Amostras por eixo dentro de cada pixel, para anti-aliasing. */
const SUPERSAMPLE = 4

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** Codifica RGBA (Uint8Array, 4 bytes por pixel) em PNG. */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  // Cada scanline é prefixada com o byte de filtro (0 = None).
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1
    )
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * Desenha o orb: um anel exterior com um ponto cheio no centro.
 * Todas as medidas são em fração do tamanho, para escalar entre @1x e @2x.
 */
function drawOrb(size) {
  const rgba = new Uint8Array(size * size * 4)
  const c = size / 2
  const ringOuter = size * 0.44
  const ringInner = ringOuter - size * 0.075
  const dot = size * 0.15

  const step = 1 / SUPERSAMPLE
  const samples = SUPERSAMPLE * SUPERSAMPLE

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const px = x + (sx + 0.5) * step - c
          const py = y + (sy + 0.5) * step - c
          const d = Math.hypot(px, py)
          if ((d <= ringOuter && d >= ringInner) || d <= dot) hits++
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
writeFileSync(join(OUT_DIR, 'trayTemplate.png'), drawOrb(22))
writeFileSync(join(OUT_DIR, 'trayTemplate@2x.png'), drawOrb(44))
console.log('Ícones da tray gerados em resources/')
