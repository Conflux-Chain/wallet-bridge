# 第 3 轮反馈分步计划

| 反馈 | 范围 | 状态 |
| --- | --- | --- |
| 16 | 发送前的钱包、网络或账户变化，纠正后继续或主动取消 | [#126](https://github.com/Conflux-Chain/wallet-bridge/pull/126) 交易页验收通过。用户复核了网络切换，采纳了真实 MetaMask 账户切换实测。[r2 验收记录](../../local-trials/v0.1.0/round-03/feedback.md#第-16-项核查) |
| 16 | Codex 回查原交易的入口 | [#134](https://github.com/Conflux-Chain/wallet-bridge/pull/134) 已通过用户验收。Windows 打包 MCP 与 Chromium 模拟钱包的三项交易用例各通过三次，包括服务重启后按原 ID 查回迟到哈希，全程只调用一次钱包发送。 |
| 16 | 同意连接前主动核对本站网络与授权账户 | [#127](https://github.com/Conflux-Chain/wallet-bridge/pull/127) 已通过用户本地验收。[已确认方案](design.md#第-16-项--同意连接前的钱包变化) |
| 14 | 连接操作卡片底部左拒绝、右连接 | 用户已验收布局，[#135](https://github.com/Conflux-Chain/wallet-bridge/pull/135) 已合并。Windows Chromium 模拟钱包通过 18 项连接回归，在 1280 和 320 像素宽度验证了选择钱包前后的同排顺序。 |
| 15 | 新连接选择已授权地址或向钱包申请其他账户 | 用户已复验首次连接、单账户对齐和多账户整行选择。[#136](https://github.com/Conflux-Chain/wallet-bridge/pull/136) 已合并。Windows Chromium 模拟钱包覆盖了 A、B、C 的独立绑定、授权变化及旧交易切回 A。 |
| 17 | 等待钱包签名时的提示 | 用户已验收模拟 Fluent 的实际页面动图，[#137](https://github.com/Conflux-Chain/wallet-bridge/pull/137) 已合并。Windows Chromium 模拟钱包覆盖摘要、动态与静态圆环、拒绝、中断及迟到哈希。 |
| 18 | 对照主流 DApp 评审上述流程 | 已完成下方评审，并通过用户[第 4 轮整体复测](../../local-trials/v0.1.0/round-04/feedback.md)。 |

第 18 项按[Web3 交互准则](../../approval-flow.md#web3-交互设计准则)复核了从连接到回查的操作顺序。连接页的主按钮从「连接钱包」变为「同意连接」，账户和网络先于同意展示。交易页在发生偏差的字段给出纠正入口，签名时保留摘要，仅在底部提示切到钱包。钱包返回后结果接替等待状态，Codex 可以按原 ID 查回。一个值得在整轮体验中关注的边界是，扩展不提供账户选择窗口时，用户要在扩展里为本站切换或授权账户。[连接与账户选择参考](https://rainbowkit.com/docs/connect-button) · [钱包账户与网络事件](https://eips.ethereum.org/EIPS/eip-1193) · [第 4 轮验收](../../local-trials/v0.1.0/round-04/guide.md)

[本轮范围](spec.md) · [处理方案](design.md)

Windows 本地 Go 测试通过，归还许可的重放、旧调用、到期与 Session 关闭用例连续运行十次通过。在端口 28771 的独立程序上用 Chrome 模拟切链、撤去发送账户和替换钱包，拦截时发送次数均为零。恢复网络后重新点击只调用一次，主动取消后按原请求 ID 查询得到 `canceled`。测试也覆盖许可归还响应丢失，以及已调用钱包后的不确定结果和迟到哈希。

连接页的 Windows Chrome 回归通过 16 项。模拟钱包静默从 71 切至 1 时，旧版等待 8 秒仍无切链入口；修复后可识别变化，在原请求中保留有效的手选账户，并跟随授权账户的变化。独立配置加载真实 MetaMask 13.34.1，通过其 Provider 切至 1 后页面禁用同意；从 Bridge 切回 71 后请求仍待审批，点击同意后才建立 Session。
