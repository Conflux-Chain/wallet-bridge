import { expect, test, type Page } from '@playwright/test';
import { account, createReview, to } from './transaction-fixture';
import { connectionClient, origin } from './bridge';

import { install } from './review-wallet-fixture';

test('a visible review follows silent wallet changes using only account and network reads', async ({page}) => {
  const id = await createReview(page, '0x47', {});
  await install(page);
  await page.clock.install();
  await page.goto('/?transaction=' + id);
  const send = page.getByRole('button', {name: 'Confirm in wallet'});
  await expect(send).toBeEnabled();
  await expect(page.getByRole('button', {name: /^(Refresh status|Recheck wallet)$/})).toHaveCount(0);
  await page.evaluate(address => {
    window.reviewWallet.chain = '0x1';
    window.reviewWallet.accounts = [address];
  }, to);
  await page.clock.fastForward(3500);
  const networkRow = page.locator('.review-fields > div').filter({has: page.getByText('Network', {exact: true})});
  const senderRow = page.locator('.review-fields > div').filter({has: page.getByText('Sender', {exact: true})});
  await expect(networkRow.getByRole('button', {name: 'Switch to Conflux eSpace Testnet (71)'})).toBeVisible();
  await expect(senderRow.getByText('Switch to or authorize the sender address above in your wallet.')).toBeVisible();
  await expect(senderRow.getByText(to, {exact: true})).toBeVisible();
  await expect(send).toBeDisabled();
  await page.evaluate(() => { window.reviewWallet.chain = '0x47'; });
  await page.clock.fastForward(3500);
  await expect(networkRow.getByRole('group')).toHaveCount(0);
  await expect(senderRow.getByRole('group')).toBeVisible();
  await expect(send).toBeDisabled();
  await page.evaluate(address => { window.reviewWallet.accounts = [address]; }, account);
  await page.clock.fastForward(3500);
  await expect(send).toBeEnabled();
  await expect(senderRow.getByRole('group')).toHaveCount(0);
  await expect(page.getByText(/^(Sender available|Network matches)$/)).toHaveCount(0);
  const beforeHidden = await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
    return window.reviewWallet.calls.length;
  });
  await page.clock.fastForward(8_000);
  expect(await page.evaluate(() => window.reviewWallet.calls.length)).toBe(beforeHidden);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => page.evaluate(() => window.reviewWallet.calls.length)).toBeGreaterThan(beforeHidden);
  expect(await page.evaluate(() => [...new Set(window.reviewWallet.calls)].sort())).toEqual(['fixed/eth_accounts', 'fixed/eth_chainId']);
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
});

test('fixed wallet reads all authorized accounts and reacts to network, disconnect and late reads', async ({ page }) => {
  const id = await createReview(page, '0x47', {});
  await install(page);
  await page.goto('/?transaction=' + id);
  const panel = page.locator('article');
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.evaluate(() => {
    const w = window.reviewWallet;
    w.delayAccountRead();
    w.event('accountsChanged');
  });
  await expect(panel.getByText('Reading wallet state…')).toBeVisible();
  await page.evaluate(() => {
    const w = window.reviewWallet;
    w.accounts = [];
    w.chain = '0x1';
    w.event('chainChanged');
  });
  await expect(panel.getByText('The wallet has not granted account access', { exact: false })).toBeVisible();
  await page.evaluate(() => window.reviewWallet.finishAccountRead());
  await expect(panel.getByRole('group', { name: 'Network mismatch' })).toBeVisible();
  await expect(panel.getByText('Ethereum Mainnet (1)', { exact: false })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Switch to Conflux eSpace Testnet (71)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeDisabled();
  await page.evaluate(() => window.reviewWallet.event('disconnect'));
  await expect(panel.getByText(/Wallet disconnected/)).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Network mismatch' })).toHaveCount(0);
  await page.evaluate(() => window.reviewWallet.event('connect'));
  await expect(panel.getByRole('group', { name: 'Network mismatch' })).toBeVisible();
  const calls = await page.evaluate(() => [...new Set(window.reviewWallet.calls)].sort());
  expect(calls).toEqual(['fixed/eth_accounts', 'fixed/eth_chainId']);
});

test('a late identical candidate invalidates the match and the original transaction can still be canceled', async ({ page }) => {
  const id = await createReview(page, '0x47', {});
  await install(page);
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.evaluate(() => window.reviewWallet.duplicate());
  await expect(page.getByText(/Multiple wallets report the same/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Detect wallets again' }).click();
  expect(await page.evaluate(() => window.reviewWallet.calls.some(call => call.startsWith('other/')))).toBe(false);
  await page.getByRole('button', { name: 'Cancel transaction' }).click();
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Wallet status' })).toHaveCount(0);
});

test('legacy injection requires confirmation on reopening and replacement', async ({ page }) => {
  const id = await createReview(page, '0x47', {}, undefined, { kind: 'legacy', name: '浏览器注入钱包' });
  await install(page, true);
  await page.goto('/?transaction=' + id);
  const confirm = page.getByRole('button', { name: 'Use current injected wallet' });
  await expect(confirm).toBeVisible();
  expect(await page.evaluate(() => window.reviewWallet.calls)).toEqual([]);
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.evaluate(() => { window.reviewWallet.replaceLegacy(); window.dispatchEvent(new Event('focus')); });
  await expect(confirm).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toHaveCount(0);
  expect(await page.evaluate(() => window.reviewWallet.calls.some(call => call.startsWith('other/')))).toBe(false);
  await page.reload();
  await expect(confirm).toBeVisible();
  expect(await page.evaluate(() => window.reviewWallet.calls)).toEqual([]);
});

async function openMismatched(page: Page, id: string) {
  await install(page);
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.evaluate(() => {
    window.reviewWallet.chain = '0x1';
    window.reviewWallet.event('chainChanged');
  });
  return page.getByRole('button', { name: /Switch to Conflux eSpace Testnet/ });
}

test('the first wallet action claims the review, a refusal can be retried, and another tab can resume after closure', async ({ page, context }) => {
  const id = await createReview(page, '0x47', {});
  const switchNetwork = await openMismatched(page, id);
  const other = await context.newPage();
  const otherSwitch = await openMismatched(other, id);
  const path = origin + '/api/v1/browser/transactions/' + id + '/execution';
  await expect(switchNetwork).toBeEnabled();
  await expect(otherSwitch).toBeEnabled();
  expect((await (await page.request.get(path)).json()).phase).toBe('unclaimed');
  await page.evaluate(() => { window.reviewWallet.switchMode = 'reject'; });
  await switchNetwork.click();
  await expect(page.getByText(/You can still retry or cancel/)).toBeVisible();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  await expect(otherSwitch).toBeDisabled();
  await expect(other.getByText(/This transaction is being reviewed in another tab/)).toBeVisible();
  await page.evaluate(() => { window.reviewWallet.switchMode = 'approve'; });
  await switchNetwork.click();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  expect((await (await page.request.get(path)).json()).phase).toBe('ready');
  expect(await page.evaluate(() => window.reviewWallet.calls.filter(call => call.endsWith('/wallet_switchEthereumChain')).length)).toBe(2);
  await page.close();
  await other.getByRole('button', { name: 'Continue review', exact: true }).click();
  await expect(otherSwitch).toBeEnabled();
  await other.evaluate(() => { window.reviewWallet.accounts = []; window.reviewWallet.event('accountsChanged'); });
  await other.getByRole('button', { name: 'Authorize account access' }).click();
  await expect(other.getByRole('group', { name: 'Account mismatch' })).toHaveCount(0);
  await expect(otherSwitch).toBeEnabled();
  await expect(other.getByRole('button', { name: 'Confirm in wallet' })).toBeDisabled();
  expect(await other.evaluate(() => window.reviewWallet.calls.filter(call => call.endsWith('/eth_requestAccounts')).length)).toBe(1);
  await other.getByRole('button', { name: 'Cancel transaction' }).click();
  await expect(other.getByText('Canceled', { exact: true })).toBeVisible();
});

test('a lost preparation permit never opens the wallet and a lost return does not repeat it', async ({ page }) => {
  const id = await createReview(page, '0x47', {});
  const switchNetwork = await openMismatched(page, id);
  let lose = 'begin_preparation';
  const receipts: Record<string, string[]> = {};
  await page.route('**/transactions/' + id + '/execution', async route => {
    if (route.request().method() === 'POST') {
      const { action, callId } = route.request().postDataJSON();
      (receipts[action] ??= []).push(callId);
      if (action === lose) {
        lose = '';
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
        return;
      }
    }
    await route.continue();
  });
  await switchNetwork.click();
  await expect(page.getByText(/Wallet operation did not run/)).toBeVisible();
  expect(receipts.begin_preparation).toHaveLength(2);
  expect(new Set(receipts.begin_preparation).size).toBe(1);
  expect(await page.evaluate(() => window.reviewWallet.calls.some(call => call.endsWith('/wallet_switchEthereumChain')))).toBe(false);
  lose = 'return_preparation';
  await switchNetwork.click();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  expect(receipts.return_preparation.slice(-2)).toEqual([receipts.begin_preparation[2], receipts.begin_preparation[2]]);
  expect(await page.evaluate(() => window.reviewWallet.calls.filter(call => call.endsWith('/wallet_switchEthereumChain')).length)).toBe(1);
  await connectionClient('transactions/' + id + '/cancel', {});
});

test('canceling a transaction during switching keeps the popup occupied until a confirmed release', async ({ page, context }) => {
  const id = await createReview(page, '0x47', {});
  const switchNetwork = await openMismatched(page, id);
  await page.evaluate(() => { window.reviewWallet.switchMode = 'hold'; });
  await switchNetwork.click();
  await expect.poll(() => page.evaluate(() => window.reviewWallet.calls.includes('fixed/wallet_switchEthereumChain'))).toBe(true);
  await connectionClient('transactions/' + id + '/cancel', {});
  const other = await context.newPage();
  await other.goto('/?transaction=' + id);
  await expect(other.getByText('Canceled', { exact: true })).toBeVisible();
  const status = async () => (await (await other.request.get(origin + '/api/v1/status')).json()).activeWalletRequest;
  expect(await status()).toMatchObject({ kind: 'transaction', id, phase: 'interrupted_calling' });
  await expect(other.getByRole('button', { name: 'I handled the wallet prompt – release the wallet' })).toBeEnabled();
  await page.getByRole('button', { name: 'I handled the wallet prompt – release the wallet' }).click();
  await expect.poll(status).toBeUndefined();
  const returned = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/execution') &&
    r.request().postDataJSON()?.action === 'return_preparation');
  await page.evaluate(() => window.reviewWallet.finishSwitch());
  await returned;
  expect((await connectionClient('transactions/' + id)).state).toBe('canceled');
});
