import type { EIP1193Provider } from './discovery';

export async function walletAccounts(provider: EIP1193Provider) {
  const accounts = await provider.request({ method: 'eth_accounts' });
  if (!Array.isArray(accounts) || !accounts.every((a): a is string => typeof a === 'string' && /^0x[0-9a-f]{40}$/i.test(a))) {
    throw new Error('钱包返回的账户格式无效。');
  }
  return Array.from(new Set(accounts.map(a => a.toLowerCase())));
}

export async function walletChain(provider: EIP1193Provider) {
  const chain = await provider.request({ method: 'eth_chainId' });
  if (typeof chain !== 'string' || !/^0x[0-9a-f]+$/i.test(chain)) throw new Error('钱包返回的网络格式无效。');
  return '0x' + BigInt(chain).toString(16);
}

export async function walletState(provider: EIP1193Provider) {
  const [accounts, chain] = await Promise.all([walletAccounts(provider), walletChain(provider)]);
  return { accounts, chain };
}
