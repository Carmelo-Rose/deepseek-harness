/** The Host half carries no registration; the browser half owns the Settings-seat launcher. */
import { expect, it } from 'vitest'
import * as HostPlugin from '../src/index.ts'

it('exports only the Host apply effect and registers nothing', () => {
  expect(Object.keys(HostPlugin)).toEqual(['apply'])
  HostPlugin.apply()
})
