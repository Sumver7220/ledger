"use client";

import { AuthLedgerSheet } from "@/components/auth-ledger-sheet";
import { FormEvent, useState } from "react";
import Link from "next/link";
import { Button, PasswordInput, TextInput } from "@mantine/core";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

const INVITE_INVALID = "邀請碼不正確或已失效，請向邀請你的人要一組新的。";

function messageFor(error: { status?: number; code?: string } | undefined) {
  if (error?.code === "INVITE_INVALID") return INVITE_INVALID;
  if (error?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" || error?.code === "USER_ALREADY_EXISTS") return "這個電子郵件已經註冊過，請直接登入。";
  if (error?.code === "PASSWORD_TOO_SHORT") return "密碼至少需要 8 個字元。";
  if (error?.code === "PASSWORD_TOO_LONG") return "密碼太長了，請少於 128 個字元。";
  if (error?.code === "INVALID_EMAIL") return "請輸入有效的電子郵件。";
  if (error?.status === 429) return "嘗試次數太多，請稍等一下再試。";
  return "目前無法註冊，請檢查網路後再試一次。";
}

export function SignUpForm({ linkedCode, linkInvalid }: { linkedCode: string | null; linkInvalid: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // 從邀請連結帶入時鎖住欄位；「改用其他邀請碼」可以解鎖重填。
  const [lockedCode, setLockedCode] = useState(linkedCode);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    if (password !== String(data.get("confirmPassword"))) { setError("兩次輸入的密碼不一樣。"); return; }
    const name = String(data.get("name")).trim() || email;
    const inviteCode = lockedCode ?? String(data.get("inviteCode")).trim();
    setBusy(true);
    try {
      // 邀請碼放在註冊請求裡，由伺服器檢查並在建立帳號時用掉；成功後 better-auth 直接建立 session。
      const result = await authClient.signUp.email({ name, email, password, inviteCode } as Parameters<typeof authClient.signUp.email>[0]);
      if (result.error) { setError(messageFor(result.error)); return; }
      router.replace("/overview");
      router.refresh();
    } catch {
      setError(messageFor(undefined));
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-card">
      <div className="auth-brand"><span className="brand-mark">記</span><span>日常記帳</span></div>
      <h1>註冊</h1>
      {linkInvalid && <div className="notice-banner" role="status"><p>這個邀請連結已失效，請向邀請你的人要一組新的。</p></div>}
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <TextInput name="name" label="名稱" autoComplete="nickname" maxLength={50} description="可留空，預設用電子郵件" autoFocus />
        <TextInput name="email" label="電子郵件" type="email" autoComplete="username" required />
        <PasswordInput name="password" label="密碼" autoComplete="new-password" required minLength={8} maxLength={128} description="至少 8 個字元" visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏密碼" }} />
        <PasswordInput name="confirmPassword" label="確認密碼" autoComplete="new-password" required visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏確認密碼" }} />
        {lockedCode
          ? <div className="auth-invite-locked">
            <TextInput name="inviteCode" label="邀請碼" value={lockedCode} disabled description="已從邀請連結帶入" />
            <button type="button" className="auth-text-button" onClick={() => setLockedCode(null)}>改用其他邀請碼</button>
          </div>
          : <TextInput name="inviteCode" label="邀請碼" autoComplete="off" required maxLength={8} placeholder="6 碼，例如 K7M2QX" description="請向已經有帳號的人索取" classNames={{ input: "auth-invite-input" }} />}
        {error && <p role="alert" className="form-error">{error}</p>}
        <Button type="submit" loading={busy}>建立帳號</Button>
      </form>
      <p className="auth-note">已經有帳號？<Link href="/sign-in">登入</Link></p>
    </section>
    <AuthLedgerSheet />
  </main>;
}
