import { setPageLanguage } from '../i18n';

export const bridgeOrigin = 'http://127.0.0.1:18765';

export interface WalletOperation {
  kind: 'connection' | 'transaction';
  id: string;
  phase: 'ready' | 'calling' | 'interrupted_calling';
}

export interface BrowserStatus {
  activeWalletRequest?: WalletOperation;
  startedAt: string;
  info: { version: string; capabilities: string[] };
  browser: { id: string; issuedAt: string; expiresAt: string };
}

export interface PageApproval {
  proof: string;
  pageKey: string;
}

export type View =
  | { kind: 'authorized'; status: BrowserStatus }
  | { kind: 'scoped'; target: 'connection' | 'transaction'; id: string; approval: PageApproval }
  | { kind: 'invalid-approval' }
  | { kind: 'checking' | 'unauthorized' | 'logged-out' | 'link-error' | 'exchange-uncertain' | 'logout-uncertain' | 'unavailable' | 'cookie-error' | 'preview' };

export function browserRequest(path: string, body?: object, access?: { proof: string; pageKey?: string }, keepalive = false) {
  const headers = new Headers();
  if (access) headers.set('X-Wallet-Bridge-Approval', access.proof);
  if (access?.pageKey) headers.set('X-Wallet-Bridge-Page', access.pageKey);
  if (body) headers.set('Content-Type', 'application/json');
  return fetch(`/api/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: access ? 'omit' : 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(5000),
    headers, body: body && JSON.stringify(body), keepalive,
  });
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export async function checkStatus(): Promise<View> {
  if (location.origin !== bridgeOrigin) return { kind: 'preview' };
  try {
    const response = await browserRequest('status');
    if (response.status === 401) return { kind: 'unauthorized' };
    if (!response.ok) return { kind: 'unavailable' };
    const value = await response.json();
    if (value?.state !== 'running' || value?.info?.name !== 'wallet-bridge' || value?.info?.ready !== true ||
        value?.info?.apiVersion?.major !== 1 || !Array.isArray(value?.info?.capabilities) ||
        !value.info.capabilities.includes('browser.authorization') || typeof value.info.version !== 'string' ||
        !timestamp(value.startedAt) || !/^[0-9a-f]{32}$/.test(value?.browser?.id ?? '') ||
        !timestamp(value?.browser?.issuedAt) || !timestamp(value?.browser?.expiresAt) || value.browser.state !== 'active') {
      return { kind: 'unavailable' };
    }
    let operation = value.activeWalletRequest;
    if (operation === undefined && value.walletOperation !== undefined) {
      const legacy = value.walletOperation;
      operation = { kind: 'connection', id: legacy?.connectionId, phase: legacy?.phase };
    }
    if (operation !== undefined && (!['connection', 'transaction'].includes(operation?.kind) ||
        typeof operation?.id !== 'string' || !/^[0-9a-f]{32}$/.test(operation.id) ||
        !['ready', 'calling', 'interrupted_calling'].includes(operation.phase))) {
      return { kind: 'unavailable' };
    }
    return { kind: 'authorized', status: { ...value, activeWalletRequest: operation } };
  } catch {
    return { kind: 'unavailable' };
  }
}

// Scoped links stay copyable. Only a management ticket is consumed on entry.
export async function initialize(): Promise<View> {
  const fragment = location.hash;
  if (location.origin === bridgeOrigin && fragment.startsWith('#approval')) {
    const params = new URLSearchParams(location.search);
    const [target, id] = params.entries().next().value ?? [];
    const match = /^#approval=([0-9]+\.[0-9a-f]{64})(?:&lang=(zh))?$/.exec(fragment);
    if (location.pathname !== '/' || params.size !== 1 || (target !== 'connection' && target !== 'transaction') ||
        !id || !/^[0-9a-f]{32}$/.test(id) || !match) return { kind: 'invalid-approval' };
    setPageLanguage(match[2]);
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const pageKey = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return { kind: 'scoped', target, id, approval: { proof: match[1], pageKey } };
  }
  if (fragment) {
    try {
      history.replaceState(history.state, '', location.pathname + location.search);
    } catch {
      return { kind: 'link-error' };
    }
  }
  if (location.origin !== bridgeOrigin) return { kind: 'preview' };
  if (!fragment) return checkStatus();
  const match = /^#authorize=([0-9a-f]{64})$/.exec(fragment);
  if (!match) return { kind: 'link-error' };
  try {
    const response = await browserRequest('browser/authorize', { ticket: match[1] });
    if (response.status === 401) return { kind: 'link-error' };
    if (!response.ok) return { kind: 'exchange-uncertain' };
  } catch {
    return { kind: 'exchange-uncertain' };
  }
  const view = await checkStatus();
  return view.kind === 'unauthorized' ? { kind: 'cookie-error' } : view;
}

export async function logout(): Promise<View> {
  if (location.origin !== bridgeOrigin) return { kind: 'preview' };
  try {
    const response = await browserRequest('browser/logout', {});
    if (response.status === 401) return { kind: 'unauthorized' };
    if (response.ok && (await response.json())?.state === 'revoked') return { kind: 'logged-out' };
  } catch {
    // A lost response cannot tell us whether revocation committed. Never replay.
  }
  return { kind: 'logout-uncertain' };
}
