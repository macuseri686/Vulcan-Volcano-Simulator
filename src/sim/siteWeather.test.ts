import { describe, expect, it } from 'vitest'
import { actions, state } from './store'

describe('site weather presets', () => {
  it('starts snowfall on Glacial Highlands and keeps manual overrides until changing site', () => {
    actions.selectEnv('glacier')
    expect(state.weather).toBe('snow')
    expect(state.fogDensity).toBe(1)
    actions.setAtmosphere('clear', .5, '#778899')
    expect(state.weather).toBe('clear')
    actions.selectEnv('mountain')
    expect(state.weather).toBe('storm')
    expect(state.fogDensity).toBe(1)
  })
  it('does not assign a rainy preset to the dry Hawaiian south coast', () => {
    actions.selectEnv('coast')
    expect(state.weather).toBe('clear')
  })
  it('applies the characteristic site weather when loading a specimen', () => {
    actions.selectEnv('glacier')
    actions.selectType('strato')
    expect(state.envId).toBe('mountain')
    expect(state.weather).toBe('storm')
    actions.selectEnv('glacier')
    actions.setAtmosphere('fog', 1, '#778899')
    actions.selectType('cinder') // moves back to its characteristic site
    expect(state.weather).not.toBe('snow')
  })
})
