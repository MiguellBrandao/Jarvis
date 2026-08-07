import type { OrbState } from '../../../shared/orb.js'

/**
 * Aparência de cada estado. Todos os valores são interpolados no tempo
 * (ver `Orb.tsx`), por isso as transições entre estados são contínuas —
 * nunca há um salto de cor ou de forma.
 */
export interface OrbTheme {
  colorA: string // vales
  colorB: string // cristas
  colorRim: string // rim light do fresnel
  noiseScale: number
  noiseSpeed: number
  displace: number // relevo de repouso
  spike: number // quanto os agudos afiam a superfície
  turbulence: number // 0 = ondas, 1 = cristas
  fresnelPower: number
  rimStrength: number
  opacity: number
  rotationSpeed: number
  scale: number
  breathe: number // amplitude da respiração (fração da escala)
  breatheRate: number // Hz
  /** Cor do halo CSS por trás do canvas — substitui o bloom. */
  glow: string
  glowStrength: number
}

export const ORB_THEME: Record<OrbState, OrbTheme> = {
  idle: {
    colorA: '#141539',
    colorB: '#4335a0',
    colorRim: '#7c66e4',
    noiseScale: 1.6,
    noiseSpeed: 0.12,
    displace: 0.035,
    spike: 0,
    turbulence: 0,
    fresnelPower: 2.6,
    rimStrength: 0.85,
    opacity: 0.82,
    rotationSpeed: 0.05,
    scale: 0.9,
    breathe: 0.035,
    breatheRate: 0.22,
    glow: '124, 102, 228',
    glowStrength: 0.3
  },

  listening: {
    colorA: '#06303f',
    colorB: '#22d3ee',
    colorRim: '#7bf0ff',
    noiseScale: 2.0,
    noiseSpeed: 0.34,
    displace: 0.045,
    spike: 0.14,
    turbulence: 0,
    fresnelPower: 2.2,
    rimStrength: 1.15,
    opacity: 1,
    rotationSpeed: 0.13,
    scale: 1,
    breathe: 0.012,
    breatheRate: 0.5,
    glow: '34, 211, 238',
    glowStrength: 0.62
  },

  thinking: {
    colorA: '#241056',
    colorB: '#8b5cf6',
    colorRim: '#cbb6ff',
    noiseScale: 2.9,
    noiseSpeed: 0.95,
    displace: 0.068,
    spike: 0,
    turbulence: 0.68,
    fresnelPower: 2.4,
    rimStrength: 1.05,
    opacity: 1,
    rotationSpeed: 0.6,
    scale: 0.88,
    breathe: 0.02,
    breatheRate: 1.4,
    glow: '139, 92, 246',
    glowStrength: 0.55
  },

  speaking: {
    colorA: '#40200a',
    colorB: '#fbbf24',
    colorRim: '#ffe9a8',
    noiseScale: 2.2,
    noiseSpeed: 0.42,
    displace: 0.05,
    spike: 0.2,
    turbulence: 0.18,
    fresnelPower: 2.1,
    rimStrength: 1.2,
    opacity: 1,
    rotationSpeed: 0.16,
    scale: 1.02,
    breathe: 0.01,
    breatheRate: 0.6,
    glow: '251, 191, 36',
    glowStrength: 0.66
  },

  error: {
    colorA: '#33121a',
    colorB: '#b4545c',
    colorRim: '#f08f96',
    noiseScale: 1.7,
    noiseSpeed: 0.18,
    displace: 0.028,
    spike: 0,
    turbulence: 0,
    fresnelPower: 2.8,
    rimStrength: 0.9,
    opacity: 0.9,
    rotationSpeed: 0.03,
    scale: 0.86,
    breathe: 0.05,
    breatheRate: 1.1,
    glow: '224, 122, 127',
    glowStrength: 0.4
  }
}
