# Jarvis

Assistente de voz pessoal para macOS: um orb 3D que flutua por cima de tudo,
ouve, pensa e responde com uma voz clonada.

O desenho completo — visual, pipeline de áudio, escolha de modelos, orçamento de
latência e packaging — está em [docs/IDEACAO.md](docs/IDEACAO.md).

## Estado: Fase 0 — esqueleto visual

O que já existe:

- Janela HUD transparente, sem moldura, `type: 'panel'` (flutua sobre apps em
  fullscreen e aparece em todos os Spaces)
- Click-through seletivo — os cliques atravessam a janela exceto sobre o orb
- App só de menu bar (sem Dock, sem ⌘Tab), com menu na tray
- Atalho global `⌥Space` para mostrar/esconder, `Esc` para fechar
- Orb 3D em GLSL com os cinco estados (`idle`, `listening`, `thinking`,
  `speaking`, `error`) e transições interpoladas
- Níveis de áudio **simulados** — o pipeline real entra na fase 1

Ainda **não** há microfone, STT, LLM nem TTS.

## Arrancar

```bash
npm install
npm run dev
```

O orb abre sozinho em dev. Usa o painel de debug (ou o menu da tray) para
percorrer os estados.

> **Se estiveres a correr a partir de um terminal dentro do VS Code** e a app
> rebentar com `Cannot read properties of undefined (reading 'isPackaged')`:
> o processo herdou `ELECTRON_RUN_AS_NODE=1`, que faz o Electron arrancar como
> Node puro. Corre `env -u ELECTRON_RUN_AS_NODE npm run dev`.

## Comandos

| | |
|---|---|
| `npm run dev` | Dev com HMR no renderer |
| `npm run typecheck` | TypeScript (main + preload, e renderer) |
| `npm run build` | Typecheck + bundle para `out/` |
| `npm run build:mac` | `.dmg` arm64 em `dist/` |
| `npm run gen:tray` | Regenera os ícones da menu bar |

## Afinar o orb sem olhar para o ecrã

```bash
JARVIS_CAPTURE_DIR=/tmp/orb npm run dev
```

Percorre os cinco estados, fotografa cada um sobre fundo escuro e sobre fundo
claro (a HUD flutua sobre conteúdo arbitrário, tem de se ler nos dois), grava os
PNGs e sai.

Os knobs visuais estão em dois sítios:

- [`src/renderer/src/orb/theme.ts`](src/renderer/src/orb/theme.ts) — cores,
  relevo, velocidade e halo de cada estado
- [`src/renderer/src/orb/shaders.ts`](src/renderer/src/orb/shaders.ts) — a
  iluminação e o deslocamento por ruído

## Estrutura

```
src/
├── main/          processo principal: janela, tray, atalhos, IPC
├── preload/       ponte contextIsolated (window.jarvis)
├── shared/        tipos partilhados entre main e renderer
└── renderer/      React + React Three Fiber
    └── src/orb/   o orb: shaders GLSL, tema por estado
```

## Notas de arquitetura

**Sem `"type": "module"`.** O main do Electron 43 não expõe named exports ESM do
módulo `electron`, e os módulos nativos que a fase 1 vai precisar
(`onnxruntime-node`, `uiohook-napi`) são CJS. Main e preload compilam para CJS;
o renderer é bundled pelo Vite e não é afetado.

**Sem pós-processamento.** O halo é um `radial-gradient` em CSS por trás do
canvas em vez de `Bloom` no `EffectComposer` — o pós-processamento com fundo
transparente tende a devolver um retângulo preto, e o gradiente custa
praticamente nada.

**O canvas tem `pointer-events: none`.** É o que permite ao `elementFromPoint`
chegar ao círculo de hit-test por baixo, que é quem decide onde a janela deixa
de ser click-through.
