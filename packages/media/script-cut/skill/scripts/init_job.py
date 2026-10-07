# 新建一个剪辑任务目录：生成 edl.json 骨架，文案按标点切成句（beats），每句的选段字段留空给 agent 填
# 用法：python init_job.py <任务目录> --source <原素材> --script "<文案>" [--shotlog <场记.md>]
#       [--state 主推帽="米白加大版棒球帽" --state 对照帽="红色普通棒球帽"]
# 切句规则：按 ，。？！； 切开。几个短分句其实是一个连贯动作时（如「颧骨高，咬肌大，真的不好看。」），agent 再手动合并；
#   反过来一句里有几个独立动作时也可以再拆，拆开的分句之间写 pause_after: 0，配音节奏不变
import argparse, re, sys
from pathlib import Path
from common import save_json, norm

ap = argparse.ArgumentParser()
ap.add_argument("job")
ap.add_argument("--source", required=True)
ap.add_argument("--script", required=True)
ap.add_argument("--shotlog", default=None, help="场记路径，默认 <原素材所在目录>/<文件名>.index/场记.md")
ap.add_argument("--state", action="append", default=[], help="道具/人物状态的名字和说明，可多次：名字=说明")
a = ap.parse_args()

job = Path(a.job).resolve()
if (job / "edl.json").exists():
    sys.exit(f"{job / 'edl.json'} 已存在，不覆盖")
job.mkdir(parents=True, exist_ok=True)
src = Path(a.source).resolve()
if not src.exists():
    sys.exit(f"找不到原素材 {src}")
shotlog = Path(a.shotlog).resolve() if a.shotlog else src.parent / f"{src.stem}.index" / "场记.md"

parts = [p for p in re.findall(r"[^，。？！；,.?!;]+[，。？！；,.?!;]*", a.script.strip()) if norm(p)]
assert norm("".join(parts)) == norm(a.script)
states = dict(s.split("=", 1) for s in a.state)
states.setdefault("手持", "道具拿在手里、没戴/没穿在身上")

edl = {
    "source": str(src),
    "shotlog": str(shotlog),
    "script": a.script.strip(),
    "states": states,
    "free_states": ["手持", "无"],
    "voice": {"engine": "edge-tts", "name": "zh-CN-XiaoxiaoNeural", "rate": "+0%", "gap": 0.25},
    "beats": [{"id": i + 1, "text": t, "state": "", "state_after": "", "src": None, "core": None,
               "action": "", "support": "", "gap": "", "keys": [], "reason": "", "alt": []} for i, t in enumerate(parts)],
}
save_json(job / "edl.json", edl)
print(f"-> {job / 'edl.json'}（{len(parts)} 句）")
for b in edl["beats"]:
    print(f"  #{b['id']:>2} {b['text']}")
if not shotlog.exists():
    print(f"注意：场记还不存在（{shotlog}），先跑 index_source.py 再写场记")
