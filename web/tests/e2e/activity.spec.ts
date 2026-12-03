import { expect, test } from '@playwright/test';
import { authorize, connectionClient } from './bridge';
import { account, createSession, newID, to } from './transaction-fixture';
import { install } from './review-wallet-fixture';

test('an authorized user can find requests, refresh their outcomes and open the original transaction', async ({ page }) => {
  const sessionId = await createSession(page, '0x47');
  const id = newID();
  await connectionClient('connections', { id, clientName: 'Codex', chainId: '0x47' });
  await connectionClient('transactions', { id, sessionId, clientName: 'WorkBuddy', transaction: { from: account, to, chainId: '0x47' } });
  await install(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'View activity' }).click();
  const rows = page.getByRole('listitem').filter({ hasText: id });
  await expect(rows).toHaveCount(2);
  const transaction = rows.filter({ has: page.getByRole('link', { name: 'Transaction · WorkBuddy' }) });
  const connection = rows.filter({ has: page.getByRole('link', { name: 'Connection · Codex' }) });
  await expect(transaction).toContainText('Pending approval');
  await expect(transaction).toContainText('Conflux eSpace Testnet (71)');
  await expect(rows.getByRole('button', { name: 'Remove from activity' })).toHaveCount(0);
  await expect(transaction).toContainText(sessionId);
  await expect(connection.getByRole('link')).toHaveAttribute('href', '/?connection=' + id);
  expect(await page.evaluate(() => window.reviewWallet.calls)).toEqual([]);
  await connectionClient('connections/' + id + '/cancel', {});
  await connectionClient('sessions/' + sessionId + '/close', {});
  await page.getByRole('button', { name: 'Refresh activity' }).click();
  await expect(transaction).toContainText('Canceled');
  await expect(connection).toContainText('Canceled');
  await connection.getByRole('button', { name: 'Remove from activity' }).click();
  await expect(connection).toHaveCount(0);
  expect((await connectionClient('connections/' + id)).state).toBe('canceled');
  await transaction.getByRole('link').click();
  await expect(page).toHaveURL(/\?transaction=/);
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible();
});

test('older activity keeps its page on refresh and shows a late hash on the original row', async ({ page }) => {
  const id = newID();
  const hash = '0x' + 'ab'.repeat(32);
  const cursor = '1000.' + id + '.transaction';
  const record = { kind: 'transaction', state: 'uncertain', id, clientName: 'CLI', chainId: '0x47', createdAt: '2026-01-01T00:00:00Z' };
  let reported = false;
  await page.route('**/browser/activity?*', route => {
    const after = new URL(route.request().url()).searchParams.get('after');
    if (after === null) return route.fulfill({ json: { activities: [{ ...record, id: '1'.repeat(32), state: 'pending' }], nextAfter: cursor } });
    expect(after).toBe(cursor);
    return route.fulfill({ json: { activities: [reported ? { ...record, state: 'sent', txHash: hash } : record] } });
  });
  await authorize(page);
  await page.getByRole('link', { name: 'View activity' }).click();
  await page.getByRole('link', { name: 'View earlier activity' }).click();
  const row = page.getByRole('listitem');
  await expect(row).toContainText('Outcome uncertain');
  reported = true;
  await page.getByRole('button', { name: 'Refresh activity' }).click();
  await expect(row).toContainText('Sent');
  await expect(row).toContainText(hash);
  await page.getByRole('link', { name: 'Back to latest activity' }).click();
  await expect(row).toContainText('Pending approval');
});

test('empty history, failed reads, loss of authorization and older services have distinct views', async ({ page }) => {
  let status = 200, reads = 0;
  await page.route('**/browser/activity?*', route => { reads++; return route.fulfill({ status, json: { activities: [] } }); });
  await authorize(page);
  await page.getByRole('link', { name: 'View activity' }).click();
  await expect(page.getByText('No activity on this page.')).toBeVisible();
  status = 500;
  await page.getByRole('button', { name: 'Refresh activity' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load');
  status = 401;
  await page.getByRole('button', { name: 'Refresh activity' }).click();
  await expect(page.getByRole('status')).toHaveText('Browser authorization required');
  await expect(page.getByRole('region', { name: 'Request activity' })).toHaveCount(0);
  const before = reads;
  await page.route('**/api/v1/status', async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.info.capabilities = body.info.capabilities.filter((capability: string) => capability !== 'browser.activity');
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This service does not support activity history' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  await expect(page.getByRole('link', { name: 'View activity' })).toHaveCount(0);
  expect(reads).toBe(before);
});
