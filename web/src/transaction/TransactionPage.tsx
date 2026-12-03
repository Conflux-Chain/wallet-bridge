import { setPageLanguage, t } from '../i18n';
import { OpenInBrowser } from '../OpenInBrowser';
import { ApprovalCompletion } from '../ApprovalCompletion';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { readTransaction, finishReview, TransactionReadError, type TransactionReceipt, type TransactionReview } from '../api/transactions';
import { networkLabel, networks } from '../wallet/networks';
import type { WalletDiscovery } from '../wallet/discovery';
import { useWalletDiscovery } from '../wallet/useWalletDiscovery';
import { WalletBrowserGuide } from '../wallet/WalletBrowserGuide';
import { TransactionWallet } from './TransactionWallet';
import { hasPendingWalletReport, WalletReport } from './WalletReport';
import type { PageApproval, WalletOperation } from '../api/browser';
import { WalletOperationNotice } from '../connection/WalletOperationNotice';
import { useReviewExecution, type ReviewExecution } from './useReviewExecution';
import { requestStates } from '../requestStates';
import './review.css';

function nativeAmount(units: string, decimals: number) {
  const digits = units.padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return digits.slice(0, -decimals) + (fraction ? '.' + fraction : '');
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(t("已复制"));
    } catch {
      setFeedback(t("请选中原文复制"));
    }
  }
  return <div className="copy-value">
    <code dir="ltr">{value}</code>
    <button type="button" className="secondary copy" aria-label={t("复制{0}", label)} onClick={copy}>{t("复制")}</button>
    {feedback && <small role="status">{feedback}</small>}
  </div>;
}

function Fee({ label, value, unit }: { label: string; value?: string; unit: string }) {
  return <div><dt>{label}</dt><dd>{value === undefined ? t("由钱包估算") : <>
    {BigInt(value).toString()} {unit}<small>{t("调用方提供 · ")}{value}</small>
  </>}</dd></div>;
}

function WalletSendStatus({ wallet, state, txHash, execution }: {
  wallet: TransactionReview['wallet']; state: TransactionReview['state']; txHash?: string; execution: ReviewExecution;
}) {
  const awaiting = state === 'awaiting_wallet' || state === 'pending';
  const interrupted = awaiting && execution.sendInterrupted;
  const waiting = awaiting && !interrupted && execution.walletCall === 'waiting';
  const release = interrupted || (state === 'uncertain' && execution.progress?.phase === 'interrupted_calling');
  let label: ReactNode = t(requestStates[state]);
  if (waiting) label = t("请在 {0} 中确认交易", wallet.kind === 'legacy' ? t("钱包") : wallet.name);
  else if (interrupted) label = t("钱包调用已中断");
  else if (awaiting) label = t("钱包已返回");
  return <footer className="review-actions review-outcome">
    <p role="status">{waiting && <span className="wallet-spinner" aria-hidden="true" />}{label}</p>
    {txHash && <CopyValue value={txHash} label={t("交易 hash")} />}
    {state === 'uncertain' && <p>{t("交易可能已广播，请回到发起方按原请求 ID 查询。")}</p>}
    {release && <button type="button" disabled={execution.recovering} onClick={execution.acknowledge}>{t("已处理钱包弹窗，解除占用")}</button>}
    {release && execution.message && <p aria-live="polite">{execution.message}</p>}
  </footer>;
}

function ReviewDetails({ review, execution, blocker, canSend, discovery, rejectAction, onMismatch, receipt, completion }: {
  review: TransactionReview; execution?: ReviewExecution; blocker?: WalletOperation; canSend: boolean; discovery: WalletDiscovery;
  rejectAction?: ReactNode;
  receipt?: TransactionReceipt;
  completion: ReactNode;
  onMismatch: (mismatch: boolean) => void;
}) {
  const [actionBar, setActionBar] = useState<HTMLElement | null>(null);
  const [networkField, setNetworkField] = useState<HTMLDivElement | null>(null);
  const [senderField, setSenderField] = useState<HTMLDivElement | null>(null);
  const tx = review.transaction;
  const network = networks.get(tx.chainId);
  const units = BigInt(tx.value).toString();
  const amount = network ? nativeAmount(units, network.decimals) : units;
  const unit = network?.symbol ?? t("最小单位");
  const hasData = tx.data !== '0x';
  const intent = review.intent.trim();
  const localSend = !!execution?.walletCall;
  const pending = review.state === 'pending' && !localSend;
  return <article className="review-card" aria-label={t("交易审阅")}>
    <section className="review-summary" aria-label={t("请求与金额")}>
      <div className="review-context"><span><bdi>{review.clientName}</bdi>{hasData && intent ? t(" 提供的说明") : t(" 发起的交易")}</span>
        {!localSend && <span className={'review-state ' + review.state} role="status">{t(requestStates[review.state])}</span>}</div>
      <h1>{hasData ? <bdi>{intent || t("交易请求")}</bdi> : <>{t("发送 ")}<bdi>{amount} {unit}</bdi></>}</h1>
      {!hasData && <p>{t("网络费另计")}</p>}
      {!hasData && intent && <p>{t("调用方说明 · ")}<bdi>{intent}</bdi></p>}
      {!intent && <p>{t("调用方未提供说明")}</p>}
      {hasData && <p>{t("Bridge 尚未核实这笔交易会花费或收到多少代币。请在钱包中核对。")}</p>}
    </section>
    <div className="review-body">
      <dl className="review-fields">
        {hasData && <div><dt>{t("随交易发送")}</dt><dd><strong className="review-amount">{amount} {unit}</strong><small>{t("网络费另计")}</small></dd></div>}
        {!hasData && <div><dt>{t("收款地址")}</dt><dd><CopyValue value={tx.to} label={t("收款地址")} /></dd></div>}
        <div><dt>{t("网络")}</dt><dd>{networkLabel(tx.chainId)}<div ref={setNetworkField} /></dd></div>
        <div><dt>{t("钱包")}</dt><dd><bdi>{review.wallet.name}</bdi></dd></div>
        <div><dt>{t("发送地址")}</dt><dd><CopyValue value={tx.from} label={t("发送地址")} /><div ref={setSenderField} /></dd></div>
        {hasData && <div><dt>{t("目标地址")}</dt><dd><CopyValue value={tx.to} label={t("目标地址")} /></dd></div>}
      </dl>
      {blocker && pending && <WalletOperationNotice operation={blocker} />}
      {execution && !localSend && !review.handedOffAt && <ExecutionNotice execution={execution} pending={pending} blocked={!!blocker} />}
      {(pending || execution?.sending) && <div hidden={!pending}>
        <TransactionWallet key={execution?.recoveredId} discovery={discovery} review={review} execution={blocker ? undefined : execution}
          onMismatch={onMismatch} actionBar={canSend && pending ? actionBar : null} networkField={pending ? networkField : null} senderField={pending ? senderField : null} />
      </div>}
      <details><summary>{t("交易详情")}</summary>
        <dl className="review-fields technical-fields">
          {network && <div><dt>{t("精确原生币金额")}</dt><dd>{units}{t(" 最小单位")}</dd></div>}
          <Fee label={t("Gas 上限 · gas")} value={tx.gas} unit="gas" />
          {tx.maxFeePerGas === undefined
            ? <Fee label={tx.gasPrice === undefined ? t("费率") : t("Gas 单价 · gasPrice")} value={tx.gasPrice} unit={t("最小单位 / gas")} />
            : <><Fee label={t("最高费率 · maxFeePerGas")} value={tx.maxFeePerGas} unit={t("最小单位 / gas")} />
              <Fee label={t("最高优先费 · maxPriorityFeePerGas")} value={tx.maxPriorityFeePerGas} unit={t("最小单位 / gas")} /></>}
          <div className="raw-data"><dt>{t("原始 data · ")}{(tx.data.length - 2) / 2}{t(" 字节")}{hasData && t(" · 未解码")}</dt>
            <dd><CopyValue value={tx.data} label={t("完整 data")} /></dd></div>
          {review.wallet.rdns && <div><dt>{t("钱包标识")}</dt><dd>{review.wallet.rdns}</dd></div>}
          <div><dt>{t("审批截止时间")}</dt><dd><time dateTime={review.expiresAt}>{new Date(review.expiresAt).toLocaleString(document.documentElement.lang)}</time></dd></div>
          <div><dt>{t("请求 ID")}</dt><dd><code>{review.id}</code></dd></div>
        </dl>
      </details>
      {!localSend && <>
        {review.txHash && <div>{t("交易 hash ")}<CopyValue value={review.txHash} label={t("交易 hash")} /></div>}
        {review.state === 'uncertain' && <p>{t("暂未确认是否已广播。可在原链接查看后续钱包结果。")}</p>}
        {review.state === 'awaiting_wallet' && <p>{t("请保留原交易标签页，在钱包中核对交易并确认或拒绝。")}</p>}
        {canSend && review.state === 'uncertain' && review.handedOffAt && execution?.progress?.phase === 'interrupted_calling' && <>
          <p>{t("请先处理原钱包弹窗，再解除占用。原钱包仍可回报这笔交易的结果。")}</p>
          <button type="button" disabled={execution.recovering} onClick={execution.acknowledge}>{t("已处理钱包弹窗，解除占用")}</button>
          {execution.message && <p aria-live="polite">{execution.message}</p>}
        </>}
        {review.state === 'sent' && <p>{t("钱包已返回交易 hash，可在目标网络查询链上执行结果。")}</p>}
      </>}
    </div>
    {localSend && <WalletSendStatus wallet={review.wallet} execution={execution} state={receipt?.state ?? review.state} txHash={receipt?.txHash ?? review.txHash} />}
    {pending && (rejectAction || canSend) && <footer ref={setActionBar} className="review-actions">{rejectAction}</footer>}
    {completion}
  </article>;
}

function ExecutionNotice({ execution, pending, blocked }: { execution: ReviewExecution; pending: boolean; blocked: boolean }) {
  const { progress, busy, owned, message } = execution;
  if (progress?.recoverFromId) {
    const popup = progress.phase === 'interrupted_calling';
    if (!pending && !popup) return null;
    return <section aria-label={t("恢复交易审阅")}>
      <p>{popup ? t("原钱包操作已中断。请先处理原钱包弹窗，再继续。") : t("原交易页已中断，可在本页继续核对。")}</p>
      <button type="button" disabled={execution.recovering || (pending && blocked)} onClick={execution.recover}>
        {popup ? (pending ? t("已处理钱包弹窗，继续审阅") : t("已处理钱包弹窗，解除占用")) : t("继续审阅")}
      </button>
    </section>;
  }
  if (!pending) return null;
  let hint = message || (!progress ? t("正在核对审阅进度…") : '');
  if (busy) hint = t("正在处理钱包操作…");
  else if (!owned && (progress?.phase === 'ready' || progress?.phase === 'calling')) hint = t("此交易正在其他页面审阅，请在原页面操作钱包。");
  else if (owned && !hint) hint = t("本页正在审阅交易。");
  return hint ? <p aria-live="polite">{hint}</p> : null;
}

export function TransactionPage({ id, grant, approval, canReject, canCoordinate, operation, statusUnavailable }: {
  id: string; grant?: string; approval?: PageApproval; canReject: boolean; canCoordinate: boolean; operation?: WalletOperation; statusUnavailable?: boolean;
}) {
  const [review, setReview] = useState<TransactionReview>();
  const [error, setError] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [rejecting, setRejecting] = useState(false);
  const [walletMismatch, setWalletMismatch] = useState(false);
  const cancel = review?.canReturnUnusedSend && walletMismatch;
  const [rejectUnconfirmed, setRejectUnconfirmed] = useState(false);
  const [receipt, setReceipt] = useState<TransactionReceipt>();
  const { discovery, wallets } = useWalletDiscovery();
  const onReceipt = useCallback((result: TransactionReceipt) => {
    if (result.id !== id) return;
    if (approval) setReceipt(previous => {
      // A delayed acknowledgement may still say uncertain after the hash was received.
      if (previous?.state === 'sent' || previous?.state === 'rejected') return previous;
      return result;
    });
    else setAttempt(n => n + 1);
  }, [id, approval]);
  const watch = canCoordinate && review && !receipt ? (review.state === 'pending' ? 'pending' : 'terminal') : undefined;
  const execution = useReviewExecution(id, watch, approval, onReceipt);
  const pauseRead = statusUnavailable || rejecting || !!receipt || (!!approval && execution.sending);
  const blocker = operation?.kind === 'transaction' && operation.id === id ? undefined : operation;
  useEffect(() => {
    if (pauseRead) return;
    let live = true;
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await readTransaction(id, approval);
        if (!live) return;
        setPageLanguage(next.uiLanguage);
        setReview(next);
        setReconnecting(false);
        setError('');
        if (['pending', 'awaiting_wallet', 'uncertain'].includes(next.state)) timer = window.setTimeout(refresh, 3500);
      } catch (cause) {
        if (!live) return;
        setReview(undefined);
        const transient = !(cause instanceof TransactionReadError);
        setReconnecting(transient);
        setError(transient ? '' : cause.message);
        if (transient) timer = window.setTimeout(refresh, 3500);
      }
    }
    void refresh();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id, attempt, pauseRead, approval]);

  async function reject() {
    if (!canReject || rejecting || review?.state !== 'pending') return;
    setRejecting(true);
    setRejectUnconfirmed(false);
    try {
      const result = await finishReview(id, cancel ? 'cancel' : 'reject', approval);
      if (approval) onReceipt(result);
    } catch {
      setRejectUnconfirmed(true);
    } finally {
      // A lost response or a competing handoff requires a fresh read before another decision.
      setReview(undefined);
      setAttempt(n => n + 1);
      setRejecting(false);
    }
  }
  const report = canReject && <WalletReport request={id} grant={grant} approval={approval} onReceipt={onReceipt} />;
  const state = receipt?.state ?? review?.state;
  const completion = (state === 'sent' || state === 'rejected') && !execution.busy &&
    execution.progress?.phase !== 'interrupted_calling' && !hasPendingWalletReport(id) && <ApprovalCompletion />;
  if (!receipt && (reconnecting || statusUnavailable)) return <main>{report}<p role="status">{t("正在重新连接…")}</p></main>;
  if (approval && !receipt && !error && !review) return <main>{report}<p role="status">{t("正在读取交易…")}</p></main>;
  if (approval && !receipt && !execution.sending && review?.state === 'pending' && wallets.length === 0) {
    return <main>{report}<WalletBrowserGuide discovery={discovery} proof={approval.proof} /></main>;
  }
  return <main className="transaction-page">
    {report}
    <header><a className="review-brand" href={approval ? undefined : '/'}><span className="brand-mark" aria-hidden="true">W</span>Wallet Bridge</a>
      {!approval && wallets.length === 0 && <OpenInBrowser />}
    </header>
    {rejectUnconfirmed && review?.state === 'pending' && <p role="status">{cancel ? t("请求仍待审批，可以再次取消。") : t("请求仍待审批，可以再次拒绝。")}</p>}
    {receipt && !(review && execution.walletCall) ? <section aria-label={t("交易结果")}>
      <h2 role="status">{t(requestStates[receipt.state])}</h2>
      {receipt.state === 'awaiting_wallet' && <p>{execution.sendInterrupted ?
        t("钱包调用已中断。请先处理原钱包弹窗，再解除占用。") : t("请保留此标签页，在钱包中核对交易并确认或拒绝。")}</p>}
      {receipt.state === 'awaiting_wallet' && execution.sendInterrupted && <button disabled={execution.recovering}
        onClick={execution.acknowledge}>{t("已处理钱包弹窗，解除占用")}</button>}
      {receipt.state === 'awaiting_wallet' && execution.message && <p aria-live="polite">{execution.message}</p>}
      {receipt.state === 'uncertain' && <p>{t("交易可能已广播，请回到发起方按原请求 ID 查询。")}</p>}
      <dl><div><dt>{t("请求 ID")}</dt><dd><code>{id}</code></dd></div>
        {receipt.txHash && <div><dt>{t("交易 hash")}</dt><dd><CopyValue value={receipt.txHash} label={t("交易 hash")} /></dd></div>}</dl>
      {completion}
    </section> : error ? <p role="alert">{error}</p> : review ? <ReviewDetails discovery={discovery} review={review} receipt={receipt} completion={completion} execution={watch || execution.walletCall ? execution : undefined} blocker={blocker} canSend={canReject && canCoordinate}
      onMismatch={setWalletMismatch} rejectAction={canReject && !execution.sending && <button type="button" className="secondary"
        aria-label={cancel ? t("取消这笔交易") : t("拒绝这笔交易")} disabled={rejecting} onClick={reject}>{cancel ? t("取消") : t("拒绝")}</button>} /> :
      <p role="status">{rejectUnconfirmed ? t("正在核对操作结果…") : t("正在读取交易…")}</p>}
  </main>;
}
