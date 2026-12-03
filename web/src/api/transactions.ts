import { t } from '../i18n';
import { browserRequest, type PageApproval } from './browser';

export interface TransactionReview {
  id: string;
  clientName: string;
  intent: string;
  uiLanguage?: string;
  state: 'pending' | 'awaiting_wallet' | 'uncertain' | 'sent' | 'rejected' | 'canceled' | 'expired';
  expiresAt: string;
  handedOffAt?: string;
  canReturnUnusedSend?: boolean;
  txHash?: string;
  wallet: { kind: 'eip6963' | 'legacy'; name: string; rdns?: string };
  transaction: {
    from: string; to: string; value: string; chainId: string; data: string;
    gas?: string; gasPrice?: string; maxFeePerGas?: string; maxPriorityFeePerGas?: string;
  };
}

export class TransactionReadError extends Error {}
export type TransactionReceipt = Pick<TransactionReview, 'id' | 'state' | 'txHash'>;

export async function finishReview(id: string, decision: 'cancel' | 'reject', approval?: PageApproval): Promise<TransactionReceipt> {
  const response = await browserRequest('browser/transactions/' + id + '/' + decision, {}, approval);
  if (!response.ok) throw new Error(t("操作结果尚未确认"));
  return response.json();
}

export async function readTransaction(id: string, approval?: PageApproval): Promise<TransactionReview> {
  const response = await browserRequest('browser/transactions/' + id, undefined, approval && { proof: approval.proof });
  if (approval && response.status === 410) throw new TransactionReadError(t("本次交易已结束、已交给钱包或已到期。请回到发起方查询原请求。"));
  if (approval && response.status === 401) throw new TransactionReadError(t("审批链接无效。请从发起方重新复制完整交易链接。"));
  if (response.status === 401) throw new TransactionReadError(t("浏览器授权已失效。请运行 wallet-bridge ui 重新授权，再打开原链接。"));
  if (response.status === 404) throw new TransactionReadError(t("找不到这笔交易，请核对调用方提供的原链接。"));
  if (response.status >= 500) throw new Error('Transaction service unavailable');
  if (!response.ok) throw new TransactionReadError(t("暂时无法读取交易，请检查本机服务。"));
  const review: TransactionReview = await response.json();
  if (review.id !== id) throw new TransactionReadError(t("响应的交易请求 ID 与链接不一致。"));
  return review;
}
