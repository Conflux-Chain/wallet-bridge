import { t } from '../i18n';
import { useWalletDiscovery } from './useWalletDiscovery';
import type { DiscoveredWallet } from './discovery';

export function WalletIdentity({ wallet, wallets }: { wallet: DiscoveredWallet; wallets: readonly DiscoveredWallet[] }) {
  const uuid = wallet.info?.uuid;
  const conflict = uuid && wallets.some((other) => other.id !== wallet.id && other.info?.uuid === uuid);
  return <>
    <span className="wallet-icon" aria-hidden="true">
      {wallet.info?.icon ? <img src={wallet.info.icon} alt="" onError={(event) => { event.currentTarget.hidden = true; }} /> : 'W'}
    </span>
    <span className="wallet-detail">
      <span className="wallet-name">{wallet.info?.name ?? t("浏览器注入钱包（兼容入口）")}</span>
      <span className="wallet-source">{wallet.info?.rdns ?? t("旧式入口无法可靠识别钱包名称，可能无法列出所有扩展。")}</span>
      {conflict && <span className="wallet-conflict">{t("此钱包的标识与其他钱包重复，请核对名称与来源。")}</span>}
    </span>
  </>;
}

export function WalletOverview() {
  const { discovery, wallets, selectedId } = useWalletDiscovery();
  const selected = wallets.find((wallet) => wallet.id === selectedId);

  return (
    <section aria-labelledby="wallet-title">
      <h2 id="wallet-title">{t("选择浏览器钱包")}</h2>
      <p className="description">{t("选择要查看的浏览器钱包。")}</p>
      {wallets.length === 0 ? (
        <p className="wallet-empty">{t("尚未发现钱包。请确认当前浏览器配置已安装并启用钱包扩展，允许其访问此页面，然后重新检测或刷新页面。")}</p>
      ) : (
        <fieldset className="wallet-options">
          <legend>{t("已发现的钱包")}</legend>
          {wallets.map((wallet) => (
            <label className="wallet-option" key={wallet.id}>
              <input type="radio" name="wallet" value={wallet.id} checked={selectedId === wallet.id} onChange={() => discovery.select(wallet.id)} />
              <WalletIdentity wallet={wallet} wallets={wallets} />
            </label>
          ))}
        </fieldset>
      )}
      <p className="wallet-selection" aria-live="polite">{selected ? t("当前选择：{0}", selected.info?.name ?? t("浏览器注入钱包（兼容入口）")) : t("请选择一个钱包。")}</p>
      <p className="wallet-note">{t("钱包名称与来源由扩展提供。选择或重新检测不会请求账户授权、切换网络或发送交易。")}</p>
      <button type="button" className="secondary" onClick={discovery.refresh}>{t("重新检测钱包")}</button>
    </section>
  );
}
