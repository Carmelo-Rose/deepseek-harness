/**
 * Export regression PNGs for 329a9759-slot3 gold standard.
 */
import { exportRegressionEntry } from './regression.ts'

await exportRegressionEntry({
  v1Path: '/Volumes/picture/型麦-得物-品牌/【详情页】-待审/123/主图/329A9759_slot3.png',
  goldId: '329a9759-slot3',
  stem: '329A9759_slot3',
  requestTag: 'export9759',
  copyFrom: '329a9997-slot3',
})
