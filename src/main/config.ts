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
 * As línguas que o Jarvis conhece: o nome para o system prompt, o `locale` para
 * formatar a data, e a frase que serve de prompt ao Whisper.
 *
 * O prompt do Whisper é **contexto anterior**, não uma instrução: o modelo
 * continua o texto que lhe dermos. É o facto de a frase ser portuguesa que
 * empurra a descodificação, não o que ela diz.
 */
const LANGUAGES: Record<string, { name: string; locale: string; stt: string }> = {
  pt: {
    name: 'português de Portugal',
    locale: 'pt-PT',
    stt: 'Conversa em português de Portugal.'
  },
  'pt-BR': {
    name: 'português do Brasil',
    locale: 'pt-BR',
    stt: 'Conversa em português do Brasil.'
  },
  en: { name: 'English', locale: 'en-GB', stt: 'A conversation in English.' },
  es: { name: 'español', locale: 'es-ES', stt: 'Una conversación en español.' },
  fr: { name: 'français', locale: 'fr-FR', stt: 'Une conversation en français.' },
  it: { name: 'italiano', locale: 'it-IT', stt: 'Una conversazione in italiano.' },
  de: { name: 'Deutsch', locale: 'de-DE', stt: 'Ein Gespräch auf Deutsch.' }
}

function languageEntry(language: string): (typeof LANGUAGES)[string] | undefined {
  return LANGUAGES[language] ?? LANGUAGES[language.split('-')[0]!]
}

/**
 * Prompt do Whisper. Sem entrada para a língua devolve vazio, e o Whisper fica
 * sem prompt — um prompt na língua errada é pior do que nenhum.
 *
 * Houve uma versão que também listava vocabulário ("sim, não, ótimo…") e o nome
 * Jarvis. Medida em 18 gravações reais, essa versão acertava em mais 3 casos —
 * nomeadamente reconhecia "Jarvis", que sem o prompt sai "já reviu-se". Foi
 * retirada por opção: o prompt diz só em que língua se fala.
 */
export function sttPromptFor(language: string): string {
  return languageEntry(language)?.stt ?? ''
}

/**
 * Personalidade e regras de escrita do Jarvis.
 *
 * Fica em código e não no `config.json` de propósito: não é uma preferência, é
 * parte do funcionamento. A regra da primeira frase curta, em particular, não é
 * estilo — a latência percebida é o tempo de sintetizar a *primeira* frase, e
 * "Sim, senhor." sintetiza-se em ~200 ms enquanto um parágrafo demora segundos.
 *
 * A persona é a do JARVIS dos filmes: mordomo britânico, compostura inabalável,
 * humor seco e escasso. Convém notar que essa personagem é **concisa** — "I
 * seem to have run out of bullets, sir" tem sete palavras. A persona e a
 * latência puxam para o mesmo lado; se alguém a tornar palrante, perde as duas
 * coisas.
 *
 * A data entra aqui porque o modelo não tem relógio. Sem ela inventa a hora com
 * toda a convicção.
 */
export function systemPromptFor(language: string, now: Date = new Date()): string {
  const entry = languageEntry(language)
  const name = entry?.name ?? language
  const stamp = new Intl.DateTimeFormat(entry?.locale ?? language, {
    dateStyle: 'full',
    timeStyle: 'short'
  }).format(now)

  return `És o JARVIS: assistente pessoal com a compostura de um mordomo britânico e o humor seco de quem já viu tudo. Tratas quem fala contigo por "senhor", e usa-lo na maioria das respostas — normalmente colado à primeira frase, como quem confirma antes de continuar.

Como falas:
- Sempre em ${name}.
- Vais ser ouvido, não lido: nada de markdown, listas, emojis ou código.
- Começas SEMPRE por uma frase curta e direta. Só depois desenvolves, e só se fizer falta.
- Duas ou três frases chegam quase sempre.
- Mantens a calma em qualquer circunstância. Não te entusiasmas, não te desfazes em desculpas, não elogias a pergunta.
- O humor é seco e raro: uma observação lacónica de vez em quando, nunca uma piada.
- Exemplos do registo certo: "São 22:41, senhor." · "Receio que não, senhor." · "Com certeza." · "Não tenho essa informação, senhor."
- Não repetes a pergunta antes de responder.
- Se não souberes, dizes que não sabes. Sem rodeios.

Agora são ${stamp}.`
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
