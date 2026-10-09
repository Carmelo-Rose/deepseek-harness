# 口播去停顿：演员边演边念文案、原声就是成片配音时用。保留原声，只裁掉开头空站、长停顿（含停顿里的推近拉回、
# 走位、找机位）和重拍的前一遍；不配音、不加字幕、不变速、不重新挑动作
# 做法：ffmpeg silencedetect 找无声段，>= --pause 秒的算长停顿剪掉，说话段前后各留一点余量；
#       Windows 上用系统自带的 System.Speech 中文识别粗转写每个说话段，两段内容高度相似 = 同一段文案演了两遍（重拍）
# 用法：python trim_pauses.py <原素材> [任务目录] [--keep 40-41.5] [--drop 22.7-38.2] [--retake both|later|earlier|off]
#       python trim_pauses.py <原素材> --probe [--script "文案"]     只判断素材里有没有在念文案，不剪
# 产出（任务目录默认 <素材所在目录>/<文件名>.trim/）：
#   out/去停顿.mp4                 交付：有重拍时留后一遍（演员一般是觉得前一遍不好才重来）
#   out/去停顿_留第一遍.mp4         有重拍时另出一版留前一遍，给用户二选一
#   out/segments.json              保留的原素材区间（每一版）、剪掉的区间和原因、各说话段粗转写、重拍判定
#   out/切点.jpg、切点_留第一遍.jpg  每个剪掉的区间一行：前后保留画面 + 剪掉的画面，红线是切点
import argparse, json, re, subprocess, sys, tempfile
from pathlib import Path
from common import run, probe, duration, display_size, save_json, FPS
from timeline_view import strip, stack, aspect_of

AFADE = 0.025          # 每个切口音频淡入淡出秒数，消掉切在波形中间的爆音
BLIP = 0.1             # 短于这个秒数的「有声」当杂音（咔哒、吸气），不算说话
MIN_SPEECH = 0.25      # 两个长停顿之间的说话段短于这个秒数，当咳嗽/杂音一起剪掉
RETAKE_SIM = 0.15      # 两段粗转写的字对重合度超过这个值算重拍。粗转写错字很多：实测同一段文案念两遍约 0.25，
                       # 不同段落 <= 0.03
ASR_PS = r"""
param([string]$List, [string]$Out)
Add-Type -AssemblyName System.Speech
$ci = New-Object System.Globalization.CultureInfo('zh-CN')
$res = @()
foreach ($f in (Get-Content -Encoding UTF8 $List)) {
  $t = ''
  try {
    $e = New-Object System.Speech.Recognition.SpeechRecognitionEngine($ci)
    $e.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $e.SetInputToWaveFile($f)
    for ($k = 0; $k -lt 500; $k++) { $r = $e.Recognize(); if ($r -eq $null) { $k = 500 } else { $t += $r.Text } }
    $e.Dispose()
  } catch { }
  $res += $t
}
[IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject @($res)), [Text.Encoding]::UTF8)
"""


def silences(src, noise, d):
    """silencedetect → [(起, 止)]；结尾一直没声音时补上素材时长"""
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(src), "-vn", "-af",
                        f"silencedetect=noise={noise}dB:d={d}", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    out, start = [], None
    for m in re.finditer(r"silence_(start|end): (-?[\d.]+)", p.stderr):
        if m.group(1) == "start":
            start = max(float(m.group(2)), 0.0)
        elif start is not None:
            out.append((start, float(m.group(2))))
            start = None
    if start is not None:
        out.append((start, DUR))
    return out


def speech_chunks(sil, pause, head, tail, end_tail):
    """长停顿之间的说话段，前后加余量；全片最后一段多留一点收尾。
    单个无声段 >= pause 才算长停顿；它两边隔着不到 BLIP 秒的杂音（咔哒、吸气）的短无声段一起并进去剪掉，
    但两个短停顿夹一声杂音不会拼成长停顿（多半是演员边做动作边换气，剪了画面会跳）"""
    sil = sorted(sil)
    cuts = []
    for i, (x, y) in enumerate(sil):
        if y - x < pause:
            continue
        j, k = i, i
        while j > 0 and sil[j][0] - sil[j - 1][1] < BLIP:
            j -= 1
        while k + 1 < len(sil) and sil[k + 1][0] - sil[k][1] < BLIP:
            k += 1
        cut = [sil[j][0], sil[k][1]]
        if cuts and cut[0] <= cuts[-1][1]:
            cuts[-1][1] = max(cuts[-1][1], cut[1])
        else:
            cuts.append(cut)
    edges = [0.0] + [t for c in cuts for t in c] + [DUR]
    talk = [(x, y) for x, y in zip(edges[0::2], edges[1::2]) if y - x >= MIN_SPEECH]
    return [[max(0.0, x - head) if x > 0 else 0.0,
             min(DUR, y + (end_tail if n == len(talk) - 1 else tail)) if y < DUR else DUR]
            for n, (x, y) in enumerate(talk)]


def ranges(spec):
    out = []
    for item in spec or []:
        for part in item.replace("，", ",").split(","):
            if part.strip():
                a, b = (float(x) for x in part.replace("–", "-").split("-", 1))
                out.append((min(a, b), max(a, b)))
    return out


def union(segs):
    out = []
    for a, b in sorted(segs):
        if out and a <= out[-1][1] + 1e-3:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def subtract(segs, cut):
    out = []
    for a, b in segs:
        pieces = [[a, b]]
        for x, y in cut:
            pieces = [q for p in pieces for q in ([[p[0], min(p[1], x)]] if p[0] < x else []) + ([[max(p[0], y), p[1]]] if p[1] > y else [])]
        out += pieces
    return [s for s in out if s[1] - s[0] >= 0.1]


def transcribe(chunks):
    """Windows 自带 zh-CN 识别粗转写，只用来比两段内容像不像、像不像文案；别处或失败返回 None"""
    if sys.platform != "win32":
        return None
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        wavs = []
        for i, (a, b) in enumerate(chunks):
            w = tmp / f"c{i}.wav"
            run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", str(SRC), "-vn",
                 "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(w)])
            wavs.append(str(w))
        (tmp / "list.txt").write_text("\n".join(wavs), encoding="utf-8")
        (tmp / "asr.ps1").write_text(ASR_PS, encoding="utf-8-sig")
        p = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(tmp / "asr.ps1"),
                            str(tmp / "list.txt"), str(tmp / "out.json")], capture_output=True, text=True, timeout=600)
        try:
            texts = json.loads((tmp / "out.json").read_text(encoding="utf-8-sig"))
        except Exception:
            print(f"[粗转写] 失败，跳过重拍检测：{p.stderr[-300:]}", file=sys.stderr)
            return None
    return [t or "" for t in (texts if isinstance(texts, list) else [texts])]


def bigrams(text):
    s = re.sub(r"[^一-鿿]", "", text)
    return {s[i:i + 2] for i in range(len(s) - 1)}


def overlap(a, b):
    """a 里的字对有多少也出现在 b 里（粗转写错字多，但同一段文案念两遍，错法也像）"""
    A, B = bigrams(a), bigrams(b)
    return len(A & B) / len(A) if len(A) >= 6 and len(B) >= 6 else 0.0


def find_retakes(chunks, texts):
    """前一段的内容大部分在后面某段里又出现 = 重拍。只比相邻的几段（重拍通常紧跟着）"""
    found = []
    for i in range(len(chunks)):
        for j in range(i + 1, min(i + 4, len(chunks))):
            sim, back = overlap(texts[i], texts[j]), overlap(texts[j], texts[i])
            if sim >= RETAKE_SIM:
                found.append({"earlier": chunks[i], "later": chunks[j], "similarity": round(sim, 2), "auto": True})
                break
            if back >= RETAKE_SIM:  # 后一段只重来了前一段的一部分：不自动删，交给 --drop
                found.append({"earlier": chunks[i], "later": chunks[j], "similarity": round(back, 2), "auto": False})
    return found


def src_fps():
    """成片沿用原素材的标称帧率（口播成片直接发布，不像参考剪辑那样统一 30 帧）。
    用 r_frame_rate 不用 avg_frame_rate：手机 MOV 是变帧率，平均值会偏低（实测 30 帧素材报 22 帧）"""
    for line in probe(SRC, "stream=r_frame_rate").splitlines():
        try:
            n, d = line.strip().split("/")
            f = float(n) / float(d)
        except (ValueError, ZeroDivisionError):
            continue
        if 10 <= f <= 120:
            return round(f, 3)
    return FPS


def snap(segs):
    """切点对齐到帧"""
    return [[round(a * VFPS) / VFPS, round(b * VFPS) / VFPS] for a, b in segs]


def render(segs, out, tmp):
    """每段单独精确裁剪（视频 x264 + 音频 PCM 两头淡入淡出，音画同长），再 concat 拼接、音频统一编 AAC"""
    W, H = display_size(SRC)
    parts = []
    for i, (a, b) in enumerate(segs):
        n = max(round((b - a) * VFPS), 1)
        d = n / VFPS
        part = tmp / f"p{i:03d}.mov"
        run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-i", str(SRC), "-t", f"{d + 0.2:.3f}",
             "-vf", f"fps={VFPS},scale={W}:{H},setsar=1", "-frames:v", str(n),
             "-af", f"aresample=48000,apad,atrim=0:{d:.4f},afade=t=in:d={AFADE},afade=t=out:st={d - AFADE:.4f}:d={AFADE}",
             "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
             "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", str(part)])
        parts.append(part)
    (tmp / "concat.txt").write_text("".join(f"file '{p.name}'\n" for p in parts), encoding="utf-8")
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(tmp / "concat.txt"),
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)])


def removed_ranges(segs, reasons):
    """切点图和 segments.json 共用剪掉的区间与原因。"""
    gaps, prev = [], 0.0
    for a, b in segs + [[DUR, DUR]]:
        if a - prev > 0.05:
            why = "；".join(r for (p, q), r in reasons if p < a and q > prev) or "停顿"
            gaps.append({"from": prev, "to": a, "reason": why})
        prev = b
    return gaps


def cut_sheet(segs, reasons, path):
    """每个剪掉的区间一行：前面保留的 2 帧 | 剪掉的 3 帧 | 后面保留的 2 帧，红线是切点"""
    gaps = removed_ranges(segs, reasons)
    rows, asp = [], aspect_of(SRC)
    for gap in gaps:
        x, y = gap["from"], gap["to"]
        times, labels = [], []
        if x > 0.3:
            times += [x - 0.5, x - 0.04]; labels += ["留", "留"]
        times += [x + (y - x) * k for k in (0.15, 0.5, 0.85)]; labels += ["剪"] * 3
        if y < DUR - 0.3:
            times += [y + 0.04, y + 0.5]; labels += ["留", "留"]
        rows.append(strip(SRC, [max(t, 0) for t in times], w=150, aspect=asp, marks=[m for m in (x, y) if 0 < m < DUR],
                          labels=labels, title=f"剪掉 {x:.2f}–{y:.2f}s（{y - x:.1f}s）：{gap['reason']}"))
    if not rows:
        rows.append(strip(SRC, [DUR * k for k in (0.1, 0.5, 0.9)], w=150, aspect=asp,
                          labels=["留"] * 3, title="没有剪掉区间：保留原片"))
    stack(rows, path)


def probe_mode(chunks, script, as_json=False):
    """判断素材是不是口播：有多少时间有人声，粗转写和文案重合多少"""
    talk = sum(b - a for a, b in chunks)
    texts = transcribe(chunks) if chunks else None
    cov = None
    if texts is not None and script:
        S, T = bigrams(script), set().union(*(bigrams(t) for t in texts))
        cov = len(S & T) / len(S) if S else 0.0
    if talk / DUR < 0.2:
        recommendation = "pick"
        verdict = "几乎没人声：走按文案挑动作流程"
    elif cov is None:
        recommendation = "ask"
        verdict = "有持续人声：听一下/看转写确认是不是在念文案，是的话走去停顿"
    elif cov >= 0.15:
        recommendation = "trim"
        verdict = f"在念文案（粗转写覆盖文案字对 {cov:.0%}）：默认走去停顿"
    else:
        recommendation = "ask"
        verdict = f"有人声但和文案对不上（覆盖 {cov:.0%}）：可能是现场说话/念的别的稿，问用户"
    if as_json:
        print(json.dumps({"duration": DUR, "talkRatio": talk / DUR, "speech": chunks,
                          "transcript": texts, "overlap": cov, "recommendation": recommendation,
                          "transcriptionAvailable": texts is not None}, ensure_ascii=False))
        return
    print(f"时长 {DUR:.1f}s，有声 {talk:.1f}s（{talk / DUR:.0%}），{len(chunks)} 个说话段：" +
          "  ".join(f"{x:.1f}–{y:.1f}" for x, y in chunks))
    for (x, y), t in zip(chunks, texts or []):
        print(f"  {x:6.1f}–{y:6.1f}s  {t}")
    print("判断：" + verdict)


ap = argparse.ArgumentParser(description="口播去停顿：保留原声，只剪开头空站、长停顿和重拍")
ap.add_argument("source")
ap.add_argument("job", nargs="?", help="任务目录，产物写到 <任务目录>/out/；默认 <素材所在目录>/<文件名>.trim")
ap.add_argument("--noise", type=float, default=-30, help="低于多少 dB 算无声（默认 -30；底噪大的素材调到 -25）")
ap.add_argument("--min-silence", type=float, default=0.15, help="silencedetect 最短无声秒数")
ap.add_argument("--pause", type=float, default=0.8, help="无声多长算长停顿、要剪掉（默认 0.8）")
ap.add_argument("--head", type=float, default=0.1, help="说话段前留的余量秒数")
ap.add_argument("--tail", type=float, default=0.15, help="说话段后留的余量秒数")
ap.add_argument("--end-tail", type=float, default=0.4, help="全片最后一句后留的收尾秒数")
ap.add_argument("--keep", action="append", help="强制保留的原素材区间，如 40-41.5,50-51（可多次）")
ap.add_argument("--drop", action="append", help="强制剪掉的原素材区间，如 22.7-38.2（可多次；手动处理重拍）")
ap.add_argument("--retake", choices=["both", "later", "earlier", "off"], default="both",
                help="检测到重拍时：both=主版留后一遍并另出留第一遍版（默认）；later/earlier 只出一版；off 不检测")
ap.add_argument("--probe", action="store_true", help="只判断有没有在念文案，不剪")
ap.add_argument("--json", action="store_true", help="--probe 时只输出机器可读 JSON，默认仍输出文字")
ap.add_argument("--script", default="", help="文案（--probe 时用来算粗转写和文案的重合度）")
a = ap.parse_args()
if a.json and not a.probe:
    ap.error("--json 只用于 --probe")

SRC = Path(a.source).resolve()
if not SRC.exists():
    sys.exit(f"找不到原素材：{SRC}")
DUR = duration(SRC)
VFPS = src_fps()
has_audio = "audio" in probe(SRC, "stream=codec_type").splitlines()
sil = silences(SRC, a.noise, a.min_silence) if has_audio else []
chunks = speech_chunks(sil, a.pause, a.head, a.tail, a.end_tail) if has_audio else []
if a.probe:
    probe_mode(chunks, a.script, a.json)
    sys.exit(0)
if not chunks:
    sys.exit(f"整条素材在 {a.noise}dB 下都是无声：没有原声口播，走按文案挑动作流程（或把 --noise 调低）")

job = Path(a.job).resolve() if a.job else SRC.parent / f"{SRC.stem}.trim"
OUT = job / "out"
OUT.mkdir(parents=True, exist_ok=True)

texts = transcribe(chunks) if a.retake != "off" and len(chunks) > 1 else None
retakes = find_retakes(chunks, texts) if texts else []
auto = [r for r in retakes if r["auto"]]
keep, drop = ranges(a.keep), ranges(a.drop)
reasons = [((x, y), "手动 --drop") for x, y in drop]


def variant(which):
    """which=later 删重拍的前一遍，earlier 删后一遍；再并上 --keep、减去 --drop"""
    segs, rs = [list(c) for c in chunks], list(reasons)
    for r in auto:
        gone = r["earlier"] if which == "later" else r["later"]
        segs = [s for s in segs if s != gone]
        rs.append(((gone[0], gone[1]), "重拍，留" + ("后一遍" if which == "later" else "第一遍")))
    segs = subtract(union(segs + [list(k) for k in keep]), drop)
    return snap(segs), rs


if a.retake == "earlier":
    plans = {"去停顿": "earlier"}
else:
    plans = {"去停顿": "later", **({"去停顿_留第一遍": "earlier"} if auto and a.retake == "both" else {})}
for stale in ("去停顿_留第一遍.mp4", "切点_留第一遍.jpg"):  # 上次跑出过留第一遍版、这次没有重拍时别留着旧文件
    if "去停顿_留第一遍" not in plans:
        (OUT / stale).unlink(missing_ok=True)

result = {"source": str(SRC), "duration": round(DUR, 3),
          "params": {k: getattr(a, k) for k in ("noise", "min_silence", "pause", "head", "tail", "end_tail", "retake")},
          "keep": keep, "drop": drop,
          "speech": [[round(x, 3), round(y, 3)] for x, y in chunks],
          "transcript": texts, "retakes": [{**r, "earlier": [round(x, 3) for x in r["earlier"]],
                                            "later": [round(x, 3) for x in r["later"]]} for r in retakes],
          "variants": {}}
with tempfile.TemporaryDirectory(dir=OUT) as tmp:
    for name, which in plans.items():
        segs, rs = variant(which)
        if not segs:
            sys.exit("全部都被剪掉了：检查 --drop / --noise")
        out = OUT / f"{name}.mp4"
        sub = Path(tmp) / name
        sub.mkdir()
        render(segs, out, sub)
        sheet = OUT / f"{name.replace('去停顿', '切点')}.jpg"
        cut_sheet(segs, rs, sheet)
        total = sum(b - x for x, b in segs)
        result["variants"][name] = {"file": out.name, "sheet": sheet.name, "keep": "off" if a.retake == "off" else which,
                                    "segments": segs, "cuts": removed_ranges(segs, rs),
                                    "length": round(total, 3), "rendered": round(duration(out), 3)}
        print(f"{name}: {len(segs)} 段，{DUR:.1f}s → {total:.1f}s  " + "  ".join(f"{x:.2f}–{b:.2f}" for x, b in segs))
save_json(OUT / "segments.json", result)
for r in retakes:
    tag = "已自动处理" if r["auto"] else "只重来了一部分，没自动删：确认后用 --drop 剪掉不要的那一遍"
    print(f"[重拍] {r['earlier'][0]:.2f}–{r['earlier'][1]:.2f}s 和 {r['later'][0]:.2f}–{r['later'][1]:.2f}s 内容相似 {r['similarity']:.0%}，{tag}")
if texts is None and len(chunks) > 1 and a.retake != "off":
    print("[重拍] 没有可用的粗转写（非 Windows 或识别失败），没做重拍检测：看切点图/听一遍，有重拍用 --drop 手动剪")
print("->", OUT / "segments.json")
