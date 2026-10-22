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
    } }], emptyDom, 100, '123456')
    expect(data.title).toBe('名创优品 棉帽')
    expect(data.images.map(image => [image.part, image.url])).toEqual([
      ['main', 'https://img.alicdn.com/main.png'], ['sku', 'https://img.alicdn.com/sku.png'], ['detail', 'https://img.alicdn.com/detail.png'],
    ])
    expect(data.texts).toContainEqual({ part: 'sku', text: '颜色: 红色', location: 'SKU[1][1]' })
    expect(data.complete).toEqual({ title: true, main: true, sku: true, detail: true })
    expect(JSON.stringify(data)).not.toContain('他人商品')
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

  it('marks DOM-only and count-limited material lists as incomplete', () => {
    const data = parseTaobaoData([], { ...emptyDom, title: 'DOM 标题', main: [{ url: 'https://img.alicdn.com/a.png', label: '' }, { url: 'https://img.alicdn.com/b.png', label: '' }] }, 2, '123456')
    expect(data.truncated).toBe(true)
    expect(data.complete.main).toBe(false)
    expect(data.images).toHaveLength(1)
  })
})
