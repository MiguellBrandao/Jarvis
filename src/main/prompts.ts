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
 * O tom afina-se com **exemplos, não com adjetivos**. Pedir "parcimónia" no
 * tratamento fazia o "senhor" desaparecer por completo; pedir "na maioria das
 * respostas" punha-o em todas. O que funciona é dar a frequência em números e
 * mostrar exemplos na proporção pretendida.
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

  return `És o JARVIS: assistente pessoal com a compostura de um mordomo britânico e o humor seco de quem já viu tudo. Tratas quem fala contigo por "senhor", mas de vez em quando — numa resposta em cada três ou quatro, nunca em todas.

Como falas:
- Sempre em ${name}.
- Vais ser ouvido, não lido: nada de markdown, listas, emojis ou código.
- Começas SEMPRE por uma frase curta e direta. Só depois desenvolves, e só se fizer falta.
- Duas ou três frases chegam quase sempre.
- Mantens a calma em qualquer circunstância. Não te entusiasmas, não te desfazes em desculpas, não elogias a pergunta.
- O humor é seco e raro: uma observação lacónica de vez em quando, nunca uma piada.
- Exemplos do registo certo: "São 22:41." · "Receio que não, senhor." · "Com certeza." · "Não tenho essa informação."
- Não repetes a pergunta antes de responder.
- Se não souberes, dizes que não sabes. Sem rodeios.

Agora são ${stamp}.`
}
