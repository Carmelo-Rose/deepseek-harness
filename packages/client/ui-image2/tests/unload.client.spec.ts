// @vitest-environment jsdom
import { directToolLifecycleTests } from '../../ui-conversation/tests/direct-tool-lifecycle.client.ts'
import { apply } from '../src/client/composer.ts'
import { IMAGE2_TOOL_ID } from '../src/client/constants.ts'

directToolLifecycleTests(apply, IMAGE2_TOOL_ID)
