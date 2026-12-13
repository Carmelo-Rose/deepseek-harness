/** Hosted feature requests no longer occupy client slots. */
import { expect, it } from 'vitest'
import { CLIENT_SLOT_API } from '../src/client/slot-catalog.ts'

it('registers no hosted feature-request slot occupant', () => {
  const occupants = CLIENT_SLOT_API.flatMap(entry => entry.occupants)
  expect(occupants.filter(occupant => occupant.includes('feature-request'))).toEqual([])
})
