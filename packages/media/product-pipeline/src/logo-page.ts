/**
 * Read-only status page for an existing logo-removal batch.
 * Chinese and English copy stays paired in this module.
 * @module @deepseek-ai/dsh-product-pipeline/logo-page
 */

/** Paired page copy. The Chinese and English objects have the same keys. */
export const logoPageCopy = {
  zh: {
    title: '批量去 logo',
    language: 'English',
    loading: '正在读取进度',
    draft: '等待处理',
    running: '正在去 logo',
    done: '处理结束',
    progress: '去 logo 执行进度',
    finished: '已完成 {done}/{total} 张',
    failed: '失败 {count} 张',
    unconfirmed: '未确认 {count} 张',
    output: '成品路径',
    disconnected: '连接中断，正在重试',
    empty: '请从主界面的「批量去 logo」创建任务',
    home: '返回主界面',
  },
  en: {
    title: 'Remove logos in a batch',
    language: '中文',
    loading: 'Loading progress',
    draft: 'Waiting to process',
    running: 'Removing logos',
    done: 'Processing finished',
    progress: 'Logo removal progress',
    finished: '{done}/{total} images finished',
    failed: 'Failed: {count}',
    unconfirmed: 'Unconfirmed: {count}',
    output: 'Output path',
    disconnected: 'Connection lost, retrying',
    empty: 'Create a task with batch logo removal on the main page',
    home: 'Back to main page',
  },
} as const

/** One language of {@link logoPageCopy}. */
export type LogoPageCopy = typeof logoPageCopy.zh

/**
 * Render a read-only page for the batch in the URL's `batch` query parameter.
 * Without a batch, the page links to the main interface and makes no requests.
 * Polling retries failures, pauses while hidden, and stops when processing ends.
 * @param path - document path of the logo-removal status route.
 * @returns a complete HTML document.
 */
export function logoRemovalPageHtml(path: string): string {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${logoPageCopy.zh.title}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f5f3; --ink: #1c1b19; --muted: #5e5a54; --line: #ddd8d0; --card: #fff; --accent: #1f4b99; --warn: #8a4b08; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #1c1b19; --ink: #f4f1ea; --muted: #b7b1a8; --line: #3a3834; --card: #262420; --accent: #9db7ee; --warn: #e2b070; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 400 15px/1.5 "Source Han Sans SC", "Noto Sans SC", sans-serif; background: var(--bg); color: var(--ink); }
  main { max-width: 640px; margin: 0 auto; padding: 24px 20px 48px; overflow-wrap: anywhere; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 24px; }
  h1 { font-size: 22px; font-weight: 500; margin: 0; }
  p { margin: 0 0 12px; }
  .muted { color: var(--muted); }
  button { font: inherit; border: 1px solid var(--line); background: var(--card); color: var(--ink); border-radius: 8px; padding: 8px 12px; cursor: pointer; }
  a { color: var(--accent); text-underline-offset: 3px; }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  progress { display: block; width: 100%; height: 12px; margin: 0 0 12px; accent-color: var(--accent); }
  #counts { font-variant-numeric: tabular-nums; }
  #failures, #notice { color: var(--warn); }
  #notice { min-height: 1.5em; margin-bottom: 0; }
  #output { margin: 24px 0 12px; }
  dt { color: var(--muted); margin-bottom: 8px; }
  dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <header>
    <h1 id="title"></h1>
    <button id="language" type="button"></button>
  </header>
  <div id="empty" hidden>
    <p id="emptyText" class="muted"></p>
    <a id="home" href="/"></a>
  </div>
  <section id="status" aria-labelledby="title" hidden>
    <p id="description" class="muted"></p>
    <progress id="progress" max="1"></progress>
    <div aria-live="polite" aria-atomic="true">
      <p id="counts"></p>
      <p id="failures" hidden></p>
    </div>
    <dl id="output" hidden>
      <dt id="outputLabel"></dt>
      <dd id="outputPath" dir="auto"></dd>
    </dl>
    <p id="notice" role="status"></p>
  </section>
</main>
<script>
(() => {
  const PATH = ${JSON.stringify(path).replaceAll('<', '\\u003c')};
  const COPY = ${JSON.stringify(logoPageCopy).replaceAll('<', '\\u003c')};
  const batchId = new URLSearchParams(location.search).get('batch') || '';
  let lang = navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh';
  let batch = null;
  let disconnected = false;
  let lifecycle = null;
  const node = (id) => document.getElementById(id);
  function text(key, values = {}) {
    let line = COPY[lang][key];
    for (const [name, value] of Object.entries(values)) {
      line = line.split('{' + name + '}').join(String(value));
    }
    return line;
  }
  function paint() {
    document.documentElement.lang = lang;
    document.title = text('title');
    node('title').textContent = text('title');
    node('language').textContent = text('language');
    node('empty').hidden = Boolean(batchId);
    node('status').hidden = !batchId;
    node('emptyText').textContent = text('empty');
    node('home').textContent = text('home');
    node('progress').setAttribute('aria-label', text('progress'));
    node('notice').textContent = disconnected ? text('disconnected') : '';
    node('description').textContent = batch ? text(batch.phase) : text('loading');
    if (!batch) return;
    const progress = node('progress');
    progress.max = Math.max(1, batch.totalCount);
    progress.value = batch.totalCount === 0 && batch.phase === 'done' ? 1 : batch.completedCount;
    node('counts').textContent = text('finished', { done: batch.completedCount, total: batch.totalCount });
    const failed = batch.items.filter((item) => !item.ignored && item.status === 'failed'
      && item.verdict !== 'needs-confirm').length;
    const unconfirmed = batch.items.filter((item) => !item.ignored && item.verdict === 'needs-confirm').length;
    const failures = [];
    if (failed) failures.push(text('failed', { count: failed }));
    if (unconfirmed) failures.push(text('unconfirmed', { count: unconfirmed }));
    node('failures').textContent = failures.join(' · ');
    node('failures').hidden = failures.length === 0;
    node('output').hidden = batch.phase !== 'done' || !batch.outputDir
      || !batch.items.some((item) => !item.ignored && (item.status === 'done' || item.status === 'skipped'));
    node('outputLabel').textContent = text('output');
    node('outputPath').textContent = batch.outputDir;
  }
  function validBatch(value) {
    return value !== null && typeof value === 'object'
      && ['draft', 'running', 'done'].includes(value.phase)
      && Number.isInteger(value.totalCount) && value.totalCount >= 0
      && Number.isInteger(value.completedCount) && value.completedCount >= 0
      && value.completedCount <= value.totalCount
      && typeof value.outputDir === 'string' && Array.isArray(value.items)
      && value.items.every((item) => item !== null && typeof item === 'object'
        && typeof item.ignored === 'boolean'
        && ['pending', 'queued', 'processing', 'done', 'failed', 'skipped'].includes(item.status)
        && ['has-logo', 'no-logo', 'needs-confirm', 'ignored'].includes(item.verdict));
  }
  function startPolling() {
    if (!batchId || document.hidden || lifecycle) return;
    const scope = new AbortController();
    lifecycle = scope;
    let timer = 0;
    scope.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    async function refresh() {
      try {
        const response = await fetch(PATH + '?op=status&batch=' + encodeURIComponent(batchId), {
          cache: 'no-store',
          signal: AbortSignal.any([scope.signal, AbortSignal.timeout(15000)]),
        });
        if (!response.ok) throw new Error('Status request failed');
        const body = await response.json();
        if (!body || body.ok !== true || !validBatch(body.value)) throw new Error('Invalid batch status');
        if (scope.signal.aborted) return;
        batch = body.value;
        disconnected = false;
      } catch (error) {
        if (scope.signal.aborted) return;
        disconnected = true;
      }
      if (scope.signal.aborted) return;
      paint();
      if (disconnected || batch.phase !== 'done') timer = setTimeout(refresh, 2000);
    }
    void refresh();
  }
  function stopPolling() {
    if (!lifecycle) return;
    lifecycle.abort();
    lifecycle = null;
  }
  node('language').addEventListener('click', () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    paint();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPolling();
    else startPolling();
  });
  window.addEventListener('pagehide', stopPolling);
  window.addEventListener('pageshow', startPolling);
  paint();
  startPolling();
})();
</script>
</body>
</html>
`
}
