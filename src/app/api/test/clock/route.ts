import { now, resetTestNow, setTestNow } from "@/shared/server/clock";
import { testOnly } from "@/shared/server/test-support";

export const GET = testOnly(() => Response.json({ now: now().toISOString() }));

export const PUT = testOnly(async (request) => {
  const { now: iso } = (await request.json()) as { now?: string };
  if (!iso) return Response.json({ message: "缺少 now" }, { status: 400 });
  setTestNow(iso);
  return Response.json({ now: now().toISOString() });
});

export const DELETE = testOnly(() => {
  resetTestNow();
  return Response.json({ now: now().toISOString() });
});
