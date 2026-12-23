import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/shared/server/access/auth";
import { SignInForm } from "@/features/auth/ui/sign-in-form";

export const instant = false;

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/overview");
  const { expired } = await searchParams;
  return <SignInForm sessionExpired={expired === "1"} />;
}
