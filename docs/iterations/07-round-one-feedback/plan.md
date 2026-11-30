# 迭代 7 · PR 计划

| 顺序 | 单个 PR 的交付 | 验证方式 | 状态 |
|---|---|---|---|
| 7-1 | 交易发送的 Session ID 诊断（反馈 1） | [复测步骤](../../transaction-review.md#检查-session-id-报错)，三平台 CI 通过 | 已合并 [#96](https://github.com/Conflux-Chain/wallet-bridge/pull/96) |
| 7-2 | CLI 帮助的命令用途、参数与默认行为（反馈 5） | Windows Git Bash 用户本地验收与三平台 CI 通过 | 已合并 [#97](https://github.com/Conflux-Chain/wallet-bridge/pull/97) |
| 7-3a | `connect --chain-id` 错误提示（反馈 5） | 用户已本地验收 `a62572c`，三平台 CI 通过 | 已合并 [#99](https://github.com/Conflux-Chain/wallet-bridge/pull/99) |
| 7-3b | 连接、Session 和交易管理命令的 ID 报错（反馈 5） | 六个命令的参数回归，独立程序验证文本／JSON、退出码和 ID 来源 | 已合并 [#100](https://github.com/Conflux-Chain/wallet-bridge/pull/100)，三平台 CI 通过 |
| 7-3c | 其余命令行参数报错（反馈 5） | 打包程序覆盖 16 组输入的文本／JSON 提示、stderr 和退出码 2 | 已合并 [#101](https://github.com/Conflux-Chain/wallet-bridge/pull/101)，三平台 CI 通过 |
| 7-4a | 在 Windows Git Bash 中找到 Codex CLI（反馈 3） | Windows Git Bash 验证 PATH、桌面版 CLI 和独立配置中的 MCP 注册、查询、移除 | 已合并 [#102](https://github.com/Conflux-Chain/wallet-bridge/pull/102) |
| 7-4b | 用 Git Bash 运行 Windows 候选程序（反馈 4） | Git Bash 核对原候选和清单摘要、版本、独立目录安装、MCP 配置与清理 | 已合并 [#103](https://github.com/Conflux-Chain/wallet-bridge/pull/103) |
| 7-5 | Codex 审批链接（反馈 6） | 用户在 Codex 验证链接旁的提醒、跳转至系统默认浏览器及原连接请求 ID。Windows 和两种 macOS 的 CI 通过 | 已合并 [#104](https://github.com/Conflux-Chain/wallet-bridge/pull/104) |
| 7-6a | 首次使用与授权到期的产品要求（反馈 6） | 核对全局需求、当轮设计和验收场景 | 已合并 [#105](https://github.com/Conflux-Chain/wallet-bridge/pull/105) |
| 7-6b-1 | 服务签发单笔链接，允许读取对应的待审批请求 | 两份无 cookie 客户端、类型隔离、到期、取消、钱包交接及重启，三平台 CI 通过 | 已合并 [#106](https://github.com/Conflux-Chain/wallet-bridge/pull/106) |
| 7-6b-2 | 用单笔链接执行连接审批 | 两页竞争、同意／拒绝、跨请求隔离、超时回报与迁移，三平台 CI 通过 | 已合并 [#107](https://github.com/Conflux-Chain/wallet-bridge/pull/107) |
| 7-6b-3 | 单笔交易的执行身份与审批 | 并发发送、迟到哈希与数据迁移，三平台 CI 通过 | 已合并 [#108](https://github.com/Conflux-Chain/wallet-bridge/pull/108) |
| 7-6c-1 | 浏览器通过单笔链接审批连接 | 21 项连接与授权回归、用户真实钱包体验及三平台 CI 通过 | 已合并 [#109](https://github.com/Conflux-Chain/wallet-bridge/pull/109) |
| 7-6c-2 | 浏览器通过单笔链接审阅交易 | Windows Chrome 24 项回归、用户真实钱包拒绝验收及三平台 CI 通过 | 已合并 [#110](https://github.com/Conflux-Chain/wallet-bridge/pull/110) |
| 7-6c-3 | CLI 提供单笔审批链接 | Windows 打包程序与 Chrome 的 64 项回归、三平台 CI 通过。全新配置完成连接和模拟发送，链接重试、错误地址、签发期间结束及浏览器打开失败的专项用例重复 10 次通过 | 已合并 [#111](https://github.com/Conflux-Chain/wallet-bridge/pull/111) |
| 7-6c-4 | MCP 向 Codex 提供单笔审批链接 | Windows 打包程序与 Chrome 的 64 项回归通过。STDIO 客户端和服务重启后取回同一链接与期限，无管理 cookie 的浏览器完成连接和交易审阅，按原 ID 查回模拟钱包的迟到哈希 | 已合并 [#112](https://github.com/Conflux-Chain/wallet-bridge/pull/112)，三平台 CI 通过。用户决定在第 2 轮统一体验 |
| 7-6d | CLI 与 Codex 查看历史 | Windows 打包 CLI 与 STDIO 测试通过，覆盖空历史、已有记录、跨客户端分页和重启。HTTP 验证只读权限及 Session 空闲时间 | 已合并 [#113](https://github.com/Conflux-Chain/wallet-bridge/pull/113)，三平台 CI 通过 |
| 7-7 | 下一轮本地候选与体验指南 | 从 00a1380 构建 v0.1.0 三平台程序并核对清单，用户确认六项原反馈全部通过 | 已合并 [#114](https://github.com/Conflux-Chain/wallet-bridge/pull/114)，[第 2 轮复测结果](../../local-trials/v0.1.0/round-02/feedback.md)已记录 |

各 PR 从已合并的 `main` 开始。产品决定见[反馈处理方案](design.md)，本轮验收以[spec](spec.md)为准。

各问题按[体验反馈修复流程](../README.md#体验反馈修复)交付。

7-1 已用 Windows Git Bash 和本地构建的程序复现并对照反馈 1。修复后，错误写入 stderr、退出 2，stdout 为空。Go 回归覆盖省略、空值、漏填参数值、短 ID、大写 ID 及文本／JSON 输出。

7-2 已检查顶层菜单、6 个命令组和 21 个公开子命令。用户使用 `4535bec` 的 Windows 预览程序本地验收通过。交易帮助在 `Required arguments` 下列出 4 个必填字段，`Options` 说明金额、calldata 和费用的默认行为。
