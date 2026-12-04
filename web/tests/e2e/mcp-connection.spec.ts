import { expect, test } from '@playwright/test';
import { withMCP } from './mcp-stdio';
import { cli, origin } from './bridge';
import { account, newID } from './transaction-fixture';
import { install } from './review-wallet-fixture';

function mcpOptions() {
  return {
    binary: process.env.WALLET_BRIDGE_TEST_EXECUTABLE!,
    args: ['--data-dir', process.env.WALLET_BRIDGE_TEST_DATA!],
    clientInfo: { name: 'bridge-test-host', title: 'MCP 测试客户端', version: '1' },
  };
}

test('MCP reconnects by the original ID and reads the browser consent result', async ({page}) => {
  test.setTimeout(90_000);
  const options = mcpOptions();
  const requestId = newID();
  const input = { requestId, chainId: '71', uiLanguage: 'zh-CN', intent: '验证连接' };
  await cli(['service', 'stop', '--json']);
  let firstURL: string;
  await withMCP(options, async (_init, request) => {
    firstURL = (await request('tools/call', { name: 'create_connection', arguments: input })).structuredContent.url;
  });
  await cli(['service', 'stop', '--json']);
  const original = JSON.parse(await cli(['connection', 'get', requestId, '--json']));
  expect(original).toMatchObject({ state: 'pending', clientName: options.clientInfo.title, uiLanguage: 'zh' });
  const fallback = { name: options.clientInfo.title, version: '1' };
  await withMCP({ ...options, clientInfo: fallback }, async (_init, request) => {
    const call = (name: string, args: object) => request('tools/call', { name, arguments: args });
    const replay = await call('create_connection', input);
    const locator = origin + '/?connection=' + requestId;
    const url = replay.structuredContent.url;
    expect(url).toBe(firstURL);
    expect(url.startsWith(locator + '#approval=')).toBe(true);
    expect(replay.structuredContent).toEqual({ ...original, kind: 'connection', url });
    expect((await call('get_connection', {requestId})).structuredContent).toEqual(replay.structuredContent);
    expect(replay.content[0].text).toContain(`[Connect wallet](${url})`);
    expect(replay.content[0].text).toContain('ask for the full link to copy');
    const copy = await call('get_connection', {requestId, copyLink: true});
    expect(copy.content[0].text.split('\n')).toEqual(['```text', url, '```']);
    expect(copy.structuredContent).toEqual(replay.structuredContent);
    const changed = await call('create_connection', { ...input, chainId: '1' });
    expect(changed.isError).toBe(true);
    expect(changed.content[0].text).toContain('connection_conflict');
    expect(await page.context().cookies()).toEqual([]);
    expect(new URL(url).hash.endsWith('&lang=zh')).toBe(true);
    await install(page);
    await page.goto(url);
    await expect(page.getByText(options.clientInfo.title, {exact: true})).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await page.getByRole('button', {name: '连接钱包'}).click();
    await page.getByRole('button', {name: /test\.wallet/}).click();
    await page.getByRole('radio', { name: account }).check();
    await cli(['config', '--session-idle-timeout', '2h']);
    try {
      await page.getByRole('button', {name: '同意连接'}).click();
      await expect(page.getByRole('heading', {name: '已同意连接'})).toBeVisible();
    } finally {
      await cli(['config', '--session-idle-timeout', '1h']);
    }
    const outcome = await call('get_connection', {requestId, copyLink: true});
    expect(outcome.content[0].text).not.toContain('](');
    expect(outcome.content[0].text).not.toContain(origin);
    const approved = outcome.structuredContent;
    expect(approved).toMatchObject({ state: 'succeeded', id: requestId, chainId: '0x47', url: locator, sessionId: expect.any(String) });
    const session = { sessionId: approved.sessionId };
    const active = (await call('get_session', session)).structuredContent;
    expect(active).toMatchObject({ state: 'active', idleTimeoutMs: 7_200_000, id: session.sessionId, connectionId: requestId, account, chainId: '0x47',
      wallet: { name: '测试钱包', rdns: 'test.wallet' } });
    expect((await call('cancel_connection', {requestId})).structuredContent).toEqual(approved);
    const closed = (await call('close_session', session)).structuredContent;
    expect(closed).toEqual({ ...active, state: 'closed', closedAt: expect.any(String) });
    expect((await call('close_session', session)).structuredContent).toEqual(closed);
    expect((await call('get_session', session)).structuredContent).toEqual(closed);
    expect((await call('get_connection', {requestId})).structuredContent).toEqual(approved);
  });
});

test('MCP cancels a pending connection after service restart and preserves the result', async () => {
  const requestId = newID();
  await withMCP(mcpOptions(), async (_init, request) => {
    const call = (name: string, args: object) => request('tools/call', {name, arguments: args});
    const original = (await call('create_connection', {requestId, chainId: '71'})).structuredContent;
    expect(original.state).toBe('pending');
    await cli(['service', 'stop', '--json']);
    const canceled = (await call('cancel_connection', {requestId})).structuredContent;
    expect(canceled).toEqual({ ...original, url: origin + '/?connection=' + requestId, state: 'canceled', finishedAt: expect.any(String) });
    expect((await call('cancel_connection', {requestId})).structuredContent).toEqual(canceled);
    expect((await call('get_connection', {requestId})).structuredContent).toEqual(canceled);
    const missing = await call('get_session', {sessionId: newID()});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('session_not_found');
  });
});
