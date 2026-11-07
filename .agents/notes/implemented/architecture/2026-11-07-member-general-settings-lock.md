# Agent Note: Member general settings lock

Status: implemented

English | [中文](2026-11-07-member-general-settings-lock.zh.md)

## Problem

General settings let every tenant choose work details, collapse timing, folded replies, Coding Tools, busy Enter, and performance usage. A non-administrator tenant needs those six values fixed and the rows hidden, including when that person previously saved something else. An administrator keeps the rows and the saved values. The account that may open the Console is a different check from the tenant role that should see these rows.

## Decision

The lock is `ui-chat.memberGeneralLocked`. Its schema default is true only when the tenant process environment `DSH_GATEWAY_ADMIN` is the string `false`, the value [tenant launch](2026-09-27-administrator-only-model-picker.md) publishes from `isAdminIn` over `admin.roles`. Any other value, including an unset variable, leaves the rows editable, which is how desktop and standalone Web stay unchanged.

Schema validation drops a stored `memberGeneralLocked` before applying that default, so a profile copy cannot unlock or lock the tenant. The other six fields stay in the user document. While the projected flag is true, the chat, conversation, and developer-tool policies adopt Compact, completion, all replies, Coding Tools off, Steer (插话发送), and Compact, and their setters do not write. The four General rows that carry those fields are registered only while the flag is false. Link opening, appearance, font size, and shortcuts stay registered.

The flag is fixed when the tenant process starts. A role change applies the next time that process starts. The browser reads the projected boolean and does not call `whoami` for this decision.

## Alternatives considered

**Compare `whoami.role` with `admin`.** The current developer-access check does that, and it misses an administrator role whose name is not that string. It also treats the loading state as locked.

**Treat `whoami.console` as the business administrator.** That flag is the Console entry, and the client already refuses to treat it as business-admin access.

**Hide the rows and leave the saved values in effect.** The session would keep the member's previous work details, Coding Tools, busy Enter, and performance usage.

**Rewrite stored preferences.** Promoting the person to administrator would then show the forced values, and rolling the lock back would require another migration.

**Disable `ui-chat` or `ui-settings`.** Those plugins own the chat transcript and every other General row.

## Consequences

Members keep their previous document. After the role becomes administrator and the tenant process starts again, the rows show those saved values. Removing this lock restores the previous behavior without a data migration.

A gateway that no longer sets `DSH_GATEWAY_ADMIN` leaves every tenant unlocked, because an unset variable is the desktop case. The client also keeps the unlocked defaults until the first settings describe arrives, then snaps to the projected flag.
