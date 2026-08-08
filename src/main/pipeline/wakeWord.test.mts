import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchWakeWord } from './wakeWord.ts'

const match = (text: string): string | null => matchWakeWord(text, 'jarvis')?.rest ?? null

test('reconhece a palavra tal e qual', () => {
  assert.equal(match('Jarvis'), '')
  assert.equal(match('jarvis'), '')
})

test('tolera o que o whisper realmente escreve', () => {
  // Todas estas saíram das gravações reais.
  assert.equal(match('járvis'), '')
  assert.equal(match('Jervis'), '')
  assert.equal(match('Jarvis.'), '')
})

test('separa o comando dito na mesma respiração', () => {
  assert.equal(match('Jarvis, que horas são?'), 'que horas são?')
  assert.equal(match('Jarvis que horas são?'), 'que horas são?')
  assert.equal(match('jarvis... liga a música'), 'liga a música')
})

test('preserva a pontuação e as maiúsculas do resto', () => {
  assert.equal(match('Jarvis, o que é a Fotossíntese?'), 'o que é a Fotossíntese?')
})

test('aceita a palavra logo a seguir a ruído transcrito', () => {
  // "Olá Jarvis, tudo bem?" é o caso mais comum de todos.
  assert.equal(match('Olá Jarvis, tudo bem?'), 'tudo bem?')
})

test('não ativa com a palavra a meio da frase', () => {
  // Senão, falar sobre o Jarvis a alguém abria o orb.
  assert.equal(match('Ontem estive a falar com o Jarvis sobre isso'), null)
})

test('não ativa com palavras só parecidas', () => {
  assert.equal(match('Chaves'), null)
  assert.equal(match('Marvis Jr'), null)
  assert.equal(match('carros'), null)
  assert.equal(match('Nada'), null)
})

test('ignora texto vazio', () => {
  assert.equal(match(''), null)
  assert.equal(match('   '), null)
})

test('palavras curtas exigem correspondência exata', () => {
  // Com tolerância, um nome de quatro letras casava com meio dicionário.
  assert.equal(matchWakeWord('ana', 'ana')?.rest, '')
  assert.equal(matchWakeWord('uma', 'ana'), null)
})

test('a palavra de ativação é configurável', () => {
  assert.equal(matchWakeWord('Computador, liga a luz', 'computador')?.rest, 'liga a luz')
  assert.equal(matchWakeWord('Jarvis, liga a luz', 'computador'), null)
})
