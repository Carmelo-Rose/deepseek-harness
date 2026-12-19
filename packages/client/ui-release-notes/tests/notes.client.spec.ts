/** Release-note file parsing and the bundled confirmed copy. */
import { expect, it } from 'vitest'
import {
  bundledLatestConfirmedId, bundledReleaseNotes, latestConfirmedId, noteLanguage, noteText, parseReleaseNotes,
  visibleReleaseNotes,
} from '../src/client/notes.ts'
import type { ReleaseNote, ReleaseNoteItem } from '../src/types.ts'

const item = (zh: string, en?: string): ReleaseNoteItem => en === undefined ? { zh } : { zh, en }

function version(id: string, confirmed = true, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, confirmed,
    features: [item('功能', 'Feature')],
    improvements: [item('改进', 'Improvement')],
    fixes: [item('修复', 'Fix')],
    ...extra,
  }
}

function notes(versions: unknown[]): Record<string, unknown> {
  return { versions }
}

it('ships the confirmed release notes', () => {
  expect(bundledLatestConfirmedId).toBe('2026-12-17')
  expect(bundledReleaseNotes).toEqual([{
    id: '2026-12-17',
    confirmed: true,
    features: [item('图片生成：新增爆款主图工作台')],
    improvements: [],
    fixes: [item('图片生成：修复生成张数与选择不符')],
  }, {
    id: '2026-12-10',
    confirmed: true,
    features: [
      item('图片生成：新增 Nano Banana 3 和图层拆分'),
      item('图片生成：支持批量添加或去除 Logo'),
      item('视频复刻：新增「只换人」模式'),
      item('商品套图：新增皮卡手套、棒球帽和流苏围巾模板'),
    ],
    improvements: [],
    fixes: [],
  }, {
    id: '2026-12-09',
    confirmed: true,
    features: [
      item('素材反推：直接输入要求即可反推图片或视频'),
      item('视频复刻：交付后可预览成片'),
      item('图片生成：新增「添加Logo」灵感模板'),
    ],
    improvements: [item('罗盘报告：默认展开商品详情')],
    fixes: [],
  }, {
    id: '2026-12-03',
    confirmed: true,
    features: [item('商品套图：新增名创和马克华菲详情模板')],
    improvements: [
      item('商品套图：模板显示提供者'),
      item('商品套图：运营原图可按货号制作'),
      item('图片生成：多张参考图可一起修改'),
    ],
    fixes: [],
  }, {
    id: '2026-12-02',
    confirmed: true,
    features: [
      item('商品套图：货号列表可预览商品原图'),
      item('商品套图：新增名创耳罩详情模板'),
    ],
    improvements: [
      item('商品套图：加快货号列表加载'),
      item('视频生成：视频结果拉取自动重试'),
    ],
    fixes: [],
  }, {
    id: '2026-11-23',
    confirmed: true,
    features: [
      item('图片生成：多张图可逐张分别修改'),
    ],
    improvements: [
      item('商品违禁检测：检测记录自动命名'),
    ],
    fixes: [],
  }, {
    id: '2026-11-18',
    confirmed: true,
    features: [
      item('商品套图：完成后可直接预览成品'),
      item('商品套图：新增名创详情模板'),
    ],
    improvements: [
      item('图片生成：「创建主体」窗口改版，可拖入图片'),
      item('批量去 logo：结果可打包下载'),
      item('对话：失败时只显示一句中文原因'),
    ],
    fixes: [],
  }, {
    id: '2026-11-14',
    confirmed: true,
    features: [
      item('批量去 logo：新增批量去除图片左上角 logo'),
      item('图片生成：结果卡新增「重新编辑」'),
      item('商品套图：成品右下角加「AI 生成」水印'),
    ],
    improvements: [
      item('罗盘：报告侧栏更简洁，品类可滚动选择'),
    ],
    fixes: [item('图片生成：历史里其他对话的图片不再加载失败')],
  }, {
    id: '2026-11-09',
    confirmed: true,
    features: [
      item('图片生成：新增 GPT Image 2.6'),
      item('图片生成：新增「爆款主图」灵感模板'),
    ],
    improvements: [
      item('库存往来核对：新增金额表'),
      item('商品违禁检测：能识别面料页系列名和 AI 标识'),
      item('对话：请求失败后可点「继续生成」'),
    ],
    fixes: [],
  }, {
    id: '2026-11-05',
    confirmed: true,
    features: [item('商品违禁检测可以直接选择整个文件夹，只加入其中的图片，并保留每张图所属的文件夹。')],
    improvements: [
      item('商品套图按 logo 颜色和图案区分 SKU，同款不同角度会合并；款式拿不准时明确提示失败，原有目录不会被改动。'),
      item('商品违禁检测先对照原图确认水印和日文，减少误报；模型偶发失败会自动重试，不再让整批检测失败。'),
      item('工作区侧栏重新默认按最近更新排序，之后切回手动排序时，之前排好的位置还在。'),
    ],
    fixes: [item('商品套图完成后明确显示全部完成、部分成功或失败，并列出失败图片和原因，可一键把失败的主图填回输入框重试。')],
  }, {
    id: '2026-11-01',
    confirmed: true,
    features: [],
    improvements: [],
    fixes: [item('商品违禁检测上传较多文件时，商品分组窗口支持滚动，开始检测按钮始终可见。')],
  }, {
    id: '2026-10-31',
    confirmed: true,
    features: [
      item('合规检测支持拼多多商品链接，读取手机预览中的标题、主图、SKU 和详情图。'),
    ],
    improvements: [
      item('人物照片逐张检查右下角的「AI生成」标注，拼接图中的照片也分别核查。'),
      item('合规报告把要修改和需确认的问题分组展示，点选问题即可查看对应图片和修改建议。'),
    ],
    fixes: [
      item('修复罗盘日报恢复异常，重新打开后可继续查看报告并接收后续日报。'),
    ],
  }, {
    id: '2026-10-22',
    confirmed: true,
    features: [
      item('图片、视频反推提示词升级为千问 Qwen3.8 Omni Flash，理解更准确；日常对话切换到 DeepSeek，响应更快更稳定。', 'Image and video reverse prompting now uses Qwen3.8 Omni Flash for better understanding; everyday conversations now use DeepSeek for faster, more stable responses.'),
      item('马克华菲围巾模板转为正式，支持九页详情和参数卡。'),
    ],
    improvements: [item('优化围巾人脸衔接、文字背景和细节页效果。')],
    fixes: [item('修复马克华菲帽子放大预览只显示一张的问题，可翻看全部九页。')],
  }, {
    id: '2026-10-21',
    confirmed: true,
    features: [
      item('侧边栏里可以把会话拖进别的工作区，也能拖回「未分组」。'),
    ],
    improvements: [],
    fixes: [
      item('不在图片生成里时点「查看」，也能直接切过去并定位到刚保存的灵感模板。'),
    ],
  }, {
    id: '2026-10-20',
    confirmed: true,
    features: [
      item('商品套图新增「皮卡围巾」九页详情和参数卡模板。', 'Product image sets add a nine-page Pierre Cardin scarf detail template with a parameter card.'),
      item('模板可以在管理台改名，选模板时看到的就是新名字。', 'Templates can be renamed in the admin console, and the picker shows the new names.'),
    ],
    improvements: [
      item('商品套图里搜索商品编码，现在会查遍所有业务文件夹。', 'Searching product codes in product image sets now covers every business folder.'),
      item('模板的放大预览可以按页序翻看样图。', 'The enlarged template preview lets you page through the sample images in order.'),
      item('图片生成可以自选并记住同时出图的参考模型；「存为灵感模板」成功后会提示，并能直接查看新卡片。', 'Image generation lets you pick and remember the reference models that render alongside. After Save as inspiration template succeeds, a notice lets you open the new card.'),
    ],
    fixes: [
      item('围巾商品图的接缝和生成超时问题已修复。', 'Fixed visible seams and generation timeouts in scarf product images.'),
      item('商品套图的主图不再因为账号没开通默认出图模型而失败。', 'Main images in product image sets no longer fail because the account lacks access to the default image model.'),
      item('保存灵感模板后，新卡片的定位和展示更稳定。', 'The new card is revealed more reliably after saving an inspiration template.'),
      item('商品套图：主图不再偶尔少几张，详情图不再因识别偶尔没结果而整套失败。', 'Product image sets: main images no longer come up short at random, and detail images no longer fail as a set when recognition occasionally returns no result.'),
    ],
  }, {
    id: '2026-10-14',
    confirmed: true,
    features: [
      item('侧边栏新增「提需求」入口，有想法可以直接提交。', 'The sidebar adds a Request a feature entry, so you can submit an idea directly.'),
      item('口播视频新增「去停顿」：自动剪掉空白停顿，直接生成一条成片。', 'Voiceover video adds Remove pauses: it cuts silent gaps and produces one finished clip.'),
    ],
    improvements: [
      item('首页恢复原来的输入提示，标题每次随机换一句。', 'The home page shows the original input hint again, and the title picks a new line at random each time.'),
      item('商品套图里的文字统一改用思源黑体，显示更清晰、更统一。', 'Product image sets now use Source Han Sans, so the text looks clearer and more consistent.'),
      item('浏览器标签页标题改成「工作台」；界面配色、菜单和文案也做了小调整，看起来更清楚。', 'The browser tab title is now Workbench. Colors, menus, and wording were adjusted so the interface is easier to read.'),
    ],
    fixes: [
      item('图片生成时，参考图又能正常使用了。', 'Reference images work again while generating images.'),
      item('围巾类商品图会保留原有的 logo 和织标，不会被改掉。', 'Scarf product images keep their original logo and woven label.'),
      item('新建对话默认就有完整权限，不用每次手动去选。', 'A new conversation starts with full access, so you do not choose it each time.'),
    ],
  }])
  expect(latestConfirmedId([])).toBeUndefined()
})

it('shows confirmed versions newest first and hides the rest', () => {
  const parsed = parseReleaseNotes(notes([
    version('2026-10-01'),
    version('2026-11-02', false),
    version('2026-10-14'),
  ]))
  expect(visibleReleaseNotes(parsed).map(note => note.id)).toEqual(['2026-10-14', '2026-10-01'])
  expect(visibleReleaseNotes(parseReleaseNotes(notes([version('2026-10-14'), version('2026-10-01')]))).map(note => note.id))
    .toEqual(['2026-10-14', '2026-10-01'])
})

it('uses English for en locales and Chinese sentences when English is absent or blank', () => {
  expect([noteLanguage('en'), noteLanguage('en-US'), noteLanguage('zh'), noteLanguage('fr')]).toEqual(['en', 'en', 'zh', 'zh'])
  const withEnglish = item('中文', 'English')
  const blankEnglish = parseReleaseNotes(notes([{ ...version('2026-10-14'), features: [{ zh: '中文', en: '  ' }] }]))[0]?.features[0]
  const missingEnglish = item('中文')
  expect(noteText(withEnglish, 'en')).toBe('English')
  expect(noteText(withEnglish, 'zh')).toBe('中文')
  expect(blankEnglish).toEqual({ zh: '中文' })
  expect(noteText(missingEnglish, 'en')).toBe('中文')
})

it('rejects a notes file that cannot be shown safely', () => {
  const failures: unknown[] = [
    null, [], 1, { versions: [], extra: true }, { versions: 'nope' },
    notes([null]), notes([version('2026-10-14', true, { extra: true })]),
    notes([version('yesterday')]), notes([version('2026-02-31')]), notes([version('2026-13-01')]),
    notes([{ ...version('2026-10-14'), confirmed: 'yes' }]),
    notes([{ ...version('2026-10-14'), features: 'nope' }]),
    notes([{ ...version('2026-10-14'), features: [null] }]),
    notes([{ ...version('2026-10-14'), features: [{ zh: '中文', extra: true }] }]),
    notes([{ ...version('2026-10-14'), features: [{ zh: '  ' }] }]),
    notes([{ ...version('2026-10-14'), features: [{ zh: 1 }] }]),
    notes([{ ...version('2026-10-14'), features: [{ zh: '中文', en: 1 }] }]),
    notes([{ ...version('2026-10-14'), headline: null }]),
    notes([{ ...version('2026-10-14'), headline: { zh: '  ' } }]),
    notes([{ ...version('2026-10-14'), headline: { en: 'Title' } }]),
    notes([{ ...version('2026-10-14'), headline: { zh: '标题', extra: true } }]),
    notes([version('2026-10-14'), version('2026-10-14')]),
  ]
  for (const value of failures) expect(() => parseReleaseNotes(value)).toThrow(/^release notes: /)
  const parsed: ReleaseNote[] = parseReleaseNotes(notes([version('2026-10-14', false)]))
  expect(parsed[0]?.confirmed).toBe(false)
  expect(parseReleaseNotes(notes([version('2026-10-14')]))[0]?.headline).toBeUndefined()
  expect(parseReleaseNotes(notes([{ ...version('2026-10-14'), headline: { zh: '标题', en: '  ' } }]))[0]?.headline)
    .toEqual({ zh: '标题' })
  expect(parseReleaseNotes(notes([{ ...version('2026-10-14'), headline: { zh: '标题', en: 'Title' } }]))[0]?.headline)
    .toEqual({ zh: '标题', en: 'Title' })
})
