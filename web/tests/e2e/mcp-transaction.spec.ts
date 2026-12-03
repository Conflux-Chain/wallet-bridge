import { expect, test } from '@playwright/test';
import { withMCP } from './mcp-stdio';
import { cli, origin } from './bridge';
import { account, createReview, createSession, newID, to } from './transaction-fixture';
import { install } from './review-wallet-fixture';

function mcpOptions() {
  return {
    binary: process.env.WALLET_BRIDGE_TEST_EXECUTABLE!,
    args: ['--data-dir', process.env.WALLET_BRIDGE_TEST_DATA!],
    clientInfo: { name: 'test-host', title: 'MCP 交易客户端', version: '1' },
  };
}

test('MCP creates one immutable review for raw calldata and replays it after Session closure', async ({page}) => {
  const sessionId = await createSession(page, '0x47');
  const requestId = newID();
  const transaction = { from: account, to, chainId: '71', data: '0x00deadc0de' };
  const args = { requestId, sessionId, transaction };
  const options = mcpOptions();
  await withMCP(options, async (_init, request) => {
    const create = (input: object) => request('tools/call', { name: 'create_transaction', arguments: input });
    for (const invalid of [{chainId: '1'}, {from: to}, {gas: ''}]) {
      expect((await create({ ...args, transaction: { ...transaction, ...invalid } })).isError).toBe(true);
    }
    const result = await create(args);
    const receipt = result.structuredContent;
    const locator = origin + '/?transaction=' + requestId;
    const { url, ...record } = receipt;
    expect(url.startsWith(locator + '#approval=')).toBe(true);
    expect(receipt).toMatchObject({ id: requestId, sessionId, state: 'pending', intent: '', clientName: options.clientInfo.title,
      transaction: { ...transaction, chainId: '0x47', value: '0x0' } });
    expect(result.content[0].text).toContain(`[Review transaction](${url})`);
    expect(result.content[0].text).toContain('ask for the full link to copy');
    const copy = await request('tools/call', {name: 'get_transaction', arguments: {requestId, copyLink: true}});
    expect(copy.content[0].text.split('\n')).toEqual(['```text', url, '```']);
    expect(copy.structuredContent).toEqual(receipt);
    await page.context().clearCookies();
    await install(page);
    await page.goto(url);
    await expect(page.getByText(options.clientInfo.title, {exact: true})).toBeVisible();
    await expect(page.getByText('No intent provided by caller')).toBeVisible();
    await expect(page.getByRole('heading', {name: 'Transaction request'})).toBeVisible();
    await page.getByText('Transaction details', {exact: true}).click();
    await expect(page.getByText(/Raw data · 5 bytes · not decoded/)).toBeVisible();
    await expect(page.getByText(transaction.data, {exact: true})).toBeVisible();
    expect(await page.evaluate(() => window.reviewWallet.sends.length)).toBe(0);
    const replay = await create({ ...args, transaction: { ...transaction, chainId: '0x47', value: '0' } });
    expect(replay.structuredContent).toEqual(receipt);
    const conflict = await create({ ...args, intent: '不同说明' });
    expect(conflict.isError).toBe(true);
    expect(conflict.content[0].text).toContain('transaction_conflict');
    await cli(['session', 'close', sessionId, '--json']);
    const canceled = (await create(args)).structuredContent;
    expect(canceled).toEqual({ ...record, state: 'canceled', finishedAt: expect.any(String) });
    const fresh = await create({ ...args, requestId: newID() });
    expect(fresh.isError).toBe(true);
    expect(fresh.content[0].text).toContain('session_closed');
  });
});

test('one Session keeps independent review languages across copied links and reloads', async ({ browser, page }) => {
  const sessionId = await createSession(page, '0x47');
  await withMCP(mcpOptions(), async (_init, request) => {
    const transaction = { from: account, to, chainId: '71', data: '0x1234' };
    for (const [uiLanguage, intent, lang, reviewLabel, reject] of [
      ['zh', '购买一个 AxCNH', 'zh-CN', '交易审阅', '拒绝这笔交易'],
      ['en', 'Buy one AxCNH', 'en', 'Transaction review', 'Reject transaction'],
      ['ko', 'Send to my account', 'en', 'Transaction review', 'Reject transaction'],
    ]) {
      const args = { requestId: newID(), sessionId, intent, uiLanguage, transaction };
      const { structuredContent } = await request('tools/call', { name: 'create_transaction', arguments: args });
      const destination = await browser.newContext({ locale: 'ko-KR' });
      try {
        const tab = await destination.newPage();
        await install(tab);
        await tab.goto(structuredContent.url);
        await expect(tab.getByRole('article', { name: reviewLabel })).toBeVisible();
        await tab.reload();
        await expect(tab.getByRole('heading', { name: intent })).toBeVisible();
        await expect(tab.locator('html')).toHaveAttribute('lang', lang);
        await tab.getByRole('button', { name: reject }).click();
        await expect(tab.getByRole('status')).toHaveText(lang === 'en' ? 'Rejected by user' : '用户已拒绝');
        await tab.reload();
        await expect(tab.getByRole('alert')).toContainText(lang === 'en' ? 'This request has ended' : '本次交易已结束');
      } finally {
        await destination.close();
      }
    }
  });
});

test('MCP cancels pending transactions idempotently and preserves an earlier rejection', async ({page}) => {
  const id = await createReview(page, '0x47', {});
  await withMCP(mcpOptions(), async (_init, request) => {
    const call = (name: string, requestId: string) => request('tools/call', { name, arguments: { requestId } });
    const original = (await call('get_transaction', id)).structuredContent;
    expect(original).toMatchObject({ id, state: 'pending' });
    const canceled = (await call('cancel_transaction', id)).structuredContent;
    const { url, ...record } = original;
    expect(url.startsWith(origin + '/?transaction=' + id + '#approval=')).toBe(true);
    expect(canceled).toEqual({ ...record, state: 'canceled', finishedAt: expect.any(String) });
    expect((await call('cancel_transaction', id)).structuredContent).toEqual(canceled);
    expect((await call('get_transaction', id)).structuredContent).toEqual(canceled);
    const other = await createReview(page, '0x47', {});
    await page.goto('/?transaction=' + other);
    await page.getByRole('button', {name: 'Reject transaction'}).click();
    await expect(page.getByText('Rejected by user', {exact: true})).toBeVisible();
    const rejected = (await call('cancel_transaction', other)).structuredContent;
    expect(rejected).toMatchObject({id: other, state: 'rejected'});
    expect(rejected).not.toHaveProperty('url');
    const missing = await call('get_transaction', newID());
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('transaction_not_found');
  });
});

test('MCP follows the original wallet handoff through uncertainty to a late hash', async ({page}) => {
  test.setTimeout(90_000);
  const requestId = await createReview(page, '0x47', {});
  await page.context().clearCookies();
  await withMCP(mcpOptions(), async (_init, request) => {
    const pending = await request('tools/call', {name: 'get_transaction', arguments: {requestId}});
    await install(page);
    await page.goto(pending.structuredContent.url);
  });
  await page.getByRole('button', {name: 'Confirm in wallet'}).click();
  await expect.poll(() => page.evaluate(() => window.reviewWallet.sends.length)).toBe(1);
  await withMCP(mcpOptions(), async (_init, request) => {
    const call = (name: string) => request('tools/call', {name, arguments: {requestId}});
    const waiting = await call('cancel_transaction');
    expect(waiting.structuredContent).toMatchObject({id: requestId, state: 'awaiting_wallet'});
    expect(waiting.structuredContent).not.toHaveProperty('url');
    expect(waiting.content[0].text).not.toContain(origin);
    await cli(['service', 'stop', '--json']);
    const uncertain = await request('tools/call', {name: 'get_transaction', arguments: {requestId, copyLink: true}});
    expect(uncertain.structuredContent).toMatchObject({id: requestId, state: 'uncertain'});
    expect(uncertain.structuredContent.txHash).toBeUndefined();
    expect(uncertain.structuredContent.explorerUrl).toBeUndefined();
    expect(uncertain.structuredContent).not.toHaveProperty('url');
    expect(uncertain.content[0].text).not.toContain(origin);
    expect(uncertain.content[0].text).toContain('may have been broadcast');
    expect(uncertain.content[0].text).toContain('End automatic waiting');
    expect((await call('cancel_transaction')).structuredContent).toEqual(uncertain.structuredContent);
  });

  const hash = '0x' + '85'.repeat(32);
  await page.evaluate(hash => window.reviewWallet.finishSend({ hash }), hash);
  const recheck = page.getByRole('button', { name: 'Check again', exact: true });
  if (await recheck.isVisible()) await recheck.click();
  await withMCP(mcpOptions(), async (_init, request) => {
    const get = () => request('tools/call', {name: 'get_transaction', arguments: {requestId}});
    await expect.poll(async () => (await get()).structuredContent.txHash).toBe(hash);
    const sent = await get();
    const explorerUrl = 'https://evmtestnet.confluxscan.org/tx/' + hash;
    expect(sent.structuredContent).toMatchObject({id: requestId, state: 'sent', txHash: hash, explorerUrl});
    expect(sent.structuredContent).not.toHaveProperty('url');
    expect(sent.content[0].text).not.toContain(origin);
    expect(sent.content[0].text).toContain('](' + explorerUrl + ')');
  });
  expect(await page.evaluate(() => window.reviewWallet.sends.length)).toBe(1);
});
