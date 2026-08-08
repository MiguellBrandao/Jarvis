# Notas para o Claude Code

Assistente de voz pessoal para macOS, em Electron. **Escreve-se tudo em
português de Portugal** — código, comentários, mensagens de commit, UI.

O desenho e as decisões estão em [docs/IDEACAO.md](docs/IDEACAO.md), com os
números medidos que as justificam. Este ficheiro é o mapa de bolso.

## Como está montado

```
mic → Silero VAD → whisper.cpp → Gemini → chunker por frase → Fish Audio → playback
```

**O renderer trata do áudio e do orb. O main trata de tudo o que fala com a
rede.** O renderer nunca vê uma API key. A fronteira é o `preload`, que expõe
`window.jarvis` — ver [`src/preload/index.ts`](src/preload/index.ts) para a
lista completa de canais.

| onde | o quê |
|---|---|
| `src/main/pipeline/orchestrator.ts` | a máquina de estados de um turno |
| `src/main/services/` | gemini, stt, tts, whisperServer — tudo o que sai para fora |
| `src/renderer/src/audio/` | microfone, VAD, fila de reprodução, níveis |
| `src/renderer/src/orb/` | shaders GLSL e tema por estado |
| `src/shared/` | tipos que atravessam a fronteira |

## Comandos

```bash
npm run dev            # HMR no renderer; o main exige reiniciar
npm test               # testes do chunker, do parser SSE e da janela de áudio
npm run typecheck
npm run build          # typecheck + bundle
npm run check:gemini   # lista modelos e faz uma geração de teste
npm run check:fish     # sintetiza uma frase com a voz clonada
```

Dois modos de diagnóstico que valem mais do que parecem:

```bash
JARVIS_SELFTEST=/tmp/p.wav npm run dev      # pipeline inteiro sem microfone
JARVIS_CAPTURE_DIR=/tmp/orb npm run dev     # fotografa os 5 estados do orb
```

Ambos correm em instância isolada e desligam o microfone — com ele vivo, o som
da sala entra pelo pipeline e contamina medições e fotografias. Gera o WAV com
`say -o /tmp/p.wav --data-format=LEI16@16000 "olá jarvis"`.

## Armadilhas que já custaram tempo

**`ELECTRON_RUN_AS_NODE=1`** é herdado do ambiente de extensões do VS Code e faz
o Electron arrancar como Node puro (`app` fica `undefined`). Corre com
`env -u ELECTRON_RUN_AS_NODE npm run dev`.

**Não há `"type": "module"`.** O main do Electron 43 não expõe named exports ESM
do módulo `electron`. Main e preload compilam para CJS.

**O runner de testes do Node faz type stripping**, que não resolve imports com
extensão `.js` nem suporta parameter properties no construtor. Lógica testável
vive em módulos sem dependências (`sentenceChunker`, `sse`, `audioWindow`,
`prompts`), e os testes importam com `./x.ts`.

**O React Three Fiber fixa a largura e a altura do canvas em pixels**, o que
anula `right`/`bottom`. Um `inset` no `.orb-canvas` vira translação, não recuo —
o recuo tem de estar no elemento acima.

**Os updaters do `useState` são invocados duas vezes em StrictMode.** Acumular
texto lá dentro duplica-o; o que acumula vive numa ref.

**O WASM do onnxruntime é importado com `?url`**, não servido de `public/`: o
dev server do Vite recusa servir módulos a partir de lá, e o onnxruntime importa
dinamicamente o seu glue `.mjs`.

## Coisas já tentadas e rejeitadas — não repetir sem dados novos

Todas foram medidas contra gravações reais, não contra áudio sintético.

| ideia | porquê não |
|---|---|
| **whisper `large-v3` completo** | Corrige "Atim"→"Ótimo", mas inventa frases inteiras e entra em ciclos de repetição. 3 ganhos, 4 perdas em 18 gravações |
| **Beam search no whisper** | Repete-se ("Ola. Ola.", "A D A D A D") e é 4× mais lento |
| **`audio_ctx` completo** | Em áudio real piora tanto quanto melhora, e custa 3× |
| **Bloom no `EffectComposer`** | Com fundo transparente devolve um retângulo preto. O halo é um `radial-gradient` em CSS |
| **Wake word e palmas** | Descartado pelo utilizador. Exigia o microfone sempre aberto |

O prompt do whisper é contexto, não instrução — o modelo continua o texto que
lhe damos. Ajuda o `turbo` mas é o que faz o `large-v3` alucinar. Se algum dia
se trocar de modelo, **re-testar o prompt** em vez de o herdar.

O system prompt e o prompt do STT derivam ambos de `config.language`, a partir
do mapa `LANGUAGES` em `prompts.ts` — acrescentar uma língua é acrescentar uma
entrada. O system prompt é construído a cada turno porque leva **a data e a hora
do momento**: sem isso o modelo inventa a hora com toda a convicção.

**O tom afina-se com exemplos, não com adjetivos.** Pedir "parcimónia" no
tratamento por "senhor" fazia-o desaparecer; pedir "na maioria das respostas"
punha-o em todas. O que mexe a agulha é dar a frequência em números e mostrar
exemplos na proporção pretendida.

Hoje o prompt do STT é derivado da língua (`sttPromptFor`) e diz apenas em que língua
se fala. Uma versão anterior listava vocabulário e o nome "Jarvis", e media 3
acertos a mais em 18 gravações — sobretudo o próprio nome, que sem ele sai "já
reviu-se". Foi retirada por opção do utilizador, não por não funcionar.

## Convenções

**Comentários explicam porquê, nunca o quê.** Um bom comentário aqui refere o
número medido ou o bug que evita. Ver `audioWindow.ts` ou `sentenceChunker.ts`
como referência.

**Nada de andaimes permanentes.** O que serve para diagnosticar sai quando o
diagnóstico acaba — foi o que aconteceu ao painel de debug e ao gravador de
utterances. As conclusões ficam na config e na ideação; o código que as produziu
não.

**Falhar em silêncio é o pior modo de falha desta app.** A interface não tem
texto: um erro engolido é indistinguível de uma avaria. Erros de configuração
são ditos em voz alta (`src/main/errors.ts`), e guardas que descartam dados
(payloads de IPC, stderr de sidecars) têm de gritar.

## Onde está a latência

Turno já quente, medido no M4: **~1,0 s**. VAD 250 ms · STT 85 ms no caminho
crítico · LLM ~400 ms · TTS ~450 ms.

O STT custa ~330 ms mas só 85 aparecem, porque a transcrição arranca no primeiro
instante de silêncio e corre durante a espera de confirmação do VAD. O que
domina agora é rede: Gemini e Fish Audio.
