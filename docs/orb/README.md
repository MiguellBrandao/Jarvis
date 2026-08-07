# Variantes visuais do orb

Cada pasta tem os cinco estados (`idle`, `listening`, `thinking`, `speaking`,
`error`) fotografados sobre fundo escuro e sobre fundo claro. A HUD flutua sobre
conteúdo arbitrário, por isso tem de se ler nos dois.

Regeneradas com:

```bash
JARVIS_CAPTURE_DIR=docs/orb/<variante> npm run dev
```

## A — translúcido

Só fresnel, sem luz direcional. Interior muito transparente (alpha base 0.30).

- **A favor:** parece luz contida, não um objeto. Etéreo, o mais "sci-fi".
- **Contra:** o fresnel é simétrico em torno do eixo da câmara, logo não há
  volume — lê-se como um disco. O relevo do ruído só aparece na silhueta. Sobre
  fundo claro fica lavado.

## B — saturado

Luz direcional, mas os pesos da mistura saturam em 1.0 e a cor escura nunca
aparece.

- **A favor:** volume nítido, relevo visível em toda a superfície.
- **Contra:** monocromático e opaco — lê-se como plástico.

## C — equilibrado (atual)

Luz direcional com os pesos abaixo de 1.0 para a cor escura sobreviver, mais
specular estreito e alpha que segue a luz (zonas à sombra mais translúcidas).

- **A favor:** tem volume e relevo, mantém alguma translucidez, e funciona sobre
  claro e escuro.
- **Contra:** ainda mais perto de "esfera" do que de "energia".

## Onde mexer

- [`src/renderer/src/orb/theme.ts`](../../src/renderer/src/orb/theme.ts) —
  cores, relevo, velocidade e halo por estado
- [`src/renderer/src/orb/shaders.ts`](../../src/renderer/src/orb/shaders.ts) —
  iluminação e deslocamento por ruído
