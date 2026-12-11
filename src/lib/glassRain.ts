/** Small, bounded rain-on-glass simulation. Coordinates are CSS pixels.
 * Inspired by Lucas Bebber's Codrops Rain & Water Effect Experiments:
 * beads merge, gain mass and slide, collecting the smaller beads below them.
 */
export interface GlassDrop {
  x: number
  y: number
  radius: number
  speed: number
  age: number
  seed: number
}

export class GlassRain {
  readonly drops: GlassDrop[] = []
  private spawn = 0
  private time = 0

  constructor(private random: () => number = Math.random) {}

  clear() {
    this.drops.length = 0
    this.spawn = 0
    this.time = 0
  }

  step(dt: number, width: number, height: number, rain: number, moving = true) {
    dt = Math.min(0.08, Math.max(0, dt))
    this.time += dt
    this.spawn += dt * rain * 26
    while (this.spawn >= 1) {
      this.spawn--
      if (this.drops.length >= 110) continue
      const edge = this.random()
      // Most water clings near the cold window frame; leave the cone legible.
      const x = edge < 0.35 ? this.random() * width * 0.19
        : edge < 0.7 ? width * (0.81 + this.random() * 0.19) : this.random() * width
      this.drops.push({
        x, y: this.random() * height,
        radius: 3 + this.random() ** 2 * 7.5,
        speed: 0, age: 0, seed: this.random() * 100,
      })
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const drop = this.drops[i]
      drop.age += dt
      drop.radius -= dt * (rain > 0 ? 0.025 : 0.65)
      if (moving && (drop.radius > 6.2 || drop.speed > 0)) {
        drop.speed = Math.min(240, drop.speed + dt * (24 + drop.radius * 9))
        drop.x += Math.sin(this.time * 1.7 + drop.seed) * dt * 3
        drop.y += drop.speed * dt
      }
      if (drop.y - drop.radius > height || drop.radius < 1 || drop.age > 65) {
        this.drops.splice(i, 1)
      }
    }
    // Bounded at 110 beads: no unbounded all-pairs particle population.
    if (moving) for (let i = 0; i < this.drops.length; i++) {
      const a = this.drops[i]
      for (let j = this.drops.length - 1; j > i; j--) {
        const b = this.drops[j]
        const r = (a.radius + b.radius) * 0.8
        if (Math.abs(a.y - b.y) > r || Math.abs(a.x - b.x) > r) continue
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > r * r) continue
        const area = a.radius ** 2 + b.radius ** 2
        a.x = (a.x * a.radius ** 2 + b.x * b.radius ** 2) / area
        a.y = Math.max(a.y, b.y)
        a.radius = Math.min(11.5, Math.sqrt(area))
        a.speed = Math.max(a.speed, b.speed)
        this.drops.splice(j, 1)
      }
    }
  }
}
