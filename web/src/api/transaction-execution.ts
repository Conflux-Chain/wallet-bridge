import { t } from '../i18n';
import { browserRequest, type PageApproval } from './browser';

export interface ReviewProgress {
  phase: 'unclaimed' | 'ready' | 'calling' | 'interrupted_ready' | 'interrupted_calling' | 'finished';
  recoverFromId?: string;
}
type Command = {
  action: 'claim' | 'recover' | 'heartbeat' | 'begin_preparation' | 'return_preparation' | 'return_unused_send';
  id: string;
  previousId?: string;
  callId?: string;
};
export class ReviewCommandError extends Error {}

const path = (transaction: string) => 'browser/transactions/' + transaction + '/execution';

export async function observeReview(transaction: string, approval?: PageApproval): Promise<ReviewProgress> {
  const response = await browserRequest(path(transaction), undefined, approval);
  if (!response.ok) throw new Error(t("无法读取审阅进度。"));
  return response.json();
}

export async function changeReview(transaction: string, command: Command, approval?: PageApproval): Promise<ReviewProgress & { invoke: boolean }> {
  return postReviewCommand(path(transaction), command, approval);
}

export async function postReviewCommand<T>(endpoint: string, body: object, approval?: PageApproval): Promise<T> {
  async function submit() {
    const response = await browserRequest(endpoint, body, approval);
    if (!response.ok) {
      if (response.status >= 500) throw new Error(t("服务暂时不可用。"));
      throw new ReviewCommandError((await response.json()).code);
    }
    return response.json();
  }
  try { return await submit(); }
  catch (error) {
    if (error instanceof ReviewCommandError) throw error;
    // Replay only the idempotent service command, with exactly the same identifiers.
    return submit();
  }
}

export function interruptReview(transaction: string, id: string, approval?: PageApproval) {
  void browserRequest(path(transaction), { action: 'interrupt', id }, approval, true).catch(() => {});
}
