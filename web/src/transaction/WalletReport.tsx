import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { postReviewCommand } from '../api/transaction-execution';
import type { PageApproval } from '../api/browser';
import type { TransactionReceipt } from '../api/transactions';

type Outcome = { txHash: string } | { errorCode: number };
type Report = { id: string; callId: string; pageKey?: string } & Outcome;
const pending = new Map<string, Report>();
const changes = new EventTarget();
const storageKey = (request: string) => 'wallet-bridge.result.' + request;

export function retainReport(request: string, id: string, callId: string, outcome: Outcome, pageKey?: string) {
  const report = { id, callId, pageKey, ...outcome };
  pending.set(request, report);
  try { sessionStorage.setItem(storageKey(request), JSON.stringify(report)); } catch { /* Keep the in-memory copy. */ }
  changes.dispatchEvent(new Event(request));
}

function pendingReport(request: string): Report | undefined {
  if (pending.has(request)) return pending.get(request);
  try { return JSON.parse(sessionStorage.getItem(storageKey(request)) ?? 'null') ?? undefined; }
  catch { return undefined; }
}

export function hasPendingWalletReport(request: string) {
  return !!pendingReport(request);
}

export function WalletReport({ request, grant, approval, onReceipt }: {
  request: string; grant?: string; approval?: PageApproval; onReceipt: (receipt: TransactionReceipt) => void;
}) {
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    async function deliver() {
      const report = pendingReport(request);
      if (!report || !!report.pageKey !== !!approval) return;
      const { pageKey, ...body } = report;
      setMessage('');
      try {
        const original = approval && pageKey ? { proof: approval.proof, pageKey } : undefined;
        const receipt = await postReviewCommand<TransactionReceipt>('browser/transactions/' + request + '/result', body, original);
        pending.delete(request);
        try { sessionStorage.removeItem(storageKey(request)); } catch { /* Service has the result. */ }
        if (active) onReceipt(receipt);
      } catch {
        if (active) setMessage(approval ? t("钱包结果待补交。请保留此标签页，本机服务恢复后可重试。") :
          t("钱包结果待补交。请保留此标签页，检查本机服务与浏览器授权后重试。"));
      }
    }
    changes.addEventListener(request, deliver);
    void deliver();
    return () => { active = false; changes.removeEventListener(request, deliver); };
  }, [request, grant, retry, approval, onReceipt]);
  return message && <section aria-label={t("钱包结果补交")}><p>{message}</p>
    <button type="button" onClick={() => setRetry(n => n + 1)}>{t("补交钱包结果")}</button>
  </section>;
}
