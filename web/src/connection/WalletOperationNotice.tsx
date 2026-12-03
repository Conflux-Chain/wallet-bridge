import { t } from '../i18n';
import type { WalletOperation } from '../api/browser';

const descriptions = {
  ready: "已有连接正在核对账户和网络。完成该请求后可以处理下一项。",
  calling: "已有连接正在等待钱包返回。可以查看该请求的进度。",
  interrupted_calling: "原连接已中断。请先处理原钱包弹窗，再打开该请求手动继续或解除等待。",
} as const;

const transactionDescriptions = {
  ready: "这笔交易正在审阅，请等待本次审阅结束。",
  calling: "请等待钱包返回操作结果。",
  interrupted_calling: "原钱包调用已中断。请先检查钱包中是否还有待处理的弹窗。",
} as const;

export function WalletOperationNotice({ operation }: { operation: WalletOperation }) {
  if (operation.kind === 'transaction') {
    return <section aria-label={t("钱包占用情况")}>
      <h2>{t("钱包正在处理交易")}</h2>
      <p>{t(transactionDescriptions[operation.phase])}</p>
      <p>{t("交易请求 ID ")}<code>{operation.id}</code></p>
      <a href={'/?transaction=' + operation.id} target="_blank" rel="noopener">{t("在新标签页查看占用钱包的交易")}</a>
    </section>;
  }
  return <section aria-label={t("钱包占用情况")}>
    <h2>{t("钱包正在处理其他连接")}</h2>
    <p>{t(descriptions[operation.phase])}</p>
    <a href={'/?connection=' + operation.id} target="_blank" rel="noopener">{t("在新标签页查看占用钱包的请求")}</a>
  </section>;
}
