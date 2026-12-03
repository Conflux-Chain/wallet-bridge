import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { OpenInBrowser } from '../OpenInBrowser';
import type { WalletDiscovery } from './discovery';

export function WalletBrowserGuide({ discovery, proof }: { discovery: WalletDiscovery; proof: string }) {
  const [checking, setChecking] = useState(true);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  useEffect(() => {
    const grace = window.setTimeout(() => {
      discovery.refresh();
      setChecking(false);
    }, 600);
    // Legacy injection may occur without an announcement or a focus event.
    const retry = window.setInterval(discovery.refresh, 1500);
    return () => { window.clearTimeout(grace); window.clearInterval(retry); };
  }, [discovery]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  if (checking) return <p role="status">{t("正在查找浏览器钱包…")}</p>;
  return <section className="wallet-browser-guide" aria-labelledby="wallet-browser-title">
    <h1 id="wallet-browser-title">{t("请在装有钱包的浏览器中继续")}</h1>
    <p>{t("当前浏览器尚未发现钱包。你可以打开系统默认浏览器，或将完整链接粘贴到装有钱包的浏览器中，继续本次请求。")}</p>
    <OpenInBrowser proof={proof} primary>
      <button type="button" className="secondary" onClick={copyLink}>{t("复制完整链接")}</button>
    </OpenInBrowser>
    {copyState === 'copied' && <p role="status">{t("已复制完整链接。")}</p>}
    {copyState === 'manual' && <label>{t("请手动复制以下完整链接")}<input readOnly value={location.href} onFocus={event => event.currentTarget.select()} />
    </label>}
  </section>;
}
