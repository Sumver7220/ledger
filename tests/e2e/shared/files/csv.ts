// 信用卡帳單 CSV 產生器：UTF-8、逗號分隔（NFR-001 未定前只驗這一種格式）。
// 欄位與各列內容由各句 stepdef 依 DataTable 決定；這裡只負責序列化。

export interface CsvOptions {
  /** 是否加上 UTF-8 BOM。 */
  bom?: boolean;
  delimiter?: "," | ";";
}

function escapeCell(value: string, delimiter: string): string {
  return /["\r\n]/.test(value) || value.includes(delimiter) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function buildCsv(header: string[], rows: string[][], options: CsvOptions = {}): string {
  const delimiter = options.delimiter ?? ",";
  const lines = [header, ...rows].map((cells) => cells.map((cell) => escapeCell(cell, delimiter)).join(delimiter));
  return `${options.bom ? "\uFEFF" : ""}${lines.join("\r\n")}\r\n`;
}
