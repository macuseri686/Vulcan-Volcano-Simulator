export interface GlassPanel { left: number; top: number; right: number; bottom: number }

/** Observe only layout, never telemetry/text mutations. No per-frame DOM reads.
 * Rectangles are viewport-normalized, top-down; the renderer handles UV flip.
 */
export function observeGlassPanels(update: (panels: GlassPanel[]) => void) {
  const selector = '.topbar, .inspector, .sequence-bar, .view-popover, .modal-dialog'
  let frame = 0
  let disposed = false
  const observed = new Set<Element>()
  const schedule = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(measure)
  }
  const resize = new ResizeObserver(schedule)
  const measure = () => {
    frame = 0
    const elements = [...document.querySelectorAll<HTMLElement>(selector)]
    for (const el of observed) if (!elements.includes(el as HTMLElement)) {
      resize.unobserve(el)
      observed.delete(el)
    }
    const panels: GlassPanel[] = []
    for (const el of elements) {
      if (!observed.has(el)) { resize.observe(el); observed.add(el) }
      // Chromium can report a layout box for content of a closed <details>.
      // It must not leave a ghost condensation rectangle on the scene.
      if (el.closest('details:not([open])')) continue
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || !el.getClientRects().length) continue
      panels.push({
        left: r.left / innerWidth, top: r.top / innerHeight,
        right: r.right / innerWidth, bottom: r.bottom / innerHeight,
      })
    }
    update(panels.slice(0, 8))
  }
  // Only UI structure/style changes can affect panel placement. Telemetry
  // updates are text nodes and are deliberately excluded.
  const mutation = new MutationObserver(records => {
    if (records.some(r => r.type === 'attributes'
      ? r.target instanceof Element && (r.target.matches(`${selector}, .app, details`))
      :
      [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === Node.ELEMENT_NODE))) schedule()
  })
  const root = document.querySelector('.app')
  if (root) mutation.observe(root, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['class', 'style', 'open', 'hidden'],
  })
  window.addEventListener('resize', schedule)
  const transition = (event: Event) => {
    if (event.target instanceof Element && event.target.matches(`${selector}, .app, .ui`)) schedule()
  }
  document.addEventListener('toggle', schedule, true)
  document.addEventListener('transitionend', transition, true)
  schedule()
  return () => {
    disposed = true
    cancelAnimationFrame(frame)
    resize.disconnect()
    mutation.disconnect()
    window.removeEventListener('resize', schedule)
    document.removeEventListener('toggle', schedule, true)
    document.removeEventListener('transitionend', transition, true)
  }
}
