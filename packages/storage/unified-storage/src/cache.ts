/** The publisher alone holds Redis credentials and writes shared pages. */
import { createClient, type RedisClientType } from '@redis/client'
import { digest, type Tuning } from './settings.ts'

// One atomic operation accounts for expiry, explicit removal, and LFU eviction.
// The score sets contain digests only. Expired values disappear via Redis TTL.
const script = `
local prefix, sizes, freq, expiry, ledger = unpack(KEYS)
local op, field, value = ARGV[1], ARGV[2], ARGV[3]
local ttl, quota, cap, now = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
local used = tonumber(redis.call('HGET', ledger, prefix) or 0)
local total = tonumber(redis.call('HGET', ledger, 'total') or 0)
local evicted = 0
local function remove(k)
  local n = tonumber(redis.call('HGET', sizes, k) or 0)
  redis.call('DEL', prefix..k)
  redis.call('HDEL', sizes, k)
  redis.call('ZREM', freq, k)
  redis.call('ZREM', expiry, k)
  used = math.max(0,used-n)
  total = math.max(0,total-n)
  evicted = evicted+1
end
local function save()
  if used == 0 then redis.call('HDEL',ledger,prefix)
  else redis.call('HSET',ledger,prefix,used) end
  if total == 0 then redis.call('HDEL',ledger,'total')
  else redis.call('HSET',ledger,'total',total) end
end
local old = redis.call('ZRANGEBYSCORE',expiry,'-inf',now,'LIMIT',0,128)
for _,k in ipairs(old) do remove(k) end
local result = false
if op == 'clear' then
  for _,k in ipairs(redis.call('ZRANGE',freq,0,127)) do remove(k) end
elseif op == 'put' then
  local bytes = string.len(value)+string.len(prefix)+string.len(field)+256
  if bytes <= quota and bytes <= cap and redis.call('EXISTS',prefix..field) == 0 then
    if redis.call('HEXISTS',sizes,field) == 1 then remove(field) end
    for i=1,128 do
      if used+bytes <= quota then break end
      local first = redis.call('ZRANGE',freq,0,0)[1]
      if not first then break end
      remove(first)
    end
    if used+bytes <= quota and total+bytes <= cap then
      redis.call('SET',prefix..field,value,'EX',ttl)
      redis.call('HSET',sizes,field,bytes)
      redis.call('ZADD',freq,1,field)
      redis.call('ZADD',expiry,now+ttl,field)
      used = used+bytes
      total = total+bytes
    end
  end
elseif op == 'get' then
  result = redis.call('GET',prefix..field)
  if result then redis.call('ZINCRBY',freq,1,field)
  elseif redis.call('HEXISTS',sizes,field) == 1 then remove(field) end
end
save()
return {used,evicted,result,redis.call('ZCARD',freq),#old}
`

/** Per-partition telemetry since this publisher started. */
interface Sample { bytes: number | null; hits: number; misses: number; evictions: number }

/** Redis failures are contained to cache operations. */
export class Cache {
  private client: RedisClientType | undefined
  private readonly samples = new Map<string, Sample>()
  private endpoint = ''
  private nextAttempt = 0
  private closed = false
  private failed = false

  constructor(private readonly environment: string, private readonly getConfig: () => Tuning) {}

  /**
   * Report whether the Redis client is connected and healthy.
   * @returns Connection state for the aggregate overview.
   */
  get ready(): boolean { return this.client?.isReady === true && !this.failed }

  /**
   * Read or initialize telemetry for one cache partition.
   * @param scope - Global partition or tenant incarnation.
   * @returns Aggregate cache counters.
   */
  sample(scope: string): Sample {
    let sample = this.samples.get(scope)
    if (!sample) {
      sample = { bytes: null, hits: 0, misses: 0, evictions: 0 }
      this.samples.set(scope, sample)
    }
    return sample
  }

  private connection(config: Tuning) {
    const endpoint = `${config.redisHost}:${config.redisPort}`
    if (this.endpoint !== endpoint) {
      this.disconnect()
      this.endpoint = endpoint
      this.nextAttempt = 0
    }
    if (this.closed || process.env.DSH_UNIFIED_REDIS_DISABLED === '1' || this.nextAttempt > Date.now()) return undefined
    if (!this.client) {
      const client = createClient({
        socket: { host: config.redisHost, port: config.redisPort, connectTimeout: 300, reconnectStrategy: false },
        disableOfflineQueue: true,
        ...(process.env.DSH_UNIFIED_REDIS_PASSWORD ? { password: process.env.DSH_UNIFIED_REDIS_PASSWORD } : {}),
        ...(process.env.DSH_UNIFIED_REDIS_USER ? { username: process.env.DSH_UNIFIED_REDIS_USER } : {}),
      })
      this.client = client
      const fail = () => {
        if (this.client !== client) return
        this.nextAttempt = Date.now() + config.retrySeconds * 1000
        this.disconnect()
      }
      client.on('error', fail)
      void client.connect().catch(fail)
    }
    return this.client.isReady ? this.client : undefined
  }

  /**
   * Run one bounded cache operation and update partition telemetry.
   * @param scope - Authorized partition.
   * @param quota - Current byte limit.
   * @param op - Bounded operation.
   * @param key - Opaque digest.
   * @param value - Serialized page.
   * @returns Cached text on hit.
   */
  async execute(scope: string, quota: number, op: 'get' | 'put' | 'clear' | 'expired', key = '', value = ''): Promise<string | null> {
    const sample = this.sample(scope)
    const config = this.getConfig()
    const client = this.connection(config)
    const base = 'dsh:' + digest(this.environment) + ':'
    const prefix = base + digest(scope) + ':'
    const admin = op === 'clear' || op === 'expired'
    try {
      if (!client) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Redis unavailable')
      for (;;) {
        const result = await client.withCommandOptions({ abortSignal: AbortSignal.timeout(150) }).eval(script, {
          keys: [prefix, prefix + 'sizes', prefix + 'freq', prefix + 'expiry', base + 'ledger'],
          arguments: [
            op, key, value, String(config.ttlSeconds), String(quota), String(config.redisMaxBytes),
            String(Math.floor(Date.now() / 1000)),
          ],
        })
        if (!Array.isArray(result)) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Invalid Redis response')
        this.failed = false
        sample.bytes = Number(result[0])
        sample.evictions += Number(result[1])
        if ((op === 'clear' && Number(result[3]) > 0) || (op === 'expired' && Number(result[4]) === 128)) continue
        const hit = typeof result[2] === 'string' ? result[2] : null
        if (op === 'get') {
          if (hit === null) sample.misses++
          else sample.hits++
        }
        return hit
      }
    } catch (error) {
      this.failed = client !== undefined
      sample.bytes = null
      if (admin) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Redis unavailable. Retry cleanup.', { cause: error })
      if (op === 'get') sample.misses++
      return null
    }
  }

  private disconnect(): void {
    const client = this.client
    this.client = undefined
    if (client?.isOpen) client.destroy()
  }

  /** Stop reconnect attempts and release the socket. */
  close(): void {
    this.closed = true
    this.disconnect()
  }
}
