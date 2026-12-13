"""Submit a finished buyer CSV with the dedicated local service credential."""

import argparse
import hashlib
import http.client
import ipaddress
import json
import re
import stat
import sys
import time
from contextlib import closing
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit


SUBMISSION_PATH = "/__luopan/internal/buyer-submissions"
DELIVERY_PATH = "/__luopan/internal/pick-deliveries"
MAX_BODY_BYTES = 1_048_576
MAX_RECEIPT_BYTES = 16_384
HTTP_TIMEOUT_SECONDS = 20
MAX_ATTEMPTS = 3
MAX_RETRY_SECONDS = 5
INBOX_POLL_SECONDS = 2
INBOX_RETRY_SECONDS = 30


class SubmissionError(Exception):
    """A failure message that can be shown without exposing request contents."""

    def __init__(self, message, *, retryable=False):
        super().__init__(message)
        self.retryable = retryable


def is_loopback(host):
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def configured_endpoint(config_path):
    try:
        config = json.loads(config_path.read_text(encoding="utf-8-sig"))
        endpoint = urlsplit(config["url"])
        host = endpoint.hostname
        port = endpoint.port
        token_file = Path(config["tokenFile"])
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        raise SubmissionError("无法读取提交配置，请检查 url 和 tokenFile。", retryable=True) from None

    if (host is None or endpoint.path not in (SUBMISSION_PATH, DELIVERY_PATH) or endpoint.query or endpoint.fragment
            or endpoint.username is not None or endpoint.password is not None
            or not (endpoint.scheme == "https" or endpoint.scheme == "http" and is_loopback(host))):
        raise SubmissionError("交件地址须使用 HTTPS，或本机 HTTP，并指向选品交件接口。")

    try:
        token = (config_path.parent / token_file).read_text(encoding="utf-8-sig").strip()
    except (OSError, ValueError):
        raise SubmissionError("无法读取买手交件凭证。", retryable=True) from None
    if not re.fullmatch(r"[!-~]{1,4096}", token):
        raise SubmissionError("买手交件凭证须为单行可打印 ASCII 字符。")
    connection = http.client.HTTPSConnection if endpoint.scheme == "https" else http.client.HTTPConnection
    return connection, host, port, token, endpoint.path


def submission_payload(business_date, category, file_name, csv):
    try:
        validated_date = date.fromisoformat(business_date).isoformat()
    except ValueError:
        raise SubmissionError("交件日期须为有效的北京时间日期，格式 YYYY-MM-DD。") from None
    if validated_date != business_date:
        raise SubmissionError("交件日期须使用 YYYY-MM-DD 格式。")
    if not file_name.endswith(".csv") or "/" in file_name or "\\" in file_name:
        raise SubmissionError("请提供正式交件的 CSV 文件名，文件名中不能含路径。")

    csv = csv.removeprefix("\ufeff")
    identity = json.dumps([business_date, category, file_name, csv], ensure_ascii=False)
    try:
        batch_id = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    except UnicodeError:
        raise SubmissionError("交件含有无效的字符，请重新用 UTF-8 保存。") from None
    payload = {
        "version": 1, "date": business_date, "category": category,
        "batchId": batch_id, "fileName": file_name, "csv": csv,
    }
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(body) > MAX_BODY_BYTES:
        raise SubmissionError("交件请求超过 1 MiB 限额。")
    return batch_id, body


def cli_submission(args, path):
    file_name = args.file_name or (args.file.name if args.file is not None else "")
    try:
        if args.file is None:
            raw = sys.stdin.buffer.read(MAX_BODY_BYTES + 1)
        else:
            with args.file.open("rb") as source:
                raw = source.read(MAX_BODY_BYTES + 1)
        if len(raw) > MAX_BODY_BYTES:
            raise SubmissionError("交件超过 1 MiB 限额。")
        csv = raw.decode("utf-8-sig")
    except (OSError, UnicodeError):
        raise SubmissionError("无法读取交件，请提供 UTF-8 CSV。") from None
    legacy_id, legacy_body = submission_payload(args.date, args.category, file_name, csv)
    if path == SUBMISSION_PATH:
        if args.idempotency_key is not None or args.corrects is not None:
            raise SubmissionError("指定交件号或更正时，请使用多来源交件接口。")
        return legacy_id, legacy_body
    key = args.idempotency_key
    if key is None or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", key):
        raise SubmissionError("多来源交件需要 --idempotency-key，同一交件重试时请复用。")
    payload = json.loads(legacy_body)
    del payload["batchId"]
    payload.update(version=2, idempotencyKey=key)
    if args.corrects is not None:
        batch_id, revision = args.corrects
        if not re.fullmatch(r"[1-9][0-9]{0,8}", revision):
            raise SubmissionError("更正需要原批次号和原版本号。")
        payload["corrects"] = {"batchId": batch_id, "revision": int(revision)}
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(body) > MAX_BODY_BYTES:
        raise SubmissionError("交件请求超过 1 MiB 限额。")
    return key, body


def parse_receipt(raw, key, business_date, path):
    try:
        receipt = json.loads(raw)
        report_id = receipt["reportId"]
        row_count = receipt["rowCount"]
        duplicate = receipt["duplicate"]
        batch_id = receipt["batchId"]
        if path == DELIVERY_PATH:
            revision = receipt["revision"]
            if (receipt["idempotencyKey"] != key or not isinstance(batch_id, str) or not batch_id
                    or type(revision) is not int or revision < 1):
                raise ValueError
        elif batch_id != key:
            raise ValueError
        session_id = f"luopan-picks-{business_date}"
        if (receipt["sessionId"] != session_id
                or not isinstance(report_id, str) or not re.fullmatch(r"[1-9][0-9]{0,8}", report_id)
                or type(row_count) is not int or row_count < 0 or type(duplicate) is not bool):
            raise ValueError
        url = f"/?session={session_id}&picks={report_id}"
        if receipt["url"] != url:
            raise ValueError
    except (TypeError, ValueError, KeyError):
        raise SubmissionError("交件服务未返回可验证的回执，可用同一份交件再试。", retryable=True) from None
    result = {
        "batchId": batch_id, "rowCount": row_count, "duplicate": duplicate,
        "sessionId": session_id, "reportId": report_id, "url": url,
    }
    if path == DELIVERY_PATH:
        result.update(idempotencyKey=key, revision=revision)
    return result


def submit(endpoint, body, key, business_date):
    connection, host, port, token, path = endpoint
    credential_header = "x-dsh-pick-token" if path == DELIVERY_PATH else "x-dsh-buyer-token"
    headers = {"Content-Type": "application/json", credential_header: token}
    for attempt in range(MAX_ATTEMPTS):
        retry_seconds = 2 ** attempt
        try:
            with closing(connection(host, port, timeout=HTTP_TIMEOUT_SECONDS)) as client:
                client.request("POST", path, body, headers)
                with client.getresponse() as response:
                    status = response.status
                    if status == 200:
                        raw = response.read(MAX_RECEIPT_BYTES + 1)
                        if len(raw) > MAX_RECEIPT_BYTES:
                            raise SubmissionError("交件回执超出限额，可用同一份交件再试。", retryable=True)
                        return parse_receipt(raw, key, business_date, path)
                    if status != 429 and not 500 <= status < 600:
                        raise SubmissionError(f"交件服务拒绝提交，HTTP {status}。", retryable=status in (401, 403, 404))
                    if status == 429:
                        retry_after = response.getheader("Retry-After", "")
                        if retry_after.isascii() and retry_after.isdigit():
                            retry_seconds = min(MAX_RETRY_SECONDS, int(retry_after[:4]))
                    failure = f"交件暂未确认，HTTP {status}，可用同一份交件再试。"
        except (OSError, http.client.HTTPException):
            failure = "未能连接交件服务或读回回执，可用同一份交件再试。"

        if attempt + 1 == MAX_ATTEMPTS:
            raise SubmissionError(failure, retryable=True)
        time.sleep(retry_seconds)


def file_revision(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return None
    return info.st_ino, info.st_mtime_ns, info.st_size


def read_inbox_handoff(source, revision):
    with source.open("rb") as handoff:
        raw = handoff.read(MAX_BODY_BYTES + 1)
    if file_revision(source) != revision:
        raise SubmissionError("交件文件仍在写入。", retryable=True)
    if len(raw) > MAX_BODY_BYTES:
        raise SubmissionError("交件文件超过 1 MiB 限额。")
    try:
        envelope = json.loads(raw.decode("utf-8-sig"))
        business_date, category, file_name, csv = (envelope[key] for key in ("date", "category", "fileName", "csv"))
        if not all(isinstance(value, str) for value in (business_date, category, file_name, csv)):
            raise ValueError
    except (ValueError, KeyError, TypeError, RecursionError):
        raise SubmissionError("交件须为 UTF-8 JSON，其中 date、category、fileName、csv 都是字符串。") from None

    expected = f"buyer-handoff-{business_date}-{category}"
    stem, separator, revision_name = source.stem.partition("~")
    if stem != expected or (separator and not re.fullmatch(r"[A-Za-z0-9-]{1,32}", revision_name)):
        raise SubmissionError("交件文件名须为 buyer-handoff-YYYY-MM-DD-<类目>.json，并与正文一致。")
    batch_id, body = submission_payload(business_date, category, file_name, csv)
    return business_date, batch_id, body


def write_receipt(destination, receipt):
    with NamedTemporaryFile(mode="wb", dir=destination.parent, prefix=".buyer-receipt-", delete=False) as scratch:
        temporary = Path(scratch.name)
        try:
            scratch.write(json.dumps(receipt).encode("utf-8") + b"\n")
            scratch.close()
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)


def process_inbox_handoff(config_path, source, revision):
    business_date, batch_id, body = read_inbox_handoff(source, revision)
    destination = source.with_suffix(".receipt.json")
    endpoint = configured_endpoint(config_path)
    if endpoint[-1] != SUBMISSION_PATH:
        raise SubmissionError("本地买手收件目录需要使用原买手交件接口。", retryable=True)
    receipt = submit(endpoint, body, batch_id, business_date)
    write_receipt(destination, receipt)
    print(f"{source.name}：已入库 {receipt['rowCount']} 款，回执 {destination.name}。", flush=True)


def watch_inbox(inbox, config_path):
    inbox.mkdir(parents=True, exist_ok=True)
    print(f"正在监听买手交件目录：{inbox}", flush=True)
    observed = {}
    while True:
        present = set()
        for source in sorted(inbox.glob("buyer-handoff-*.json")):
            if source.name.endswith(".receipt.json"):
                continue
            present.add(source)
            try:
                revision = file_revision(source)
            except (FileNotFoundError, PermissionError):
                continue
            if revision is None:
                continue
            now = time.monotonic()
            prior = observed.get(source)
            if prior is None or revision != prior[0]:
                observed[source] = revision, now + INBOX_POLL_SECONDS
                continue
            if now < prior[1]:
                continue
            try:
                process_inbox_handoff(config_path, source, revision)
                retry_at = float("inf")
            except SubmissionError as error:
                print(f"{source.name}：{error}", file=sys.stderr, flush=True)
                retry_at = time.monotonic() + INBOX_RETRY_SECONDS if error.retryable else float("inf")
            except OSError:
                print(f"{source.name}：暂时无法读取交件或保存回执，将重试。", file=sys.stderr, flush=True)
                retry_at = time.monotonic() + INBOX_RETRY_SECONDS
            observed[source] = revision, retry_at
        observed = {source: state for source, state in observed.items() if source in present}
        time.sleep(INBOX_POLL_SECONDS)


def main():
    parser = argparse.ArgumentParser(description="把买手选完的正式 CSV 提交给选品服务。")
    parser.add_argument("--date", help="北京交件日期 YYYY-MM-DD")
    parser.add_argument("--category", help="交件所属类目")
    parser.add_argument("--file", type=Path, help="原始 CSV 路径，省略时从标准输入读取")
    parser.add_argument("--file-name", help="正式交件文件名，经标准输入提交时必填")
    parser.add_argument("--watch-inbox", type=Path, help="持续接收本机目录中的买手交件 JSON")
    parser.add_argument("--idempotency-key", help="多来源交件号，重试时复用")
    parser.add_argument("--corrects", nargs=2, metavar=("BATCH_ID", "REVISION"), help="更正的批次号和当前版本号")
    parser.add_argument("--config", type=Path, default=Path(__file__).with_name("buyer-submit.local.json"))
    args = parser.parse_args()
    if args.watch_inbox is not None and any(value is not None for value in
            (args.date, args.category, args.file, args.file_name, args.idempotency_key, args.corrects)):
        parser.error("--watch-inbox 和单批交件参数须分别使用")
    if args.watch_inbox is None and (args.date is None or args.category is None):
        parser.error("单批交件需要 --date 和 --category")
    try:
        endpoint = configured_endpoint(args.config)
        if args.watch_inbox is not None:
            if endpoint[-1] != SUBMISSION_PATH:
                raise SubmissionError("本地买手收件目录需要使用原买手交件接口。")
            watch_inbox(args.watch_inbox, args.config)
            return 0
        key, body = cli_submission(args, endpoint[-1])
        receipt = submit(endpoint, body, key, args.date)
    except KeyboardInterrupt:
        return 130
    except SubmissionError as error:
        print(error, file=sys.stderr)
        return 1
    except OSError:
        print("无法打开本机交件目录。", file=sys.stderr)
        return 1
    print(json.dumps(receipt))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
