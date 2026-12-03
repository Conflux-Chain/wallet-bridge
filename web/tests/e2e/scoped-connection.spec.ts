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
  await expect(page.getByRole('heading', { name: '请在装有钱包的浏览器中继续' })).toBeVisible();
  await expect(page.getByText('Scoped CLI', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button')).toHaveCount(2);
  expect(page.url() === url).toBe(true);
  await expect(page.getByRole('link', { name: '浏览器授权管理' })).toHaveCount(0);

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
    await page.getByRole('button', { name: '在系统默认浏览器继续' }).click();
    await expect(wallet.getByText('Scoped CLI', { exact: true })).toBeVisible();
    await expect(wallet.getByRole('button', { name: '在系统默认浏览器继续' })).toHaveCount(0);
    await wallet.getByRole('button', { name: '连接钱包' }).click();
    await wallet.getByRole('button', { name: /浏览器注入钱包/ }).click();
    await wallet.getByRole('button', { name: '切换到 Conflux eSpace Testnet（71）' }).click();
    await expect(wallet.getByText(account, { exact: true })).toBeVisible();
    await expect(wallet.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '复制完整链接' })).toBeVisible();
    await wallet.getByRole('button', { name: '同意连接' }).click();
    await expect(wallet.getByRole('heading', { name: '已同意连接' })).toBeVisible();
    await expect(wallet.getByText('可以关闭此页。', { exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('本次连接已结束或已到期');
    await expect(wallet.getByRole('heading', { name: '已同意连接' })).toBeVisible();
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
  await page.getByRole('button', { name: '复制完整链接' }).click();
  await expect(page.getByRole('status')).toHaveText('已复制完整链接。');
  expect(await page.evaluate(() => document.documentElement.dataset.copiedExactUrl)).toBe('true');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied'); }; });
  await page.getByRole('button', { name: '复制完整链接' }).click();
  expect(await page.getByRole('textbox', { name: '请手动复制以下完整链接' }).inputValue() === url).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(window, 'ethereum', { value: { request() {}, on() {}, removeListener() {} } });
  });
  await page.getByRole('button', { name: '连接钱包' }).click();
  await expect(page.getByRole('button', { name: /浏览器注入钱包/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '在系统默认浏览器继续' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '复制完整链接' })).toHaveCount(0);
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
  await page.getByRole('button', { name: '连接钱包' }).click();
  await page.getByRole('button', { name: /浏览器注入钱包/ }).click();
  await expect(page.getByRole('button', { name: '同意连接' })).toBeEnabled();
  await page.reload();
  await page.getByRole('button', { name: '继续连接', exact: true }).click();
  await expect(page.getByRole('button', { name: '连接钱包' })).toBeEnabled();
  await page.getByRole('button', { name: '拒绝本次连接' }).click();
  await expect(page.getByRole('heading', { name: '已拒绝本次连接' })).toBeVisible();
  await expect(page.getByText('可以关闭此页。', { exact: true })).toBeVisible();
  expect((await connectionClient('connections/' + id)).state).toBe('rejected');
  await page.reload();
  await expect(page.getByRole('status')).toContainText('请回到发起方查看结果');
  await expect(page.getByRole('button', { name: '拒绝本次连接' })).toHaveCount(0);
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
    await popup.getByRole('button', { name: '拒绝本次连接' }).click();
    const close = popup.getByRole('button', { name: '关闭此页' });
    if (blocked) {
      await popup.evaluate(() => { window.close = () => {}; });
      await close.click();
      await expect(close).toHaveCount(0);
      await expect(popup.getByText('请点击浏览器标签页上的 × 关闭此页。')).toBeVisible();
      await expect(popup.getByRole('heading', { name: '已拒绝本次连接' })).toBeVisible();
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
  await page.getByRole('button', { name: '拒绝本次连接' }).click();
  await expect(page.getByText('可以关闭此页。')).toBeVisible();
  await expect(page.getByRole('button', { name: '关闭此页' })).toHaveCount(0);
});

test('malformed and mismatched links stay out of management even with an existing grant', async ({ page }) => {
  const a = await pendingLink();
  const b = await pendingLink();
  await page.goto(await cli(['ui', '--print-url']));
  await expect(page.getByRole('status')).toHaveText('浏览器已授权');
  const mismatched = new URL(a.url);
  mismatched.searchParams.set('connection', b.id);
  await page.goto(mismatched.href);
  await expect(page.getByRole('status')).toContainText('审批链接无效');
  mismatched.searchParams.append('connection', a.id);
  await page.goto(mismatched.href);
  await expect(page.getByRole('heading', { name: '审批链接无效' })).toBeVisible();
  await expect(page.getByText('wallet-bridge ui', { exact: true })).toHaveCount(0);
  expect((await connectionClient('connections/' + b.id)).state).toBe('pending');
});
