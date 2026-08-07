import { useEffect } from 'react'

/**
 * Click-through seletivo.
 *
 * A janela ignora o rato por defeito (`setIgnoreMouseEvents(true, { forward: true })`),
 * senão o quadrado inteiro da HUD apanhava os cliques destinados à app por baixo.
 * O `forward: true` faz com que os `mousemove` cheguem na mesma ao renderer, o que
 * nos deixa detetar quando o cursor entra numa zona marcada com `data-interactive`
 * e ligar a interatividade só nessa altura.
 *
 * Requisito: o `<canvas>` tem de ter `pointer-events: none` — o `elementFromPoint`
 * salta elementos nessas condições, e é assim que o hit-test circular do orb
 * (um `div` por cima do canvas) funciona.
 */
export function useInteractiveZones(): void {
  useEffect(() => {
    let interactive = false

    const apply = (next: boolean): void => {
      if (next === interactive) return
      interactive = next
      window.jarvis.setInteractive(next)
    }

    const onMove = (event: MouseEvent): void => {
      const el = document.elementFromPoint(event.clientX, event.clientY)
      apply(Boolean(el?.closest('[data-interactive]')))
    }

    // Se o cursor sair da janela sem passar por uma zona interativa, desligamos.
    const onLeave = (): void => apply(false)

    window.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)

    return () => {
      window.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
      window.jarvis.setInteractive(false)
    }
  }, [])
}
