"""Pause-trimmer CLI JSON and variant metadata without speech-engine or codec dependencies."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "skill" / "scripts"
sys.path.insert(0, str(SCRIPTS))
SOURCE = (SCRIPTS / "trim_pauses.py").read_text(encoding="utf-8")
PREFIX, MAIN = SOURCE.split("ap = argparse.ArgumentParser", 1)
MAIN = "ap = argparse.ArgumentParser" + MAIN


class TrimPausesTests(unittest.TestCase):
    def calculator(self, chunks, transcript):
        scope = {"__name__": "trim_pauses_test"}
        exec(compile(PREFIX, str(SCRIPTS / "trim_pauses.py"), "exec"), scope)
        scope["duration"] = lambda _: 10.0
        scope["probe"] = lambda *_: "audio"
        scope["src_fps"] = lambda: 30
        scope["silences"] = lambda *_: []
        scope["speech_chunks"] = lambda *_: chunks
        scope["transcribe"] = lambda _: transcript
        scope["render"] = lambda _segments, output, _tmp: output.write_bytes(b"video")
        scope["strip"] = lambda *_args, **_kwargs: object()
        scope["stack"] = lambda _rows, output: output.write_bytes(b"cut-point image")
        scope["aspect_of"] = lambda _: 1
        return scope

    def run_cli(self, scope, *options):
        with tempfile.TemporaryDirectory(prefix="trim-pauses-test-") as temporary:
            root = Path(temporary)
            source = root / "source.mp4"
            source.write_bytes(b"source")
            output = io.StringIO()
            with patch.object(sys, "argv", ["trim_pauses.py", str(source), str(root / "candidate"), *options]), contextlib.redirect_stdout(output):
                try:
                    exec(compile(MAIN, str(SCRIPTS / "trim_pauses.py"), "exec"), scope)
                except SystemExit as error:
                    self.assertEqual(error.code, 0)
            metadata = root / "candidate" / "out" / "segments.json"
            return output.getvalue(), json.loads(metadata.read_text(encoding="utf-8")) if metadata.exists() else None

    def test_probe_json_has_only_one_document_and_selects_known_speech(self):
        script = "演员正在介绍这款帽子的使用方法"
        text, metadata = self.run_cli(self.calculator([[1, 8]], [script]), "--probe", "--json", "--script", script)
        result = json.loads(text)
        self.assertIsNone(metadata)
        self.assertEqual(result["recommendation"], "trim")
        self.assertEqual(result["speech"], [[1, 8]])
        self.assertEqual(result["overlap"], 1)
        self.assertEqual(result["talkRatio"], 0.7)

    def test_probe_asks_without_transcription_or_with_unrelated_speech(self):
        for transcript in (None, ["拍摄前先检查一下灯光设备是否正常"]):
            text, _ = self.run_cli(self.calculator([[1, 8]], transcript), "--probe", "--json", "--script", "演员正在介绍这款帽子的使用方法")
            self.assertEqual(json.loads(text)["recommendation"], "ask")
        text, _ = self.run_cli(self.calculator([[1, 2]], None), "--probe", "--json")
        self.assertEqual(json.loads(text)["recommendation"], "pick")

    def test_default_probe_preserves_text_output(self):
        text, _ = self.run_cli(self.calculator([[1, 8]], None), "--probe")
        self.assertIn("判断：有持续人声", text)
        self.assertTrue(text.startswith("时长 "))

    def test_default_retakes_share_one_result_and_each_variant_has_its_own_reasons(self):
        text = "演员正在介绍这款帽子的使用方法"
        _, result = self.run_cli(self.calculator([[1, 4], [6, 9]], [text, text]))
        self.assertEqual(set(result["variants"]), {"去停顿", "去停顿_留第一遍"})
        later, earlier = (result["variants"][name] for name in ("去停顿", "去停顿_留第一遍"))
        self.assertEqual(later["segments"], [[6, 9]])
        self.assertEqual(earlier["segments"], [[1, 4]])
        self.assertEqual(later["cuts"][0], {"from": 0, "to": 6, "reason": "重拍，留后一遍"})
        self.assertEqual(earlier["cuts"][-1], {"from": 4, "to": 10, "reason": "重拍，留第一遍"})
        self.assertEqual(later["length"], sum(end - start for start, end in later["segments"]))

    def test_manual_drop_reason_and_no_cut_sheet_are_persisted(self):
        _, result = self.run_cli(self.calculator([[0, 10]], None), "--retake", "off", "--drop", "2-3")
        main = result["variants"]["去停顿"]
        self.assertEqual(main["cuts"], [{"from": 2, "to": 3, "reason": "手动 --drop"}])
        self.assertEqual(main["keep"], "off")
        _, whole = self.run_cli(self.calculator([[0, 10]], None), "--retake", "off")
        self.assertEqual(whole["variants"]["去停顿"]["cuts"], [])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "real codec smoke requires ffmpeg and ffprobe")
    def test_real_ffmpeg_outputs_preserve_audio_and_match_kept_ranges(self):
        from PIL import Image
        with tempfile.TemporaryDirectory(prefix="trim-pauses-codec-") as temporary:
            root = Path(temporary)
            source = root / "source.mp4"
            silent = root / "silent.mp4"
            noaudio = root / "noaudio.mp4"
            def run(argv):
                result = subprocess.run(argv, capture_output=True, encoding="utf-8", errors="replace", timeout=60)
                self.assertEqual(result.returncode, 0, result.stderr)
                return result.stdout
            base = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=160x120:r=30:d=5", "-f", "lavfi", "-i"]
            encoding = ["-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]
            run([*base, "aevalsrc=if(between(t\\,1\\,2)+between(t\\,3\\,4)\\,0.2*sin(2*PI*440*t)\\,0):s=48000:d=5", *encoding, str(source)])
            run([*base, "anullsrc=r=48000:cl=mono", *encoding, str(silent)])
            run(["ffmpeg", "-v", "error", "-y", "-i", str(source), "-an", "-c:v", "copy", str(noaudio)])
            probe = json.loads(run([sys.executable, str(SCRIPTS / "trim_pauses.py"), str(silent), "--probe", "--json"]))
            self.assertEqual(probe["recommendation"], "pick")
            self.assertEqual(probe["transcript"], None)
            noaudio_probe = json.loads(run([sys.executable, str(SCRIPTS / "trim_pauses.py"), str(noaudio), "--probe", "--json"]))
            self.assertEqual(noaudio_probe["recommendation"], "pick")
            self.assertEqual(noaudio_probe["speech"], [])
            self.assertEqual(noaudio_probe["talkRatio"], 0)
            noaudio_trim = subprocess.run([sys.executable, str(SCRIPTS / "trim_pauses.py"), str(noaudio), str(root / "noaudio-candidate")],
                                         capture_output=True, encoding="utf-8", errors="replace", timeout=60)
            self.assertNotEqual(noaudio_trim.returncode, 0)
            self.assertIn("没有原声口播", noaudio_trim.stderr)
            self.assertFalse((root / "noaudio-candidate" / "out").exists())
            job = root / "candidate"
            run([sys.executable, str(SCRIPTS / "trim_pauses.py"), str(source), str(job), "--retake=off"])
            metadata = json.loads((job / "out" / "segments.json").read_text(encoding="utf-8"))
            self.assertEqual(set(metadata["variants"]), {"去停顿"})
            main = metadata["variants"]["去停顿"]
            self.assertGreater(len(main["cuts"]), 0)
            self.assertAlmostEqual(main["length"], sum(end - start for start, end in main["segments"]), places=2)
            self.assertAlmostEqual(main["rendered"], main["length"], delta=0.1)
            image = Image.open(job / "out" / main["sheet"])
            self.assertGreater(image.width, 0)
            image.close()
            streams = json.loads(run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "json", str(job / "out" / main["file"])]))
            self.assertEqual({stream["codec_type"] for stream in streams["streams"]}, {"audio", "video"})
            whole_job = root / "whole"
            run([sys.executable, str(SCRIPTS / "trim_pauses.py"), str(source), str(whole_job), "--retake=off", "--keep=0-5"])
            whole = json.loads((whole_job / "out" / "segments.json").read_text(encoding="utf-8"))["variants"]["去停顿"]
            self.assertEqual(whole["cuts"], [])
            self.assertTrue((whole_job / "out" / whole["sheet"]).stat().st_size > 0)


if __name__ == "__main__":
    unittest.main()
