/** Published maintenance information from Grsai's model catalog. */
export interface GrsaiModelStatus {
  /** Vendor model name, including its route suffix. */
  readonly model: string
  /** `available` means the vendor has not marked maintenance, not a successful generation probe. */
  readonly status: 'available' | 'maintenance' | 'unknown'
  /** Vendor maintenance explanation, without interpreting generation failures. */
  readonly message: string
}

/** Host-wide catalog observation; timestamps are Unix milliseconds. */
export interface GrsaiModelStatusSnapshot {
  /** Public vendor page where an operator can verify the announcement. */
  readonly sourceUrl: string
  /** IANA timezone used for the daily checks. */
  readonly timeZone: string
  /** Configured local check times in HH:mm format. */
  readonly dailyTimes: readonly string[]
  /** Last successful catalog synchronization, or null before any success. */
  readonly checkedAt: number | null
  /** True after a failed check or when the successful observation expired. */
  readonly unknown: boolean
  /** Earliest future scheduled check. Startup also performs a check. */
  readonly nextCheckAt: number
  /** Image models in the vendor catalog; absent models have unknown status. */
  readonly models: readonly GrsaiModelStatus[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The observed vendor catalog changed or its scheduled check failed.
     * @mode emit
     */
    'grsai-model-status/changed': () => void
  }
}
