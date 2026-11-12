---
kind: upgrade-guide
description: "A failed dsh shutdown now reports an error and exits nonzero."
---

# Handle shutdown failure exit codes

English | [中文](guide.zh.md)

## Change

A `dsh` process previously exited with its requested status even when shutdown failed. A disposal failure or timeout now appears on stderr and exits with status 1 when the requested status was 0; a timeout can leave pending work unsaved. Existing nonzero requested statuses are retained. Supervisors and scripts that expect a successful `SIGTERM` exit are affected when disposal fails.

## Migration

1. Update the supervisor or script that launches `dsh` to treat a nonzero exit after `SIGTERM` as a shutdown failure, and retain stderr for the reported error.
2. Stop the service in a controlled environment and check its recorded exit status and stderr; a successful shutdown still exits 0 after `SIGTERM`.
