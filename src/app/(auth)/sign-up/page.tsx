import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/shared/server/access/auth";
import { isInviteUsable, normalizeInviteCode } from "@/shared/server/access/invites";
import { SignUpForm } from "@/features/auth/ui/sign-up-form";

export const instant = false;

type SignUpPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SignUpPage({ searchParams }: SignUpPageProps) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/overview");
  // 從邀請連結進來時先檢查，失效就一開始說明，不用等填完才知道。
  // 檢查要用到「現在時間」判斷是否過期；connection() 讓這段只在請求時執行，不進預先渲染。
  await connection();
  const { invite } = await searchParams;
  const fromLink = typeof invite === "string" && invite.length > 0;
  const code = fromLink ? normalizeInviteCode(invite) : null;
  const usable = code ? await isInviteUsable(code) : false;
  return <SignUpForm linkedCode={usable ? code : null} linkInvalid={fromLink && !usable} />;
}
