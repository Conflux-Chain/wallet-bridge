import { useEffect, useState, useSyncExternalStore } from 'react';
import { WalletDiscovery } from './discovery';

export function useWalletDiscovery() {
  const [discovery] = useState(() => new WalletDiscovery(window));
  const snapshot = useSyncExternalStore(discovery.subscribe, discovery.getSnapshot);
  useEffect(() => {
    discovery.start();
    return discovery.stop;
  }, [discovery]);
  return { discovery, ...snapshot };
}
