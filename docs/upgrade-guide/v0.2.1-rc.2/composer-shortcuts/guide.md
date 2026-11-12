---
kind: upgrade-guide
description: "Composer tool chips move from an always-visible idle row to pinned shortcuts and the More menu."
---
# Composer tools use pinned shortcuts and More

English | [中文](guide.zh.md)

## Change

Previously, every registered `conversation.input.left` tool chip appeared in the idle composer row. The Web composer now shows `pinnedToolIds` in a single shortcut row and exposes other tools from **More**. A focused unpinned tool remains visible until its mode exits. The Host-backed Conversation setting is managed in **Settings → Shortcuts**; the Web composition supplies the initial pins. Custom Web profile authors and third-party chip authors are affected. `conversation.input.left` now supplies `registerActivation`; **More** calls this registration to run the same synchronous activation gesture as the idle chip. This preference is not stored in Session data.

## Migration

1. In each Web profile or overlay that supplies `ui-conversation` configuration in `cordis.yml`, set `pinnedToolIds` to the tool ids that should appear in the idle row. Include the complete desired list when replacing the composition config. Set `pinnedToolIds: []` for no idle pins; a currently focused tool still stays visible until it exits. Otherwise, keep the Web composition defaults: `image2`, `image-to-prompt`, and `video-to-prompt`.
2. In each third-party `conversation.input.left` component, register the exact synchronous activation callback used by its idle chip and let the component effect dispose the registration:

   ```tsx
   useEffect(() => registerActivation(activate), [registerActivation, activate])
   ```

3. Run the Web profile and confirm the chosen pins appear in the row and the remaining tools appear in **More**. Activate a custom chip from **More** and confirm it performs the same action as its idle chip. Change pins in **Settings → Shortcuts**, reload, and confirm the saved pins remain. No Session-data migration is required.
