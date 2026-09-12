@echo off
cd /d D:\workspace\DeepSeek_Harness
start "" /min "C:\Program Files\nodejs\node.exe" --import tsx/esm apps/cli/src/bin.ts web --patch examples/web-cordis/product-pipeline.cordis.yml --no-open --trusted-host 192.168.1.198 1> ._web_lan.stdout.log 2> ._web_lan.stderr.log
