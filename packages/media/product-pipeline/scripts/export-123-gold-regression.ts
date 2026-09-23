/**
 * Export regression PNGs for folder 123 gold standards (6 frames).
 */
import path from 'node:path'
import { exportRegressionEntry } from './regression.ts'

const mainDir = '/Volumes/picture/型麦-得物-品牌/【详情页】-待审/123/主图'

const ENTRIES = [
  { goldId: '329a0010-slot1', stem: '329A0010_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0003-slot1', stem: '329A0003_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0022-slot1', stem: '329A0022_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0011-slot2', stem: '329A0011_slot2', layerPrefix: '329A8209' },
  { goldId: '329a0004-slot2', stem: '329A0004_slot2', layerPrefix: '329A8209' },
  { goldId: '329a0005-slot3', stem: '329A0005_slot3', layerPrefix: '329a9997-slot3' },
] as const

for (const entry of ENTRIES) {
  await exportRegressionEntry({
    v1Path: path.join(mainDir, `${entry.stem}.png`),
    goldId: entry.goldId,
    stem: entry.stem,
    requestTag: 'export123',
    copyFrom: entry.layerPrefix,
  })
}
