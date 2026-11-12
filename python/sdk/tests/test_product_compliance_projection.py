"""Recorded inspection events through the public Python SDK transport."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from deepseek_harness import DeepSeekHarness


REPOSITORY = Path(__file__).resolve().parents[3]
RECORDED_SESSION = REPOSITORY / "snapshots/session/product-compliance-materials/session.v4.jsonl"
FAKE_RUNTIME = REPOSITORY / "packages/sdk/client/tests/fake-runtime.ts"
EXPECTED = Path(__file__).parent / "expected/product-compliance-projection.json"


def inspection_event(event: dict) -> bool:
    return str(event.get("type", "")).startswith("productCompliance/")


def native_record(event: dict) -> dict:
    return {key: value for key, value in event.items() if key not in ("seq", "time")}


@pytest.mark.parametrize("legacy", [False, True])
def test_recorded_inspection_inputs_answers_and_reports_retain_all_fields(tmp_path: Path, legacy: bool) -> None:
    expected = json.loads(EXPECTED.read_text(encoding="utf-8"))
    native_events = [event for line in RECORDED_SESSION.read_text(encoding="utf-8").splitlines()
                     if inspection_event(event := json.loads(line))]
    assert native_events == expected["nativeEvents"]
    assert [event["type"] for event in native_events] == [
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/report-published",
        "productCompliance/model-input",
        "productCompliance/model-output",
        "productCompliance/report-published",
        "productCompliance/report-published",
    ]
    assert "snapshot-only-key" not in json.dumps(native_events)
    projected_events = json.loads(json.dumps(native_events))
    if legacy:
        for event in projected_events:
            if event["type"] == "productCompliance/report-published":
                event["data"].pop("items", None)
            if event["type"] == "productCompliance/model-input":
                event["data"]["input"].pop("responseFormat", None)
                event["data"]["input"].pop("thinking", None)
    node = shutil.which("node")
    assert node is not None, "The shared SDK protocol fixture requires the repository's Node.js runtime"
    with DeepSeekHarness(
        _launch_args=(node, str(FAKE_RUNTIME)), cwd=str(tmp_path),
        env={"FAKE_TEXT": expected["finalResponse"], "FAKE_SESSION_EVENTS": json.dumps(projected_events)},
    ) as harness:
        result = harness.run("Explain the retained inspection report without checking it again.",
                             session_id="sdk-product-compliance")
    assert result.final_response == expected["finalResponse"]
    assert [native_record(event) for event in result.events if inspection_event(event)] == projected_events
    notifications = [notification for notification in result.notifications
                     if notification.method == "session.event" and inspection_event(notification.payload["event"])]
    assert all(notification.payload["sessionId"] == result.session_id for notification in notifications)
    assert [native_record(notification.payload["event"]) for notification in notifications] == projected_events
    assert [block["text"] for event in result.events if event["type"] == "assistant/message"
            for block in event["data"]["message"]["content"] if block["type"] == "text"] == [expected["finalResponse"]]
