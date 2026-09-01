@echo off
rem Start the LAN multi-tenant gateway detached (login + per-user dsh web backends).
rem Single-user fallback remains start-web-lan-detached.cmd; do not run both on one port.
rem Logs: ._gateway.stdout.log / ._gateway.stderr.log here; per-tenant backend logs land
rem in <tenant root>\<user>\gateway-backend.log.
cd /d "%~dp0"
start "" /min "C:\Program Files\nodejs\node.exe" --import tsx/esm gateway/src/bin.ts serve 1> ._gateway.stdout.log 2> ._gateway.stderr.log
