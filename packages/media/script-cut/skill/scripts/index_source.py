# 原素材建档第一步（每条原素材只跑一次）：切成「动作单元」+ 出动作目录图，供 agent 看图写场记
# 做法：按「动作之间的停顿」切段 —— 有 torch 时用人体关键点（手腕/手肘移动速度的低谷），
#       没有 torch 或加 --no-pose 时退回画面运动量（帧差）的低谷，精度略差但不需要 GPU/深度学习依赖
# 用法：python index_source.py <原素材> [--out 目录] [--no-pose]
#   默认输出到 <原素材所在目录>/<文件名>.index/：units.json、动作目录_N.jpg、pose.npz/motion.npz（缓存）
import argparse, json, subprocess, time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import uniform_filter1d
from scipy.signal import find_peaks
from common import font, arm_speed, index_dir

FPS, PW, PH = 10, 360, 640   # 分析用的采样率和分辨率
MIN_UNIT = 0.6               # 短于这个秒数的单元并入前一个


def frames(path, w, h, gray=False):
    fmt, ch = ("gray", 1) if gray else ("rgb24", 3)
    proc = subprocess.Popen(["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"fps={FPS},scale={w}:{h}",
                             "-f", "rawvideo", "-pix_fmt", fmt, "-"], stdout=subprocess.PIPE)
    size = w * h * ch
    while True:
        buf = proc.stdout.read(size)
        if len(buf) < size:
            break
        yield np.frombuffer(buf, np.uint8).reshape(h, w, ch) if ch > 1 else np.frombuffer(buf, np.uint8).reshape(h, w)


def pose_speed(path):
    import torch
    from torchvision.models.detection import keypointrcnn_resnet50_fpn, KeypointRCNN_ResNet50_FPN_Weights
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model = keypointrcnn_resnet50_fpn(weights=KeypointRCNN_ResNet50_FPN_Weights.DEFAULT).eval().to(dev)
    kps, batch = [], []

    def flush():
        if not batch:
            return
        with torch.no_grad():
            res = model([torch.from_numpy(b.copy()).permute(2, 0, 1).float().div(255).to(dev) for b in batch])
        for r in res:
            if len(r["scores"]) == 0:
                kps.append(np.full((17, 3), np.nan))
                continue
            area = (r["boxes"][:, 2] - r["boxes"][:, 0]) * (r["boxes"][:, 3] - r["boxes"][:, 1])
            i = int(torch.argmax(r["scores"] * area))      # 画面里最大、最可信的那个人
            k = r["keypoints"][i].cpu().numpy()
            kps.append(np.concatenate([k[:, :2], r["keypoints_scores"][i].cpu().numpy()[:, None]], 1))
        batch.clear()

    for f in frames(path, PW, PH):
        batch.append(f)
        if len(batch) == 8:
            flush()
    flush()
    kps = np.array(kps)
    return arm_speed(kps), kps


def motion_speed(path):
    prev, sp = None, []
    for f in frames(path, 90, 160, gray=True):
        f = f.astype(np.float32)
        sp.append(0.0 if prev is None else float(np.abs(f - prev).mean()))
        prev = f
    return np.array(sp)


def split_units(speed, prominence):
    speed = uniform_filter1d(speed, 5)
    pauses, _ = find_peaks(-speed, distance=8, prominence=prominence)
    bounds = [0] + [int(p) for p in pauses] + [len(speed)]
    units = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        if (b - a) / FPS < MIN_UNIT and units:
            units[-1]["e"] = b / FPS
            continue
        units.append({"s": a / FPS, "e": b / FPS})
    for i, u in enumerate(units):
        u["id"] = f"A{i + 1:02d}"
        u["dur"] = round(u["e"] - u["s"], 1)
    return units


def render_sheets(src, units, out):
    w, h, cols, rows_per_sheet = 96, 170, 5, 6
    f = font(13)

    def grab(t):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(src), "-frames:v", "1",
                              "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                             capture_output=True).stdout
        return Image.frombytes("RGB", (w, h), raw) if len(raw) == w * h * 3 else Image.new("RGB", (w, h))

    cw, ch = 3 * w + 10, h + 22
    per_sheet = cols * rows_per_sheet
    names = []
    for k in range(0, len(units), per_sheet):
        chunk = units[k:k + per_sheet]
        img = Image.new("RGB", (cols * cw, ((len(chunk) + cols - 1) // cols) * ch), (25, 25, 25))
        d = ImageDraw.Draw(img)
        for j, u in enumerate(chunk):
            x, y = (j % cols) * cw, (j // cols) * ch
            for q, frac in enumerate((0.1, 0.5, 0.9)):
                img.paste(grab(u["s"] + frac * (u["e"] - u["s"])), (x + q * w, y + 20))
            d.text((x + 2, y + 1), f"{u['id']}  {u['s']:.1f}-{u['e']:.1f}s ({u['dur']}s)", fill=(255, 230, 0), font=f)
        name = out / f"动作目录_{k // per_sheet + 1}.jpg"
        img.save(name, quality=86)
        names.append(name)
    return names


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("--out", default=None)
    ap.add_argument("--no-pose", action="store_true", help="不用人体关键点，改用画面运动量切段")
    a = ap.parse_args()
    src = Path(a.source).resolve()
    out = Path(a.out) if a.out else index_dir(src)
    out.mkdir(parents=True, exist_ok=True)

    use_pose = not a.no_pose
    if use_pose:
        try:
            import torch, torchvision  # noqa: F401
        except ImportError:
            print("没装 torch/torchvision，改用画面运动量切段（--no-pose）")
            use_pose = False
    t0 = time.time()
    if use_pose:
        cache = out / "pose.npz"
        if cache.exists():                    # 姿态检测较慢（145 秒素材在 RTX 3050 上约 4 分钟），算过就复用
            speed = arm_speed(np.load(cache)["kps"])
        else:
            speed, kps = pose_speed(src)
            np.savez(cache, kps=kps, fps=FPS)
        units = split_units(speed, prominence=0.04)
        method = "pose"
    else:
        cache = out / "motion.npz"
        speed = np.load(cache)["speed"] if cache.exists() else motion_speed(src)
        np.savez(cache, speed=speed, fps=FPS)
        units = split_units(speed / (np.percentile(speed, 95) + 1e-6), prominence=0.08)
        method = "motion"
    json_out = {"source": str(src), "method": method, "fps": FPS, "units": units}
    (out / "units.json").write_text(json.dumps(json_out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(units)} 个动作单元（{method}，{time.time() - t0:.0f}s）")
    for n in render_sheets(src, units, out):
        print(n)
