# Agent Note: Image-to-prompt Web promotion

Status: implemented

English | [中文](2026-09-03-image-to-prompt-web-promotion.zh.md)

## Problem

`image_to_prompt` was a public package but only a product-pipeline overlay mounted it. The overlay carried a duplicate entry once `dsh-web-app` adopted the tool, and the package could send a compiled credential when no deployment credential was configured. Web users also had no composer action that prepared the attached-image request.

## Decision

`dsh-web-app` mounts `tool-image-to-prompt` with `ARK_API_KEY` and includes `ui-image-to-prompt` in its browser roster. The tool accepts a non-empty literal `apiKey` or its configured environment variable and otherwise fails before a vendor request. The product-pipeline overlay patches the official row's deployment-specific endpoint instead of inserting a second row.

`ui-image-to-prompt` owns one localized `conversation.input.left` chip. Selecting it writes the locale-owned reverse-prompt request to the draft and selects the shared composer focus; attachment and submission remain ordinary user actions.

## Alternatives considered

- **Keep the compiled credential for local convenience** — rejected because a default-shipped tool cannot contain a deployable vendor credential; missing configuration must be observable before network I/O.
- **Keep the overlay insertion beside the bundle row** — rejected because Cordis patch application retains both rows with the same id rather than replacing one with the other.
- **Add a feature-specific hero action** — rejected because the composer tool row is the existing extension point and keeps generic conversation UI independent of this tool.

## Consequences

The Web profile exposes reverse prompting by default, but an unconfigured `ARK_API_KEY` produces a clear tool error instead of a vendor request. The product-pipeline deployment preserves its specialized endpoint configuration. Component and Loader-composition tests pin the chip draft, focus routing, and disposal; tool tests pin credential rejection before `fetch`.
