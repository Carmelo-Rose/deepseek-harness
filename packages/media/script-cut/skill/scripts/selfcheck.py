# 出片前自检（借鉴 browser-use/video-use 的 self-eval）：render_cut.py 之后跑
# 机器能判的直接判：剪辑表结构、动作核心有没有被截断、支撑度写没写清、状态连续性、关键词对齐、倍速、时长、黑帧/定格、字幕对齐；
# 机器判不了的（选段的结束画面是否支持文案、切点前后是否跳）出两张核对图 + 复核清单，交给 agent/人看
# 规则：有 FAIL 就修 edl.json → render_cut.py → selfcheck.py，最多 3 轮；3 轮后仍有问题，带着报告交给人
# 用法：python selfcheck.py [任务目录]
# 产出：out/selfcheck.md、out/selfcheck.json、out/自检_逐句.jpg、out/自检_切点.jpg；有 FAIL 时退出码 1
import json, re, subprocess, sys
from common import (job_dir, load_edl, source_path, probe, duration, state_start, state_end, keyword_time, norm,
                    FPS, SPEED_MIN, SPEED_MAX, FREE_STATES_DEFAULT, SUPPORT_LEVELS, KEY_TOLERANCE)
from timeline_view import strip, evenly, stack

JOB = job_dir()
OUT = JOB / "out"
edl = load_edl(JOB)
report = json.loads((OUT / "cut_report.json").read_text(encoding="utf-8"))
vo = json.loads((OUT / "vo_timing.json").read_text(encoding="utf-8"))
SRC = source_path(JOB, edl)
REF, SAMPLE = OUT / "参考剪辑_无字幕.mp4", OUT / "样片_配音字幕.mp4"
REQUIRED = ("text", "src", "core", "state", "state_after", "action", "reason", "support")
# 写动作时容易混进去的「效果词」：那是文案想让观众相信的，不一定是画面上看得到的
EFFECT_WORDS = ("嫌弃", "显脸小", "脸小", "不勒", "没被压", "舒适", "包裹住", "饱满", "证明", "明显更")
items = []


def add(level, what, detail=""):
    items.append({"level": level, "check": what, "detail": detail})


def ffmpeg_log(args):
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args, "-f", "null", "-"],
                          capture_output=True, text=True, encoding="utf-8", errors="replace").stderr


# ---- 1. 剪辑表 ----
beats = edl["beats"]
rep = {r["id"]: r for r in report}
vob = {t["id"]: t for t in vo["beats"]}
src_dur = duration(SRC)
missing = [f"#{b['id']} 缺 {k}" for b in beats for k in REQUIRED if not b.get(k)]
add("FAIL" if missing else "PASS", "每句都填了 " + "/".join(REQUIRED), "；".join(missing))
same = norm("".join(b["text"] for b in beats)) == norm(edl["script"])
add("PASS" if same else "FAIL", "各句 text 拼起来等于文案")
bad = [f"#{b['id']} {b['src']}" for b in beats if b.get("src") and not 0 <= b["src"][0] < b["src"][1] <= src_dur]
add("FAIL" if bad else "PASS", f"src 在原素材范围内（0–{src_dur:.1f}s）", "；".join(bad))

used = sorted((r["src"][0], r["src"][1], r["id"]) for r in report)
overlap = [f"#{a[2]} 与 #{b[2]}" for a, b in zip(used, used[1:]) if b[0] < a[1] - 0.05]
add("WARN" if overlap else "PASS", "同一段素材不重复用", "；".join(overlap))

# 支撑度：清楚 / 示意 / 弱。不是「清楚」的必须写 gap：这段画面证明不了文案里的什么
sup_bad = [f"#{b['id']} support「{b['support']}」不是 {'/'.join(SUPPORT_LEVELS)} 之一"
           for b in beats if b.get("support") and b["support"] not in SUPPORT_LEVELS]
sup_bad += [f"#{b['id']} 是「{b['support']}」却没写 gap" for b in beats if b.get("support") in SUPPORT_LEVELS[1:] and not b.get("gap")]
add("FAIL" if sup_bad else "PASS", "支撑度合法，示意/弱都写了 gap（画面证明不了什么）", "；".join(sup_bad))

# 动作核心：读懂这个动作必须保留的那一截（起势→到位），必须完整落在实际截取的范围里
core_bad = []
for b in beats:
    c, r = b.get("core"), rep.get(b["id"])
    if not c or not r:
        continue
    if len(c) != 2 or c[0] >= c[1]:
        core_bad.append(f"#{b['id']} core 要写成 [起秒, 止秒]")
        continue
    a, z = r["src"]
    if c[0] < a - 0.02 or c[1] > z + 0.02:
        cut = "开头" if c[0] < a - 0.02 else "结尾"
        core_bad.append(f"#{b['id']} 核心 {c[0]}–{c[1]}s 没完整落在实际截取的 {a}–{z}s 里（{cut}被截掉）")
add("FAIL" if core_bad else "PASS", "动作核心完整，没被截断", "；".join(core_bad))

# 道具在手里（free_states）时下一句可以变成任何状态；已经戴着/穿着时，下一句开头必须还是它：
# 要换就在句子里演出来（写成 "A→B"），或者换话题时写 jump 说明为什么允许跳切
free = set(edl.get("free_states", FREE_STATES_DEFAULT))
known = set(edl.get("states", {})) | free
st_bad, jumps = [], []
for b in beats:
    for s in (state_start(b.get("state", "")), state_end(b.get("state", "")), b.get("state_after", "")):
        if s and known and s not in known:
            st_bad.append(f"#{b['id']} 状态「{s}」不在 edl.states 里")
    if b.get("state") and state_end(b["state"]) != b.get("state_after"):
        st_bad.append(f"#{b['id']} state 写的是{b['state']}，state_after 却是{b.get('state_after')}")
for prev, b in zip(beats, beats[1:]):
    start = state_start(b.get("state", ""))
    if prev.get("state_after") not in free and start != prev.get("state_after"):
        msg = f"#{prev['id']} 结束是{prev.get('state_after')}，#{b['id']} 开头却是{start}"
        if b.get("jump"):
            jumps.append(f"{msg}（跳切理由：{b['jump']}）")
        else:
            st_bad.append(msg + "：要换就在句子里演出来，或写 jump 说明为什么跳切")
add("FAIL" if st_bad else "PASS", "状态（帽子等道具）前后接得上", "；".join(dict.fromkeys(st_bad)))
if jumps:
    add("WARN", "有声明过的跳切，看一眼切点图确认观众接受得了", "；".join(jumps))

# 关键词对齐：keys 里每个 [关键词, 原素材里动作到位的秒数]，到位那一帧在成片里出现的时间要贴着关键词开口
key_bad, key_far, key_ok = [], [], []
for b in beats:
    r, t = rep.get(b["id"]), vob.get(b["id"])
    for word, at in b.get("keys") or []:
        if norm(word) not in norm(b["text"]):
            key_bad.append(f"#{b['id']} 关键词「{word}」不在这句文案里")
            continue
        a, z = r["src"]
        if not a <= at <= z:
            key_bad.append(f"#{b['id']}「{word}」的到位时刻 {at}s 不在实际截取的 {a}–{z}s 里")
            continue
        voice_t = keyword_time(t, b["text"], word)
        if voice_t is None:
            key_bad.append(f"#{b['id']} 量不到「{word}」的配音时间：先重跑 make_vo.py")
            continue
        out_t = r["out"][0] + (at - a) / r["speed"]
        delta = out_t - voice_t
        line = f"#{b['id']}「{word}」画面到位 {out_t:.2f}s，配音 {voice_t:.2f}s（{'晚' if delta > 0 else '早'} {abs(delta):.2f}s）"
        if abs(delta) > KEY_TOLERANCE:
            shift = delta * r["speed"]
            key_far.append(f"{line}，可把 src 整体{'往后' if shift > 0 else '往前'}挪 {abs(shift):.2f}s 或用 extend 挪切点，挪完确认核心仍完整")
        else:
            key_ok.append(line)
if key_bad:
    add("FAIL", "keys 写法（关键词在文案里、到位时刻在截取范围里）", "；".join(key_bad))
if not key_far and not key_ok and not key_bad:
    add("WARN", "没有句子写 keys：卖点句建议写上关键词和动作到位时刻")
else:
    add("WARN" if key_far else "PASS", f"关键到位和关键词开口相差 ≤{KEY_TOLERANCE}s", "；".join(key_far or key_ok))

lint = [f"#{b['id']}「{w}」" for b in beats for w in EFFECT_WORDS if w in b.get("action", "") + b.get("desc", "")]
add("WARN" if lint else "PASS", "action/desc 只写看得到的，没混进文案的效果词",
    ("、".join(lint) + "：确认画面上真看得到，看不到就挪进 gap") if lint else "")

# ---- 2. 渲染结果 ----
speed_bad = [f"#{r['id']} x{r['speed']} {r['note']}" for r in report if r["note"] or not SPEED_MIN <= r["speed"] <= SPEED_MAX]
add("FAIL" if speed_bad else "PASS", f"倍速都在 {SPEED_MIN}–{SPEED_MAX}，没有被迫截短/卡死", "；".join(speed_bad))
gaps = [f"#{a['id']}→#{b['id']}" for a, b in zip(report, report[1:]) if abs(a["out"][1] - b["out"][0]) > 0.02]
add("FAIL" if gaps else "PASS", "各句画面在成片上首尾相接", "；".join(gaps))

ref_dur, sample_dur = duration(REF), duration(SAMPLE)
frames = int((probe(REF, "stream=nb_frames").splitlines() or ["0"])[0] or 0)
ok = abs(ref_dur - vo["duration"]) <= 1.5 / FPS and abs(sample_dur - vo["duration"]) <= 0.1
add("PASS" if ok else "FAIL", "时长：参考剪辑≈样片≈配音",
    f"参考剪辑 {ref_dur:.2f}s（{frames} 帧）/ 样片 {sample_dur:.2f}s / 配音 {vo['duration']:.2f}s / 剪辑表 {report[-1]['out'][1]:.2f}s")

black = re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", ffmpeg_log(["-i", str(REF), "-vf", "blackdetect=d=0.1:pix_th=0.1"]))
add("FAIL" if black else "PASS", "没有黑帧", "；".join(f"{a}–{b}s" for a, b in black))

# 定格：素材不够长时 tpad 会复制最后一帧；真人静止站着也会被检出，所以只给 WARN
log = ffmpeg_log(["-i", str(REF), "-vf", "freezedetect=n=0.002:d=0.4"])
freeze = list(zip(re.findall(r"freeze_start: ([\d.]+)", log), re.findall(r"freeze_end: ([\d.]+)", log)))


def which(t):
    return next((f"#{r['id']}" for r in report if r["out"][0] <= t < r["out"][1]), "?")


add("WARN" if freeze else "PASS", "没有 ≥0.4s 的定格画面",
    "；".join(f"{float(a):.2f}–{float(b):.2f}s（{which(float(a))}）" for a, b in freeze))

ass = (OUT / "review.ass").read_text(encoding="utf-8-sig")


def sec(s):
    h, m, x = s.split(":")
    return int(h) * 3600 + int(m) * 60 + float(x)


subs = [(sec(a), sec(b), t) for a, b, t in re.findall(r"Dialogue: 0,([\d:.]+),([\d:.]+),Sub,,0,0,0,,(.*)", ass)]
sub_bad = [f"#{r['id']}" for r, s in zip(report, subs)
           if abs(s[0] - r["vo"][0]) > 0.02 or abs(s[1] - r["vo"][1]) > 0.02 or s[2] != r["text"]]
if len(subs) != len(report):
    sub_bad.append(f"字幕 {len(subs)} 条 vs 句子 {len(report)} 句")
add("FAIL" if sub_bad else "PASS", "审片字幕跟着配音走、和文案一致", "；".join(sub_bad))

# ---- 3. 核对图（机器判不了，交给 agent/人看）----
by_id = {b["id"]: b for b in beats}
w, h = map(int, probe(REF, "stream=width,height").splitlines()[0].split(",")[:2])
aspect = h / w
rows = []
for r in report:
    a, z = r["out"]
    b = by_id[r["id"]]
    note = f"[{b.get('support', '?')}] " + (f"缺口：{b['gap']}" if b.get("gap") else f"理由：{b.get('reason') or '（缺）'}")
    rows.append(strip(REF, evenly(a + 0.03, z - 0.05, 6), w=150, aspect=aspect,
                      title=f"#{r['id']} {a:.2f}–{z:.2f}s 「{r['text']}」  原素材 {r['src'][0]}–{r['src'][1]}s",
                      note=note[:60]))
stack(rows, OUT / "自检_逐句.jpg")
rows = []
for a, b in zip(report, report[1:]):
    t = a["out"][1]
    nb = by_id[b["id"]]
    rows.append(strip(REF, [t - 0.6, t - 0.3, t - 0.04, t + 0.02, t + 0.3, t + 0.6], w=150, aspect=aspect, marks=[t],
                      title=f"切点 #{a['id']}→#{b['id']} @ {t:.2f}s  {by_id[a['id']].get('state_after')} → {state_start(nb.get('state', ''))}"
                            + ("  [跳切]" if nb.get("jump") else "")))
if rows:
    stack(rows, OUT / "自检_切点.jpg")

# ---- 4. 汇总 ----
weak = [f"#{b['id']}「{b['text']}」[{b.get('support')}] {b.get('gap', '')}" for b in beats if b.get("support") != "清楚"]
review = [f"#{b['id']}「{b['text']}」结束画面能不能证明这句？理由：{b.get('reason') or '（缺）'}" for b in beats]
review += ["每个切点：道具位置/状态、手的位置有没有不合逻辑的跳变（同一顶帽子突然换位置、帽檐忽上忽下、手凭空出现）",
           "整体：节奏是否有某句明显拖或赶（动作做完了还在等，或动作没做完就切走）"]
fails = [i for i in items if i["level"] == "FAIL"]
mark = {"PASS": "✅", "WARN": "⚠️", "FAIL": "❌"}
md = ["# 自检报告", "", f"结论：**{'不通过' if fails else '通过（WARN 需看一眼）'}**", "", "## 机器检查", ""]
md += [f"- {mark[i['level']]} {i['check']}" + (f"：{i['detail']}" if i["detail"] else "") for i in items]
md += ["", "## 画面支撑不足的句子（交付时要告诉用户）", ""] + ([f"- {x}" for x in weak] or ["- 无"])
md += ["", "## 复核清单（看 `自检_逐句.jpg`、`自检_切点.jpg`，或打开 review.html）", ""] + [f"- [ ] {x}" for x in review]
md += ["", "规则：有 ❌ 就修 `edl.json` → `render_cut.py` → `selfcheck.py`，最多 3 轮；3 轮后仍有问题，带着报告交给人决定。"]
(OUT / "selfcheck.md").write_text("\n".join(md) + "\n", encoding="utf-8")
(OUT / "selfcheck.json").write_text(json.dumps({"pass": not fails, "items": items, "weak": weak, "review": review},
                                               ensure_ascii=False, indent=1), encoding="utf-8")
for i in items:
    print(f"[{i['level']}] {i['check']}" + (f" — {i['detail']}" if i["detail"] else ""))
print("->", OUT / "selfcheck.md")
print("->", OUT / "自检_逐句.jpg", "/", OUT / "自检_切点.jpg")
sys.exit(1 if fails else 0)
