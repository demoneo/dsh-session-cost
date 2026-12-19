/**
 * Browser half of the session-cost bundle.
 *
 * Registers one extra `conversation.composer.dock` pill (id `cost`, after the
 * host's `activity` and `usage` pills). The value comes from the Host
 * projection key `sessionCost`; this module never folds session events itself.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-session-cost',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { Fragment, useEffect, useRef, useState } = React

    const NS = 'dsh-session-cost'

    const zh = {
      'cost.pill': '约 {amount}',
      'cost.pillPartial': '约 {amount}（部分未计价）',
      'cost.tooltip': '本会话估算费用约 {amount}，点击查看明细',
      'cost.tooltipPartial': '本会话估算费用约 {amount}；有 token 未收录价目，未计入合计，点击查看明细',
      'cost.unpriced': '费用未计价',
      'cost.unpricedTooltip': '本会话的模型未收录价目，点击查看 token 明细',
      'cost.dialog.title': '本会话费用（估算）',
      'cost.dialog.approx': '约 {amount}',
      'cost.dialog.subtotal': '{label} 小计',
      'cost.tier.peak': '高峰时段',
      'cost.tier.offPeak': '空闲时段',
      'cost.item.uncachedInput': '输入（缓存未命中）',
      'cost.item.cacheRead': '输入（缓存命中）',
      'cost.item.cacheWrite': '输入（缓存写入）',
      'cost.item.output': '输出',
      'cost.item.tokens': '{tokens} tokens',
      'cost.item.calculation': '{tokens} × {rate} ≈ {cost}',
      'cost.dialog.unpriced': '未计价',
      'cost.dialog.unpricedNote': '有 {tokens} tokens 来自未收录价目的模型或提供方，未计入合计。',
      'cost.dialog.note': '按 DeepSeek 官方 API 价目与提供方上报的 token 估算；未计优惠、赠送额度与账单取整，实际扣费以平台账单为准。',
      'cost.dialog.priceStamp': '价目核对日期：2026-12-19',
      'cost.dialog.holidayNote': '峰谷时段按北京时间周一至周五 09:00–12:00、14:00–18:00 划分；中国法定节假日全天按空闲时段（依据国务院办公厅 2026–2027 年节假日安排）。',
    }
    const en = {
      'cost.pill': '~ {amount}',
      'cost.pillPartial': '~ {amount} (partly unpriced)',
      'cost.tooltip': 'Estimated session cost {amount}. Click for details.',
      'cost.tooltipPartial': 'Estimated session cost {amount}. Some tokens have no price entry and are not in the total. Click for details.',
      'cost.unpriced': 'Not priced',
      'cost.unpricedTooltip': 'This session uses a model without a price entry. Click for token details.',
      'cost.dialog.title': 'Session cost (estimated)',
      'cost.dialog.approx': '~ {amount}',
      'cost.dialog.subtotal': '{label} subtotal',
      'cost.tier.peak': 'peak',
      'cost.tier.offPeak': 'off-peak',
      'cost.item.uncachedInput': 'Input (cache miss)',
      'cost.item.cacheRead': 'Input (cache hit)',
      'cost.item.cacheWrite': 'Input (cache write)',
      'cost.item.output': 'Output',
      'cost.item.tokens': '{tokens} tokens',
      'cost.item.calculation': '{tokens} × {rate} ≈ {cost}',
      'cost.dialog.unpriced': 'Not priced',
      'cost.dialog.unpricedNote': '{tokens} tokens come from a model or provider without a price entry and are not included in the total.',
      'cost.dialog.note': 'Estimated from DeepSeek official API list prices and provider-reported tokens. Discounts, granted credit and invoice rounding are not included; the DeepSeek platform bill is authoritative.',
      'cost.dialog.priceStamp': 'Price list checked 2026-12-19',
      'cost.dialog.holidayNote': 'Peak hours are Beijing-time Monday–Friday 09:00–12:00 and 14:00–18:00; Chinese statutory holidays use off-peak pricing all day (State Council 2026–2027 holiday notices).',
    }

    const CSS = `
      .dsh-session-cost-anchor {
        display: inline-flex;
        min-width: 0;
        font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
      }
      .dsh-session-cost-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        box-sizing: border-box;
        max-width: 100%;
        padding: 1px 8px;
        border: none;
        border-radius: var(--dsw-radius-sm);
        background: transparent;
        color: var(--dsw-alias-label-tertiary);
        font: inherit;
        font-variant-numeric: tabular-nums;
        line-height: inherit;
        white-space: nowrap;
        cursor: pointer;
      }
      .dsh-session-cost-pill svg {
        width: 14px;
        height: 14px;
        flex: none;
      }
      .dsh-session-cost-pill[aria-expanded='true'] {
        background: var(--dsw-alias-interactive-bg-hover);
        color: var(--dsw-alias-label-secondary);
      }
      @media (hover: hover) {
        .dsh-session-cost-pill:hover {
          background: var(--dsw-alias-interactive-bg-hover);
          color: var(--dsw-alias-label-secondary);
        }
      }
      .dsh-session-cost-pill:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dsh-session-cost-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dsh-session-cost-panel {
        position: fixed;
        z-index: 1100;
        box-sizing: border-box;
        max-width: calc(100vw - 24px);
        padding: 16px;
        border: 0;
        border-radius: var(--dsw-radius-lg);
        background: var(--dsw-specific-menu);
        backdrop-filter: var(--dsw-menu-backdrop-filter);
        box-shadow: var(--dsw-elevation-prominent);
        font-size: 12px;
        line-height: 18px;
        color: var(--dsw-alias-label-secondary);
        cursor: default;
        overflow-x: hidden;
        overflow-y: auto;
        outline: none;
        --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
        --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
      }
      .dsh-session-cost-title {
        display: flex;
        justify-content: space-between;
        gap: 16px;
        margin-bottom: 8px;
        color: var(--dsw-alias-label-primary);
        font-weight: 500;
      }
      .dsh-session-cost-title-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .dsh-session-cost-title-label svg {
        width: 14px;
        height: 14px;
        flex: none;
      }
      .dsh-session-cost-title-value {
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .dsh-session-cost-rule {
        margin-bottom: 10px;
        border-top: 0.5px solid var(--dsw-alias-border-l2);
      }
      .dsh-session-cost-group + .dsh-session-cost-group {
        margin-top: 12px;
        padding-top: 10px;
        border-top: 0.5px solid var(--dsw-alias-border-l1);
      }
      .dsh-session-cost-group-head {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 16px;
        margin-bottom: 6px;
        color: var(--dsw-alias-label-primary);
        font-weight: 500;
      }
      .dsh-session-cost-group-name {
        min-width: 0;
        overflow-wrap: anywhere;
        font-variant-numeric: tabular-nums;
      }
      .dsh-session-cost-group-tier {
        margin-left: 6px;
        color: var(--dsw-alias-label-tertiary);
        font-weight: 400;
      }
      .dsh-session-cost-group-cost {
        flex: none;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .dsh-session-cost-details {
        display: grid;
        grid-template-columns: minmax(0, auto) minmax(0, 1fr);
        gap: 4px 16px;
        margin: 0;
        color: var(--dsw-alias-label-tertiary);
      }
      .dsh-session-cost-details dt,
      .dsh-session-cost-details dd {
        min-width: 0;
        margin: 0;
      }
      .dsh-session-cost-details dd {
        color: var(--dsw-alias-label-secondary);
        font-variant-numeric: tabular-nums;
        text-align: right;
        overflow-wrap: anywhere;
      }
      .dsh-session-cost-note {
        margin: 12px 0 0;
        color: var(--dsw-alias-label-tertiary);
        font-size: 11px;
        line-height: 16px;
      }
      .dsh-session-cost-note + .dsh-session-cost-note {
        margin-top: 6px;
      }
    `

    function CoinIcon(props) {
      return h('svg', {
        viewBox: '0 0 20 20',
        width: props.width ?? 14,
        height: props.height ?? 14,
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
      },
        h('circle', { cx: 10, cy: 10, r: 8.25, stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', {
          d: 'M6.3 5.8 L10 9.5 L13.7 5.8 M10 9.5 V15.2 M6.6 11 H13.4 M6.6 13.2 H13.4',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function formatCny(value) {
      const amount = Number.isFinite(value) ? Math.max(0, value) : 0
      if (amount === 0) return '¥0'
      if (amount < 0.0001) return '¥' + amount.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')
      return '¥' + amount.toFixed(4)
    }

    function formatExactTokens(value) {
      if (!Number.isFinite(value)) return '0'
      return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function formatTokens(value) {
      if (!Number.isFinite(value) || value < 0) return '0'
      if (value >= 1e9) return trimNumber(value / 1e9) + 'B'
      if (value >= 1e6) return trimNumber(value / 1e6) + 'M'
      if (value >= 1e3) return trimNumber(value / 1e3) + 'K'
      return String(Math.round(value))
    }

    function trimNumber(value) {
      const fixed = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)
      return fixed.replace(/\.?0+$/, '')
    }

    function formatRate(value) {
      return '¥' + Number(value).toFixed(2) + '/M'
    }

    function tierLabel(t, tier) {
      return t(tier === 'peak' ? 'cost.tier.peak' : 'cost.tier.offPeak')
    }

    function detailItems(t, group) {
      const items = [
        ['uncachedInputTokens', 'cost.item.uncachedInput', group.rates ? group.rates.cacheMiss : null],
        ['cacheReadTokens', 'cost.item.cacheRead', group.rates ? group.rates.cacheHit : null],
        ['cacheWriteTokens', 'cost.item.cacheWrite', group.rates ? group.rates.cacheWrite : null],
        ['outputTokens', 'cost.item.output', group.rates ? group.rates.output : null],
      ]
      return items.filter(([field]) => group[field] > 0).map(([field, labelKey, rate]) => ({
        key: labelKey,
        label: t(labelKey),
        value: rate === null || rate === undefined
          ? t('cost.item.tokens', { tokens: formatExactTokens(group[field]) })
          : t('cost.item.calculation', {
              tokens: formatExactTokens(group[field]),
              rate: formatRate(rate),
              cost: formatCny(group[field] * rate / 1e6),
            }),
      }))
    }

    function CostDialog(props) {
      const { value, t, panelRef, seat } = props
      const groups = value.groups
      const hasMultipleProviders = new Set(groups.map(group => group.provider)).size > 1
      return h('div', {
        ref: panelRef,
        className: 'dsh-session-cost-panel',
        role: 'dialog',
        'aria-label': t('cost.dialog.title'),
        tabIndex: -1,
        style: seat,
      },
        h('div', { className: 'dsh-session-cost-title' },
          h('span', { className: 'dsh-session-cost-title-label' }, h(CoinIcon), t('cost.dialog.title')),
          h('span', { className: 'dsh-session-cost-title-value' }, t('cost.dialog.approx', { amount: formatCny(value.totalCostCny) })),
        ),
        h('div', { className: 'dsh-session-cost-rule', 'aria-hidden': true }),
        groups.map(group => h('section', { key: group.provider + '|' + group.model + '|' + group.tier, className: 'dsh-session-cost-group' },
          h('div', { className: 'dsh-session-cost-group-head' },
            h('span', { className: 'dsh-session-cost-group-name' },
              group.model || '—',
              h('span', { className: 'dsh-session-cost-group-tier' },
                tierLabel(t, group.tier) + (hasMultipleProviders ? ' · ' + group.provider : '')),
            ),
            h('span', { className: 'dsh-session-cost-group-cost' },
              group.priced ? formatCny(group.costCny) : t('cost.dialog.unpriced'),
            ),
          ),
          h('dl', { className: 'dsh-session-cost-details' },
            detailItems(t, group).map(item => h(Fragment, { key: item.key },
              h('dt', null, item.label),
              h('dd', null, item.value),
            )),
          ),
        )),
        value.unpricedTokens > 0 && h('p', { className: 'dsh-session-cost-note' },
          t('cost.dialog.unpricedNote', { tokens: formatTokens(value.unpricedTokens) })),
        h('p', { className: 'dsh-session-cost-note' }, t('cost.dialog.note')),
        h('p', { className: 'dsh-session-cost-note' }, t('cost.dialog.holidayNote')),
        h('p', { className: 'dsh-session-cost-note' }, t('cost.dialog.priceStamp')),
      )
    }

    function SessionCostPill(props) {
      const value = props.useProjection('sessionCost')
      const t = props.t
      const [open, setOpen] = useState(false)
      const [seat, setSeat] = useState(null)
      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const panelRef = useRef(null)
      const dialogFocusedRef = useRef(false)

      useEffect(() => {
        setOpen(false)
      }, [props.sessionId])

      useEffect(() => {
        if (!open) {
          setSeat(null)
          return undefined
        }
        const updateSeat = () => {
          const trigger = triggerRef.current
          if (!trigger) return
          const rect = trigger.getBoundingClientRect()
          const viewportWidth = window.innerWidth
          const viewportHeight = window.innerHeight
          const inset = 12
          const width = Math.min(360, Math.max(0, viewportWidth - inset * 2))
          const left = Math.max(inset, Math.min(rect.left, viewportWidth - width - inset))
          const placeAbove = rect.top >= 220
          const next = { left, width, maxHeight: Math.max(120, placeAbove ? rect.top - 20 : viewportHeight - rect.bottom - 20) }
          if (placeAbove) next.bottom = Math.max(inset, viewportHeight - rect.top + 8)
          else next.top = Math.min(Math.max(inset, viewportHeight - 120), rect.bottom + 8)
          setSeat(next)
        }
        updateSeat()
        window.addEventListener('resize', updateSeat)
        window.addEventListener('scroll', updateSeat, true)
        return () => {
          window.removeEventListener('resize', updateSeat)
          window.removeEventListener('scroll', updateSeat, true)
        }
      }, [open])

      useEffect(() => {
        if (!open) {
          dialogFocusedRef.current = false
          return
        }
        if (!seat || dialogFocusedRef.current) return
        dialogFocusedRef.current = true
        panelRef.current?.focus({ preventScroll: true })
      }, [open, seat])

      useEffect(() => {
        if (!open) return undefined
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            setOpen(false)
            triggerRef.current?.focus()
          }
        }
        const onPointerDown = event => {
          const target = event.target
          if (rootRef.current?.contains(target) === true) return
          if (panelRef.current?.contains(target) === true) return
          setOpen(false)
        }
        document.addEventListener('keydown', onKeyDown)
        document.addEventListener('pointerdown', onPointerDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown)
          document.removeEventListener('pointerdown', onPointerDown, true)
        }
      }, [open])

      const groups = value && Array.isArray(value.groups) ? value.groups : []
      if (groups.length === 0) return null
      const hasPriced = groups.some(group => group.priced)
      const hasUnpriced = value.unpricedTokens > 0
      const totalText = formatCny(value.totalCostCny || 0)
      const pillText = hasPriced
        ? t(hasUnpriced ? 'cost.pillPartial' : 'cost.pill', { amount: totalText })
        : t('cost.unpriced')
      const tooltip = hasPriced
        ? t(hasUnpriced ? 'cost.tooltipPartial' : 'cost.tooltip', { amount: totalText })
        : t('cost.unpricedTooltip')
      const toggle = () => setOpen(previous => !previous)

      return h(Fragment, null,
        h('style', { key: 'styles' }, CSS),
        h('span', { ref: rootRef, className: 'dsh-session-cost-anchor', 'data-composer-stat': 'cost' },
          h('button', {
            ref: triggerRef,
            type: 'button',
            className: 'dsh-session-cost-pill',
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
            'aria-label': tooltip,
            title: open ? undefined : tooltip,
            onClick: toggle,
          },
            h(CoinIcon),
            h('span', { className: 'dsh-session-cost-label' }, pillText),
          ),
        ),
        open && seat && ReactDOM.createPortal(
          h(CostDialog, { value, t, panelRef, seat }),
          document.body,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-cost: dictionaries')
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'cost',
          order: 2,
          locale: NS,
        }, SessionCostPill))
      },
    }
  },
})
