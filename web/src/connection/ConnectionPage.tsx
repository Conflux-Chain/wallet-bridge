import { setPageLanguage, t } from '../i18n';
import { OpenInBrowser } from '../OpenInBrowser';
import { ApprovalCompletion } from '../ApprovalCompletion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectionAPI, ConnectionError, newID, type Connection, type Execution } from '../api/connections';
import type { PageApproval, WalletOperation } from '../api/browser';
import { WalletOperationNotice } from './WalletOperationNotice';
import type { DiscoveredWallet } from '../wallet/discovery';
import { useWalletDiscovery } from '../wallet/useWalletDiscovery';
import { WalletBrowserGuide } from '../wallet/WalletBrowserGuide';
import { ConnectWalletButton } from './ConnectWalletButton';
import { readWithTimeout, walletState } from '../wallet/state';
import { networkLabel } from '../wallet/networks';

import { requestStates } from '../requestStates';

const terminal = { ...requestStates, rejected: '已拒绝本次连接', canceled: '调用方已取消连接', expired: '连接请求已到期' } as const;

function errorMessage(error: unknown) {
  if (error instanceof ConnectionError) {
    const messages: Record<string, string> = {
      wallet_changed: t("钱包状态已改变，请确认当前账户和网络后重试。"),
      execution_conflict: t("执行状态已改变，请重新核对请求进度。"),
      connection_conflict: t("请求状态已改变，请核对最新结果。"),
      connection_not_found: t("找不到这个连接请求，请核对原链接。"),
      unauthenticated: t("浏览器授权已失效，请重新授权后打开原链接。"),
      wallet_busy: t("钱包正在处理另一项请求，请在该操作结束后重试。"),
      approval_unavailable: t("本次连接已结束或已到期。请回到发起方查看结果。"),
      invalid_approval_link: t("审批链接无效，请从发起方重新复制完整链接。"),
    };
    return messages[error.code] ?? t("服务未能完成本次操作。");
  }
  const code = (error as { code?: number } | null)?.code;
  if (code === 4001) return t("已在钱包中拒绝。请求仍在原期限内，可重试或拒绝本次连接。");
  if (code === 4902 || code === 4200 || code === -32601) return t("钱包无法自动切换，请在钱包内选择目标网络，再回到此页面。");
  return t("暂时无法确认结果，请检查钱包和本机服务。");
}

interface ConnectionPageProps {
  id: string;
  approval?: PageApproval;
  operation?: WalletOperation;
  statusUnavailable?: boolean;
  refreshStatus?: () => Promise<void>;
}

export function ConnectionPage({ id, approval, operation, statusUnavailable, refreshStatus }: ConnectionPageProps) {
  const call = useMemo(() => connectionAPI(id, approval), [id, approval]);
  const { discovery, wallets, selectedId } = useWalletDiscovery();
  const wallet = wallets.find((item) => item.id === selectedId);
  const [request, setRequest] = useState<Connection>();
  const [execution, setExecution] = useState<Execution>();
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof walletState>>>();
  const [manualAccount, setManualAccount] = useState('');
  const [manualAuthorization, setManualAuthorization] = useState(false);
  const account = snapshot?.accounts.length === 1 ? snapshot.accounts[0] : manualAccount;
  const [message, setMessage] = useState('');
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const op = useRef(false);
  const live = useRef(false);
  const own = useRef('');
  const previousCall = useRef('');
  const revision = useRef(0);
  const generation = useRef(0);
  const approvalEnded = useRef(false);

  const refresh = useCallback(async () => {
    if (approvalEnded.current) return;
    const stamp = ++generation.current;
    try {
      const next = await call<Connection>();
      const current = await call<Execution>('/execution').catch((error) => {
        if (error instanceof ConnectionError && error.code === 'execution_not_found') return undefined;
        throw error;
      });
      if (live.current && stamp === generation.current) {
        setReadError('');
        setPageLanguage(next.uiLanguage);
        setRequest(next);
        setExecution(current);
        if (next.state !== 'pending') own.current = '';
      }
    } catch (error) {
      if (live.current && stamp === generation.current) {
        if (!(error instanceof ConnectionError) || (error.status ?? 0) >= 500) {
          setReadError(t("正在重新连接…"));
          return;
        }
        if (approval && ['approval_unavailable', 'invalid_approval_link'].includes(error.code)) {
          approvalEnded.current = true;
          own.current = '';
        }
        setRequest(undefined);
        setExecution(undefined);
        setReadError(errorMessage(error));
      }
    }
  }, [call, approval]);

  useEffect(() => {
    live.current = true;
    let stopped = false;
    let timer: number;
    async function poll() {
      await refresh();
      if (!stopped && !approvalEnded.current) timer = window.setTimeout(poll, 3500);
    }
    void poll();
    const heartbeat = window.setInterval(() => {
      if (own.current) void call('/execution/heartbeat', { id: own.current }).catch(() => void refresh());
    }, 10000);
    function leave() {
      live.current = false;
      if (own.current) void call('/execution/interrupt', { id: own.current }, true).catch(() => {});
    }
    function restore(event: PageTransitionEvent) { if (event.persisted) location.reload(); }
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      leave();
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
    };
  }, [call, refresh]);

  const readWallet = useCallback(async (selected: DiscoveredWallet) => {
    if (discovery.getSnapshot().selectedId !== selected.id) return;
    const stamp = ++revision.current;
    const current = () => live.current && stamp === revision.current && discovery.getSnapshot().selectedId === selected.id;
    try {
      const next = await readWithTimeout(walletState(selected.provider));
      if (!current()) return;
      setSnapshot(next);
      setManualAccount(value => next.accounts.length > 1 && next.accounts.includes(value) ? value : '');
      return next;
    } catch (error) {
      if (!current()) return;
      setSnapshot(undefined);
      throw error;
    }
  }, [discovery]);

  useEffect(() => {
    if (!wallet || request?.state !== 'pending') return;
    const provider = wallet.provider;
    const retrying = t("暂时无法读取钱包状态，正在重新连接…");
    const disconnected = t("钱包已断开。请打开钱包后重试连接。");
    let activeReads = 0;
    const update = async (periodic: boolean) => {
      activeReads++;
      try {
        const next = await readWallet(wallet);
        if (!next || op.current) return;
        if (!periodic && next.accounts.length && next.chain === request.chainId) setMessage('');
        else setMessage(previous => previous === retrying || previous === disconnected ? '' : previous);
      } catch {
        setMessage(retrying);
      } finally {
        activeReads--;
      }
    };
    const walletChanged = () => { void update(false); };
    const visible = () => document.visibilityState === 'visible' && !op.current;
    const focus = () => { if (visible()) walletChanged(); };
    function disconnect() {
      revision.current++;
      setSnapshot(undefined);
      setManualAccount('');
      setMessage(disconnected);
    }
    const events = ['accountsChanged', 'chainChanged', 'connect'];
    for (const event of events) provider.on(event, walletChanged);
    provider.on('disconnect', disconnect);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    const poll = window.setInterval(() => { if (visible() && activeReads === 0) void update(true); }, 3500);
    return () => {
      revision.current++;
      window.clearInterval(poll);
      for (const event of events) provider.removeListener(event, walletChanged);
      provider.removeListener('disconnect', disconnect);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [wallet, request?.state, request?.chainId, readWallet]);

  async function perform(action: () => Promise<void>) {
    if (op.current) return;
    op.current = true;
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) {
      if (live.current && !approvalEnded.current) {
        if (error instanceof ConnectionError && error.code === 'wallet_busy') {
          own.current = '';
          if (refreshStatus) await refreshStatus();
          else setRequest(current => current && { ...current, walletBusy: true });
        } else {
          setMessage(errorMessage(error));
        }
      }
    }
    finally {
      if (live.current) await refresh();
      op.current = false;
      if (live.current) setBusy(false);
    }
  }

  async function claim() {
    if (!own.current) own.current = newID();
    const current = await call<Execution>('/execution/claim', { id: own.current });
    if (!live.current || current.phase !== 'ready') throw new ConnectionError('execution_conflict');
    previousCall.current = current.callId ?? '';
    setExecution(current);
    return current.id;
  }

  async function invoke(selected: DiscoveredWallet, rpc: { method: string; params?: readonly unknown[] }, claimedId?: string) {
    const executionId = claimedId ?? await claim();
    const callId = newID();
    const permit = await call<{ invoke: boolean }>('/execution/begin', {
      id: executionId, callId, previousCallId: previousCall.current || undefined,
    });
    if (!permit.invoke) throw new ConnectionError('execution_conflict');
    previousCall.current = callId;
    try {
      if (!live.current) return;
      await selected.provider.request(rpc);
    } finally {
      await call('/execution/return', { id: executionId, callId });
    }
    if (live.current) await readWallet(selected);
  }

  async function chooseOtherAccount(selected: DiscoveredWallet) {
    // A successful grant can expose several addresses without identifying the intended one.
    setManualAccount('');
    setManualAuthorization(false);
    try {
      await invoke(selected, { method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    } catch (error) {
      const code = (error as { code?: number } | null)?.code;
      if (code === 4001) {
        setMessage(t("已关闭钱包账户选择。"));
      } else if (code === 4200 || code === -32601 || code === -32004) {
        setManualAuthorization(true);
      } else {
        throw error;
      }
      // A closed popup can still coincide with a change to the site's permissions.
      const current = await readWallet(selected);
      if (current && current.accounts.includes(account)) setManualAccount(account);
    }
  }

  async function prepareWallet(selected: DiscoveredWallet) {
    revision.current++;
    discovery.select(selected.id);
    setSnapshot(undefined);
    setManualAccount('');
    setManualAuthorization(false);
    const executionId = await claim();
    const next = await readWallet(selected);
    if (next?.accounts.length === 0) await invoke(selected, { method: 'eth_requestAccounts' }, executionId);
  }

  async function complete() {
    if (!wallet || !snapshot || !request || !account) return;
    const chosen = account;
    const stamp = revision.current;
    const executionId = await claim();
    if (stamp !== revision.current) throw new ConnectionError('wallet_changed');
    const actual = await readWallet(wallet);
    if (!actual || !actual.accounts.includes(chosen) || actual.chain !== request.chainId ||
        (snapshot.accounts.length === 1 && actual.accounts.length > 1)) {
      setMessage(t("账户或网络已改变，请重新核对后同意。"));
      return;
    }
    const info = wallet.info;
    const result = await call<Connection>('/execution/complete', { id: executionId,
      wallet: info ? { kind: 'eip6963', name: info.name, rdns: info.rdns } : { kind: 'legacy', name: t("浏览器注入钱包") },
      account: chosen, chainId: actual.chain,
    });
    showDecision(result);
  }

  function showDecision(result: Connection) {
    if (!live.current) return;
    own.current = '';
    // Scoped reads stop at the decision. Keep the receipt even if an earlier poll returns 410.
    approvalEnded.current = !!approval;
    generation.current++;
    setExecution(undefined);
    setReadError('');
    setMessage('');
    setRequest(result);
  }

  async function resume() {
    if (!execution) return;
    // User confirmed the previous popup is closed; fence late results using a new ID.
    if (execution.id === own.current && execution.phase === 'calling') {
      await call('/execution/interrupt', { id: execution.id });
    }
    const replacement = newID();
    own.current = replacement; // A lost response can be reconciled by observing this ID.
    previousCall.current = '';
    revision.current++;
    setManualAccount('');
    setSnapshot(undefined);
    discovery.clearSelection();
    const next = await call<Execution>('/execution/recover', { id: replacement, previousId: execution.id });
    own.current = next.phase === 'ready' ? next.id : '';
    setExecution(next);
  }

  const pending = request?.state === 'pending' && Date.parse(request.expiresAt) > Date.now();
  const blocker = operation?.kind === 'connection' && operation.id === id ? undefined : operation;
  const walletBlocked = !!blocker || !!request?.walletBusy;
  const available = !walletBlocked && (!execution || execution.id === own.current && execution.phase === 'ready');
  const interrupted = execution?.phase === 'interrupted_ready' || execution?.phase === 'interrupted_calling';
  const canResume = interrupted || execution?.phase === 'calling' && execution.id === own.current;
  const recoveryAction = pending ? t("已处理原钱包弹窗，继续连接") : t("已处理原钱包弹窗，解除等待");
  if (readError || statusUnavailable) return <main><p role="status">{statusUnavailable ? t("正在重新连接…") : readError}</p></main>;
  if (approval && !request && !message) return <main><p role="status">{t("正在读取请求…")}</p></main>;
  if (approval && pending && wallets.length === 0) {
    return <main><WalletBrowserGuide discovery={discovery} proof={approval.proof} /></main>;
  }
  const walletPicker = <ConnectWalletButton wallets={wallets} selected={wallet} disabled={busy} refresh={discovery.refresh}
    choose={selected => void perform(() => prepareWallet(selected))} />;
  return <main className="connection-page">
    <section className="connection-card" aria-label={t("连接请求")}>
      <h1>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <path d="M20 8V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6" />
          <path d="M21 12h-4a2 2 0 0 0 0 4h4" />
        </svg>{t("连接钱包")}</h1>
      {!approval && wallets.length === 0 && <OpenInBrowser />}
      {request && <dl className="connection-summary">
        <div><dt>{t("调用方提供的名称")}</dt><dd>{request.clientName}</dd></div>
        <div><dt>{t("目标网络")}</dt><dd>{networkLabel(request.chainId, request.chainName)}</dd></div>
        {request.intent && <div><dt>{t("调用方描述")}</dt><dd>{request.intent}</dd></div>}
        <div><dt>{t("有效期至")}</dt><dd>{new Date(request.expiresAt).toLocaleTimeString(document.documentElement.lang)}</dd></div>
      </dl>}
      {pending && blocker && <WalletOperationNotice operation={blocker} />}
      {pending && request.walletBusy && <p>{t("钱包正在处理其他请求，结束后可继续连接。")}</p>}
      <div className="connection-controls" aria-busy={busy}>
        {!!request && !pending && <h2>{request.state === 'pending' ? t("连接请求已到期") : t(terminal[request.state])}</h2>}
        {(request?.state === 'succeeded' || request?.state === 'rejected') && !busy && !canResume && <ApprovalCompletion />}
        <p role="status">{message || (busy ? t("正在处理…") : !request ? t("正在读取请求…") : '')}</p>
        {pending && available && <>
          {wallet && walletPicker}
          {wallet && snapshot && snapshot.accounts.length > 0 && <>
            {snapshot.chain !== request.chainId && <div className="connection-network">
              <p>{t("钱包当前网络 ")}{networkLabel(snapshot.chain)}</p>
              <button disabled={busy} onClick={() => void perform(() => invoke(wallet, { method: 'wallet_switchEthereumChain', params: [{ chainId: request.chainId }] }))}>{t("切换到 ")}{networkLabel(request.chainId, request.chainName)}</button>
            </div>}
            <fieldset className="connection-accounts" disabled={busy}>
              <legend>{t("本次连接账户")}</legend>
              <div className={snapshot.accounts.length === 1 ? 'single-account' : 'account-list'}>
                {snapshot.accounts.length === 1 ? <code>{account}</code> : snapshot.accounts.map(address =>
                  <label className="account-option" key={address}>
                    <input type="radio" name="connection-account" value={address} checked={account === address}
                      onChange={() => setManualAccount(address)} />
                    <code>{address}</code>
                  </label>
                )}
                <button className="account-permissions" onClick={() => void perform(() => chooseOtherAccount(wallet))}>{t("在钱包中选择其他账户")}</button>
              </div>
            </fieldset>
            {manualAuthorization && <p role="note">{t("请打开钱包扩展，在本站的连接设置中授权或切换账户。此页会自动更新。")}</p>}
          </>}
          <footer className="connection-actions">
            <button className="secondary" disabled={busy} onClick={() => void perform(async () => {
              const executionId = await claim();
              const result = await call<Connection>('/execution/reject', { id: executionId });
              showDecision(result);
            })}>{t("拒绝本次连接")}</button>
            {!wallet && walletPicker}
            {wallet && !busy && !snapshot?.accounts.length &&
              <button onClick={() => void perform(() => prepareWallet(wallet))}>{t("重试连接")}</button>}
            {wallet && !!snapshot?.accounts.length &&
              <button disabled={busy || !account || snapshot.chain !== request.chainId} onClick={() => void perform(complete)}>{t("同意连接")}</button>}
          </footer>
        </>}
        {request && canResume && !walletBlocked && !busy && <button onClick={() => void perform(resume)}>
          {execution?.phase === 'interrupted_ready' ? t("继续连接") : recoveryAction}
        </button>}
        {pending && !available && !walletBlocked && <p>{execution?.phase.includes('calling') ? t("正在等待钱包操作结束。") : t("此请求已有连接操作，请在原页面核对进度。")}</p>}
      </div>
    </section>
    {!approval && <a href="/">{t("浏览器授权管理")}</a>}
  </main>;
}
