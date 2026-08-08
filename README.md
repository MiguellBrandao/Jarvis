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
- **Legenda sincronizada com a voz**: cada frase aparece no instante em que
  começa a ser dita, com a tua transcrição por cima
- **Erros ditos em voz alta**: uma chave em falta é anunciada, não fica só a
  piscar no ecrã
- **Ativação por voz**: com o orb escondido, dizer "Jarvis" abre-o. A pergunta
  dita na mesma respiração é respondida sem precisar de repetir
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
  "bargeIn": true,
  "wake":   { "enabled": true, "word": "jarvis", "maxUtteranceMs": 3000 }
}
```

### Ativação por voz

Com o orb escondido, dizer **"Jarvis"** abre-o. Se disseres a pergunta na mesma
respiração — *"Jarvis, que horas são?"* — ela é respondida logo, sem precisares
de repetir.

**Exige o whisper.cpp instalado**, e desliga-se sozinha se não estiver. Ouvir à
espera de uma palavra com o Gemini como STT significaria mandar tudo o que dizes
ao dia inteiro para a Google — o oposto do que se pretende. Com o whisper, a
transcrição é local e o resultado só serve para responder *"disseram a palavra?
sim ou não"*; se não disseram, o áudio é deitado fora sem sair da máquina.

Frases acima de `maxUtteranceMs` nem chegam a ser transcritas: uma ativação é
curta, e este limite é o que impede o whisper de correr sobre conversas
inteiras.

**O microfone fica aberto sempre** enquanto isto estiver ligado, e portanto o
ponto laranja do macOS fica permanentemente na menu bar. Não há como contornar
isso. Para desligar, põe `wake.enabled` a `false` — o orb passa a abrir só com
`⌥Space`.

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
| `npm run gen:tray` | Regenera os ícones da menu bar |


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
