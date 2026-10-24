import { describe, expect, it } from 'vitest'
import { normalizeTaobaoUrl, taobaoNetworkUrl, taobaoPublicAddress } from '../src/taobao-policy.ts'
import { decodeTaobaoText, parseTaobaoData, parseTaobaoPayload, taobaoChallengeHtml, type TaobaoDom } from '../src/taobao-parse.ts'

const emptyDom: TaobaoDom = { title: '', itemId: '', main: [], sku: [], detail: [], detailText: '', payloads: [], challenge: false, truncated: false }

describe('Taobao product sources', () => {
  it('canonicalizes product links and keeps recognized copied short links', () => {
    expect(normalizeTaobaoUrl('商品 https://item.taobao.com/item.htm?id=123456&spm=tracking')).toBe('https://item.taobao.com/item.htm?id=123456')
    expect(normalizeTaobaoUrl('http://detail.tmall.com/item.htm?id=123456')).toBe('https://detail.tmall.com/item.htm?id=123456')
    expect(normalizeTaobaoUrl('【淘宝】分享 https://e.tb.cn/h.abc123，复制后打开')).toBe('https://e.tb.cn/h.abc123')
  })

  it.each([
    'https://taobao.com/', 'https://evil-taobao.com/item.htm?id=123456', 'https://taobao.com.evil.invalid/item.htm?id=123456',
    'https://user:secret@item.taobao.com/item.htm?id=123456', 'https://item.taobao.com:444/item.htm?id=123456',
    'https://192.168.1.198/item.htm?id=123456', 'file:///etc/passwd',
  ])('rejects non-product or untrusted inputs: %s', (input) => {
    expect(() => normalizeTaobaoUrl(input)).toThrow('Provide a Taobao or Tmall product link.')
  })

  it('limits browser destinations to permitted HTTPS hosts', () => {
    expect(taobaoNetworkUrl('https://img.alicdn.com/a.png').hostname).toBe('img.alicdn.com')
    expect(taobaoNetworkUrl('https://login.taobao.com/member/login.jhtml').hostname).toBe('login.taobao.com')
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'http://item.taobao.com/', 'https://a.alicdn.com.evil.invalid/', 'https://secret@img.alicdn.com/a']) {
      expect(() => taobaoNetworkUrl(url)).toThrow('This browser destination is not allowed.')
    }
  })

  it('rejects private, mapped, link-local and transition addresses', () => {
    expect(taobaoPublicAddress('8.8.8.8')).toBe(true)
    expect(taobaoPublicAddress('2606:4700:4700::1111')).toBe(true)
    for (const address of ['127.0.0.1', '192.168.1.198', '169.254.169.254', '10.0.0.1', '::1', '::ffff:192.168.1.1', 'fc00::1', 'fe80::1', '64:ff9b::a00:1', 'bad']) expect(taobaoPublicAddress(address), address).toBe(false)
  })

  it('accepts TUN fake-ip answers only when the deployment opts in, and only for IPv4', () => {
    expect(taobaoPublicAddress('198.18.0.5')).toBe(false)
    expect(taobaoPublicAddress('198.18.0.5', true)).toBe(true)
    expect(taobaoPublicAddress('10.0.0.1', true)).toBe(false)
    expect(taobaoPublicAddress('fc00::1', true)).toBe(false)
    expect(taobaoPublicAddress('2606:4700:4700::1111', true)).toBe(true)
  })
})

describe('Taobao product payloads', () => {
  it('reads GBK description HTML and refuses authentication pages as product material', () => {
    const html = Buffer.concat([Buffer.from('<meta charset="gbk"><p>'), Buffer.from([0xc3, 0xb1, 0xd7, 0xd3]), Buffer.from('</p>')])
    expect(decodeTaobaoText(html, 'text/html')).toContain('<p>帽子</p>')
    expect(decodeTaobaoText(html, 'text/html;charset=invalid')).toBeUndefined()
    expect(taobaoChallengeHtml('<form><input type="password"></form>')).toBe(true)
    expect(taobaoChallengeHtml('<p>商品详情</p>')).toBe(false)
  })

  it('reads main, variant and complete HTML description materials without recommendations', () => {
    const data = parseTaobaoData([{ data: {
      item: { itemId: '123456', title: '名创优品 棉帽', images: ['//img.alicdn.com/main.png'] },
      skuBase: { props: [{ name: '颜色', values: [{ name: '红色', image: '//img.alicdn.com/sku.png' }] }] },
      pcDescContent: '<p>棉质帽子</p><img src="blank.gif" data-src="//img.alicdn.com/detail.png">',
      recommend: { item: { itemId: '654321', title: '他人商品', images: ['https://img.alicdn.com/recommend.png'] } },
      popList: [{ page: { pageDesc: '店铺限时红包催用' }, template: { templateDesc: '店铺红包催用' } }],
      couponInfo: { desc: '满100减10' },
    } }], emptyDom, 100, '123456')
    expect(data.title).toBe('名创优品 棉帽')
    expect(data.images.map(image => [image.part, image.url])).toEqual([
      ['main', 'https://img.alicdn.com/main.png'], ['sku', 'https://img.alicdn.com/sku.png'], ['detail', 'https://img.alicdn.com/detail.png'],
    ])
    expect(data.texts).toContainEqual({ part: 'sku', text: '颜色: 红色', location: 'SKU[1][1]' })
    expect(data.complete).toEqual({ title: true, main: true, sku: true, detail: true })
    expect(JSON.stringify(data)).not.toContain('他人商品')
    expect(JSON.stringify(data)).not.toMatch(/红包|满100减10/)
  })

  it('decodes JSONP and nested apiStack JSON without evaluating JavaScript', () => {
    expect(parseTaobaoPayload('mtopjsonp1({"data":{"item":{"title":"标题"}}});')).toEqual({ data: { item: { title: '标题' } } })
    expect(parseTaobaoPayload('window.secret = alert(1)')).toBeUndefined()
    const data = parseTaobaoData([{ apiStack: [{ value: JSON.stringify({ data: { item: { itemId: '123456', title: '嵌套标题', images: [] } } }) }] }], emptyDom, 100, '123456')
    expect(data.title).toBe('嵌套标题')
  })

  it('reads explicit PC component titles and main image arrays', () => {
    const data = parseTaobaoData([{ data: { componentsVO: {
      titleVO: { title: 'PC 商品标题' }, headImageVO: { images: [{ imageUrl: '//img.alicdn.com/main.png' }] },
    } } }], emptyDom, 100, '123456')
    expect(data.title).toBe('PC 商品标题')
    expect(data.images.map(image => image.url)).toEqual(['https://img.alicdn.com/main.png'])
    expect(data.complete.main).toBe(true)
  })

  it('does not collect a payload belonging to another product', () => {
    const data = parseTaobaoData([{ data: { item: { itemId: '654321', title: '其他商品', images: ['https://img.alicdn.com/other.png'] } } }], emptyDom, 100, '123456')
    expect(data.title).toBe('')
    expect(data.images).toEqual([])
  })

  it('excludes account descriptions and does not mistake a price note for complete product details', () => {
    const data = parseTaobaoData([{ data: {
      item: { itemId: '123456', title: '商品标题', images: [] },
      user: { description: '<p>PRIVATE-ACCOUNT-SENTINEL</p>' },
      price: { description: '<p>促销说明</p>' },
    } }], emptyDom, 100, '123456')
    expect(JSON.stringify(data)).not.toContain('PRIVATE-ACCOUNT-SENTINEL')
    expect(data.complete.detail).toBe(false)
  })

  it('excludes promotion popups and personal address data while retaining product descriptions', () => {
    const data = parseTaobaoData([{ data: {
      value: {
        popList: [{ page: { pageDesc: '店铺限时红包催用' }, template: { templateDesc: '店铺红包催用' } }],
      },
      address: { addressDesc: 'PRIVATE-ADDRESS-SENTINEL', contact: 'PRIVATE-CONTACT-SENTINEL' },
      pcDescContent: '<p>真实商品详情</p><img src="https://img.alicdn.com/detail.png">',
    } }], emptyDom, 100, '123456')

    expect(data.texts.map(entry => entry.text)).toEqual(expect.arrayContaining(['真实商品详情']))
    expect(data.images.map(image => image.url)).toContain('https://img.alicdn.com/detail.png')
    expect(data.complete.detail).toBe(true)
    expect(JSON.stringify(data)).not.toMatch(/店铺限时红包催用|店铺红包催用|PRIVATE-(?:ADDRESS|CONTACT)-SENTINEL/)
  })

  it('marks DOM-only and count-limited material lists as incomplete', () => {
    const data = parseTaobaoData([], { ...emptyDom, title: 'DOM 标题', main: [{ url: 'https://img.alicdn.com/a.png', label: '' }, { url: 'https://img.alicdn.com/b.png', label: '' }] }, 2, '123456')
    expect(data.truncated).toBe(true)
    expect(data.complete.main).toBe(false)
    expect(data.images).toHaveLength(1)
  })
})

describe('Taobao incomplete and alternate product payloads', () => {
  it('keeps DOM-only SKU labels, detail images, page JSON, and the resolved item identity', () => {
    const parsed = parseTaobaoData([], { ...emptyDom, itemId: '123456', title: '页面标题', sku: [{ url: 'https://img.alicdn.com/sku.webp', label: '红色' }], detail: [{ url: 'https://img.alicdn.com/detail.png', label: '详情' }], detailText: '尺寸说明', payloads: ['{"item":{"itemId":"123456","images":[{"url":"https://img.alicdn.com/main.jpg"}]}}'] }, 100, '')
    expect(parsed.itemId).toBe('123456')
    expect(parsed.images.map(x => x.part)).toEqual(['main', 'sku', 'detail'])
    expect(parsed.texts.map(x => x.text)).toEqual(expect.arrayContaining(['页面标题', '红色', '尺寸说明']))
  })
  it('deduplicates text and images while bounding both material and nesting work', () => {
    const props = { item: { item_id: '123456', itemTitle: '替代标题', images: ['https://img.alicdn.com/a.png', 'https://img.alicdn.com/a.png'] }, desc: '<img data-src="https://img.alicdn.com/d.png"><p>说明</p>' }
    const parsed = parseTaobaoData([props, props], emptyDom, 100, '')
    expect(parsed.itemId).toBe('123456')
    expect(parsed.images).toHaveLength(2)
    expect(parsed.texts.filter(x => x.text === '说明')).toHaveLength(1)
    expect(parseTaobaoData([{ skuBase: { props: [{ name: '尺寸', values: ['小号', '大号'] }] } }], emptyDom, 1, '').truncated).toBe(true)
    const nested = (depth: number): object => depth === 0 ? { leaf: 'value' } : { child: nested(depth - 1) }
    expect(parseTaobaoData([nested(28)], emptyDom, 5, '').truncated).toBe(true)
    expect(parseTaobaoData([Array.from({ length: 1102 }, () => null)], emptyDom, 1, '').truncated).toBe(true)
  })
  it('handles incomplete item, image and SKU declarations without claiming full capture', () => {
    const parsed = parseTaobaoData([null, 1, { item: { itemTitle: '无图片声明' } }, { titleVO: { title: '' } }, { item: null, itemInfo: { id: '123456', images: [42] }, titleVO: null, itemTitleVO: { mainTitle: '主标题' }, headImageVO: {}, mainImageVO: { images: ['https://img.alicdn.com/a.png'] }, skuBase: {}, skuBaseVO: { props: [null, { name: '颜色' }, { name: '尺寸', values: ['小号', { name: '大号', imageUrl: 'https://img.alicdn.com/b.png' }, { name: '最大', imgUrl: 'https://img.alicdn.com/c.png' }] }] } }], emptyDom, 100, '123456')
    expect(parsed.title).toBe('主标题')
    expect(parsed.complete.sku).toBe(false)
    expect(parsed.images.map(x => x.url)).toContain('https://img.alicdn.com/c.png')
    expect(parseTaobaoData([{ itemId: '654321', titleVO: { title: '其他商品' } }], emptyDom, 100, '123456').title).toBe('')
  })
  it('flattens parameter positions and bounded nested details but does not turn URLs into text', () => {
    const nested = (depth: number): object => depth === 0 ? { value: '深层值' } : { child: nested(depth - 1) }
    const parsed = parseTaobaoData([{ data: { groupProps: [{ 材质: '棉', 空白: null, 数量: 2 }], itemProps: nested(12), props: '参数', desc: '纯文案', descUrl: 'https://desc.alicdn.com/x', description: ['<p>数组详情</p>', 'https://img.alicdn.com/d.png'], skuInfo: { text: 'sku文字', url: 'https://img.alicdn.com/s.png' } } }], emptyDom, 100, '')
    expect(parsed.texts).toContainEqual({ part: 'detail', text: '棉', location: 'response.data.groupProps[1].材质' })
    expect(parsed.texts.map(x => x.text)).toEqual(expect.arrayContaining(['2', '参数', '纯文案', '数组详情', 'sku文字']))
    expect(parsed.texts.some(x => x.text === 'https://desc.alicdn.com/x')).toBe(false)
    expect(parsed.truncated).toBe(true)
    expect(parseTaobaoData([{ data: { desc: '<p>详情</p>' } }], emptyDom, 100, '').complete.detail).toBe(true)
  })
})
