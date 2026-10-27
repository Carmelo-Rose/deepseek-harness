/**
 * Page scripts for the goods_detail phone preview.
 * They read the decoration_preview / yangkeduo iframe, scroll it, and click the 刷新 control beside 预览.
 * They do not click an edit-product control and they do not read the merchant form.
 */

/** Parent page: merchant login wall versus the preview iframe. */
export const PDD_PARENT_READ = `(() => {
  const text = (document.body && document.body.innerText || '').slice(0, 2500);
  const login = text.includes('打开拼多多商家版App扫码登录') || (text.includes('扫码登录') && text.includes('账号登录'));
  const frames = Array.from(document.querySelectorAll('iframe'));
  const preview = frames.find((frame) => /decoration_preview|yangkeduo/i.test(frame.getAttribute('src') || ''));
  return { merchantLogin: login && !preview, previewSrc: preview ? (preview.getAttribute('src') || '') : '' };
})()`

/** Preview iframe: login wall, visible 产品参数 heading, and images above the current viewport. */
export const PDD_FRAME_READ = `(() => {
  const text = (document.body && document.body.innerText || '').slice(0, 2500);
  const login = text.includes('打开拼多多商家版App扫码登录') || (text.includes('扫码登录') && text.includes('账号登录'))
    || /(?:^|\\.)(?:login|passport)\\./i.test(location.hostname)
    || /\\/(?:login|passport)(?:[/.?]|$)/i.test(location.pathname);
  const viewBottom = scrollY + innerHeight;
  let stopTop = null;
  const nodes = document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,div,section,strong,b');
  for (const el of nodes) {
    const raw = (el.innerText || '').trim();
    const first = raw.split(String.fromCharCode(10))[0].trim();
    if (first !== '产品参数') continue;
    if (el.childElementCount > 0 && raw !== '产品参数') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (rect.bottom <= 0 || rect.top >= innerHeight) continue;
    stopTop = rect.top + scrollY;
    break;
  }
  const images = [];
  for (const img of Array.from(document.querySelectorAll('img')).slice(0, 500)) {
    const alt = (img.getAttribute('alt') || img.getAttribute('title') || '').trim();
    const rect = img.getBoundingClientRect();
    const top = rect.top + scrollY;
    const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
    if (alt === '产品参数' && visible && (stopTop === null || top < stopTop)) stopTop = top;
    const url = img.currentSrc || img.src || img.getAttribute('data-src') || '';
    if (!url.startsWith('https://') || rect.width < 8 || rect.height < 8) continue;
    images.push({ url, top });
  }
  const heading = document.querySelector('h1');
  const name = heading ? (heading.innerText || '').trim().split(String.fromCharCode(10))[0].slice(0, 80) : '';
  return { login, stopTop, viewBottom, images, name, href: location.href };
})()`

/** One slow step inside the preview iframe. */
export const PDD_SCROLL = `(() => {
  const stepOf = (size) => Math.max(160, Math.floor(size * 0.45));
  const before = scrollY;
  scrollBy(0, stepOf(innerHeight));
  let moved = scrollY !== before;
  for (const el of document.querySelectorAll('*')) {
    if (el === document.body || el === document.documentElement) continue;
    const style = getComputedStyle(el);
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') continue;
    if (el.scrollHeight <= el.clientHeight + 4) continue;
    const next = Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + stepOf(el.clientHeight));
    if (next > el.scrollTop + 1) { el.scrollTop = next; moved = true; }
  }
  return moved;
})()`

/** Click the 刷新 control that shares a parent with the innermost 预览 label. Any other label is ignored. */
export const PDD_REFRESH = `(() => {
  const label = (el) => (el.innerText || el.textContent || '').replace(/\\s+/g, '');
  const nodes = Array.from(document.querySelectorAll('button,a,[role="button"],span,div'));
  const labelled = nodes.filter((el) => label(el) === '预览');
  const preview = labelled.at(-1);
  const scope = preview && preview.parentElement;
  if (!scope) return '';
  const refresh = Array.from(scope.querySelectorAll('button,a,[role="button"],span,div')).find((el) => label(el) === '刷新');
  if (!refresh || label(refresh) !== '刷新') return '';
  refresh.click();
  return '刷新';
})()`
