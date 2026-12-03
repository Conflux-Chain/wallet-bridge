import { expect, test } from '@playwright/test';
import { authorize, cli, connectionClient, origin } from './bridge';
import { account, createReview, newID, to, waitingSend } from './transaction-fixture';
import { install } from './review-wallet-fixture';

const data = '0x00' + 'f0'.repeat(512);

test('scoped and management reviews recover the original transaction after a service restart', async ({context, page}) => {
  const id = await createReview(page, '0x47', {});
  const {url} = await connectionClient('control/approval-links', {kind: 'transaction', id});
  const scoped = await context.newPage();
  const pages = [page, scoped];
  for (const tab of pages) await install(tab);
  await page.goto('/?transaction=' + id);
  await scoped.goto(url);
  for (const tab of pages) await expect(tab.getByRole('button', { name: 'Confirm in wallet' })).toBeEnabled();
  await cli(['service', 'stop', '--json']);
  try {
    for (const tab of pages) await expect(tab.getByRole('status')).toHaveText('Reconnecting…');
  } finally {
    await cli(['service', 'ensure', '--json']);
  }
  for (const tab of pages) {
    await tab.getByText('Transaction details', { exact: true }).click();
    await expect(tab.getByText(id, {exact:true})).toBeVisible();
    await expect(tab.getByRole('button', {name: 'Confirm in wallet'})).toBeEnabled();
    expect(await tab.evaluate(() => [...new Set(window.reviewWallet.calls)].sort())).toEqual(['fixed/eth_accounts', 'fixed/eth_chainId']);
  }
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
});

test('review exact amount, addresses, fees and full data', async ({ page }) => {
  const id = await createReview(page, '0x47', { value: '1250000000000000001', data, gas: '75000', maxFeePerGas: '40', maxPriorityFeePerGas: '0' },
    '在测试网上调用合约，并附带原生币。');
  const writes: string[] = [];
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ethereum', { get() { throw new Error('Unexpected wallet access'); } });
  });
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('heading', { name: '在测试网上调用合约，并附带原生币。' })).toBeVisible();
  await expect(page.locator('.review-amount')).toHaveText('1.250000000000000001 CFX');
  await expect(page.getByText('Conflux eSpace Testnet (71)', { exact: true })).toBeVisible();
  await expect(page.getByText('测试钱包', { exact: true })).toBeVisible();
  await expect(page.getByText('示例 CLI', { exact: true })).toBeVisible();
  await expect(page.getByText(account, { exact: true })).toBeVisible();
  await expect(page.getByText(to, { exact: true })).toBeVisible();
  await expect(page.getByText(id, { exact: true })).toBeHidden();
  await expect(page.getByText(data, { exact: true })).toBeHidden();
  await expect(page.getByText('Max priority fee · maxPriorityFeePerGas')).toBeHidden();
  await page.locator('summary').click();
  await expect(page.getByText('1250000000000000001 base units')).toBeVisible();
  await expect(page.getByText('75000 gas', { exact: false })).toBeVisible();
  await expect(page.getByText('Max priority fee · maxPriorityFeePerGas')).toBeVisible();
  await expect(page.getByText('Provided by caller · 0x0', { exact: true })).toBeVisible();
  // Capture clipboard writes without changing the developer's system clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.body.dataset.lastCopy = text; },
    } });
  });
  for (const [label, text] of [['Sender', account], ['Target address', to], ['Full data', data]]) {
    await page.getByRole('button', { name: 'Copy ' + label, exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-last-copy', text);
  }
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await connectionClient('transactions/' + id + '/cancel', {});
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('a contract review fits a laptop and keeps both decisions reachable through long details', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 720});
  const id = await createReview(page, '0x47', {data: '0x' + 'ab'.repeat(2048)}, '购买 1 个 AxCNH');
  await install(page);
  await page.goto('/?transaction=' + id);
  const send = page.getByRole('button', {name: 'Confirm in wallet'});
  const reject = page.getByRole('button', {name: 'Reject transaction'});
  await expect(send).toBeEnabled();
  await expect(page.getByRole('heading', {name: '购买 1 个 AxCNH'})).toBeVisible();
  await expect(page.locator('.review-amount')).toHaveText('0 CFX');
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  await page.getByText('Transaction details', {exact: true}).click();
  for (const viewport of [{width: 1280, height: 720}, {width: 390, height: 700}]) {
    await page.setViewportSize(viewport);
    for (const fraction of [0, 0.5, 1]) {
      await page.evaluate(f => window.scrollTo(0, document.documentElement.scrollHeight * f), fraction);
      await expect(reject).toBeInViewport({ratio: 1});
      await expect(send).toBeInViewport({ratio: 1});
      const left = (await reject.boundingBox())!, right = (await send.boundingBox())!;
      expect(left.y).toBe(right.y);
      expect(left.x + left.width).toBeLessThan(right.x);
    }
    const last = (await page.getByText(id, {exact: true}).boundingBox())!;
    expect(last.y + last.height).toBeLessThan((await reject.boundingBox())!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(await page.evaluate(() => window.reviewWallet.sends.length)).toBe(0);
});

test('CLI recovers a stopped service and cancels a pending transaction by ID', async ({ page }) => {
  const id = await createReview(page, '0x47', { value: '21' });
  const original = await connectionClient('transactions/' + id);
  await cli(['service', 'stop', '--json']);
  expect(JSON.parse(await cli(['transaction', 'get', id, '--json']))).toEqual(original);
  await cli(['service', 'stop', '--json']);
  const canceled = JSON.parse(await cli(['transaction', 'cancel', id, '--json']));
  expect(canceled).toMatchObject({ ...original, state: 'canceled', finishedAt: expect.any(String) });
  expect(JSON.parse(await cli(['transaction', 'cancel', id, '--json']))).toEqual(canceled);
});

test('an uncertain transaction updates to its late hash on the original page', async ({ page }) => {
  const { receipt: { id }, done } = await waitingSend(page);
  const path = origin + '/api/v1/browser/transactions/' + id;
  const execution = newID();
  const callId = newID();
  const report = async (suffix: string, data: object) => {
    const response = await page.request.post(path + suffix, { headers: { Origin: origin }, data });
    expect(response.status()).toBe(200);
    return response.json();
  };
  await report('/execution', { action: 'claim', id: execution });
  const permit = await report('/send', { id: execution, callId, account, chainId: '0x47',
    wallet: { kind: 'eip6963', name: '测试钱包', rdns: 'test.wallet' } });
  expect(permit.invoke).toBe(true);
  expect(JSON.parse(await cli(['transaction', 'cancel', id, '--json']))).toMatchObject({ id, state: 'awaiting_wallet' });
  await report('/result', { id: execution, callId, errorCode: 4900 });
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('status')).toHaveText('Outcome uncertain');
  const result = await done;
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout)).toMatchObject({id, state: 'uncertain',
    checkCommand: expect.stringContaining(' transaction get ' + id + ' --data-dir')});
  expect(await cli(['transaction', 'get', id])).toContain('Broadcast status is uncertain');
  const txHash = '0x' + '08'.repeat(32);
  await report('/result', { id: execution, callId, txHash });
  await expect(page.getByRole('status')).toHaveText('Sent');
  await expect(page.getByText(txHash, { exact: true })).toBeVisible();
  expect(JSON.parse(await cli(['transaction', 'get', id, '--json']))).toMatchObject({ id, state: 'sent', txHash, transaction: { chainId: '0x47' } });
});

test('unknown chain, omitted intent and wallet-estimated fees', async ({ page }) => {
  const id = await createReview(page, '0x123456', {});
  await page.goto('/?transaction=' + id + '&value=123&clientName=forged');
  await expect(page.getByText('No intent provided by caller')).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Send 0 base units'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Copy Recipient'})).toBeVisible();
  await expect(page.getByText('Network ID 1193046', { exact: true })).toBeVisible();
  await page.getByText('Transaction details', {exact: true}).click();
  await expect(page.getByText('Estimated by wallet', { exact: true })).toHaveCount(2);
  await expect(page.getByText('forged')).toHaveCount(0);
  await page.goto('/?transaction=' + id + '&connection=' + id);
  await expect(page.getByRole('heading', { name: 'Invalid transaction link' })).toBeVisible();
});

test('ordinary link requires authorization and revoked access clears details', async ({ page }) => {
  const id = newID();
  const queries: string[] = [];
  page.on('request', r => { if (r.url().includes('/browser/transactions/')) queries.push(r.url()); });
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('status')).toHaveText('Browser authorization required');
  expect(queries).toEqual([]);
  const real = await createReview(page, '0x1', { gasPrice: '1000000000' });
  await page.goto('/?transaction=' + real);
  await page.getByText('Transaction details', {exact: true}).click();
  await expect(page.getByText('Gas price · gasPrice')).toBeVisible();
  await page.request.post(origin + '/api/v1/browser/logout', { headers: { Origin: origin }, data: {} });
  await expect(page.getByText(/Browser access expired|Browser authorization required/)).toBeVisible();
  await expect(page.getByText(account, { exact: true })).toHaveCount(0);
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  await page.goto('/?transaction=' + id);
  await expect(page.getByRole('alert')).toHaveText(/Transaction not found/);
});

test('reject a queued transaction and recover its lost response while another holds the wallet', async ({ page }) => {
  const first = await createReview(page, '0x47', {});
  const { sessionId, transaction } = await connectionClient('transactions/' + first);
  const queued = newID();
  await connectionClient('transactions', { id: queued, sessionId, transaction, clientName: 'Queued CLI' });
  const execution = newID();
  const claim = await page.request.post(origin + '/api/v1/browser/transactions/' + first + '/execution', {
    headers: { Origin: origin }, data: { action: 'claim', id: execution },
  });
  expect(claim.status()).toBe(200);
  try {
    await page.goto('/?transaction=' + queued);
    const writes: string[] = [];
    page.on('request', request => { if (request.method() === 'POST') writes.push(new URL(request.url()).pathname); });
    await page.route('**/transactions/' + queued + '/reject', async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort('failed');
    });
    await page.getByRole('button', { name: 'Reject transaction' }).click();
    const state = page.getByRole('region', { name: 'Request and amount' }).getByRole('status');
    await expect(state).toHaveText('Rejected by user');
    await expect(page.getByRole('button', { name: 'Reject transaction' })).toHaveCount(0);
    expect((await connectionClient('transactions/' + queued)).state).toBe('rejected');
    const status = await page.request.get(origin + '/api/v1/status');
    expect((await status.json()).activeWalletRequest).toMatchObject({ kind: 'transaction', id: first, phase: 'ready' });
    await page.reload();
    await expect(state).toHaveText('Rejected by user');
    expect(writes).toEqual(['/api/v1/browser/transactions/' + queued + '/reject']);
  } finally {
    await connectionClient('transactions/' + first + '/cancel', {});
  }
});

test('a rejection blocked before delivery can be retried explicitly', async ({ page }) => {
  const id = await createReview(page, '0x47', {});
  await page.goto('/?transaction=' + id);
  const reject = page.getByRole('button', { name: 'Reject transaction' });
  await page.route('**/transactions/' + id + '/reject', route => route.abort(), { times: 1 });
  await reject.click();
  await expect(page.getByText('This request is still pending. You can reject it again.')).toBeVisible();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  await reject.click();
  await expect(page.getByRole('region', { name: 'Request and amount' }).getByRole('status')).toHaveText('Rejected by user');
});

test('a wallet handoff that wins against page rejection remains visible', async ({ page }) => {
  const id = await createReview(page, '0x47', {});
  await page.goto('/?transaction=' + id);
  const path = origin + '/api/v1/browser/transactions/' + id;
  const execution = newID(), callId = newID();
  const post = (action: string, data: object) => page.request.post(path + action, { headers: { Origin: origin }, data });
  await page.route(path + '/reject', async route => {
    expect((await post('/execution', { action: 'claim', id: execution })).status()).toBe(200);
    const permit = await post('/send', { id: execution, callId, account, chainId: '0x47',
      wallet: { kind: 'eip6963', name: '测试钱包', rdns: 'test.wallet' } });
    expect((await permit.json()).invoke).toBe(true);
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: 'Reject transaction' }).click();
    await expect(page.getByRole('status')).toHaveText('Waiting for wallet');
    await expect(page.getByRole('button', { name: 'Reject transaction' })).toHaveCount(0);
    expect((await connectionClient('transactions/' + id)).state).toBe('awaiting_wallet');
  } finally {
    await post('/result', { id: execution, callId, errorCode: 4001 });
  }
});
