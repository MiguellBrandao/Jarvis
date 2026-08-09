import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encontrarApp, normalizar } from './appMatch.ts'

/** Uma amostra do que está mesmo instalado num Mac. */
const INSTALADAS = [
  'Spotify',
  'Safari',
  'Safari Technology Preview',
  'Google Chrome',
  'Notas',
  'Calendário',
  'Visual Studio Code',
  'Notion'
]

test('o nome vem do STT, por isso os acentos não contam', () => {
  // "calendario" é o que sai quando se diz "calendário" — o whisper come acentos
  // com regularidade suficiente para isto não ser hipótese.
  assert.equal(encontrarApp('calendario', INSTALADAS), 'Calendário')
  assert.equal(encontrarApp('CALENDÁRIO', INSTALADAS), 'Calendário')
  assert.equal(normalizar('Calendário.app'), 'calendario')
})

test('correspondência exata ganha ao prefixo', () => {
  assert.equal(encontrarApp('safari', INSTALADAS), 'Safari')
})

test('empate no prefixo escolhe a mais curta', () => {
  // Sem esta regra, "safari t" podia abrir qualquer uma das duas.
  assert.equal(encontrarApp('safari t', INSTALADAS), 'Safari Technology Preview')
  assert.equal(encontrarApp('saf', INSTALADAS), 'Safari')
})

test('encontra pelo meio do nome', () => {
  assert.equal(encontrarApp('chrome', INSTALADAS), 'Google Chrome')
  assert.equal(encontrarApp('code', INSTALADAS), 'Visual Studio Code')
})

test('ambiguidade não abre nada', () => {
  // Quem está a ouvir não vê a lista para corrigir: abrir a app errada é pior
  // do que dizer que não se percebeu.
  assert.equal(encontrarApp('not', ['Notas', 'Notion']), null)
})

test('nome que não existe devolve null, não a app mais parecida', () => {
  assert.equal(encontrarApp('fotoshop', INSTALADAS), null)
  assert.equal(encontrarApp('', INSTALADAS), null)
  assert.equal(encontrarApp('   ', INSTALADAS), null)
})
