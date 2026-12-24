import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { previewBackupImport, previewPrototypeImport, type BackupContent } from "@/features/data-transfer/server/preview-import";

export const POST = withLedger(async (request, context) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(422, "FILE_UNREADABLE", "無法讀取上傳檔案");
  }
  const kind = form.get("kind");
  if (kind !== "full_backup" && kind !== "prototype") return jsonError(422, "BACKUP_INVALID", "備份內容損壞");
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(422, "FILE_UNREADABLE", "無法讀取上傳檔案");

  const bytes = Buffer.from(await file.arrayBuffer());
  let content: BackupContent;
  try {
    content = JSON.parse(bytes.toString("utf8")) as BackupContent;
  } catch {
    return jsonError(422, "BACKUP_INVALID", "備份內容損壞");
  }
  const preview = kind === "prototype" ? previewPrototypeImport : previewBackupImport;
  return Response.json(await preview(context.ledger.id, { name: file.name, bytes, content }), { status: 201 });
});
