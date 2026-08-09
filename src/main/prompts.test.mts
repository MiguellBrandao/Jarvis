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

test('o prompt do STT leva o nome — sem ele sai "já reviu-se"', () => {
  // Medido nas gravações reais: é a única palavra do prompt que muda resultados.
  // Frases-exemplo além dela sangravam para a transcrição.
  for (const language of ['pt', 'pt-BR', 'en', 'es', 'fr', 'it', 'de']) {
    assert.match(sttPromptFor(language), /Jarvis/, `falta o nome em ${language}`)
  }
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

test('o "senhor" leva frequência e trava de repetição', () => {
  // Sem o número, o modelo põe "senhor" em 8 respostas em 10; sem a trava de
  // repetição, põe-no em todas as seguidas. As duas juntas dão 1–2 em 10.
  const prompt = systemPromptFor('pt', INSTANTE)
  assert.match(prompt, /uma resposta em cada quatro/)
  assert.match(prompt, /nunca em duas respostas seguidas/)
  // A proporção nos exemplos é parte da afinação, não decoração.
  const exemplos = /Registo certo, nesta proporção: (.+)/.exec(prompt)?.[1] ?? ''
  const total = exemplos.split('·').length
  const comSenhor = exemplos.split('·').filter((e) => /senhor/i.test(e)).length
  assert.ok(comSenhor > 0 && comSenhor * 3 <= total, `${comSenhor} de ${total} é proporção errada`)
})

test('a música a tocar entra no prompt, e a ausência dela não deixa buraco', () => {
  // Vai no prompt em vez de ser ferramenta: é o que evita uma segunda ida à rede
  // só para responder "que música é esta?".
  const semMusica = systemPromptFor('pt', INSTANTE)
  assert.doesNotMatch(semMusica, /No Spotify/)

  const comMusica = systemPromptFor('pt', INSTANTE, {
    nome: 'Furioso Oceano',
    artista: 'Jhonas Serra',
    pausado: false
  })
  assert.match(comMusica, /Furioso Oceano/)
  assert.match(comMusica, /Jhonas Serra/)
  assert.doesNotMatch(comMusica, /em pausa/)

  assert.match(
    systemPromptFor('pt', INSTANTE, { nome: 'X', artista: 'Y', pausado: true }),
    /em pausa/
  )
})

test('o prompt manda chamar todas as ferramentas de uma vez', () => {
  // Sem esta linha, "abre o Spotify e a Calculadora" dava uma chamada só em 3
  // tentativas de 3 — o Jarvis fazia metade do pedido e confirmava tudo. Com
  // ela, duas em 3 de 3. Falhar em silêncio é o pior modo de falha desta app.
  assert.match(systemPromptFor('pt', INSTANTE), /TODAS as ferramentas/)
})

test('as regras que protegem a latência continuam lá', () => {
  // A primeira frase curta não é estilo: é o que mantém a resposta a começar
  // em ~400 ms em vez de segundos.
  const prompt = systemPromptFor('pt', INSTANTE)
  assert.match(prompt, /frase curta/)
  assert.match(prompt, /markdown/)
})
