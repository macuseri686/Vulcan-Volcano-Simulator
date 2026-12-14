/** Conservative, hysteretic resolution scaling based on visible frame intervals. */
export class AdaptiveResolution {
  scale = 1
  private duration = 0
  private frames = 0
  private slowFrames = 0
  private missedFrames = 0
  private goodWindows = 0

  reset(scale = 1) {
    this.scale = scale
    this.duration = this.frames = this.slowFrames = this.missedFrames = this.goodWindows = 0
  }

  sample(seconds: number): number | null {
    // Ignore background-tab gaps and startup pauses rather than reacting to
    // a single scene rebuild or a suspended browser tab.
    if (seconds <= 0 || seconds > 0.75) {
      this.reset(this.scale)
      return null
    }
    this.duration += seconds
    this.frames++
    if (seconds > 0.022) this.slowFrames++
    if (seconds > .04) this.missedFrames++
    if (this.duration < 2) return null
    const slowFraction = this.slowFrames / this.frames
    const average = this.duration / this.frames
    const recurringHitches = this.missedFrames >= 3 && this.missedFrames >= this.frames * .04
    this.duration = this.frames = this.slowFrames = this.missedFrames = 0
    let next = this.scale
    if (slowFraction > 0.25 || recurringHitches) {
      this.goodWindows = 0
      next = Math.max(0.7, this.scale - 0.1)
    } else if (slowFraction < 0.05 && average < 0.0175) {
      if (++this.goodWindows >= 3) {
        next = Math.min(1, this.scale + 0.1)
        this.goodWindows = 0
      }
    } else this.goodWindows = 0
    next = Math.round(next * 10) / 10
    if (next === this.scale) return null
    this.scale = next
    return next
  }
}
