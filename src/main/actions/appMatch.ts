/**
 * Emparelha o nome que o modelo disse com uma app mesmo instalada.
 *
 * Esta é a peça que torna "abrir qualquer app" seguro: o modelo não passa um
 * caminho nem um comando, passa um nome, e esse nome só vale se corresponder a
 * algo que já existe no disco. A lista branca é construída a partir do que está
 * instalado, em vez de ser escrita à mão.
 *
 * Sem dependências, para o runner de testes do Node o conseguir carregar.
 */

/** Minúsculas, sem acentos e sem `.app` — o STT raramente acerta nos acentos. */
export function normalizar(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.app$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * A melhor correspondência, ou `null`.
 *
 * A ordem é deliberada: exato, começa-por, contém. Um "contém" que case com
 * várias apps é descartado — abrir a app errada é pior do que dizer que não se
 * percebeu, porque quem está a ouvir não vê a lista para corrigir.
 */
export function encontrarApp(procurado: string, instaladas: string[]): string | null {
  const alvo = normalizar(procurado)
  if (!alvo) return null

  const indexadas = instaladas.map((nome) => ({ nome, chave: normalizar(nome) }))

  const exatas = indexadas.filter((a) => a.chave === alvo)
  if (exatas.length) return exatas[0]!.nome

  const comeca = indexadas.filter((a) => a.chave.startsWith(alvo))
  if (comeca.length === 1) return comeca[0]!.nome
  if (comeca.length > 1) {
    // Empate no prefixo. Só há um vencedor óbvio quando a candidata mais curta
    // é ela própria prefixo de todas as outras — "Safari" contra "Safari
    // Technology Preview" é a mesma app com um sufixo. "Notas" contra "Notion"
    // não é: partilham as três primeiras letras e mais nada, e escolher a mais
    // curta abria a app errada.
    const [curta, ...resto] = [...comeca].sort((a, b) => a.chave.length - b.chave.length)
    if (resto.every((a) => a.chave.startsWith(curta!.chave))) return curta!.nome
    return null
  }

  const contem = indexadas.filter((a) => a.chave.includes(alvo))
  return contem.length === 1 ? contem[0]!.nome : null
}
