import { t } from './i18n';
import { useState } from 'react';

export function ApprovalCompletion() {
  const [manual, setManual] = useState(false);
  const mayClose = window.top === window && (window.opener !== null || window.history.length === 1);

  function closePage() {
    try {
      window.close();
    } catch {
      // An embedded browser can refuse the close.
    }
    if (!window.closed) setManual(true);
  }

  return <div className="approval-completion">
    <span aria-live="polite">{manual ? t("请点击浏览器标签页上的 × 关闭此页。") : t("可以关闭此页。")}</span>
    {mayClose && !manual && <button type="button" className="secondary" onClick={closePage}>{t("关闭此页")}</button>}
  </div>;
}
