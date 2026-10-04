/** Deterministic replay checkpoints for the hat-template result and review notice. */
export const name = 'hat-session-fixture'
const recorded = new WeakSet()
const checkpoints = [
  {
    "jobId": "c6492638-3d6a-4e5b-96ee-2106eb7e334a",
    "prompt": "Replace only the head-worn cap with the product cap. Keep handheld hats unchanged.",
    "aspectRatio": "portrait",
    "resolution": "480p",
    "duration": 10,
    "content": [
      {
        "type": "image",
        "attachment": {
          "attachmentId": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "mediaType": "image/png",
          "bytes": 68,
          "width": 1,
          "height": 1,
          "name": "cap.png"
        }
      },
      {
        "type": "file",
        "attachment": {
          "attachmentId": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "name": "reference.mp4",
          "bytes": 12
        }
      }
    ],
    "remake": {
      "templateId": "hat-reference-v1",
      "stage": "preparing",
      "audio": "none",
      "lipSync": "unreviewed",
      "sourceStartSeconds": 0
    },
    "status": "running"
  },
  {
    "jobId": "c6492638-3d6a-4e5b-96ee-2106eb7e334a",
    "prompt": "Replace only the head-worn cap with the product cap. Keep handheld hats unchanged.",
    "aspectRatio": "portrait",
    "resolution": "480p",
    "duration": 10,
    "content": [
      {
        "type": "image",
        "attachment": {
          "attachmentId": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "mediaType": "image/png",
          "bytes": 68,
          "width": 1,
          "height": 1,
          "name": "cap.png"
        }
      },
      {
        "type": "file",
        "attachment": {
          "attachmentId": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "name": "reference.mp4",
          "bytes": 12
        }
      }
    ],
    "remake": {
      "templateId": "hat-reference-v1",
      "stage": "references",
      "audio": "original",
      "lipSync": "unreviewed",
      "sourceStartSeconds": 0,
      "analysis": "{\"supported\":true,\"productDescription\":\"brown cap\",\"motionPrompt\":\"0-10s: presenter raises a white cap.\",\"keyFrameSeconds\":[8]}",
      "referencePrompt": "Replace only the head-worn cap; preserve the handheld white cap."
    },
    "status": "running"
  },
  {
    "jobId": "c6492638-3d6a-4e5b-96ee-2106eb7e334a",
    "prompt": "Replace only the head-worn cap with the product cap. Keep handheld hats unchanged.",
    "aspectRatio": "portrait",
    "resolution": "480p",
    "duration": 10,
    "content": [
      {
        "type": "image",
        "attachment": {
          "attachmentId": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "mediaType": "image/png",
          "bytes": 68,
          "width": 1,
          "height": 1,
          "name": "cap.png"
        }
      },
      {
        "type": "file",
        "attachment": {
          "attachmentId": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "name": "reference.mp4",
          "bytes": 12
        }
      },
      {
        "type": "file",
        "attachment": {
          "attachmentId": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
          "name": "hat-reference-10s-480p.mp4",
          "bytes": 12
        }
      }
    ],
    "remake": {
      "templateId": "hat-reference-v1",
      "stage": "review",
      "audio": "original",
      "lipSync": "unreviewed",
      "sourceStartSeconds": 0,
      "analysis": "{\"supported\":true,\"productDescription\":\"brown cap\",\"motionPrompt\":\"0-10s: presenter raises a white cap.\",\"keyFrameSeconds\":[8]}",
      "referencePrompt": "Replace only the head-worn cap; preserve the handheld white cap."
    },
    "status": "succeeded"
  }
]
export function apply(ctx) {
  ctx.on('agent/request', async ({ agent }, next) => {
    if (agent !== undefined && !recorded.has(agent.session)) {
      recorded.add(agent.session)
      for (const checkpoint of checkpoints) agent.session.append('video/generation', checkpoint)
    }
    return next()
  })
}
