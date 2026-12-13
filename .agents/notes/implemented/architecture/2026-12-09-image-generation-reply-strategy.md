# Agent Note: Select asynchronous image collection by request

Status: implemented

English | [中文](2026-12-09-image-generation-reply-strategy.zh.md)

## Problem

An open Grsai generate connection can reach a proxy read timeout during a 4K render. Image batches increase the number of connections exposed to that timeout. An accepted task ID lets a consumer collect the original result after a restart.

## Decision

The [image-generation kernel](../../../../packages/media/image-generation/README.md) chooses the reply mode from the effective size and the batch. It reads the size before encoding pixel dimensions for the vendor. Image2 supplies batch membership for comparisons because each reference model has its own request. Request and deployment overrides take precedence.

## Alternatives considered

**Always synchronous.** A proxy can close the connection before the vendor returns a task ID, leaving the consumer unable to collect the original result.

**Always asynchronous.** Each ordinary single image requires a separate query even when the direct response would arrive within the proxy budget.

## Consequences

Each accepted asynchronous slot has its own polling traffic and collection deadline. A confirmed moderation rejection ends collection and records a terminal outcome in the product pipeline. A lost submission response leaves the caller without an ID and can require manual reconciliation before another submission.
