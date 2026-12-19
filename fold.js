/**
 * Pure pricing and session-cost projection fold.
 *
 * The fold mirrors the durable token-usage ledger: provider-reported samples
 * from `assistant/message` / `assistant/attempt` are accumulated per route and
 * Beijing-time pricing tier. `llm/retry-started` opens a new replacement slot
 * so a retried request counts as another billed request. No I/O, no clocks:
 * every input comes from the committed session event.
 */

/** Projection key contributed through ctx.sessionProjections. */
export const COST_KEY = 'sessionCost'

/** Cost units are 1e-8 CNY; prices in CNY per 1M tokens convert exactly to integer units. */
export const COST_UNITS_PER_CNY = 100_000_000

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
const TOKEN_FIELDS = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens']

/** DeepSeek API providers billed under the official CNY price list. */
const OFFICIAL_PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])

/** The public pricing page documents these older ids as served and billed as deepseek-flash. */
const MODEL_ALIASES = new Map([
  ['deepseek-v4-flash', 'deepseek-flash'],
  ['deepseek-v4-flash-vision-exp', 'deepseek-flash'],
])

/**
 * Official list prices in CNY per 1M tokens, checked 2026-12-19 at
 * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ .
 * `cacheWrite` is not a separate price there: cache-miss input covers it.
 */
const RATES = {
  'deepseek-flash': {
    offPeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 },
    peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 },
  },
  'deepseek-v4-pro': {
    offPeak: { cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 },
    peak: { cacheHit: 0.30, cacheMiss: 9, output: 27 },
  },
}

/**
 * Days listed as public holidays in the State Council General Office notices
 * for 2026 and 2027 (the notice's off-duty date ranges; make-up weekend work
 * days remain weekends and are already off-peak here). The notices:
 * https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
 * https://www.gov.cn/zhengce/content/202611/content_7085101.htm
 */
const CHINA_HOLIDAY_RANGES = [
  ['2026-01-01', '2026-01-03'], ['2026-02-15', '2026-02-23'], ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'], ['2026-06-19', '2026-06-21'], ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
  ['2027-01-01', '2027-01-03'], ['2027-02-05', '2027-02-13'], ['2027-04-03', '2027-04-05'],
  ['2027-05-01', '2027-05-05'], ['2027-06-09', '2027-06-09'], ['2027-09-15', '2027-09-15'],
  ['2027-10-01', '2027-10-07'],
]

/** Beijing-time calendar days covered by the published holiday notices. */
export const CHINA_HOLIDAYS = new Set()
for (const [start, end] of CHINA_HOLIDAY_RANGES) {
  const [year, month, day] = start.split('-').map(Number)
  const [endYear, endMonth, endDay] = end.split('-').map(Number)
  const last = Date.UTC(endYear, endMonth - 1, endDay)
  for (let at = Date.UTC(year, month - 1, day); at <= last; at += 24 * 60 * 60 * 1000) {
    CHINA_HOLIDAYS.add(new Date(at).toISOString().slice(0, 10))
  }
}

/**
 * Whether an instant lies in a DeepSeek peak-price window: Beijing time
 * Monday-Friday 09:00-12:00 or 14:00-18:00, excluding Chinese statutory
 * holidays. Holiday data covers the 2026 and 2027 State Council notices;
 * other years follow the weekday/weekend rule without holiday exclusions.
 * @param {number} ms - epoch milliseconds from the session event.
 * @returns {boolean} true for a peak-price window.
 */
export function isPeakAt(ms) {
  if (!Number.isFinite(ms)) return false
  const beijing = new Date(ms + BEIJING_OFFSET_MS)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) return false
  if (CHINA_HOLIDAYS.has(beijing.toISOString().slice(0, 10))) return false
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
}

/**
 * Price tier name for the event's settlement instant.
 * @param {number} ms - epoch milliseconds.
 * @returns {'peak' | 'offPeak'} tier.
 */
export function priceTierAt(ms) {
  return isPeakAt(ms) ? 'peak' : 'offPeak'
}

/**
 * Official rates for one route and tier, or null when we do not price it.
 * @param {string} provider - route provider id.
 * @param {string} model - route model id.
 * @param {'peak'|'offPeak'} tier - pricing tier.
 * @returns {{cacheHit:number, cacheMiss:number, output:number, cacheWrite:number} | null} CNY per 1M tokens.
 */
export function officialRates(provider, model, tier) {
  if (!OFFICIAL_PROVIDERS.has(provider)) return null
  const canonical = MODEL_ALIASES.get(model) ?? model
  const table = RATES[canonical]
  if (table === undefined) return null
  const rates = table[tier]
  if (rates === undefined) return null
  return { ...rates, cacheWrite: rates.cacheMiss }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function sameRoute(left, right) {
  return left !== null && right !== null && left.provider === right.provider && left.model === right.model
}

function validRoute(provider, model) {
  return typeof provider === 'string' && provider !== '' && typeof model === 'string' && model !== ''
    ? { provider, model }
    : null
}

function routeFromEvent(event) {
  if (event.type === 'request/header') {
    const config = event.data?.header?.config
    return validRoute(config?.provider, config?.model)
  }
  if (event.type === 'request/context') {
    return validRoute(event.data?.provider, event.data?.model)
  }
  if (event.type === 'assistant/message') {
    const source = event.data?.message?.source
    return validRoute(source?.provider, source?.model)
  }
  return null
}

/** The last raw usage chunk in a compact assistant stream, matching tokenUsage's source rule. */
function lastUsageInStream(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record?.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
  }
  return undefined
}

function usageOf(event) {
  if (event.type === 'assistant/message' && event.data?.usage !== undefined) return event.data.usage
  return lastUsageInStream(event.data?.stream)
}

function bucketsFromUsage(usage) {
  if (!isRecord(usage)) return null
  const buckets = {
    uncachedInputTokens: usage.inputTokens ?? 0,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
  }
  return TOKEN_FIELDS.every(field => isCount(buckets[field])) ? buckets : null
}

function sameBuckets(left, right) {
  return TOKEN_FIELDS.every(field => left[field] === right[field])
}

function negated(buckets) {
  return {
    uncachedInputTokens: -buckets.uncachedInputTokens,
    cacheReadTokens: -buckets.cacheReadTokens,
    cacheWriteTokens: -buckets.cacheWriteTokens,
    outputTokens: -buckets.outputTokens,
  }
}

/** Return a new groups array with one group shifted by a signed token delta. */
function shiftGroup(groups, descriptor, delta) {
  if (TOKEN_FIELDS.every(field => delta[field] === 0)) return groups
  const index = groups.findIndex(group =>
    group.provider === descriptor.provider
    && group.model === descriptor.model
    && group.tier === descriptor.tier)
  if (index === -1) {
    if (TOKEN_FIELDS.some(field => delta[field] < 0)) return groups
    const created = {
      provider: descriptor.provider,
      model: descriptor.model,
      tier: descriptor.tier,
      uncachedInputTokens: delta.uncachedInputTokens,
      cacheReadTokens: delta.cacheReadTokens,
      cacheWriteTokens: delta.cacheWriteTokens,
      outputTokens: delta.outputTokens,
    }
    return [...groups, created]
  }
  const current = groups[index]
  const updated = { ...current }
  for (const field of TOKEN_FIELDS) updated[field] = current[field] + delta[field]
  // The fold mirrors tokenUsage's same-step replacement; a negative bucket would
  // mean a broken ledger, so keep the last valid groups rather than corrupting it.
  if (!TOKEN_FIELDS.every(field => isCount(updated[field]))) return groups
  if (TOKEN_FIELDS.every(field => updated[field] === 0)) return groups.filter((_, at) => at !== index)
  const next = groups.slice()
  next[index] = updated
  return next
}

/**
 * State for an empty log.
 * @returns {{groups: Array<object>, last: object|null, route: {provider:string, model:string}|null}} empty state.
 */
export function emptyState() {
  return { groups: [], last: null, route: null }
}

/**
 * Synchronous pure fold over one committed session event.
 * @param {object} state - previous state.
 * @param {object} event - committed SessionEvent.
 * @returns {object} same reference for unrelated events, otherwise next state.
 */
export function applyEvent(state, event) {
  if (!isRecord(event) || typeof event.type !== 'string') return state

  if (event.type === 'llm/retry-started') {
    const data = event.data
    if (state.last !== null && data && state.last.turn === data.turn && state.last.step === data.step) {
      return { ...state, last: null }
    }
    return state
  }

  let next = state
  const eventRoute = routeFromEvent(event)
  if (eventRoute !== null && !sameRoute(state.route, eventRoute)) {
    next = { ...state, route: eventRoute }
  }

  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return next

  const usage = usageOf(event)
  if (usage === undefined) return next
  const buckets = bucketsFromUsage(usage)
  if (buckets === null) return next
  const data = event.data
  if (!isRecord(data) || !isCount(data.turn) || !isCount(data.step)) return next

  const turn = data.turn
  const step = data.step
  const tier = priceTierAt(event.time)
  const provider = next.route?.provider ?? ''
  const model = next.route?.model ?? ''
  const previous = next.last !== null && next.last.turn === turn && next.last.step === step ? next.last : null

  if (previous !== null
    && previous.provider === provider
    && previous.model === model
    && previous.tier === tier
    && sameBuckets(previous.buckets, buckets)) return next

  let groups = next.groups
  if (previous !== null) groups = shiftGroup(groups, previous, negated(previous.buckets))
  groups = shiftGroup(groups, { provider, model, tier }, buckets)
  const last = { turn, step, provider, model, tier, buckets }
  return { ...next, groups, last }
}

function compareGroups(left, right) {
  if (left.provider !== right.provider) return left.provider < right.provider ? -1 : 1
  if (left.model !== right.model) return left.model < right.model ? -1 : 1
  if (left.tier === right.tier) return 0
  return left.tier === 'peak' ? -1 : 1
}

/**
 * Build the client-visible, immutable snapshot from fold state.
 * @param {object} state - fold state.
 * @returns {object} wire view.
 */
export function buildView(state) {
  const groups = state.groups
    .map(group => {
      const rates = officialRates(group.provider, group.model, group.tier)
      let costUnits = 0
      if (rates !== null) {
        costUnits = group.uncachedInputTokens * Math.round(rates.cacheMiss * 100)
          + group.cacheReadTokens * Math.round(rates.cacheHit * 100)
          + group.cacheWriteTokens * Math.round(rates.cacheMiss * 100)
          + group.outputTokens * Math.round(rates.output * 100)
      }
      return {
        provider: group.provider,
        model: group.model,
        tier: group.tier,
        uncachedInputTokens: group.uncachedInputTokens,
        cacheReadTokens: group.cacheReadTokens,
        cacheWriteTokens: group.cacheWriteTokens,
        outputTokens: group.outputTokens,
        priced: rates !== null,
        rates: rates === null ? null : rates,
        costUnits,
        costCny: costUnits / COST_UNITS_PER_CNY,
      }
    })
    .sort(compareGroups)
  const totalCostUnits = groups.reduce((sum, group) => sum + group.costUnits, 0)
  const unpricedTokens = groups.reduce((sum, group) => group.priced
    ? sum
    : sum + group.uncachedInputTokens + group.cacheReadTokens + group.cacheWriteTokens + group.outputTokens, 0)
  return {
    currency: 'CNY',
    totalCostUnits,
    totalCostCny: totalCostUnits / COST_UNITS_PER_CNY,
    unpricedTokens,
    groups,
  }
}

let cachedGroups
let cachedView
/**
 * View function with a one-slot memo: a state change that reuses the groups
 * array (for example only the carried route changed) keeps the same view ref.
 * @param {object} state - fold state.
 * @returns {object} wire view.
 */
export function viewOf(state) {
  if (state.groups === cachedGroups) return cachedView
  cachedView = buildView(state)
  cachedGroups = state.groups
  return cachedView
}

function schemaError(message) {
  throw new TypeError(`sessionCost schema: ${message}`)
}

function assertCount(value, name) {
  if (!isCount(value)) schemaError(`${name} must be a non-negative safe integer`)
}

function assertTier(value, name) {
  if (value !== 'peak' && value !== 'offPeak') schemaError(`${name} must be peak or offPeak`)
}

function assertBuckets(value, name) {
  if (!isRecord(value)) schemaError(`${name} must be an object`)
  for (const field of TOKEN_FIELDS) assertCount(value[field], `${name}.${field}`)
}

/** Minimal schema surface used by the projection registry/cache: parse(value) -> value or throw. */
export const stateSchema = {
  parse(value) {
    if (!isRecord(value)) schemaError('state must be an object')
    if (!Array.isArray(value.groups)) schemaError('groups must be an array')
    for (const group of value.groups) {
      if (!isRecord(group)) schemaError('group must be an object')
      if (typeof group.provider !== 'string' || typeof group.model !== 'string') schemaError('group source must be strings')
      assertTier(group.tier, 'group.tier')
      assertBuckets(group, 'group')
    }
    if (value.route !== null) {
      if (!isRecord(value.route) || typeof value.route.provider !== 'string' || typeof value.route.model !== 'string') {
        schemaError('route must be null or { provider, model }')
      }
    }
    if (value.last !== null) {
      const last = value.last
      if (!isRecord(last)) schemaError('last must be an object or null')
      assertCount(last.turn, 'last.turn')
      assertCount(last.step, 'last.step')
      if (typeof last.provider !== 'string' || typeof last.model !== 'string') schemaError('last source must be strings')
      assertTier(last.tier, 'last.tier')
      assertBuckets(last.buckets, 'last.buckets')
    }
    return value
  },
}

/** Minimal schema surface for the client view. */
export const viewSchema = {
  parse(value) {
    if (!isRecord(value)) schemaError('view must be an object')
    if (value.currency !== 'CNY') schemaError('currency must be CNY')
    assertCount(value.totalCostUnits, 'totalCostUnits')
    assertCount(value.unpricedTokens, 'unpricedTokens')
    if (typeof value.totalCostCny !== 'number' || !Number.isFinite(value.totalCostCny)) schemaError('totalCostCny must be finite')
    if (!Array.isArray(value.groups)) schemaError('groups must be an array')
    for (const group of value.groups) {
      if (!isRecord(group)) schemaError('group must be an object')
      if (typeof group.provider !== 'string' || typeof group.model !== 'string') schemaError('group source must be strings')
      assertTier(group.tier, 'group.tier')
      assertBuckets(group, 'group')
      if (typeof group.priced !== 'boolean') schemaError('group.priced must be a boolean')
      assertCount(group.costUnits, 'group.costUnits')
      if (typeof group.costCny !== 'number' || !Number.isFinite(group.costCny)) schemaError('group.costCny must be finite')
      if (group.rates !== null) {
        if (!isRecord(group.rates)) schemaError('group.rates must be null or an object')
        for (const field of ['cacheHit', 'cacheMiss', 'cacheWrite', 'output']) {
          if (typeof group.rates[field] !== 'number' || !Number.isFinite(group.rates[field])) schemaError(`group.rates.${field} must be finite`)
        }
      }
    }
    return value
  },
}
