"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { copyText, selectContents } from "@/lib/copy-text";

type Invite = Schemas["Invite"];

const formatTime = (iso: string) => new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(iso));

export function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const valueRef = useRef<HTMLElement>(null);
  async function copy() {
    if (await copyText(value)) {
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      // 瀏覽器不允許時，把文字選起來讓使用者自己複製。
      setFailed(true);
      selectContents(valueRef.current);
    }
  }
  return <div className="invite-copy-row">
    <span className="invite-copy-label">{label}</span>
    <code ref={valueRef} className="invite-copy-value">{value}</code>
    <Button type="button" variant="default" size="xs" onClick={() => void copy()} aria-label={`複製${label}`}>{copied ? "已複製" : "複製"}</Button>
    {failed && <small className="muted invite-copy-hint" role="status">無法自動複製，已選取文字，請自行拷貝。</small>}
  </div>;
}

// 設定頁的「邀請」：每個帳號同時只有一組有效邀請，重新產生會作廢舊的。
export function InvitePanel() {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/invite", { cache: "no-store" }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) as Invite | null : null;
    setLoadFailed(!result);
    if (result) setInvite(result);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function run(method: "POST" | "DELETE") {
    setBusy(true);
    setError("");
    const response = await fetch("/api/v1/invite", { method }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) as Invite | null : null;
    if (result) setInvite(result);
    else setError(method === "POST" ? "目前無法產生邀請，請稍後再試。" : "目前無法作廢邀請，請稍後再試。");
    setBusy(false);
    setConfirmRevoke(false);
  }

  const link = invite?.code && typeof window !== "undefined" ? `${window.location.origin}/sign-up?invite=${invite.code}` : "";

  return <section className="panel settings-panel" aria-label="邀請">
    <h2>邀請</h2>
    <p className="settings-help">邀請別人註冊自己的帳號，對方會有獨立的帳本，看不到你的資料。一次只有一組邀請有效，用過就失效，7 天後過期。</p>
    {loadFailed && !invite && <div className="notice-banner" role="alert"><p>目前無法載入邀請。</p><Button type="button" variant="default" onClick={() => void load()}>重新載入</Button></div>}
    {!invite && !loadFailed && <p role="status" className="settings-loading">載入邀請中…</p>}

    {invite?.status === "active" && invite.code && <div className="invite-card">
      <CopyRow label="邀請碼" value={invite.code} />
      <CopyRow label="邀請連結" value={link} />
      <p className="settings-help">到期：{formatTime(invite.expiresAt!)}</p>
      <div className="settings-form-actions">
        <Button type="button" variant="light" color="ledger" loading={busy} onClick={() => void run("POST")}>重新產生</Button>
        <Button type="button" variant="subtle" color="brick" disabled={busy} onClick={() => setConfirmRevoke(true)}>作廢</Button>
      </div>
    </div>}

    {invite?.status === "used" && <p className="settings-help" role="status">
      上一組邀請（{invite.code}）已由 {invite.usedByEmail ?? "對方"} 於 {formatTime(invite.usedAt!)} 使用。
    </p>}
    {invite?.status === "expired" && <p className="settings-help" role="status">上一組邀請（{invite.code}）已於 {formatTime(invite.expiresAt!)} 過期。</p>}
    {invite && invite.status !== "active" && <div className="settings-form-actions">
      <Button type="button" variant="light" color="ledger" loading={busy} onClick={() => void run("POST")}>{invite.status === "none" ? "產生邀請" : "產生新邀請"}</Button>
    </div>}

    {error && <p role="alert" className="form-error">{error}</p>}

    <Modal opened={confirmRevoke} onClose={() => setConfirmRevoke(false)} title="作廢這組邀請？" centered>
      <p className="settings-modal-text">作廢後，已經傳出去的邀請碼和連結都不能再用來註冊。</p>
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => setConfirmRevoke(false)}>取消</Button>
        <Button type="button" color="brick" loading={busy} onClick={() => void run("DELETE")}>作廢</Button>
      </div>
    </Modal>
  </section>;
}
