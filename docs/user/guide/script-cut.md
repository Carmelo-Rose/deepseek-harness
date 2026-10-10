# Spoken-pause trimming and script-based source selection

English | [中文](script-cut.zh.md)

## Summary

Create a reference cut from one local video and a script, or remove pauses and retakes from spoken footage. Review the result against its source and request changes in plain language. Reference cuts contain no temporary captions or review voice; pause-trimmed cuts retain the original audio.

## Enable the workflow

Install Python 3.10+, FFmpeg and FFprobe. Install the [calculator requirements](../../../packages/media/script-cut/skill/requirements.txt) into the Python selected by `SCRIPT_CUT_PYTHON`; when that variable is unset the executable name is `python`. The Web profile includes this workflow. `SCRIPT_CUT_SOURCE_ROOT` optionally adds one source directory, and uploaded attachments are accepted without it:

```powershell
$env:SCRIPT_CUT_SOURCE_ROOT = 'D:/videos'
pnpm dsh web
```

Use a model that supports image input. The plugin supplies the current script-cut skill. Completed versions and imported sources remain under the Harness home's `script-cut` directory.

## Create and review a cut

Click the **Trim spoken pauses** chip in the composer, choose one video and send the prefilled request. No script is needed: this entry uses the packaged pause-trim workflow and does not ask the model to match script words to visual actions. The cut retains the original audio and follows the skill's pause and retake handling. The model still invokes the tool and reviews cut-point images before publication. Ordinary chat can request the separate script-action workflow with a video and full script; reuse an earlier source by saying so in chat.

A trim request shows progress while it runs. The finished conversation shows one result card: a playable video, Download, and one line from the source duration to the cut duration. Details stays collapsed and holds the review notes, cut-point image, retake notes, other versions and the version menu. A failure shows one reason and Retry. The chat reply is one or two sentences. When a retake is detected, the delivered cut keeps the later take. The model reads every cut-point image before publication. Request a correction in chat with source-time `keep` or `drop` intervals.

For pick mode, open the right-sidebar review with **Open review** under the reply that handled the task, or from its tool card. Each sentence shows the selected action, reason and missing material. Rendering first aligns keywords that land more than 0.4 seconds from the voice by adjusting the selection, neighbouring cut points and speed within their limits. Remaining keyword timing offsets appear under the sentence; offsets over 0.7 seconds are marked because they block publication until recut or explained in the review notes, which appear under the version selector. The left player plays the delivered reference cut with a switchable review voice and captions. Play the sentence there, or the selected interval, action core and surrounding context in the source player. Other candidates expand on demand.

Choose **Modify sentence**, then choose another action, a better script match, a longer clip or a shorter clip. Alternatively, choose **Use this clip** beside a candidate. Additional text is optional. Choose **Fill composer**, review the request and send it; task, base version and sentence are filled automatically. Resolve existing composer content before filling. The current video remains playable while the replacement is built. A failed or stopped attempt retains the current version and permits retry.

Choose an earlier version to compare it; **Restore this version** changes the current selection without overwriting version files. Download the reference cut, cut record and EDL when satisfied. Downstream AI video generation is a separate request.

## Local execution limits

One Host process owns each configured task root. Each task processes one modification at a time. Recent sources can be reused across the local operator’s sessions; review and modification remain session-owned. Refresh can reopen published results; restart interrupts unfinished calculations, which can be retried. Speech transcription uses Windows System.Speech; when speech has no transcript, the model asks before choosing a workflow. [Runtime configuration](../../../packages/media/script-cut/README.md) owns source access and process budgets.
