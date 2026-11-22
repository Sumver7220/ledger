"use client";

import { AuthLedgerSheet } from "@/components/auth-ledger-sheet";
import { useState } from "react";
import Link from "next/link";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { Button, PasswordInput, TextInput } from "@mantine/core";
import { hasLength, isEmail, isNotEmpty, matchesField } from "@mantine/form";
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

const FIELDS_IN_ORDER = ["email", "password", "confirmPassword", "inviteCode"] as const;
// Mantine PasswordInput 只在外層標示錯誤，input 本身沒有 aria-invalid，所以密碼欄自己補上。

export function SignUpForm({ linkedCode, linkInvalid }: { linkedCode: string | null; linkInvalid: boolean }) {
  const router = useRouter();
  // 伺服器回的錯誤（邀請碼失效、已註冊、連線問題）留在表單底部；欄位本身的錯誤由 useForm 顯示在欄位下方。
  const [error, setError] = useState("");
  // 從邀請連結帶入時鎖住欄位；「改用其他邀請碼」可以解鎖重填。
  const [lockedCode, setLockedCode] = useState(linkedCode);
  const form = useLedgerForm({
    initialValues: { name: "", email: "", password: "", confirmPassword: "", inviteCode: "" },
    validate: {
      email: (value) => isNotEmpty("請輸入電子郵件。")(value.trim()) ?? isEmail("請輸入有效的電子郵件。")(value.trim()),
      password: hasLength({ min: 8 }, "密碼至少需要 8 個字元。"),
      confirmPassword: (value, values) => isNotEmpty("請再輸入一次密碼。")(value) ?? matchesField("password", "兩次輸入的密碼不一樣。")(value, values),
      // 鎖住時用連結帶入的邀請碼，不檢查欄位。
      inviteCode: (value) => lockedCode ? null : isNotEmpty("請輸入邀請碼。")(value.trim()),
    },
  });

  async function submit(values: typeof form.values) {
    setError("");
    const email = values.email.trim();
    const name = values.name.trim() || email;
    const inviteCode = lockedCode ?? values.inviteCode.trim();
    try {
      // 邀請碼放在註冊請求裡，由伺服器檢查並在建立帳號時用掉；成功後 better-auth 直接建立 session。
      const result = await authClient.signUp.email({ name, email, password: values.password, inviteCode } as Parameters<typeof authClient.signUp.email>[0]);
      if (result.error) { setError(messageFor(result.error)); return; }
      router.replace("/overview");
      router.refresh();
    } catch {
      setError(messageFor(undefined));
    }
  }

  return <main className="auth-page">
    <section className="auth-card">
      <div className="auth-brand"><span className="brand-mark">記</span><span>日常記帳</span></div>
      <h1>註冊</h1>
      {linkInvalid && <div className="notice-banner" role="status"><p>這個邀請連結已失效，請向邀請你的人要一組新的。</p></div>}
      <form className="auth-form" noValidate onSubmit={form.onSubmit(submit, (errors) => form.getInputNode(FIELDS_IN_ORDER.find((field) => errors[field])!)?.focus())}>
        <TextInput name="name" label="名稱" autoComplete="nickname" maxLength={50} description="可留空，預設用電子郵件" autoFocus key={form.key("name")} {...form.getInputProps("name")} />
        <TextInput name="email" label="電子郵件" type="email" autoComplete="username" withAsterisk key={form.key("email")} {...form.getInputProps("email")} />
        <PasswordInput name="password" label="密碼" autoComplete="new-password" withAsterisk maxLength={128} description="至少 8 個字元" visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏密碼" }} key={form.key("password")} {...form.getInputProps("password")} aria-invalid={Boolean(form.errors.password)} />
        <PasswordInput name="confirmPassword" label="確認密碼" autoComplete="new-password" withAsterisk visibilityToggleButtonProps={{ "aria-label": "顯示或隱藏確認密碼" }} key={form.key("confirmPassword")} {...form.getInputProps("confirmPassword")} aria-invalid={Boolean(form.errors.confirmPassword)} />
        {lockedCode
          ? <div className="auth-invite-locked">
            <TextInput name="inviteCode" label="邀請碼" value={lockedCode} disabled description="已從邀請連結帶入" />
            <button type="button" className="auth-text-button" onClick={() => setLockedCode(null)}>改用其他邀請碼</button>
          </div>
          : <TextInput name="inviteCode" label="邀請碼" autoComplete="off" withAsterisk maxLength={8} placeholder="6 碼，例如 K7M2QX" description="請向已經有帳號的人索取" classNames={{ input: "auth-invite-input" }} key={form.key("inviteCode")} {...form.getInputProps("inviteCode")} />}
        {error && <p role="alert" className="form-error">{error}</p>}
        <Button type="submit" loading={form.submitting}>建立帳號</Button>
      </form>
      <p className="auth-note">已經有帳號？<Link href="/sign-in">登入</Link></p>
    </section>
    <AuthLedgerSheet />
  </main>;
}
