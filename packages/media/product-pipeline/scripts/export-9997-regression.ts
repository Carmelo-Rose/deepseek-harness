/**
 * Export regression PNGs for 329a9997-slot3 gold standard.
 */
import { exportRegressionEntry } from './regression.ts'

await exportRegressionEntry({
  v1Path: '/Volumes/picture/型麦-得物-品牌/【详情页】-待审/测试222/主图/329A9997_slot3.png',
  goldId: '329a9997-slot3',
  stem: '329A9997_slot3',
  requestTag: 'export9997',
  copyFrom: '329a4391-slot3',
})
