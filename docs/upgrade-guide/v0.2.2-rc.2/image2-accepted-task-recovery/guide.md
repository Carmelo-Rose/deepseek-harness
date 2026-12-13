---
kind: upgrade-guide
description: "Image2 collects accepted tasks after a timeout instead of re-submitting them."
---

# Image2 collects accepted tasks after a timeout

English | [中文](guide.zh.md)

## Change

Image2 keeps an accepted image task pending after a collection timeout and queries its existing vendor task id. `retrySlot` also queries an unconfirmed task instead of submitting a new image. `regenerate` rejects jobs with an unconfirmed outcome. A submission whose acceptance is unknown has no safe automatic retry.

## Migration

1. Clients should allow an Image2 job to remain pending while the provider finishes and consume its later progress and end events.
2. For an older failed slot with a task id, call `retrySlot` to query that task. Submit a new generation only after the provider confirms the original failed.
3. When acceptance is unknown and no task id was returned, check the provider before making a new request. An explicit vendor failure permits retry. Do not roll back to an older Image2 host while tasks remain unconfirmed: older hosts may submit a new task on retry.
