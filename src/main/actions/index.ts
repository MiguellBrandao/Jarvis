import { log, logError } from '../log.js'
import { abrirApp, fecharApp } from './apps.js'
import { ACOES_MUSICA, type AcaoMusica } from './declaracoes.js'
import { ajustarVolume, controlarMusica } from './spotify.js'

export { ferramentasPara } from './declaracoes.js'
export { appsInstaladas } from './apps.js'

export interface ResultadoAcao {
  /** O que dizer em voz alta. Vem do modelo; só muda se a ação falhar. */
  fala: string
}

/**
 * Executa uma chamada de ferramenta.
 *
 * Uma ação que falha **tem de se ouvir**. A HUD não tem texto: uma falha
 * engolida aqui era indistinguível do Jarvis a ignorar o pedido. Por isso um
 * erro não sobe — transforma-se no que vai ser dito.
 */
export async function executar(
  nome: string,
  args: Record<string, unknown>
): Promise<ResultadoAcao> {
  const fala = typeof args['resposta'] === 'string' ? args['resposta'] : 'Feito.'

  try {
    switch (nome) {
      case 'controlarMusica': {
        const acao = args['acao'] as AcaoMusica
        if (!ACOES_MUSICA.includes(acao)) throw new Error(`ação desconhecida: ${acao}`)
        await controlarMusica(acao)
        log(`ação: controlarMusica(${acao})`)
        return { fala }
      }
      case 'ajustarVolume': {
        const nivel = Number(args['nivel'])
        if (!Number.isFinite(nivel)) throw new Error('volume inválido')
        const aplicado = await ajustarVolume(nivel)
        log(`ação: ajustarVolume(${aplicado})`)
        return { fala }
      }
      case 'abrirApp': {
        const pedido = String(args['nome'] ?? '')
        const aberta = await abrirApp(pedido)
        log(`ação: abrirApp(${JSON.stringify(pedido)}) → ${aberta}`)
        return { fala }
      }
      case 'fecharApp': {
        const pedido = String(args['nome'] ?? '')
        const fechada = await fecharApp(pedido)
        log(`ação: fecharApp(${JSON.stringify(pedido)}) → ${fechada}`)
        return { fala }
      }
      default:
        throw new Error(`ferramenta desconhecida: ${nome}`)
    }
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error)
    logError(`ação ${nome} falhou: ${motivo}`)
    // Sem dois pontos: o chunker por frase trata-os como fim de frase, e a
    // desculpa saía partida em duas — "Não consegui." primeiro, o motivo depois.
    return { fala: `Não consegui — ${motivo}.` }
  }
}
