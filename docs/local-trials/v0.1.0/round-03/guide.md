# v0.1.0 第 3 轮体验指南

本轮用一次测试网连接和一次交易审阅，复测[第 2 轮反馈 7～13](../round-02/feedback.md#bridge-ui-交互反馈)。准备装有 MetaMask 或 Fluent（EVM 模式）的 Chrome 和一个测试账户。交易在 Bridge 页面拒绝即可完成体验。

## 从 Codex 开始

已配置 `wallet_bridge_round03` 的机器可直接新开 Codex 对话。其他机器先按下方步骤准备程序并注册 MCP。

1. 输入「用 wallet_bridge_round03 连接 Conflux eSpace 测试网 71，给我审批链接并等待」。在无钱包的内置浏览器打开链接，应看到转交引导。点「在系统默认浏览器继续」，或把完整链接复制到装有钱包的 Chrome。目标页面应直接显示原请求。
2. 点「连接钱包」，试一次右上角 × 关闭，再打开选择钱包。单个已授权账户应直接显示，多个则手选。核对网络为「Conflux eSpace Testnet（71）」后点「同意连接」。Codex 应取得账户和 Session。
3. 输入「用刚才的 Session 创建一笔测试网交易，向自己发送 0 CFX，data 用 0x1234，意图写『体验交易详情』。给我审阅链接，等我在页面处理。」打开链接。卡片应区分调用方说明与实际的 0 CFX。展开「交易详情」核对原始数据和费用；缩窄窗口后滚动，检查「拒绝」「前往钱包确认」是否仍可见。
4. 在钱包中临时切换网络，查看「网络」行的当前值，点该行的切换按钮恢复。要复测地址偏差，可在钱包站点权限中移除固定地址的授权，让钱包只提供另一个地址。此时「发送地址」行应提示处理方法，发送按钮禁用。重新授权固定地址后，提示自动消失。
5. 在 Bridge 点「拒绝」。回到 Codex 查询原请求，应看到 `rejected`。可让 Codex 关闭本次 Session。

复测反馈 10 时，可另发一次连接请求，保持页面打开，请 Codex 取消这次请求。观察连接页是否自动变为「已取消」，或提示本次连接已结束。

## 准备程序和 MCP

解压 `wallet-bridge-v0.1.0-round-03.zip`，在含 `SHA256SUMS` 的目录打开终端。本仓库本机目录为 `dist/local-trials/v0.1.0/round-03`。清单 SHA-256 应为 `a707acb30b05fe31f5c14a74a2f755d84b749f2bd28a04c33b8eb3daedb51b2f`。若端口 18765 正由旧体验服务使用，处理完待审批请求后，用旧程序和旧数据目录执行 `service stop --json`。

**Windows Git Bash**

```bash
sha256sum SHA256SUMS && sha256sum -c SHA256SUMS
bridge="$(cygpath -aw ./wallet-bridge-windows-amd64.exe)"
trialData="$(cygpath -aw "$LOCALAPPDATA/WalletBridge-UAT-v0.1.0-round03")"
```

按[定位 Codex CLI](../../../codex.md#windows-git-bash-定位-codex-cli)设置 `codex_cli`。

**macOS Terminal**

```sh
shasum -a 256 SHA256SUMS && shasum -a 256 -c SHA256SUMS
case "$(uname -m)" in
  arm64)  bridge="$PWD/wallet-bridge-darwin-arm64" ;;
  x86_64) bridge="$PWD/wallet-bridge-darwin-amd64" ;;
esac
chmod u+x "$bridge"
trialData="$HOME/Library/Application Support/WalletBridge-UAT-v0.1.0-round03"
codex_cli=codex
```

**两个平台共用**

```sh
"$bridge" version --json
"$codex_cli" mcp add wallet_bridge_round03 -- "$bridge" mcp --data-dir "$trialData"
"$codex_cli" mcp get wallet_bridge_round03 --json
```

版本应为 `v0.1.0`，`revision` 以 `bfd0fa3` 开头，`modified` 为 `false`。

## 从 CLI 开始

在设置好 `bridge` 和 `trialData` 的终端运行以下命令。打开返回的链接，同意连接后，将返回的账户和 Session ID 填入下一条命令。交易链接的体验步骤同上。

```sh
wb() { "$bridge" "$@" --data-dir "$trialData"; }
wb connect --chain-id 71 --no-open
self='<连接返回的账户>'
session='<连接返回的 Session ID>'
wb transaction send --session-id "$session" --from "$self" --to "$self" --chain-id 71 --value 0 --data 0x1234 --intent '体验交易详情' --no-open
```

体验结束后按原编号[填写反馈](feedback.md)。需要停止服务时执行 `"$bridge" service stop --data-dir "$trialData" --json`。需要移除本轮 MCP 时执行 `"$codex_cli" mcp remove wallet_bridge_round03`。
