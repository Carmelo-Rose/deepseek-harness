// @vitest-environment jsdom
import { directToolLifecycleTests } from '../../ui-conversation/tests/direct-tool-lifecycle.client.ts'
import { apply } from '../src/client/index.ts'
import { VIDEO_TOOL_ID } from '../src/client/settings.ts'

directToolLifecycleTests((ctx) => {
  ctx.provide('resources', { register: () => () => {} } as never)
  apply(ctx)
}, VIDEO_TOOL_ID)
