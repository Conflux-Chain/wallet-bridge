import { randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { authorize, cli, connectionClient } from './bridge';
import { install } from './review-wallet-fixture';

declare global {
  interface Window { countWalletPrompt(): Promise<void>; }
}

async function createRequest(name: string): Promise<string> {
  const id = randomBytes(16).toString('hex');
  await connectionClient('connections', { id, clientName: name, chainId: '71' });
  return id;
}

async function waitInWallet(context: BrowserContext, owner: Page, id: string) {
  let prompts = 0;
  await context.exposeFunction('countWalletPrompt', () => { prompts++; });
  await context.addInitScript(() => {
    Object.defineProperty(window, 'ethereum', { value: {
      on() {}, removeListener() {},
      async request({ method }: { method: string }) {
        if (method === 'eth_accounts') return [];
        if (method === 'eth_chainId') return '0x47';
        if (method !== 'eth_requestAccounts') throw Error('Unexpected wallet method');
        await window.countWalletPrompt();
        return new Promise((resolve) => window.addEventListener('settle-wallet', () => resolve([]), { once: true }));
      },
    } });
  });
  await authorize(owner);
  await expect(owner.getByRole('status')).toHaveText('浏览器已授权');
  await owner.goto('/?connection=' + id);
  await owner.getByRole('button', { name: '连接钱包' }).click();
  const begin = owner.waitForRequest(r => r.url().endsWith('/execution/begin'));
  await owner.getByRole('button', { name: /浏览器注入钱包/ }).click();
  await expect.poll(() => prompts).toBe(1);
  return { handoff: (await begin).postDataJSON(), count: () => prompts };
}

async function findOwner(page: Page, id: string) {
  const link = page.getByRole('link', { name: '在新标签页查看占用钱包的请求' });
  await expect(link).toHaveAttribute('href', '/?connection=' + id);
  const opening = page.context().waitForEvent('page');
  await link.click();
  const found = await opening;
  await expect(found.getByText('原请求 A', { exact: true })).toBeVisible();
  return found;
}

test('waiting tab finds the closed owner and explicitly resumes the pending request', async ({ context, page }) => {
  const a = await createRequest('原请求 A');
  const b = await createRequest('等待请求 B');
  const wallet = await waitInWallet(context, page, a);
  const waiting = await context.newPage();
  await waiting.goto('/?connection=' + b);
  const observer = await findOwner(waiting, a);
  await expect(observer.getByText('正在等待钱包操作结束。')).toBeVisible();
  await expect(observer.getByRole('button', {name:/继续连接/})).toHaveCount(0);
  await observer.close();
  await page.close({ runBeforeUnload: true });
  const recovered = await findOwner(waiting, a);
  await recovered.getByRole('button', { name: '已处理原钱包弹窗，继续连接' }).click();
  await expect(recovered.getByRole('button', { name: '连接钱包' })).toBeEnabled();
  expect(wallet.count()).toBe(1);
  const late = await recovered.evaluate(async ({ a, handoff }) => {
    const response = await fetch('/api/v1/browser/connections/' + a + '/execution/return', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: handoff.id, callId: handoff.callId }),
    });
    return response.status;
  }, { a, handoff: wallet.handoff });
  expect(late).toBe(409);
  expect((await connectionClient('connections/' + a)).state).toBe('pending');
  await recovered.getByRole('button', { name: '拒绝本次连接' }).click();
  await expect(recovered.getByRole('heading', { name: '已拒绝本次连接' })).toBeVisible();
  await waiting.bringToFront();
  await expect(waiting.getByRole('button', { name: '拒绝本次连接' })).toBeEnabled();
  expect((await connectionClient('connections/' + b)).state).toBe('pending');
});

test('management page finds a canceled request and the late wallet result leaves the slot free', async ({ context, page }) => {
  const a = await createRequest('原请求 A');
  const wallet = await waitInWallet(context, page, a);
  await connectionClient('connections/' + a + '/cancel', {});
  const home = await context.newPage();
  await home.goto('/');
  const found = await findOwner(home, a);
  await expect(found.getByRole('heading', { name: '调用方已取消连接' })).toBeVisible();
  await found.getByRole('button', { name: '已处理原钱包弹窗，解除等待' }).click();
  await expect(found.getByRole('button', { name: /解除等待/ })).toHaveCount(0);
  const callback = page.waitForResponse(r => r.url().endsWith('/execution/return'));
  await page.evaluate(() => window.dispatchEvent(new Event('settle-wallet')));
  await callback;
  await home.getByRole('button', { name: '重新检查', exact: true }).click();
  await expect(home.getByRole('link', { name: /查看占用钱包的请求/ })).toHaveCount(0);
  expect(await connectionClient('connections/' + a)).toMatchObject({ state: 'canceled' });
  expect(wallet.count()).toBe(1);
});

test('both connection links recover from a stopped service and observe cancellation', async ({ context, page }) => {
  // Both tabs share this browser clock. The Bridge process uses real time.
  await context.clock.install();
  const id = await createRequest('自动恢复测试');
  const { url } = await connectionClient('control/approval-links', { kind: 'connection', id });
  const management = await context.newPage();
  for (const tab of [page, management]) await install(tab);
  await authorize(management);
  await expect(management.getByRole('status')).toHaveText('浏览器已授权');
  await management.goto('/?connection=' + id);
  await page.goto(url);
  for (const tab of [page, management]) await expect(tab.getByRole('button', {name: '连接钱包'})).toBeEnabled();
  const stopped = JSON.parse(await cli(['service', 'stop', '--json']));
  expect(stopped.state).toBe('stopped');
  try {
    await context.clock.fastForward(3500);
    for (const tab of [page, management]) {
      await expect(tab.getByRole('status')).toHaveText('正在重新连接…');
      await expect(tab.getByRole('button')).toHaveCount(0);
    }
  } finally {
    await cli(['service', 'ensure', '--json']);
  }
  await context.clock.fastForward(3500);
  for (const tab of [page, management]) {
    await expect(tab.getByText('自动恢复测试', {exact:true})).toBeVisible();
    await expect(tab.getByRole('button', {name:'重新检查请求'})).toHaveCount(0);
    expect(await tab.evaluate(() => window.reviewWallet.calls)).toEqual([]);
  }
  await connectionClient('connections/' + id + '/cancel', {});
  await context.clock.fastForward(3500);
  await expect(management.getByRole('heading', {name:'调用方已取消连接'})).toBeVisible();
  await expect(page.getByRole('status')).toContainText('本次连接已结束或已到期');
});

test('a scoped connection automatically becomes available when the occupied wallet is released', async ({ context, page }) => {
  const ownerId = await createRequest('其他请求');
  const waitingId = await createRequest('等候连接');
  const wallet = await waitInWallet(context, page, ownerId);
  const { url } = await connectionClient('control/approval-links', { kind: 'connection', id: waitingId });
  const waiting = await context.newPage();
  await waiting.goto(url);
  await expect(waiting.getByText('钱包正在处理其他请求，结束后可继续连接。')).toBeVisible();
  await expect(waiting.getByRole('button', {name:'连接钱包'})).toHaveCount(0);
  const returned = page.waitForResponse(r => r.url().endsWith('/execution/return'));
  await page.evaluate(() => window.dispatchEvent(new Event('settle-wallet')));
  await returned;
  await page.getByRole('button', {name:'拒绝本次连接'}).click();
  await expect(waiting.getByRole('button', {name:'连接钱包'})).toBeEnabled();
  expect(wallet.count()).toBe(1);
  expect((await connectionClient('connections/' + waitingId)).state).toBe('pending');
});
