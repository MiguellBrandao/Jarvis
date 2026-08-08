/**
 * Reconhece a palavra de ativação numa transcrição.
 *
 * O whisper raramente escreve "Jarvis" tal e qual: nas gravações reais saiu
 * "Jarvis", "járvis", "jervis" e "Alá Jarvis". Exigir igualdade exata fazia a
 * ativação falhar na maioria das vezes, por isso a comparação tolera uma ou
 * duas letras trocadas.
 *
 * Também devolve o que vem *depois* da palavra: dizer "Jarvis, que horas são?"
 * numa só respiração tem de valer como pergunta, não como um orb que abre e
 * fica à espera que repitas.
 */

/** Só as primeiras palavras contam — senão "o meu amigo Jarvis" ativava. */
const SEARCH_WINDOW = 3

export interface WakeMatch {
  /** O que sobra depois da palavra de ativação. Vazio se só disseram o nome. */
  rest: string
}

/** Tira acentos e pontuação, para comparar só as letras. */
function normalize(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** Distância de edição, com paragem antecipada quando já ultrapassou o limite. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i

    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost)
      current.push(value)
      if (value < best) best = value
    }

    if (best > limit) return limit + 1
    previous = current
  }

  return previous[b.length]!
}

/**
 * Quantas letras podem falhar. Palavras curtas têm de ser exatas — com duas
 * trocas permitidas, "javi" casava com meio dicionário.
 */
function tolerance(length: number): number {
  if (length <= 4) return 0
  if (length <= 6) return 1
  return 2
}

/**
 * Devolve o resto da frase se a palavra de ativação estiver no início, ou
 * `null` se não estiver.
 */
export function matchWakeWord(text: string, word: string): WakeMatch | null {
  const target = normalize(word)
  if (!target) return null

  const limit = tolerance(target.length)

  // Percorremos as palavras mas guardamos os índices no texto original, para o
  // resto sair com a pontuação e as maiúsculas que tinha.
  const pattern = /\S+/g
  let match: RegExpExecArray | null
  let seen = 0

  while ((match = pattern.exec(text)) !== null && seen < SEARCH_WINDOW) {
    seen++
    const candidate = normalize(match[0])
    if (!candidate) continue

    // A primeira letra tem de bater certo. "jervis" (transcrição real) e
    // "marvis" estão os dois a uma letra de "jarvis"; sem esta condição, aceitar
    // o primeiro obrigava a aceitar o segundo. O ataque da palavra é a parte que
    // o reconhecimento erra menos.
    const sameOnset = candidate[0] === target[0]

    if (sameOnset && editDistance(candidate, target, limit) <= limit) {
      const rest = text
        .slice(match.index + match[0].length)
        // Vírgula ou reticências a seguir ao nome são separadores, não conteúdo.
        .replace(/^[\s,.;:!?…-]+/, '')
        .trim()
      return { rest }
    }
  }

  return null
}
