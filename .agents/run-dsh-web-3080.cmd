@echo off
cd /d D:\hyk_sort\apps\deepseek-harness
"C:\Program Files\nodejs\node.exe" --import tsx apps/cli/src/bin.ts web --patch examples/web-cordis/product-pipeline.cordis.yml --no-open --trusted-host 192.168.1.198 > D:\hyk_sort\apps\deepseek-harness\._web_lan_restart.log 2>&1
