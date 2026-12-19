import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COST_UNITS_PER_CNY,
  CHINA_HOLIDAYS,
  applyEvent,
  buildView,
  emptyState,
  isPeakAt,
  officialRates,
  stateSchema,
  viewOf,
  viewSchema,
} from '../fold.js'

// Friday 2026-12-18, Beijing time.
const FRI_1230_BJ = Date.UTC(2026, 11, 18, 4, 30) // off-peak lunch gap
const FRI_1300_BJ = Date.UTC(2026, 11, 18, 5, 0) // off-peak gap
const FRI_0930_BJ = Date.UTC(2026, 11, 18, 1, 30) // peak
const FRI_1430_BJ = Date.UTC(2026, 11, 18, 6, 30) // peak
const SAT_1430_BJ = Date.UTC(2026, 11, 19, 6, 30) // weekend off-peak

function route(time, provider, model) {
  return { type: 'request/context', time, data: { provider, model, contextWindow: 1_048_576 } }
}

function message({ turn = 1, step = 1, time, provider = 'deepseek-account', model = 'deepseek-flash', usage }) {
  return {
    type: 'assistant/message',
    time,
    data: {
      turn,
      step,
      message: { role: 'assistant', content: [], source: { kind: 'model', provider, model } },
      usage,
      stream: [],
    },
  }
}

function attempt({ turn = 1, step = 1, time, usage }) {
  return {
    type: 'assistant/attempt',
    time,
    data: {
      turn,
      step,
      stream: [{ type: 'chunk', time, chunk: { type: 'usage', usage } }],
    },
  }
}

test('peak boundaries use Beijing weekday hours', () => {
  assert.equal(isPeakAt(FRI_0930_BJ), true)
  assert.equal(isPeakAt(FRI_1230_BJ), false)
  assert.equal(isPeakAt(FRI_1300_BJ), false)
  assert.equal(isPeakAt(FRI_1430_BJ), true)
  assert.equal(isPeakAt(SAT_1430_BJ), false)
})

test('Chinese statutory holidays are off-peak all day', () => {
  // National Day 2026 falls on a Thursday; Spring Festival 2027 includes a Monday.
  assert.equal(isPeakAt(Date.UTC(2026, 9, 1, 6, 30)), false)
  assert.equal(isPeakAt(Date.UTC(2027, 1, 8, 2, 0)), false)
  // Dragon Boat Festival 2027 is a single Wednesday.
  assert.equal(isPeakAt(Date.UTC(2027, 5, 9, 2, 0)), false)
  assert.equal(CHINA_HOLIDAYS.has('2026-10-01'), true)
  assert.equal(CHINA_HOLIDAYS.has('2027-06-09'), true)
  // An ordinary weekday remains peak.
  assert.equal(isPeakAt(Date.UTC(2027, 2, 1, 2, 0)), true)
})

test('official rates match the published CNY price list', () => {
  assert.deepEqual(officialRates('deepseek-account', 'deepseek-flash', 'offPeak'), {
    cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4,
  })
  assert.deepEqual(officialRates('deepseek-official', 'deepseek-v4-pro', 'peak'), {
    cacheHit: 0.30, cacheMiss: 9, cacheWrite: 9, output: 27,
  })
  assert.deepEqual(officialRates('deepseek-account', 'deepseek-v4-flash', 'peak'), {
    cacheHit: 0.04, cacheMiss: 2, cacheWrite: 2, output: 8,
  })
  assert.equal(officialRates('openrouter', 'deepseek-flash', 'peak'), null)
  assert.equal(officialRates('deepseek-account', 'deepseek-unknown', 'peak'), null)
})

test('all four buckets are priced: flash off-peak, 1M tokens each', () => {
  let state = emptyState()
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-flash'))
  state = applyEvent(state, message({
    time: FRI_1300_BJ,
    usage: { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000, outputTokens: 1_000_000 },
  }))
  const view = viewOf(state)
  assert.equal(view.currency, 'CNY')
  // miss 1 + hit 0.02 + write at miss 1 + output 4
  assert.equal(view.totalCostCny, 6.02)
  assert.equal(view.totalCostUnits, 6.02 * COST_UNITS_PER_CNY)
  assert.equal(view.unpricedTokens, 0)
  assert.deepEqual(view.groups[0].rates, { cacheHit: 0.02, cacheMiss: 1, output: 4, cacheWrite: 1 })
  assert.equal(viewSchema.parse(view), view)
})

test('peak doubles flash and pro prices', () => {
  let flash = applyEvent(emptyState(), message({
    time: FRI_1430_BJ,
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
  }))
  assert.equal(viewOf(flash).totalCostCny, 10)
  let pro = applyEvent(emptyState(), message({
    time: FRI_1430_BJ, model: 'deepseek-v4-pro',
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
  }))
  assert.equal(viewOf(pro).totalCostCny, 36)
  assert.equal(viewOf(flash).groups[0].tier, 'peak')
})

test('weekend and off-peak windows use the cheap rates', () => {
  let weekend = applyEvent(emptyState(), message({
    time: SAT_1430_BJ,
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
  }))
  assert.equal(viewOf(weekend).totalCostCny, 5)
  let gap = applyEvent(emptyState(), message({
    time: FRI_1230_BJ,
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
  }))
  assert.equal(viewOf(gap).totalCostCny, 5)
})

test('a same-step sample replaces the previous sample instead of adding to it', () => {
  let state = emptyState()
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-flash'))
  state = applyEvent(state, attempt({ time: FRI_1300_BJ, usage: { inputTokens: 100, outputTokens: 10 } }))
  assert.equal(viewOf(state).groups[0].uncachedInputTokens, 100)
  state = applyEvent(state, message({ time: FRI_1300_BJ, usage: { inputTokens: 100, outputTokens: 10 } }))
  assert.equal(viewOf(state).groups[0].uncachedInputTokens, 100)
  state = applyEvent(state, message({ time: FRI_1300_BJ, usage: { inputTokens: 200, outputTokens: 20 } }))
  assert.equal(viewOf(state).groups[0].uncachedInputTokens, 200)
  assert.equal(viewOf(state).groups[0].outputTokens, 20)
})

test('a retry contributes another billed attempt', () => {
  let state = emptyState()
  state = applyEvent(state, message({ time: FRI_1300_BJ, usage: { inputTokens: 100, outputTokens: 10 } }))
  state = applyEvent(state, { type: 'llm/retry-started', time: FRI_1300_BJ, data: { turn: 1, step: 1 } })
  state = applyEvent(state, message({ time: FRI_1300_BJ, usage: { inputTokens: 50, outputTokens: 5 } }))
  assert.equal(viewOf(state).groups[0].uncachedInputTokens, 150)
  assert.equal(viewOf(state).groups[0].outputTokens, 15)
})

test('deepseek attempt usage is read from its stream under the latest route', () => {
  let state = emptyState()
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-flash'))
  state = applyEvent(state, attempt({ time: FRI_1300_BJ, usage: { inputTokens: 1000, outputTokens: 100 } }))
  assert.equal(viewOf(state).groups.length, 1)
  assert.equal(viewOf(state).groups[0].uncachedInputTokens, 1000)
  assert.equal(viewOf(state).groups[0].model, 'deepseek-flash')
})

test('model switching splits groups and prices each route separately', () => {
  let state = emptyState()
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-flash'))
  state = applyEvent(state, message({ time: FRI_1300_BJ, usage: { inputTokens: 1_000_000 } }))
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-v4-pro'))
  state = applyEvent(state, message({
    turn: 2, step: 1, time: FRI_1300_BJ, model: 'deepseek-v4-pro', usage: { inputTokens: 1_000_000 },
  }))
  const view = viewOf(state)
  assert.equal(view.groups.length, 2)
  assert.equal(view.groups.find(group => group.model === 'deepseek-flash').costCny, 1)
  assert.equal(view.groups.find(group => group.model === 'deepseek-v4-pro').costCny, 4.5)
  assert.equal(view.totalCostCny, 5.5)
})

test('unpriced models keep their tokens but are excluded from the total', () => {
  let state = emptyState()
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'mystery-model'))
  state = applyEvent(state, message({
    time: FRI_1300_BJ, model: 'mystery-model', usage: { inputTokens: 1000, outputTokens: 100 },
  }))
  state = applyEvent(state, route(FRI_1300_BJ, 'other-provider', 'deepseek-flash'))
  state = applyEvent(state, message({
    turn: 2, step: 1, time: FRI_1300_BJ, provider: 'other-provider', usage: { inputTokens: 50, outputTokens: 5 },
  }))
  const view = viewOf(state)
  assert.equal(view.totalCostCny, 0)
  assert.equal(view.unpricedTokens, 1155)
  assert.equal(view.groups.every(group => group.priced === false), true)
  assert.equal(view.groups.reduce((sum, group) => sum + group.uncachedInputTokens, 0), 1050)
})

test('unrelated events keep the same state reference and a route-only change keeps the same view reference', () => {
  let state = applyEvent(emptyState(), message({
    time: FRI_1300_BJ, usage: { inputTokens: 1000, outputTokens: 100 },
  }))
  const afterUsage = state
  const view = viewOf(state)
  assert.equal(applyEvent(state, { type: 'step/end', time: FRI_1300_BJ, data: { turn: 1, step: 1 } }), afterUsage)
  state = applyEvent(state, route(FRI_1300_BJ, 'deepseek-account', 'deepseek-v4-pro'))
  assert.notEqual(state, afterUsage)
  assert.equal(state.groups, afterUsage.groups)
  assert.equal(viewOf(state), view)
})

test('schema parsing accepts a fresh state and view and rejects corrupt counts', () => {
  const state = emptyState()
  assert.equal(stateSchema.parse(state), state)
  stateSchema.parse(applyEvent(state, message({
    time: FRI_1300_BJ, usage: { inputTokens: 1, outputTokens: 1 },
  })))
  const valid = applyEvent(state, message({
    turn: 2, step: 1, time: FRI_1300_BJ, usage: { inputTokens: 1, outputTokens: 1 },
  }))
  const corrupt = { ...valid, groups: [{ ...valid.groups[0], outputTokens: -1 }] }
  assert.throws(() => stateSchema.parse(corrupt), /non-negative/)
  const view = buildView(emptyState())
  viewSchema.parse(view)
  assert.throws(() => viewSchema.parse({ ...view, currency: 'USD' }), /CNY/)
})
