"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Modal, TextInput } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { CopyRow } from "./invite-panel";

type PartnerStatus = Schemas["PartnerStatus"];

const formatTime = (iso: string) => new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(iso));

// 設定頁的「互相查看帳本」：產生配對邀請碼給對方，或輸入對方的邀請碼；配對後可以解除。
export function PartnerPanel() {
  const router = useRouter();
  const [status, setStatus] = useState<PartnerStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/partner", { cache: "no-store" }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) as PartnerStatus | null : null;
    setLoadFailed(!result);
    if (result) setStatus(result);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function send(method: "POST" | "DELETE", path: string, body?: unknown, fallback = "目前無法完成，請稍後再試。") {
    setBusy(true);
    setError("");
    const response = await fetch(path, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    }).catch(() => null);
    const result = response ? await response.json().catch(() => null) : null;
    setBusy(false);
    if (!response?.ok) {
      setError(result?.error?.message ?? fallback);
      return false;
    }
    setStatus(result as PartnerStatus);
    // 導覽的「查看對方的帳本」由版面決定，配對狀態改變後重新取得。
    router.refresh();
    return true;
  }

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await send("POST", "/api/v1/partner/accept", { code }, "目前無法配對，請稍後再試。")) setCode("");
  }

  async function unpair() {
    if (await send("DELETE", "/api/v1/partner", undefined, "目前無法解除，請稍後再試。")) setConfirmUnpair(false);
  }

  const partner = status?.partner ?? null;
  const invite = status?.invite ?? null;

  return <section className="panel settings-panel" aria-label="互相查看帳本">
    <h2>互相查看帳本</h2>
    <p className="settings-help">配對後，你們可以互相查看對方的總覽、紀錄、分析、預算與固定分期，但不能修改；往來款不會給對方看。各自記的帳還是記在自己的帳本。</p>
    {loadFailed && !status && <div className="notice-banner" role="alert"><p>目前無法載入互相查看的狀態。</p><Button type="button" variant="default" onClick={() => void load()}>重新載入</Button></div>}
    {!status && !loadFailed && <p className="settings-loading">載入中…</p>}

    {partner && <div className="invite-card">
      <p>正和 <strong>{partner.name}</strong>（{partner.email}）互相查看，自 {formatTime(partner.pairedAt)} 起。</p>
      <div className="settings-form-actions">
        <Button type="button" variant="subtle" color="brick" disabled={busy} onClick={() => setConfirmUnpair(true)}>解除互相查看</Button>
      </div>
    </div>}

    {status && !partner && <>
      {invite ? <div className="invite-card">
        <CopyRow label="配對邀請碼" value={invite.code} />
        <p className="settings-help">{formatTime(invite.expiresAt)} 到期。把邀請碼給對方，對方在自己的設定頁輸入後就完成配對。</p>
        <div className="settings-form-actions">
          <Button type="button" variant="light" color="ledger" loading={busy} onClick={() => void send("POST", "/api/v1/partner/invite", undefined, "目前無法產生邀請碼，請稍後再試。")}>重新產生</Button>
          <Button type="button" variant="subtle" color="brick" disabled={busy} onClick={() => void send("DELETE", "/api/v1/partner/invite", undefined, "目前無法作廢邀請碼，請稍後再試。")}>作廢邀請碼</Button>
        </div>
      </div> : <div className="settings-form-actions">
        <Button type="button" variant="light" color="ledger" loading={busy} onClick={() => void send("POST", "/api/v1/partner/invite", undefined, "目前無法產生邀請碼，請稍後再試。")}>產生配對邀請碼</Button>
      </div>}
      <form className="settings-inline-form" onSubmit={(event) => void accept(event)}>
        <TextInput label="對方的邀請碼" aria-label="對方的邀請碼" value={code} maxLength={20} autoComplete="off" onChange={(event) => setCode(event.currentTarget.value)} />
        <Button type="submit" loading={busy} disabled={!code.trim()}>配對</Button>
      </form>
    </>}

    {error && <p role="alert" className="form-error">{error}</p>}

    <Modal opened={confirmUnpair} onClose={() => setConfirmUnpair(false)} title="解除互相查看？" centered>
      <p className="settings-modal-text">解除後雙方都看不到對方的帳本，各自的帳本內容不變。之後要再互相查看，需要重新配對。</p>
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => setConfirmUnpair(false)}>取消</Button>
        <Button type="button" color="brick" loading={busy} onClick={() => void unpair()}>確認解除</Button>
      </div>
    </Modal>
  </section>;
}
