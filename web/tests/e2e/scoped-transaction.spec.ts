import { expect, test, type Browser, type Page } from '@playwright/test';
import { cli, connectionClient, origin } from './bridge';
import { install } from './review-wallet-fixture';
import { account, createReview, to } from './transaction-fixture';

const hash = '0x' + '71'.repeat(32);
const send = (page: Page) => page.getByRole('button', { name: '前往钱包确认' });
const sends = (page: Page) => page.evaluate(() => window.reviewWallet.sends.length);

async function issueLink(browser: Browser, wallet?: { kind: string; name: string; rdns: string }) {
  const setup = await browser.newPage();
  try {
    const id = await createReview(setup, '0x47', { value: '13', data: '0x0001' }, '测试单笔交易', wallet);
    const { url } = await connectionClient('control/approval-links', { kind: 'transaction', id });
    return { id, url: url as string };
  } finally { await setup.close(); }
}

test('account changes after a scoped send permit allow explicit cancellation on the original request', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  await install(page);
  await page.goto(url);
  await page.route('**/' + id + '/send', async route => {
    const response = await route.fetch();
    expect((await response.json()).invoke).toBe(true);
    await page.evaluate(() => {
      window.reviewWallet.accounts = ['0x' + '33'.repeat(20)];
      window.reviewWallet.event('accountsChanged');
    });
    await route.fulfill({ response });
  });
  let returns = 0;
  await page.route('**/' + id + '/execution', async route => {
    if (route.request().postDataJSON()?.action === 'return_unused_send') {
      returns++;
      if (returns === 1) {
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort();
        return;
      }
    }
    await route.continue();
  });
  await send(page).click();
  await expect(page.getByRole('group', { name: '账户纠正' })).toBeVisible();
  const cancel = page.getByRole('button', { name: '取消这笔交易' });
  await expect(cancel).toBeEnabled();
  expect(returns).toBe(2);
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  await cancel.click();
  await expect(page.getByRole('status')).toHaveText('已取消');
  expect((await connectionClient('transactions/' + id)).state).toBe('canceled');
  expect(await sends(page)).toBe(0);
});

test('a stalled account read cannot hide a network change on the scoped transaction page', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  await install(page);
  await page.goto(url);
  await expect(send(page)).toBeEnabled();
  await page.evaluate(() => {
    window.reviewWallet.delayAccountRead();
    window.reviewWallet.chain = '0x1';
  });
  await expect(page.getByRole('button', { name: /切换到.*71/ })).toBeVisible({ timeout: 8000 });
  await expect(send(page)).toBeDisabled();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  expect(await sends(page)).toBe(0);
});

test('MetaMask approval follows the site account and network independently while both accounts stay authorized', async ({page, browser}) => {
  const wallet = { kind: 'eip6963', name: 'MetaMask', rdns: 'io.metamask' };
  const { id, url } = await issueLink(browser, wallet);
  await install(page, false, wallet);
  await page.goto(url);
  const sender = page.getByRole('group', { name: '账户纠正' });
  const network = page.getByRole('group', { name: '网络纠正' });
  await expect(sender.getByText(to, { exact: true })).toBeVisible();
  await expect(send(page)).toBeDisabled();
  await page.evaluate(([a, b]) => { window.reviewWallet.accounts = [a, b]; window.reviewWallet.event('accountsChanged'); }, [account, to]);
  await expect(send(page)).toBeEnabled();
  await page.evaluate(([b, a]) => { window.reviewWallet.accounts = [b, a]; window.reviewWallet.chain = '0x1'; }, [to, account]);
  await expect(sender).toBeVisible({ timeout: 8000 });
  await expect(network).toContainText('Ethereum Mainnet（1）');
  await expect(send(page)).toBeDisabled();
  await network.getByRole('button', { name: /切换到.*71/ }).click();
  await expect(network).toHaveCount(0);
  await expect(send(page)).toBeDisabled();
  await page.evaluate(([a, b]) => { window.reviewWallet.accounts = [a, b]; window.reviewWallet.event('accountsChanged'); }, [account, to]);
  await expect(send(page)).toBeEnabled();
  // A silent reorder after the last paint is also checked on click.
  await page.evaluate(([b, a]) => { window.reviewWallet.accounts = [b, a]; }, [to, account]);
  await send(page).click();
  await expect(sender).toBeVisible();
  expect((await connectionClient('transactions/' + id)).state).toBe('pending');
  expect(await sends(page)).toBe(0);
  await page.evaluate(([a, b]) => { window.reviewWallet.accounts = [a, b]; window.reviewWallet.event('accountsChanged'); }, [account, to]);
  await expect(send(page)).toBeEnabled();
  await page.route('**/' + id + '/execution', async route => {
    const response = await route.fetch();
    if (route.request().postDataJSON()?.action === 'heartbeat' && (await response.json()).phase === 'calling') {
      await page.evaluate(([b, a]) => { window.reviewWallet.accounts = [b, a]; }, [to, account]);
    }
    await route.fulfill({ response });
  });
  await send(page).click();
  await expect(sender).toBeVisible();
  await expect.poll(async () => (await connectionClient('transactions/' + id)).state).toBe('pending');
  expect(await sends(page)).toBe(0);
  // Returning an unused permit keeps this review's wallet reservation until the user finishes it.
  await page.getByRole('button', { name: '取消这笔交易' }).click();
  await expect(page.getByRole('status')).toHaveText('已取消');
});

test('a multi-account provider without a current account must resolve the sender before confirmation', async ({page, browser}) => {
  const {url} = await issueLink(browser);
  await install(page);
  await page.goto(url);
  await expect(send(page)).toBeEnabled();
  await page.evaluate(() => { window.reviewWallet.selectedAddress = null; window.reviewWallet.event('accountsChanged'); });
  await expect(page.getByText(/无法确认本站当前账户/)).toBeVisible();
  await expect(send(page)).toBeDisabled();
  await page.evaluate(a => { window.reviewWallet.accounts = [a]; window.reviewWallet.event('accountsChanged'); }, account);
  await expect(send(page)).toBeEnabled();
  expect(await sends(page)).toBe(0);
});

test('copied transaction link keeps one sender and accepts its late hash after restart', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  await page.clock.install();
  await install(page);
  await page.goto(url);
  const second = await browser.newPage();
  try {
    await second.clock.install();
    await install(second);
    await second.goto(url);
    await expect(send(second)).toBeEnabled();
    await expect(second.getByRole('button', { name: '在系统默认浏览器继续' })).toHaveCount(0);
    await page.evaluate(() => { window.reviewWallet.chain = '0x1'; window.reviewWallet.event('chainChanged'); });
    await page.getByRole('button', { name: /切换到/ }).click();
    await expect(send(page)).toBeEnabled();
    await second.clock.fastForward(3500);
    await expect(send(second)).toBeDisabled();
    await send(page).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    const card = page.getByRole('article', { name: '交易审阅' });
    const footer = card.locator('footer');
    await expect(footer.getByRole('status')).toHaveText('请在 测试钱包 中确认交易');
    await expect(card.getByText('测试单笔交易', { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: '复制目标地址' })).toBeVisible();
    await expect(card.getByText('Conflux eSpace Testnet（71）', { exact: true })).toBeVisible();
    await expect(footer.getByRole('button')).toHaveCount(0);
    await expect(page.getByText('可以关闭此页。')).toHaveCount(0);
    expect(await sends(page)).toBe(1);
    await second.clock.fastForward(3500);
    await expect(second.getByRole('alert')).toContainText('请回到发起方查询原请求');
    expect(await sends(second)).toBe(0);
    await cli(['service', 'stop', '--json']);
    await cli(['service', 'ensure', '--json']);
    expect((await connectionClient('transactions/' + id)).state).toBe('uncertain');
    // The sending tab learns about interruption on its next execution heartbeat.
    await page.clock.fastForward(10_000);
    const release = page.getByRole('button', { name: '已处理钱包弹窗，解除占用' });
    await expect(release).toBeVisible({ timeout: 15000 });
    await expect(footer.locator('.wallet-spinner')).toHaveCount(0);
    await release.click();
    await expect(page.getByRole('status')).toHaveText('结果未确定');
    await expect(page.getByText('可以关闭此页。')).toHaveCount(0);
    await page.evaluate(result => window.reviewWallet.finishSend({ hash: result }), hash);
    await expect(footer.getByText(hash, { exact: true })).toBeVisible();
    await expect(page.getByText('可以关闭此页。')).toBeVisible();
    expect(await connectionClient('transactions/' + id)).toMatchObject({ state: 'sent', txHash: hash });
    expect(await sends(page)).toBe(1);
    expect((await page.request.get(origin + '/api/v1/browser/activity')).status()).toBe(401);
  } finally { await second.close(); }
});

test('refresh delivers a saved scoped wallet result with the original sender identity', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  await install(page);
  await page.goto(url);
  const path = '**/transactions/' + id + '/result';
  await page.route(path, route => route.abort());
  await send(page).click();
  await expect.poll(() => sends(page)).toBe(1);
  await page.evaluate(result => window.reviewWallet.finishSend({ hash: result }), hash);
  await expect(page.getByRole('button', { name: '补交钱包结果' })).toBeVisible();
  await expect(page.getByText('可以关闭此页。')).toHaveCount(0);
  await page.unroute(path);
  await page.reload();
  await expect(page.getByText(hash, { exact: true })).toBeVisible();
  await expect(page.getByText('可以关闭此页。')).toBeVisible();
  expect(await sends(page)).toBe(0);
  expect(await page.evaluate(id => sessionStorage.getItem('wallet-bridge.result.' + id), id)).toBeNull();
});

test('default browser receives the full link and rejection stays on the original request', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  const destination = await browser.newPage();
  try {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: '请在装有钱包的浏览器中继续' })).toBeVisible();
    await expect(page.getByRole('button')).toHaveCount(2);
    await expect(page.getByText('测试单笔交易', { exact: true })).toHaveCount(0);
    await install(destination);
    await page.route('**/browser/open-request', async route => {
      const request = route.request();
      expect(request.postDataJSON()).toEqual({ kind: 'transaction', id });
      const proof = await request.headerValue('x-wallet-bridge-approval');
      expect('#approval=' + proof === new URL(url).hash).toBe(true);
      expect(await request.headerValue('x-wallet-bridge-page')).toBeNull();
      await destination.goto(url);
      await route.fulfill({ status: 204 });
    });
    await page.getByRole('button', { name: '在系统默认浏览器继续' }).click();
    await expect(destination.getByText('测试单笔交易', { exact: true })).toBeVisible();
    await expect(destination.getByRole('button', { name: '在系统默认浏览器继续' })).toHaveCount(0);
    await destination.getByRole('button', { name: '拒绝这笔交易' }).click();
    await expect(destination.getByRole('status')).toHaveText('用户已拒绝');
    await expect(page.getByRole('alert')).toContainText('请回到发起方查询原请求');
    expect((await connectionClient('transactions/' + id)).state).toBe('rejected');
  } finally { await destination.close(); }
});

test('one late EIP-6963 announcement opens the original transaction without sending', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  const before = await connectionClient('transactions/' + id);
  await page.goto(url);
  await expect(page.getByRole('button', { name: '复制完整链接' })).toBeVisible();
  await page.evaluate(() => {
    const provider = {
      on() {}, removeListener() {},
      async request({ method }: { method: string }) {
        if (method === 'eth_chainId') return '0x47';
        if (method === 'eth_accounts') return [];
        throw new Error('Unexpected wallet call');
      },
    };
    const info = { name: '测试钱包', rdns: 'test.wallet', uuid: crypto.randomUUID(), icon: '' };
    dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }));
  });
  await expect(page.getByRole('button', { name: '授权访问账户' })).toBeVisible();
  await expect(page.getByRole('button', { name: '在系统默认浏览器继续' })).toHaveCount(0);
  await expect(page.getByText('测试单笔交易', { exact: true })).toBeVisible();
  expect(page.url() === url).toBe(true);
  expect(await connectionClient('transactions/' + id)).toEqual(before);
});

test('declining in the wallet closes the scoped request with no hash', async ({ page, browser }) => {
  const { id, url } = await issueLink(browser);
  await install(page);
  await page.goto(url);
  await send(page).click();
  await expect.poll(() => sends(page)).toBe(1);
  await page.evaluate(() => window.reviewWallet.finishSend({ code: 4001 }));
  await expect(page.getByRole('status')).toHaveText('用户已拒绝');
  const result = await connectionClient('transactions/' + id);
  expect(result.state).toBe('rejected');
  expect(result.txHash).toBeUndefined();
  await expect(send(page)).toHaveCount(0);
});
