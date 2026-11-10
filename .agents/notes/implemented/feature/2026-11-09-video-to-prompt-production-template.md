# Agent Note: Video reverse-prompt answer reshaped for production use

Status: implemented

English | [中文](2026-11-09-video-to-prompt-production-template.zh.md)

## Problem

`video_to_prompt` produced a breakdown a video producer could read but not act on. Four gaps, all visible against the shipped result card:

The card's handoff wrote one paragraph into the video composer and left the composer at its defaults — landscape, 768p, five seconds. A thirty-second vertical commerce clip became a five-second landscape generation. The paragraph also described the whole video's multi-shot edit, while the configured generator accepts one segment of at most fifteen seconds, so the single prompt the card handed over could not describe anything that generator could produce.

The answer served one-to-one recreation only. Producers replace the subject — the product, the person, the spoken lines — and keep the structure. The shipped answer mixed the reusable skeleton (shot order, camera movement, lighting, pace) and the replaceable content into one natural-language paragraph, so separating them was manual work.

The spoken lines, the most valuable asset in a commerce clip, were one sub-field of the table's audio column, sharing a cell with the BGM beat and the sound effects.

The answer carried no feasibility read, so a producer would spend generation budget on shots that cannot be recreated — a real face in close-up speaking, complex hand motion, a readable brand mark. Riding alongside all of it, the English half doubled the answer's length, latency, token cost, and session-log bytes, while the parser read only the `[CN]` half and no surface displayed the other.

## Decision

Reshape the answer around what a producer does next, appending to the migrated wording rather than rewriting it.

**Pinned core, appended sections.** `src/prompt.ts` keeps the migrated opening paragraphs, `逐镜头拉片`, `总结`, `可复用视频生成提示词`, and the whole English half byte-for-byte; the wire fixture still asserts the first line, so it is pinned twice over. Four sections are appended: `口播文案` (a verbatim per-shot transcript, one `S<镜号>：` line per shot), `复刻可行性` (a whole-video verdict plus one line per risky shot with its reason and fallback), `逐镜头生成提示词` (one line per shot, visible things only), and a trailing fenced block whose info-string is `video-spec`. The reusable-prompt paragraph gains one appended sentence establishing the `<商品>` and `<人物>` placeholder convention, which is what separates the skeleton from the replaceable subject.

**The machine-readable block carries one fact.** The `video-spec` fence holds `{"aspect":"portrait"|"landscape"}` and nothing else. Everything else the handoff needs is derivable, so asking for it would create a second source of truth that can only drift — and drift between the model's arithmetic and the code's would need an arbitration rule. `parseVideoPrompt` lifts the fence out before any section is read, so its JSON never reaches a copy button. A malformed, absent, or out-of-enum block degrades to `aspect: ''`, losing the prefill alone; this is a partial reversal of [the migration note's rejection of structured output](2026-09-06-video-to-prompt-migration.md), which weighed turning the *whole* answer into JSON, where one formatting drift would destroy the entire call.

The block is identified by its info-string first and by its content second. A live omni call answered with a plain `json` fence holding the right object, so an unnamed fence that validates is accepted as the spec and stripped, while one that does not validate is left in the answer where the producer can see it. Only a block that validates is ever removed, so an unrelated code block survives. The instruction now spells the fence out as a three-line example rather than naming its info-string in prose; naming it alone was what produced the drift.

**Grouping is code, not the model.** `planGroups` packs adjacent rows while their durations stay within `MAX_GROUP_SECONDS` — 15, mirroring the generator's duration contract rather than tuning it — clamps a longer single shot into its own group, and rounds each group's total up to whole seconds. Every row must carry a positive duration: a partial plan would silently omit shots, which is worse than no plan, so one unparseable cell yields `groups: []` and the card falls back to the whole-video handoff it has always had.

**Group prompts are assembled, not written.** The model contributes one line per shot; the skeleton around those lines is a pinned code constant, following `hatVideoPrompt()` in this repository. A missing line falls back to that row's own `画面内容` cell — the same model's description of the same shot, so the currency stays consistent. A model-written paragraph per group has no degraded form: a drifted paragraph cannot be repaired back into structure.

**The aspect comes from the model.** Of the three video sources, a direct http(s) link never reaches this process as bytes, a resolved share page arrives as bytes from a seam that reports no dimensions, and only a local `videoPath` is read here. The model is the one observer present on all three. `hat-remake` probes with ffprobe because it owns the bytes and is about to spend money; this tool owns no bytes, and the value it would learn is a prefill the user reads and can change before paying.

**English becomes opt-in.** A `bilingual` argument restores the `[CN]` and `[EN]` structure; the default emits the Chinese sections with no language marker. `chineseRegion()` is unchanged — it already returned the whole text when the marker was absent — so one function serves the bilingual mode, the default mode, and the bilingual answers already persisted in older sessions.

**A `view` argument carries the producer's genre.** `commerce`, `showcase`, `narrative`, and `tutorial` each append one emphasis paragraph after the pinned preamble. The base instruction never branches, and `view` composes with the existing free-text `focus`. The enum lives in the tool schema, so it is part of the argument contract rather than a deployment tunable, and `tool/call` logs it.

**The summary block keeps its currency.** `splitRegion` now closes the summary at the first appended section. Without that bound the summary block — the text the card's copy action hands out — would absorb the transcript and every per-shot prompt line, exceeding `MAX_SECTION_CHARS` on any real video and copying content its own module does not display.

## Alternatives considered

- **Identify the machine-readable block by its info-string alone.** Rejected after a live omni call answered with a plain `json` fence: the aspect was right and only the fence's name had drifted, which would have silently cost the orientation prefill on every such answer. Content-based acceptance keeps the named fence authoritative while a renamed one still works.
- **Describe the fence in prose instead of showing it.** Rejected for the same reason. The instruction originally asked for "a code block whose info-string is `video-spec`", and the model answered with `json`; spelling the block out as a literal three-line example is what made it comply.
- **Report the group boundaries and total duration in the spec block too.** Rejected. Both are pure functions of the shot table's duration column, which the same answer already carries. Duplicating them buys nothing and creates the one failure this design avoids: two numbers that disagree, with no principled way to pick.
- **Emit the whole answer as JSON.** Rejected, and the migration note's rejection of it still stands for the form it weighed. What changed is the blast radius, not the verdict on JSON: the free-text sections stay free text and keep the migrated wording that produced usable breakdowns, and the one structured part is a trailing block whose loss costs a prefill.
- **Probe the aspect with ffprobe.** Rejected. It would need a subprocess dependency and a temporary file in a tool that is deliberately stateless, or a widened `ctx.videoResolve` contract, all to learn a value the user can see and correct in the composer before paying.
- **Keep the English half on by default.** Rejected. No parser read it and no surface displayed it, so it was pure cost — roughly double the output tokens, the wait, and the persisted result.
- **Route the genre through the existing `focus` string.** Rejected. `focus` is free text the model composes; the four genres are a closed set with pinned wording. Folding them together would lose both the enum's validation and the ability to send a genre and a focus at once.
- **Ask the model for one prompt paragraph per group.** Rejected. It would have to do the grouping arithmetic this design deliberately keeps in code, repeat the style description once per group, and leave no recoverable structure when a paragraph drifts.
- **Leave the appended sections inside the summary block.** Rejected. The summary block is a copy currency, and a currency that silently grows to hold the transcript and every prompt line stops matching what its module shows.

## Consequences

The default answer is roughly half its former length and the producer gets four things the old one did not: a transcript that can be lifted out and rewritten, a feasibility read that says which shots to spend on, per-shot prompt lines with the replaceable subject already isolated behind a placeholder, and a segmented plan whose durations fit the generator. The card can now prefill the composer's orientation and a group's duration instead of leaving them at defaults, which is [the handoff's own decision](2026-11-09-video-prompt-group-handoff.md).

The cost is a second kind of text in `src/prompt.ts`. The file now holds migrated wording that must not be paraphrased alongside wording this repository owns, and the module JSDoc is the only thing saying which is which. The appended sections are also a standing obligation: a producer-facing change to the answer's structure has to keep the parser, its bounds, the two fixtures, and the recorded snapshot in step.

The `video-spec` block is a new model-visible output with no session event of its own, which is acceptable because it arrives inside the answer text that `output.render` already returns verbatim — the model-visible result and the logged result remain the same bytes. Its parsed form rides `presentationMeta` under the existing bounds, with three new caps (`MAX_SHOT_PROMPT_CHARS`, `MAX_GROUPS`, `MAX_GROUP_PROMPT_CHARS`) for the same reason the old ones exist: that value is persisted and crosses the WebSocket mux.

`VIDEO_OMNI_PROMPT` is no longer exported; nothing outside the package imported it. `instruction` gained an options parameter and `VideoPromptAnalysisService.analyze` takes an options object in place of a bare focus string, which is a breaking change to both public surfaces.

## Verification

`tool-video-to-prompt.spec.ts` pins every degradation path: an absent, malformed, out-of-enum, and key-less spec block; a fence echoed twice, where the last one wins; unknown keys stripped rather than rejected; each appended section absent on its own; a prompt line naming a shot the table does not have; a shot label with no digits; a bullet-prefixed line; all three new caps; group packing at the ceiling, one tenth over it, a single shot past it, a fractional total, a zero duration, a duration that overflows to infinity, and a table with no numbers at all. `instruction()` is asserted for both language modes, every `view`, and the focus composition, and for the first line the wire fixture depends on.

The loader composition's report now carries the aspect, the group count, the first group's bounds and duration, and the fact that the summary block excludes the appended sections, so a green run asserts the whole protocol rather than the table alone. Both vendor fixtures emit the new Chinese-only shape.

Every fixture answer in the repository is hand-written, so none of them can show whether a real omni model follows the reshaped instruction. One live call against the deployed endpoint and model, with a generated three-second vertical clip inlined as a data URL, is what caught the `json` fence drift above and what confirms the rest: the model emitted all four appended sections, used the `S<镜号>：` line format in both per-shot sections, labeled its single shot `S01` rather than `1`, reported `portrait` for the vertical frame, and marked the silent clip `（无人声）`. The derived plan came back as one segment of three seconds from a 2.97-second shot, and the decorated two-digit shot label aligned with its prompt line.
