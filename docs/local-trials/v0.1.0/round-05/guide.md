# v0.1.0 第 5 轮体验指南

本轮整体验证连接、签名前卡片和审批结果，使用 Fluent 独立测试配置与 Conflux eSpace Testnet（71）。[上一轮反馈与逐项验收](../round-04/feedback.md)

## 准备程序

解压 `wallet-bridge-v0.1.0-round-05.zip`，在含 `SHA256SUMS` 的 `round-05` 目录打开终端。本机文件在 `dist/local-trials/v0.1.0/round-05`。清单的 SHA-256 是 `d73725d6720f08b7cf511722db0281e8258a6225b507050407b8c9b1160dd5ac`。

如果端口 18765 仍由上一轮服务占用，先处理完待审批请求，再用上一轮的程序和数据目录正常停止服务。[第 4 轮指南](../round-04/guide.md#从-codex-体验)

**Windows Git Bash**

```bash
sha256sum SHA256SUMS && sha256sum -c SHA256SUMS
bridge="$(cygpath -aw ./wallet-bridge-windows-amd64.exe)"
trialData="$(cygpath -aw "$LOCALAPPDATA/WalletBridge-UAT-v0.1.0-round05")"
```

按[定位 Codex CLI](../../../codex.md#windows-git-bash-定位-codex-cli)设置 `codex_cli`。

**macOS Terminal**

```sh
shasum -a 256 SHA256SUMS && shasum -a 256 -c SHA256SUMS
case "$(uname -m)" in
  arm64) bridge="$PWD/wallet-bridge-darwin-arm64" ;;
  x86_64) bridge="$PWD/wallet-bridge-darwin-amd64" ;;
esac
chmod u+x "$bridge"
trialData="$HOME/Library/Application Support/WalletBridge-UAT-v0.1.0-round05"
codex_cli=codex
```

**两个平台共用**

```sh
"$bridge" version --json
"$codex_cli" mcp add wallet_bridge_round05 -- "$bridge" mcp --data-dir "$trialData"
"$codex_cli" mcp get wallet_bridge_round05 --json
```

核对版本 `v0.1.0`、源码 `a0c2816` 和 `modified: false`。

## 从 Codex 体验

1. 新开对话，说「用 wallet_bridge_round05 连接 Conflux eSpace 测试网，给我审批链接」。打开「连接钱包」，使用测试账户同意连接。回到对话，应看到钱包、网络和账户。若要复制地址，可说「给我刚才那笔的完整链接」。[设置本地链接打开方式](../../../codex.md#验证连接和恢复)
2. 说「用刚才的 Session，准备一笔给自己转 1.5 CFX 的交易，我先审阅」。卡片应突出金额、收款人和网络。打开「审阅交易」，确认按钮和调用方说明均为中文。点击「拒绝这笔交易」，页面应提示可以关闭。回到 Codex 查刚才那笔，应显示已拒绝。
3. 在同一对话用英文说 “Using the same session, prepare a transfer of 1.5 CFX to myself for review.” 新卡片、审批页和意图应显示英文。也可用韩文提问，预期是韩文卡片、英文审批页和英文意图。
4. 需要核对已发送交易时，可请 Codex 查询已有测试网交易。应展示哈希及区块浏览器链接。对话中有适用的只读回执工具时，交易打包后可显示执行成功或失败。

CLI 输入与停止服务的步骤见[第 3 轮指南](../round-03/guide.md#从-cli-开始)，使用上方设置的 `bridge` 和 `trialData`。结束后可用 `"$codex_cli" mcp remove wallet_bridge_round05` 移除本轮 MCP。[填写本轮反馈](feedback.md)
