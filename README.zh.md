# 会话费用

在输入框下方的统计栏里增加一枚费用徽标，位于内置的活动与 token 用量徽标之后。点击金额会打开明细，按模型和高峰、空闲时段列出 token 与价格小计。

徽标显示为 `约 ¥0.6834` 这样的金额。数值由 Host 端的会话投影从完整的持久会话日志折叠而来，因此翻页、重新加载和压缩都不会改变总计；浏览器端只负责显示 Host 给出的值。

## 金额怎么算

- **token 来自提供方。** 折叠读取的用量样本与内置的 token 用量统计一致：`assistant/message.usage`（或它 stream 中最后一个 `usage` chunk），以及 `assistant/attempt` 中的同样样本。重试的尝试算作另一次计费请求，`llm/retry-started` 会开启新的替换槽。缺失或畸形的用量直接跳过，不作猜测。
- **单价来自 DeepSeek 官方 API 价目**，核对日期 2026-12-19：<https://api-docs.deepseek.com/zh-cn/quick_start/pricing/>。单位为人民币元 / 百万 tokens：

  | 模型 | 时段 | 输入（缓存命中） | 输入（缓存未命中） | 输出 |
  | --- | --- | ---: | ---: | ---: |
  | `deepseek-flash` | 空闲 | ¥0.02 | ¥1 | ¥4 |
  | `deepseek-flash` | 高峰 | ¥0.04 | ¥2 | ¥8 |
  | `deepseek-v4-pro` | 空闲 | ¥0.15 | ¥4.5 | ¥13.5 |
  | `deepseek-v4-pro` | 高峰 | ¥0.30 | ¥9 | ¥27 |

  官方说明中仍可调用、按 `deepseek-flash` 计费的旧模型名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 也按 `deepseek-flash` 计价。价目中没有单独的缓存写入价格，因此缓存写入 token 按缓存未命中单价计费。提供方上报的输出 token 已经包含推理 token，不会重复计费。
- **高峰时段为北京时间周一至周五 09:00–12:00 与 14:00–18:00，其余为空闲时段。** 折叠按已提交会话事件的时刻判断；中国法定节假日全天按空闲时段，依据[国务院办公厅 2026 年通知](https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm)与[2027 年通知](https://www.gov.cn/zhengce/content/202611/content_7085101.htm)的放假日期。调休上班的周末仍按周末处理为空闲时段；未列入通知的年份只按工作日、周末规则判断。
- **只对 DeepSeek 官方提供方计价**：`deepseek-account` 与 `deepseek-official`。其他提供方或价目表里没有的模型仍会在明细里列出 token，但标记为“未计价”且不计入合计；存在未计价 token 时，弹层底部会说明。

## 这个数字是什么、不是什么

它是按 token 和公开价目计算的**估算**，不是 DeepSeek 平台账单上的实际扣款。公式为“token 数 × 公布单价”，使用提供方上报的用量；优惠、赠送余额、取整、税费以及价目日期之后的价格变动都未计入，以平台账单为准。若 DeepSeek 调整价目，请更新 `fold.js` 中的费率并把 `index.js` 的 `stateVersion` 加一，以丢弃旧的投影缓存。

## 配置与关闭

不提供配置行：费率随插件一起发布，从而同一会话对所有人都显示同样的费用。在**插件**里关闭 **会话费用** bundle 即可移除徽标；从配置中删除该 bundle 效果相同。

## 开发备注

- bundle 名 `@local/dsh-session-cost`，engines 为 `^0.3.0-rc.4`。
- Host 入口 `index.js` 声明 `inject = ['sessionProjections']`，注册投影键 `sessionCost`（`stateVersion: 2`，第 2 版加入法定节假日判断；`summary: false`，不进入会话列表摘要）。纯折叠逻辑、价目表与节假日日期集位于 `fold.js`。
- 浏览器入口 `client.js` 只从浏览器模块表取 `react` 与 `react-dom`，通过 `ctx.slots.inject('conversation.composer.dock', …)` 以 id `cost`、order 2 注册，不引入任何 Harness Client UI 包，只读取 `sessionCost` 投影。
- 运行 `node --test test/fold.test.mjs` 可检查计价、峰谷边界、同一步替换与重试折叠，以及未收录路由的处理。
