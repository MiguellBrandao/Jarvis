# Jarvis — Documento de Ideação

> Estado: ideação / pré-implementação
> Alvo: macOS (Apple Silicon M4, 16 GB), Electron, app único e distribuível (`.dmg`)
> Data: Agosto 2026

---

## 0. TL;DR — as decisões

| Camada | Recomendação | Alternativa |
|---|---|---|
| **UI** | Janela transparente, frameless, `type: 'panel'`, always-on-top, com orb 3D (R3F + GLSL) | — |
| **Modos** | A: Orb HUD flutuante (default) · B: Overlay imersivo (opcional) · C: Popover na menu bar (definições) | Os três coexistem, não são exclusivos |
| **Invocação** | Atalho global (primário) + wake word "Jarvis" (opt-in) + duas palmas (experimental, opt-in) | — |
| **Endpointing** | Silero VAD (ONNX, in-process), com a **transcrição a correr durante a espera de confirmação** | Live API turn detection |
| **STT** | `whisper.cpp` large-v3-turbo local, Metal, **em servidor persistente** (o CLI recarrega 1,6 GB por frase) | Deepgram Nova-3 (cloud, streaming) |
| **Cérebro** | Gemini Flash **com raciocínio desligado** — medido, o raciocínio triplica o tempo até ao primeiro token (§5.1) | — |
| **TTS (v1)** | **Fish Audio S2**, modelo `s2.1-pro-free` — gera sem saldo. Medido: **490 ms** para a primeira frase curta (ver §4.2) | `s2.1-pro` pago, ou ElevenLabs |
| **TTS (v2)** | Local: **Chatterbox Multilingual v3** (MIT) ou **Qwen3-TTS** (Apache 2.0, corre em MLX) | XTTS-v2 fine-tuned |
| **Truque crítico** | **Streaming por frase**: sintetizar a frase 1 enquanto o LLM ainda gera a frase 2 | Sem isto, TTS local é inutilizável |
| **Build** | `electron-vite` + `electron-builder`, binários em `extraResources` | — |

**Latência medida no M4 (turno já quente):** **~1,0 s** — VAD 250 ms · STT 85 ms no caminho crítico (transcreve durante o silêncio) · LLM ~400 ms · TTS ~450 ms. Ver §5.1.

---

## 1. Três correções ao ponto de partida

Antes do design, três coisas que mudam a arquitetura.

### 1.1 O Hermes Agent não é o que pensas — e não serve aqui

Fui ver. O [Hermes Agent](https://hermes-agent.org/) **não é um motor de STT nem uma biblioteca de voz**. É um *agente pessoal persistente self-hosted* (MIT, zero telemetria) que corre em Linux/macOS/WSL2 e se liga a **Telegram, Discord, Slack, WhatsApp, Signal e CLI**. Tem memória persistente, 40+ skills, visão, geração de imagem, controlo de browser, e liga-se a vários LLMs (Nous Portal, OpenRouter, vLLM local).

Transcrição de voz e TTS existem lá dentro, mas como *features de conveniência* para memos de voz em chat — não como pipeline de conversa em tempo real.

**Conclusão:** o Hermes é um **concorrente do teu backend**, não uma peça dele. Ele é a "camada Jarvis" inteira, só que com UI de chat em vez de orb. Não o vais embeber no Electron. O que vale a pena roubar dele mais tarde é o **modelo de skills + memória persistente** — é exatamente o que o teu Jarvis vai precisar na fase 4.

### 1.2 O Gemini 2.5 Flash está desatualizado

Estamos em Agosto de 2026. A linha atual é a 3.x:

| Modelo | Preço (in/out por 1M tokens) | Notas |
|---|---|---|
| **Gemini 3 Flash** | $0,50 / $3,00 | Áudio custa 2× o input ($1,00). **A escolha certa para o Jarvis.** |
| Gemini 3.6 Flash | $1,50 / $7,50 | Lançado 21 Jul 2026; bate o 3.1 Pro em código |
| Gemini 3.1 Flash Audio | — | Variante nativa de áudio (Flash Live + TTS) |

O **free tier** só cobre Flash e Flash-Lite: **5–15 pedidos/min, ~1000/dia**. Para uso pessoal dá perfeitamente — mas conta com um teto. Todos têm 1M de contexto.

### 1.3 O Gemini Live API **não faz clonagem de voz** — e isto decide a arquitetura toda

Esta é a mais importante. O Live API (websocket bidirecional, áudio nativo, ~450 ms de latência) só suporta **vozes pré-construídas** — Puck, Charon, Kore, Fenrir, Aoede, Leda, Orus, Zephyr, hoje ~30 opções. **Não há custom voice.** Há pedidos abertos da comunidade, não há suporte.

Ou seja: **o teu requisito de "quero a minha voz" exclui o caminho speech-to-speech nativo.** Tens de fazer pipeline:

```
áudio → STT → LLM → TTS(clone)
```

**Mas há um híbrido esperto** que devias considerar na fase 3:

> Usar o **Live API em modo `responseModalities: ["TEXT"]`**. Ficas com STT streaming + LLM + deteção de fim-de-turno + interrupção (barge-in) tudo num só websocket, e recebes **texto** em streaming — que alimentas ao teu TTS clonado. Ganhas o melhor turn-taking do mercado sem perder a tua voz.

---

## 2. Visual e UX — como fica a aplicação

### 2.1 Os três modos (coexistem)

#### **Modo A — Orb HUD** ← *default, é isto que descreveste*

Janela pequena (~260 px), **totalmente transparente, sem fundo nenhum**, sem moldura, sem sombra. O orb flutua por cima de tudo o que estiveres a fazer. Aparece com o atalho, ouve, responde, desaparece.

```
┌─────────────────────────────────────────┐
│  (o teu VS Code, Figma, o que for)      │
│                                         │
│                                         │
│                  ╭───────╮              │
│                  │  ◉◉◉  │  ← orb, sem  │
│                  ╰───────╯     fundo    │
│         ╭───────────────────────╮       │
│         │ "que horas são?"      │ ← pill│
│         ╰───────────────────────╯  blur │
└─────────────────────────────────────────┘
```

- **Posição:** bottom-center por defeito (fora do caminho), ou top-center junto ao notch. Arrastável, guarda a posição.
- **Legenda:** a transcrição do que dizes e a resposta aparecem numa "pill" com `backdrop-filter: blur(20px)` por baixo do orb. Fade-out após 3 s.
- **Dismiss:** `Esc`, clique fora, ou timeout de silêncio.
- **Prós:** rápido, não intrusivo, é o que faz parecer magia. Não te tira do fluxo.

#### **Modo B — Overlay imersivo**

Ecrã inteiro, fundo preto (ou blur pesado do desktop), orb grande e central. Para conversas longas, ler respostas compridas, ver resultados, mostrar código.

- Entras a partir do modo A com `↑` ou `⌘↩`. Sais com `Esc`.
- **Não deve ser o default** — abrir um ecrã preto sempre que perguntas as horas é agressivo.
- Aqui sim faz sentido mostrar histórico de conversa, cards de resultados, etc.

#### **Modo C — Popover na menu bar**

Ícone na barra do topo (template image monocromático 22×22@2x). Clique → painel com:

```
╭──────────────────────────────╮
│  ● Jarvis            ⏻ On    │
│──────────────────────────────│
│  Voz          ▸ Miguel (v3)  │
│  Modelo       ▸ Gemini 3 Fl. │
│  Microfone    ▸ MacBook Mic  │
│  Atalho       ▸ ⌥ Space      │
│  Wake word    ▸ "Jarvis" ☑   │
│  Duas palmas          ☐      │
│──────────────────────────────│
│  Histórico…                  │
│  Definições…      Sair  ⌘Q   │
╰──────────────────────────────╯
```

Com `LSUIElement: true` no Info.plist + `app.dock.hide()`, a app **não aparece no Dock nem no ⌘Tab** — vive só na menu bar. É o comportamento certo para um assistente.

### 2.2 Anatomia do orb — os 5 estados

O orb é a UI toda. Tem de comunicar estado **sem texto**.

| Estado | Cor | Movimento | Driver |
|---|---|---|---|
| `idle` | Azul-violeta escuro, baixa luminosidade | Respiração lenta (~0,25 Hz), ruído mínimo | `uTime` |
| `listening` | Cyan brilhante | Ondulações para fora, escala com o volume, anel fino que traça o RMS | **AnalyserNode do microfone** |
| `thinking` | Violeta → índigo, gradiente a rodar | Turbulência interna, contrai ~10%, rotação rápida, sem reagir a áudio | `uTime` acelerado |
| `speaking` | Âmbar/dourado quente | Picos nas consoantes, deformação por bandas de frequência | **AnalyserNode do playback do TTS** |
| `error` | Vermelho dessaturado | Dois pulsos e desvanece | — |

**A chave da reatividade:** tanto o microfone como o áudio de resposta passam pelo mesmo grafo Web Audio →

```
mic       → MediaStreamSource ─┐
TTS audio → AudioBufferSource ─┴→ AnalyserNode → (destination)
```

Um só `AnalyserNode`, um só shader, dois inputs. É por isso que o orb "mexe-se quando falas **e** quando responde" com o mesmo código.

### 2.3 Como construir o orb (técnico)

**Stack:** React Three Fiber + `@react-three/postprocessing` + GLSL custom.

**Geometria:** `IcosahedronGeometry(1, 64)` — ~40k vértices, deslocamento no vertex shader.

**Uniforms que o shader precisa:**

```glsl
uniform float uTime;
uniform float uAmplitude;   // RMS 0..1, suavizado (lerp 0.15) — evita tremer
uniform vec3  uBands;       // graves / médios / agudos, do FFT
uniform float uState;       // 0=idle 1=listening 2=thinking 3=speaking
uniform vec3  uColorA;      // interpolado entre estados com lerp lento
uniform vec3  uColorB;
```

**Vertex shader (ideia):**

```glsl
// ruído simplex 4D → superfície viva sem repetição visível
float n = snoise(vec4(position * uFreqScale, uTime * uSpeed));
float displacement = n * (0.08 + uAmplitude * 0.35);
// picos rápidos nos agudos (consoantes) durante o speaking
displacement += uBands.z * 0.12 * step(2.5, uState);
vec3 newPos = position + normal * displacement;
```

**Fragment shader:** fresnel rim light (`pow(1.0 - dot(normal, viewDir), 3.0)`) + gradiente iridescente entre `uColorA`/`uColorB` em função da normal. Opcionalmente thin-film interference para o efeito "bolha de sabão".

**Pós-processamento:** `Bloom` (intensity ~0.8, luminanceThreshold ~0.2). É o bloom que faz o orb parecer que emite luz em vez de ser uma bola.

**Canvas transparente:**
```jsx
<Canvas gl={{ alpha: true, antialias: true, premultipliedAlpha: false }}
        onCreated={({ gl }) => gl.setClearAlpha(0)} />
```

**⚠️ Performance — é aqui que estas apps morrem:** um WebGL transparente sempre-no-topo é compositado pelo macOS a 60 fps para sempre e come bateria. Regras:
1. **Esconder a janela** quando idle (não só transparente — `win.hide()`), o que pára o `requestAnimationFrame`.
2. Quando visível mas idle, limitar a **30 fps**.
3. Full 60 fps só durante listening/speaking.
4. `powerPreference: 'low-power'` no contexto WebGL.

**Referência pronta:** a ElevenLabs tem um componente [`Orb` open-source](https://ui.elevenlabs.io/docs/components/orb) em Three.js + R3F já com reatividade a áudio. Bom ponto de partida em vez de começar do zero — e depois estilizas.

### 2.4 As opções macOS que fazem isto funcionar

```js
new BrowserWindow({
  width: 280, height: 280,
  frame: false,
  transparent: true,
  hasShadow: false,          // senão a janela transparente projeta sombra visível
  resizable: false,          // janelas transparentes redimensionáveis partem-se
  backgroundColor: '#00000000',
  alwaysOnTop: true,
  skipTaskbar: true,
  type: 'panel',             // ← flutua sobre apps em fullscreen e aparece em todos os Spaces
  webPreferences: { contextIsolation: true, sandbox: true, preload }
})

win.setAlwaysOnTop(true, 'screen-saver')
win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
```

**O problema do click-through:** numa janela transparente **não consegues clicar através da zona transparente** — a janela apanha todos os cliques do quadrado de 280×280. Solução:

```js
win.setIgnoreMouseEvents(true, { forward: true })   // deixa passar tudo
// no renderer: ao detetar hover sobre a esfera →
ipcRenderer.send('set-interactive', true)           // main faz setIgnoreMouseEvents(false)
```

Com `forward: true` o renderer continua a receber eventos de movimento do rato mesmo em modo click-through, o que te permite detetar o hover. Este padrão é obrigatório.

### 2.5 Invocação — como abres o Jarvis

**1. Atalho global (primário, sempre ligado)**

```js
globalShortcut.register('Alt+Space', toggleOrb)
```
`⌥Space` é bom (⌘Space é Spotlight, ⌥Space costuma estar livre). Configurável.

**Duplo-toque num modificador** (ex.: `⌃⌃`, à la Raycast) — Nota: o `globalShortcut` do Electron **não consegue** detetar double-tap. Precisas de um hook nativo tipo `uiohook-napi`, que exige a permissão de **Accessibility** no macOS. Vale a pena, mas é fase 2.

**2. Wake word "Jarvis" (opt-in — a UX clássica)**

Duas opções sérias:

| | openWakeWord | Picovoice Porcupine |
|---|---|---|
| Licença | Open source | Comercial, com tier pessoal gratuito |
| Precisão | Em alguns testes **melhor** que Porcupine | Muito robusto a ruído |
| Custom words | Sim, mas precisas de treinar (requer saber ML) | Console web, gera o modelo |
| **"Jarvis"** | Treinas | **Já vem como keyword built-in** |
| VAD | Silero incluído | Incluído |
| SDK Node/Web | Parcial | Sim, oficial |

**Recomendação: Porcupine** para a v1 — literalmente já tem a keyword "Jarvis", SDK de Node oficial, corre offline com custo de CPU quase nulo. Se depois quiseres 100% open source, migras para openWakeWord.

**3. Duas palmas (experimental, opt-in)**

É fazível, mas sê realista sobre os custos:

- Exige o **microfone permanentemente aberto** → o ponto laranja de "mic em uso" fica sempre na tua menu bar, e há custo de bateria.
- **Falsos positivos** garantidos: fechar uma porta, teclado mecânico, palmas num vídeo do YouTube.

Se quiseres na mesma, o algoritmo:
```
1. High-pass filter > 2 kHz (a palma é banda larga e aguda; a voz não)
2. Detetar onset por spectral flux (salto brusco de energia entre frames)
3. Exigir amplitude > threshold E ataque < 20 ms E decay rápido
4. Exigir 2 transientes separados por 150–600 ms
5. Cooldown de 2 s
```
Existem implementações Node de referência (`clap-detector`, `clap-trigger`), mas vais querer o teu próprio para calibrar o threshold. **Sugestão: mete um slider de sensibilidade nas definições e desliga por defeito.**

> **Nota honesta:** o wake word resolve o mesmo problema (mãos livres) com muito menos falsos positivos e o mesmo custo de mic aberto. As palmas são fixes de demo; o "Jarvis" é o que vais usar todos os dias.

---

## 3. Ouvir e transcrever

### 3.1 Endpointing — o passo que ninguém pensa e que domina a latência

Antes do STT precisas de saber **quando paraste de falar**. Isto é o **maior custo fixo** de todo o pipeline (300–500 ms).

**Solução: Silero VAD** — modelo ONNX minúsculo, corre in-process (`onnxruntime-node` no main, ou `@ricky0123/vad-web` em WASM no renderer). Detetas fim de fala com ~250–400 ms de silêncio. É configurável — e é o parâmetro nº1 a afinar para o Jarvis "parecer" rápido.

### 3.2 STT — as opções

| Opção | Latência | Português | Custo | Offline |
|---|---|---|---|---|
| **whisper.cpp large-v3-turbo (local)** | ~200–400 ms p/ 5 s de áudio no M4 (Metal) | ✅ 99 idiomas, forte em PT | **€0** | ✅ |
| Parakeet TDT 0.6B v3 | Mais rápido (RTFx >2000 no 1.1B) | ⚠️ 25 línguas europeias, PT fraco | €0 | ✅ |
| Deepgram Nova-3 | ~450 ms mediana streaming (<300 ms p95) | ✅ | $ | ❌ |
| Deepgram Flux | Sub-300 ms end-of-turn integrado | ✅ | $ | ❌ |
| Gemini (audio understanding) | Mais alta | ✅ | $ | ❌ |

**Contexto dos números:** Parakeet v3 é mais preciso que Whisper large-v3 no Open ASR Leaderboard (6,32% vs 7,44% WER médio) com menos de metade do tamanho — **mas é focado em inglês/línguas europeias selecionadas**. O `large-v3-turbo` é 6,3× mais rápido que o large-v3 com só ~0,3% de WER a mais.

**Recomendação: `whisper.cpp` com `large-v3-turbo`, local, com Metal.**

Porquê:
- **Português de Portugal** é onde o Whisper ganha claramente.
- **Zero custo, zero latência de rede, funciona offline, privado.**
- É um binário C++ de ~2 MB (+ ~1,6 GB de modelo) — **trivial de embeber** no `.app` via `extraResources`. Não precisas de Python.
- No M4 com Metal, um utterance de 5 s transcreve em ~0,3 s.

Bindings: `nodejs-whisper` / `smart-whisper`, ou simplesmente `spawn` do CLI (mais controlo, menos dores de compilação nativa).

> **Nota:** o Gemini transcreve bem, mas não é um modelo ASR dedicado — não bate o Whisper large-v3 em WER estrito, e adiciona um round-trip de rede. Usa o Gemini para *pensar*, não para *ouvir*.

---

## 4. Gerar a voz — clonagem

Esta é a parte mais difícil e onde te vais queimar se escolheres mal. Vamos por partes.

### 4.1 A pergunta que decide tudo: quanto áudio tens?

- **10–30 s** → *zero-shot cloning*. Todos os modelos modernos fazem. Qualidade "muito parecido".
- **30 min – 5 h** → *fine-tuning*. Identidade e prosódia muito superiores. É o que o post do Reddit que enviaste está a discutir ("if you have lots of...").
- **ElevenLabs Professional Voice Cloning** exige 30+ min e é o benchmark de fidelidade do mercado.

*(Nota: não consegui abrir o link do Reddit — o reddit.com bloqueia fetch automatizado. Reconstruí o panorama a partir de benchmarks e comparativos de 2026, listados nas fontes.)*

### 4.2 Opção A — API cloud (recomendo para a v1)

| Serviço | TTFA (P50) | Clonagem | Preço | Free tier |
|---|---|---|---|---|
| **Fish Audio S2** | **490 ms medido** (frase curta, `-free`) | ✅ | **~$15 / 1M bytes** nos modelos pagos | ✅ `s2.1-pro-free` gera sem saldo |
| Cartesia Sonic-3 | 188 ms (IQR largo, 100 ms) | ✅ instant + pro | $$ | Limitado |
| Gradium | **155 ms** (o mais baixo) | ✅ | $$ | — |
| ElevenLabs Flash v2.5 | 288 ms | ✅ **PVC com 30+ min de áudio** | $60–165 / 1M chars | 10k créditos (~20 min)/mês, 3 slots IVC |
| ElevenLabs Turbo v2.5 | 264 ms | ✅ | $$$ | — |

**Resposta direta à tua pergunta "existe alguma API gratuita?":**
**Não, não há nada gratuito-para-sempre que preste.**

> ✅ **Verificado na prática (Agosto 2026).** Há sim, e está na escolha do modelo — que não é óbvia:
>
> | modelo | resultado |
> |---|---|
> | `s2.1-pro`, `s2-pro`, `s1` | `402 — Insufficient API credit` |
> | **`s2.1-pro-free`** | **gera, sem saldo nenhum** |
>
> O crédito da API da Fish é comprado à parte do crédito da plataforma, e os modelos pagos recusam sem ele. O `-free` não. A mensagem de erro do 402 não menciona o `-free` em lado nenhum — só se descobre a tentar.

- **Fish Audio `s2.1-pro-free`** — clonagem e síntese sem pagar. É o default do projeto.
- **ElevenLabs** — 10k créditos/mês ≈ 20 minutos, utilizáveis por API. Esgota-se depressa no uso diário.

**Só precisas de pagar** se quiseres o `s2.1-pro` (~$15/1M bytes), presumivelmente com melhor qualidade e prioridade. Vale a pena comparar antes de decidir.

**A minha escolha para a v1: Fish Audio S2.** Melhor rácio qualidade/latência/preço, e o free tier deixa-te clonar e validar antes de pagares um cêntimo.
**Se a fidelidade exata da tua voz for inegociável:** ElevenLabs Professional Voice Cloning (Creator, $22/mês) — treina com os teus 30+ min e é o topo do mercado.

### 4.3 Opção B — Local (grátis, privado, mais trabalho)

| Modelo | Licença | Português | VRAM/RAM | Qualidade | Notas |
|---|---|---|---|---|---|
| **Chatterbox Multilingual v3** | **MIT** ✅ | ✅ (23–25 línguas) | ~4 GB | Muito boa | Watermark **PerTh** embebido em tudo. Melhor DX. Turbo: clona com 10 s, ~6 GB |
| **Qwen3-TTS** (0.6B/1.7B) | **Apache 2.0** ✅ | ✅ | Pequeno | Boa | **Corre em MLX no Apple Silicon**, 100% offline. Clona com 3 s |
| F5-TTS | Código MIT, pesos NC | ⚠️ inglês-first (há checkpoints PT-BR da comunidade) | ~6 GB | **Melhor qualidade bruta** em inglês; prosódia excelente em textos longos | Setup mais chato (~90 min) |
| XTTS-v2 | **CPML (não-comercial)** ⚠️ | ✅ multilingue nativo | 4 GB | Boa, referência histórica | **Coqui fechou** — sem manutenção oficial, mantido pela comunidade. Risco. |
| Fish Speech S2 (pesos) | Research License (**NC**) ⚠️ | ✅ | 12 GB+ | Melhor WER no Seed-TTS-Eval | 4B — grande demais para 16 GB confortavelmente |
| CosyVoice2-0.5B | Apache-ish | ✅ | ~8 GB | Boa | **~150 ms first-packet em streaming** |
| Kokoro-82M | Apache 2.0 | ⚠️ | Minúsculo | Boa mas... | **NÃO clona vozes.** Útil como voz de fallback instantânea |

**⚠️ Realidade de latência no teu M4 base (16 GB):** modelos de difusão/flow-matching (F5-TTS, XTTS) em MPS correm com **RTF ≈ 1,0** num M3 — ou seja, gerar 10 s de fala demora ~10 s. Num M4 base espera algo semelhante. **Isto torna TTS local inutilizável sem o truque da §4.4.**

**Recomendação local: Chatterbox Multilingual v3** (MIT, PT, 4 GB, melhor DX) ou **Qwen3-TTS via MLX** (Apache 2.0, pequeno, otimizado para Apple Silicon — a aposta mais interessante para uma app Mac).

### 4.4 O truque que torna tudo isto viável: **streaming por frase**

Este é o ponto mais importante de todo o documento.

**Errado:**
```
LLM gera resposta completa (2 s) → TTS gera áudio completo (4 s) → toca
= 6 s de silêncio. Inutilizável.
```

**Certo:**
```
LLM streama tokens
  └→ chunker corta em fronteiras de frase (. ! ? … ou 120 chars)
       └→ frase 1 → TTS → fila de reprodução → COMEÇA A TOCAR
            (entretanto a frase 2 já está a ser sintetizada em paralelo)
```

A latência percebida passa a ser **só o tempo de sintetizar a primeira frase curta**.

**Bónus:** no system prompt, instrui o modelo a **começar sempre com uma frase curta**. "Sim, claro." é sintetizado em 200 ms; "Baseando-me na análise dos dados que forneceste, parece-me que..." em 2 s. Isto sozinho corta ~1 s de latência percebida.

### 4.5 Arquitetura: interface `TTSProvider` desde o dia 1

Não te comprometas com um fornecedor. Define:

```ts
interface TTSProvider {
  synthesize(text: string, voiceId: string): AsyncIterable<Uint8Array>  // streaming
  cloneVoice?(samples: File[], name: string): Promise<string>
  readonly latencyClass: 'realtime' | 'batch'
}
```

Implementações: `FishAudioProvider`, `ElevenLabsProvider`, `LocalChatterboxProvider`, `KokoroProvider` (fallback rápido). Trocas nas definições, sem tocar no resto da app.

### 4.6 Nota sobre a voz

Clonar a tua própria voz é o teu direito. Se o áudio que tens for de outra pessoa, precisas do consentimento dela — e nota que o **Chatterbox marca todo o áudio gerado com watermark PerTh** por defeito (feature se te importas com proveniência, constrangimento se não).

---

## 5. Arquitetura da aplicação

```
┌─────────────────────────── Electron Main (Node) ─────────────────────────┐
│                                                                          │
│  Tray + globalShortcut + gestão de janelas                               │
│  uiohook-napi (double-tap de modificador)                                │
│  Porcupine (wake word "Jarvis")                                          │
│                                                                          │
│  ┌── Sidecars (spawn, em extraResources) ──────────────┐                  │
│  │  whisper.cpp  --model large-v3-turbo  (STT)         │                  │
│  │  [opcional] tts-server (Chatterbox/Qwen3 local)     │                  │
│  └─────────────────────────────────────────────────────┘                 │
│                                                                          │
│  ┌── Orchestrator (a máquina de estados do Jarvis) ────┐                  │
│  │  VAD → STT → Gemini 3 Flash (stream)                │                  │
│  │      → SentenceChunker → TTSProvider → AudioQueue   │                  │
│  │  Estados: idle→listening→thinking→speaking→idle     │                  │
│  │  Barge-in: se VAD dispara durante speaking → abort  │                  │
│  └─────────────────────────────────────────────────────┘                 │
│                                                                          │
└──────────────────── IPC (contextBridge, contextIsolation) ───────────────┘
                                    ↕
┌─────────────────────── Renderer (React + R3F) ───────────────────────────┐
│  <Orb/>  ← GLSL, driven por AnalyserNode (mic OU playback)               │
│  <Caption/>  transcrição + resposta                                      │
│  <SettingsPopover/>                                                      │
└──────────────────────────────────────────────────────────────────────────┘
```

### 5.1 Orçamento de latência (realista, M4)

Medido no M4, com o pipeline a correr (`JARVIS_SELFTEST_RUNS=3`), Agosto 2026:

| Passo | 1ª vez | Já quente |
|---|---|---|
| **VAD endpointing** (fim de fala) | 250 ms | 250 ms |
| STT — no caminho crítico | 678 ms | **85 ms** |
| LLM até ao primeiro token | 523 ms | **~400 ms** |
| TTS 1ª frase curta ("Olá.") | 521 ms | **~450 ms** |
| **Turno completo** | 2483 ms | **~1,0 s** |

O modelo carrega quando o microfone abre, não à primeira frase — na app a sério isso acontece enquanto a pessoa decide o que dizer. A primeira volta ainda paga o handshake TLS.

### Quatro decisões que valeram, todas medidas

**1. Chunker por frase.** `"Olá."` sintetiza em 400 ms; a mesma resposta inteira num só pedido levava 2374 ms.

| texto | tempo |
|---|---|
| `Sim, claro.` (11 chars) | 490 ms |
| `Amanhã em Lisboa faz sol e vinte e quatro graus.` (48) | 1436 ms |
| frase de 88 chars | 2374 ms |

**2. Raciocínio desligado no LLM.** O `gemini-2.5-flash` gastava 396 tokens a pensar antes da primeira palavra: 2403 ms com raciocínio, 655 ms sem.

**3. whisper-server em vez de whisper-cli.** O CLI recarrega o modelo de 1,6 GB a cada frase (1,8 s); com o servidor a segurar o modelo em memória, 955 ms.

**4. Transcrever durante o silêncio, antes de o VAD confirmar.** O VAD espera `redemptionMs` de silêncio para ter a certeza de que a frase acabou. Essa espera era tempo morto; agora é durante ela que o whisper trabalha. Quando o utterance chega, a transcrição está praticamente feita: **333 ms de STT passam a 85 ms no caminho crítico**. Se a pessoa retomar a fala, o trabalho deita-se fora — é barato, corre em paralelo com uma espera que existiria de qualquer forma.

**5. `redemptionMs` de 380 para 250.** Cada milissegundo aqui é espera pura. Com o ponto 4, encurtá-lo já não é o único ganho — mas continua a ser 130 ms diretos.

**6. `audio_ctx` adaptado à duração.** O encoder do Whisper processa sempre uma janela de 30 s, mesmo para uma frase de um segundo, e paga-a por inteiro. Encurtá-la leva os 955 ms a **333 ms**.

> ⚠️ **Mas tem de ser adaptado, não fixo.** Com 512 frames num áudio de 12 s o modelo entrou em ciclos de repetição (`"por... por... por..."`) **e** demorou 5789 ms — pior do que não encurtar. A falha não é degradação suave, é lixo. Daí a margem de 40% sobre a duração real, e testes que a protegem.

Qualidade a 512 frames, quatro frases curtas em pt-PT contra 768, 1024 e janela completa: três idênticas em todos os valores, a quarta errada em todos — numa delas foi a janela completa que errou.

### Reconhecimento, afinado contra 18 gravações reais

Áudio sintético não serve para isto: é limpo, tem sempre a mesma voz, e nunca reproduz os casos que falham. Com gravações reais (`npm run tune:stt`):

| ajuste | veredito |
|---|---|
| **`prompt` em português** | ✅ **Adotado.** "Olá Jarvis, tudo bem?" saía "Olá, já reviu-se tudo bem."; "Olá!" saía "Ola." Custa ~10 ms |
| **Limiares do VAD 0.55 → 0.4** | ✅ **Adotado.** 5 de 18 gravações eram fala a sério que foi descartada, todas entre 0.52 e 0.69 de confiança — 28% do que foi dito |
| Beam search | ❌ Entra em ciclos de repetição ("Ola. Ola.", "A D A D A D") e é 4× mais lento |
| `audio_ctx` completo | ❌ Em áudio real piora tanto quanto melhora, e custa 3×. A suspeita que eu tinha em áudio sintético não se confirmou |

**Fica por resolver:** frases abaixo de ~0,7 s. "ótimo" a 1,0 s transcreve bem; a 0,6 s sai "Atim", e nenhuma das configurações corrige. É uma limitação do Whisper com pouco contexto.

**O que domina agora:** o LLM (~400 ms) e o TTS (~450 ms), ambos idas e voltas à rede. O STT local, que era o maior custo, está praticamente fora do caminho crítico.

Para descer mais:
- **TTS em streaming** (consumir PCM em vez de esperar pelo mp3 completo da frase) — vale talvez 150–200 ms.
- **Um modelo mais rápido** no LLM, ou o Live API em modo texto (§1.3).
- **Modelo de STT quantizado** (`q5_0`, 547 MB): não muda o caminho crítico, mas o arranque a frio desce de ~7 s para ~2 s.

Com o caminho Live API (texto) da §1.3, dá para chegar a **~450–700 ms** — mas só se aceitares o custo de streamar áudio contínuo para a Google.

### 5.2 Barge-in (interromper o Jarvis)

Se o VAD detetar fala enquanto o estado é `speaking`: abortar o `AudioQueue`, cancelar o stream de TTS, cancelar o pedido ao LLM, voltar a `listening`. Sem isto, uma resposta longa e errada é insuportável. Deve estar na v1.

---

## 6. Build e packaging (o requisito "tem de ser uma só app")

**Stack:** `electron-vite` (dev rápido, HMR no renderer) + `electron-builder` (dmg + notarização).

**Binários nativos:**
```jsonc
// electron-builder.yml
extraResources:
  - from: "resources/bin/${os}/"    to: "bin"
  - from: "resources/models/"       to: "models"
asarUnpack:
  - "**/*.node"
```
Aceder em runtime via `process.resourcesPath` (e lembra-te que em dev o caminho é diferente — abstrai isso numa função `getResourcePath()`).

**Info.plist / entitlements obrigatórios no macOS:**
- `NSMicrophoneUsageDescription` — sem isto a app crasha ao pedir o mic
- `LSUIElement: true` — app só na menu bar
- Entitlement `com.apple.security.device.audio-input`
- Hardened runtime + notarização (senão o Gatekeeper bloqueia)
- Se embeberes PyTorch/Python: `com.apple.security.cs.allow-jit` e `allow-unsigned-executable-memory`

**⚠️ O maior risco de packaging: TTS local em Python.** Um bundle com PyTorch são 2–4 GB e a notarização de binários PyInstaller é dolorosa. O `whisper.cpp` é o oposto — C++ puro, binário pequeno, trivial de assinar.

**Por isso a estratégia é assimétrica e deliberada:**
> **STT local (fácil de embeber) + TTS cloud (v1)**. O `.app` fica em ~1,8 GB (quase tudo o modelo do Whisper) e assina sem drama. O TTS local entra depois como **download opcional** feito pela app no primeiro arranque, não como parte do bundle.

---

## 7. Roadmap

**Fase 0 — Esqueleto (o mais divertido, fá-lo primeiro)**
Electron + Vite + React. Janela transparente `type: 'panel'`, click-through com hover. Tray com `LSUIElement`. `⌥Space` a mostrar/esconder. Orb R3F com os 5 estados a serem trocados por botões de debug. **Sem áudio nenhum.** Objetivo: ver a coisa a flutuar por cima do teu VS Code e ficares feliz.

**Fase 1 — Pipeline mínimo end-to-end**
Mic → Silero VAD → whisper.cpp (sidecar) → Gemini 3 Flash → Fish Audio (voz default) → playback. Orb ligado ao `AnalyserNode` real. **Objetivo: falar e ser respondido.**

**Fase 2 — A tua voz + fluidez**
Clonar a voz no Fish Audio. Streaming por frase. Barge-in. Legendas. Modo B (overlay imersivo). Popover de definições.

**Fase 3 — Mãos livres e polish**
Porcupine "Jarvis". Double-tap de modificador (`uiohook-napi`). Palmas (opt-in, com slider). Persistência de conversa. Animações de transição entre estados.

**Fase 4 — Jarvis a sério**
Tool calling no Gemini (calendário, ficheiros, browser, shell, controlo do Mac). Memória persistente. Skills. *É aqui que vais querer olhar para como o Hermes Agent modela skills e memória.*

**Fase 5 — Independência**
TTS local (Chatterbox/Qwen3-TTS MLX) como download opcional. Modo 100% offline. *(Fine-tune da voz só se gravares 30+ min — ver §8.)*

---

## 8. Decisões tomadas

| Questão | Decisão | Consequência |
|---|---|---|
| Quanto áudio da voz? | **Menos de 1 minuto** | Só **zero-shot cloning**. O ElevenLabs *Professional Voice Cloning* (30+ min) fica fora, e o fine-tune local da fase 5 também — a não ser que grave mais material. |
| Orçamento | **~€15–20/mês** | **TTS cloud**. Fish Audio S2 como escolha primária: clonagem no free tier para validar, ~$15/1M bytes depois. |
| Por onde começar | **Fase 0** | Esqueleto visual primeiro, pipeline de áudio na fase 1. |

**O que isto muda no plano:** o teto de qualidade da voz passa a ser o do zero-shot, não o do fine-tune. Se mais tarde gravares 30+ minutos, o caminho do PVC/fine-tune reabre e vale a pena — a diferença de identidade e prosódia é grande. Fica registado como opção da fase 5, não como plano.

### Ainda por decidir

1. **A voz de referência está em português?** Se estiver, o F5-TTS sai da lista local (é inglês-first) e o Chatterbox Multilingual v3 ou o Qwen3-TTS passam a ser os candidatos.
2. **Wake word na v1 ou só atalho?**

---

## 9. Estado da implementação

**Fase 0 — feita.** Ver [README](../README.md).

Janela HUD transparente `type: 'panel'` com click-through seletivo, app só de menu bar, `⌥Space` + `Esc`, e o orb em GLSL com os cinco estados e transições interpoladas. Os níveis de áudio são simulados — o pipeline real entra na fase 1.

Duas notas que valem para as fases seguintes:

- **Sem `"type": "module"`.** O main do Electron 43 não expõe named exports ESM do módulo `electron`. Main e preload compilam para CJS — o que também evita dores com os módulos nativos da fase 1 (`onnxruntime-node` para o Silero VAD, `uiohook-napi` para o duplo-toque).
- **Sem `EffectComposer`.** O bloom sobre fundo transparente tende a devolver um retângulo preto; o halo é um `radial-gradient` em CSS por trás do canvas, que custa praticamente nada e é fiável.

---

## Fontes

**Hermes Agent & Gemini**
- [Hermes Agent](https://hermes-agent.org/) · [Gemini Live API overview](https://ai.google.dev/gemini-api/docs/live-api) · [Live API capabilities](https://ai.google.dev/gemini-api/docs/live-api/capabilities) · [Configure language and voice](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/configure-language-voice) · [Custom voice feature request](https://github.com/google/adk-docs/issues/487) · [Gemini API Pricing Aug 2026](https://benchlm.ai/google/api-pricing) · [Gemini pricing 2026](https://www.cloudzero.com/blog/gemini-pricing/) · [Gemini 3.1 Flash Audio model card](https://deepmind.google/models/model-cards/gemini-3-1-flash-audio/)

**STT**
- [Best open source STT 2026 (benchmarks) — Northflank](https://northflank.com/blog/best-open-source-speech-to-text-stt-model-in-2026-benchmarks) · [Parakeet vs Whisper vs Nemotron](https://openwhispr.com/blog/parakeet-vs-whisper-vs-nemotron) · [Whisper large-v3-turbo vs Parakeet](https://www.arunbaby.com/speech-tech/0073-whisper-vs-parakeet-asr-decision/) · [Best STT Providers 2026 — Coval](https://www.coval.ai/blog/best-speech-to-text-providers-in-2026-independent-benchmarks-and-how-to-choose/) · [Speech Recognition 2026 — CodeSOTA](https://www.codesota.com/guides/speech-recognition)

**TTS & voice cloning**
- [Best Open-Source TTS 2026: Chatterbox vs Fish Speech vs Qwen3](https://neosophie.com/en/blog/20260317-tts) · [Best Open-Source Voice Cloning Models 2026 — 6 Tested](https://rarebuildsoftware.com/blog/best-open-source-voice-cloning-2026) · [Chatterbox Turbo — Resemble AI](https://www.resemble.ai/learn/models/chatterbox-turbo) · [Chatterbox Multilingual v3](https://www.resemble.ai/resources/chatterbox-multilingual-v3-tts-with-embedded-watermarking-for-25-languages) · [Best Open Source Models for Voice Cloning — SiliconFlow](https://www.siliconflow.com/articles/en/best-open-source-models-for-voice-cloning) · [Best Local TTS Models 2026](https://localaimaster.com/blog/best-local-tts-models) · [Open-source TTS: benchmarks, licenses, hardware — TextToLab](https://texttolab.com/blog/open-source-text-to-speech) · [F5-TTS paper](https://arxiv.org/pdf/2410.06885)

**TTS APIs & latência**
- [TTS Latency Benchmark 2026 (TTFA)](https://gradium.ai/content/tts-latency-benchmark-2026) · [Best TTS APIs for Real-Time Voice Agents 2026 — Inworld](https://inworld.ai/resources/best-voice-ai-tts-apis-for-real-time-voice-agents-2026-benchmarks) · [Fish Audio Pricing 2026](https://texttolab.com/blog/fish-audio-pricing) · [ElevenLabs vs Cartesia 2026](https://futureagi.com/blog/elevenlabs-vs-cartesia-tts-2026/) · [ElevenLabs Pricing 2026](https://fish.audio/vs/pricing/elevenlabs/)

**Apple Silicon**
- [Best Local TTS Models for Mac 2026](https://www.murmurtts.com/blog/local-tts-models-mac-creator-guide-2026) · [Qwen3-TTS on Apple Silicon (MLX)](https://github.com/kapi2800/qwen3-tts-apple-silicon) · [MimikaStudio](https://boltzmannentropy.github.io/mimikastudio.github.io/)

**Wake word & VAD**
- [Wake Word Detection Guide 2026 — Picovoice](https://picovoice.ai/blog/complete-guide-to-wake-word/) · [openWakeWord](https://github.com/dscripka/openWakeWord)

**Electron & orb**
- [Frameless Window](https://www.electronjs.org/docs/latest/tutorial/custom-window-styles) · [BaseWindow options](https://www.electronjs.org/docs/latest/api/structures/base-window-options) · [electron-builder — Application Contents](https://www.electron.build/docs/contents/) · [ElevenLabs UI Orb component](https://ui.elevenlabs.io/docs/components/orb) · [Codrops — 3D Audio Visualizer with Three.js](https://tympanus.net/codrops/2025/06/18/coding-a-3d-audio-visualizer-with-three-js-gsap-web-audio-api/) · [voiceorb (GLSL orb)](https://github.com/aguscruiz/voiceorb) · [clap-detector](https://www.npmjs.com/package/clap-detector) · [Clap detection — 0110.be](https://0110.be/posts/Clap_detection_-_Trigger_your_anything)
