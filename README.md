# Session cost

Shows the estimated money cost of the current conversation as an extra pill in the composer statistics dock, after the built-in activity and token-usage pills. Click the amount to open a breakdown by model and by peak/off-peak price tier.

The pill reads `~ ¥0.6834`, for example. It is populated by a Host session projection over the complete durable session log, so paging, reloading and compaction do not change the total. The client only formats the Host value.

## How the amount is computed

- **Tokens come from the provider.** The fold reads the same usage samples as the built-in token-usage statistics: `assistant/message.usage` (or the last `usage` chunk in its stream) and the equivalent samples on `assistant/attempt`. A retried attempt counts as another billed request. `llm/retry-started` opens a new replacement slot. Malformed or missing usage is skipped rather than guessed.
- **Rates come from the official DeepSeek API price list**, checked on 2026-12-19 at <https://api-docs.deepseek.com/zh-cn/quick_start/pricing/>. Prices are CNY per 1M tokens:

  | Model | Tier | Input, cache hit | Input, cache miss | Output |
  | --- | --- | ---: | ---: | ---: |
  | `deepseek-flash` | off-peak | ¥0.02 | ¥1 | ¥4 |
  | `deepseek-flash` | peak | ¥0.04 | ¥2 | ¥8 |
  | `deepseek-v4-pro` | off-peak | ¥0.15 | ¥4.5 | ¥13.5 |
  | `deepseek-v4-pro` | peak | ¥0.30 | ¥9 | ¥27 |

  The documented older ids `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are billed as `deepseek-flash`. Cache-write tokens are billed at the cache-miss rate because the price list has no separate cache-write rate. Reasoning tokens are already part of the output tokens reported by the provider and are not charged twice.
- **Peak hours are Beijing-time Monday–Friday 09:00–12:00 and 14:00–18:00; everything else is off-peak.** The fold checks the committed event time. Chinese statutory holidays are off-peak all day, using the [2026 notice](https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm) and [2027 notice](https://www.gov.cn/zhengce/content/202611/content_7085101.htm); make-up weekend work days stay off-peak because they are weekends. Years with no notice in the table follow the weekday/weekend rule without holiday exclusions.
- **Only DeepSeek official providers are priced**: `deepseek-account` and `deepseek-official`. Any other provider, or a model missing from the table above, keeps its token rows in the dialog but is shown as “not priced” and is excluded from the total. The dialog calls that out when unpriced tokens exist.

## What this number is — and is not

It is a precise token-based **estimate**, not the amount on your DeepSeek platform bill. The formula is `tokens × listed rate` using the provider-reported usage; discounts, granted/bonus credit, rounding, tax and any price change after the price-list date are not applied. The platform statement is authoritative. If DeepSeek changes its price list, update the rates in `fold.js` and bump `stateVersion` in `index.js` so cached projections are discarded.

## Configuration and turning it off

There is no configuration row: rates are intentionally shipped with the plugin so that the same cost shows for every session. Turning the **Session cost** bundle off in **Plugins** removes the pill. Deleting it from the profile does the same.

## Developer notes

- Bundle `@local/dsh-session-cost`, engines `^0.3.0-rc.4`.
- Host entry `index.js` exports `inject = ['sessionProjections']` and registers projection key `sessionCost` with `stateVersion: 2` (version 2 adds holiday-aware tiers), `summary: false` (excluded from Session list summaries). The pure fold, pricing table and holiday date set live in `fold.js`.
- Client entry `client.js` requires only `react` and `react-dom` from the browser module table. It registers through `ctx.slots.inject('conversation.composer.dock', …)` with id `cost` and order 2. It never imports a Harness Client UI package and reads only the `sessionCost` projection.
- Run `node --test test/fold.test.mjs` to check pricing, peak boundaries, replacement/retry folding, and unpriced routes.
