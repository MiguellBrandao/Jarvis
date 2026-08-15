# Jarvis

Assistente de voz pessoal para macOS: um orb 3D que flutua por cima de tudo,
ouve, pensa e responde com uma voz clonada.

O desenho completo — visual, pipeline de áudio, escolha de modelos, orçamento de
latência e packaging — está em [docs/IDEACAO.md](docs/IDEACAO.md). Para trabalhar
no código, [CLAUDE.md](CLAUDE.md) tem o mapa e as armadilhas.

## Estado: Fase 1 — falar e ser respondido

```
mic → Silero VAD → STT → Gemini → chunker por frase → Fish Audio → playback
```

O que já existe:

- HUD transparente always-on-top, **totalmente click-through**, app só de menu
  bar, atalho `⌥Space` para mostrar e `Esc` para esconder
- **Escondido não ouve**: o microfone pára com a janela
- Microfone contínuo com **Silero VAD** a decidir quando acabaste de falar
- **Transcrição adiantada**: começa no primeiro instante de silêncio, em paralelo
  com a espera de confirmação do VAD. Quando a frase fecha, já está feita
- **STT** local com whisper.cpp — servidor persistente, para não recarregar o
  modelo de 1,6 GB a cada frase — ou via Gemini se não estiver instalado
- **Gemini** em streaming, com histórico de conversa, **data e hora atuais**, e
  a persona do JARVIS dos filmes — mordomo britânico, humor seco, conciso
- **Chunker por frase**: a primeira frase vai para o TTS enquanto o modelo ainda
  escreve a segunda. É o que torna a latência suportável
- **Fish Audio** para a voz, com fila de reprodução reordenada por índice
- **Barge-in**: falar por cima do Jarvis cala-o e começa um turno novo
- **Legenda sincronizada com a voz**: cada frase aparece no instante em que
  começa a ser dita, com a tua transcrição por cima
- **Erros ditos em voz alta**: uma chave em falta é anunciada, não fica só a
  piscar no ecrã
- **Controlo do Spotify e abertura de apps por voz** — ver abaixo
- Orb ligado a `AnalyserNode` reais — mexe-se com a tua voz e com a resposta

**Latência de um turno já quente, medida no M4: ~1,0 s.**

## Arrancar

```bash
npm install
npm run dev
```

> **Se correres a partir de um terminal dentro do VS Code** e a app rebentar com
> `Cannot read properties of undefined (reading 'isPackaged')`: o processo herdou
> `ELECTRON_RUN_AS_NODE=1`, que faz o Electron arrancar como Node puro. Usa
> `env -u ELECTRON_RUN_AS_NODE npm run dev`.

## Configuração

Na primeira execução é criado um `config.json` em
`~/Library/Application Support/jarvis/`. Abre-o pelo menu da tray
(**Abrir config.json…**) ou pelo botão no aviso da própria HUD.

```jsonc
{
  "gemini": {
    "apiKey": "…",
    "model": "gemini-2.5-flash",
    "thinking": false   // ligar triplica o tempo até à primeira palavra
  },
  "fish": { "apiKey": "…", "referenceId": "…", "model": "s2.1-pro-free" },
  "stt": { "provider": "auto" },  // auto | whisper.cpp | gemini
  "language": "pt",               // decide o prompt do whisper e a língua das respostas
  "bargeIn": true,
  "vad": {
    "redemptionMs": 400,      // silêncio antes de dar a frase por terminada
    "prefetchStt": true,      // transcrever durante essa espera
    "positiveThreshold": 0.4, // ⬆ se reagir a ruído, ⬇ se não te apanhar
    "negativeThreshold": 0.15,// ⬇ se te cortar a meio da frase
    "minSpeechMs": 100
  }
}
```

Os comentários de cada campo, com os números que justificam os valores, estão em
[`src/main/config.ts`](src/main/config.ts). O **system prompt não é
configurável** — vive em código, porque a regra da primeira frase curta é o que
mantém a resposta a começar em ~400 ms e não é uma questão de gosto.

Em alternativa, um `.env` na raiz do projeto (ver [`.env.example`](.env.example)):

```bash
cp .env.example .env
```

Precedência: **shell › `.env` › `config.json`**. Ou seja, `GEMINI_MODEL=outro npm run dev`
sobrepõe-se ao `.env`, que por sua vez se sobrepõe ao `config.json`.

### 1. Gemini

Chave em [aistudio.google.com](https://aistudio.google.com/apikey).

Os IDs não são adivinháveis — **não existe `gemini-3-flash`**; o da geração 3
chama-se `gemini-3-flash-preview`. Em vez de tentar à sorte:

```bash
npm run check:gemini
```

Lista os modelos que a tua chave alcança e diz se o configurado existe. À data,
os candidatos razoáveis são `gemini-2.5-flash`, `gemini-3.5-flash` e
`gemini-3-flash-preview`.

### 2. Fish Audio (a voz)

1. Cria conta em [fish.audio](https://fish.audio) e clona a tua voz.
2. Copia o **reference ID** do modelo criado.
3. Mete a API key e o reference ID no `.env` ou no `config.json`.
4. Testa com `npm run check:fish` — grava um mp3 com a tua voz.

**Modelos:** o default é `s2.1-pro-free`, que **gera sem saldo nenhum**. Os
pagos (`s2.1-pro`, `s2-pro`, `s1`) devolvem `402` até carregares crédito em
[fish.audio/app/developers](https://fish.audio/app/developers) — e esse crédito
é comprado à parte do crédito da plataforma, que não conta para a API.

Sem `referenceId` o Jarvis usa a voz default da Fish — útil para testar o
pipeline antes de teres o clone pronto.

### 3. STT local (opcional, recomendado)

```bash
npm run setup:whisper
```

Compila o whisper.cpp com Metal e descarrega o `large-v3-turbo` (~1,7 GB no
total) para `resources/whisper/`. A partir daí a transcrição é local: sem custo,
sem rede, e com o português de Portugal bastante melhor servido do que pelo
fallback via Gemini.

Requer `git`, `cmake` e as Command Line Tools (`xcode-select --install`).

## O que o Jarvis consegue fazer

Além de responder, age. Tudo por AppleScript: sem login, sem rede, ~120 ms.

```
"passa à frente"            "volta atrás"          "pausa"
"põe o volume a 40"         "põe no máximo"        "desliga o aleatório"
"que música é esta?"        "abre as notas"        "fecha o spotify"
"sai do discord"            "abre o spotify e a calculadora"
```

A primeira vez que o fizer, o macOS pergunta se autorizas o Jarvis a controlar o
Spotify. Sem isso, as ações falham — e o Jarvis diz porquê em voz alta.

**Fechar é um `quit` normal, não um `kill`**: uma app com trabalho por guardar
mostra a caixa de "quer guardar?" em vez de perder o que lá estava. Com um
microfone sempre aberto, o pior caso de um engano tem de ser uma janela a
perguntar. O Jarvis também não se fecha a si próprio — morreria antes de o dizer.

**Como está desenhado, e porquê.** O modelo escolhe de um **menu fechado** de
verbos; nunca escreve AppleScript, um caminho ou um comando. A lista de apps que
pode abrir é construída a partir do que está mesmo instalado. Com um microfone
sempre aberto e um STT que erra, o pior caso tem de ser uma música saltada.

A confirmação falada vem na mesma chamada que a ação, num campo `resposta` da
ferramenta. O ciclo habitual — pedir, executar, devolver, falar — custava uma
segunda ida ao Gemini e levava o turno de ~1,0 s para ~1,4 s.

"Que música é esta?" não gasta ferramenta nenhuma: a faixa a tocar entra no
system prompt pelo mesmo caminho da data e da hora.

**O que não faz:** escolher playlists por nome. O dicionário AppleScript do
Spotify não as expõe, e procurá-las exigiria a Web API com OAuth e uma conta
Premium. Ficou de fora.

## Comandos

| | |
|---|---|
| `npm run dev` | Dev com HMR no renderer |
| `npm test` | Testes do chunker, do parser SSE e da janela de áudio |
| `npm run typecheck` | TypeScript |
| `npm run build` | Typecheck + bundle para `out/` |
| `npm run build:mac` | `.dmg` arm64 em `dist/` |
| `npm run check:gemini` | Lista os modelos Gemini e faz uma geração de teste |
| `npm run check:fish` | Sintetiza uma frase com a tua voz e grava um mp3 |
| `npm run setup:whisper` | Instala o STT local |
| `npm run gen:tray` | Regenera os ícones da menu bar |
| `npm run gen:icon` | Regenera o ícone da app a partir do tema do orb |


## Diagnosticar o pipeline sem microfone

```bash
say -o /tmp/p.wav --data-format=LEI16@16000 "olá jarvis, que horas são"
JARVIS_SELFTEST=/tmp/p.wav npm run dev
```

Injeta o WAV pelo mesmo caminho de um utterance real — renderer, contextBridge,
IPC, orquestrador — e imprime o tempo de cada etapa e a legenda que resultou.
`JARVIS_SELFTEST_RUNS=3` repete, que é a única forma de ver a latência com o
whisper-server já quente.

## Afinar o orb sem olhar para o ecrã

```bash
JARVIS_CAPTURE_DIR=/tmp/orb npm run dev
```

Percorre os cinco estados, fotografa cada um sobre fundo escuro e sobre fundo
claro (a HUD flutua sobre conteúdo arbitrário, tem de se ler nos dois), grava os
PNGs e sai. Corre numa instância isolada, por isso funciona com o Jarvis já
aberto.

Os knobs visuais estão em
[`orb/theme.ts`](src/renderer/src/orb/theme.ts) (cores, relevo, halo por estado)
e [`orb/shaders.ts`](src/renderer/src/orb/shaders.ts) (iluminação e ruído).
As variantes já avaliadas estão em [docs/orb/](docs/orb/).

## Estrutura

```
src/
├── main/              processo principal
│   ├── services/      gemini, stt, tts, whisper-server
│   ├── actions/       Spotify e abrir apps (AppleScript)
│   ├── pipeline/      orquestrador + chunker por frase
│   ├── config.ts      config e system prompt
│   └── errors.ts      erros que o Jarvis diz em voz alta
├── preload/           ponte contextIsolated (window.jarvis)
├── shared/            tipos partilhados entre main e renderer
└── renderer/          React + React Three Fiber
    ├── audio/         microfone, VAD, fila de reprodução, níveis
    └── orb/           shaders GLSL, tema por estado
```

O renderer trata do áudio de entrada e saída e do orb. Todos os segredos e todas
as chamadas de rede vivem no main — o renderer nunca vê uma API key.

## Notas de arquitetura

**Sem `"type": "module"`.** O main do Electron 43 não expõe named exports ESM do
módulo `electron`, e os módulos nativos são CJS. Main e preload compilam para
CJS; o renderer é bundled pelo Vite e não é afetado.

**O WASM do onnxruntime é importado com `?url`, não servido de `public/`.**
O onnxruntime faz `import()` dinâmico do seu glue `.mjs`, e o dev server do Vite
recusa servir módulos a partir de `public/`. O modelo do Silero e o AudioWorklet
continuam em `public/` porque são carregados por `fetch` e `addModule`.
Ver [`scripts/copy-vad-assets.mjs`](scripts/copy-vad-assets.mjs).

**Sem pós-processamento no orb.** O halo é um `radial-gradient` em CSS por trás
do canvas em vez de `Bloom` no `EffectComposer` — o pós-processamento com fundo
transparente tende a devolver um retângulo preto.

**A HUD inteira é click-through**, exceto o aviso de configuração. O orb não é
arrastável nem clicável: um círculo de 400 px no meio do ecrã a engolir cliques
era pior do que a comodidade de o mover.

**A transcrição arranca antes de o VAD confirmar o fim da frase.** Essa espera
era tempo morto; agora é durante ela que o whisper trabalha, o que tira ~250 ms
do caminho crítico. Se a fala retomar, o trabalho deita-se fora.
