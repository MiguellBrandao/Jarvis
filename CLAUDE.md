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
| `src/main/actions/` | o que o Jarvis pode *fazer*: Spotify e abrir apps |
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
npm run gen:icon       # regenera build/icon.icns a partir do tema do orb
```

O ícone da app não é um ficheiro desenhado à mão: sai do mesmo tema
(`orb/theme.ts`, estado `idle`) e da mesma matemática do shader — fresnel a
dominar, interior translúcido. Mudar o tema e não correr o `gen:icon` deixa o
ícone a mentir sobre a app. A referência é `docs/orb/a-translucido/idle-dark.png`.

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

**Os frames que o Silero gasta a decidir já são fala.** O `preSpeechPadMs` sai
do mesmo buffer circular, por isso o pad nominal não é o silêncio que sobra à
frente: com 250 ms configurados, o silêncio medido em 13 utterances reais nunca
passou de 190 ms e em 4 era zero. Ver abaixo.

**Ser cortado a meio da frase é o `negativeThreshold`, não o `redemptionMs`.**
A contagem do redemption só arranca quando a confiança passa *abaixo* do limiar
negativo — e a meio de uma frase ela não cai a zero, cai para um valor baixo numa
inspiração ou numa sílaba sem ênfase. Descer o limiar impede a contagem de
arrancar aí, e quase não atrasa o fim a sério, onde a confiança desaba. Subir o
`redemptionMs` também resolve, mas paga-se em espera a cada turno.

**As apps do sistema têm nome em inglês.** Quem fala diz "abre as notas" e a app
chama-se `Notes`. É por isso que a lista de apps instaladas vai como `enum` nas
declarações das ferramentas — sem ela o modelo passava "Notas" e não havia
correspondência nenhuma.

## O que parecia ser o STT a ouvir mal

Vale a pena ler antes de mexer em modelos. Durante muito tempo pareceu que o
`large-v3-turbo` era mau em frases curtas de português: "ótimo" saía "Atim",
"olá Jarvis" saía "já arvios". Não era.

Cortar 120 ms ao início de gravações que transcreviam **bem** reproduz os erros
exatos: "ótimo" passa a "Atimo.", "Olá Jarvis tudo bem" passa a "Lá já ar viu-se
tudo bem". O que faltava ao modelo era a primeira sílaba, que o VAD nunca lhe
entregou.

A correlação nas 13 utterances: das 4 que tinham **zero** de pré-roll, 3
transcreveram mal; das 9 com pré-roll, 2. Daí o `PRE_SPEECH_PAD_MS = 600`.

**Não custa latência.** O `audio_ctx` já está no mínimo (512) para tudo abaixo
de ~9 s — meio segundo a mais de áudio não muda o tempo de transcrição.

A moral: quando o STT erra, medir primeiro **o que lhe chegou**, e só depois
desconfiar do modelo. Três modelos diferentes deram três respostas erradas
diferentes ao mesmo ficheiro de 0,6 s, porque a palavra não estava lá.

## Ações: o Jarvis a mexer nas coisas

`src/main/actions/` — controlo do Spotify e abrir/fechar apps, por AppleScript.

**Uma chamada de ferramenta por ação, e é preciso pedi-lo.** Sem a linha do
system prompt que manda chamar *todas* as ferramentas necessárias, "abre o
Spotify e a Calculadora" dava **uma** chamada em 3 tentativas de 3 — metade do
pedido feito, e confirmado por inteiro. Com a linha, duas em 3 de 3. Curiosamente
"abre o X e **fecha** o Y" já dava duas sem ajuda: o modelo repete menos a mesma
ferramenta do que ferramentas diferentes.

**Nada de nomes interpolados em scripts.** O nome da app chega ao AppleScript por
`argv` (`runAppleScriptComArgs`), não colado no texto do script. Fechar usa
`quit`, nunca `kill`: uma app com trabalho por guardar pergunta, em vez de perder.

**A regra que não se negoceia:** o modelo escolhe de um menu fechado, nunca
escreve o comando. Nada em `actions/` aceita AppleScript, um caminho ou um nome
de app vindos do modelo sem passar por uma lista. Um LLM com `osascript(script)`
é execução de código no Mac, ditada por um microfone sempre aberto que às vezes
ouve "Nokia" onde foi dito "ótimo". O pior caso tem de ser uma música saltada.

**Uma só ida à rede.** Cada declaração leva um campo `resposta` com o que dizer
em voz alta. O ciclo normal do function calling — pedir, executar, devolver,
falar — custava uma segunda chamada ao Gemini: ~1,0 s passava a ~1,4 s. Medido:
a ação em si custa ~110–130 ms.

**O que só se sabe vai no system prompt, não numa ferramenta.** A faixa a tocar
entra pelo mesmo caminho da data e da hora, e por isso "que música é esta?"
responde-se sem chamada nenhuma. Ferramentas são só para o que *muda* alguma
coisa. O `aTocar()` e a lista de apps arrancam antes do STT, para o `osascript`
correr durante a transcrição em vez de somar a ela.

O dicionário do Spotify **não tem playlists** — não há como listá-las nem
procurá-las por nome. Isso exigiria a Web API com OAuth, e ficou de fora por
opção. Ver a tabela de rejeitados.

## Coisas já tentadas e rejeitadas — não repetir sem dados novos

Todas foram medidas contra gravações reais, não contra áudio sintético.

| ideia | porquê não |
|---|---|
| **whisper `large-v3` completo** | Corrige "Atim"→"Ótimo", mas inventa frases inteiras e entra em ciclos de repetição. 3 ganhos, 4 perdas em 18 gravações |
| **Beam search no whisper** | Repete-se ("Ola. Ola.", "A D A D A D") e é 4× mais lento |
| **`audio_ctx` completo** | Em áudio real piora tanto quanto melhora, e custa 3× — remedido: +2 −1, e +590 ms por frase |
| **Gemini a corrigir a transcrição** | Sem o áudio, adivinha. 3 correções e 3 estragos em 13, incluindo inventar "Olá Jarvis." a partir de "Nada Erase." |
| **Gemini como STT, ou como segunda opinião** | Não é melhor oráculo, é outro: para o mesmo "ótimo" o whisper deu "Atim" e o Gemini deu **"Nokia"**. Ganha nuns, perde noutros, trunca frases, e custa +1,2 s |
| **Gatilho por confiança do whisper** | O `avg_logprob` separa bem com a janela completa, mas com `audio_ctx=512` — que é o que usamos — o pior valor (−0,59) é uma transcrição **certa** |
| **Vocabulário e frases-exemplo no prompt do STT** | Sangram para a saída: "Ok, obrigado." saiu "Ok, obrigado. Obrigado." e "Olá!" saiu "Hola." O nome sozinho não tem esse efeito e é o que vale |
| **Web API do Spotify (playlists por nome)** | Descartado pelo utilizador nesta fase. Exigia OAuth com PKCE, refresh token no disco, e Premium para tocar à ordem |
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

Medido em conversas de 10 turnos curtos, a contar em quantas respostas aparece:
"tratas por senhor, mas de vez em quando" dá **8/10** — com respostas de três
palavras o vocativo é metade da frase; "a regra normal é não o usar" dá **0/10**;
o número explícito **mais** a proibição de duas seguidas dá **1–2/10**. É o que
está. A proibição só funciona porque o histórico da conversa vai no pedido — o
modelo lê as suas próprias respostas anteriores.

Hoje o prompt do STT (`sttPromptFor`) diz a língua e o nome — "Conversa em
português de Portugal **com o Jarvis**". O nome está lá por medição: sem ele
"olá Jarvis" sai "olá, já reviu-se". Uma palavra chega; frases-exemplo além dela
sangram para a transcrição (ver a tabela acima).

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

Turno já quente, medido no M4: **~1,1 s**. VAD 400 ms · STT ~0 no caminho
crítico · LLM ~400 ms · TTS ~450 ms.

O STT custa ~330 ms mas não aparece nenhum, porque a transcrição arranca no
primeiro instante de silêncio e corre durante a espera de confirmação do VAD. O
que domina agora é rede: Gemini e Fish Audio.

**Cuidado ao medir o `redemptionMs`.** O `concluído em Xms` do self-test não
inclui a espera do VAD — ela passa-se antes de o cronómetro do turno arrancar.
Subir a redemption e ver o turno continuar em ~1,0 s não quer dizer que foi de
graça: a pessoa esperou na mesma. Medido a 250, 400, 500 e 700 ms, o STT que
sobra no caminho crítico anda entre 0 e 50 ms em todos — a transcrição de uma
frase curta já cabia nos 250. De 250 para 400 custa ~100 ms líquidos.
