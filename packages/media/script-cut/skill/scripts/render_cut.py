# 按剪辑表裁剪拼接：每句从原素材截 src 那一段，按这句配音的时长对齐（变速只在基准倍速 base_speed 的 0.8–1.25 倍内），硬切拼接
# 只做选段裁剪拼接，不加任何画面处理（不推近、不调色、不加字幕）
# 切点默认在句子边界；某句写了 extend 时，这句后面的切点往后（正数）或往前（负数）挪，字幕仍跟着配音走
# 渲染前先跑 align_keys：关键词和配音开口差超过 0.4s 的句子，自动在不切核心、不越界的前提下挪 src/extend（改动写回 edl.json，记录在 out/align.json）
# 用法：python render_cut.py [任务目录]
# 产出：out/参考剪辑_无字幕.mp4（交付）、out/cut_report.json（交付：每句成片/原素材起止、倍速、核心、支撑度、理由）
#       out/样片_配音字幕.mp4 + out/review.ass（只给人审片：配音 + 文案字幕 + 左上角「第几句/原素材时间码/倍速」）
import json, subprocess, sys, traceback
from common import job_dir, load_edl, source_path, run, display_size, font_family, FPS, EXTEND_MAX, speed_range

JOB = job_dir()
OUT = JOB / "out"
edl = load_edl(JOB)
if not (OUT / "vo_timing.json").exists():
    sys.exit("缺 out/vo_timing.json：先跑 make_vo.py")
try:
    from align_keys import run_job
    edl = run_job(JOB)
except Exception:  # 对齐只是优化：出错时按原剪辑表渲染，自检照样会报出偏差
    print("[对齐] 跳过：\n" + traceback.format_exc(), file=sys.stderr)
    (OUT / "align.json").unlink(missing_ok=True)
vo = json.loads((OUT / "vo_timing.json").read_text(encoding="utf-8"))
SPEED_MIN, SPEED_MAX = speed_range(edl)
SRC = source_path(JOB, edl)
W, H = display_size(SRC)
beats = edl["beats"]
if [b["id"] for b in beats] != [t["id"] for t in vo["beats"]]:
    sys.exit("edl.json 的句子和 vo_timing.json 对不上（改过 text 或分句？）：先重跑 make_vo.py")
empty = [b["id"] for b in beats if not b.get("src")]
if empty:
    sys.exit(f"这些句子还没填 src：{empty}")
ext = [float(b.get("extend") or 0) for b in beats]
if ext[-1]:
    sys.exit("最后一句不能写 extend：后面没有句子可以借时间")
if any(abs(e) > EXTEND_MAX for e in ext):
    sys.exit(f"extend 超过 ±{EXTEND_MAX}s：{[b['id'] for b, e in zip(beats, ext) if abs(e) > EXTEND_MAX]}")


def ts(x):
    cs = round(x * 100)
    return f"{cs // 360000}:{cs // 6000 % 60:02}:{cs // 100 % 60:02}.{cs % 100:02}"


clips, report = [], []
for i, (b, t) in enumerate(zip(beats, vo["beats"])):
    # 画面范围 = 这句配音的时段，前后切点各按 extend 挪
    f0, f1 = round((t["t0"] + (ext[i - 1] if i else 0)) * FPS), round((t["t1"] + ext[i]) * FPS)
    if f1 - f0 < 6:
        sys.exit(f"#{b['id']} 画面不到 0.2 秒：前后句的 extend 挪得太多")
    need = (f1 - f0) / FPS
    s, e = b["src"]
    speed = (e - s) / need
    note = ""
    if not SPEED_MIN <= speed <= SPEED_MAX:
        note = f"动作{e - s:.2f}s vs 画面{need:.2f}s，变速{speed:.2f}超出范围，已改为从{s}s起截取"
        speed = min(max(speed, SPEED_MIN), SPEED_MAX)
    take = need * speed
    clip = OUT / f"beat{b['id']:02d}.mp4"
    vf = f"setpts=(PTS-STARTPTS)/{speed:.4f},fps={FPS},scale={W}:{H},setsar=1,tpad=stop_mode=clone:stop_duration=0.5"
    run(["ffmpeg", "-v", "error", "-y", "-ss", f"{s:.3f}", "-t", f"{take + 0.3:.3f}", "-i", str(SRC), "-an", "-vf", vf,
         "-frames:v", str(f1 - f0), "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", str(clip)])
    clips.append(clip)
    report.append({"id": b["id"], "text": b["text"], "out": [round(f0 / FPS, 3), round(f1 / FPS, 3)],
                   "vo": [t["t0"], t["t1"]], "src": [s, round(s + take, 3)], "core": b.get("core"),
                   "speed": round(speed, 3), "note": note, "support": b.get("support", ""), "gap": b.get("gap", ""),
                   "state_after": b.get("state_after", ""), "action": b.get("action", ""), "reason": b.get("reason", "")})
    print(f"#{b['id']:>2} 成片 {f0 / FPS:5.2f}-{f1 / FPS:5.2f}s  <- 原素材 {s:6.2f}-{s + take:6.2f}s  x{speed:.2f}  {b['text']} {note}")

(OUT / "concat.txt").write_text("".join(f"file '{c.name}'\n" for c in clips), encoding="utf-8")
ref = OUT / "参考剪辑_无字幕.mp4"
run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(OUT / "concat.txt"), "-c", "copy", str(ref)])

# 审片字幕：底部文案（跟配音走）+ 左上角「第几句 / 原素材时间码 / 倍速」（跟画面走）
k = W / 1080
head = (f"[Script Info]\nScriptType: v4.00+\nPlayResX: {W}\nPlayResY: {H}\nWrapStyle: 2\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Sub,{font_family()},{round(64 * k)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,4,1,2,60,60,{round(H * 0.22)},1\n"
        f"Style: Tag,{font_family()},{round(40 * k)},&H0000E6FF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,3,2,0,7,40,40,60,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n")
lines = []
for r in report:
    lines.append(f"Dialogue: 0,{ts(r['vo'][0])},{ts(r['vo'][1])},Sub,,0,0,0,,{r['text']}")
    lines.append(f"Dialogue: 1,{ts(r['out'][0])},{ts(r['out'][1])},Tag,,0,0,0,,#{r['id']}  原素材 {r['src'][0]:.1f}–{r['src'][1]:.1f}s  x{r['speed']:.2f}")
(OUT / "review.ass").write_text(head + "\n".join(lines) + "\n", encoding="utf-8-sig")
# ass 滤镜用相对路径（在 out/ 下执行），避开 Windows 盘符冒号的转义问题
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", ref.name, "-i", "vo.mp3", "-map", "0:v", "-map", "1:a",
                "-vf", "ass=review.ass", "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-g", "15",
                "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", "样片_配音字幕.mp4"], cwd=OUT, check=True)
(OUT / "cut_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
print("->", ref, "\n->", OUT / "样片_配音字幕.mp4（只审片）")
