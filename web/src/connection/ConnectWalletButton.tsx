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
        onClick={() => { refresh(); dialog.current?.showModal(); }}>{selected ? '更换钱包' : '连接钱包'}</button>
    </div>
    <dialog ref={dialog} className="connect-wallet-dialog" aria-labelledby="connect-wallet-title">
      <h2 id="connect-wallet-title">选择钱包</h2>
      {wallets.length === 0 && <p>请在此浏览器中启用钱包扩展。</p>}
      {wallets.map((wallet) => <button type="button" className="secondary wallet-option" key={wallet.id} disabled={disabled}
        onClick={() => { dialog.current?.close(); choose(wallet); }}>
        <WalletIdentity wallet={wallet} wallets={wallets} />
      </button>)}
      <button type="button" className="secondary" onClick={() => dialog.current?.close()}>取消</button>
    </dialog>
  </>;
}
