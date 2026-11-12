# 各脚本共用：任务目录、剪辑表读写、ffmpeg/ffprobe、中文字体
import json, os, re, subprocess, sys
from pathlib import Path

FPS = 30                       # 参考剪辑统一帧率
SPEED_MIN, SPEED_MAX = 0.8, 1.25  # 相对全片基准倍速的微调范围：只微调，不靠大幅快慢放凑时长
FREE_STATES_DEFAULT = ["手持", "无"]  # 道具不在身上的状态：下一句可以从这里切到任何状态
SUPPORT_LEVELS = ("清楚", "示意", "弱")  # 画面对文案的支撑程度：清楚=看得见文案说的事；示意=相关部位/手势；弱=只是沾边
EXTEND_MAX = 0.8               # 切点最多离开句子边界多少秒（extend）
KEY_TOLERANCE = 0.4            # 动作关键到位和关键词开口最多差多少秒
KEY_MUST_FIX = 0.7             # 超过这么多秒算「对不上口」：发布前必须修，或在复核结论里逐句写「#N 不修：原因」

if hasattr(sys.stdout, "reconfigure"):  # Windows 控制台默认 GBK，统一成 UTF-8 免得中文乱码
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

norm = lambda s: re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]", "", s)


def frame_seconds(t):
    """把秒数取整到 FPS 帧网格；与 render_cut 成片起止同一套算法。"""
    return round(t * FPS) / FPS


def job_dir(argv_index=1):
    """任务目录：命令行第 N 个参数，省略时用当前目录；里面放 edl.json 和 out/"""
    d = Path(sys.argv[argv_index] if len(sys.argv) > argv_index else ".").resolve()
    if not (d / "edl.json").exists():
        sys.exit(f"找不到 {d / 'edl.json'}：先用 init_job.py 建任务目录")
    (d / "out").mkdir(exist_ok=True)
    return d


def load_edl(job):
    return json.loads((job / "edl.json").read_text(encoding="utf-8"))


def speed_range(edl):
    """这条剪辑允许的倍速区间 = 全片基准倍速 base_speed（默认 1）× SPEED_MIN–SPEED_MAX。
    真人试戴素材常拍得慢，剪辑师会整体提速（如 1.5 倍），每句再在基准附近微调"""
    base = float(edl.get("base_speed") or 1.0)
    return round(base * SPEED_MIN, 3), round(base * SPEED_MAX, 3)


def save_json(path, data):
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def source_path(job, edl):
    """edl.source 可以是绝对路径，也可以是相对任务目录的路径"""
    p = Path(edl["source"])
    return p if p.is_absolute() else (job / p).resolve()


def index_dir(src):
    """原素材的建档目录：<素材所在目录>/<文件名>.index/（场记、动作目录图、姿态缓存、审片代理都放这）"""
    return Path(src).parent / f"{Path(src).stem}.index"


def arm_speed(kps):
    """人体关键点（N×17×3）→ 每帧手臂移动速度。以两肩中点为原点、肩宽为单位，消除人离镜头远近的影响"""
    import numpy as np
    ls, rs = kps[:, 5, :2], kps[:, 6, :2]
    center, scale = (ls + rs) / 2, np.linalg.norm(ls - rs, axis=1)[:, None] + 1e-6
    arms = np.nan_to_num(np.concatenate([(kps[:, j, :2] - center) / scale for j in (7, 8, 9, 10)], 1))
    return np.r_[0, np.linalg.norm(np.diff(arms, axis=0), axis=1)]


def load_speed(src):
    """读建档缓存里的动作速度曲线：返回 (每帧速度归一到 0–1, 采样 fps)；没建过档返回 None"""
    import numpy as np
    d = index_dir(src)
    if (d / "pose.npz").exists():
        z = np.load(d / "pose.npz")
        sp, fps = arm_speed(z["kps"]), float(z["fps"]) if "fps" in z else 10.0
    elif (d / "motion.npz").exists():
        z = np.load(d / "motion.npz")
        sp, fps = z["speed"], float(z["fps"]) if "fps" in z else 10.0
    else:
        return None
    from scipy.ndimage import uniform_filter1d
    sp = uniform_filter1d(sp.astype(float), 3)
    return sp / (np.percentile(sp, 98) + 1e-6), fps


def keyword_time(vo_beat, text, key):
    """关键词在成片里开口的时间：用 make_vo 存的每字时间（vo_timing.json 的 beats[i].chars）"""
    i = norm(text).find(norm(key))
    chars = vo_beat.get("chars") or []
    return chars[i] if 0 <= i < len(chars) else None


def run(cmd, **kw):
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    if p.returncode:
        raise RuntimeError(f"{cmd[0]} 失败：\n{p.stderr[-2000:]}")
    return p


def probe(path, entries="format=duration"):
    return subprocess.run(["ffprobe", "-v", "error", "-show_entries", entries, "-of", "csv=p=0", str(path)],
                          capture_output=True, text=True).stdout.strip()


def duration(path):
    return float(probe(path))


def display_size(path):
    """画面实际显示的宽高（手机竖拍的 MOV 常带旋转元数据，ffmpeg 解码时会自动转正）"""
    w, h = map(int, probe(path, "stream=width,height").splitlines()[0].split(",")[:2])
    rot = probe(path, "stream_side_data=rotation").strip().splitlines()
    if rot and rot[0].lstrip("-") in ("90", "270"):
        w, h = h, w
    return w - w % 2, h - h % 2


def font_family():
    """审片字幕（ASS）用的字体名，找不到时 libass 会自动回退"""
    return "Microsoft YaHei" if sys.platform == "win32" else ("PingFang SC" if sys.platform == "darwin" else "Noto Sans CJK SC")


def font_path():
    """中文字体：环境变量 SCRIPT_CUT_FONT 优先，否则按系统找常见字体"""
    cands = [os.environ.get("SCRIPT_CUT_FONT", ""),
             "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf",
             "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc",
             "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
             "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
             "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"]
    for c in cands:
        if c and Path(c).exists():
            return c
    return None


def font(size):
    from PIL import ImageFont
    f = font_path()
    return ImageFont.truetype(f, size) if f else ImageFont.load_default()


def state_start(state):
    return state.split("→")[0].strip()


def state_end(state):
    return state.split("→")[-1].strip()
