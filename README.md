# Jarvis

Assistente de voz pessoal para macOS: um orb 3D que flutua por cima de tudo,
ouve, pensa e responde com uma voz clonada.

O desenho completo — visual, pipeline de áudio, escolha de modelos, orçamento de
latência e packaging — está em [docs/IDEACAO.md](docs/IDEACAO.md).

## Estado: Fase 1 — falar e ser respondido

```
mic → Silero VAD → STT → Gemini → chunker por frase → Fish Audio → playback
```

O que já existe:

- HUD transparente always-on-top, click-through seletivo, app só de menu bar,
  atalho `⌥Space` (fase 0)
- Microfone contínuo com **Silero VAD** a decidir quando acabaste de falar
- **Transcrição adiantada**: começa no primeiro instante de silêncio, em paralelo
  com a espera de confirmação do VAD. Quando a frase fecha, já está feita
- **STT** local com whisper.cpp — servidor persistente, para não recarregar o
  modelo de 1,6 GB a cada frase — ou via Gemini se não estiver instalado
- **Gemini** em streaming, com histórico de conversa
- **Chunker por frase**: a primeira frase vai para o TTS enquanto o modelo ainda
  escreve a segunda. É o que torna a latência suportável
- **Fish Audio** para a voz, com fila de reprodução reordenada por índice
- **Barge-in**: falar por cima do Jarvis cala-o e começa um turno novo
- Orb ligado a `AnalyserNode` reais — mexe-se com a tua voz e com a resposta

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
  "gemini": { "apiKey": "…", "model": "gemini-2.5-flash" },
  "fish":   { "apiKey": "…", "referenceId": "…", "model": "s2.1-pro-free" },
  "stt":    { "provider": "auto" },   // auto | whisper.cpp | gemini
  "language": "pt",
  "bargeIn": true
}
```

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

## Comandos

| | |
|---|---|
| `npm run dev` | Dev com HMR no renderer |
| `npm test` | Testes (chunker por frase) |
| `npm run typecheck` | TypeScript |
| `npm run build` | Typecheck + bundle para `out/` |
| `npm run build:mac` | `.dmg` arm64 em `dist/` |
| `npm run check:gemini` | Lista os modelos Gemini e faz uma geração de teste |
| `npm run check:fish` | Sintetiza uma frase com a tua voz e grava um mp3 |
| `npm run setup:whisper` | Instala o STT local |
| `npm run tune:stt` | Compara configurações do whisper contra as tuas gravações |
| `npm run gen:tray` | Regenera os ícones da menu bar |

## Afinar o reconhecimento contra gravações reais

Áudio gerado pelo `say` do macOS é limpo, tem sempre a mesma voz, e nunca
reproduz os dois casos que falham a sério: a palavra curta que o VAD não apanha
e a que o Whisper troca. Para afinar contra a realidade:

1. Menu da tray → **Gravar para afinação** (ou `JARVIS_RECORD=1 npm run dev`).
2. Usa o Jarvis uns minutos, **incluindo os casos que correm mal**.
3. `npm run tune:stt`

Enquanto grava, aparece um **ponto (●) ao lado do ícone na menu bar** — não há
maneira de estar a gravar sem dar por isso. E **pára sozinha** ao fim de 40
gravações ou 20 minutos, o que vier primeiro, para o interruptor não ficar
esquecido ligado.

Fica tudo local, em `~/Library/Application Support/jarvis/gravacoes/`. Nada é
enviado para lado nenhum. Apagar é apagar a pasta.

Cada bocado de áudio vai para `~/Library/Application Support/jarvis/gravacoes/`,
uma pasta por sessão, com um `sessao.jsonl` a dizer o que aconteceu:

| `kind` | o que foi |
|---|---|
| `utterance` | o VAD aceitou e foi transcrito — a transcrição está no JSON |
| `misfire` | o VAD achou que era fala e depois descartou (curta demais) |
| **`near-miss`** | **houve som parecido com fala que o VAD nunca reconheceu** — é o "não me ouviu" visto de dentro |

O `tune:stt` corre cada gravação por várias configurações (prompt em português,
beam search, contexto de áudio, fallback de temperatura) e imprime-as lado a
lado. Não há pontuação automática: só tu sabes o que disseste. Podes escrever um
campo `esperado` numa linha do `sessao.jsonl` para ele mostrar a referência.

## Diagnosticar o pipeline sem microfone

```bash
say -o /tmp/p.wav --data-format=LEI16@16000 "olá jarvis, diz-me só olá"
JARVIS_SELFTEST=/tmp/p.wav npm run dev
```

Injeta o WAV pelo mesmo caminho de um utterance real — renderer, contextBridge,
IPC, orquestrador — e imprime o tempo de cada etapa. `JARVIS_SELFTEST_RUNS=3`
repete, o que é a única forma de ver a latência com o whisper-server quente.

Medido no M4, turno já quente: ~1,0 s (STT 85 ms no caminho crítico · LLM ~400 ms · TTS ~450 ms).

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
│   ├── services/      gemini, stt, tts — tudo o que fala com a rede
│   ├── pipeline/      orquestrador + chunker por frase
│   └── config.ts      chaves de API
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

**O canvas tem `pointer-events: none`.** É o que permite ao `elementFromPoint`
chegar ao círculo de hit-test por baixo, que decide onde a janela deixa de ser
click-through.
