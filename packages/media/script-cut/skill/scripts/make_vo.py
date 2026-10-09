# 量尺子：用 TTS 把文案整段读一遍（语气连贯），按句切开、句间插停顿，得到每句在成片里占多长
# 配音在这一步只当尺子，不进交付物；后面二次剪辑会换成正式配音
# 用法：python make_vo.py [任务目录]
#   edl.voice.gap = 句间默认停顿秒数；beat.pause_after 可单独加长某句后的停顿
#   产出 out/vo_raw.mp3（整段原声）、out/vo.mp3（插了停顿）、
#        out/vo_timing.json（每句起止 t0/t1、帧对齐的 duration，以及每个字在成片里开口的时间 chars，用来对齐关键词）
import asyncio, json, subprocess
import edge_tts
from common import job_dir, load_edl, norm, duration, speed_range, frame_seconds

JOB = job_dir()
OUT = JOB / "out"
edl = load_edl(JOB)


async def main():
    text = "".join(b["text"] for b in edl["beats"])
    assert norm(text) == norm(edl["script"]), "beats 拼起来和文案不一致"
    v = edl["voice"]
    words = []
    tts = edge_tts.Communicate(text, v["name"], rate=v["rate"], boundary="WordBoundary")
    with open(OUT / "vo_raw.mp3", "wb") as f:
        async for c in tts.stream():
            if c["type"] == "audio":
                f.write(c["data"])
            elif c["type"] == "WordBoundary":
                words.append({"w": c["text"], "s": c["offset"] / 1e7, "e": (c["offset"] + c["duration"]) / 1e7})
    raw_dur = duration(OUT / "vo_raw.mp3")
    # 给每个词标上它在文案里的字符位置，再按句子切
    pos = 0
    for w in words:
        w["c0"] = pos
        pos += len(norm(w["w"]))
        w["c1"] = pos
    assert pos == len(norm(text)), "TTS 读出来的字和文案对不上"
    # 每个字的开口时间：词内按字数均分
    char_raw = [w["s"] + (w["e"] - w["s"]) * j / (w["c1"] - w["c0"]) for w in words for j in range(w["c1"] - w["c0"])]
    starts, ends, pos = [], [], 0
    for b in edl["beats"]:
        starts.append(next(w["s"] for w in words if w["c0"] <= pos < w["c1"]))
        pos += len(norm(b["text"]))
        ends.append(max(w["e"] for w in words if w["c0"] < pos))
    # 切点取上一句说完和下一句开口的中间，避免切掉字头字尾
    cuts = [0.0] + [(ends[i] + starts[i + 1]) / 2 for i in range(len(starts) - 1)] + [raw_dur]
    pauses = [b.get("pause_after", v.get("gap", 0)) for b in edl["beats"]]
    pauses[-1] = 0
    timing, parts, t, p0 = [], [], 0.0, 0
    for i, b in enumerate(edl["beats"]):
        seg = cuts[i + 1] - cuts[i]
        parts.append((cuts[i], seg, pauses[i]))
        n = len(norm(b["text"]))
        timing.append({"id": b["id"], "t0": round(t, 3), "t1": round(t + seg + pauses[i], 3),
                       "speech_end": round(t + ends[i] - cuts[i], 3),
                       "chars": [round(t + char_raw[k] - cuts[i], 3) for k in range(p0, p0 + n)]})
        t += seg + pauses[i]
        p0 += n
    fc, labels = [], []
    for i, (a, seg, pz) in enumerate(parts):
        fc.append(f"[0:a]atrim={a:.3f}:{a + seg:.3f},asetpts=PTS-STARTPTS,apad=pad_dur={pz:.3f}[a{i}]")
        labels.append(f"[a{i}]")
    fc.append("".join(labels) + f"concat=n={len(parts)}:v=0:a=1[out]")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(OUT / "vo_raw.mp3"), "-filter_complex", ";".join(fc),
                    "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "192k", str(OUT / "vo.mp3")], check=True)
    # vo.mp3 容器时长常因 mp3 编码填充偏长；成片按帧取整，自检以帧网格为准（与 render_cut 一致）
    dur = frame_seconds(timing[-1]["t1"])
    (OUT / "vo_timing.json").write_text(json.dumps({"duration": dur, "beats": timing, "words": words},
                                                   ensure_ascii=False, indent=1), encoding="utf-8")
    lo, hi = speed_range(edl)
    base = float(edl.get("base_speed") or 1.0)
    print("每句时长，以及原素材该截多长（基准 %.2f 倍，变速限 %.2f–%.2f 倍）：" % (base, lo, hi))
    for tm, b in zip(timing, edl["beats"]):
        need = frame_seconds(tm["t1"]) - frame_seconds(tm["t0"])
        print(f"  #{b['id']:>2} {tm['t0']:6.2f}-{tm['t1']:6.2f}s 时长 {need:.2f}s → 截 {need * lo:.2f}–{need * hi:.2f}s"
              f"（理想 {need * base:.2f}s）  {b['text']}")
    print("total", round(dur, 2), "s")


asyncio.run(main())
