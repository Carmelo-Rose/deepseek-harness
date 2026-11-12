# 自动对齐关键词（render_cut.py 开头自动调用，也可单独跑看方案）：不渲染，按 render_cut 的同一套公式算
# 每个 keys 关键词在成片里到位的时刻；和配音开口差超过 KEY_TOLERANCE 的句子，在不越界的前提下调三个旋钮：
#   1. 平移 src 起止：不切动作核心、keys 到位时刻仍在截取范围里、不出原片、不多占其他句已用的素材，每端最多带进/让出 ALIGN_REACH 秒
#   2. 借相邻切点 extend：±EXTEND_MAX 内，相邻句画面不短于 0.2s、倍速仍在范围里（相邻句的 src 不动，所以它的核心不会被切）
#   3. 倍速：由上面两项决定，始终留在 speed_range(edl)（基准倍速 × SPEED_MIN–SPEED_MAX）
# 目标：先消灭 >KEY_MUST_FIX 的，再压低超出 KEY_TOLERANCE 的部分；同样效果下改得越少越好（往外带新画面比收窄更不划算）。只碰有偏差的句子和它两侧的切点
# 节奏：倍速偏离全片基准（base_speed）也计代价，免得为了压一点小偏差把某句拉得飞快、相邻句变慢，全片忽快忽慢
# 解不了的留给模型（selfcheck.md 里列拆句/换段选项）。结果写 out/align.json；有改动时覆盖 edl.json
# 用法：python align_keys.py [任务目录] [--dry-run]
import json, sys
import numpy as np
from common import (job_dir, load_edl, save_json, source_path, duration, keyword_time,
                    FPS, SPEED_MIN, SPEED_MAX, EXTEND_MAX, KEY_TOLERANCE, KEY_MUST_FIX, speed_range)

ALIGN_REACH = 0.8      # src 每端最多挪多少秒（带进原来没选的画面或让出已选的画面）
TARGET = KEY_TOLERANCE - 0.05  # 留 0.05s 余量，免得取整后又超线
SPEED_LO, SPEED_HI = SPEED_MIN + 0.003, SPEED_MAX - 0.003  # 报告里倍速取三位小数，留余量免得自检判越界
MIN_OUT = 6 / FPS      # 每句画面至少 0.2 秒（和 render_cut 一致）
RHYTHM_FREE = 0.05     # 倍速偏离基准 5% 以内不计代价
RHYTHM_W = 30          # 超出部分按 |ln(倍速/基准)| 计价：偏 17% ≈ 3.3，约等于一个 0.5s 偏差；>0.7s 的硬伤仍然优先修
STEP = 1 / FPS


def grid(lo, hi, anchor):
    """以 anchor 为基准、一帧为步长、落在 [lo, hi] 里的取值（anchor 自己在范围内时必含）"""
    if lo > hi + 1e-9:
        return np.array([])
    k0, k1 = int(np.ceil((lo - anchor) / STEP - 1e-6)), int(np.floor((hi - anchor) / STEP + 1e-6))
    return np.round(anchor + np.arange(k0, k1 + 1) * STEP, 3)


class Plan:
    """剪辑表的可调部分：每句 src、每个切点 extend；out/倍速/关键词偏差全部按 render_cut 的公式算"""

    def __init__(self, edl, vo, src_dur):
        self.beats, self.t = edl["beats"], vo["beats"]
        self.n, self.dur = len(self.beats), src_dur
        self.base = float(edl.get("base_speed") or 1.0)
        self.src = [list(map(float, b["src"])) for b in self.beats]
        self.ext = [float(b.get("extend") or 0) for b in self.beats]
        self.keys = []  # 每句 [(词, 原片到位秒, 配音开口秒)]
        for b, t in zip(self.beats, self.t):
            ks = []
            for word, at in b.get("keys") or []:
                v = keyword_time(t, b["text"], word)
                if v is not None:
                    ks.append((word, float(at), v))
            self.keys.append(ks)

    def frames(self, i, ext_prev, ext_next):
        f0 = np.round((self.t[i]["t0"] + ext_prev) * FPS)
        f1 = np.round((self.t[i]["t1"] + ext_next) * FPS)
        return f0, f1

    def ext_prev(self, i):
        return self.ext[i - 1] if i else 0.0

    def deltas(self, i, s=None, e=None, ext_prev=None, ext_next=None):
        """第 i 句各关键词的偏差（正=画面晚）；参数可以是 numpy 数组，按广播算"""
        s = self.src[i][0] if s is None else s
        e = self.src[i][1] if e is None else e
        f0, f1 = self.frames(i, self.ext_prev(i) if ext_prev is None else ext_prev, self.ext[i] if ext_next is None else ext_next)
        out0, length = f0 / FPS, (f1 - f0) / FPS
        speed = (e - s) / length
        return [(out0 + (at - s) / speed - v) for _, at, v in self.keys[i]], speed, length

    def valid(self, speed, length):
        return (speed >= SPEED_LO) & (speed <= SPEED_HI) & (length >= MIN_OUT)

    def bounds(self, i):
        """第 i 句 src 起止能挪到哪：核心和 keys 必须在里面；不出原片；不多占其他句的素材"""
        b, (s0, e0) = self.beats[i], self.src[i]
        core = b.get("core") or [s0, e0]
        ats = [at for _, at, _ in self.keys[i]]
        s_hi, e_lo = min([core[0], *ats]), max([core[1], *ats])
        s_lo, e_hi = max(0.0, s0 - ALIGN_REACH), min(self.dur, e0 + ALIGN_REACH)
        s_hi, e_lo = min(s_hi, s0 + ALIGN_REACH), max(e_lo, e0 - ALIGN_REACH)
        mid = (core[0] + core[1]) / 2
        for j, (a, z) in enumerate(self.src):
            if j == i:
                continue
            if (a + z) / 2 <= mid:   # 在原片里位于这句前面：起点不能比现在更深地压进去
                s_lo = max(s_lo, min(z, s0))
            else:                    # 在后面：终点不能比现在更深地压进去
                e_hi = min(e_hi, max(a, e0))
        return s_lo, s_hi, e_lo, e_hi

    def cost(self, ds, wild, speed=None):
        """偏差代价：先数 >KEY_MUST_FIX 的，再看超出 KEY_TOLERANCE 的量；wild=改动量（秒）；speed 给了就加节奏代价"""
        c = wild * 0.5
        if speed is not None:
            c = c + RHYTHM_W * np.maximum(np.abs(np.log(speed / self.base)) - RHYTHM_FREE, 0)
        for d in ds:
            a = np.abs(d)
            c = c + 100 * np.maximum(a - TARGET, 0) + 5 * (a > KEY_MUST_FIX) + 2 * (a > KEY_TOLERANCE)
        return c

    def far(self, i):
        return any(abs(d) > KEY_TOLERANCE for d in self.deltas(i)[0])


def moved(s, e, os_, oe):
    """src 改动量：在原选段里收窄算 1 倍，往外带进原来没选的画面算 2 倍（可能带进不相干的动作）"""
    grow = np.maximum(os_ - s, 0) + np.maximum(e - oe, 0)
    return np.abs(s - os_) + np.abs(e - oe) + grow


def side_cost(plan, j, ext_vals, prev_side, orig):
    """相邻句 j 的 src 不动，只是 i 那侧的切点换成 ext_vals：返回 (每个取值的代价, 是否可行)"""
    if prev_side:   # j 在 i 前面：ext_vals 是 j 的结束切点
        ds, speed, length = plan.deltas(j, ext_next=ext_vals)
    else:           # j 在 i 后面：ext_vals 是 j 的开始切点
        ds, speed, length = plan.deltas(j, ext_prev=ext_vals)
    ok = plan.valid(speed, length) | (np.abs(ext_vals - orig) < 1e-6)
    return np.broadcast_to(plan.cost(ds, 0, speed), ext_vals.shape), ok


def solve(plan, i, orig):
    """在第 i 句的 src 起止和两侧切点上搜一遍，返回 (新代价, 旧代价, 新取值) 或 None"""
    s0, e0 = plan.src[i]
    s_lo, s_hi, e_lo, e_hi = plan.bounds(i)
    S, E = grid(s_lo, s_hi, s0), grid(e_lo, e_hi, e0)
    if not len(S) or not len(E):
        return None
    first, last = i == 0, i == plan.n - 1
    P = np.array([0.0]) if first else grid(-EXTEND_MAX, EXTEND_MAX, plan.ext[i - 1])
    N = np.array([0.0]) if last else grid(-EXTEND_MAX, EXTEND_MAX, plan.ext[i])
    pc, pok = (np.zeros(1), np.ones(1, bool)) if first else side_cost(plan, i - 1, P, True, plan.ext[i - 1])
    nc, nok = (np.zeros(1), np.ones(1, bool)) if last else side_cost(plan, i + 1, N, False, plan.ext[i])
    os_, oe, op, on = orig
    Sg, Eg = np.meshgrid(S, E, indexing="ij")
    base_wild = moved(Sg, Eg, os_, oe)
    best = None
    for a, p in enumerate(P):
        if not pok[a]:
            continue
        for c, q in enumerate(N):
            if not nok[c]:
                continue
            ds, speed, length = plan.deltas(i, Sg, Eg, p, q)
            wild = base_wild + (0 if first else abs(p - op)) + (0 if last else abs(q - on))
            tot = plan.cost(ds, wild, speed) + pc[a] + nc[c]
            tot = np.where(plan.valid(speed, length), tot, np.inf)
            k = np.unravel_index(np.argmin(tot), tot.shape)
            if best is None or tot[k] < best[0] - 1e-9:
                best = (float(tot[k]), float(Sg[k]), float(Eg[k]), float(p), float(q))
    # 现状的代价（同样的口径），比它小才采用
    ds, speed, length = plan.deltas(i)
    cur_wild = moved(s0, e0, os_, oe) + (0 if first else abs(plan.ext[i - 1] - op)) + (0 if last else abs(plan.ext[i] - on))
    cur = float(plan.cost(ds, cur_wild, speed))
    if not first:
        d, sp, _ = plan.deltas(i - 1)
        cur += float(plan.cost(d, 0, sp))
    if not last:
        d, sp, _ = plan.deltas(i + 1)
        cur += float(plan.cost(d, 0, sp))
    return best, cur


def hints(plan, i):
    """解不了时：哪些边界顶住了（给模型判断是拆句还是换段）"""
    out, (s, e) = [], plan.src[i]
    s_lo, s_hi, e_lo, e_hi = plan.bounds(i)
    ds, speed, _ = plan.deltas(i)
    late = sum(ds) > 0
    b = plan.beats[i]
    if late:
        if s >= s_hi - STEP:
            out.append(f"src 起点已到 {s_hi:.2f}s，再往后会切掉动作核心开头或关键动作")
        if e >= e_hi - STEP:
            out.append(f"src 终点已到 {e_hi:.2f}s，再往后会{'用到别句的素材' if e_hi < plan.dur - STEP and e_hi < e + ALIGN_REACH - STEP else '超出可挪范围'}")
    else:
        if e <= e_lo + STEP:
            out.append(f"src 终点已到 {e_lo:.2f}s，再往前会切掉动作核心结尾或关键动作")
        if s <= s_lo + STEP:
            out.append(f"src 起点已到 {s_lo:.2f}s，再往前会{'用到别句的素材' if s_lo > STEP and s_lo > s - ALIGN_REACH + STEP else '超出可挪范围'}")
    if speed >= SPEED_HI - 0.01 or speed <= SPEED_LO + 0.01:
        out.append(f"倍速已到 {float(speed):.2f}")
    if len(plan.keys[i]) > 1 and max(ds) - min(ds) > 2 * KEY_TOLERANCE:
        out.append("这句几个关键词之间的距离和配音对不上，整体挪顾此失彼")
    return out or ["相邻句的倍速或画面长度不允许再借切点"]


def align(edl, vo, src_dur, passes=3):
    """返回 (新剪辑表, 记录)；edl 不完整时原样返回，交给 render_cut 报错"""
    global SPEED_LO, SPEED_HI
    lo, hi = speed_range(edl)
    SPEED_LO, SPEED_HI = lo + 0.003, hi - 0.003
    beats = edl.get("beats") or []
    if not beats or any(not b.get("src") or len(b["src"]) != 2 for b in beats) or [b["id"] for b in beats] != [t["id"] for t in vo["beats"]]:
        return edl, None
    plan = Plan(edl, vo, src_dur)
    before = [(i, w, float(d)) for i in range(plan.n) for (w, _, _), d in zip(plan.keys[i], plan.deltas(i)[0])]
    orig_src = [list(s) for s in plan.src]
    orig_ext = list(plan.ext)
    for _ in range(passes):
        moved = False
        for i in range(plan.n):
            if not plan.far(i) or not plan.valid(*plan.deltas(i)[1:]):
                continue
            orig = (*orig_src[i], orig_ext[i - 1] if i else 0.0, orig_ext[i])
            res = solve(plan, i, orig)
            if res is None or res[0] is None or not res[0][0] < res[1] - 1e-6:  # 没有可行解或不比现状好
                continue
            _, s, e, p, q = res[0]
            plan.src[i] = [s, e]
            if i:
                plan.ext[i - 1] = p
            if i < plan.n - 1:
                plan.ext[i] = q
            moved = True
        if not moved:
            break
    after = [(i, w, float(d)) for i in range(plan.n) for (w, _, _), d in zip(plan.keys[i], plan.deltas(i)[0])]
    changes, new = [], json.loads(json.dumps(edl))
    for i, b in enumerate(new["beats"]):
        src = [round(x, 3) for x in plan.src[i]]
        ext = round(plan.ext[i], 3)
        if any(abs(a - z) > 1e-6 for a, z in zip(src, orig_src[i])):
            changes.append({"beat": b["id"], "field": "src", "from": orig_src[i], "to": src})
            b["src"] = src
        if abs(ext - orig_ext[i]) > 1e-6:
            changes.append({"beat": b["id"], "field": "extend", "from": orig_ext[i], "to": ext})
            if ext:
                b["extend"] = ext
            else:
                b.pop("extend", None)
    ids = [b["id"] for b in beats]
    fmt = lambda rows: [{"beat": ids[i], "word": w, "delta": round(d, 2)} for i, w, d in rows if abs(d) > KEY_TOLERANCE]
    unresolved = [{"beat": ids[i], "word": w, "delta": round(d, 2), "must": abs(d) > KEY_MUST_FIX, "limits": hints(plan, i),
                   "options": options(beats[i], w)}
                  for i, w, d in after if abs(d) > KEY_TOLERANCE]
    return new, {"changes": changes, "before": fmt(before), "after": fmt(after), "unresolved": unresolved}


def options(b, word):
    """留给模型的选项：拆句（让关键词单独成一个镜头）、换段（edl 里写过的备选）"""
    opts = []
    text = b["text"]
    k = text.find(word)
    if k > 0:
        opts.append(f"拆句：在「{text[:k]}」和「{text[k:]}」之间拆成两个镜头（前一句 pause_after: 0），后半句单独选到位的那段")
    for alt in b.get("alt") or []:
        if len(alt) >= 2:
            opts.append(f"换段：备选 {alt[0]}–{alt[1]}s" + (f"（{alt[2]}）" if len(alt) > 2 and alt[2] else ""))
    opts.append("都不行时在复核结论里写「#%d 不修：原因」" % b["id"])
    return opts


def run_job(job, dry_run=False):
    out = job / "out"
    vo = json.loads((out / "vo_timing.json").read_text(encoding="utf-8"))
    edl = load_edl(job)
    new, log = align(edl, vo, duration(source_path(job, edl)))
    if log is None:
        return edl
    if not dry_run:
        save_json(out / "align.json", log)
        if log["changes"]:
            save_json(job / "edl.json", new)
    for c in log["changes"]:
        print(f"[对齐] #{c['beat']} {c['field']} {c['from']} -> {c['to']}")
    for u in log["unresolved"]:
        print(f"[对齐] #{u['beat']}「{u['word']}」仍差 {u['delta']:+.2f}s：{'；'.join(u['limits'])}")
    return new


if __name__ == "__main__":
    run_job(job_dir(), "--dry-run" in sys.argv)
