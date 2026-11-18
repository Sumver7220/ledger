"use client";

import { AuthLedgerSheet } from "@/components/auth-ledger-sheet";
import { FormEvent, useState } from "react";
import Link from "next/link";
import { Button, PasswordInput, TextInput } from "@mantine/core";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

// 只有帳號密碼真的不對時才這樣說，連線問題講成密碼錯會讓人白白重設密碼。
function messageFor(status: number | undefined) {
  if (status === 401 || status === 400 || status === 403) return "電子郵件或密碼不正確，請再試一次。";
  if (status === 429) return "嘗試次數太多，請稍等一下再試。";
  return "目前無法登入，請檢查網路後再試一次。";
}

export function SignInForm({ sessionExpired }: { sessionExpired: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const data = new FormData(event.currentTarget);
    try {
      const result = await authClient.signIn.email({ email: String(data.get("email")), password: String(data.get("password")) });
      if (result.error) { setError(messageFor(result.error.status)); return; }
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
      <h1>登入</h1>
      {sessionExpired && <div className="notice-banner" role="status"><p>登入已過期，請重新登入。</p></div>}
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <TextInput name="email" label="電子郵件" type="email" autoComplete="username" required autoFocus />
        <PasswordInput name="password" label="密碼" autoComplete="current-password" required visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏密碼" }} />
        {error && <p role="alert" className="form-error">{error}</p>}
        <Button type="submit" loading={busy}>登入</Button>
      </form>
      <p className="auth-note">還沒有帳號？<Link href="/sign-up">註冊</Link></p>
    </section>
    <AuthLedgerSheet />
  </main>;
}
