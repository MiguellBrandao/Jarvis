import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Corre AppleScript.
 *
 * **O `script` nunca pode vir do modelo.** Um LLM com uma ferramenta que aceita
 * AppleScript arbitrário é execução de código no Mac, ditada por um microfone
 * sempre aberto que às vezes ouve "Nokia" onde foi dito "ótimo". Todos os
 * scripts deste projeto são constantes escritas à mão; o que o modelo escolhe é
 * *qual* delas correr, de um menu fechado.
 *
 * Onde entra um valor variável (o volume), entra já validado como número — e
 * nunca como texto vindo de fora.
 */
export async function runAppleScript(script: string, timeoutMs = 5_000): Promise<string> {
  return corre(['-e', script], timeoutMs)
}

/**
 * Corre um script `on run argv` com argumentos.
 *
 * É como um nome de aplicação chega ao AppleScript sem nunca ser interpolado no
 * texto do script — o mesmo motivo por que se usa `execFile` e não uma shell.
 * Um nome de ficheiro com aspas deixa de ser um problema em que valha a pena
 * pensar, em vez de ser um escape que alguém se esquece de fazer.
 */
export async function runAppleScriptComArgs(
  script: string,
  args: string[],
  timeoutMs = 10_000
): Promise<string> {
  return corre(['-e', script, '--', ...args], timeoutMs)
}

async function corre(args: string[], timeoutMs: number): Promise<string> {
  try {
    const { stdout } = await execFileAsync('osascript', args, {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024
    })
    return stdout.trim()
  } catch (error) {
    throw new Error(describe(error))
  }
}

/**
 * O erro do `osascript` é críptico e o mais provável é ser de permissão: até o
 * utilizador aceitar o pedido de Automação do macOS, tudo falha com -1743. Sem
 * traduzir isto, a app ficava calada sem se perceber porquê.
 */
function describe(error: unknown): string {
  const raw = error instanceof Error ? (error as Error & { stderr?: string }) : null
  const stderr = raw?.stderr?.trim() ?? ''
  const message = stderr || raw?.message || String(error)

  if (message.includes('-1743') || message.includes('Not authorized')) {
    return 'sem permissão de Automação — autoriza o Jarvis em Definições › Privacidade e Segurança › Automação'
  }
  if (message.includes('-600') || message.includes('not running')) {
    return 'a aplicação não está a correr'
  }
  return message
}
