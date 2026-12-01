# 迭代 8 · 分步计划

| 反馈 | 独立 PR | 验收 |
| --- | --- | --- |
| 7 | [#116](https://github.com/Conflux-Chain/wallet-bridge/pull/116) 单笔审批无钱包时引导转交 | Windows Chrome 模拟钱包通过 66 项端到端测试和 9 项发现测试。端到端测试在临时副本的端口 28765 运行，覆盖完整链接、剪贴板失败、扩展迟到和已结束请求。 |
| 8 | 已合并 · [#117](https://github.com/Conflux-Chain/wallet-bridge/pull/117) 统一页面网络 ID 显示 | 用户已确认版式，三平台 CI 通过。Windows Chrome 在隔离端口 28766 通过 66 项端到端测试。覆盖已知网络、自定义名称、未知网络、大整数 ID 和钱包切链参数。 |
| 9 | 已合并 · [#118](https://github.com/Conflux-Chain/wallet-bridge/pull/118) 连接钱包与账户选择 | Windows Chrome 在隔离端口 28767 通过 68 项端到端测试，另通过 9 项钱包发现测试。用户确认弹窗调整，三平台 CI 通过。 |
| 10 | 已合并 · [#119](https://github.com/Conflux-Chain/wallet-bridge/pull/119) 连接请求自动更新 | Windows Chrome 在隔离端口 28768 通过 70 项端到端测试。用户验收、三平台 CI 通过。 |
| 11 | 已合并 · [#120](https://github.com/Conflux-Chain/wallet-bridge/pull/120) 交易页自动更新请求与钱包状态 | Windows Chrome 在隔离端口 28769 通过 72 项端到端测试，最终调整后复跑 25 项交易用例。用户确认，合并前后三平台 CI 均通过。 |
| 12 | 已合并 · [#121](https://github.com/Conflux-Chain/wallet-bridge/pull/121) 交易审阅卡片 | Windows Chrome 在隔离端口 28770 通过 73 项端到端用例，最终调整后复跑 10 项交易审阅用例。另用打包程序实测 1280 × 720 首屏与 390 × 700 窄窗口。用户通过本地预览确认长详情和底部按钮布局。 |
| 13 | 已合并 · [#122](https://github.com/Conflux-Chain/wallet-bridge/pull/122) 钱包状态就地提示 | Windows Chrome 在隔离端口 28770 通过 73 项端到端用例；用户已通过模拟钱包的实测截图与自动化结果，确认两项偏差、逐项纠正和发送按钮状态。 |

[需求](spec.md) · [已确认方案](design.md)

[第 3 轮候选包](../../local-trials/v0.1.0/round-03/guide.md)取自合并提交 `bfd0fa3`。Windows 从分发 ZIP 解包后，Chrome 模拟钱包通过 24 项连接、MCP 交易和钱包审阅用例。三个程序均已核对 SHA-256。真实钱包体验记录在[第 3 轮反馈](../../local-trials/v0.1.0/round-03/feedback.md)。

第 9 项体验后将底部「取消」改为弹窗右上角「×」。调整后本地 Chrome 的 7 项连接页回归通过，覆盖点击关闭、Esc 和焦点返回「连接钱包」。

第 7 项首次实测已确认 Codex 内置浏览器显示转交引导。用户发现目标浏览器仍重复显示转交按钮。修正后，本地 Chrome 的 9 项单笔审批测试通过，覆盖跳转、直接打开完整链接、扩展迟到时按钮消失。用户确认此次修正以自动化测试验收，三平台 CI 通过后合并。

### 11 月 30 日合并后 CI 复核

上海时间，当天已合入 main 的 #105～115 共 11 个提交，4 个 Windows 作业失败，其余 7 个三平台通过。修复随 #116 交付。

| 涉及提交 | 原始记录与处理 |
| --- | --- |
| [#108](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46346215657)、[#109](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46361375920) | 取消连接与查询 Session 的测试收到 HTTP 传输错误。日志只给出通用错误。真实 SQLite 测试夹具放宽单次请求时限，继续验证幂等与 Session 状态。 |
| [#109](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46361375920)、[#112](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46370508567) | 周期维护正在提交时，测试观察连接读到 SQLite 忙。观察端在原期限内重读，仍检查提交结果和服务是否异常退出。 |
| [#114](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46383236529) | 双 SQLite 连接的并发测试超过一秒锁等待。测试连接给并行写入更长的等待时间，仍要求所有调用返回正确的最终状态。 |

#116 自身还暴露了两处问题。授权链接测试需等第二次导航清除片段后再检查失效提示。Windows 升级回退发布记录时遇到访问拒绝，原子替换现在会对短暂的文件占用作有界重试，并在最终失败时保留路径与错误。Windows 本地相关 Go 测试连续 10 次、授权链接用例 12 次、独立程序回退用例 5 次均通过。

反馈 12 合并后的 macOS Intel 首次运行中，连接测试建立第二个 Session 时返回 409，之后三个连接页用例超时。同一提交单独重跑通过。现有日志未记录 409 的具体原因。[运行记录](https://github.com/Conflux-Chain/wallet-bridge/actions/runs/46587925909)
