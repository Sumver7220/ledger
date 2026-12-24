import { DomainError } from "@/shared/domain/errors";

// 修改資料時，畫面用 If-Match 帶上它看到的版本，避免蓋掉別處剛改的內容（TX-B61）。

/** 請求帶的版本；沒帶或不是整數時為 null。 */
export function readVersion(request: Request) {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  return Number.isInteger(version) ? version : null;
}

/** 一定要帶版本的請求；沒帶就拒絕。 */
export function requireVersion(request: Request) {
  const version = readVersion(request);
  if (version === null) throw new DomainError("PRECONDITION_REQUIRED");
  return version;
}

/** 比對目前版本；用在要先確認資料存在、才檢查版本的地方。 */
export function checkVersion(current: number, version: number | null) {
  if (version === null) throw new DomainError("PRECONDITION_REQUIRED");
  if (current !== version) throw new DomainError("VERSION_CONFLICT");
}
