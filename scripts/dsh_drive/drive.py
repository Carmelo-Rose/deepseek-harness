"""Small, deliberately scoped Google Drive v3 client for DSH operations."""

from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import re
import stat
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

import httplib2
from cryptography.fernet import Fernet, InvalidToken
from google.auth.transport.requests import Request as AuthRequest
from google.oauth2.credentials import Credentials
from google_auth_httplib2 import AuthorizedHttp
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaIoBaseDownload, MediaIoBaseUpload


DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"
_DEFAULT_KEY_ENV = "DSH_DRIVE_TOKEN_KEY"
_FOLDER_MIME = "application/vnd.google-apps.folder"
_FILE_FIELDS = (
    "id,name,mimeType,md5Checksum,size,modifiedTime,trashed,parents,driveId,"
    "webViewLink,appProperties,createdTime,description,shortcutDetails"
)
_LIST_FIELDS = f"nextPageToken,incompleteSearch,files({_FILE_FIELDS})"
_MIN_CHUNK = 256 * 1024


class DriveError(RuntimeError):
    """Base class for sanitized Drive client errors."""


class DriveConfigurationError(DriveError):
    """Raised when local OAuth or Drive configuration is invalid."""


class DriveAuthError(DriveError):
    """Raised when a local credential cannot authorize a Drive request."""


class DriveAPIError(DriveError):
    """Raised when Google Drive rejects a request or returns an incomplete result."""

    def __init__(self, message: str, *, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class DriveNotFoundError(DriveAPIError):
    """Raised when an explicitly requested file ID is not API-visible."""


class DriveConflictError(DriveError):
    """Raised when a create or update could overwrite an unintended file."""


class DriveSafetyError(DriveError):
    """Raised when an operation falls outside the configured public/archive roots."""


class DriveIntegrityError(DriveError):
    """Raised when local bytes do not match Drive metadata."""


def _drive_settings(config: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(config, dict):
        raise DriveConfigurationError("Configuration must be a dictionary.")
    settings = config.get("drive")
    if not isinstance(settings, dict):
        raise DriveConfigurationError("Configuration requires a 'drive' dictionary.")
    if not settings.get("client_secrets_file"):
        raise DriveConfigurationError("drive.client_secrets_file is required.")
    if not settings.get("token_file"):
        raise DriveConfigurationError("drive.token_file is required.")
    scopes = settings.get("scopes", [DRIVE_FILE_SCOPE])
    if not isinstance(scopes, (list, tuple)) or list(scopes) != [DRIVE_FILE_SCOPE]:
        raise DriveConfigurationError(
            "Only the per-file drive.file OAuth scope is supported."
        )
    key_env = settings.get("token_key_env", _DEFAULT_KEY_ENV)
    if not isinstance(key_env, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key_env):
        raise DriveConfigurationError("drive.token_key_env must be an environment variable name.")
    chunk_size = settings.get("chunk_size", 8 * 1024 * 1024)
    if not isinstance(chunk_size, int) or chunk_size < _MIN_CHUNK or chunk_size % _MIN_CHUNK:
        raise DriveConfigurationError("drive.chunk_size must be a positive multiple of 256 KiB.")
    retries = settings.get("max_retries", 5)
    if not isinstance(retries, int) or retries < 0 or retries > 10:
        raise DriveConfigurationError("drive.max_retries must be between 0 and 10.")
    timeout = settings.get("timeout", 60)
    if not isinstance(timeout, (int, float)) or timeout <= 0:
        raise DriveConfigurationError("drive.timeout must be greater than zero.")
    return settings


def _fernet(settings: dict[str, Any]) -> Fernet:
    key_name = settings.get("token_key_env", _DEFAULT_KEY_ENV)
    key = os.environ.get(key_name)
    if not key:
        raise DriveConfigurationError(
            f"Set the Fernet key in environment variable {key_name}; it is never stored in config."
        )
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeEncodeError):
        raise DriveConfigurationError(f"Environment variable {key_name} is not a valid Fernet key.") from None


def _atomic_private_write(path: Path, contents: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temp_path = Path(temp_name)
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, stat.S_IRUSR | stat.S_IWUSR)
        with os.fdopen(fd, "wb") as output:
            output.write(contents)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temp_path, path)
        if hasattr(os, "chmod") and os.name != "nt":
            path.chmod(stat.S_IRUSR | stat.S_IWUSR)
    finally:
        try:
            temp_path.unlink()
        except FileNotFoundError:
            pass


def _token_path(settings: dict[str, Any]) -> Path:
    return Path(settings["token_file"]).expanduser()


def _drive_http_transport(timeout: float) -> httplib2.Http:
    """Keep Drive resumable-upload 308 responses out of redirect handling."""
    transport = httplib2.Http(timeout=timeout)
    transport.redirect_codes = transport.redirect_codes - {308}
    return transport


def _save_credentials(credentials: Credentials, settings: dict[str, Any]) -> None:
    if not credentials.refresh_token:
        raise DriveAuthError(
            "Google did not issue an offline refresh token; run desktop authorization again."
        )
    encrypted = _fernet(settings).encrypt(credentials.to_json().encode("utf-8"))
    _atomic_private_write(_token_path(settings), encrypted)


def authorize(config: dict[str, Any]) -> Credentials:
    """Run explicit desktop OAuth and save an encrypted offline credential.

    @param config Top-level configuration containing a `drive` section.
    @returns Authorized credentials for the single `drive.file` scope.
    """
    settings = _drive_settings(config)
    client_file = Path(settings["client_secrets_file"]).expanduser()
    if not client_file.is_file():
        raise DriveConfigurationError("drive.client_secrets_file does not name a readable file.")
    try:
        client_config = json.loads(client_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        raise DriveConfigurationError("The desktop OAuth client file is unreadable or invalid.") from None
    if not isinstance(client_config, dict) or not isinstance(client_config.get("installed"), dict):
        raise DriveConfigurationError("drive.client_secrets_file must be a Desktop app OAuth client JSON file.")
    try:
        flow = InstalledAppFlow.from_client_secrets_file(str(client_file), [DRIVE_FILE_SCOPE])
    except (OSError, ValueError):
        raise DriveConfigurationError("The desktop OAuth client file is unreadable or invalid.") from None
    try:
        credentials = flow.run_local_server(
            port=0,
            access_type="offline",
            prompt="consent",
            authorization_prompt_message="Authorize the DSH Drive tool in your browser.",
            success_message="Authorization complete. You may close this tab.",
        )
    except Exception:
        raise DriveAuthError("Desktop OAuth failed. Check the OAuth client and consent screen, then retry.") from None
    if list(credentials.scopes or []) != [DRIVE_FILE_SCOPE]:
        raise DriveAuthError("Google granted scopes outside the required drive.file-only permission set.")
    _save_credentials(credentials, settings)
    return credentials


def _read_credentials(settings: dict[str, Any]) -> Credentials:
    token_file = _token_path(settings)
    if not token_file.is_file():
        raise DriveAuthError("Encrypted credentials are missing; run the explicit desktop authorization command.")
    try:
        raw = _fernet(settings).decrypt(token_file.read_bytes())
        info = json.loads(raw)
        credentials = Credentials.from_authorized_user_info(info, scopes=[DRIVE_FILE_SCOPE])
    except (InvalidToken, OSError, ValueError, TypeError, json.JSONDecodeError):
        raise DriveAuthError(
            "Encrypted credentials cannot be read; check the token key or run desktop authorization again."
        ) from None
    scopes = credentials.scopes or []
    if list(scopes) != [DRIVE_FILE_SCOPE]:
        raise DriveAuthError("Stored credentials do not have the required drive.file scope.")
    return credentials


class Drive:
    """Google Drive v3 client for archive-first backup and explicit public sync modes."""

    def __init__(self, config: dict[str, Any]) -> None:
        """Load encrypted credentials and construct a Drive v3 client.

        @param config Top-level configuration containing `drive`, optional `mode`, `public`, and `archive` sections.
        """
        self.config = config
        self.settings = _drive_settings(config)
        self.mode = self._configured_mode(config)
        self.max_retries = self.settings.get("max_retries", 5)
        self.chunk_size = self.settings.get("chunk_size", 8 * 1024 * 1024)
        self.timeout = float(self.settings.get("timeout", 60))
        self._root_ids = self._configured_roots(config)
        self._public_root_id = self._root_ids.get("public")
        if self.mode == "sync":
            self._roots = dict(self._root_ids)
        else:
            archive_root = self._root_ids.get("archive")
            self._roots = {"archive": archive_root} if archive_root else {}
        self._drive_root_id: str | None = None
        self._archive_root_validated = False
        credentials = _read_credentials(self.settings)
        if credentials.expired:
            if not credentials.refresh_token:
                raise DriveAuthError("Google credentials expired; run desktop authorization again.")
            try:
                credentials.refresh(AuthRequest())
            except Exception:
                raise DriveAuthError("Google refresh token is invalid or expired; run desktop authorization again.") from None
            _save_credentials(credentials, self.settings)
        if not credentials.valid:
            raise DriveAuthError("Google credentials are not valid; run desktop authorization again.")
        self._credentials = credentials
        authorized_http = AuthorizedHttp(
            credentials,
            http=_drive_http_transport(self.timeout),
        )
        self._service = build(
            "drive",
            "v3",
            http=authorized_http,
            cache_discovery=False,
            static_discovery=True,
        )

    @staticmethod
    def _configured_mode(config: dict[str, Any]) -> str:
        """Return the explicit mode or the archive-only default."""
        mode = config.get("mode", "backup")
        if mode not in {"backup", "sync"}:
            raise DriveConfigurationError("config.mode must be 'backup' or 'sync'.")
        return mode

    @staticmethod
    def _configured_roots(config: dict[str, Any]) -> dict[str, str]:
        roots: dict[str, str] = {}
        for section, label in (("public", "public"), ("archive", "archive")):
            values = config.get(section, {})
            if values is None:
                continue
            if not isinstance(values, dict):
                raise DriveConfigurationError(f"Configuration section '{section}' must be a dictionary.")
            root_id = values.get("root_id")
            if root_id:
                if not isinstance(root_id, str):
                    raise DriveConfigurationError(f"{section}.root_id must be a string.")
                roots[label] = root_id
        if len(set(roots.values())) != len(roots):
            raise DriveConfigurationError("public.root_id and archive.root_id must be different folders.")
        return roots

    def _api_call(self, request: Any) -> dict[str, Any]:
        try:
            response = request.execute(num_retries=self.max_retries)
        except HttpError as exc:
            self._raise_api_error(exc)
        if not isinstance(response, dict):
            raise DriveAPIError("Google Drive returned an invalid response.")
        return response

    def _get_drive_root_id(self, archive_metadata: dict[str, Any] | None = None) -> str:
        """Resolve the `root` alias, using an exact archive-folder query only on 404."""
        if self._drive_root_id is None:
            try:
                response = self._api_call(
                    self._service.files().get(
                        fileId="root",
                        fields="id",
                        supportsAllDrives=True,
                    )
                )
                root_id = response.get("id")
                if not isinstance(root_id, str) or not root_id:
                    raise DriveAPIError("Google Drive did not return the My Drive root ID.")
                self._drive_root_id = root_id
            except DriveNotFoundError as error:
                if error.status != 404:
                    raise
                self._drive_root_id = self._resolve_drive_root_from_archive(archive_metadata)
        return self._drive_root_id

    def _resolve_drive_root_from_archive(self, archive_metadata: dict[str, Any] | None) -> str:
        """Resolve My Drive from an exact child query without weakening root checks."""
        archive_id = self._root_ids.get("archive")
        name = archive_metadata.get("name") if isinstance(archive_metadata, dict) else None
        if not archive_id or not isinstance(name, str) or not name:
            raise DriveSafetyError("Cannot resolve the My Drive root without the archive folder name.")
        matches = self._children_by_name("root", name)
        if len(matches) != 1:
            raise DriveSafetyError("The archive folder name is not unique directly under My Drive.")
        listed = matches[0]
        archive_parents = archive_metadata.get("parents") or []
        listed_parents = listed.get("parents") or []
        if (
            listed.get("id") != archive_id
            or listed.get("name") != name
            or listed.get("mimeType") != _FOLDER_MIME
            or listed.get("trashed") is True
            or len(archive_parents) != 1
            or len(listed_parents) != 1
            or archive_parents != listed_parents
            or not isinstance(archive_parents[0], str)
            or not archive_parents[0]
            or archive_parents[0] == archive_id
        ):
            raise DriveSafetyError("The exact My Drive child does not match archive.root_id metadata.")
        return archive_parents[0]

    def _raw_get_file(self, file_id: str) -> dict[str, Any]:
        """Read metadata without applying mode checks; callers must validate ancestry first."""
        return self._api_call(
            self._service.files().get(
                fileId=file_id,
                fields=_FILE_FIELDS,
                supportsAllDrives=True,
            )
        )

    def _assert_archive_descendant(self, file_id: str) -> dict[str, Any]:
        """Prove an ID belongs to the archive tree and return its metadata."""
        archive_id = self._root_ids.get("archive")
        if not archive_id:
            raise DriveSafetyError("Backup mode requires archive.root_id.")
        if not self._archive_root_validated:
            self.validate_roots()
        if file_id == archive_id:
            return self._raw_get_file(file_id)
        if file_id == self._public_root_id:
            raise DriveSafetyError("Backup mode cannot access the configured public root.")
        drive_root_id = self._get_drive_root_id()
        metadata = self._raw_get_file(file_id)
        pending = list(metadata.get("parents") or [])
        visited = {file_id}
        while pending:
            parent_id = pending.pop()
            if parent_id == archive_id:
                return metadata
            if parent_id == self._public_root_id:
                raise DriveSafetyError("Backup mode cannot access the public tree.")
            if parent_id in {"root", drive_root_id}:
                break
            if parent_id in visited:
                continue
            visited.add(parent_id)
            parent = self._raw_get_file(parent_id)
            if parent.get("trashed") is True:
                raise DriveSafetyError("Backup mode cannot traverse a trashed ancestor.")
            pending.extend(parent.get("parents") or [])
        raise DriveSafetyError("Backup mode may access only files under archive.root_id.")

    @staticmethod
    def _raise_api_error(exc: HttpError) -> None:
        response = getattr(exc, "resp", None)
        status = getattr(response, "status", None)
        if status is None:
            status = getattr(exc, "status_code", None)
        try:
            status = int(status) if status is not None else None
        except (TypeError, ValueError):
            status = None
        message = f"Google Drive API request failed (HTTP {status})." if status else "Google Drive API request failed."
        if status == 404:
            raise DriveNotFoundError("The requested Drive item is not API-visible (HTTP 404).", status=status) from None
        if status == 409:
            raise DriveConflictError("Google Drive reports that this file ID already exists.") from None
        raise DriveAPIError(message, status=status) from None

    @staticmethod
    def _escape_query(value: str) -> str:
        return value.replace("\\", "\\\\").replace("'", "\\'")

    def _list_query(self, query: str) -> list[dict[str, Any]]:
        files: list[dict[str, Any]] = []
        page_token: str | None = None
        seen_tokens: set[str] = set()
        while True:
            params: dict[str, Any] = {
                "q": query,
                "pageSize": 1000,
                "fields": _LIST_FIELDS,
                "supportsAllDrives": True,
                "includeItemsFromAllDrives": True,
            }
            if page_token:
                params["pageToken"] = page_token
            response = self._api_call(self._service.files().list(**params))
            if response.get("incompleteSearch") is True:
                raise DriveAPIError("Google Drive marked the search incomplete; no partial list was returned.")
            page_files = response.get("files", [])
            if not isinstance(page_files, list) or any(not isinstance(item, dict) for item in page_files):
                raise DriveAPIError("Google Drive returned an invalid file list; no partial list was returned.")
            files.extend(page_files)
            next_token = response.get("nextPageToken")
            if not next_token:
                return files
            if not isinstance(next_token, str) or next_token in seen_tokens:
                raise DriveAPIError("Google Drive returned an invalid page token; no partial list was returned.")
            seen_tokens.add(next_token)
            page_token = next_token

    def _children_by_name(self, parent: str, name: str) -> list[dict[str, Any]]:
        """Query a single exact parent/name pair instead of listing a large folder."""
        escaped_parent = self._escape_query(parent)
        escaped_name = self._escape_query(name)
        return self._list_query(
            f"'{escaped_parent}' in parents and name = '{escaped_name}' and trashed = false"
        )

    def _generate_id(self) -> str:
        response = self._api_call(self._service.files().generateIds(count=1, space="drive"))
        ids = response.get("ids")
        if not isinstance(ids, list) or len(ids) != 1 or not isinstance(ids[0], str):
            raise DriveAPIError("Google Drive did not return one pre-generated file ID.")
        return ids[0]

    def list_children(self, parent: str) -> list[dict[str, Any]]:
        """Return every direct child, or raise without returning a partial list.

        @param parent Drive folder ID or the special My Drive root ID `root`.
        @returns All permitted direct children with Drive metadata fields, including trashed items.
        """
        if not isinstance(parent, str) or not parent:
            raise DriveConfigurationError("parent must be a non-empty Drive folder ID.")
        if self.mode == "backup":
            self._assert_archive_descendant(parent)
        escaped = self._escape_query(parent)
        children = self._list_query(f"'{escaped}' in parents")
        if self.mode == "backup":
            if any(item.get("id") == self._public_root_id for item in children):
                raise DriveSafetyError("The configured public root overlaps the archive tree.")
        return children

    def get_file(self, file_id: str) -> dict[str, Any]:
        """Fetch current metadata for one explicitly named Drive ID.

        @param file_id Drive file or folder ID.
        @returns Native metadata including `trashed` and `parents` when visible.
        """
        if not isinstance(file_id, str) or not file_id:
            raise DriveConfigurationError("file_id must be a non-empty Drive ID.")
        if self.mode == "backup":
            return self._assert_archive_descendant(file_id)
        return self._raw_get_file(file_id)

    def _tree_kind(self, file_id: str, metadata: dict[str, Any]) -> tuple[str | None, bool]:
        """Return the configured data tree containing an item and whether it is that root."""
        for kind, root_id in self._roots.items():
            if file_id == root_id:
                return kind, True
        pending = list(metadata.get("parents") or [])
        visited: set[str] = set()
        while pending:
            parent_id = pending.pop()
            if parent_id in visited:
                continue
            visited.add(parent_id)
            for kind, root_id in self._roots.items():
                if parent_id == root_id:
                    return kind, False
            parent = self.get_file(parent_id)
            if parent.get("trashed") is True:
                return None, False
            pending.extend(parent.get("parents") or [])
        return None, False

    def _root_ancestors(self, metadata: dict[str, Any]) -> set[str]:
        """Find configured roots above one folder without searching unrelated Drive items."""
        roots = set(self._roots.values())
        found: set[str] = set()
        pending = list(metadata.get("parents") or [])
        visited: set[str] = set()
        while pending:
            parent_id = pending.pop()
            if parent_id == "root" or parent_id in visited:
                continue
            visited.add(parent_id)
            if parent_id in roots:
                found.add(parent_id)
                continue
            parent = self.get_file(parent_id)
            if parent.get("trashed") is True:
                raise DriveSafetyError("A configured data root has a trashed ancestor.")
            pending.extend(parent.get("parents") or [])
        return found

    def validate_roots(self, mode: str | None = None) -> None:
        """Verify the roots required by the configured operation mode.

        @param mode Optional mode assertion; it must match the top-level config mode.
        @returns None after the mode's configured root IDs pass validation.
        """
        if mode is not None and mode != self.mode:
            raise DriveConfigurationError("validate_roots mode must match the top-level config.mode.")
        if self.mode == "backup":
            archive_id = self._root_ids.get("archive")
            if not archive_id:
                raise DriveConfigurationError("Configure archive.root_id before running backup operations.")
            if archive_id == "root" or archive_id == self._public_root_id:
                raise DriveSafetyError("archive.root_id must be a separate folder, not the public or My Drive root.")
            item = self._raw_get_file(archive_id)
            drive_root_id = self._get_drive_root_id(item)
            parents = item.get("parents") or []
            if (
                item.get("id") != archive_id
                or item.get("mimeType") != _FOLDER_MIME
                or item.get("trashed") is True
                or parents != [drive_root_id]
            ):
                raise DriveSafetyError("archive.root_id must be an active folder directly under the My Drive root.")
            if self._public_root_id and self._public_root_id in parents:
                raise DriveSafetyError("archive.root_id overlaps the configured public root.")
            self._archive_root_validated = True
            return
        if set(self._roots) != {"public", "archive"}:
            raise DriveConfigurationError("Configure both public.root_id and archive.root_id before syncing.")
        if any(root_id == "root" for root_id in self._roots.values()):
            raise DriveSafetyError("A data root cannot be the special My Drive root ID.")
        metadata: dict[str, dict[str, Any]] = {}
        for kind, root_id in self._roots.items():
            item = self.get_file(root_id)
            if (
                item.get("id") != root_id
                or item.get("mimeType") != _FOLDER_MIME
                or item.get("trashed") is True
                or not item.get("parents")
            ):
                raise DriveSafetyError(f"{kind}.root_id must be an API-visible active folder below a Drive root.")
            metadata[kind] = item
        for kind, item in metadata.items():
            if self._root_ancestors(item):
                raise DriveSafetyError("public.root_id and archive.root_id must not be nested.")

    def _require_data_parent(self, parent: str) -> str:
        if not self._roots:
            if self.mode == "backup":
                raise DriveSafetyError("Configure archive.root_id before backup operations.")
            raise DriveSafetyError("Configure public.root_id and archive.root_id before syncing files.")
        folder = self.get_file(parent)
        if folder.get("mimeType") != _FOLDER_MIME or folder.get("trashed") is True:
            raise DriveSafetyError("The upload parent must be an active Drive folder.")
        kind, _ = self._tree_kind(parent, folder)
        if kind is None:
            raise DriveSafetyError("Uploads are limited to configured public.root_id and archive.root_id trees.")
        return kind

    def ensure_folder(self, parent: str, name: str) -> str:
        """Find or create one folder beneath a Drive folder.

        @param parent Parent folder ID or `root` during root-folder bootstrap.
        @param name Exact folder name to create or reuse.
        @returns The folder ID.
        """
        if not isinstance(parent, str) or not parent or not isinstance(name, str) or not name:
            raise DriveConfigurationError("parent and name must be non-empty strings.")
        if parent == "root" and self.mode == "backup" and "archive" in self._root_ids:
            matches = self._children_by_name(parent, name)
            if (
                len(matches) == 1
                and matches[0].get("id") == self._root_ids["archive"]
                and matches[0].get("mimeType") == _FOLDER_MIME
            ):
                return self._root_ids["archive"]
            raise DriveSafetyError("Backup mode may only reuse its configured archive root during bootstrap.")
        if parent != "root":
            self._require_data_parent(parent)
        matches = self._children_by_name(parent, name)
        if self.mode == "backup" and any(item.get("id") == self._public_root_id for item in matches):
            raise DriveSafetyError("Backup mode cannot use the configured public root as an archive folder.")
        folders = [item for item in matches if item.get("mimeType") == _FOLDER_MIME]
        if len(folders) == 1 and len(matches) == 1:
            folder_id = str(folders[0]["id"])
            if self.mode == "backup":
                self._adopt_archive_root_if_bootstrapping(parent, folder_id)
            return folder_id
        if matches:
            raise DriveConflictError("A same-name item already exists in the target folder.")
        try:
            folder_id = self._generate_id()
            result = self._api_call(
                self._service.files().create(
                    body={"id": folder_id, "name": name, "mimeType": _FOLDER_MIME, "parents": [parent]},
                    fields="id",
                    supportsAllDrives=True,
                )
            )
            folder_id = result.get("id")
            if not isinstance(folder_id, str) or not folder_id:
                raise DriveAPIError("Google Drive created a folder without returning an ID.")
            if self.mode == "backup":
                if folder_id == self._public_root_id:
                    raise DriveSafetyError("Backup mode cannot create or adopt the configured public root.")
                self._adopt_archive_root_if_bootstrapping(parent, folder_id)
            return folder_id
        except DriveError:
            matches = [
                item
                for item in self._children_by_name(parent, name)
                if item.get("mimeType") == _FOLDER_MIME
            ]
            if self.mode == "backup" and any(item.get("id") == self._public_root_id for item in matches):
                raise DriveSafetyError("Backup mode cannot use the configured public root as an archive folder.")
            if len(matches) == 1:
                folder_id = str(matches[0]["id"])
                if self.mode == "backup":
                    self._adopt_archive_root_if_bootstrapping(parent, folder_id)
                return folder_id
            raise

    def _adopt_archive_root_if_bootstrapping(self, parent: str, folder_id: str) -> None:
        """Treat the one explicit root-level bootstrap folder as the archive root."""
        if self.mode != "backup" or parent != "root" or "archive" in self._root_ids:
            return
        if folder_id == self._public_root_id:
            raise DriveSafetyError("Backup mode cannot use the configured public root as its archive root.")
        self._root_ids["archive"] = folder_id
        self._roots["archive"] = folder_id
        self._archive_root_validated = False

    def _file_fingerprint(self, path: Path) -> tuple[int, str, int, int]:
        before = path.stat()
        digest = hashlib.md5(usedforsecurity=False)
        with path.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
        after = path.stat()
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise DriveIntegrityError("The local file changed while its upload checksum was calculated.")
        return after.st_size, digest.hexdigest(), after.st_mtime_ns, after.st_ino

    def _state_directory(self) -> Path:
        configured = self.settings.get("upload_state_dir")
        if configured:
            return Path(configured).expanduser()
        return _token_path(self.settings).parent / "upload-state"

    @contextmanager
    def _upload_lock(self, key: str) -> Iterator[None]:
        directory = self._state_directory()
        directory.mkdir(parents=True, exist_ok=True)
        lock_path = directory / f"{key}.lock"
        deadline = time.monotonic() + float(self.settings.get("lock_timeout", 60))
        lock = lock_path.open("a+b")
        acquired = False
        try:
            lock.seek(0, os.SEEK_END)
            if lock.tell() == 0:
                lock.write(b"\0")
                lock.flush()
            while True:
                lock.seek(0)
                try:
                    if os.name == "nt":
                        import msvcrt

                        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        import fcntl

                        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    acquired = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise DriveConflictError("Another process holds the same upload key lock.") from None
                    time.sleep(0.1)
            yield
        finally:
            if acquired:
                if os.name == "nt":
                    import msvcrt

                    lock.seek(0)
                    try:
                        msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
                    except OSError:
                        pass
                else:
                    import fcntl

                    fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
            lock.close()

    def _upload_state_path(self, key: str) -> Path:
        return self._state_directory() / f"{key}.json"

    def _stored_upload_id(self, key: str) -> str | None:
        path = self._upload_state_path(key)
        if not path.exists():
            return None
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raise DriveIntegrityError("An upload state file is unreadable; inspect it before retrying.") from None
        file_id = value.get("file_id") if isinstance(value, dict) else None
        if not isinstance(file_id, str) or not file_id:
            raise DriveIntegrityError("An upload state file is invalid; inspect it before retrying.")
        return file_id

    def _save_upload_id(self, key: str, file_id: str) -> None:
        contents = json.dumps({"file_id": file_id}, separators=(",", ":")).encode("utf-8")
        _atomic_private_write(self._upload_state_path(key), contents)

    def _remove_upload_id(self, key: str) -> None:
        try:
            self._upload_state_path(key).unlink()
        except FileNotFoundError:
            pass

    def _find_idempotent_upload(self, key: str, parent: str) -> dict[str, Any] | None:
        query = (
            "appProperties has { key='dshUploadKey' and value='"
            + self._escape_query(key)
            + "' } and '"
            + self._escape_query(parent)
            + "' in parents"
        )
        matches = self._list_query(query)
        active = [item for item in matches if item.get("trashed") is not True]
        if len(active) > 1:
            raise DriveConflictError("Multiple Drive files have the same DSH upload key.")
        return active[0] if active else None

    @staticmethod
    def _verify_upload_metadata(
        metadata: dict[str, Any], *, parent: str, name: str, size: int, md5: str
    ) -> None:
        if (
            metadata.get("name") != name
            or parent not in (metadata.get("parents") or [])
            or metadata.get("md5Checksum") != md5
            or str(metadata.get("size")) != str(size)
            or metadata.get("trashed") is True
        ):
            raise DriveConflictError("The existing Drive file does not match the requested upload.")

    def _upload_media(
        self,
        path: Path,
        *,
        file_id: str,
        name: str,
        parent: str,
        upload_key: str,
        update: bool,
    ) -> dict[str, Any]:
        content_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
        body: dict[str, Any] = {"name": name}
        if not update:
            body["appProperties"] = {"dshUploadKey": upload_key}
            body["id"] = file_id
            body["parents"] = [parent]
        response: dict[str, Any] | None = None
        with path.open("rb") as source:
            media = MediaIoBaseUpload(
                source,
                mimetype=content_type,
                chunksize=self.chunk_size,
                resumable=True,
            )
            request = (
                self._service.files().update(
                    fileId=file_id,
                    body=body,
                    media_body=media,
                    fields=_FILE_FIELDS,
                    supportsAllDrives=True,
                )
                if update
                else self._service.files().create(
                    body=body,
                    media_body=media,
                    fields=_FILE_FIELDS,
                    supportsAllDrives=True,
                )
            )
            try:
                while response is None:
                    _, response = request.next_chunk(num_retries=self.max_retries)
            except HttpError as exc:
                self._raise_api_error(exc)
        if not isinstance(response, dict):
            raise DriveAPIError("Google Drive finished an upload without returning file metadata.")
        return response

    def upload(
        self,
        parent: str,
        name: str,
        path: Path,
        *,
        file_id: str | None = None,
    ) -> dict[str, Any]:
        """Create a file or explicitly update one file ID using resumable media upload.

        @param parent Configured public/archive folder that owns the file.
        @param name Exact Drive filename; an explicit update must retain its existing name.
        @param path Local binary file to stream.
        @param file_id Existing Drive ID to overwrite in sync mode; backup mode rejects this argument.
        @returns Drive file metadata after checksum and ownership checks.
        """
        if not isinstance(parent, str) or not parent or not isinstance(name, str) or not name:
            raise DriveConfigurationError("parent and name must be non-empty strings.")
        if self.mode == "backup" and file_id is not None:
            raise DriveSafetyError("Backup mode never overwrites an existing Drive file ID.")
        local_path = Path(path).expanduser()
        if not local_path.is_file():
            raise DriveConfigurationError("The upload path must name a readable regular file.")
        self._require_data_parent(parent)
        size, md5, mtime_ns, inode = self._file_fingerprint(local_path)
        upload_key = hashlib.sha256(
            f"{parent}\0{name}\0{size}\0{md5}".encode("utf-8")
        ).hexdigest()
        if file_id is not None:
            existing = self.get_file(file_id)
            if existing.get("trashed") is True:
                raise DriveSafetyError("A trashed file cannot be overwritten.")
            self._verify_update_target(existing, file_id=file_id, parent=parent, name=name)
            response = self._upload_media(
                local_path,
                file_id=file_id,
                name=name,
                parent=parent,
                upload_key=upload_key,
                update=True,
            )
        else:
            with self._upload_lock(upload_key):
                idempotent = self._find_idempotent_upload(upload_key, parent)
                if idempotent is not None:
                    self._verify_upload_metadata(idempotent, parent=parent, name=name, size=size, md5=md5)
                    self._remove_upload_id(upload_key)
                    return idempotent
                same_name = self._children_by_name(parent, name)
                if same_name:
                    raise DriveConflictError(
                        "A same-name file already exists; pass its exact file_id to update it."
                    )
                reserved_id = self._stored_upload_id(upload_key)
                if reserved_id is not None:
                    try:
                        prior = self.get_file(reserved_id)
                    except DriveNotFoundError:
                        prior = None
                    if prior is not None:
                        if prior.get("trashed") is True:
                            self._remove_upload_id(upload_key)
                            reserved_id = None
                        else:
                            self._verify_upload_metadata(prior, parent=parent, name=name, size=size, md5=md5)
                            self._remove_upload_id(upload_key)
                            return prior
                if reserved_id is None:
                    reserved_id = self._generate_id()
                    self._save_upload_id(upload_key, reserved_id)
                try:
                    response = self._upload_media(
                        local_path,
                        file_id=reserved_id,
                        name=name,
                        parent=parent,
                        upload_key=upload_key,
                        update=False,
                    )
                except DriveConflictError:
                    recovered = self.get_file(reserved_id)
                    if recovered.get("trashed") is True:
                        self._remove_upload_id(upload_key)
                        reserved_id = self._generate_id()
                        self._save_upload_id(upload_key, reserved_id)
                        response = self._upload_media(
                            local_path,
                            file_id=reserved_id,
                            name=name,
                            parent=parent,
                            upload_key=upload_key,
                            update=False,
                        )
                    else:
                        self._verify_upload_metadata(recovered, parent=parent, name=name, size=size, md5=md5)
                        response = recovered
        current = local_path.stat()
        if (current.st_size, current.st_mtime_ns, current.st_ino) != (size, mtime_ns, inode):
            raise DriveIntegrityError("The local file changed during upload; verify the remote file before retrying.")
        result_id = response.get("id")
        if not isinstance(result_id, str) or not result_id:
            raise DriveAPIError("Google Drive upload response did not contain a file ID.")
        result = self.get_file(result_id)
        self._verify_upload_metadata(result, parent=parent, name=name, size=size, md5=md5)
        if file_id is None:
            self._remove_upload_id(upload_key)
        return result

    @staticmethod
    def _verify_update_target(
        metadata: dict[str, Any], *, file_id: str, parent: str, name: str
    ) -> None:
        if metadata.get("id") != file_id or metadata.get("name") != name:
            raise DriveConflictError("An update requires the exact existing file ID and filename.")
        if parent not in (metadata.get("parents") or []):
            raise DriveConflictError("An update cannot move a file to a different parent folder.")

    def download(self, file_id: str, path: Path) -> None:
        """Download one binary file to a new local path and verify its Drive MD5.

        @param file_id Explicit archive ID in backup mode or public/archive ID in sync mode.
        @param path Destination path that must not already exist.
        """
        metadata = self.get_file(file_id)
        if not metadata.get("mimeType") or metadata.get("mimeType") == _FOLDER_MIME:
            raise DriveSafetyError("Only binary Drive files can be downloaded by this method.")
        if metadata.get("mimeType", "").startswith("application/vnd.google-apps."):
            raise DriveSafetyError("Google Workspace documents require an explicit export format.")
        kind, is_root = self._tree_kind(file_id, metadata)
        if kind is None or is_root:
            raise DriveSafetyError("Downloads are limited to files beneath configured data roots.")
        if metadata.get("trashed") is True and kind != "archive":
            raise DriveSafetyError("Only trashed archive files may be downloaded for recovery.")
        expected_md5 = metadata.get("md5Checksum")
        expected_size = metadata.get("size")
        if not isinstance(expected_md5, str) or not expected_md5 or expected_size is None:
            raise DriveIntegrityError("Drive did not provide size and MD5 metadata for this binary file.")
        destination = Path(path).expanduser()
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists():
            raise DriveConflictError("The download destination must not already exist.")
        request = self._service.files().get_media(fileId=file_id, supportsAllDrives=True)
        fd, temp_name = tempfile.mkstemp(prefix=f".{destination.name}.", dir=destination.parent)
        temp_path = Path(temp_name)
        try:
            with os.fdopen(fd, "wb") as output:
                downloader = MediaIoBaseDownload(output, request, chunksize=self.chunk_size)
                done = False
                while not done:
                    _, done = downloader.next_chunk(num_retries=self.max_retries)
                output.flush()
                os.fsync(output.fileno())
            actual_size = temp_path.stat().st_size
            actual_md5 = self._local_md5(temp_path)
            if actual_size != int(expected_size) or actual_md5 != expected_md5:
                raise DriveIntegrityError("Downloaded bytes do not match Drive size and MD5 metadata.")
            try:
                os.link(temp_path, destination)
            except FileExistsError:
                raise DriveConflictError("The download destination appeared during transfer.") from None
            temp_path.unlink()
        except HttpError as exc:
            self._raise_api_error(exc)
        finally:
            try:
                temp_path.unlink()
            except FileNotFoundError:
                pass

    @staticmethod
    def _local_md5(path: Path) -> str:
        digest = hashlib.md5(usedforsecurity=False)
        with path.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
        return digest.hexdigest()

    def trash(self, file_id: str) -> None:
        """Move one explicitly named public-tree file to Drive trash.

        @param file_id Existing file or folder ID beneath `public.root_id` in sync mode.
        """
        if self.mode == "backup":
            raise DriveSafetyError("Backup mode cannot move Drive items to trash.")
        metadata = self.get_file(file_id)
        kind, is_root = self._tree_kind(file_id, metadata)
        if kind != "public" or is_root:
            raise DriveSafetyError("Only an explicit item beneath public.root_id can be moved to trash.")
        if metadata.get("trashed") is True:
            return
        self._api_call(
            self._service.files().update(
                fileId=file_id,
                body={"trashed": True},
                fields=_FILE_FIELDS,
                supportsAllDrives=True,
            )
        )

    def about(self) -> dict[str, Any]:
        """Return the authenticated user's Drive account and storage quota fields.

        @returns Native Drive about metadata, including `storageQuota` when available.
        """
        return self._api_call(
            self._service.about().get(fields="user,storageQuota,maxImportSizes,importFormats")
        )
