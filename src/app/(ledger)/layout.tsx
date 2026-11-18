import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth/auth";
import { getPartnerView } from "@/server/partners";
import { LedgerNavigation } from "@/components/ledger-navigation";
import { AppFrame } from "@/components/app-footer";
import { NavigationGuardProvider } from "@/components/navigation-guard";
import { PartnerViewBanner, PartnerViewProvider } from "@/components/partner-view";
import { PARTNER_VIEW_COOKIE } from "@/lib/partner-view-cookie";

export const instant = false;

export default async function LedgerLayout({ children }: LayoutProps<"/">) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const requested = (await cookies()).get(PARTNER_VIEW_COOKIE)?.value === "partner";
  const { partner, formerPartnerName } = await getPartnerView(session.user.id);
  const viewing = requested && partner !== null;
  // 要求查看但已沒有配對：告訴瀏覽器說明原因並清掉 cookie。
  const lostPartnerName = requested && !partner ? formerPartnerName ?? "" : null;
  return <NavigationGuardProvider userId={session.user.id}><PartnerViewProvider partner={partner} viewing={viewing} lostPartnerName={lostPartnerName}><a className="skip-link" href="#main-content">跳到主要內容</a><div className="ledger-shell"><LedgerNavigation name={session.user.name} /><div className="app-main"><PartnerViewBanner /><AppFrame>{children}</AppFrame></div></div></PartnerViewProvider></NavigationGuardProvider>;
}
