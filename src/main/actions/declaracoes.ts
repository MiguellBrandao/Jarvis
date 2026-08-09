/**
 * As declarações das ferramentas, tal como vão para o Gemini.
 *
 * Sem dependências de propósito: é o que permite carregá-las no runner de
 * testes e num script de diagnóstico, e é contra o modelo a sério que se afere
 * se uma descrição está a ser entendida.
 *
 * Duas decisões que estruturam isto:
 *
 * **Um menu fechado, não um interpretador.** Cada ferramenta expõe um conjunto
 * enumerado de verbos. O modelo escolhe de uma lista; nunca escreve AppleScript,
 * nem um caminho, nem um comando. O microfone está sempre aberto e o STT
 * engana-se, por isso o pior caso tem de ser uma música saltada — não um
 * comando executado.
 *
 * **Uma só ida à rede.** Cada declaração leva um campo `resposta` com o que
 * dizer em voz alta. O caminho normal do function calling — o modelo pede, nós
 * executamos, devolvemos, ele fala — custaria uma segunda chamada ao Gemini e
 * levava o turno de ~1,0 s para ~1,4 s. Assim a ação e as palavras vêm juntas.
 *
 * O que se faz por aqui é o que *muda* alguma coisa. O que só se *sabe* — que
 * música está a tocar — vai no system prompt, e não gasta ferramenta nenhuma.
 */

/** Cada uma corresponde a um script fixo em `spotify.ts`. */
export const ACOES_MUSICA = [
  'proxima',
  'anterior',
  'pausar',
  'retomar',
  'shuffleOn',
  'shuffleOff',
  'repetirOn',
  'repetirOff'
] as const

export type AcaoMusica = (typeof ACOES_MUSICA)[number]

const RESPOSTA = {
  type: 'string',
  description:
    'O que dizer em voz alta ao confirmar, no registo do JARVIS: curto, calmo, sem repetir o pedido. Ex.: "Com certeza.", "Já está.", "Pronto, senhor."'
} as const

/**
 * As declarações, já com a lista de apps instaladas.
 *
 * A lista entra como `enum` e não como texto livre por duas razões. A primeira
 * é segurança: o modelo passa a escolher de um conjunto fechado que veio do
 * disco, em vez de inventar um nome. A segunda deu-se a medir — quem fala diz
 * "abre as notas", e a app chama-se "Notes". Sem a lista à frente, o modelo
 * passava "Notas" e não havia correspondência nenhuma.
 *
 * Custa ~230 tokens por turno em 85 apps. É pouco ao lado de mandar o Jarvis
 * dizer que não consegue abrir uma app que está mesmo instalada.
 */
export function ferramentasPara(apps: readonly string[]) {
  return FERRAMENTAS.map((ferramenta) =>
    (ferramenta.name === 'abrirApp' || ferramenta.name === 'fecharApp') && apps.length
      ? {
          ...ferramenta,
          parameters: {
            ...ferramenta.parameters,
            properties: {
              ...ferramenta.parameters.properties,
              nome: {
                type: 'string',
                description:
                  'A aplicação. Escolhe da lista o nome que corresponde ao que foi dito, ' +
                  'traduzindo se preciso — "as notas" é "Notes", "o calendário" é "Calendar".',
                enum: [...apps]
              }
            }
          }
        }
      : ferramenta
  )
}

const FERRAMENTAS = [
  {
    name: 'controlarMusica',
    description:
      'Controla a reprodução do Spotify: passar à frente, voltar atrás, pausar, retomar, ' +
      'ligar ou desligar o aleatório e a repetição. Usa sempre que te pedirem para mexer na música.',
    parameters: {
      type: 'object',
      properties: {
        acao: { type: 'string', enum: [...ACOES_MUSICA] },
        resposta: RESPOSTA
      },
      required: ['acao', 'resposta']
    }
  },
  {
    name: 'ajustarVolume',
    description: 'Define o volume do Spotify, de 0 a 100. Usa para "mais alto", "mais baixo" ou um número.',
    parameters: {
      type: 'object',
      properties: {
        nivel: { type: 'integer', description: 'Volume de 0 a 100.' },
        resposta: RESPOSTA
      },
      required: ['nivel', 'resposta']
    }
  },
  {
    name: 'abrirApp',
    description: 'Abre uma aplicação instalada no Mac.',
    parameters: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Nome da aplicação a abrir.' },
        resposta: RESPOSTA
      },
      required: ['nome', 'resposta']
    }
  },
  {
    name: 'fecharApp',
    description:
      'Fecha uma aplicação que esteja aberta. Usa para "fecha o X", "sai do X" ou "desliga o X". ' +
      'Não uses para pausar música — para isso há o controlarMusica.',
    parameters: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Nome da aplicação a fechar.' },
        resposta: RESPOSTA
      },
      required: ['nome', 'resposta']
    }
  }
]
