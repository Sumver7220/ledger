import { createHash } from "node:crypto";
import { prisma } from "@/shared/server/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { RequestChannel } from "@/generated/prisma/enums";
import { takeWriteFault } from "./fault-injection";
import { jsonError } from "@/shared/server/access/ledger-context";

type WriteResult = { body: Prisma.InputJsonValue; targetType: string; targetId: string };

export async function idempotentWrite(
  ledgerId: string,
  eventKey: string,
  operation: string,
  input: unknown,
  write: (tx: Prisma.TransactionClient) => Promise<WriteResult>,
  successStatus = 201,
  channel: RequestChannel = "web",
) {
  const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const findReceipt = () => prisma.sourceEventReceipt.findUnique({
    where: { ledgerId_channel_eventKey: { ledgerId, channel, eventKey } },
  });
  const replay = async () => {
    const receipt = await findReceipt();
    if (!receipt) return undefined;
    if (receipt.requestHash !== requestHash || receipt.operation !== operation) {
      return { error: { code: "IDEMPOTENCY_CONFLICT", message: "同一請求識別已用於不同內容", status: 409 } } as const;
    }
    return { replay: { status: receipt.responseStatus, body: receipt.responseBody } } as const;
  };

  const previous = await replay();
  if (previous) return previous;
  if (takeWriteFault()) {
    return { error: { code: "SERVICE_UNAVAILABLE", message: "暫時無法保存，請稍後重試", status: 503, retryable: true } } as const;
  }

  try {
    const body = await prisma.$transaction(async (tx) => {
      const result = await write(tx);
      await tx.sourceEventReceipt.create({ data: {
        ledgerId,
        channel,
        eventKey,
        operation,
        requestHash,
        responseStatus: successStatus,
        responseBody: result.body,
        targetType: result.targetType,
        targetId: result.targetId,
      } });
      return result.body;
    });
    return { success: { status: successStatus, body } } as const;
  } catch (error) {
    // 同鍵的前一次請求可能剛好先完成：後到的這次不論撞到收據唯一鍵，或因餘額已被扣減而被拒絕，都要回傳前次結果。
    const concurrentReplay = await replay();
    if (concurrentReplay) return concurrentReplay;
    throw error;
  }
}

// 沒帶識別時照常寫入一次，讓各服務不必分兩條路徑。
export async function writeOnce(
  ledgerId: string,
  eventKey: string | undefined,
  operation: string,
  input: unknown,
  write: (tx: Prisma.TransactionClient) => Promise<WriteResult>,
  successStatus = 201,
  channel: RequestChannel = "web",
) {
  if (eventKey) return idempotentWrite(ledgerId, eventKey, operation, input, write, successStatus, channel);
  const body = await prisma.$transaction(async (tx) => (await write(tx)).body);
  return { success: { status: successStatus, body } } as const;
}

type IdempotentResult =
  | { error: { code: string; message: string; status?: number; retryable?: true } }
  | { replay: { status: number; body: unknown } }
  | { success: { status: number; body: unknown } };

export function idempotentResponse(result: IdempotentResult): Response {
  if ("error" in result) {
    const { code, message, status = 422, retryable } = result.error;
    return retryable ? Response.json({ error: { code, message, retryable: true } }, { status }) : jsonError(status, code, message);
  }
  if ("replay" in result) return Response.json(result.replay.body, { status: result.replay.status, headers: { "Idempotent-Replayed": "true" } });
  return Response.json(result.success.body, { status: result.success.status });
}
