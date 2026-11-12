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
  const preview = frames.find((frame) => /decoration_preview/i.test(frame.getAttribute('src') || ''));
  return { merchantLogin: login && !preview, previewSrc: preview ? (preview.getAttribute('src') || '') : '' };
})()`

/** Read only the title and identity from the buyer preview for the same product. */
export const PDD_TITLE_READ = `(() => {
  const goods = window.rawData && window.rawData.store && window.rawData.store.initDataObj && window.rawData.store.initDataObj.goods;
  return { goodsId: goods && goods.goodsID != null ? String(goods.goodsID) : '', name: goods && typeof goods.goodsName === 'string' ? goods.goodsName.slice(0, 201) : '' };
})()`

/** Read only image lists and option labels from the same buyer preview as the title. */
export const PDD_BUYER_IMAGES = `(() => {
  const goods = window.rawData && window.rawData.store && window.rawData.store.initDataObj && window.rawData.store.initDataObj.goods;
  if (!goods) return null;
  const gallery = (items) => Array.isArray(items) ? { total: items.length, urls: items.slice(0, 500).map(item => typeof item?.url === 'string' ? item.url : '') } : null;
  const skus = Array.isArray(goods.skus) ? { total: goods.skus.length, items: goods.skus.slice(0, 500).map(item => ({
    goodsId: item?.goodsId == null ? '' : String(item.goodsId),
    url: typeof item?.thumbUrl === 'string' ? item.thumbUrl : '',
    label: Array.isArray(item?.specs) ? item.specs.map(spec => typeof spec?.spec_key === 'string' && typeof spec?.spec_value === 'string' ? spec.spec_key + ':' + spec.spec_value : '').filter(Boolean).join(' / ') : '',
  })) } : null;
  return { goodsId: goods.goodsID == null ? '' : String(goods.goodsID), main: gallery(goods.topGallery), detail: gallery(goods.detailGallery), sku: skus };
})()`

/** Preview iframe: login wall and product images in the scrolling document. */
export const PDD_FRAME_READ = `(() => {
  const text = (document.body && document.body.innerText || '').slice(0, 2500);
  const login = text.includes('打开拼多多商家版App扫码登录') || (text.includes('扫码登录') && text.includes('账号登录'))
    || /(?:^|\\.)(?:login|passport)\\./i.test(location.hostname)
    || /\\/(?:login|passport)(?:[/.?]|$)/i.test(location.pathname);
  const viewTop = scrollY;
  const viewBottom = scrollY + innerHeight;
  const viewWidth = innerWidth;
  const images = [];
  for (const img of Array.from(document.querySelectorAll('img')).slice(0, 500)) {
    const rect = img.getBoundingClientRect();
    const top = rect.top + scrollY;
    const url = img.currentSrc || img.src || img.getAttribute('data-src') || '';
    if (!url.startsWith('https://') || rect.width < 8 || rect.height < 8) continue;
    images.push({ url, top, bottom: top + rect.height, left: rect.left, width: rect.width });
  }
  const heading = document.querySelector('h1');
  const name = heading ? (heading.innerText || '').trim().split(String.fromCharCode(10))[0].slice(0, 80) : '';
  return { login, viewTop, viewBottom, viewWidth, images, name, href: location.href };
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

/** Load preview images inside the buyer preview so their responses can be reused, four at a time. */
export const PDD_WARM = `(async (list) => {
  const load = (url) => new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(false), 15000);
    image.onload = () => { clearTimeout(timer); resolve(true); };
    image.onerror = () => { clearTimeout(timer); resolve(false); };
    image.src = url;
  });
  const queue = list.slice(0, 500);
  const worker = async () => {
    const url = queue.shift();
    if (url === undefined) return;
    await load(url);
    await worker();
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return true;
})`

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
