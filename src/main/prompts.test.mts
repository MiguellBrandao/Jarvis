import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sttPromptFor, systemPromptFor } from './prompts.ts'

/** Um instante fixo, para as asserções não dependerem de quando os testes correm. */
const INSTANTE = new Date('2026-08-08T22:41:00Z')

test('o prompt do STT é escrito na própria língua', () => {
  // É o facto de a frase ser portuguesa que empurra a descodificação para
  // português — o prompt do Whisper é contexto anterior, não instrução.
  assert.match(sttPromptFor('pt'), /português de Portugal/)
  assert.match(sttPromptFor('en'), /English/)
})

test('língua desconhecida não inventa prompt', () => {
  // Vazio deixa o Whisper sem prompt, que é melhor do que um na língua errada.
  assert.equal(sttPromptFor('sv'), '')
  assert.equal(sttPromptFor(''), '')
})

test('variantes caem na língua base', () => {
  assert.equal(sttPromptFor('pt-PT'), sttPromptFor('pt'))
  assert.match(sttPromptFor('en-US'), /English/)
})

test('pt-BR não é tratado como pt-PT', () => {
  assert.match(sttPromptFor('pt-BR'), /português do Brasil/)
})

test('o system prompt leva a hora — o modelo não tem relógio', () => {
  const prompt = systemPromptFor('pt', INSTANTE)
  assert.match(prompt, /22:41|23:41/) // conforme o fuso de quem corre os testes
  assert.match(prompt, /2026/)
})

test('o system prompt diz a língua configurada', () => {
  assert.match(systemPromptFor('pt', INSTANTE), /português de Portugal/)
  assert.match(systemPromptFor('fr', INSTANTE), /français/)
})

test('a data é formatada no locale da língua, não no do sistema', () => {
  assert.match(systemPromptFor('pt', INSTANTE), /agosto/i)
  assert.match(systemPromptFor('en', INSTANTE), /August/)
})

test('língua desconhecida ainda produz um prompt utilizável', () => {
  // Sem entrada no mapa, o código da língua serve de nome e de locale.
  const prompt = systemPromptFor('sv', INSTANTE)
  assert.match(prompt, /JARVIS/)
  assert.match(prompt, /2026/)
})

test('as regras que protegem a latência continuam lá', () => {
  // A primeira frase curta não é estilo: é o que mantém a resposta a começar
  // em ~400 ms em vez de segundos.
  const prompt = systemPromptFor('pt', INSTANTE)
  assert.match(prompt, /frase curta/)
  assert.match(prompt, /markdown/)
})
