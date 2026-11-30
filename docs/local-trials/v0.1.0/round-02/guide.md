# v0.1.0 第 2 轮体验指南

本轮复测[第 1 轮的六条反馈](../round-01/feedback.md)。使用装有 MetaMask 或 Fluent（EVM 模式）的 Chrome；连接和拒绝交易可用零余额测试账户。

## 准备程序

解压本轮体验包，进入含三个程序和 `SHA256SUMS` 的目录。本仓库本地副本位于 `dist/local-trials/v0.1.0/round-02`。版本应为 `v0.1.0`，源码为 [00a1380](https://github.com/Conflux-Chain/wallet-bridge/commit/00a138006c6b427afc6bb1d048de64514d963976)，`modified` 为 `false`。清单 SHA-256 为 `55629473862a88a1939f8fdf6009df65a0ba587598036fb4ee25f6669199733d`。

**Windows Git Bash**

```bash
sha256sum SHA256SUMS
sha256sum -c SHA256SUMS
bridge="$(cygpath -aw ./wallet-bridge-windows-amd64.exe)"
trialData="$(cygpath -aw "$LOCALAPPDATA/WalletBridge-UAT-v0.1.0-round02")"
wb() { "$bridge" "$@" --data-dir "$trialData"; }
"$bridge" version --json
```

**macOS Terminal**

```sh
shasum -a 256 SHA256SUMS
shasum -a 256 -c SHA256SUMS
bridge="$PWD/wallet-bridge-darwin-$(uname -m)"
if [ "$(uname -m)" = x86_64 ]; then bridge="$PWD/wallet-bridge-darwin-amd64"; fi
chmod u+x "$bridge"
trialData="$HOME/Library/Application Support/WalletBridge-UAT-v0.1.0-round02"
wb() { "$bridge" "$@" --data-dir "$trialData"; }
"$bridge" version --json
```

若另一份 Bridge 已占用本机端口 18765，先结束其钱包弹窗，并用原程序、原数据目录执行 `service stop --json`。本轮命令会按需启动服务。

## CLI 与 Git Bash（反馈 1–5）

1. 运行 `"$bridge" --help` 和 `"$bridge" transaction send --help`，查看命令用途、必填项、可选项和默认值。运行 `wb session get aaa --json`，应得到 `bad_request` 和取得有效 Session ID 的提示。可再运行以下命令，验证发送时能直接指出 `--session-id` 有误。

   ```sh
   self=0x1111111111111111111111111111111111111111
   wb transaction send --session-id aaa --from "$self" --to "$self" --chain-id 71
   ```

2. 运行 `wb activity list`。首次使用本轮数据目录时应看到空历史。运行 `wb connect --chain-id 71 --no-open`，把完整链接复制到装有钱包的 Chrome。直接核对账户和网络，点「同意连接」，终端会返回 Session ID 和账户。
3. 在五分钟内用上一步的实际值替换下面两个占位符。打开终端返回的完整交易链接，核对地址、金额和网络，在页面点「拒绝这笔交易」。终端应返回 `rejected`。反馈 2 本轮继续显式传入 Session ID，请记录现在能否顺利找到并传入它。

   ```sh
   self='<连接返回的账户>'
   session='<连接返回的 Session ID>'
   wb transaction send --session-id "$session" --from "$self" --to "$self" --chain-id 71 --value 0 --no-open
   ```

## Codex 首次使用与历史（反馈 3、4、6）

在本机已配置本轮 MCP 时直接新开 Codex 对话。其他机器首次配置时，在上面的终端运行以下命令。Git Bash 先按[定位 Codex CLI](../../../codex.md#windows-git-bash-定位-codex-cli)设置 `codex_cli`，macOS 使用 `codex_cli=codex`。

```sh
"$codex_cli" mcp add wallet_bridge_round02 -- "$bridge" mcp --data-dir "$trialData"
"$codex_cli" mcp get wallet_bridge_round02 --json
```

1. 输入「用 wallet_bridge_round02 连接 Conflux eSpace 测试网 71，给我审批链接并等待」。若链接在内置浏览器打开，点「在系统默认浏览器继续」。也可将含 `#approval=` 的完整链接复制到安装了钱包的另一 Chrome 配置。应直接看到原请求，无需运行 `wallet-bridge ui`。同意后核对 Codex 返回的账户与网络。
2. 输入「用刚才的 Session 创建一笔向自己转 0 CFX 的交易，给我审阅链接」。在原交易页点「拒绝这笔交易」。回到 Codex 输入「按刚才的交易请求 ID 查询结果」，应返回 `rejected`。
3. 输入「关闭刚才的 Session，再用 wallet_bridge_round02 查看最近一条活动」，然后输入「继续下一页」。也可在终端运行 `wb activity list --limit 1 --json`，用返回的 `nextAfter` 运行 `wb activity list --limit 1 --after '<游标>'`。最新创建的请求排在前面，翻页或查看历史时无需连接钱包。

## 结束

退出测试会话，运行 `wb service stop --json`，预期返回 `stopped`。需要复查时保留本轮数据目录。要移除本轮 MCP，运行 `"$codex_cli" mcp remove wallet_bridge_round02`。在[第 2 轮反馈](feedback.md)按原编号填写环境和结果。
