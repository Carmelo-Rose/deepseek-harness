# 审片页：把一次剪辑任务做成一个本地网页，左边成片、右边原片，每句一键回看「成片这句 / 原片裁剪 / 动作核心 / 前后多看 / 备选」
# 借鉴自 Codex 版评审页的双播放器思路；数据全部来自 edl.json、cut_report.json、vo_timing.json、selfcheck.json 和场记
# 用法：python review.py <任务目录> [--serve] [--port 8770]
#   不加 --serve：生成 out/review.html，直接双击用浏览器打开（本地文件也能拖进度）
#   加 --serve：再起一个支持断点续传的小服务器（视频拖进度要靠它），打印网址；Ctrl+C 结束
# 产出：out/review.html、out/原片代理.mp4（原素材的 540p 静音代理，建档目录里缓存一份，换任务直接复用）
import argparse, json, os, re, shutil, subprocess, sys, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from common import job_dir, load_edl, source_path, index_dir, duration, run, keyword_time

ap = argparse.ArgumentParser()
ap.add_argument("job", nargs="?", default=".")
ap.add_argument("--serve", action="store_true")
ap.add_argument("--port", type=int, default=8770)
a = ap.parse_args()
sys.argv[1:] = [a.job]
JOB = job_dir()
OUT = JOB / "out"
edl = load_edl(JOB)
SRC = source_path(JOB, edl)
for need in ("cut_report.json", "vo_timing.json", "样片_配音字幕.mp4"):
    if not (OUT / need).exists():
        sys.exit(f"缺 out/{need}：先跑 make_vo.py 和 render_cut.py")
report = json.loads((OUT / "cut_report.json").read_text(encoding="utf-8"))
vo = json.loads((OUT / "vo_timing.json").read_text(encoding="utf-8"))
check = json.loads((OUT / "selfcheck.json").read_text(encoding="utf-8")) if (OUT / "selfcheck.json").exists() else None

# 原片代理：540p、30fps、每 0.5 秒一个关键帧，浏览器里拖进度快；时间轴和原素材一致
proxy = index_dir(SRC) / "proxy.mp4"
if not proxy.exists():
    print("生成原片代理（每条素材只做一次）…")
    proxy.parent.mkdir(parents=True, exist_ok=True)
    run(["ffmpeg", "-v", "error", "-y", "-i", str(SRC), "-an", "-vf", "scale=540:-2,fps=30", "-c:v", "libx264",
         "-preset", "veryfast", "-crf", "26", "-g", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(proxy)])
local = OUT / "原片代理.mp4"
if not local.exists() or local.stat().st_size != proxy.stat().st_size:
    local.unlink(missing_ok=True)
    try:
        os.link(proxy, local)          # 同一个盘就硬链接，不多占空间
    except OSError:
        shutil.copy2(proxy, local)


def parse_shotlog(path):
    """读场记里的 markdown 表：表头含「时间」的那张，列名不限，时间/核心写成 a–b"""
    rows, header = [], None
    if not path or not path.exists():
        return [], []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.lstrip().startswith("|"):
            header = None
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if header is None:
            header = cells if any("时间" in c for c in cells) else None
            continue
        if not "".join(cells).strip("-: "):
            continue
        row = dict(zip(header, cells))
        nums = lambda s: [float(x) for x in re.findall(r"\d+(?:\.\d+)?", s or "")][:2]
        t = nums(next((v for k, v in row.items() if "时间" in k), ""))
        c = nums(next((v for k, v in row.items() if "核心" in k), ""))
        if len(t) == 2:
            rows.append({"cells": row, "t": t, "core": c if len(c) == 2 else None})
            cols = header
    return rows, (cols if rows else [])


shotlog_path = Path(edl["shotlog"]) if edl.get("shotlog") else index_dir(SRC) / "场记.md"
catalog, cat_header = parse_shotlog(shotlog_path)

beats = []
for b, r in zip(edl["beats"], report):
    t = next(x for x in vo["beats"] if x["id"] == b["id"])
    keys = []
    for word, at in b.get("keys") or []:
        vt = keyword_time(t, b["text"], word)
        ot = r["out"][0] + (at - r["src"][0]) / r["speed"] if r["src"][0] <= at <= r["src"][1] else None
        keys.append({"word": word, "at": at, "out": ot, "voice": vt})
    beats.append({"id": b["id"], "text": b["text"], "out": r["out"], "vo": r["vo"], "src": r["src"], "core": b.get("core"),
                  "speed": r["speed"], "support": b.get("support", ""), "gap": b.get("gap", ""), "state": b.get("state", ""),
                  "jump": b.get("jump", ""), "action": b.get("action", ""), "reason": b.get("reason", ""),
                  "alt": b.get("alt", []), "keys": keys, "note": r.get("note", "")})

data = {"job": JOB.name, "source": SRC.name, "src_dur": duration(SRC), "out_dur": vo["duration"], "beats": beats,
        "check": check, "catalog": catalog, "cat_header": cat_header,
        "made": time.strftime("%Y-%m-%d %H:%M")}

HTML = r"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>审片 · __JOB__</title>
<style>
:root{--bg:#f5f4f0;--card:#fff;--ink:#1c1c1e;--mut:#6c6c72;--line:#e2e0da;--acc:#2f6fdb;--ok:#2e7d4f;--warn:#a96400;--bad:#c0392b;--chip:#efede8;--hl:#fff6d6}
@media (prefers-color-scheme:dark){:root{--bg:#131315;--card:#1d1d20;--ink:#ececef;--mut:#9b9ba3;--line:#2f2f34;--acc:#6ea2ff;--ok:#5cc48a;--warn:#e3a443;--bad:#ef6b5b;--chip:#29292e;--hl:#3a3420}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}
.wrap{display:grid;grid-template-columns:minmax(360px,500px) 1fr;gap:22px;max-width:1480px;margin:0 auto;padding:16px}
aside{position:sticky;top:12px;align-self:start}
.pp{display:grid;grid-template-columns:1fr 1fr;gap:10px}
figure{margin:0}figcaption{font-weight:600;margin-bottom:4px}figcaption small{font-weight:400;color:var(--mut)}
video{width:100%;aspect-ratio:9/16;background:#000;border-radius:8px;display:block}
.st{font-size:12px;color:var(--mut);min-height:38px;margin-top:4px}
.hint{font-size:12px;color:var(--mut);margin-top:8px}
h1{font-size:20px;margin:4px 0}h2{font-size:16px;margin:26px 0 10px}
.sum{display:flex;flex-wrap:wrap;gap:8px 18px;color:var(--mut)}.sum b{color:var(--ink)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:12px}
.card.on{outline:2px solid var(--acc);background:var(--hl)}
.ttl{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}.ttl .n{color:var(--mut);font-weight:700}.ttl .tx{font-size:16px;font-weight:600}
.chip{display:inline-block;padding:0 8px;border-radius:99px;background:var(--chip);font-size:12px}
.s-清楚{background:color-mix(in srgb,var(--ok) 18%,transparent);color:var(--ok)}
.s-示意{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.s-弱{background:color-mix(in srgb,var(--bad) 18%,transparent);color:var(--bad)}
.meta{color:var(--mut);font-size:12px;margin:6px 0}
.bar{position:relative;height:8px;background:var(--chip);border-radius:4px;margin:6px 0 10px}
.bar i{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--acc) 35%,transparent);border-radius:4px}
.bar i.c{background:var(--acc)}
dl{display:grid;grid-template-columns:60px 1fr;gap:2px 10px;margin:6px 0}dt{color:var(--mut)}dd{margin:0}
.gap{color:var(--warn)}.bad{color:var(--bad)}.ok{color:var(--ok)}
button{font:inherit;font-size:13px;white-space:nowrap;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:7px;padding:3px 10px;margin:4px 6px 0 0;cursor:pointer}
button:hover{border-color:var(--acc);color:var(--acc)}
.alts{margin-top:6px;font-size:13px;color:var(--mut)}
.k button{font-size:12px;padding:0 7px;margin:0 0 0 6px}
ul.ck{list-style:none;padding:0;margin:0}ul.ck li{padding:2px 0}
input[type=search]{font:inherit;width:100%;padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);margin-bottom:8px}
table{width:100%;border-collapse:collapse;font-size:13px;background:var(--card)}th,td{border-bottom:1px solid var(--line);padding:5px 6px;text-align:left;vertical-align:top}
th{color:var(--mut);font-weight:600;position:sticky;top:0;background:var(--card)}tr.used td:first-child{color:var(--acc);font-weight:700}
@media (max-width:900px){.wrap{grid-template-columns:1fr}aside{position:static}}
</style></head><body>
<div class="wrap">
<aside>
  <div class="pp">
    <figure><figcaption>成片 <small>配音 + 字幕</small></figcaption><video id="vOut" src="样片_配音字幕.mp4" controls preload="auto"></video><div class="st" id="sOut">成片时间轴</div></figure>
    <figure><figcaption>原素材 <small>静音代理</small></figcaption><video id="vSrc" src="原片代理.mp4" controls muted preload="auto"></video><div class="st" id="sSrc">原片时间轴</div></figure>
  </div>
  <div class="hint">按钮播放对应区间，到点自动停。左边按成片秒数，右边按原素材秒数。成片连续播放时，右侧对应的句子卡片会高亮。</div>
</aside>
<main>
  <h1 id="h"></h1><div class="sum" id="sum"></div>
  <h2>自检</h2><div class="card" id="ck"></div>
  <h2>逐句：文案 → 原片动作 → 裁剪</h2><div id="beats"></div>
  <h2>切点</h2><div class="card" id="cuts"></div>
  <h2>场记目录 <small id="cn" class="meta"></small></h2>
  <input type="search" id="q" placeholder="搜动作、状态或卖点，比如：耳朵 / 帽檐 / 对照帽">
  <div style="max-height:70vh;overflow:auto"><table id="cat"></table></div>
</main>
</div>
<script id="data" type="application/json">__DATA__</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent);
const $ = s => document.querySelector(s), f2 = x => (+x).toFixed(2);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const V = {out: $('#vOut'), src: $('#vSrc')}, S = {out: $('#sOut'), src: $('#sSrc')};
const ranges = [];
for (const k of ['out', 'src']) {
  const v = V[k];
  v.addEventListener('play', () => { if (!v._ours) cancelAnimationFrame(v._raf); v._ours = false; });
}
function play(k, a, b, label) {
  const v = V[k];
  a = Math.max(0, a); cancelAnimationFrame(v._raf); v.pause();
  S[k].textContent = `${label}：${f2(a)}–${f2(b)}s`;
  const go = () => {
    v._ours = true; v.play();
    const tick = () => { if (v.currentTime >= b) { v.pause(); return; } v._raf = requestAnimationFrame(tick); };
    v._raf = requestAnimationFrame(tick);
  };
  if (Math.abs(v.currentTime - a) < 0.02) go(); else { v.addEventListener('seeked', go, {once: true}); v.currentTime = a; }
  if (innerWidth < 900) v.scrollIntoView({behavior: 'smooth', block: 'center'});
}
function btn(k, a, b, text, label) {
  ranges.push([k, a, b, label || text]);
  return `<button data-r="${ranges.length - 1}">▶ ${esc(text)}</button>`;
}
document.addEventListener('click', e => {
  const r = e.target.closest('button[data-r]'); if (!r) return;
  const [k, a, b, l] = ranges[+r.dataset.r]; play(k, a, b, l);
});
const span = (x, d) => `left:${x[0] / d * 100}%;width:${Math.max(0.4, (x[1] - x[0]) / d * 100)}%`;

$('#h').textContent = `审片 · ${D.job}`;
const weak = D.beats.filter(b => b.support !== '清楚');
const ck = D.check;
$('#sum').innerHTML = `<span><b>${D.beats.length}</b> 个镜头</span><span>成片 <b>${f2(D.out_dur)}</b>s</span>`
  + `<span>原素材 ${esc(D.source)} <b>${f2(D.src_dur)}</b>s</span><span>画面支撑不足 <b>${weak.length}</b> 句</span>`
  + `<span>自检 <b class="${ck ? (ck.pass ? 'ok' : 'bad') : ''}">${ck ? (ck.pass ? '通过' : '不通过') : '还没跑'}</b></span><span>生成于 ${D.made}</span>`;

const icon = {PASS: '✅', WARN: '⚠️', FAIL: '❌'};
$('#ck').innerHTML = ck ? `<ul class="ck">${ck.items.map(i => `<li>${icon[i.level]} ${esc(i.check)}${i.detail ? `<div class="meta">${esc(i.detail)}</div>` : ''}</li>`).join('')}</ul>`
  + (ck.weak.length ? `<div class="meta" style="margin-top:8px"><b>画面支撑不足（交付时要说明）：</b><br>${ck.weak.map(esc).join('<br>')}</div>` : '')
  : '<span class="meta">还没跑 selfcheck.py</span>';

$('#beats').innerHTML = D.beats.map(b => {
  const keys = b.keys.map(k => {
    if (k.out == null || k.voice == null) return `「${esc(k.word)}」<span class="bad">量不到</span>`;
    const d = k.out - k.voice, cls = Math.abs(d) > 0.4 ? 'gap' : 'ok';
    return `<div class="k">「${esc(k.word)}」画面到位 ${f2(k.out)}s / 配音 ${f2(k.voice)}s <span class="${cls}">(${d > 0 ? '晚' : '早'} ${f2(Math.abs(d))}s)</span>${btn('src', k.at - 0.6, k.at + 0.6, '到位前后', `#${b.id}「${k.word}」到位`)}</div>`;
  }).join('');
  const alts = (b.alt || []).map(x => btn('src', x[0], x[1], `${f2(x[0])}–${f2(x[1])}s ${x[2] || ''}`, `#${b.id} 备选`)).join(' ');
  return `<div class="card" id="b${b.id}">
    <div class="ttl"><span class="n">#${b.id}</span><span class="tx">${esc(b.text)}</span><span class="chip s-${esc(b.support)}">${esc(b.support || '未标')}</span><span class="chip">${esc(b.state)}</span>${b.jump ? '<span class="chip s-示意">跳切</span>' : ''}</div>
    <div class="meta">成片 ${f2(b.out[0])}–${f2(b.out[1])}s · 原片 ${f2(b.src[0])}–${f2(b.src[1])}s · 核心 ${b.core ? f2(b.core[0]) + '–' + f2(b.core[1]) + 's' : '未标'} · ×${(+b.speed).toFixed(2)}${b.note ? ' · <span class="bad">' + esc(b.note) + '</span>' : ''}</div>
    <div class="bar" title="在整条原素材里的位置（浅色=截取，深色=核心）"><i style="${span(b.src, D.src_dur)}"></i>${b.core ? `<i class="c" style="${span(b.core, D.src_dur)}"></i>` : ''}</div>
    <dl><dt>动作</dt><dd>${esc(b.action)}</dd><dt>理由</dt><dd>${esc(b.reason)}</dd>
    ${b.gap ? `<dt>缺口</dt><dd class="gap">${esc(b.gap)}</dd>` : ''}${b.jump ? `<dt>跳切</dt><dd>${esc(b.jump)}</dd>` : ''}
    ${keys ? `<dt>关键词</dt><dd>${keys}</dd>` : ''}</dl>
    ${btn('out', b.out[0], b.out[1], '成片这句', `#${b.id} 成片`)}${btn('src', b.src[0], b.src[1], '原片裁剪', `#${b.id} 原片裁剪`)}${b.core ? btn('src', b.core[0], b.core[1], '只看核心', `#${b.id} 核心`) : ''}${btn('src', b.src[0] - 2, b.src[1] + 2, '前后多看 2 秒', `#${b.id} 原片上下文`)}
    ${alts ? `<div class="alts">备选：${alts}</div>` : ''}
  </div>`;
}).join('');

$('#cuts').innerHTML = D.beats.slice(1).map((b, i) => btn('out', b.out[0] - 1.2, b.out[0] + 1.2, `#${D.beats[i].id}→#${b.id} @${f2(b.out[0])}s${b.jump ? ' 跳切' : ''}`, `切点 #${D.beats[i].id}→#${b.id}`)).join(' ');

const used = {};
D.beats.forEach(b => D.catalog.forEach((r, i) => { if (r.t[0] < b.src[1] && b.src[0] < r.t[1]) (used[i] = used[i] || []).push('#' + b.id); }));
const H = D.cat_header || [];
$('#cn').textContent = D.catalog.length ? `${D.catalog.length} 段` : '（没找到场记表）';
$('#cat').innerHTML = D.catalog.length ? `<thead><tr><th>用于</th>${H.map(h => `<th>${esc(h)}</th>`).join('')}<th>回看</th></tr></thead><tbody>`
  + D.catalog.map((r, i) => `<tr class="${used[i] ? 'used' : ''}" data-q="${esc(Object.values(r.cells).join(' '))}"><td>${used[i] ? used[i].join(' ') : ''}</td>${H.map(h => `<td>${esc(r.cells[h])}</td>`).join('')}<td>${btn('src', r.t[0], r.t[1], '看', `场记 ${r.cells[H[0]] || ''}`)}${r.core ? btn('src', r.core[0], r.core[1], '核心', '场记核心') : ''}</td></tr>`).join('') + '</tbody>' : '';
$('#q').addEventListener('input', e => {
  const q = e.target.value.trim();
  document.querySelectorAll('#cat tbody tr').forEach(tr => tr.style.display = !q || tr.dataset.q.includes(q) ? '' : 'none');
});

V.out.addEventListener('timeupdate', () => {
  const t = V.out.currentTime;
  D.beats.forEach(b => document.getElementById('b' + b.id).classList.toggle('on', t >= b.out[0] && t < b.out[1]));
});
</script></body></html>"""

payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
(OUT / "review.html").write_text(HTML.replace("__JOB__", JOB.name).replace("__DATA__", payload), encoding="utf-8")
print("->", OUT / "review.html")

if a.serve:
    class Handler(SimpleHTTPRequestHandler):
        """在标准静态服务上补 Range（206 分段）支持：浏览器拖视频进度要靠它"""
        def __init__(self, *args, **kw):
            super().__init__(*args, directory=str(OUT), **kw)

        def log_message(self, *args):
            pass

        def send_head(self):
            self._left = None
            path, rng = Path(self.translate_path(self.path)), self.headers.get("Range", "")
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
            if not m or not any(m.groups()) or not path.is_file():
                return super().send_head()
            size = path.stat().st_size
            first, last = m.groups()
            start, end = (int(first), min(int(last), size - 1) if last else size - 1) if first else (max(0, size - int(last)), size - 1)
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return None
            f = path.open("rb")
            f.seek(start)
            self._left = end - start + 1
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Content-Length", str(self._left))
            self.end_headers()
            return f

        def copyfile(self, src, dst):
            if self._left is None:
                return super().copyfile(src, dst)
            try:
                while self._left > 0:
                    chunk = src.read(min(1 << 20, self._left))
                    if not chunk:
                        break
                    dst.write(chunk)
                    self._left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    print(f"审片页：http://127.0.0.1:{a.port}/review.html  （Ctrl+C 结束）", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()
