import { runAppleScript } from './applescript.js'
import type { AcaoMusica } from './declaracoes.js'

/**
 * Controlo do Spotify por AppleScript.
 *
 * O dicionário do Spotify chega para reprodução, volume, shuffle e repetição, e
 * para ler a faixa atual — tudo sem login, sem rede e sem Premium, em ~50 ms.
 * O que **não** tem é playlists: não há forma de as listar nem de as procurar
 * por nome. Isso obrigaria à Web API, com OAuth e refresh token, e ficou de
 * fora por opção.
 */

/**
 * Cada ação é um script fixo. O modelo escolhe a chave, nunca escreve o valor.
 *
 * O `Record<AcaoMusica, string>` é o que garante que isto e a lista declarada ao
 * Gemini não se separam: acrescentar um verbo às declarações sem o implementar
 * aqui deixa de compilar.
 */
const ACOES: Record<AcaoMusica, string> = {
  proxima: 'next track',
  anterior: 'previous track',
  pausar: 'pause',
  retomar: 'play',
  shuffleOn: 'set shuffling to true',
  shuffleOff: 'set shuffling to false',
  repetirOn: 'set repeating to true',
  repetirOff: 'set repeating to false'
}

/**
 * `is running` não arranca a aplicação — `tell application "Spotify"` sozinho
 * arrancaria. Sem esta guarda, perguntar "que música é esta?" com o Spotify
 * fechado abria-o.
 */
function seEstiverAberto(corpo: string): string {
  return `if application "Spotify" is running then
  tell application "Spotify"
${corpo}
  end tell
end if`
}

export async function controlarMusica(acao: AcaoMusica): Promise<void> {
  const comando = ACOES[acao]
  if (!comando) throw new Error(`ação desconhecida: ${acao}`)
  await runAppleScript(seEstiverAberto(`    ${comando}`))
}

export async function ajustarVolume(nivel: number): Promise<number> {
  // Validado como número antes de entrar no script — é o único valor variável
  // que lá chega, e não é texto.
  const alvo = Math.max(0, Math.min(100, Math.round(nivel)))
  if (!Number.isFinite(alvo)) throw new Error('volume inválido')
  await runAppleScript(seEstiverAberto(`    set sound volume to ${alvo}`))
  return alvo
}

export interface ATocar {
  nome: string
  artista: string
  album: string
  pausado: boolean
}

/**
 * A faixa atual, ou `null` se o Spotify estiver fechado ou sem nada carregado.
 *
 * Vai para o system prompt em vez de ser uma ferramenta: assim "que música é
 * esta?" responde-se sem chamada de função nenhuma, e sem a segunda ida à rede
 * que isso custaria.
 */
export async function aTocar(): Promise<ATocar | null> {
  // O `try` não é defensivo a esmo: o Spotify pode estar aberto e em pausa sem
  // faixa nenhuma carregada — acontece logo a seguir a saltar para fora do fim
  // de uma lista — e aí `current track` rebenta com -1728. Sem isto, cada turno
  // nesse estado deixava um erro no log que não queria dizer nada.
  const saida = await runAppleScript(
    seEstiverAberto(`    try
      if player state is not stopped then
        return name of current track & "\\n" & artist of current track & "\\n" & album of current track & "\\n" & (player state as text)
      end if
    end try`),
    2_000
  )

  const linhas = saida.split('\n')
  if (linhas.length < 4 || !linhas[0]) return null

  return {
    nome: linhas[0],
    artista: linhas[1] ?? '',
    album: linhas[2] ?? '',
    pausado: linhas[3] !== 'playing'
  }
}
