/**
 * Web-only theme override plugin, node half. The empty apply gives Loader a
 * host-side row while the browser half ships through `exports["./client"]`.
 */

/** Host plugin body — this package contributes Web-only browser presentation. */
export function apply(): void {}
