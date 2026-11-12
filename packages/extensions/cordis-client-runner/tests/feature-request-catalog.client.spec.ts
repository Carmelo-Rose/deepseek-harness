/** Owner-local expected output for the new model-readable slot occupants. */
import { expect, it } from 'vitest'
import { CLIENT_SLOT_API } from '../src/client/slot-catalog.ts'

it('locates hosted feature requests in the footer and persistent shell overlay', () => {
  expect(CLIENT_SLOT_API.flatMap(entry => entry.occupants
    .filter(occupant => occupant.startsWith('client-ui-feature-request '))
    .map(occupant => ({ key: entry.key, occupant })))).toMatchInlineSnapshot(`
    [
      {
        "key": "shell.overlay",
        "occupant": "client-ui-feature-request RequestForm id 'feature-request'",
      },
      {
        "key": "sidebar.footer.action",
        "occupant": "client-ui-feature-request RequestFooter id 'feature-request'",
      },
    ]
  `)
})
