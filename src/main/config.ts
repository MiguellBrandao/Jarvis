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
  /** 'auto' usa o whisper.cpp se estiver instalado, senão o Gemini. */
  stt: { provider: 'auto' | 'whisper.cpp' | 'gemini' }
  /**
   * Código ISO para o STT. 'pt' cobre pt-PT.
   *
   * Também decide o prompt do Whisper — ver `sttPromptFor`.
   */
  language: string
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
}

/**
 * Personalidade e regras de escrita do Jarvis.
 *
 * Fica em código e não no `config.json` de propósito: não é uma preferência,
 * é parte do funcionamento. A regra da primeira frase curta, em particular,
 * não é estilo — a latência percebida é o tempo de sintetizar a *primeira*
 * frase, e "Sim, claro." sintetiza-se em ~200 ms enquanto um parágrafo demora
 * segundos. Mudá-la sem perceber isso torna o Jarvis lento a responder.
 */
export const SYSTEM_PROMPT = `És o Jarvis, um assistente de voz pessoal. Falas português de Portugal.

Regras:
- A tua resposta vai ser lida em voz alta. Escreve para ser ouvido, não lido: sem markdown, sem listas com marcadores, sem emojis, sem código.
- Começa SEMPRE por uma frase curta e direta. Só depois desenvolves, se for preciso.
- Sê conciso. Duas ou três frases na maioria dos casos.
- Se não souberes, diz que não sabes.`

/**
 * Prompt do Whisper, derivado da língua configurada.
 *
 * O `prompt` do Whisper é **contexto anterior**, não uma instrução: o modelo
 * continua o texto que lhe dermos. Por isso a frase é escrita na própria língua
 * — é o facto de ser português que empurra a descodificação para português,
 * não o que a frase diz.
 *
 * Sem entrada para a língua devolve vazio, e o Whisper fica sem prompt. É o
 * comportamento seguro: um prompt na língua errada é pior do que nenhum.
 *
 * Houve uma versão que também listava vocabulário ("sim, não, ótimo…") e o nome
 * Jarvis. Medida em 18 gravações reais, essa versão acertava em mais 3 casos —
 * nomeadamente reconhecia "Jarvis", que sem o prompt sai "já reviu-se". Foi
 * retirada por opção: o prompt passa a dizer só em que língua se fala.
 */
const CONVERSATION_PHRASE: Record<string, string> = {
  pt: 'Conversa em português de Portugal.',
  'pt-BR': 'Conversa em português do Brasil.',
  en: 'A conversation in English.',
  es: 'Una conversación en español.',
  fr: 'Une conversation en français.',
  it: 'Una conversazione in italiano.',
  de: 'Ein Gespräch auf Deutsch.'
}

export function sttPromptFor(language: string): string {
  return CONVERSATION_PHRASE[language] ?? CONVERSATION_PHRASE[language.split('-')[0]!] ?? ''
}

const DEFAULTS: JarvisConfig = {
  // Atenção: não existe nenhum ID `gemini-3-flash` — o da geração 3 chama-se
  // `gemini-3-flash-preview`. Corre `npm run check:gemini` para ver os IDs que
  // a tua chave alcança.
  gemini: { apiKey: '', model: 'gemini-2.5-flash', thinking: false },
  fish: { apiKey: '', referenceId: '', model: 's2.1-pro-free' },
  stt: { provider: 'auto' },
  language: 'pt',
  bargeIn: true,
  vad: {
    redemptionMs: 250,
    prefetchStt: true,
    positiveThreshold: 0.4,
    negativeThreshold: 0.25,
    minSpeechMs: 100
  }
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

  cached = config
  return config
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
