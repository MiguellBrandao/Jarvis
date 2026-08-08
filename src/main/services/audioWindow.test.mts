import assert from 'node:assert/strict'
import { test } from 'node:test'
import { audioContextFor } from './audioWindow.ts'

/**
 * O modo de falha que estas asserções protegem não é degradação suave: com o
 * contexto curto demais, o Whisper entra em ciclos de repetição e devolve lixo,
 * demorando *mais* do que com a janela completa. Medido no M4: 12 s de áudio
 * com audio_ctx=512 → 5789 ms e "por... por... por...". Com 1024 → 833 ms e a
 * transcrição correta.
 */

/** Frames mínimos para cobrir a duração, sem margem nenhuma. */
const bare = (seconds: number): number => seconds * 50

test('frases curtas usam o mínimo — é onde está o ganho', () => {
  // Medido: 916 ms com a janela completa, 321 ms com 512.
  assert.equal(audioContextFor(1.1), 512)
  assert.equal(audioContextFor(2), 512)
})

test('a margem cobre sempre a duração real', () => {
  for (const seconds of [1, 2, 4, 8, 12, 16, 20, 25]) {
    const ctx = audioContextFor(seconds)
    assert.ok(
      ctx >= bare(seconds),
      `${seconds}s precisa de ${bare(seconds)} frames, devolveu ${ctx}`
    )
  }
})

test('12 s ficam acima do valor que produziu lixo', () => {
  assert.ok(audioContextFor(12) > 768, `devolveu ${audioContextFor(12)}`)
})

test('nunca ultrapassa a janela de 30 s do encoder', () => {
  assert.equal(audioContextFor(30), 1500)
  assert.equal(audioContextFor(120), 1500)
})

test('cresce com a duração', () => {
  const values = [2, 6, 10, 14, 18].map(audioContextFor)
  for (let i = 1; i < values.length; i++) {
    assert.ok(values[i]! >= values[i - 1]!, `não é monótono: ${values.join(', ')}`)
  }
})

test('duração inválida não rebenta', () => {
  assert.equal(audioContextFor(0), 512)
  assert.equal(audioContextFor(-5), 512)
})
