# 本地候选版本体验

| 目标版本 | 轮次 | 源提交 | 体验文档 |
| --- | --- | --- | --- |
| v0.1.0 | 第 5 轮 · 2026-12-03 | [a0c2816](https://github.com/Conflux-Chain/wallet-bridge/commit/a0c28165bb35584a6fc47879e2201701a2387b2e) | [体验指南](v0.1.0/round-05/guide.md) · [填写反馈](v0.1.0/round-05/feedback.md) |
| v0.1.0 | 第 4 轮 · 2026-12-03 | [075a141](https://github.com/Conflux-Chain/wallet-bridge/commit/075a141a9208c510ecbf48cae63c3a3a908c122d) | [体验指南](v0.1.0/round-04/guide.md) · [填写反馈](v0.1.0/round-04/feedback.md) |
| v0.1.0 | 第 3 轮 · 2026-12-01 | [bfd0fa3](https://github.com/Conflux-Chain/wallet-bridge/commit/bfd0fa333f2a2080f50950ea67ac8743c763d6a6) | [体验指南](v0.1.0/round-03/guide.md) · [填写反馈](v0.1.0/round-03/feedback.md) |
| v0.1.0 | 第 2 轮 · 2026-11-30 | [00a1380](https://github.com/Conflux-Chain/wallet-bridge/commit/00a138006c6b427afc6bb1d048de64514d963976) | [体验指南](v0.1.0/round-02/guide.md) · [填写反馈](v0.1.0/round-02/feedback.md) |
| v0.1.0 | 第 1 轮 · 2026-11-26 | [b80f843](https://github.com/Conflux-Chain/wallet-bridge/commit/b80f8438978b639c8a0ea97f34546bee40726cfb) | [体验指南](v0.1.0/round-01/guide.md) · [填写反馈](v0.1.0/round-01/feedback.md) |

同一份体验包收到的意见追加到当轮反馈。交付下一份候选包时，在目标版本下新增 `round-02` 等目录，并在表中登记。每轮指南记录程序内嵌版本、源提交和清单 SHA-256。相同操作可引用前一轮指南，本轮写明变化和需要复测的条目。

用户结束本轮反馈收集后，核对问题编号，以一个文档 PR 归档。随后在修复迭代的 `spec.md` 定范围、`design.md` 记确认方案、`plan.md` 跟踪修复与验证。每个问题的 PR 及用户本地验收按[体验反馈修复流程](../iterations/README.md#体验反馈修复)执行。计划内修复合并后，从 `main` 构建下一轮候选包。

复测时链接原反馈编号，记录所用轮次和结果，保留首次遇到问题时的描述。正式发布使用用户最终确认的那一轮文件。[发布流程](../iterations/06-release-upgrade/release.md)
