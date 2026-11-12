# Agent Note: Self-service fixed-master product templates

Status: implemented
Archived: 2026-10-18

English | [中文](2026-10-16-product-set-self-service-fixed-masters.zh.md)

## Problem

Business teams supply page images and sometimes a workbook for product detail sets. A free-form document cannot reliably specify every page's order, protected wording, logos, and replaceable pixels. Publishing a model-produced candidate directly would make pose drift, edge gaps, or unverified claims a formal template. Committing each new bundle through a product-code change also makes routine style intake depend on a release.

## Decision

The product-set authoring page accepts a structured, ordered fixed-master detail specification. A workbook supplies suggestions; the submitted form owns the page count, geometry, pose instructions, fixed text/logo rectangles, and replacement regions. Drafts stay in a private persistent directory. An internal reviewer corrects each proposed mask, inspects a real model sample against its original at full size, and records pose, edge, text, logo, and claim checks. Model output is a candidate, never an approval.

The Host reserves paid preview submissions against a deployment limit before calling the existing detail image channel. Publication requires every page to pass, verifies asset hashes and unchanged pixels outside each mask, then installs an immutable `managed-*` bundle and updates an active shelf index. Managed outputs use PNG so fixed pixels survive production composition. Old bundles remain addressable by `workflowId` for in-flight jobs and rollback. A changed paid model or prompt prevents an old managed version from appearing on the shelf until a new version receives full visual acceptance. Main images and SKU use their existing paths.

## Alternatives considered

**Let an agent develop and publish directly from an arbitrary workbook.** Rejected because the workbook does not establish an executable mask or page-by-page acceptance decision; model success cannot verify edge continuity or claims.

**Extend Image2 `baseImages` authoring.** Rejected because Image2 ships client slot masters, while product-set details have variable page geometry, fixed overlays, durable jobs, and a formal shelf.

**Commit every new detail bundle with a product release.** Rejected for fixed-master details because the verified managed bundle format already carries the data the runtime needs. Renderer changes still require code.

## Consequences

Business intake can publish a reviewed fixed-master version without another product build. The review key and single Host writer remain deployment responsibilities. Original pages, masks, masters, overlays, and previews consume persistent storage; paid previews consume the configured budget even when the vendor outcome is unknown. An incompatible model or prompt blocks an old managed version instead of silently reusing its approval.
