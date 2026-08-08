import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SseParser } from './sse.ts'

/** Alimenta o stream byte a byte, como a rede faz. */
function stream(raw: string): string[] {
  const parser = new SseParser()
  const out: string[] = []
  for (const char of raw) out.push(...parser.push(char))
  const tail = parser.flush()
  if (tail !== null) out.push(tail)
  return out
}

test('CRLF — é o que a API do Gemini devolve', () => {
  // Este é o caso que estava partido: procurar só por \n\n não via nada e o
  // turno acabava com uma resposta vazia, sem erro nenhum.
  assert.deepEqual(stream('data: {"a":1}\r\n\r\ndata: {"a":2}\r\n\r\n'), [
    '{"a":1}',
    '{"a":2}'
  ])
})

test('LF simples', () => {
  assert.deepEqual(stream('data: {"a":1}\n\ndata: {"a":2}\n\n'), ['{"a":1}', '{"a":2}'])
})

test('último evento sem linha em branco final', () => {
  assert.deepEqual(stream('data: {"a":1}\r\n\r\ndata: {"a":2}'), ['{"a":1}', '{"a":2}'])
})

test('evento único, sem terminador', () => {
  assert.deepEqual(stream('data: {"a":1}'), ['{"a":1}'])
})

test('linhas data: múltiplas juntam-se com \\n', () => {
  assert.deepEqual(stream('data: linha1\r\ndata: linha2\r\n\r\n'), ['linha1\nlinha2'])
})

test('ignora comentários e outros campos', () => {
  assert.deepEqual(stream(': keep-alive\r\nevent: ping\r\nid: 7\r\n\r\ndata: {"a":1}\r\n\r\n'), [
    '{"a":1}'
  ])
})

test('só um espaço a seguir aos dois pontos é separador', () => {
  assert.deepEqual(stream('data:  com espaço a mais\r\n\r\n'), [' com espaço a mais'])
})

test('stream vazio não produz eventos', () => {
  assert.deepEqual(stream(''), [])
  assert.deepEqual(stream('\r\n\r\n'), [])
})

test('não parte JSON dividido entre chunks', () => {
  const parser = new SseParser()
  assert.deepEqual(parser.push('data: {"tex'), [])
  assert.deepEqual(parser.push('t":"olá"}\r\n'), [])
  assert.deepEqual(parser.push('\r\n'), ['{"text":"olá"}'])
})
