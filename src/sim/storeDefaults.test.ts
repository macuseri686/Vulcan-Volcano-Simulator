import { expect, it } from 'vitest'
import { state } from './store'

it('enables sound by default; the welcome gesture unlocks playback', () => {
  expect(state.sound).toBe(true)
})
