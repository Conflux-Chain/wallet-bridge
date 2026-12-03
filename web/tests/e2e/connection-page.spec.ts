import { expect, test, type Page, type Locator } from '@playwright/test';
import { authorize, cli, connectionClient as client, waitingCLI } from './bridge';
import { install } from './review-wallet-fixture';

const first = '0x' + '1'.repeat(40);
const second = '0x' + '2'.repeat(40);

const connectArgs = ['connect', '--chain-id', '71', '--client-name', 'Test client', '--intent', 'Review the test account', '--no-open', '--json'];

async function expectDecisionRow(page: Page, primary: Locator) {
  const card = page.getByRole('region', {name: 'Connection request'});
  const reject = card.getByRole('button', {name: 'Reject connection'});
  await expect(card.getByText('Target network', {exact: true})).toBeVisible();
  await expect(primary).toBeVisible();
  for (const width of [1280, 320]) {
    await page.setViewportSize({width, height: 720});
    const left = (await reject.boundingBox())!, right = (await primary.boundingBox())!;
    expect(left.y).toBe(right.y);
    expect(left.x + left.width).toBeLessThan(right.x);
    expect(right.x + right.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
}

async function waitingConnect() {
  const { receipt, done } = await waitingCLI(connectArgs);
  expect(receipt).toMatchObject({state: 'pending', url: expect.stringContaining('?connection=' + receipt.id)});
  return { receipt, done };
}

async function review(page: Page, receipt: { id: string; url: string }, supportsSwitch = true) {
  await page.addInitScript(({ first, second, supportsSwitch }) => {
    let denied = false;
    let accounts: string[] = [];
    let network = '0x1';
    const events = new EventTarget();
    window.addEventListener('test-network-change', event => { network = (event as CustomEvent<string>).detail; });
    window.addEventListener('test-accounts-change', event => { accounts = (event as CustomEvent<string[]>).detail; });
    const provider = {
      on: (name: string, cb: EventListener) => events.addEventListener(name, cb),
      removeListener: (name: string, cb: EventListener) => events.removeEventListener(name, cb),
      request: async ({ method, params }: {method: string; params?: {chainId:string}[]}) => {
        if (method === 'eth_accounts') return accounts;
        if (method === 'eth_chainId') return network;
        if (method === 'eth_requestAccounts') {
          if (!denied) { denied = true; throw { code: 4001 }; }
          accounts = [first, second];
          events.dispatchEvent(new Event('accountsChanged'));
          return accounts;
        }
        if (method === 'wallet_switchEthereumChain') {
          if (!supportsSwitch) throw { code: 4902 };
          if (params?.[0]?.chainId !== '0x47') throw new Error('Expected the hexadecimal target chain ID');
          network = params![0].chainId;
          events.dispatchEvent(new Event('chainChanged'));
          return null;
        }
        throw new Error('Unexpected wallet method');
      },
    };
    const info = { name: 'Simulated Wallet', rdns: 'org.example.wallet', uuid: crypto.randomUUID(), icon: 'data:image/png;base64,' };
    window.addEventListener('eip6963:requestProvider', () => {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }));
    });
  }, { first, second, supportsSwitch });
  const created = await client('connections/' + receipt.id);
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  await page.goto(receipt.url);
  await expect(page.getByText('Test client', {exact:true})).toBeVisible();
  return created;
}

test('wallet refusal can be retried before selecting and confirming the second account', async ({page}) => {
  const {receipt, done} = await waitingConnect();
  const original = await review(page, receipt);
  await page.getByRole('button', {name:'Connect wallet'}).click();
  await page.getByRole('button', {name:/Simulated Wallet/}).click();
  await expect(page.getByRole('status')).toContainText('Declined in the wallet');
  expect(await client('connections/' + original.id)).toEqual(original);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', {name:'Retry connection'}).click();
  const secondAccount = page.getByRole('radio', { name: second });
  await expect(secondAccount).toBeVisible();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await secondAccount.check();
  const consent = page.getByRole('button', {name:'Approve connection'});
  await expect(consent).toBeDisabled();
  await page.getByRole('button', {name:'Switch to Conflux eSpace Testnet (71)'}).click();
  await expect(consent).toBeEnabled();
  // The provider changed network without delivering an event. Final consent must reread it.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-network-change', {detail: '0x1'})));
  await consent.click();
  await expect(consent).toBeDisabled();
  expect(await client('connections/' + original.id)).toEqual(original);
  await page.getByRole('button', { name: 'Switch to Conflux eSpace Testnet (71)' }).click();
  await secondAccount.check();
  await consent.click();
  await expect(page.getByRole('heading', {name:'Connection approved'})).toBeVisible();
  const completed = await done;
  expect(completed.code).toBe(0);
  expect(JSON.parse(completed.stdout)).toMatchObject({id: original.id, state:'succeeded', session: {connectionId: original.id, account: second, chainId:'0x47', wallet: { name:'Simulated Wallet' }}});
  const result = JSON.parse(await cli(['connection', 'get', original.id, '--json']));
  expect(result).toMatchObject({ id: original.id, state: 'succeeded' });
  const active = JSON.parse(await cli(['session', 'get', result.sessionId, '--json']));
  expect(active).toMatchObject({ state: 'active', connectionId: original.id, account: second, chainId:'0x47', wallet: { name:'Simulated Wallet' } });
  const closed = JSON.parse(await cli(['session', 'close', result.sessionId, '--json']));
  expect(closed).toMatchObject({ ...active, state: 'closed', closedAt: expect.any(String) });
  expect(JSON.parse(await cli(['session', 'get', result.sessionId, '--json']))).toEqual(closed);
  expect(JSON.parse(await cli(['connection', 'get', original.id, '--json']))).toEqual(result);
});

test('target network uses the client name, a known network name, or the chain ID alone', async ({page}) => {
  await install(page);
  await authorize(page);
  await expect(page.getByRole('status')).toHaveText('Browser authorized');
  const cases = [
    {chain: '1030', expected: 'Conflux eSpace (1030)'},
    {chain: '71', expected: 'Conflux eSpace Testnet (71)'},
    {chain: '1', expected: 'Ethereum Mainnet (1)'},
    {chain: '71', name: 'Client test network', expected: 'Client test network (71)'},
    {chain: '0x10000000000000047', expected: 'Network ID 18446744073709551687'},
  ];
  for (const {chain, name, expected} of cases) {
    await test.step(expected, async () => {
      const args = ['connect', '--chain-id', chain, '--no-open', '--no-wait', '--json'];
      if (name) args.push('--chain-name', name);
      const {url} = JSON.parse(await cli(args));
      await page.goto(url);
      await expect(page.getByRole('region', {name: 'Connection request'}).getByRole('definition')
        .filter({hasText: expected})).toHaveText(expected);
    });
  }
});

test('unsupported switch and a silently removed account keep the original request pending', async ({page}) => {
  const receipt = JSON.parse(await cli([...connectArgs, '--no-wait']));
  const original = await review(page, receipt, false);
  await page.evaluate(accounts => window.dispatchEvent(new CustomEvent('test-accounts-change', {detail: accounts})), [first, second]);
  await page.getByRole('button', {name: 'Connect wallet'}).click();
  await page.getByRole('button', {name: /Simulated Wallet/}).click();
  const secondAccount = page.getByRole('radio', { name: second });
  const consent = page.getByRole('button', {name: 'Approve connection'});
  await secondAccount.check();
  await page.getByRole('button', {name: 'Switch to Conflux eSpace Testnet (71)'}).click();
  await expect(page.getByRole('status')).toContainText('Choose the target network');
  await expect(consent).toBeDisabled();
  expect(await client('connections/' + original.id)).toEqual(original);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-network-change', {detail: '0x47'})));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(consent).toBeEnabled();
  await page.evaluate(remaining => window.dispatchEvent(new CustomEvent('test-accounts-change', {detail: [remaining]})), first);
  await consent.click();
  await expect(page.getByRole('status')).toContainText('The account or network changed');
  await expect(page.getByText(first, {exact:true})).toBeVisible();
  await expect(secondAccount).toHaveCount(0);
  expect(await client('connections/' + original.id)).toEqual(original);

  await consent.click();
  await expect(page.getByRole('heading', {name: 'Connection approved'})).toBeVisible();
  const result = await client('connections/' + original.id);
  expect(await client('sessions/' + result.sessionId)).toMatchObject({
    connectionId: original.id, account: first, chainId: '0x47', wallet: {name: 'Simulated Wallet'},
  });
});

test('opening the selector is passive and a single account becoming multiple requires a choice', async ({page}) => {
  await install(page);
  const {id, url} = JSON.parse(await cli([...connectArgs, '--no-wait']));
  await page.goto(url);
  const open = page.getByRole('button', {name: 'Connect wallet'});
  await expectDecisionRow(page, open);
  await open.click();
  const dialog = page.getByRole('dialog', {name: 'Choose a wallet'});
  await expect(dialog.getByRole('button', {name: /test\.wallet/})).toBeVisible();
  await dialog.getByRole('button', {name: 'Close wallet picker'}).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  expect(await page.evaluate(() => window.reviewWallet.calls)).toEqual([]);
  await page.evaluate(address => { window.reviewWallet.accounts = [address]; }, first);
  await page.getByRole('button', {name: 'Connect wallet'}).click();
  await dialog.getByRole('button', {name: /test\.wallet/}).click();
  await expect(page.getByText(first, {exact:true})).toBeVisible();
  const consent = page.getByRole('button', {name: 'Approve connection'});
  await expect(consent).toBeEnabled();
  await expectDecisionRow(page, consent);
  await page.evaluate(address => { window.reviewWallet.accounts.push(address); }, second);
  await consent.click();
  const secondAccount = page.getByRole('radio', { name: second });
  await expect(secondAccount).toBeVisible();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(consent).toBeDisabled();
  expect((await client('connections/' + id)).state).toBe('pending');
  await secondAccount.check();
  await page.getByRole('button', {name: 'Change wallet'}).click();
  await dialog.getByRole('button', {name: /other\.wallet/}).click();
  await expect(secondAccount).toBeVisible();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await page.getByRole('radio', {name:first}).check();
  await consent.click();
  await expect(page.getByRole('heading', {name: 'Connection approved'})).toBeVisible();
  const result = await client('connections/' + id);
  expect(await client('sessions/' + result.sessionId)).toMatchObject({account: first, wallet: {rdns: 'other.wallet'}});
  expect(await page.evaluate(() => window.reviewWallet.calls.filter(call => call.endsWith('/eth_requestAccounts')))).toEqual([]);
});

test('visible connection follows silent wallet changes and waits for explicit consent', async ({page}) => {
  await install(page);
  const {id, url} = JSON.parse(await cli([...connectArgs, '--no-wait']));
  await page.goto(url);
  await page.evaluate(accounts => { window.reviewWallet.accounts = accounts; }, [first, second]);
  await page.getByRole('button', {name: 'Connect wallet'}).click();
  await page.getByRole('button', {name: /test\.wallet/}).click();
  const secondAccount = page.getByRole('radio', { name: second });
  await secondAccount.check();
  const consent = page.getByRole('button', {name: 'Approve connection'});
  await expect(consent).toBeEnabled();

  await page.evaluate(() => {
    window.reviewWallet.chain = '0x1';
    window.reviewWallet.calls.length = 0;
  });
  await expect(page.getByRole('button', {name: 'Switch to Conflux eSpace Testnet (71)'})).toBeVisible();
  await expect(consent).toBeDisabled();
  await expect(secondAccount).toBeChecked();
  await page.evaluate(address => {
    window.reviewWallet.chain = '0x47';
    window.reviewWallet.accounts = [address];
  }, first);
  await expect(page.getByText(first, {exact: true})).toBeVisible();
  await expect(consent).toBeEnabled();
  const reads = await page.evaluate(() => [...new Set(window.reviewWallet.calls)].sort());
  expect(reads).toEqual(['fixed/eth_accounts', 'fixed/eth_chainId']);
  expect((await client('connections/' + id)).state).toBe('pending');
  await consent.click();
  await expect(page.getByRole('heading', {name: 'Connection approved'})).toBeVisible();
  const result = await client('connections/' + id);
  expect(await client('sessions/' + result.sessionId)).toMatchObject({account: first, chainId: '0x47'});
});

test('wallet events update the account and network even if an older read returns later', async ({page}) => {
  await install(page);
  const {id, url} = JSON.parse(await cli([...connectArgs, '--no-wait']));
  await page.goto(url);
  await page.getByRole('button', {name: 'Connect wallet'}).click();
  await page.getByRole('button', {name: /test\.wallet/}).click();
  await expect(page.getByRole('radio').first()).toBeEnabled();
  await page.evaluate(() => {
    window.reviewWallet.delayAccountRead();
    window.reviewWallet.event('accountsChanged');
  });
  await page.evaluate(address => {
    window.reviewWallet.accounts = [address];
    window.reviewWallet.chain = '0x1';
    window.reviewWallet.event('chainChanged');
  }, second);
  await expect(page.getByText(second, {exact:true})).toBeVisible();
  await page.evaluate(() => window.reviewWallet.finishAccountRead());
  await expect(page.getByRole('radio')).toHaveCount(0);
  const consent = page.getByRole('button', {name: 'Approve connection'});
  await expect(consent).toBeDisabled();
  await page.evaluate(() => {
    window.reviewWallet.chain = '0x47';
    window.reviewWallet.event('chainChanged');
  });
  await expect(consent).toBeEnabled();
  await consent.click();
  await expect(page.getByRole('heading', {name: 'Connection approved'})).toBeVisible();
  const result = await client('connections/' + id);
  expect(await client('sessions/' + result.sessionId)).toMatchObject({account: second, chainId: '0x47'});
});

test('CLI recovers the original request after a service stop and explicitly cancels it', async () => {
  const {id} = JSON.parse(await cli([...connectArgs, '--no-wait']));
  const original = await client('connections/' + id);
  expect(JSON.parse(await cli(['service', 'stop', '--json'])).state).toBe('stopped');
  expect(JSON.parse(await cli(['connection', 'get', id, '--json']))).toEqual(original);
  const canceled = JSON.parse(await cli(['connection', 'cancel', id, '--json']));
  expect(canceled).toMatchObject({ ...original, state: 'canceled', finishedAt: expect.any(String) });
  expect(JSON.parse(await cli(['connection', 'cancel', id, '--json']))).toEqual(canceled);
});

test('explicit rejection ends the pending client request', async ({page}) => {
  const {receipt, done} = await waitingConnect();
  const original = await review(page, receipt);
  await page.getByRole('button', {name:'Reject connection'}).click();
  await expect(page.getByRole('heading', {name:'Connection rejected'})).toBeVisible();
  expect(await client('connections/' + original.id)).toMatchObject({state:'rejected'});
  expect(await done).toEqual({code: 1, stdout: ''});
});
