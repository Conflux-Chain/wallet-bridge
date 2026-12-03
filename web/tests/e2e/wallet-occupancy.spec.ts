import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { authorize, connectionClient } from './bridge';

test('transaction occupancy blocks a same-ID connection until the wallet is free', async ({ page }) => {
  const id = randomBytes(16).toString('hex');
  await connectionClient('connections', { id, clientName: '等待钱包的 CLI', chainId: '71' });
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');

  let phase: string | undefined = 'ready';
  // Control the reported phase independently of the connection sharing this ID.
  await page.route('**/api/v1/status', async route => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, activeWalletRequest: phase && { kind: 'transaction', id, phase } } });
  });
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  const notice = page.getByRole('region', { name: 'Wallet availability' });
  await expect(notice.getByRole('heading')).toHaveText('Wallet is handling a transaction');
  await expect(notice.getByText(/Wait for the review to finish/)).toBeVisible();
  await expect(notice.getByText(id, { exact: true })).toBeVisible();

  phase = 'calling';
  await page.goto('/?connection=' + id);
  await expect(notice.getByText('Waiting for the wallet to respond.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reject connection' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect wallet' })).toHaveCount(0);
  await expect(notice.getByRole('link')).toHaveAttribute('href', '/?transaction=' + id);
  phase = 'interrupted_calling';
  await expect(notice.getByText(/Check your wallet for an open prompt/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue connection|release the wallet/ })).toHaveCount(0);

  phase = undefined;
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reject connection' })).toBeEnabled();
});

test('API 1.6 connection occupancy still links to its original request', async ({ page }) => {
  const id = randomBytes(16).toString('hex');
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  await page.route('**/api/v1/status', async route => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, walletOperation: { connectionId: id, phase: 'ready' } } });
  });
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(page.getByRole('link', { name: /View the active request/ })).toHaveAttribute('href', '/?connection=' + id);
});
