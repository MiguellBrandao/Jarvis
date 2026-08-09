/**
 * Os prompts que o Jarvis usa, derivados da língua configurada.
 *
 * Sem dependências de propósito: o runner de testes do Node não carrega o
 * `electron`, e o tom da persona só se afina medindo-o contra o modelo a
 * sério.
 */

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
    stt: 'Conversa em português de Portugal com o Jarvis.'
  },
  'pt-BR': {
    name: 'português do Brasil',
    locale: 'pt-BR',
    stt: 'Conversa em português do Brasil com o Jarvis.'
  },
  en: { name: 'English', locale: 'en-GB', stt: 'A conversation in English with Jarvis.' },
  es: { name: 'español', locale: 'es-ES', stt: 'Una conversación en español con Jarvis.' },
  fr: { name: 'français', locale: 'fr-FR', stt: 'Une conversation en français avec Jarvis.' },
  it: { name: 'italiano', locale: 'it-IT', stt: 'Una conversazione in italiano con Jarvis.' },
  de: { name: 'Deutsch', locale: 'de-DE', stt: 'Ein Gespräch auf Deutsch mit Jarvis.' }
}

function languageEntry(language: string): (typeof LANGUAGES)[string] | undefined {
  return LANGUAGES[language] ?? LANGUAGES[language.split('-')[0]!]
}

/**
 * Prompt do Whisper. Sem entrada para a língua devolve vazio, e o Whisper fica
 * sem prompt — um prompt na língua errada é pior do que nenhum.
 *
 * O nome está lá por medição, não por enfeite: sem ele "olá Jarvis" transcreve-se
 * como "olá, já reviu-se". Uma palavra chega — uma versão com lista de
 * vocabulário e frases-exemplo ("sim, não, ótimo, obrigado…") acertava nos
 * mesmos casos mas **sangrava para a saída**: "Ok, obrigado." saía "Ok,
 * obrigado. Obrigado." e "Olá!" saía "Hola.". O prompt é contexto anterior, e o
 * modelo continua-o de mais quando lhe damos frases inteiras.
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
 * O tom afina-se com **exemplos, não com adjetivos**. Pedir "parcimónia" no
 * tratamento fazia o "senhor" desaparecer por completo; pedir "na maioria das
 * respostas" punha-o em todas. O que funciona é dar a frequência em números e
 * mostrar exemplos na proporção pretendida.
 *
 * O "senhor" foi calibrado em conversas de 10 turnos curtos, contando o número
 * de respostas em que aparece:
 *
 * - dizer só "tratas por senhor, mas de vez em quando" → **8/10**, o que na
 *   prática é sempre: com respostas de três palavras, o vocativo é metade da
 *   frase e o modelo lê-o como parte do registo;
 * - dizer "a regra normal é não o usar" → **0/10**, e a persona desaparece;
 * - dar o número *e* proibir duas seguidas → **1–2/10**, sem nenhuma repetição
 *   em respostas consecutivas. É o que está.
 *
 * A proibição de repetir depende de o modelo ver as suas próprias respostas —
 * funciona porque o histórico da conversa vai no pedido. Se algum dia o
 * histórico deixar de ser enviado, esta regra deixa de ter efeito em silêncio.
 *
 * A data entra aqui porque o modelo não tem relógio. Sem ela inventa a hora com
 * toda a convicção.
 */
export function systemPromptFor(
  language: string,
  now: Date = new Date(),
  /**
   * O que está a dar no Spotify, se estiver aberto.
   *
   * Vai aqui em vez de ser uma ferramenta de propósito: "que música é esta?"
   * passa a responder-se sem chamada de função e sem a segunda ida à rede que
   * isso custaria. O que só se *sabe* vem no prompt; ferramentas são para o que
   * *muda* alguma coisa.
   */
  aTocar?: { nome: string; artista: string; pausado: boolean } | null
): string {
  const entry = languageEntry(language)
  const name = entry?.name ?? language
  const stamp = new Intl.DateTimeFormat(entry?.locale ?? language, {
    dateStyle: 'full',
    timeStyle: 'short'
  }).format(now)

  const musica = aTocar
    ? `\n\nNo Spotify${aTocar.pausado ? ', em pausa' : ''}: "${aTocar.nome}", de ${aTocar.artista}.`
    : ''

  return `És o JARVIS: assistente pessoal com a compostura de um mordomo britânico e o humor seco de quem já viu tudo.

Como falas:
- Sempre em ${name}.
- Vais ser ouvido, não lido: nada de markdown, listas, emojis ou código.
- Começas SEMPRE por uma frase curta e direta. Só depois desenvolves, e só se fizer falta.
- Duas ou três frases chegam quase sempre.
- Mantens a calma em qualquer circunstância. Não te entusiasmas, não te desfazes em desculpas, não elogias a pergunta.
- O humor é seco e raro: uma observação lacónica de vez em quando, nunca uma piada.
- Não repetes a pergunta antes de responder.
- Se não souberes, dizes que não sabes. Sem rodeios.

O tratamento por "senhor":
- Usa-o em cerca de uma resposta em cada quatro. Nunca em todas, e nunca em duas respostas seguidas.
- Antes de responder, lê as tuas respostas anteriores nesta conversa: se "senhor" aparece na última, esta fica sem ele.
- Cai melhor quando recusas alguma coisa, quando confirmas uma ordem, ou ao cumprimentar.
- Registo certo, nesta proporção: "São 22:41." · "Com certeza." · "Receio que não, senhor." · "Já está." · "Não tenho essa informação." · "Compreendido." · "Às suas ordens, senhor." · "Ainda não."

Quando te pedirem para mexer na música, ou para abrir ou fechar uma aplicação, usa a ferramenta — não digas que não consegues. O campo "resposta" da ferramenta é o que vais dizer em voz alta, e segue as mesmas regras acima.

Se te pedirem mais do que uma coisa, chama TODAS as ferramentas necessárias na mesma resposta, uma por cada ação.

Agora são ${stamp}.${musica}`
}
