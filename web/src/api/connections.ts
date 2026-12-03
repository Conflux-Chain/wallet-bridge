import type { PageApproval } from './browser';

export interface Connection {
  id: string;
  clientName: string;
  intent: string;
  uiLanguage?: string;
  chainId: string;
  chainName?: string;
  state: 'pending' | 'succeeded' | 'rejected' | 'expired' | 'canceled';
  expiresAt: string;
  walletBusy?: boolean;
}

export interface Execution {
  id: string;
  phase: 'ready' | 'calling' | 'interrupted_ready' | 'interrupted_calling' | 'finished';
  callId?: string;
}

export class ConnectionError extends Error {
  constructor(readonly code: string, readonly status?: number) { super(code); }
}

export function connectionAPI(id: string, approval?: PageApproval) {
  return async function call<T>(suffix = '', body?: object, keepalive = false): Promise<T> {
    const headers = new Headers();
    if (approval) {
      headers.set('X-Wallet-Bridge-Approval', approval.proof);
      if (suffix) headers.set('X-Wallet-Bridge-Page', approval.pageKey);
    }
    if (body) headers.set('Content-Type', 'application/json');
    const response = await fetch('/api/v1/browser/connections/' + id + suffix, {
      method: body ? 'POST' : 'GET', mode: 'same-origin', credentials: approval ? 'omit' : 'same-origin',
      headers, body: body && JSON.stringify(body), keepalive,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    if (!response.ok) throw new ConnectionError(result.code, response.status);
    return result as T;
  };
}

export function newID() { return crypto.randomUUID().replaceAll('-', ''); }
