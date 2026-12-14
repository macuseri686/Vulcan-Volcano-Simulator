import { expect, it } from 'vitest'
import { lavaBanks } from './lavaChannel'

it('confines lava in chutes and spreads it at the toe and on shallow benches',()=>{
  const chute=lavaBanks(70,.7,.8,400,0,0,0)
  const bench=lavaBanks(70,.03,.8,400,0,0,0)
  const toe=lavaBanks(70,.7,1,10,0,0,0)
  expect(bench.left).toBeGreaterThan(chute.left)
  expect(toe.left).toBeGreaterThan(chute.left)
})

it('deflects the stream away from a high bank without pinching off the opposite arm',()=>{
  const open=lavaBanks(70,.3,.4,500,0,0,0)
  const wall=lavaBanks(70,.3,.4,500,30,-10,0)
  expect(wall.left).toBeLessThan(open.left*.5)
  expect(wall.right).toBeGreaterThan(open.right)
})
