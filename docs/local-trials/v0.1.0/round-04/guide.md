# v0.1.0 第 4 轮体验指南

本轮复测[第 3 轮反馈 14～18](../round-03/feedback.md#新反馈)。用装有 Fluent 的测试浏览器配置、测试账户和 Conflux eSpace Testnet（71）。等待签名时可在钱包里拒绝，随后在 Codex 回查结果。

## 准备程序

解压 `wallet-bridge-v0.1.0-round-04.zip`，在含 `SHA256SUMS` 的目录打开终端。本机目录为 `dist/local-trials/v0.1.0/round-04`。清单 SHA-256 为 `51cddda92c6f37036cd57cb718600127a37c44e1c97f0c6e86fc1253c47eda30`。若端口 18765 正在运行上一轮服务，先在原页面处理完请求，再按[第 3 轮指南](../round-03/guide.md#从-cli-开始)用旧程序和旧数据目录正常停止。

**Windows Git Bash**

```bash
sha256sum SHA256SUMS && sha256sum -c SHA256SUMS
bridge="$(cygpath -aw ./wallet-bridge-windows-amd64.exe)"
trialData="$(cygpath -aw "$LOCALAPPDATA/WalletBridge-UAT-v0.1.0-round04")"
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
trialData="$HOME/Library/Application Support/WalletBridge-UAT-v0.1.0-round04"
codex_cli=codex
```

**两个平台共用**

```sh
"$bridge" version --json
"$codex_cli" mcp add wallet_bridge_round04 -- "$bridge" mcp --data-dir "$trialData"
"$codex_cli" mcp get wallet_bridge_round04 --json
```

核对版本 `v0.1.0`、源码 `075a141` 和 `modified: false`。

## 从 Codex 体验

审批链接的桌面端打开偏好见 [Codex 指南](../../../codex.md#验证连接和恢复)。

1. 新开对话，输入「用 wallet_bridge_round04 连接 Conflux eSpace 测试网 71，给我审批链接」。在装有 Fluent 的浏览器打开。请求和底部按钮应在同一卡片，左侧拒绝、右侧连接。选择钱包、授权账户 A 后点「同意连接」。
2. 请 Codex 再创建一个连接。只有 A 时可直接同意，也可在钱包中授权 B。已有多个地址时，应能点击整行选择。新 Session 绑定所选地址。
3. 告诉 Codex「用第一个 Session 向自己发送 0 CFX，给我审批链接」。在钱包的本站连接设置中切换到其他网络或账户，交易页应提示恢复 71 或 A。也可切回另一测试浏览器配置，检查缺少原钱包时是否提醒使用原钱包。
4. 恢复匹配后点「前往钱包确认」。摘要继续可见，底部显示圆环和一句带钱包名称的提示。在 Fluent 弹窗中点拒绝。回到 Codex 说「查一下刚才那笔交易」，应按原请求 ID 返回已拒绝。

从 CLI 体验时，在上方设置好 `bridge` 和 `trialData` 后，沿用[上一轮的连接与交易命令](../round-03/guide.md#从-cli-开始)。请按原编号[记录结果](feedback.md)。结束后可运行 `"$bridge" service stop --data-dir "$trialData" --json`。移除本轮 MCP 用 `"$codex_cli" mcp remove wallet_bridge_round04`。
