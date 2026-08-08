/**
 * Lista os modelos Gemini disponíveis para a tua chave e diz se o que está
 * configurado existe. Os IDs mudam com frequência — em vez de adivinhar, pergunta.
 *
 *   GEMINI_API_KEY=... npm run check:gemini
 */
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const CONFIG = join(
  homedir(),
  'Library/Application Support/jarvis/config.json'
)

/**
 * Mesma regra do `src/main/config.ts`: o `.env` da raiz é carregado, mas quem
 * já estiver definido no shell ganha.
 */
function loadDotEnv() {
  const path = join(ROOT, '.env')
  if (!existsSync(path)) return

  for (const rawLine of readFileSync(path, 'utf8').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const eq = line.indexOf('=')
    if (eq === -1) continue

    const key = line.slice(0, eq).replace(/^export\s+/, '').trim()
    if (!key || key in process.env) continue

    let value = line.slice(eq + 1).trim()
    if (value.length >= 2 && /^(".*"|'.*')$/s.test(value)) value = value.slice(1, -1)
    process.env[key] = value
  }
}

loadDotEnv()

function readConfig() {
  if (!existsSync(CONFIG)) return {}
  try {
    return JSON.parse(readFileSync(CONFIG, 'utf8'))
  } catch {
    return {}
  }
}

const config = readConfig()
const apiKey = process.env.GEMINI_API_KEY || config.gemini?.apiKey
const configured = process.env.GEMINI_MODEL || config.gemini?.model || 'gemini-3-flash'

if (!apiKey) {
  console.error(
    `Sem API key. Define GEMINI_API_KEY, ou o campo gemini.apiKey em:\n  ${CONFIG}`
  )
  process.exit(1)
}

const response = await fetch(
  'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
  { headers: { 'x-goog-api-key': apiKey } }
)

if (!response.ok) {
  console.error(`A API devolveu ${response.status}:\n${await response.text()}`)
  process.exit(1)
}

const { models = [] } = await response.json()

const usable = models
  .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
  .map((m) => m.name.replace(/^models\//, ''))
  .sort()

const flash = usable.filter((id) => id.includes('flash'))

console.log(`\nModelos "flash" disponíveis (${flash.length}):`)
for (const id of flash) {
  console.log(`  ${id === configured ? '→' : ' '} ${id}`)
}

console.log(`\nConfigurado: ${configured}`)
if (!usable.includes(configured)) {
  console.log('✗ NÃO existe para esta chave. Escolhe um da lista acima e mete em:')
  console.log(`  ${CONFIG}  →  gemini.model`)
  process.exit(1)
}
console.log('✓ existe e suporta generateContent.')

// Estar na lista não prova que gera: a quota, os safety settings e a região
// só se manifestam num pedido a sério.
const started = Date.now()
const generation = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/${configured}:generateContent`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Responde só com a palavra: pronto' }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 512 }
    })
  }
)

if (!generation.ok) {
  console.log(`\n✗ o pedido de geração falhou (${generation.status}):`)
  console.log(await generation.text())
  process.exit(1)
}

const payload = await generation.json()
const text = (payload.candidates?.[0]?.content?.parts ?? [])
  .map((part) => part.text ?? '')
  .join('')
  .trim()

console.log(`✓ gerou em ${Date.now() - started} ms: ${JSON.stringify(text)}`)
