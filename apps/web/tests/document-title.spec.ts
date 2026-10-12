import { describe, expect, it } from 'vitest'
import { transformClientTitle } from '../document-title.ts'

describe('transformClientTitle', () => {
  it('preserves dollar replacement characters and escapes HTML text', () => {
    expect(transformClientTitle('<title>工作台</title>', 'Budget $$ <Plan> & Build', '工作台'))
      .toBe('<title>Budget $$ &lt;Plan&gt; &amp; Build</title>')
  })
})
