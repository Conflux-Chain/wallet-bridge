import { expect, test, type Page } from '@playwright/test';
import { authorize, connectionClient, origin } from './bridge';
import { createReview, newID, waitingSend } from './transaction-fixture';
import { install } from './review-wallet-fixture';

const txHash = '0x' + '72'.repeat(32);
const sendButton = (page: Page) => page.getByRole('button', { name: 'Confirm in wallet' });
const countSends = (page: Page) => page.evaluate(() => window.reviewWallet.sends.length);

async function open(page: Page) {
  const id = await createReview(page, '0x47', { value: '13', data: '0x0001', gas: '75000' });
  await install(page);
  await page.goto('/?transaction=' + id);
  await expect(sendButton(page)).toBeEnabled();
  return id;
}

test('a double click sends one frozen payload and a lost hash response only replays the result', async ({ page }) => {
  const { receipt: { id }, done } = await waitingSend(page);
  await install(page);
  // This management page can read the receipt again after reload.
  await page.goto('/?transaction=' + id);
  const tx = (await connectionClient('transactions/' + id)).transaction;
  expect(tx).toMatchObject({value: '0xd', data: '0x0001', gas: '0x124f8', chainId: '0x47'});
  const reports: unknown[] = [];
  await page.route('**/' + id + '/result', async route => {
    reports.push(route.request().postDataJSON());
    if (reports.length === 1) { expect((await route.fetch()).ok()).toBe(true); await route.abort(); }
    else await route.continue();
  });
  await sendButton(page).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  const footer = page.locator('.review-card footer');
  await expect(footer.getByRole('status')).toHaveText('Confirm the transaction in 测试钱包');
  await expect(footer.locator('.wallet-spinner')).toHaveCSS('animation-name', 'wallet-turn');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(footer.locator('.wallet-spinner')).toHaveCSS('animation-name', 'none');
  await expect(sendButton(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.reviewWallet.sends)).toEqual([[tx]]);
  expect(await page.evaluate(() => window.reviewWallet.calls.filter(c => c.endsWith('/eth_sendTransaction')))).toEqual(['fixed/eth_sendTransaction']);
  await page.evaluate(hash => window.reviewWallet.finishSend({ hash }), txHash);
  await expect(footer.getByText(txHash, { exact: true })).toBeVisible();
  await expect(footer.locator('.wallet-spinner')).toHaveCount(0);
  const result = await done;
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({id, state: 'sent', txHash});
  expect(reports).toHaveLength(2);
  expect(reports[1]).toEqual(reports[0]);
  await page.reload();
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  expect(await countSends(page)).toBe(0);
});

test('an account change before clicking and a chain change during handoff both block the wallet send', async ({ page }) => {
  const id = await open(page);
  await page.evaluate(() => { window.reviewWallet.accounts = []; });
  await sendButton(page).click();
  await expect(sendButton(page)).toBeDisabled();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  await page.getByRole('button', { name: 'Authorize account access' }).click();
  await expect(sendButton(page)).toBeEnabled();
  await page.route('**/' + id + '/send', async route => {
    const response = await route.fetch();
    expect((await response.json()).invoke).toBe(true);
    await page.evaluate(() => { window.reviewWallet.chain = '0x1'; });
    await route.fulfill({ response });
  }, { times: 1 });
  await sendButton(page).click();
  const correction = page.getByRole('button', { name: /Switch to.*71/ });
  await expect(correction).toBeEnabled();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  expect(await countSends(page)).toBe(0);
  await correction.click();
  await expect(sendButton(page)).toBeEnabled();
  expect(await countSends(page)).toBe(0);
  await sendButton(page).click();
  await expect.poll(() => countSends(page)).toBe(1);
  await page.evaluate(hash => window.reviewWallet.finishSend({ hash }), txHash);
  await expect(page.getByText(txHash, { exact: true })).toBeVisible();
});

test('lost send permission is retried with original IDs and never invokes the wallet', async ({ page }) => {
  const id = await open(page);
  const permits: unknown[] = [];
  await page.route('**/' + id + '/send', async route => {
    permits.push(route.request().postDataJSON());
    const response = await route.fetch();
    expect((await response.json()).invoke).toBe(permits.length === 1);
    if (permits.length === 1) await route.abort();
    else await route.fulfill({ response });
  });
  await sendButton(page).click();
  await expect(page.getByText('Outcome uncertain', { exact: true })).toBeVisible();
  await expect(page.locator('.wallet-spinner')).toHaveCount(0);
  expect(permits).toHaveLength(2);
  expect(permits[1]).toEqual(permits[0]);
  expect(await countSends(page)).toBe(0);
});

test('a second matching provider announced during the final heartbeat blocks the send', async ({ page }) => {
  const id = await open(page);
  await page.route('**/' + id + '/execution', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'heartbeat') {
      await page.evaluate(() => window.reviewWallet.duplicate());
    }
    await route.continue();
  });
  await sendButton(page).click();
  await expect(page.getByText(/Multiple wallets report the same/)).toBeVisible();
  await expect.poll(async () => (await connectionClient('transactions/' + id)).state).toBe('pending');
  await page.getByRole('button', { name: 'Cancel transaction' }).click();
  await expect.poll(async () => (await connectionClient('transactions/' + id)).state).toBe('canceled');
  expect(await countSends(page)).toBe(0);
});

test('replacing the legacy wallet after the permit never invokes the replacement provider', async ({ page }) => {
  const id = await createReview(page, '0x47', {}, undefined, { kind: 'legacy', name: '浏览器注入钱包' });
  await install(page, true);
  await page.goto('/?transaction=' + id);
  const confirmWallet = page.getByRole('button', { name: 'Use current injected wallet' });
  await confirmWallet.click();
  await page.route('**/' + id + '/send', async route => {
    const response = await route.fetch();
    expect((await response.json()).invoke).toBe(true);
    await page.evaluate(() => window.reviewWallet.replaceLegacy());
    await route.fulfill({ response });
  });
  await sendButton(page).click();
  await expect(confirmWallet).toBeVisible();
  await expect.poll(async () => (await connectionClient('transactions/' + id)).state).toBe('pending');
  expect(await page.evaluate(() => window.reviewWallet.calls.some(method => method.startsWith('other/')))).toBe(false);
  await page.getByRole('button', { name: 'Cancel transaction' }).click();
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible();
  expect(await countSends(page)).toBe(0);
});

test('refreshing the original tab delivers a saved hash after a service outage', async ({ page }) => {
  const id = await open(page);
  const endpoint = '**/' + id + '/result';
  await page.route(endpoint, route => route.abort());
  await sendButton(page).click();
  await expect.poll(() => countSends(page)).toBe(1);
  await page.evaluate(hash => window.reviewWallet.finishSend({ hash }), txHash);
  await expect(page.getByRole('button', { name: 'Submit wallet result' })).toBeVisible();
  await expect(page.locator('.wallet-spinner')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Wallet responded');
  await page.unroute(endpoint);
  await page.reload();
  await expect(page.getByText(txHash, { exact: true })).toBeVisible();
  expect(await countSends(page)).toBe(0);
});

for (const [outcome, state] of [[{ code: 4001 }, 'Rejected by user'], [{ code: 4900 }, 'Outcome uncertain'], [{ hash: '0x01' }, 'Outcome uncertain']] as const) {
  test('wallet outcome ' + JSON.stringify(outcome) + ' is recorded on the original request', async ({ page }) => {
    await open(page);
    await sendButton(page).click();
    await expect.poll(() => countSends(page)).toBe(1);
    await page.evaluate(value => window.reviewWallet.finishSend(value), outcome);
    await expect(page.getByText(state, { exact: true })).toBeVisible();
    await expect(sendButton(page)).toHaveCount(0);
  });
}

test('another profile releases the interrupted popup and the reauthorized original tab submits its late hash', async ({ page, browser, context }) => {
  const id = await open(page);
  const original = (await (await page.request.get(origin + '/api/v1/status')).json()).browser.id;
  await sendButton(page).click();
  await expect.poll(() => countSends(page)).toBe(1);
  const logout = await page.request.post(origin + '/api/v1/browser/logout', { headers: { Origin: origin }, data: {} });
  expect(logout.ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Browser authorization required', { exact: true })).toBeVisible();

  const other = await browser.newPage();
  try {
    await authorize(other);
    await expect(other.getByRole('status')).toHaveText('Browser authorized');
    // A claim checks for revoked owners immediately. It must keep the outstanding send occupied.
    const claim = await other.request.post(origin + '/api/v1/browser/transactions/' + id + '/execution', {
      headers: { Origin: origin }, data: { action: 'claim', id: newID() },
    });
    expect(claim.status()).toBe(409);
    expect((await claim.json()).code).toBe('execution_conflict');
    expect((await connectionClient('transactions/' + id)).state).toBe('uncertain');
    await other.goto(origin + '/?transaction=' + id);
    await other.getByRole('button', { name: 'I handled the wallet prompt – release the wallet' }).click();
    await expect(other.getByRole('button', { name: 'I handled the wallet prompt – release the wallet' })).toHaveCount(0);
    expect((await connectionClient('transactions/' + id)).state).toBe('uncertain');
    await page.evaluate(hash => window.reviewWallet.finishSend({ hash }), txHash);
    await expect.poll(() => page.evaluate(id => !!sessionStorage.getItem('wallet-bridge.result.' + id), id)).toBe(true);
    const auth = await context.newPage();
    await authorize(auth);
    await expect(auth.getByRole('status')).toHaveText('Browser authorized');
    expect((await (await auth.request.get(origin + '/api/v1/status')).json()).browser.id).not.toBe(original);
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText(txHash, { exact: true })).toBeVisible();
    await expect(other.getByText(txHash, { exact: true })).toBeVisible();
    expect(await countSends(page)).toBe(1);
    expect(await page.evaluate(id => sessionStorage.getItem('wallet-bridge.result.' + id), id)).toBeNull();
  } finally { await other.close(); }
});
