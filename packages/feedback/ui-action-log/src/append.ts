/**
 * Append-only writer for `storages/ui_actions.jsonl`.
 * @module @deepseek-ai/dsh-ui-action-log/append
 */

import { mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Directory mode for a newly created `storages/` directory. Matches other storage files. */
const DIRECTORY_MODE = 0o700

/** File mode for a newly created log. Existing permissions are left unchanged. */
const FILE_MODE = 0o600

/**
 * Create the parent directory when it is missing, then append one newline-terminated line.
 * Does not read or rewrite earlier lines.
 * @param path - Absolute log path.
 * @param line - JSON object text without a trailing newline.
 * @returns Resolves after the bytes are written.
 */
export async function appendUiActionLine(path: string, line: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: DIRECTORY_MODE })
  const handle = await open(path, 'a', FILE_MODE)
  try {
    await handle.appendFile(`${line}\n`, 'utf8')
  } finally {
    await handle.close()
  }
}
