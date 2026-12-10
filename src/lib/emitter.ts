type Handler<T = any> = (payload: T) => void

/** Tiny typed event bus — keeps Vue and the three.js runtime decoupled. */
export class Emitter<Events extends Record<string, any>> {
  private map = new Map<keyof Events, Set<Handler>>()

  on<K extends keyof Events>(event: K, handler: Handler<Events[K]>) {
    if (!this.map.has(event)) this.map.set(event, new Set())
    this.map.get(event)!.add(handler)
    return () => this.off(event, handler)
  }

  off<K extends keyof Events>(event: K, handler: Handler<Events[K]>) {
    this.map.get(event)?.delete(handler)
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]) {
    this.map.get(event)?.forEach((h) => h(payload))
  }
}
