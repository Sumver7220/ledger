"use client";

import { AuthLedgerSheet } from "@/components/auth-ledger-sheet";
import { useState } from "react";
import Link from "next/link";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { Button, PasswordInput, TextInput } from "@mantine/core";
import { isEmail, isNotEmpty } from "@mantine/form";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

// 只有帳號密碼真的不對時才這樣說，連線問題講成密碼錯會讓人白白重設密碼。
function messageFor(status: number | undefined) {
  if (status === 401 || status === 400 || status === 403) return "電子郵件或密碼不正確，請再試一次。";
  if (status === 429) return "嘗試次數太多，請稍等一下再試。";
  return "目前無法登入，請檢查網路後再試一次。";
}

const FIELDS_IN_ORDER = ["email", "password"] as const;

export function SignInForm({ sessionExpired }: { sessionExpired: boolean }) {
  const router = useRouter();
  // 帳密錯誤、連線問題不屬於單一欄位，留在表單底部；欄位本身的錯誤由 useForm 顯示在欄位下方。
  const [error, setError] = useState("");
  const form = useLedgerForm({
    initialValues: { email: "", password: "" },
    validate: {
      email: (value) => isNotEmpty("請輸入電子郵件。")(value.trim()) ?? isEmail("請輸入有效的電子郵件。")(value.trim()),
      password: isNotEmpty("請輸入密碼。"),
    },
  });

  async function submit({ email, password }: typeof form.values) {
    setError("");
    try {
      const result = await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) { setError(messageFor(result.error.status)); return; }
      router.replace("/overview");
      router.refresh();
    } catch {
      setError(messageFor(undefined));
    }
  }

  return <main className="auth-page">
    <section className="auth-card">
      <div className="auth-brand"><span className="brand-mark">記</span><span>日常記帳</span></div>
      <h1>登入</h1>
      {sessionExpired && <div className="notice-banner" role="status"><p>登入已過期，請重新登入。</p></div>}
      <form className="auth-form" noValidate onSubmit={form.onSubmit(submit, (errors) => form.getInputNode(FIELDS_IN_ORDER.find((field) => errors[field])!)?.focus())}>
        <TextInput name="email" label="電子郵件" type="email" autoComplete="username" withAsterisk autoFocus key={form.key("email")} {...form.getInputProps("email")} />
        <PasswordInput name="password" label="密碼" autoComplete="current-password" withAsterisk visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏密碼" }} key={form.key("password")} {...form.getInputProps("password")} aria-invalid={Boolean(form.errors.password)} />
        {error && <p role="alert" className="form-error">{error}</p>}
        <Button type="submit" loading={form.submitting}>登入</Button>
      </form>
      <p className="auth-note">還沒有帳號？<Link href="/sign-up">註冊</Link></p>
    </section>
    <AuthLedgerSheet />
  </main>;
}
