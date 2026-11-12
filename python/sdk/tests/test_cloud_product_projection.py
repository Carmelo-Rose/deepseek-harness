"""Native cloud product records through the public Python SDK transport and turn projection."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

from deepseek_harness import DeepSeekHarness


REPOSITORY = Path(__file__).resolve().parents[3]
RECORDED_SESSION = REPOSITORY / "snapshots/session/cloud-product-main-unknown/session.v4.jsonl"
FAKE_RUNTIME = REPOSITORY / "packages/sdk/client/tests/fake-runtime.ts"
EXPECTED = Path(__file__).parent / "expected/cloud-product-projection.json"


def is_product_projection(event: dict) -> bool:
    return event.get("type") in (
        "productPipeline/cloud-input", "productPipeline/main-plan", "productPipeline/job-settled",
    ) or (event.get("type") == "user/message"
          and event["data"].get("source", {}).get("kind") == "tool-jobs")


def native_record(event: dict) -> dict:
    return {key: value for key, value in event.items() if key not in ("seq", "time")}


def test_recorded_cloud_inputs_plan_branch_settlement_and_admitted_notice_retain_all_fields(tmp_path: Path) -> None:
    expected = json.loads(EXPECTED.read_text(encoding="utf-8"))
    native_events = [event for line in RECORDED_SESSION.read_text(encoding="utf-8").splitlines()
                     if is_product_projection(event := json.loads(line))]
    assert native_events == expected["nativeEvents"]
    assert [event["type"] for event in native_events] == [
        "productPipeline/cloud-input", "productPipeline/main-plan", "productPipeline/cloud-input",
        "productPipeline/job-settled", "user/message",
    ]
    node = shutil.which("node")
    assert node is not None, "The shared SDK protocol fixture requires the repository's Node.js runtime"
    with DeepSeekHarness(
        _launch_args=(node, str(FAKE_RUNTIME)), cwd=str(tmp_path),
        env={"FAKE_TEXT": expected["finalResponse"], "FAKE_SESSION_EVENTS": json.dumps(native_events)},
    ) as harness:
        result = harness.run("Read the retained cloud product result.", session_id="sdk-cloud-product")
    assert result.final_response == expected["finalResponse"]
    assert [native_record(event) for event in result.events if is_product_projection(event)] == expected["nativeEvents"]
    notifications = [notification for notification in result.notifications
                     if notification.method == "session.event" and is_product_projection(notification.payload["event"])]
    assert all(notification.payload["sessionId"] == result.session_id for notification in notifications)
    assert [native_record(notification.payload["event"]) for notification in notifications] == expected["nativeEvents"]
    assert [block["text"] for event in result.events if event["type"] == "assistant/message"
            for block in event["data"]["message"]["content"] if block["type"] == "text"] == [expected["finalResponse"]]
