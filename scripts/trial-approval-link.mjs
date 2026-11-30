import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function trialApprovalLink(directory, kind, id) {
  const key = (await readFile(join(directory, 'client.key'), 'utf8')).trim();
  const response = await fetch('http://127.0.0.1:18765/api/v1/control/approval-links', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, id }),
  });
  if (!response.ok) throw new Error('读取单笔审批链接失败，HTTP ' + response.status);
  return new URL((await response.json()).url);
}
