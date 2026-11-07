/**
 * Outbound HTTP proxy support for DeepSeek Harness.
 *
 * Node's built-in `fetch` ignores `HTTP_PROXY` and friends, so every harness request would connect
 * directly no matter what the user exported. The launcher resolves one policy from the launch
 * environment and installs it as undici's global dispatcher, which is what `fetch` resolves — so
 * LLM adapters, web search, MCP over HTTP, and telemetry are covered without touching their code.
 *
 * This is a library, not a plugin: transport policy has one answer per process, so there is nothing
 * for a composition to mount, swap, or scope.
 *
 * Callers install the policy, build a dispatcher, ask how to send one request, describe that
 * route without credentials, build a child's environment, or strip the ambient one for a replay.
 * @module @deepseek-ai/dsh-http-proxy
 */

export {
  clearedProxyEnv,
  createRouteDispatcher,
  describeInstalledProxyRoute,
  installProxyFromEnvironment,
  proxyEnvironmentForChild,
  proxyRouteFor,
  type DispatcherOptions,
  type ProxyRoute,
} from './install.ts'
export { describeProxyRoute, type ProxyRouteDescription } from './policy.ts'
