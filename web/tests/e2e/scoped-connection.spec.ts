import { expect, test } from '@playwright/test';
import { cli, connectionClient, origin } from './bridge';

async function pendingLink() {
  const request = JSON.parse(await cli(['connect', '--chain-id', '71', '--client-name', 'Scoped CLI', '--no-open', '--no-wait', '--json']));
  const { url } = await connectionClient('control/approval-links', { kind: 'connection', id: request.id });
  return { id: request.id as string, url: url as string };
}

test('a fresh wallet browser receives the same connection and confirms only once', async ({ browser, page }) => {
  const { id, url } = await pendingLink();
  const paths: string[] = [];
  page.on('request', request => paths.push(new URL(request.url()).pathname));
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Continue in a browser with your wallet' })).toBeVisible();
  await expect(page.getByText('Scoped CLI', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button')).toHaveCount(2);
  expect(page.url() === url).toBe(true);
  await expect(page.getByRole('link', { name: 'Manage browser access' })).toHaveCount(0);

  const destination = await browser.newContext();
  try {
    const wallet = await destination.newPage();
    const account = '0x' + 'ab'.repeat(20);
    await wallet.addInitScript(address => {
      let network = '0x1';
      let accounts: string[] = [];
      Object.defineProperty(window, 'ethereum', { value: {
        on() {}, removeListener() {},
        async request({ method }: { method: string }) {
          if (method === 'eth_accounts') return accounts;
          if (method === 'eth_chainId') return network;
          if (method === 'eth_requestAccounts') { accounts = [address]; return accounts; }
          if (method === 'wallet_switchEthereumChain') { network = '0x47'; return null; }
          throw new Error('Unexpected wallet call');
        },
      } });
    }, account);
    // Capture the OS opener boundary. The HTTP test verifies the URL passed to the platform.
    await page.route('**/api/v1/browser/open-request', async route => {
      const request = route.request();
      expect(request.postDataJSON()).toEqual({ kind: 'connection', id });
      const proof = await request.headerValue('x-wallet-bridge-approval');
      expect('#approval=' + proof === new URL(url).hash).toBe(true);
      expect(await request.headerValue('x-wallet-bridge-page')).toBeNull();
      await wallet.goto(origin + '/?connection=' + id + '#approval=' + proof);
      await route.fulfill({ status: 204 });
    });
    await page.getByRole('button', { name: 'Continue in system default browser' }).click();
    await expect(wallet.getByText('Scoped CLI', { exact: true })).toBeVisible();
    await expect(wallet.getByRole('button', { name: 'Continue in system default browser' })).toHaveCount(0);
    await wallet.getByRole('button', { name: 'Connect wallet' }).click();
    await wallet.getByRole('button', { name: /Injected wallet/ }).click();
    await wallet.getByRole('button', { name: 'Switch to Conflux eSpace Testnet (71)' }).click();
    await expect(wallet.getByText(account, { exact: true })).toBeVisible();
    await expect(wallet.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Copy full link' })).toBeVisible();
    await wallet.getByRole('button', { name: 'Approve connection' }).click();
    await expect(wallet.getByRole('heading', { name: 'Connection approved' })).toBeVisible();
    await expect(wallet.getByText('You can close this page.', { exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('This connection has ended or expired');
    await expect(wallet.getByRole('heading', { name: 'Connection approved' })).toBeVisible();
    const result = await connectionClient('connections/' + id);
    expect(result.state).toBe('succeeded');
    expect(await connectionClient('sessions/' + result.sessionId)).toMatchObject({ account, chainId: '0x47', connectionId: id });
    expect(await destination.cookies(origin)).toHaveLength(0);
    expect((await destination.request.get(origin + '/api/v1/browser/activity')).status()).toBe(401);
    expect(paths.some(path => path === '/api/v1/status' || path === '/api/v1/browser/authorize')).toBe(false);
  } finally {
    await destination.close();
  }
});

test('copy preserves the full approval link and late legacy injection reveals its connection', async ({ page }) => {
  const { id, url } = await pendingLink();
  const before = await connectionClient('connections/' + id);
  // Keep the approval URL inside this test browser instead of writing to the host clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.documentElement.dataset.copiedExactUrl = String(text === location.href); },
    } });
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Copy full link' }).click();
  await expect(page.getByRole('status')).toHaveText('Full link copied.');
  expect(await page.evaluate(() => document.documentElement.dataset.copiedExactUrl)).toBe('true');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied'); }; });
  await page.getByRole('button', { name: 'Copy full link' }).click();
  expect(await page.getByRole('textbox', { name: 'Copy the full link below' }).inputValue() === url).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(window, 'ethereum', { value: { request() {}, on() {}, removeListener() {} } });
  });
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.getByRole('button', { name: /Injected wallet/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue in system default browser' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy full link' })).toHaveCount(0);
  expect(page.url() === url).toBe(true);
  expect(await connectionClient('connections/' + id)).toEqual(before);
});

test('refresh keeps the original link and rejection closes it for later visits', async ({ page }) => {
  const { id, url } = await pendingLink();
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ethereum', { value: {
      on() {}, removeListener() {},
      async request({ method }: { method: string }) {
        if (method === 'eth_accounts') return ['0x' + 'ab'.repeat(20)];
        if (method === 'eth_chainId') return '0x47';
        throw new Error('Unexpected wallet call');
      },
    } });
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByRole('button', { name: /Injected wallet/ }).click();
  await expect(page.getByRole('button', { name: 'Approve connection' })).toBeEnabled();
  await page.reload();
  await page.getByRole('button', { name: 'Continue connection', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reject connection' }).click();
  await expect(page.getByRole('heading', { name: 'Connection rejected' })).toBeVisible();
  await expect(page.getByText('You can close this page.', { exact: true })).toBeVisible();
  expect((await connectionClient('connections/' + id)).state).toBe('rejected');
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Check the result with the caller');
  await expect(page.getByRole('button', { name: 'Reject connection' })).toHaveCount(0);
});

test('completed connections offer a user-initiated close with a manual fallback', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'ethereum', { value: { request() {}, on() {}, removeListener() {} } });
  });
  await page.goto(origin);
  for (const blocked of [false, true]) {
    const { url } = await pendingLink();
    const opened = page.waitForEvent('popup');
    await page.evaluate(link => { window.open(link); }, url);
    const popup = await opened;
    await popup.getByRole('button', { name: 'Reject connection' }).click();
    const close = popup.getByRole('button', { name: 'Close this page' });
    if (blocked) {
      await popup.evaluate(() => { window.close = () => {}; });
      await close.click();
      await expect(close).toHaveCount(0);
      await expect(popup.getByText('Close this tab using the × on the browser tab.')).toBeVisible();
      await expect(popup.getByRole('heading', { name: 'Connection rejected' })).toBeVisible();
      await popup.close();
    } else {
      // Chromium can close the target before Playwright acknowledges the click.
      await Promise.all([
        popup.waitForEvent('close'),
        close.click().catch(error => {
          if (!String(error).includes('Target page, context or browser has been closed')) throw error;
        }),
      ]);
    }
  }
  const { url } = await pendingLink();
  await page.goto(url);
  await page.getByRole('button', { name: 'Reject connection' }).click();
  await expect(page.getByText('You can close this page.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close this page' })).toHaveCount(0);
});

test('malformed and mismatched links stay out of management even with an existing grant', async ({ page }) => {
  const a = await pendingLink();
  const b = await pendingLink();
  await page.goto(await cli(['ui', '--print-url']));
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  const mismatched = new URL(a.url);
  mismatched.searchParams.set('connection', b.id);
  await page.goto(mismatched.href);
  await expect(page.getByRole('status')).toContainText('Invalid approval link');
  mismatched.searchParams.append('connection', a.id);
  await page.goto(mismatched.href);
  await expect(page.getByRole('heading', { name: 'Invalid approval link' })).toBeVisible();
  await expect(page.getByText('wallet-bridge ui', { exact: true })).toHaveCount(0);
  expect((await connectionClient('connections/' + b.id)).state).toBe('pending');
});
