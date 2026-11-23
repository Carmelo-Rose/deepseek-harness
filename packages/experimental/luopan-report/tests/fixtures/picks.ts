/** A small recommendation sheet in the shape Grok writes, shared by the picks specs. */

const header = ['商品', '店铺', '抖音售价（元）', '支付金额', '成交件数', '名次变化', '能不能拍', '1688 拿货价（元）', '售价/拿货价', '同行家数', '好评率', '季节', '结论', '理由', '数据日期']

const compass = (id: string) => `https://compass.jinritemai.com/shop/chance/rank-product/detail?product_id=${id}&product_shop_id=1&date_type=21`

/** Rows: two recommendations (one with a confirmed price) and one sent back for review. */
export const PICK_ROWS: string[][] = [
  [`刺绣围巾礼盒四件套 | ${compass('3851330819125805497')}`, '熹萦礼品', '¥129', '¥2.5万–¥5万', '250–500', '首次上榜', '容易（口播+开箱）',
    '52', '2.5', '3', '98%', '当季', '推荐', '送礼四件套，1688 同款', '榜单2026/11/15～2026/11/21近7天'],
  [`澳洲羊毛小围巾 | ${compass('3583464131224860917')}`, '楠楠潮品', '¥63', '¥2.5万–¥5万', '750–1,000', '上升 12', '一般',
    '未确认同款。线索：万佳 https://detail.1688.com/offer/836730852365.html?spm=x ¥21，2条起批；之序 https://detail.1688.com/offer/836750606036.html ¥18；勋策 https://detail.1688.com/offer/744518410709.html ¥9 因尺寸不符，不计可比货源。',
    '未计算', '未获取', '96%', '当季', '推荐', '近似款，待人工确认', '榜单2026/11/15～2026/11/21近7天'],
  ['纯色针织短围脖', '九弘', '¥12', '¥2.5万–¥5万', '2,500–5,000', '首次上榜', '无法判断',
    '未获取（未核查）', '未计算', '未获取', '未获取', '当季', '需要人看', '无罗盘主图', '榜单2026/11/15～2026/11/21近7天'],
]

/**
 * Render rows as RFC 4180 CSV with a BOM, the way the sheet is downloaded.
 * @param rows - body rows.
 * @param columns - header row; defaults to Grok's.
 * @returns CSV text.
 */
export function pickCsv(rows: readonly (readonly string[])[] = PICK_ROWS, columns: readonly string[] = header): string {
  const quote = (cell: string) => /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell
  return `﻿${[columns, ...rows].map(row => row.map(quote).join(',')).join('\r\n')}\r\n`
}

/** Grok's header row. */
export const PICK_HEADER: readonly string[] = header
