import { t } from '../i18n';
import { useRef } from 'react';
import type { DiscoveredWallet } from '../wallet/discovery';
import { WalletIdentity } from '../wallet/WalletPicker';

interface Props {
  wallets: readonly DiscoveredWallet[];
  selected?: DiscoveredWallet;
  disabled: boolean;
  refresh: () => void;
  choose: (wallet: DiscoveredWallet) => void;
}

export function ConnectWalletButton({ wallets, selected, disabled, refresh, choose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <div className="connect-wallet-choice">
      {selected && <WalletIdentity wallet={selected} wallets={wallets} />}
      <button type="button" aria-haspopup="dialog" className={selected ? 'secondary' : undefined} disabled={disabled}
        onClick={() => { refresh(); dialog.current?.showModal(); }}>{selected ? t("更换钱包") : t("连接钱包")}</button>
    </div>
    <dialog ref={dialog} className="connect-wallet-dialog" aria-labelledby="connect-wallet-title">
      <div className="connect-wallet-heading">
        <h2 id="connect-wallet-title">{t("选择钱包")}</h2>
        <button type="button" className="connect-wallet-close" aria-label={t("关闭钱包选择")} onClick={() => dialog.current?.close()}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
      {wallets.length === 0 && <p>{t("请在此浏览器中启用钱包扩展。")}</p>}
      {wallets.map((wallet) => <button type="button" className="secondary wallet-option" key={wallet.id} disabled={disabled}
        onClick={() => { dialog.current?.close(); choose(wallet); }}>
        <WalletIdentity wallet={wallet} wallets={wallets} />
      </button>)}
    </dialog>
  </>;
}
