/** Local-only parent of three isolated, authenticated DSH views. */
function showWorkspace(entry, manifest) {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:auto;background:#f5f6f9;color:#172238'
  document.body.append(host)
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>
    *{box-sizing:border-box}main{max-width:1850px;margin:auto;padding:28px;font:14px/1.6 system-ui,sans-serif}
    header,section,nav,article{display:flex;align-items:center;gap:14px}header,nav{justify-content:space-between}
    h1{font-size:24px;margin:0;letter-spacing:-.6px}small,p{color:#59667b;font-size:13px;margin:3px 0}
    .status{background:#fff3db;color:#885003;border-radius:20px;padding:5px 14px;font-weight:600}
    section{display:grid;grid-template-columns:1fr 1.28fr 1.18fr;align-items:start;margin:20px 0 28px}
    figure{margin:0;min-width:0;background:white;border-radius:14px;overflow:hidden;border:1px solid #dce2ec}
    nav{padding:12px 16px}button{border:none;background:#eef3ff;color:#234d9f;border-radius:8px;padding:6px 11px;cursor:pointer}
    button:hover{background:#dae6ff}iframe{width:100%;height:clamp(500px,61vh,820px);border:none;border-top:1px solid #e6eaf1;display:block}
    article{padding:14px 0;border-top:1px solid #dbe1eb;flex-wrap:wrap}article div{flex:1;min-width:200px}
    img{width:120px;height:75px;border-radius:8px;object-fit:contain;background:white}code{font-size:12px;color:#52637d;overflow-wrap:anywhere}
    @media(max-width:1100px){section{display:flex;overflow:auto;scroll-snap-type:x mandatory}figure{min-width:min(520px,100%);scroll-snap-align:start}main{padding:16px}}
  </style><main><header><div><h1>版本演示审核</h1><p></p></div><span class="status">本机预览 · 未发布</span></header>
  <section></section><h2>演示顺序与封面</h2><p>请在对话中按序号说明采用、返工或跳过。返工时请附修改要求。</p></main>`
  const main = root.querySelector('main')
  root.querySelector('header p').textContent = entry.date + '　·　' + entry.pages.length + ' 项演示　·　计划使用' + (entry.mode === 'card' ? '左下角卡片' : '居中弹窗')
  for (const [key, title] of [['card', '左下角卡片'], ['dialog', '居中弹窗'], ['history', '更新日志回看']]) {
    const panel = document.createElement('figure')
    panel.innerHTML = '<nav><strong></strong><button>重新打开</button></nav>'
    panel.querySelector('strong').textContent = title
    const frame = document.createElement('iframe')
    frame.name = 'review-' + key
    frame.title = title
    frame.src = './'
    panel.append(frame)
    panel.querySelector('button').onclick = () => { frame.src = './' }
    root.querySelector('section').append(panel)
  }
  entry.pages.forEach((page, i) => {
    const row = document.createElement('article')
    row.innerHTML = '<strong></strong><img alt=""><div><b></b><p></p><code></code></div><span></span><button>复制审核摘要</button>'
    row.querySelector('strong').textContent = String(i + 1).padStart(2, '0')
    row.querySelector('img').src = './release-media/' + entry.date + '/' + page.id + '/' + page.poster
    row.querySelector('b').textContent = page.title.zh
    row.querySelector('p').textContent = page.summary.zh
    row.querySelector('code').textContent = page.id + ' · ' + manifest[i].digest
    row.querySelector('span').textContent = ({open:'打开功能',template:'选中模板',example:'新建示例会话'})[page.action?.kind] ?? '隐藏体验入口'
    const button = row.querySelector('button')
    button.onclick = async () => {
      try { await navigator.clipboard.writeText(manifest[i].digest); button.textContent = '已复制' }
      catch { button.textContent = '请手动复制左侧摘要' }
    }
    main.append(row)
  })
}
