import { armWriteFault, clearWriteFault, isWriteFaultArmed } from "@/shared/server/fault-injection";
import { testOnly } from "@/shared/server/test-support";

export const GET = testOnly(() => Response.json({ armed: isWriteFaultArmed() }));

export const PUT = testOnly(async (request) => {
  let failOnWrite = 1;
  if (request.headers.get("content-type")?.includes("application/json")) {
    const body = (await request.json()) as { failOnWrite?: unknown };
    if (body.failOnWrite !== undefined) {
      if (!Number.isSafeInteger(body.failOnWrite) || (body.failOnWrite as number) < 1) {
        return Response.json({ message: "failOnWrite 必須是正整數" }, { status: 400 });
      }
      failOnWrite = body.failOnWrite as number;
    }
  }
  armWriteFault(failOnWrite);
  return Response.json(failOnWrite === 1 ? { armed: true } : { armed: true, failOnWrite });
});

export const DELETE = testOnly(() => {
  clearWriteFault();
  return Response.json({ armed: false });
});
