import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth/auth";
import { LedgerNavigation } from "@/components/ledger-navigation";
import { AppFrame } from "@/components/app-footer";
import { NavigationGuardProvider } from "@/components/navigation-guard";

export const instant = false;

export default async function LedgerLayout({ children }: LayoutProps<"/">) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  return <NavigationGuardProvider userId={session.user.id}><a className="skip-link" href="#main-content">跳到主要內容</a><div className="ledger-shell"><LedgerNavigation name={session.user.name} /><div className="app-main"><AppFrame>{children}</AppFrame></div></div></NavigationGuardProvider>;
}
