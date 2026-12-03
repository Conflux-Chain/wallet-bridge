import { expect, test, type Page } from '@playwright/test';
import { cli, connectionClient } from './bridge';
import { install } from './review-wallet-fixture';
import { account as a, to as b } from './transaction-fixture';

const c = '0x' + 'ee'.repeat(20);
const chooseOther = (page: Page) => page.getByRole('button', { name: 'Choose account in wallet' });
const consent = (page: Page) => page.getByRole('button', { name: 'Approve connection' });
const accountRadio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

async function openConnection(page: Page, authorized: string[]) {
  const { id, url } = JSON.parse(await cli(['connect', '--no-open', '--no-wait', '--json', '--chain-id', '71']));
  await page.goto(url);
  await page.evaluate(accounts => { window.reviewWallet.accounts = accounts; }, authorized);
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /test\.wallet/ }).click();
  await expect(chooseOther(page)).toBeEnabled();
  return id as string;
}

async function approve(page: Page, id: string, address: string) {
  await consent(page).click();
  await expect(page.getByRole('heading', { name: 'Connection approved' })).toBeVisible();
  const { sessionId } = await connectionClient('connections/' + id);
  expect(await connectionClient('sessions/' + sessionId)).toMatchObject({ account: address, chainId: '0x47', wallet: { rdns: 'test.wallet' } });
  return sessionId as string;
}

test('three connections choose A, B and C, and the first transaction still requires A', async ({page}) => {
  await install(page);
  const first = await openConnection(page, []);
  await expect(page.getByText(a, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.reviewWallet.calls.filter(method => method.endsWith('/eth_requestAccounts')))).toHaveLength(1);
  const firstSession = await approve(page, first, a);

  for (const [authorized, next] of [[[a], b], [[a, b], c]] as const) {
    const id = await openConnection(page, [...authorized]);
    if (authorized.length === 2) {
      await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
      await page.getByText(a, { exact: true }).click();
      await expect(accountRadio(page, a)).toBeChecked();
      await accountRadio(page, a).press('ArrowDown');
      await expect(accountRadio(page, b)).toBeChecked();
    } else {
      const address = (await page.getByText(a, { exact: true }).boundingBox())!;
      const change = (await chooseOther(page).boundingBox())!;
      expect(change.x).toBeGreaterThan(address.x + address.width);
      expect(Math.abs(change.y + change.height / 2 - address.y - address.height / 2)).toBeLessThan(4);
    }
    const interactiveCalls = () => page.evaluate(() => window.reviewWallet.calls.filter(method => !method.endsWith('/eth_accounts') && !method.endsWith('/eth_chainId')));
    expect(await interactiveCalls()).toEqual([]);
    await page.evaluate(address => {
      window.reviewWallet.requestAccountPermissions = async () => {
        window.reviewWallet.accounts.unshift(address);
        return [{ parentCapability: 'eth_accounts' }];
      };
    }, next);
    await chooseOther(page).click();
    await expect(accountRadio(page, next)).toBeEnabled();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(consent(page)).toBeDisabled();
    expect((await connectionClient('connections/' + id)).state).toBe('pending');
    expect(await interactiveCalls()).toEqual(['fixed/wallet_requestPermissions']);
    await accountRadio(page, next).check();
    await approve(page, id, next);
  }

  const tx = JSON.parse(await cli(['transaction', 'send', '--session-id', firstSession, '--from', a, '--to', b,
    '--chain-id', '71', '--no-wait', '--no-open', '--json']));
  await page.goto(tx.url);
  await page.evaluate(([a, b, c]) => {
    window.reviewWallet.accounts = [a, b, c];
    window.reviewWallet.selectedAddress = c;
    window.reviewWallet.event('accountsChanged');
  }, [a, b, c]);
  const send = page.getByRole('button', { name: 'Confirm in wallet' });
  await expect(page.getByRole('group', { name: 'Account mismatch' })).toBeVisible();
  await expect(send).toBeDisabled();
  await page.evaluate(address => { window.reviewWallet.selectedAddress = address; window.reviewWallet.event('accountsChanged'); }, a);
  await expect(send).toBeEnabled();
  expect(await page.evaluate(() => window.reviewWallet.sends.length)).toBe(0);
});

test('canceling account selection retains an authorized choice and unsupported wallets can change accounts manually', async ({page}) => {
  await install(page);
  const id = await openConnection(page, [a, b]);
  await accountRadio(page, b).check();
  await page.evaluate(() => {
    window.reviewWallet.requestAccountPermissions = async () => { throw { code: 4001 }; };
  });
  await chooseOther(page).click();
  await expect(page.getByRole('status')).toContainText('Wallet account selection closed');
  await expect(accountRadio(page, b)).toBeChecked();
  await expect(consent(page)).toBeEnabled();
  await page.evaluate(() => {
    window.reviewWallet.requestAccountPermissions = async () => { throw { code: -32601 }; };
  });
  await chooseOther(page).click();
  await expect(page.getByRole('note')).toContainText('site settings to authorize or switch accounts');
  await page.evaluate(address => { window.reviewWallet.accounts = [address]; window.reviewWallet.event('accountsChanged'); }, c);
  await expect(page.getByText(c, { exact: true })).toBeVisible();
  expect((await connectionClient('connections/' + id)).state).toBe('pending');
  await approve(page, id, c);
});

test('a revoked choice is discarded and a single replacement fits the narrow review', async ({page}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await install(page);
  const id = await openConnection(page, [a, b]);
  await accountRadio(page, b).check();
  await page.evaluate(([a, c]) => {
    window.reviewWallet.requestAccountPermissions = async () => {
      window.reviewWallet.accounts = [a, c];
      throw { code: 4001 };
    };
  }, [a, c]);
  await chooseOther(page).click();
  await expect(accountRadio(page, b)).toHaveCount(0);
  await expect(accountRadio(page, c)).toBeEnabled();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(consent(page)).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.evaluate(address => {
    window.reviewWallet.requestAccountPermissions = async () => {
      window.reviewWallet.accounts = [address];
      return [{ parentCapability: 'eth_accounts' }];
    };
  }, c);
  await chooseOther(page).click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(consent(page)).toBeEnabled();
  await expect(page.getByText(c, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const address = (await page.getByText(c, { exact: true }).boundingBox())!;
  const change = (await chooseOther(page).boundingBox())!;
  expect(change.x).toBe(address.x);
  expect(change.y).toBeGreaterThanOrEqual(address.y + address.height);
  await approve(page, id, c);
});
