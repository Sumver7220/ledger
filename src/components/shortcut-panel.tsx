"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { copyText, selectContents } from "@/lib/copy-text";

type Setup = Schemas["ShortcutSetup"];
type Created = Schemas["CreatedShortcutToken"];

const formatTime = (iso: string) => new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(iso));

const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/**
 * 產生設定碼並寫進剪貼簿。Safari 只允許在點擊當下寫剪貼簿，所以先把「之後才拿到的文字」交給剪貼簿，
 * 再等伺服器回應；瀏覽器不支援或拒絕時回傳 copied = false，讓使用者自己按「複製」。
 */
async function createAndCopy(): Promise<{ created: Created | null; copied: boolean }> {
  const request = fetch("/api/v1/shortcut-tokens", { method: "POST" })
    .then(async (response) => response.ok ? await response.json() as Created : null)
    .catch(() => null);
  let copy: Promise<boolean> = Promise.resolve(false);
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const text = request.then((created) => {
        if (!created) throw new Error("沒有設定碼");
        return new Blob([created.setupCode], { type: "text/plain" });
      });
      text.catch(() => undefined);
      copy = navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]).then(() => true, () => false);
    }
  } catch { /* 不支援時改由使用者按「複製」。 */ }
  const created = await request;
  return { created, copied: created ? await copy : false };
}

// 設定頁的「iPhone 捷徑」：產生設定碼 → 加入捷徑時貼上 → 完成；Apple Pay 自動化要在 iPhone 上自己設定一次。
export function ShortcutPanel() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [created, setCreated] = useState<{ setupCode: string; copied: boolean } | null>(null);
  const [copiedAgain, setCopiedAgain] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const codeRef = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [onIPhone, setOnIPhone] = useState(true);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/shortcut-tokens", { cache: "no-store" }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) as Setup | null : null;
    setLoadFailed(!result);
    if (result) setSetup(result);
  }, []);

  useEffect(() => { void Promise.resolve().then(() => { setOnIPhone(isAppleMobile()); return load(); }); }, [load]);

  async function generate() {
    setBusy(true);
    setError("");
    setCopiedAgain(false);
    setCopyFailed(false);
    const result = await createAndCopy();
    if (result.created) {
      setCreated({ setupCode: result.created.setupCode, copied: result.copied });
      await load();
    } else {
      setError("目前無法產生設定碼。已連結的捷徑最多 10 組，太多時請先撤銷不用的。");
    }
    setBusy(false);
  }

  async function copyAgain() {
    if (!created) return;
    if (await copyText(created.setupCode)) {
      setCopyFailed(false);
      setCopiedAgain(true);
      setTimeout(() => setCopiedAgain(false), 2000);
    } else {
      setCopyFailed(true);
      selectContents(codeRef.current);
    }
  }

  async function revoke(tokenId: string) {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/v1/shortcut-tokens/${tokenId}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) await load();
    else setError("目前無法撤銷，請稍後再試。");
    setBusy(false);
    setRevoking(null);
  }

  const tokens = setup?.tokens ?? [];

  return <section className="panel settings-panel" aria-label="iPhone 捷徑">
    <h2>iPhone 捷徑</h2>
    <p className="settings-help">用 iPhone 捷徑快速記帳，也可以在 Apple Pay 刷卡後自動記下。設定碼只能記帳和讀取分類、付款來源清單，看不到帳本內容。</p>
    {!onIPhone && <p className="settings-help shortcut-device-hint">請在 iPhone 上打開這一頁來設定：設定碼要貼進 iPhone 的捷徑裡。</p>}
    {loadFailed && !setup && <div className="notice-banner" role="alert"><p>目前無法載入捷徑設定。</p><Button type="button" variant="default" onClick={() => void load()}>重新載入</Button></div>}

    <ol className="shortcut-steps">
      <li className="shortcut-step">
        <h3>產生設定碼</h3>
        {created ? <>
          <div className="invite-copy-row">
            <span className="invite-copy-label">設定碼</span>
            <code ref={codeRef} className="invite-copy-value shortcut-setup-code">{created.setupCode}</code>
            <Button type="button" variant="default" size="xs" onClick={() => void copyAgain()} aria-label="複製設定碼">{copiedAgain ? "已複製" : "複製"}</Button>
          </div>
          <p className="settings-help" role="status">{copyFailed ? "瀏覽器不允許自動複製，已幫你選取設定碼，請長按後選「拷貝」。" : created.copied || copiedAgain ? "已複製到剪貼簿。" : "請按「複製」。"}這組設定碼只會顯示這一次。</p>
        </> : <p className="settings-help">每支 iPhone 用一組。設定碼只會顯示一次，產生時會自動複製。</p>}
        <div className="settings-form-actions">
          <Button type="button" variant="light" color="ledger" loading={busy && !revoking} onClick={() => void generate()}>{created ? "再產生一組" : "產生設定碼"}</Button>
        </div>
      </li>

      <li className="shortcut-step">
        <h3>加入捷徑</h3>
        {setup?.installUrl ? <>
          <p className="settings-help">在 iPhone 上點下面的按鈕，加入時把設定碼貼到「設定碼」欄位。加入後從主畫面或對 Siri 說「日常記帳」就能記一筆。</p>
          <div className="settings-form-actions">
            <a className="settings-data-link shortcut-install-link" href={setup.installUrl} target="_blank" rel="noreferrer">加入捷徑</a>
          </div>
        </> : setup && <p className="settings-help">網站還沒設定捷徑的下載連結。管理者請把捷徑的 iCloud 分享連結填進環境變數 <code>SHORTCUT_INSTALL_URL</code>。</p>}
      </li>

      <li className="shortcut-step">
        <h3>Apple Pay 刷卡自動記帳（選用）</h3>
        <p className="settings-help">iOS 不允許網站代為設定自動化，這一步要在 iPhone 上自己點一次：</p>
        <ol className="shortcut-howto">
          <li>打開「捷徑」App，切到下方的「自動化」。</li>
          <li>點右上角「＋」，選「交易」。</li>
          <li>勾選要自動記帳的卡片，其他條件保持預設。</li>
          <li>選「立即執行」，再點「下一步」。</li>
          <li>選「日常記帳」捷徑，完成。</li>
        </ol>
        <p className="settings-help">之後每次用 Apple Pay 刷卡都會自動記下：項目是商家名稱，分類沿用同一商家上次的分類，第一次遇到的商家用記帳預設分類；卡片會對應到名稱相近的付款來源。記錯了到「所有紀錄」修改即可。外幣消費不會自動記，會提醒你手動記。</p>
      </li>
    </ol>

    <h3 className="shortcut-linked-title">已連結的捷徑</h3>
    {!setup && !loadFailed && <p role="status" className="settings-loading">載入捷徑設定中…</p>}
    {setup && !tokens.length && <p className="settings-help">還沒有連結任何捷徑。</p>}
    {tokens.length > 0 && <ul className="shortcut-token-list" aria-label="已連結的捷徑">
      {tokens.map((token) => <li key={token.tokenId} className="shortcut-token-row">
        <span>
          <span className="shortcut-token-created">建立於 {formatTime(token.createdAt)}</span>
          <span className="shortcut-token-used">{token.lastUsedAt ? `最後使用 ${formatTime(token.lastUsedAt)}` : "尚未使用"}</span>
        </span>
        <Button type="button" variant="subtle" color="brick" disabled={busy} onClick={() => setRevoking(token.tokenId)} aria-label={`撤銷建立於 ${formatTime(token.createdAt)} 的捷徑`}>撤銷</Button>
      </li>)}
    </ul>}

    {error && <p role="alert" className="form-error">{error}</p>}

    <Modal opened={revoking !== null} onClose={() => setRevoking(null)} title="撤銷這組捷徑？" centered>
      <p className="settings-modal-text">撤銷後，用這組設定碼的捷徑就不能再記帳。要繼續使用，請重新產生設定碼並重新加入捷徑。</p>
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => setRevoking(null)}>取消</Button>
        <Button type="button" color="brick" loading={busy} onClick={() => revoking && void revoke(revoking)}>撤銷</Button>
      </div>
    </Modal>
  </section>;
}
