/**
 * Standalone batch logo-removal page. Copy lives in this module so the
 * Chinese and English strings stay paired; the browser only switches between them.
 * @module @deepseek-ai/dsh-product-pipeline/logo-page
 */

/** Paired page copy. The Chinese and English objects have the same keys. */
export const logoPageCopy = {
  zh: {
    title: '批量去 logo',
    lead: '上传一整批图片。系统只看左上角，按第一张的框处理有 logo 的图，其余像素保持原样。',
    language: 'English',
    upload: '上传文件夹或图片',
    uploadHint: '每批最多 {limit} 张，大约每张 1 秒。非图片文件会自动忽略。',
    limit: '超过 {limit} 张，请分批上传',
    watermark: '去水印',
    watermarkState: '预留，待定',
    hasLogo: '有 logo',
    noLogo: '无 logo',
    needsReview: '需确认',
    ignored: '已忽略',
    pending: '待提交',
    queued: '排队',
    processing: '处理中',
    done: '完成',
    failed: '失败',
    skipped: '无 logo，已跳过',
    submit: '提交处理',
    confirm: '确认提交',
    estimate: '这批 {count} 张，预计约 {minutes} 分钟',
    progress: '已完成 {done}/{total} 张，预计还剩约 {minutes} 分钟',
    finished: '已完成 {done}/{total} 张',
    retry: '单张重试',
    compare: '前后对比',
    zoom: '放大 logo 区域',
    download: '打包下载勾选的图片',
    image2: '送去 Image2',
    image2Done: '已准备 {count} 张结果，可在 Image2 里继续使用。这一步不会自动出图。',
    markNone: '标为无 logo',
    markLogo: '按此框处理',
    saveBox: '保存框选',
    empty: '还没有批次。上传后会显示每一张的判断。',
    selectAll: '全选可下载的图片',
    adjust: '调整这一张',
    close: '关闭',
    stored: '原图和结果按原格式、原尺寸保存，不经过附件压缩。',
  },
  en: {
    title: 'Remove logos in a batch',
    lead: 'Upload one batch. Only the top-left corner is inspected, and every logo image uses the first image’s box. Other pixels stay as they were.',
    language: '中文',
    upload: 'Upload a folder or images',
    uploadHint: 'Up to {limit} images in one batch, about one second each. Files that are not images are ignored.',
    limit: 'More than {limit} images; split the upload',
    watermark: 'Remove watermarks',
    watermarkState: 'Reserved, not decided',
    hasLogo: 'Has a logo',
    noLogo: 'No logo',
    needsReview: 'Needs review',
    ignored: 'Ignored',
    pending: 'Not submitted',
    queued: 'Queued',
    processing: 'Processing',
    done: 'Done',
    failed: 'Failed',
    skipped: 'No logo, left unchanged',
    submit: 'Submit',
    confirm: 'Confirm submit',
    estimate: 'This batch is {count} images, about {minutes} minutes',
    progress: '{done}/{total} images finished, about {minutes} minutes left',
    finished: '{done}/{total} images finished',
    retry: 'Retry this image',
    compare: 'Compare before and after',
    zoom: 'Zoom to the logo',
    download: 'Download the selected images',
    image2: 'Send to Image2',
    image2Done: '{count} results are ready to use in Image2. This does not generate images.',
    markNone: 'Mark as no logo',
    markLogo: 'Use this box',
    saveBox: 'Save the box',
    empty: 'No batch yet. After upload, each image shows its judgment.',
    selectAll: 'Select every downloadable image',
    adjust: 'Adjust this image',
    close: 'Close',
    stored: 'Originals and results keep their format and size, and skip attachment compression.',
  },
} as const

/** One language of {@link logoPageCopy}. */
export type LogoPageCopy = typeof logoPageCopy.zh

/**
 * Render the batch page. The path is the same route the page calls.
 * @param path - document path of the logo-removal route.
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
  body { margin: 0; font: 500 15px/1.45 "Source Han Sans SC", "Noto Sans SC", sans-serif; background: var(--bg); color: var(--ink); }
  main { max-width: 1080px; margin: 0 auto; padding: 24px 20px 48px; }
  header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  h1 { font-size: 22px; font-weight: 500; margin: 0 0 8px; }
  p { margin: 0 0 12px; }
  .muted { color: var(--muted); }
  button, .file { font: inherit; border: 1px solid var(--line); background: var(--card); color: var(--ink); border-radius: 8px; padding: 8px 12px; }
  button { cursor: pointer; }
  button:disabled { cursor: default; opacity: 0.55; }
  button.primary { background: var(--accent); color: #fff; border-color: transparent; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
  article { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 8px; }
  article img, article canvas { width: 100%; height: 140px; object-fit: contain; background: #111; border-radius: 6px; }
  .tag { display: inline-block; font-size: 12px; padding: 2px 6px; border-radius: 999px; border: 1px solid var(--line); }
  .tag.warn { color: var(--warn); border-color: var(--warn); }
  .compare { position: relative; height: 180px; overflow: hidden; border-radius: 6px; background: #111; }
  .compare img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  dialog { border: 1px solid var(--line); border-radius: 12px; background: var(--card); color: var(--ink); max-width: 720px; width: calc(100% - 32px); }
  dialog canvas { width: 100%; height: auto; background: #111; }
  #notice { min-height: 1.2em; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1 id="title"></h1>
      <p id="lead" class="muted"></p>
    </div>
    <button id="language" type="button"></button>
  </header>
  <div class="row">
    <label class="file"><span id="uploadLabel"></span><input id="files" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" multiple webkitdirectory></label>
    <button id="watermark" type="button" disabled></button>
    <span id="watermarkState" class="tag"></span>
  </div>
  <p id="hint" class="muted"></p>
  <p id="notice"></p>
  <p id="estimate"></p>
  <div class="row">
    <button id="submit" class="primary" type="button" disabled></button>
    <label><input id="selectAll" type="checkbox"> <span id="selectAllLabel"></span></label>
    <button id="download" type="button" disabled></button>
    <button id="image2" type="button" disabled></button>
  </div>
  <p id="stored" class="muted"></p>
  <div id="grid" class="grid"></div>
  <p id="empty" class="muted"></p>
</main>
<dialog id="editor">
  <canvas id="editorCanvas" width="640" height="480"></canvas>
  <div class="row">
    <button id="saveBox" type="button"></button>
    <button id="markNone" type="button"></button>
    <button id="closeEditor" type="button"></button>
  </div>
</dialog>
<script>
const PATH = ${JSON.stringify(path)};
const COPY = ${JSON.stringify(logoPageCopy)};
const LIMIT = 500;
let lang = localStorage.getItem('logo-removal-lang') === 'en' ? 'en' : 'zh';
const requestedBatch = new URLSearchParams(location.search).get('batch') || '';
let batchId = requestedBatch || sessionStorage.getItem('logo-batch') || '';
if (requestedBatch) sessionStorage.setItem('logo-batch', requestedBatch);
let batch = null;
let confirming = false;
let timer = 0;
let drag = null;
const text = (key, values) => {
  let line = COPY[lang][key] || key;
  if (values) Object.keys(values).forEach((name) => { line = line.split('{' + name + '}').join(String(values[name])); });
  return line;
};
const t = (id, key) => { const node = document.getElementById(id); if (node) node.textContent = text(key); };
function paint() {
  document.documentElement.lang = lang === 'zh' ? 'zh' : 'en';
  document.title = text('title');
  t('title', 'title'); t('lead', 'lead'); t('language', 'language'); t('uploadLabel', 'upload');
  t('watermark', 'watermark'); t('watermarkState', 'watermarkState'); t('stored', 'stored');
  t('selectAllLabel', 'selectAll'); t('download', 'download'); t('image2', 'image2');
  t('saveBox', 'saveBox'); t('markNone', 'markNone'); t('closeEditor', 'close');
  document.getElementById('hint').textContent = text('uploadHint', { limit: LIMIT });
  document.getElementById('submit').textContent = confirming ? text('confirm') : text('submit');
  render();
}
async function call(query, options) {
  const response = await fetch(PATH + '?' + query, options);
  const type = response.headers.get('content-type') || '';
  if (!type.includes('json')) throw new Error('logo removal request failed');
  const body = await response.json();
  if (!body.ok) {
    const error = new Error(body.error && body.error.code === 'too-many-images' ? text('limit', { limit: body.error.limit || LIMIT }) : (body.error && body.error.message) || 'failed');
    throw error;
  }
  return body.value;
}
function statusLabel(item) {
  if (item.ignored) return text('ignored');
  if (item.status === 'skipped') return text('skipped');
  if (item.status === 'done') return text('done');
  if (item.status === 'failed') return text('failed');
  if (item.status === 'processing') return text('processing');
  if (item.status === 'queued') return text('queued');
  if (item.verdict === 'needs-confirm') return text('needsReview');
  if (item.verdict === 'no-logo') return text('noLogo');
  if (item.verdict === 'has-logo') return text('hasLogo');
  return text('pending');
}
function render() {
  const grid = document.getElementById('grid');
  const empty = document.getElementById('empty');
  const estimate = document.getElementById('estimate');
  grid.replaceChildren();
  if (!batch) { empty.textContent = text('empty'); estimate.textContent = ''; return; }
  empty.textContent = '';
  const running = batch.phase === 'running';
  if (batch.phase === 'draft') estimate.textContent = text('estimate', { count: batch.processCount, minutes: batch.estimateMinutes });
  else if (running) estimate.textContent = text('progress', { done: batch.completedCount, total: batch.totalCount, minutes: batch.remainingMinutes });
  else estimate.textContent = text('finished', { done: batch.completedCount, total: batch.totalCount });
  document.getElementById('submit').disabled = batch.phase !== 'draft' || batch.processCount < 1;
  const downloadable = batch.items.filter((item) => item.status === 'done' || item.status === 'skipped');
  document.getElementById('download').disabled = downloadable.length === 0;
  document.getElementById('image2').disabled = downloadable.length === 0;
  batch.items.forEach((item) => {
    const card = document.createElement('article');
    const title = document.createElement('p');
    title.textContent = item.name;
    const tag = document.createElement('span');
    tag.className = 'tag' + (item.verdict === 'needs-confirm' ? ' warn' : '');
    tag.textContent = statusLabel(item);
    const file = item.status === 'done' ? 'result' : 'original';
    if (!item.ignored && item.width > 0) {
      if (item.status === 'done') {
        const compare = document.createElement('div');
        compare.className = 'compare';
        const before = document.createElement('img');
        const after = document.createElement('img');
        before.alt = ''; after.alt = '';
        before.src = PATH + '?op=file&batch=' + batch.id + '&item=' + item.id + '&kind=original';
        after.src = PATH + '?op=file&batch=' + batch.id + '&item=' + item.id + '&kind=result';
        compare.append(before, after);
        const range = document.createElement('input');
        range.type = 'range'; range.min = '0'; range.max = '100'; range.value = '50';
        range.addEventListener('input', () => { after.style.clipPath = 'inset(0 0 0 ' + range.value + '%)'; });
        after.style.clipPath = 'inset(0 0 0 50%)';
        const zoom = document.createElement('button');
        zoom.type = 'button'; zoom.textContent = text('zoom');
        zoom.addEventListener('click', () => {
          const on = compare.dataset.zoom !== '1';
          compare.dataset.zoom = on ? '1' : '0';
          const origin = item.box ? ((item.box.x + item.box.width / 2) * 100) + '% ' + ((item.box.y + item.box.height / 2) * 100) + '%' : '0 0';
          const scale = on && item.box ? String(Math.min(6, 0.7 / Math.max(item.box.width, item.box.height))) : '1';
          before.style.transformOrigin = origin; after.style.transformOrigin = origin;
          before.style.transform = 'scale(' + scale + ')'; after.style.transform = 'scale(' + scale + ')';
        });
        card.append(title, tag, compare, range, zoom);
      } else {
        const image = document.createElement('img');
        image.alt = '';
        image.src = PATH + '?op=file&batch=' + batch.id + '&item=' + item.id + '&kind=' + file;
        card.append(title, tag, image);
      }
    } else card.append(title, tag);
    if (item.error) { const reason = document.createElement('p'); reason.textContent = item.error; card.append(reason); }
    if (batch.phase === 'draft' && !item.ignored) {
      const adjust = document.createElement('button');
      adjust.type = 'button'; adjust.textContent = text('adjust');
      adjust.addEventListener('click', () => openEditor(item));
      card.append(adjust);
    }
    if (item.status === 'failed' || item.status === 'done') {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.textContent = text('retry');
      retry.addEventListener('click', () => retryItem(item.id));
      card.append(retry);
    }
    if (item.status === 'done' || item.status === 'skipped') {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox'; box.checked = true; box.dataset.id = item.id;
      label.append(box, document.createTextNode(' ' + item.name));
      card.append(label);
    }
    grid.append(card);
  });
}
function selectedIds() {
  return [...document.querySelectorAll('#grid input[type=checkbox][data-id]:checked')].map((node) => node.dataset.id);
}
async function refresh() {
  if (!batchId) return;
  batch = await call('op=status&batch=' + encodeURIComponent(batchId));
  confirming = false;
  render();
  if (batch.phase === 'running' && !timer) timer = setInterval(() => { refresh().catch((error) => show(error)); }, 2000);
  if (batch.phase !== 'running' && timer) { clearInterval(timer); timer = 0; }
}
function show(error) { document.getElementById('notice').textContent = error instanceof Error ? error.message : String(error); }
document.getElementById('language').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('logo-removal-lang', lang);
  paint();
});
document.getElementById('files').addEventListener('change', async (event) => {
  const input = event.target;
  const files = [...input.files];
  input.value = '';
  if (files.length === 0) return;
  try {
    if (!batchId) {
      const created = await call('op=create', { method: 'POST' });
      batchId = created.id;
      sessionStorage.setItem('logo-batch', batchId);
    }
    for (const file of files) {
      await call('op=upload&batch=' + encodeURIComponent(batchId) + '&name=' + encodeURIComponent(file.name), {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file,
      });
    }
    batch = await call('op=prepare&batch=' + encodeURIComponent(batchId), { method: 'POST' });
    confirming = false;
    paint();
  } catch (error) { show(error); }
});
document.getElementById('submit').addEventListener('click', async () => {
  if (!batch || batch.phase !== 'draft') return;
  if (!confirming) { confirming = true; paint(); return; }
  try {
    batch = await call('op=submit&batch=' + encodeURIComponent(batchId), { method: 'POST' });
    confirming = false;
    paint();
    await refresh();
  } catch (error) { show(error); }
});
async function retryItem(itemId) {
  try {
    batch = await call('op=retry&batch=' + encodeURIComponent(batchId) + '&item=' + encodeURIComponent(itemId), { method: 'POST' });
    paint();
    await refresh();
  } catch (error) { show(error); }
}
document.getElementById('download').addEventListener('click', () => {
  const ids = selectedIds();
  if (ids.length === 0) return;
  window.location.href = PATH + '?op=zip&batch=' + encodeURIComponent(batchId) + '&ids=' + encodeURIComponent(ids.join(','));
});
document.getElementById('image2').addEventListener('click', async () => {
  const ids = selectedIds();
  if (ids.length === 0) return;
  try {
    const value = await call('op=image2&batch=' + encodeURIComponent(batchId), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }),
    });
    document.getElementById('notice').textContent = text('image2Done', { count: value.count });
  } catch (error) { show(error); }
});
document.getElementById('selectAll').addEventListener('change', (event) => {
  document.querySelectorAll('#grid input[type=checkbox][data-id]').forEach((node) => { node.checked = event.target.checked; });
});
let editing = null;
let pendingBox = null;
function openEditor(item) {
  editing = item;
  pendingBox = item.box;
  const canvas = document.getElementById('editorCanvas');
  const image = new Image();
  image.onload = () => {
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    if (item.box) stroke(ctx, item.box);
  };
  image.src = PATH + '?op=file&batch=' + batch.id + '&item=' + item.id + '&kind=original';
  document.getElementById('editor').showModal();
}
function stroke(ctx, box) {
  ctx.strokeStyle = '#e23b2f'; ctx.lineWidth = Math.max(2, ctx.canvas.width / 200);
  ctx.strokeRect(box.x * ctx.canvas.width, box.y * ctx.canvas.height, box.width * ctx.canvas.width, box.height * ctx.canvas.height);
}
document.getElementById('editorCanvas').addEventListener('pointerdown', (event) => {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  drag = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
});
document.getElementById('editorCanvas').addEventListener('pointerup', (event) => {
  if (!drag || !editing) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x2 = (event.clientX - rect.left) / rect.width;
  const y2 = (event.clientY - rect.top) / rect.height;
  const box = { x: Math.min(drag.x, x2), y: Math.min(drag.y, y2), width: Math.abs(x2 - drag.x), height: Math.abs(y2 - drag.y) };
  drag = null;
  if (box.width < 0.01 || box.height < 0.01) return;
  pendingBox = box;
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.onload = () => { ctx.drawImage(image, 0, 0, canvas.width, canvas.height); stroke(ctx, box); };
  image.src = PATH + '?op=file&batch=' + batch.id + '&item=' + editing.id + '&kind=original';
});
document.getElementById('saveBox').addEventListener('click', () => saveEdit('has-logo'));
document.getElementById('markNone').addEventListener('click', () => saveEdit('no-logo'));
document.getElementById('closeEditor').addEventListener('click', () => document.getElementById('editor').close());
async function saveEdit(verdict) {
  if (!editing) return;
  try {
    batch = await call('op=update&batch=' + encodeURIComponent(batchId) + '&item=' + encodeURIComponent(editing.id), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verdict, box: pendingBox }),
    });
    document.getElementById('editor').close();
    confirming = false;
    paint();
  } catch (error) { show(error); }
}
paint();
if (batchId) refresh().catch((error) => show(error));
</script>
</body>
</html>
`
}
