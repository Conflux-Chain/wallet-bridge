import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TransactionReview } from '../api/transactions';
import type { WalletDiscovery, DiscoveredWallet } from '../wallet/discovery';
import { networkLabel } from '../wallet/networks';
import { walletState } from '../wallet/state';
import type { ReviewExecution } from './useReviewExecution';

function matchingWallets(discovery: WalletDiscovery, binding: TransactionReview['wallet']) {
  const { wallets, injectedProvider } = discovery.getSnapshot();
  if (binding.kind === 'legacy') return wallets.filter(wallet => !wallet.info && wallet.provider === injectedProvider);
  return wallets.filter(wallet => wallet.info && wallet.info.name === binding.name && wallet.info.rdns === binding.rdns);
}

interface WalletFields {
  onMismatch: (mismatch: boolean) => void;
  actionBar: HTMLElement | null;
  networkField: HTMLElement | null;
  senderField: HTMLElement | null;
}

export function TransactionWallet({ review, execution, discovery, ...fields }: {
  review: TransactionReview; execution?: ReviewExecution; discovery: WalletDiscovery;
} & WalletFields) {
  const matches = matchingWallets(discovery, review.wallet);
  const { onMismatch } = fields;
  const matched = matches.length === 1 ? matches[0] : undefined;
  const previousWallet = useRef<DiscoveredWallet | undefined>(undefined);
  useEffect(() => {
    if ((previousWallet.current && matched !== previousWallet.current) || matches.length > 1) onMismatch(true);
    if (matched) previousWallet.current = matched;
  }, [matched, matches.length, onMismatch]);
  return <section className="wallet-check" aria-label="钱包状态核对">
    {matched
      ? <WalletReadings key={matched.id} wallet={matched} review={review} discovery={discovery} execution={execution} {...fields} />
      : <>
        <p>{matches.length > 1 ? '多个钱包使用相同的名称和 rdns。请在只启用目标钱包的浏览器配置中重新打开原交易。'
          : '未发现 Session 固定的钱包。请检查浏览器配置和扩展是否已启用。'}</p>
        <button type="button" className="secondary" onClick={discovery.refresh}>重新检测钱包</button>
      </>}
  </section>;
}

function WalletReadings({ wallet, review, discovery, execution, actionBar, networkField, senderField, onMismatch }: {
  wallet: DiscoveredWallet; review: TransactionReview; discovery: WalletDiscovery; execution?: ReviewExecution;
} & WalletFields) {
  const mounted = useRef(false);
  const generation = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [confirmed, setConfirmed] = useState(!!wallet.info);
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Awaited<ReturnType<typeof walletState>>>();
  const [message, setMessage] = useState('正在读取钱包状态…');
  const { kind, name, rdns } = review.wallet;
  const canPoll = useEffectEvent(() => review.state === 'pending' && !execution?.busy && document.visibilityState === 'visible');
  useEffect(() => {
    if (!confirmed) return;
    let revision = 0;
    let readingNow = false;
    let active = true;
    const { provider } = wallet;
    const current = () => {
      const matches = matchingWallets(discovery, { kind, name, rdns });
      return matches.length === 1 && matches[0] === wallet;
    };
    async function read(quiet: boolean) {
      if (!active) return;
      if (quiet && (readingNow || !canPoll())) return;
      if (!quiet) {
        generation.current++;
        setReading(undefined);
        setMessage('正在读取钱包状态…');
      }
      if (kind === 'legacy') discovery.refresh();
      if (!current()) return;
      const stamp = generation.current;
      const version = ++revision;
      const fresh = () => active && version === revision && stamp === generation.current && current() && (!quiet || canPoll());
      readingNow = true;
      try {
        const next = await walletState(provider);
        if (fresh()) setReading(next);
      } catch {
        if (fresh()) {
          setReading(undefined);
          setMessage('暂时无法读取钱包状态，正在重新连接…');
        }
      } finally {
        if (version === revision) readingNow = false;
      }
    }
    const refresh = () => { void read(false); };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    function disconnect() {
      if (!active) return;
      generation.current++;
      ++revision;
      readingNow = false;
      setReading(undefined);
      setMessage('钱包已断开，正在等待钱包恢复连接…');
    }
    const listeners: [string, () => void][] = [
      ['accountsChanged', refresh], ['chainChanged', refresh], ['connect', refresh], ['disconnect', disconnect],
    ];
    const subscribed: typeof listeners = [];
    let timer: number;
    try {
      for (const listener of listeners) {
        provider.on(...listener);
        subscribed.push(listener);
      }
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', onVisible);
      timer = window.setInterval(() => void read(true), 3500);
      refresh();
    } catch {
      active = false;
      ++revision;
      setReading(undefined);
      setMessage('无法订阅钱包状态，请确认钱包扩展已启用后刷新页面。');
    }
    return () => {
      active = false;
      ++revision;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
      for (const listener of subscribed) {
        try { provider.removeListener(...listener); } catch { /* The extension may have disconnected. */ }
      }
    };
  }, [confirmed, attempt, wallet, discovery, kind, name, rdns]);

  const tx = review.transaction;
  const networkMatches = reading?.chain === tx.chainId;
  const accountMatches = reading?.accounts.includes(tx.from.toLowerCase());
  useEffect(() => {
    if (reading) onMismatch(!networkMatches || !accountMatches);
  }, [reading, networkMatches, accountMatches, onMismatch]);
  if (!confirmed) return <>
    <p>请核实当前浏览器注入的是建立 Session 时使用的钱包。</p>
    <button type="button" className="secondary" onClick={() => { discovery.refresh(); setConfirmed(true); }}>使用当前注入钱包</button>
  </>;
  function isFixedWallet() {
    discovery.refresh();
    const matches = matchingWallets(discovery, review.wallet);
    return mounted.current && matches.length === 1 && matches[0] === wallet;
  }
  async function checkForSend() {
    if (!isFixedWallet()) return;
    const version = ++generation.current;
    try {
      const next = await walletState(wallet.provider);
      const stillCurrent = () => isFixedWallet() && version === generation.current;
      if (!stillCurrent()) return;
      setReading(next);
      if (next.accounts.includes(tx.from.toLowerCase()) && next.chain === tx.chainId) return stillCurrent;
    } catch {
      if (mounted.current) { setReading(undefined); setMessage('暂时无法读取钱包状态，正在重新连接…'); }
    }
  }
  function prepare(method: 'eth_requestAccounts' | 'wallet_switchEthereumChain') {
    void execution?.prepare(async () => {
      if (!isFixedWallet()) return '钱包已改变，请重新核对。';
      try {
        await wallet.provider.request(method === 'eth_requestAccounts' ? { method } : { method, params: [{ chainId: tx.chainId }] });
        return '';
      } catch (error) {
        if ((error as { code?: number } | null)?.code === 4001)
          return '已在钱包中拒绝此次操作。交易仍可在原期限内重试或取消。';
        return method === 'wallet_switchEthereumChain' ? '切链未完成，请在钱包中选择目标网络。' : '授权未完成，请在钱包中检查站点的账户授权。';
      } finally {
        if (mounted.current) setAttempt(n => n + 1);
      }
    });
  }
  return <>
    {!reading && <p aria-live="polite">{message}</p>}
    {reading && !networkMatches && networkField && createPortal(<div className="wallet-correction" aria-label="网络纠正" role="group">
      <p>钱包当前网络为 {networkLabel(reading.chain)}</p>
      {execution && <button type="button" className="secondary" disabled={!execution.available}
        onClick={() => prepare('wallet_switchEthereumChain')}>切换到 {networkLabel(tx.chainId)}</button>}
    </div>, networkField)}
    {reading && !accountMatches && senderField && createPortal(<div className="wallet-correction" aria-label="账户纠正" role="group">
      {reading.accounts.length ? <>
        <p>请在钱包中切换或授权上方的发送地址。</p>
        <p>钱包已授权账户</p>{reading.accounts.map(account => <code key={account}>{account}</code>)}
      </> : <>
        <p>钱包尚未授权访问账户。</p>
        {execution && <button type="button" className="secondary" disabled={!execution.available}
          onClick={() => prepare('eth_requestAccounts')}>授权访问账户</button>}
      </>}
    </div>, senderField)}
    {actionBar && createPortal(<button type="button" disabled={!execution?.available || !networkMatches || !accountMatches}
      onClick={() => void execution?.send(review, checkForSend,
        payload => wallet.provider.request({ method: 'eth_sendTransaction', params: [payload] }))}>前往钱包确认</button>, actionBar)}
  </>;
}
