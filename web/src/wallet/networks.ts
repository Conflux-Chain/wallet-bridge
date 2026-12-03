import { t } from '../i18n';
// Native currencies of the EVM networks named by the Bridge UI.
export const networks = new Map<string, { name: string; symbol: string; decimals: number }>([
  ['0x406', { name: 'Conflux eSpace', symbol: 'CFX', decimals: 18 }],
  ['0x47', { name: 'Conflux eSpace Testnet', symbol: 'CFX', decimals: 18 }],
  ['0x1', { name: 'Ethereum Mainnet', symbol: 'ETH', decimals: 18 }],
  ['0xaa36a7', { name: 'Sepolia', symbol: 'ETH', decimals: 18 }],
  ['0xa', { name: 'OP Mainnet', symbol: 'ETH', decimals: 18 }],
  ['0x38', { name: 'BNB Smart Chain', symbol: 'BNB', decimals: 18 }],
  ['0x89', { name: 'Polygon PoS', symbol: 'POL', decimals: 18 }],
  ['0x2105', { name: 'Base', symbol: 'ETH', decimals: 18 }],
  ['0xa4b1', { name: 'Arbitrum One', symbol: 'ETH', decimals: 18 }],
]);

export function networkLabel(chainId: string, chainName?: string) {
  if (!/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(chainId)) return t("网络 ID 无效");
  const id = BigInt(chainId);
  const name = chainName?.trim() || networks.get('0x' + id.toString(16))?.name;
  return name ? t("{0}（{1}）", name, id) : t("网络 ID {0}", id);
}
