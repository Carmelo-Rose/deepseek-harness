# Show Grsai model maintenance

English | [中文](grsai-model-status.zh.md)

Use this optional overlay when your image-generation deployment uses Grsai and tenants need to see the vendor's maintenance announcements before generating. The existing `MONO_IMAGE_BASE_URL` must identify your configured generation endpoint; the monitor's anonymous catalog check needs no API key and creates no billable image.

From the repository, launch the shipped Web profile with the overlay:

```sh
pnpm dsh web --patch apps/cli/config/examples/grsai-model-status/cordis.patch.yml --no-open
```

The overlay synchronizes at startup and daily at 09:00, 13:00, and 16:00 in `Asia/Shanghai` (UTC+8). Keep the Host running for scheduled checks. In Image2, open the model picker: maintenance appears beside the model name as “🔧 Under maintenance”; normal models show only their names. Announced maintenance routes cannot be selected or submitted for new generation; already-submitted tasks can still recover their results.

A failed check or an observation older than 24 hours displays unknown status and permits generation. A model without a maintenance announcement is not a verified successful generation. See [monitor configuration and limitations](../../packages/media/grsai-model-status/README.md) to change local times, timezone, request deadline, or observation age.
