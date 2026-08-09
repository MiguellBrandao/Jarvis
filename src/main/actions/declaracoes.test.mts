import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACOES_MUSICA, ferramentasPara } from './declaracoes.ts'

const APPS = ['Notes', 'Calendar', 'Spotify', 'Visual Studio Code']

function ferramenta(nome: string, apps: readonly string[]): Record<string, any> {
  return ferramentasPara(apps).find((f) => f.name === nome) as Record<string, any>
}

test('as apps instaladas entram como enum, a abrir e a fechar', () => {
  // É isto que impede o modelo de inventar uma app — e o que lhe dá o nome real
  // quando quem fala diz "as notas" e a app se chama "Notes".
  for (const nome of ['abrirApp', 'fecharApp']) {
    assert.deepEqual(ferramenta(nome, APPS)['parameters'].properties.nome.enum, APPS, nome)
  }
})

test('sem apps não fica um enum vazio', () => {
  // Um `enum: []` tornaria a ferramenta impossível de chamar. Melhor deixar
  // texto livre e falhar depois, com uma desculpa dita em voz alta.
  assert.equal(ferramenta('abrirApp', [])['parameters'].properties.nome.enum, undefined)
  assert.equal(ferramenta('fecharApp', [])['parameters'].properties.nome.enum, undefined)
})

test('todas as ferramentas pedem o que dizer em voz alta', () => {
  // O campo `resposta` é o que evita a segunda ida à rede: a ação e as palavras
  // vêm na mesma chamada.
  for (const ferramenta of ferramentasPara(APPS)) {
    const params = ferramenta.parameters as Record<string, any>
    assert.ok(params.properties.resposta, `${ferramenta.name} não pede resposta`)
    assert.ok(params.required.includes('resposta'), `${ferramenta.name}: resposta é opcional`)
  }
})

test('o controlo de música é um menu fechado', () => {
  // Nenhuma ferramenta aceita texto que vire comando. O modelo escolhe de uma
  // lista; os scripts são constantes escritas à mão.
  const musica = ferramentasPara(APPS).find((f) => f.name === 'controlarMusica')!
  const acoes = (musica.parameters as Record<string, any>).properties.acao.enum
  assert.deepEqual(acoes, [...ACOES_MUSICA])
  assert.ok(acoes.length > 0)
})
