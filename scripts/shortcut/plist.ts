// 最小的 XML property list 序列化：捷徑檔是 plist，只用到字串、整數、布林、陣列與字典。
export type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue };

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function toPlistXml(root: PlistValue): string {
  const lines: string[] = [];
  const write = (value: PlistValue, depth: number) => {
    const pad = "\t".repeat(depth);
    if (typeof value === "string") {
      lines.push(`${pad}<string>${escapeXml(value)}</string>`);
    } else if (typeof value === "boolean") {
      lines.push(`${pad}<${value}/>`);
    } else if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) throw new Error(`plist 只支援整數：${value}`);
      lines.push(`${pad}<integer>${value}</integer>`);
    } else if (Array.isArray(value)) {
      if (!value.length) { lines.push(`${pad}<array/>`); return; }
      lines.push(`${pad}<array>`);
      for (const item of value) write(item, depth + 1);
      lines.push(`${pad}</array>`);
    } else {
      const entries = Object.entries(value);
      if (!entries.length) { lines.push(`${pad}<dict/>`); return; }
      lines.push(`${pad}<dict>`);
      for (const [key, item] of entries) {
        lines.push(`${pad}\t<key>${escapeXml(key)}</key>`);
        write(item, depth + 1);
      }
      lines.push(`${pad}</dict>`);
    }
  };
  write(root, 0);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    ...lines,
    "</plist>",
    "",
  ].join("\n");
}
