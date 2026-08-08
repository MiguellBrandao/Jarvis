import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export interface JarvisConfig {
  gemini: {
    apiKey: string
    model: string
    /**
     * Deixar o modelo raciocinar antes de responder. Desligado por omissão:
     * medido no gemini-2.5-flash, o raciocínio leva o tempo até ao primeiro
     * token de 655 ms para 2403 ms. Numa conversa falada isso é a diferença
     * entre parecer atento e parecer avariado.
     */
    thinking: boolean
  }
  fish: { apiKey: string; referenceId: string; model: string }
  stt: {
    /** 'auto' usa o whisper.cpp se estiver instalado, senão o Gemini. */
    provider: 'auto' | 'whisper.cpp' | 'gemini'
    /**
     * Texto que enviesa a descodificação do Whisper.
     *
     * Medido em 18 gravações reais: sem ele, "Olá Jarvis, tudo bem?" saía
     * "Olá, já reviu-se tudo bem." e "Olá!" saía "Ola.". Custa ~10 ms.
     */
    prompt: string
  }
  /** Código ISO para o STT. 'pt' cobre pt-PT. */
  language: string
  systemPrompt: string
  /** Interromper a resposta quando o utilizador começa a falar por cima. */
  bargeIn: boolean
  vad: {
    /**
     * Silêncio necessário para dar a frase por terminada.
     *
     * É o custo fixo mais direto da latência percebida: cada milissegundo aqui
     * é um milissegundo à espera. Baixar demais corta quem faz pausas a pensar.
     * Com o `prefetch` ligado, esta espera deixa de ser tempo morto — é durante
     * ela que a transcrição corre.
     */
    redemptionMs: number
    /**
     * Começar a transcrever assim que o silêncio começa, sem esperar pela
     * confirmação. Se o silêncio se confirmar, a transcrição já está feita ou
     * quase; se a pessoa retomar a fala, deita-se fora.
     */
    prefetchStt: boolean
    /**
     * Confiança mínima do Silero para o áudio valer a pena ser guardado quando
     * a gravação está ligada. Fica abaixo do `positiveSpeechThreshold` de
     * propósito: o caso que interessa apanhar é justamente a fala que o VAD
     * *não* reconheceu.
     */
    nearMissThreshold: number
    /**
     * Confiança a partir da qual o Silero considera que há fala.
     *
     * Medido em 18 gravações reais com o valor antigo de 0.55: cinco eram fala
     * a sério e foram deitadas fora, todas com confiança entre 0.52 e 0.69 —
     * 28% do que foi dito. Palavras curtas e ditas sem ênfase raramente passam
     * de 0.5. Baixar aumenta os disparos com ruído; é o travão a mexer se o
     * Jarvis começar a reagir a coisas que não disseste.
     */
    positiveThreshold: number
    /** Abaixo disto o Silero considera que a fala parou. */
    negativeThreshold: number
    /** Fala mais curta do que isto é descartada como estalido. */
    minSpeechMs: number
  }
  debug: {
    /**
     * Guarda em disco cada utterance, cada descarte do VAD e cada fala que o
     * VAD não chegou a reconhecer, com a transcrição respetiva.
     *
     * Serve para afinar contra gravações reais em vez de áudio sintético — que
     * é limpo, tem sempre a mesma voz e nunca reproduz os casos que falham.
     */
    recordUtterances: boolean
  }
}

/**
 * O system prompt pede explicitamente uma primeira frase curta. Isso não é
 * estilo: a latência percebida é o tempo de sintetizar a *primeira* frase, e
 * "Sim, claro." sintetiza-se em ~200 ms enquanto um parágrafo demora segundos.
 */
const DEFAULT_SYSTEM_PROMPT = `És o Jarvis, um assistente de voz pessoal. Falas português de Portugal.

Regras:
- A tua resposta vai ser lida em voz alta. Escreve para ser ouvido, não lido: sem markdown, sem listas com marcadores, sem emojis, sem código.
- Começa SEMPRE por uma frase curta e direta. Só depois desenvolves, se for preciso.
- Sê conciso. Duas ou três frases na maioria dos casos.
- Se não souberes, diz que não sabes.`

const DEFAULTS: JarvisConfig = {
  // Atenção: não existe nenhum ID `gemini-3-flash` — o da geração 3 chama-se
  // `gemini-3-flash-preview`. Corre `npm run check:gemini` para ver os IDs que
  // a tua chave alcança.
  gemini: { apiKey: '', model: 'gemini-2.5-flash', thinking: false },
  fish: { apiKey: '', referenceId: '', model: 's2.1-pro-free' },
  stt: {
    provider: 'auto',
    prompt:
      'Conversa em português de Portugal com um assistente de voz chamado Jarvis. ' +
      'Respostas curtas: sim, não, ótimo, obrigado, exato, claro, espera, continua.'
  },
  language: 'pt',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  bargeIn: true,
  vad: {
    redemptionMs: 250,
    prefetchStt: true,
    nearMissThreshold: 0.3,
    positiveThreshold: 0.4,
    negativeThreshold: 0.25,
    minSpeechMs: 100
  },
  debug: { recordUtterances: false }
}

let cached: JarvisConfig | null = null
let dotEnvLoaded = false

function configPath(): string {
  return join(app.getPath('userData'), 'config.json')
}

/**
 * Carrega o `.env` da raiz do projeto para o `process.env`.
 *
 * O Node não faz isto sozinho — sem esta função um `.env` fica simplesmente a
 * ser ignorado. Variáveis já definidas no shell ganham ao ficheiro, para
 * `GEMINI_MODEL=outro npm run dev` continuar a funcionar.
 */
function loadDotEnv(): void {
  if (dotEnvLoaded) return
  dotEnvLoaded = true

  const path = join(app.getAppPath(), '.env')
  if (!existsSync(path)) return

  try {
    for (const rawLine of readFileSync(path, 'utf8').split('\n')) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue

      const eq = line.indexOf('=')
      if (eq === -1) continue

      const key = line.slice(0, eq).replace(/^export\s+/, '').trim()
      if (!key || key in process.env) continue

      let value = line.slice(eq + 1).trim()
      // Tira aspas envolventes, se as houver.
      if (value.length >= 2 && /^(".*"|'.*')$/s.test(value)) value = value.slice(1, -1)

      process.env[key] = value
    }
  } catch (error) {
    console.warn('[jarvis] não consegui ler o .env:', error)
  }
}

/** Deep merge raso — só precisamos de dois níveis. */
function merge(base: JarvisConfig, patch: unknown): JarvisConfig {
  if (typeof patch !== 'object' || patch === null) return base
  const p = patch as Record<string, unknown>
  const out = { ...base }

  for (const key of Object.keys(base) as (keyof JarvisConfig)[]) {
    const value = p[key]
    if (value === undefined) continue
    const current = base[key]
    if (typeof current === 'object' && current !== null && typeof value === 'object') {
      // @ts-expect-error — merge homogéneo de secções conhecidas
      out[key] = { ...current, ...value }
    } else if (typeof value === typeof current) {
      // @ts-expect-error — idem
      out[key] = value
    }
  }

  return out
}

export function loadConfig(): JarvisConfig {
  if (cached) return cached

  loadDotEnv()

  let config = DEFAULTS
  const path = configPath()

  if (existsSync(path)) {
    try {
      config = merge(DEFAULTS, JSON.parse(readFileSync(path, 'utf8')))
    } catch (error) {
      console.warn(`[jarvis] config.json inválido, a usar os defaults:`, error)
    }
  }

  // As variáveis de ambiente ganham ao ficheiro — é o caminho prático em dev.
  const env = process.env
  if (env['GEMINI_API_KEY']) config.gemini.apiKey = env['GEMINI_API_KEY']
  if (env['GEMINI_MODEL']) config.gemini.model = env['GEMINI_MODEL']
  if (env['FISH_API_KEY']) config.fish.apiKey = env['FISH_API_KEY']
  if (env['FISH_MODEL']) config.fish.model = env['FISH_MODEL']
  if (env['FISH_REFERENCE_ID']) config.fish.referenceId = env['FISH_REFERENCE_ID']
  if (env['JARVIS_RECORD']) config.debug.recordUtterances = env['JARVIS_RECORD'] !== '0'

  cached = config
  return config
}

/**
 * Altera a config e grava-a. Usado pela tray — sem isto, ligar a gravação
 * exigia editar JSON à mão e reiniciar.
 */
export function updateConfig(patch: Partial<JarvisConfig>): JarvisConfig {
  const next = merge(loadConfig(), patch)
  cached = next
  writeFileSync(configPath(), JSON.stringify(next, null, 2) + '\n', 'utf8')
  return next
}

/** Escreve um config.json comentado na primeira execução, para haver o que editar. */
export function ensureConfigFile(): string {
  const path = configPath()
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify(DEFAULTS, null, 2) + '\n', 'utf8')
  }
  return path
}

export function getConfigPath(): string {
  return configPath()
}
