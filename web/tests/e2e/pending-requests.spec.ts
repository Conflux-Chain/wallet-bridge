import { expect, test } from '@playwright/test';
import { authorize, connectionClient } from './bridge';
import { account, createSession, newID, to } from './transaction-fixture';
import { install } from './review-wallet-fixture';

test('the homepage opens the later transaction without reserving the wallet for the earlier connection', async ({ page }) => {
  const id = newID();
  const sessionId = await createSession(page, '0x47');
  const connection = await connectionClient('connections', { id, clientName: 'Codex', chainId: '0x1' });
  await connectionClient('transactions', { id, sessionId, clientName: 'WorkBuddy', transaction: { from: account, to, chainId: '0x47' } });
  await install(page);
  await page.goto('/');
  const list = page.getByRole('region', { name: 'Pending requests' });
  const rows = list.getByRole('listitem').filter({ hasText: id });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByRole('link', { name: 'Review connection · Codex' })).toHaveAttribute('href', '/?connection=' + id);
  await expect(rows.nth(0)).toContainText('Ethereum Mainnet (1)');
  const later = rows.nth(1).getByRole('link', { name: 'Review transaction · WorkBuddy' });
  await expect(later).toHaveAttribute('href', '/?transaction=' + id);
  await expect(rows.nth(1)).toContainText('Conflux eSpace Testnet (71)');
  expect(await page.evaluate(() => window.reviewWallet.calls)).toEqual([]);
  expect((await (await page.request.get('/api/v1/status')).json()).activeWalletRequest).toBeUndefined();

  await later.click();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await page.evaluate(() => { window.reviewWallet.chain = '0x1'; window.reviewWallet.event('chainChanged'); });
  await page.getByRole('button', { name: /Switch to Conflux eSpace Testnet/ }).click();
  await expect(page.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  expect((await (await page.request.get('/api/v1/status')).json()).activeWalletRequest).toMatchObject({ kind: 'transaction', id });
  await page.getByRole('button', { name: 'Reject transaction' }).click();
  await expect(page.getByText('Rejected by user', { exact: true })).toBeVisible();
  expect(await connectionClient('connections/' + id)).toEqual(connection);
  await page.goto('/');
  await expect(rows).toHaveCount(1);
  await connectionClient('connections/' + id + '/cancel', {});
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(rows).toHaveCount(0);
});

test('the homepage distinguishes empty and failed reads and drops management data on a list 401', async ({ page }) => {
  let status = 503;
  await page.route('**/browser/pending-requests', route => route.fulfill({ status, json: { requests: [] } }));
  await authorize(page);
  const list = page.getByRole('region', { name: 'Pending requests' });
  await expect(list).toContainText('Could not load requests');
  status = 200;
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(list).toContainText('No pending requests');
  status = 401;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('status')).toHaveText('Browser authorization required');
  await expect(list).toHaveCount(0);
  await expect(page.getByText('Authorization ID')).toHaveCount(0);
});

test('services without the pending-list capability still show the management homepage', async ({ page }) => {
  let reads = 0;
  await page.route('**/browser/pending-requests', async route => { reads++; await route.abort(); });
  await page.route('**/api/v1/status', async route => {
    const response = await route.fetch();
    const status = await response.json();
    status.info.capabilities = status.info.capabilities.filter((name: string) => name !== 'browser.pending-requests');
    await route.fulfill({ response, json: status });
  });
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  await expect(page.getByRole('heading', { name: 'Choose a browser wallet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pending requests' })).toHaveCount(0);
  expect(reads).toBe(0);
});
