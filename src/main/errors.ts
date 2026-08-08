/**
 * Erros que o Jarvis diz em voz alta.
 *
 * Numa interface sem texto, um erro silencioso é indistinguível de uma avaria:
 * falas, o orb fica vermelho, e não sabes se foi a chave, a rede ou o
 * microfone. Os problemas de configuração são justamente os que a pessoa pode
 * resolver — desde que saiba qual é.
 *
 * A mensagem técnica continua a ir para a HUD e para o log; a falada é curta e
 * diz o que fazer.
 */
export class SpokenError extends Error {
  readonly speech: string

  constructor(message: string, speech: string) {
    super(message)
    this.name = 'SpokenError'
    this.speech = speech
  }
}

export function speechFor(error: unknown): string | null {
  return error instanceof SpokenError ? error.speech : null
}
