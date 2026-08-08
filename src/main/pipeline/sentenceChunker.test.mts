import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SentenceChunker } from './sentenceChunker.ts'

/**
 * Alimenta o chunker caractere a caractere, como o LLM faz.
 *
 * Testar com o texto todo de uma vez esconde a classe de bugs que interessa:
 * no instante em que um '.' chega, ainda não se sabe se o que vem a seguir é
 * um dígito, mais um ponto ou aspas de fecho.
 */
function stream(text: string): string[] {
  const chunker = new SentenceChunker()
  const out: string[] = []
  for (const char of text) out.push(...chunker.push(char))
  const tail = chunker.flush()
  if (tail) out.push(tail)
  return out
}

test('corta em pontos finais', () => {
  assert.deepEqual(stream('Sim, claro. Amanhã faz sol em Lisboa.'), [
    'Sim, claro.',
    'Amanhã faz sol em Lisboa.'
  ])
})

test('não perde texto nenhum', () => {
  const text =
    'Boa pergunta! Deixa-me pensar... Acho que sim. Mas depende de várias coisas, ' +
    'nomeadamente do tempo que tiveres disponível para isso; caso contrário, não.'
  assert.equal(stream(text).join(' '), text)
})

test('frases curtas saem sozinhas — é isso que define a latência percebida', () => {
  // "Sim." vai para o TTS enquanto o modelo ainda escreve o resto. Agrupá-la
  // com a frase seguinte adiava o início do áudio em segundos.
  assert.deepEqual(stream('Sim. Baseando-me nos dados que me deste, parece-me que sim.'), [
    'Sim.',
    'Baseando-me nos dados que me deste, parece-me que sim.'
  ])
})

test('não corta a meio de um decimal', () => {
  assert.deepEqual(stream('O valor é 3.5 graus acima do normal.'), [
    'O valor é 3.5 graus acima do normal.'
  ])
})

test('não corta a meio de uma hora', () => {
  // Desde que o Jarvis sabe a hora, isto é dos casos mais frequentes. Sem a
  // guarda, saía dito como "São 22:" e depois "40, senhor."
  assert.deepEqual(stream('São 22:40, senhor. Alguma coisa mais?'), [
    'São 22:40, senhor.',
    'Alguma coisa mais?'
  ])
})

test('dois pontos continuam a terminar frase fora de um número', () => {
  assert.deepEqual(stream('Uma coisa: já está feito.'), ['Uma coisa:', 'já está feito.'])
})

test('não corta em abreviaturas', () => {
  assert.deepEqual(stream('Falei com o Dr. Silva sobre isso ontem à tarde.'), [
    'Falei com o Dr. Silva sobre isso ontem à tarde.'
  ])
})

test('absorve pontuação de fecho colada ao terminador', () => {
  assert.deepEqual(stream('Ele disse "está bem." E foi-se embora dali para fora.'), [
    'Ele disse "está bem."',
    'E foi-se embora dali para fora.'
  ])
})

test('reticências não são três cortes', () => {
  assert.deepEqual(stream('Espera... Já sei o que se passa aqui.'), [
    'Espera...',
    'Já sei o que se passa aqui.'
  ])
})

test('corta texto longo sem pontuação, sem partir palavras', () => {
  const text = 'palavra '.repeat(40).trim()
  const parts = stream(text)

  assert.ok(parts.length > 1, 'devia ter cortado')
  assert.ok(
    parts.every((part) => /^(palavra )*palavra$/.test(part)),
    `partiu uma palavra a meio: ${JSON.stringify(parts)}`
  )
  assert.equal(parts.join(' '), text)
})

test('numeração não conta como fim de frase', () => {
  assert.deepEqual(stream('1. Primeiro isto e depois aquilo.'), [
    '1. Primeiro isto e depois aquilo.'
  ])
})

test('flush devolve o que sobrou sem terminador', () => {
  const chunker = new SentenceChunker()
  assert.deepEqual(chunker.push('Uma frase completa aqui. E outra a meio'), [
    'Uma frase completa aqui.'
  ])
  assert.equal(chunker.flush(), 'E outra a meio')
  assert.equal(chunker.flush(), null)
})
