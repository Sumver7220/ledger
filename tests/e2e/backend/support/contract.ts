import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { ApiPayload, ApiResponse, RequestOptions } from "../../shared/http";

// 每個後端情境呼叫 API 時，都把請求與回應和 OpenAPI 比對，合約才不會和程式越差越遠。
// - 回應：狀態碼要寫在合約裡，內容要完全符合；多出合約沒寫的欄位也算不符。
// - 請求：只檢查成功的請求。情境會故意送錯的內容，被拒絕是正常的；被接受就表示合約要允許它。

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
type Located = { node: Node; file: string };

const ROOT = path.resolve(__dirname, "../../../../specs/truth/contracts/openapi.yaml");
const documents = new Map<string, Node>();

function load(file: string): Node {
  let document = documents.get(file);
  if (!document) documents.set(file, (document = parse(readFileSync(file, "utf8"))));
  return document;
}

/** 沿著 $ref（可跨檔）找到真正的內容。 */
function resolve({ node, file }: Located): Located {
  let current: Located = { node, file };
  while (typeof current.node?.$ref === "string") {
    const [target, pointer = ""] = current.node.$ref.split("#") as [string, string?];
    const next = target ? path.resolve(path.dirname(current.file), decodeURIComponent(target)) : current.file;
    const found = pointer.split("/").slice(1).reduce<Node>((value, key) => value?.[decodeURIComponent(key).replaceAll("~1", "/").replaceAll("~0", "~")], load(next));
    if (found === undefined) throw new Error(`合約的 $ref 找不到目標：${current.node.$ref}（${path.basename(current.file)}）`);
    current = { node: found, file: next };
  }
  return current;
}

/** 會引用到自己的型別（例如分類底下還有子分類）：留下名稱，由 definitions 指回去。 */
type Recursion = { names: Map<Node, string>; definitions: Record<string, Node> };

/** 展開 $ref、合併 allOf，並讓列出欄位的物件不接受其他欄位（合約明寫 additionalProperties 時照合約）。 */
function inline(located: Located, recursion: Recursion, trail: Node[] = []): Node {
  const { node, file } = resolve(located);
  if (node === null || typeof node !== "object") return node;
  if (trail.includes(node)) {
    if (!recursion.names.has(node)) recursion.names.set(node, `Recursive${recursion.names.size}`);
    return { $ref: `#/definitions/${recursion.names.get(node)}` };
  }
  const inside = [...trail, node];
  const child = (value: Node) => inline({ node: value, file }, recursion, inside);

  const { allOf, properties, items, oneOf, anyOf, additionalProperties, ...rest } = node;
  const result: Node = { ...rest };
  delete result.description;
  delete result.example;
  if (properties) result.properties = Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, child(value)]));
  if (items) result.items = child(items);
  if (oneOf) result.oneOf = oneOf.map(child);
  if (anyOf) result.anyOf = anyOf.map(child);
  if (additionalProperties !== undefined) result.additionalProperties = typeof additionalProperties === "object" ? child(additionalProperties) : additionalProperties;
  for (const part of (allOf ?? []).map(child)) {
    const { properties: partProperties, required, nullable, additionalProperties: partAdditional, ...others } = part;
    Object.assign(result, { ...others, ...result });
    if (partProperties) result.properties = { ...partProperties, ...result.properties };
    if (required) result.required = [...new Set([...(result.required ?? []), ...required])];
    // allOf 的每一段都允許 null 才算允許；外層自己寫的 nullable 優先。
    if (nullable && allOf.length === 1 && node.nullable === undefined) result.nullable = true;
    if (partAdditional !== undefined && partAdditional !== false && additionalProperties === undefined) result.additionalProperties = partAdditional;
  }
  if (result.properties) {
    result.type ??= "object";
    result.additionalProperties ??= false;
  }
  const name = recursion.names.get(node);
  if (name) recursion.definitions[name] = result;
  return result;
}

function toZod(located: Located): z.ZodType {
  const recursion: Recursion = { names: new Map(), definitions: {} };
  const schema = inline(located, recursion);
  return z.fromJSONSchema({ ...schema, definitions: recursion.definitions }, { defaultTarget: "openapi-3.0" });
}

const compiled = new Map<Node, z.ZodType>();
function validator(located: Located): z.ZodType {
  let schema = compiled.get(located.node);
  if (!schema) compiled.set(located.node, (schema = toZod(located)));
  return schema;
}

type Operation = { template: string; pattern: RegExp; item: Located };
let operations: Operation[] | undefined;

function findOperation(pathname: string): Operation | undefined {
  operations ??= Object.entries(load(ROOT).paths as Record<string, Node>)
    .map(([template, node]) => ({
      template,
      pattern: new RegExp(`^${template.replace(/\{\w+\}/g, "[^/]+")}$`),
      item: resolve({ node, file: ROOT }),
    }))
    // 固定名稱優先於參數，例如 /plans/fixed 先於 /plans/{planId}。
    .sort((a, b) => (a.template.match(/\{/g)?.length ?? 0) - (b.template.match(/\{/g)?.length ?? 0));
  return operations.find((operation) => operation.pattern.test(pathname));
}

function problems(label: string, schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  if (result.success) return [];
  return result.error.issues.map((issue) => `${label}${issue.path.length ? ` ${issue.path.join(".")}` : ""}：${issue.message}`);
}

/** 找出一次 API 呼叫和合約不符的地方；空陣列表示相符。 */
export function contractProblems(method: string, pathname: string, options: RequestOptions, response: ApiResponse<ApiPayload>): string[] {
  const operation = findOperation(pathname);
  const definition = operation?.item.node[method.toLowerCase()];
  if (!operation || !definition) return response.status === 404 || response.status === 405 ? [] : ["合約沒有這個端點"];
  const at = (node: Node): Located => ({ node, file: operation.item.file });
  const found: string[] = [];

  const documented = definition.responses?.[String(response.status)];
  if (!documented) found.push(`回應：合約沒有狀態碼 ${response.status}`);
  else {
    const target = resolve(at(documented));
    const schema = target.node.content?.["application/json"]?.schema;
    if (schema) found.push(...problems("回應", validator({ node: schema, file: target.file }), response.body));
    else if (response.body !== undefined && !target.node.content) found.push("回應：合約寫沒有內容，實際有內容");
  }

  if (response.status < 300) {
    const parameters = [...(operation.item.node.parameters ?? []), ...(definition.parameters ?? [])].map((parameter: Node) => resolve(at(parameter)).node);
    const allowed = new Set(parameters.filter((parameter: Node) => parameter.in === "query").map((parameter: Node) => parameter.name));
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && !allowed.has(name)) found.push(`請求：合約沒有查詢參數 ${name}`);
    }
    if (options.body !== undefined && options.rawBody === undefined) {
      const target = definition.requestBody ? resolve(at(definition.requestBody)) : undefined;
      const schema = target?.node.content?.["application/json"]?.schema;
      if (target && schema) found.push(...problems("請求", validator({ node: schema, file: target.file }), JSON.parse(JSON.stringify(options.body))));
      else found.push("請求：合約沒有寫請求內容");
    }
  }
  return found;
}

/** 不符合約就讓情境失敗，並指出端點與欄位。 */
export function assertContract(method: string, pathname: string, options: RequestOptions, response: ApiResponse<ApiPayload>): void {
  const found = contractProblems(method, pathname, options, response);
  if (found.length === 0) return;
  throw new Error(`${method} ${findOperation(pathname)?.template ?? pathname}（${response.status}）和合約不符：\n- ${found.join("\n- ")}`);
}
