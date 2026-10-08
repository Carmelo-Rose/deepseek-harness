# 按需看画面：把视频某一段抽成一条带时间戳的胶片条。只在要拿主意的地方看，不逐帧扫全片
# 用法：python timeline_view.py <视频> <起秒> <止秒> [-n 帧数] [-o 输出.jpg] [--marks 2.33,4.2] [--no-speed]
#   例：python timeline_view.py 原素材.MOV 80 82.6 -n 9                    核对原素材某段动作的结束状态
#       python timeline_view.py out/参考剪辑_无字幕.mp4 14 16.5 --marks 14.8   看成片切点（红线）
# 看的是已建档的原素材时，胶片条下面会多一条「动作速度」曲线（来自建档缓存）：
#   曲线从低处抬起 = 手开始动（动作起点），回落到低处 = 动作做完停住（动作终点），用来定「核心」的起止
import argparse, subprocess
from pathlib import Path
from PIL import Image, ImageDraw
from common import font


def grab(video, t, w, h):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{max(t, 0):.3f}", "-i", str(video), "-frames:v", "1",
                          "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    return Image.frombytes("RGB", (w, h), raw) if len(raw) == w * h * 3 else Image.new("RGB", (w, h), (60, 0, 0))


def wrap(text, width, lines):
    """按字数硬折行（中文没有空格可断），超出行数的部分用 … 截掉"""
    rows = [text[i:i + width] for i in range(0, len(text), width)] or [""]
    return rows[:lines - 1] + [rows[lines - 1][:width - 1] + "…"] if len(rows) > lines else rows


def strip(video, times, w=180, title="", marks=(), note="", aspect=16 / 9, curve=None, labels=None):
    """一行胶片条：每帧下方标时间；marks 里的时间点（剪切点）在对应两帧之间画红线；
    curve=(速度数组, fps) 时在下方画动作速度曲线，横轴和帧的时间对齐；
    labels=每帧一条说明（和 times 等长），写在时间下面，最多 3 行"""
    h = round(w * aspect)
    top = 26 if title else 0
    band = 64 if curve is not None else 0
    per = max(w // 15, 4)
    cap = [wrap(x or "", per, 3) for x in labels] if labels else []
    lab = 18 * max((len(c) for c in cap), default=0)
    bottom = 22 + lab + band + (24 if note else 0)
    img = Image.new("RGB", (len(times) * w, top + h + bottom), (25, 25, 25))
    d = ImageDraw.Draw(img)
    small, big = font(14), font(16)
    for i, t in enumerate(times):
        img.paste(grab(video, t, w, h), (i * w, top))
        d.text((i * w + 4, top + h + 2), f"{t:.2f}s", fill=(200, 200, 200), font=small)
        for k, row in enumerate(cap[i] if cap else []):
            d.text((i * w + 4, top + h + 20 + 18 * k), row, fill=(255, 190, 120), font=small)
    for m in marks:
        for i in range(len(times) - 1):
            if times[i] < m <= times[i + 1]:
                x = (i + 1) * w
                d.rectangle([x - 2, top, x + 1, top + h], fill=(255, 40, 40))
    if curve is not None and len(times) > 1:
        sp, fps = curve
        a, b = times[0], times[-1]
        y_top, y_bot = top + h + 24 + lab, top + h + 22 + lab + band - 6
        x_of = lambda t: (t - a) / (b - a) * (len(times) - 1) * w + w / 2
        y_of = lambda v: y_bot - min(float(v), 1.0) ** 0.5 * (y_bot - y_top)  # 开根号：小幅度的手部动作也看得出起伏
        d.line([(w / 2, y_of(0.1)), (x_of(b), y_of(0.1))], fill=(70, 70, 70), width=1)  # 低于这条线≈停住
        pts = [(x_of(k / fps), y_of(sp[k])) for k in range(int(a * fps), int(b * fps) + 1) if 0 <= k < len(sp)]
        if len(pts) > 1:
            d.line(pts, fill=(110, 230, 140), width=2)
        for i in range(len(times)):
            d.line([(i * w + w / 2, y_bot - 4), (i * w + w / 2, y_bot)], fill=(160, 160, 160))
        d.text((4, y_top - 2), "动作速度", fill=(110, 230, 140), font=small)
    if title:
        d.text((4, 4), title, fill=(255, 230, 0), font=big)
    if note:
        d.text((4, top + h + 22 + lab + band), note, fill=(150, 220, 255), font=small)
    return img


def evenly(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)] if n > 1 else [a]


def stack(rows, path):
    width = max(r.width for r in rows)
    sheet = Image.new("RGB", (width, sum(r.height + 6 for r in rows)), (10, 10, 10))
    y = 0
    for r in rows:
        sheet.paste(r, (0, y))
        y += r.height + 6
    sheet.save(path, quality=88)
    return path


def aspect_of(video):
    from common import probe
    try:
        w, h = map(int, probe(video, "stream=width,height").splitlines()[0].split(","))
        rot = probe(video, "stream_side_data=rotation").strip()
        if rot.lstrip("-") in ("90", "270"):
            w, h = h, w
        return h / w
    except Exception:
        return 16 / 9


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("start", type=float)
    ap.add_argument("end", type=float)
    ap.add_argument("-n", type=int, default=8)
    ap.add_argument("-o", default=None)
    ap.add_argument("--marks", default="")
    ap.add_argument("--no-speed", action="store_true", help="不画动作速度曲线")
    a = ap.parse_args()
    marks = [float(x) for x in a.marks.split(",") if x]
    out = Path(a.o or f"timeline_{a.start:.1f}-{a.end:.1f}.jpg")
    from common import load_speed
    curve = None if a.no_speed else load_speed(a.video)
    strip(a.video, evenly(a.start, a.end, a.n), title=f"{Path(a.video).name}  {a.start:.2f}–{a.end:.2f}s",
          marks=marks, aspect=aspect_of(a.video), curve=curve).save(out, quality=88)
    print(out)
