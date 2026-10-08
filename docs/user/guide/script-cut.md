# Cut source actions to a script

English | [中文](script-cut.zh.md)

## Summary

Create a reference cut from one local video and a script, review each sentence against the source, and request a change in plain language. The final reference cut contains no captions or voice-over; the preview uses temporary captions and speech for review.

## Enable the workflow

Install Python 3.10+, FFmpeg and FFprobe. Install the [calculator requirements](../../../packages/media/script-cut/skill/requirements.txt) into the Python selected by `SCRIPT_CUT_PYTHON`. Choose a source directory, then launch the Web profile with the [script-cut overlay](../../../apps/cli/config/examples/script-cut/cordis.patch.yml):

```powershell
$env:SCRIPT_CUT_SOURCE_ROOT = 'D:/videos'
pnpm dsh web --patch apps/cli/config/examples/script-cut/cordis.patch.yml
```

Use a model that supports image input. The plugin supplies the current script-cut skill. Completed versions and imported sources remain under the Harness home's `script-cut` directory.

## Create and review a cut

Choose **Cut to script** in the composer, select one video or a recent source, and enter the script. Product roles and additional requirements are optional. Choose **Fill composer**, review or edit the generated request, then send it. The selected video remains attached. Ordinary chat can start the same workflow with a video path and script.

The task reports indexing, timing, selection, rendering and review stages. Essential missing facts require a question; the normal flow produces a preview directly. The model reads timestamped images, selects actions and checks both the sentence and cut-point images before publishing.

Open the right-sidebar review with **Open review** under the reply that handled the task, from its tool card, or from a recent source of this session in the composer dialog; recent sources show their creation time and owning session. Each sentence shows the selected action, reason and missing material. Rendering first aligns keywords that land more than 0.4 seconds from the voice by adjusting the selection, neighbouring cut points and speed within their limits. Remaining keyword timing offsets appear under the sentence; offsets over 0.7 seconds are marked because they block publication until recut or explained in the review notes, which appear under the version selector. The left player plays the delivered reference cut with a switchable review voice and captions. Play the sentence there, or the selected interval, action core and surrounding context in the source player. Other candidates expand on demand.

Choose **Modify sentence**, then choose another action, a better script match, a longer clip or a shorter clip. Alternatively, choose **Use this clip** beside a candidate. Additional text is optional. Choose **Fill composer**, review the request and send it; task, base version and sentence are filled automatically. Resolve existing composer content before filling. The current video remains playable while the replacement is built. A failed or stopped attempt retains the current version and permits retry.

Choose an earlier version to compare it; **Restore this version** changes the current selection without overwriting version files. Download the reference cut, cut record and EDL when satisfied. Downstream AI video generation is a separate request.

## Local execution limits

One Host process owns each configured task root. Each task processes one modification at a time. Recent sources can be reused across the local operator’s sessions; review and modification remain session-owned. Refresh can reopen published results; restart interrupts unfinished calculations, which can be retried. [Runtime configuration](../../../packages/media/script-cut/README.md) owns source access and process budgets.
