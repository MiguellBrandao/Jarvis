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
     *
     * **O prefetch só paga parte.** A espera é aproveitada para transcrever,
     * mas a transcrição de uma frase curta já cabia nos 250 ms: medido a 250,
     * 400, 500 e 700 ms com o mesmo áudio, o que sobra no caminho crítico anda
     * entre 0 e 50 ms em todos eles. Subir de 250 para 400 recupera esses ~50 ms
     * e acrescenta 150 de silêncio, ou seja custa ~100 ms líquidos.
     *
     * Atenção ao medir: o `concluído em Xms` do self-test **não** inclui esta
     * espera — ela acontece antes de o cronómetro do turno arrancar. Um turno
     * que continue a fechar em ~1,0 s não quer dizer que a mudança foi de graça.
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
    /**
     * Abaixo disto o Silero considera que a fala parou, e começa a contar o
     * `redemptionMs`.
     *
     * É este, e não o `redemptionMs`, o botão para quem é interrompido a meio
     * da frase. A meio de uma frase a confiança não cai a zero — cai para um
     * valor baixo mas não nulo, numa inspiração ou numa sílaba dita sem ênfase.
     * Se esse valor ficar abaixo do limiar, a contagem arranca sem ser preciso.
     * No fim a sério a confiança desaba, por isso descer este número atrasa o
     * fim verdadeiro em pouco mais do que um frame (32 ms), mas evita arrancar
     * a contagem nas pausas.
     *
     * Descer demais tem o efeito oposto: a frase nunca fecha enquanto houver
     * ruído de fundo, e o Jarvis fica à espera.
     */
    negativeThreshold: number
    /** Fala mais curta do que isto é descartada como estalido. */
    minSpeechMs: number
  }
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
    // 400 em vez de 250: a 250 uma pausa a pensar a meio da frase fechava o
    // turno, e "tu consegues / tudo quanto eu falo" chegou a virar dois turnos.
    // Custa 150 ms reais — o prefetch não os absorve (ver acima).
    redemptionMs: 400,
    prefetchStt: true,
    positiveThreshold: 0.4,
    // 0.15 em vez de 0.25 pela mesma razão, mas quase sem custo: é o que impede
    // a contagem de arrancar numa inspiração a meio da frase.
    negativeThreshold: 0.15,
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
