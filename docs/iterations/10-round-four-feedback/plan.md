# 第 4 轮反馈分步计划

| 反馈 | 独立交付 | 当前进度与验收方式 |
| --- | --- | --- |
| 19 | 连接及交易审批的完成提示 | [#141](https://github.com/Conflux-Chain/wallet-bridge/pull/141) 已通过用户验收。用户看到「可以关闭此页。」的文字提示，页面没有显示关闭按钮。一键关闭及点击受阻后提示使用标签页 × 关闭由自动化覆盖。Windows 隔离端口上的 39 项 Chrome 模拟钱包回归通过，涵盖同意、拒绝、等待钱包、补交结果和迟到哈希。 |
| 20 | 从 Codex 打开审批链接 | [#142](https://github.com/Conflux-Chain/wallet-bridge/pull/142) 经用户确认、三平台 CI 通过后合并。[设置前后的打开位置](../../local-trials/v0.1.0/round-04/feedback.md#第-20-项验收)。Windows 打包 MCP 握手、工具发现及 5 项 Chrome 模拟钱包回归通过。连接和交易的复制模式逐字核对原链接，已结束请求只返回结果。 |
| 21 | Codex 对话的四个展示时点 | [#143](https://github.com/Conflux-Chain/wallet-bridge/pull/143) 按[已确认的卡片版式](design.md#第-21-项--对话里的钱包摘要)交付。真实 Codex CLI 读取打包 MCP 的提示后，在有效报价、过期报价和 0 CFX 测试转账三组模拟输入中分别输出了待签名卡片。Go 测试、打包握手及 5 项 Chrome 模拟钱包用例通过。[桌面端回查实测](../../local-trials/v0.1.0/round-04/feedback.md#第-21-项验收--已发送交易回查)。 |
| 22 | 按请求保存审批页语言，卡片跟随提问 | Windows 打包 MCP、84 项 Chrome 端到端及 9 项钱包发现回归通过。覆盖中文连接重启重试、同一 Session 的不同交易语言、跨浏览器配置打开、刷新和结束后的提示。用户已在 Codex 中验收中文和英文场景。[#144](https://github.com/Conflux-Chain/wallet-bridge/pull/144)。 |

第 19 项已用 Windows Chrome 158 无头模式和隔离配置验证脚本关闭。在启动 Chrome 时直接传入测试页地址，或由测试页打开新窗口，点击关闭都成功。在已有浏览历史的标签页打开测试页后，点击关闭仍停留在原页。本次使用本地测试页，未调用钱包。
