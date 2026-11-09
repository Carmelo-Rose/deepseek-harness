---
kind: upgrade-guide
description: "Product-compliance no longer adds a WeCom recipient when wecomRecipients is empty."
---

# WeCom forwarding no longer inserts a recipient

English | [中文](guide.zh.md)

## Change

`forwardOptions` used to append one WeCom row labeled 何盈快 when `wecomRecipients` did not already contain that label. Its UserID came from `PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI` and was empty when that variable was unset. An empty `wecomRecipients` list now stays empty. Configured rows are unchanged. A WeCom demo send still returns a demo result and does not call WeCom. The test-mode line appears only on the WeCom channel. The visible-department list and workbench sharing are unchanged.

The optional inspection overlay still contains one explicit `wecomRecipients` row. Hosts that load that overlay keep that row. Hosts that left the list empty and relied on the inserted row no longer receive it.

## Migration

1. Open the Host's `@deepseek-ai/dsh-product-compliance` configuration. If `wecomRecipients` already names every person who should appear when WeCom credentials are absent, leave it. The example overlay's existing row is that explicit list.
2. If the list is empty and that person is still required, add `{ label, userId }` to `wecomRecipients`. Put the address-book UserID in `userId`. Do not use the display name as the UserID. Restart the Host after changing the overlay or the variable the overlay reads.
3. Confirm `forwardOptions` while WeCom credentials are unset: `wecom` equals the configured rows and `wecomReady` is false. With credentials set and test mode off, `wecom` is still the visible department, not `wecomRecipients`.
