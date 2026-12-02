import { createHash } from "node:crypto";
import type { PlistValue } from "./plist";

// 「日常記帳」捷徑的內容。Apple 沒有公開捷徑檔格式，這裡依社群整理的 WFWorkflow 格式產生；
// 產生後要在 Mac 上用 `shortcuts sign` 簽章才能安裝（見 docs/iphone-shortcut.md）。
//
// 流程：讀設定碼（匯入問題）→ 以 `|` 拆成網址與金鑰 →
//   有捷徑輸入（Apple Pay 刷卡自動化）：送出交易的金額、商家、卡片；
//   沒有：依序選支出或收入、問金額、商家、品項、日期，讀選單選大類、子類別與付款來源（只有支出）後送出 →
//   顯示伺服器回覆的 message。
//
// 防重複記帳（F03）：每次執行產生一個事件識別，放在 Idempotency-Key。送出前先把識別與內容存成待送檔，
// 確定伺服器已處理（成功或不會成功的錯誤）才清空；網路中斷時捷徑會直接停止，待送檔留著，
// 下次手動執行時詢問補送或捨棄，補送沿用原識別，伺服器只記一次。Apple Pay 自動化遇到待送檔只發通知，不跳選單。
// 不用「刪除檔案」：iOS 每次刪檔都會詢問使用者，Apple Pay 自動化也會被卡住；改成覆寫成沒有 eventKey 的內容，
// 判斷有沒有待送時看 eventKey 有沒有值。

export const SETUP_CODE_PLACEHOLDER = "貼上設定碼";
export const SETUP_QUESTION = "請貼上網站「設定 → iPhone 捷徑」產生的設定碼";
export const ENTRIES_PATH = "/api/v1/shortcut/entries";
export const OPTIONS_PATH = "/api/v1/shortcut/options";

/** 待送檔：放在 iCloud 雲碟的「捷徑」資料夾。 */
export const PENDING_FILE = "日常記帳-待送.json";
/** 待送檔中事件識別的欄位名稱；其餘欄位與送出的 JSON 本文相同。 */
export const EVENT_KEY_FIELD = "eventKey";
/** 清空後的待送檔內容：只有這個欄位、沒有 eventKey。不用空字典，免得捷徑把空內容當成沒有輸入而存不了檔。 */
export const CLEARED_FIELD = "cleared";
/** 補送時從待送檔讀回的欄位：兩條路徑欄位的聯集，沒有的欄位送空字串，伺服器視為沒有帶。 */
export const RESEND_FIELDS = ["kind", "amount", "title", "merchant", "transactionDate", "category", "paymentSource", "card"] as const;
/** 有待送檔時的選單。 */
export const PENDING_CHOICES = { resend: "補送", discard: "捨棄" } as const;
export const PENDING_PROMPT = "上一筆可能沒有送出：";
export const KEPT_NOTICE = "下次執行捷徑會詢問是否補送";
export const UNCONFIRMED_NOTICE = `無法確認是否記下，${KEPT_NOTICE}`;
export const PENDING_WAIT_NOTICE = "有一筆記帳可能沒有送出，請手動執行「日常記帳」捷徑處理；這次刷卡照常記帳";

/** 手動記帳第一步的選單：顯示文字與送給伺服器的 kind。 */
export const KIND_CHOICES = [["支出", "expense"], ["收入", "income"]] as const;

// 「如果」的條件代碼。
const CONDITION_IS = 4;
const CONDITION_HAS_ANY_VALUE = 100;

/** Wallet 交易（捷徑輸入）的屬性名稱。內部名稱未經實機確認；不對時在 iPhone 上重選這三個屬性即可。 */
export const TRANSACTION_PROPERTIES = { amount: "Amount", merchant: "Merchant", card: "Card or Pass" } as const;

type Dict = { [key: string]: PlistValue };
type TokenValue = Dict;
type Output = { uuid: string; outputName: string };

const OBJECT_REPLACEMENT = "\uFFFC";

/** 固定的 UUID：同樣的內容每次產生的檔案都一樣，方便比對。 */
function stableUuid(seed: string) {
  const hex = createHash("sha256").update(`ledger-shortcut:${seed}`).digest("hex").toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const namedVariable = (name: string): TokenValue => ({ Type: "Variable", VariableName: name });
const actionOutput = (output: Output): TokenValue => ({ Type: "ActionOutput", OutputUUID: output.uuid, OutputName: output.outputName });
const shortcutInput = (property?: string): TokenValue => property
  ? { Type: "ExtensionInput", Aggrandizements: [{ Type: "WFPropertyVariableAggrandizement", PropertyName: property }] }
  : { Type: "ExtensionInput" };

const attachment = (value: TokenValue): Dict => ({ Value: value, WFSerializationType: "WFTextTokenAttachment" });

/** 文字中夾變數：變數位置放 U+FFFC，attachmentsByRange 以 UTF-16 位置標出。 */
export function tokenString(...parts: Array<string | TokenValue>): Dict {
  let text = "";
  const attachments: Dict = {};
  for (const part of parts) {
    if (typeof part === "string") { text += part; continue; }
    attachments[`{${text.length}, 1}`] = part;
    text += OBJECT_REPLACEMENT;
  }
  return { Value: Object.keys(attachments).length ? { string: text, attachmentsByRange: attachments } : { string: text }, WFSerializationType: "WFTextTokenString" };
}

const textField = (key: string, value: Dict): Dict => ({ WFItemType: 0, WFKey: tokenString(key), WFValue: value });
const dictionaryFields = (items: Dict[]): Dict => ({ Value: { WFDictionaryFieldValueItems: items }, WFSerializationType: "WFDictionaryFieldValue" });

export function buildLedgerShortcut(): Dict {
  const actions: Dict[] = [];
  const add = (identifier: string, parameters: Dict, outputName?: string): Output => {
    const uuid = stableUuid(`${actions.length}:${identifier}`);
    actions.push({ WFWorkflowActionIdentifier: identifier, WFWorkflowActionParameters: { UUID: uuid, ...parameters } });
    return { uuid, outputName: outputName ?? "" };
  };
  const setVariableFrom = (name: string, value: TokenValue) => {
    actions.push({ WFWorkflowActionIdentifier: "is.workflow.actions.setvariable", WFWorkflowActionParameters: { WFVariableName: name, WFInput: attachment(value) } });
  };
  const setVariable = (name: string, input: Output) => setVariableFrom(name, actionOutput(input));
  const url = (path: string) => tokenString(namedVariable("網址"), path);
  const authorization = (eventKey?: TokenValue) => dictionaryFields([
    textField("Authorization", tokenString("Bearer ", namedVariable("金鑰"))),
    ...(eventKey ? [textField("Idempotency-Key", tokenString(eventKey))] : []),
  ]);
  type Fields = Array<[string, TokenValue]>;
  const postEntry = (fields: Fields, eventKey: TokenValue) => add("is.workflow.actions.downloadurl", {
    WFURL: url(ENTRIES_PATH),
    WFHTTPMethod: "POST",
    ShowHeaders: true,
    WFHTTPHeaders: authorization(eventKey),
    WFHTTPBodyType: "JSON",
    WFJSONValues: dictionaryFields(fields.map(([key, value]) => textField(key, tokenString(value)))),
  }, "Contents of URL");
  const dictionaryValue = (input: Output, key: string | TokenValue) => add("is.workflow.actions.getvalueforkey", {
    WFInput: attachment(actionOutput(input)),
    WFDictionaryKey: typeof key === "string" ? key : tokenString(key),
    WFGetDictionaryValueType: "Value",
  }, "Dictionary Value");
  const chooseFromList = (input: Output, prompt: string) => add("is.workflow.actions.choosefromlist", {
    WFInput: attachment(actionOutput(input)), WFChooseFromListActionPrompt: prompt,
  }, "Chosen Item");
  const ask = (prompt: string, type: "Number" | "Text" | "Date") => add("is.workflow.actions.ask", { WFAskActionPrompt: prompt, WFInputType: type }, "Provided Input");
  const ifStart = (group: string, condition: Dict, input: TokenValue) => add("is.workflow.actions.conditional", {
    GroupingIdentifier: group, WFControlFlowMode: 0, ...condition, WFInput: { Type: "Variable", Variable: attachment(input) },
  });
  const ifOtherwise = (group: string) => add("is.workflow.actions.conditional", { GroupingIdentifier: group, WFControlFlowMode: 1 });
  const ifEnd = (group: string) => add("is.workflow.actions.conditional", { GroupingIdentifier: group, WFControlFlowMode: 2 }, "If Result");

  const notify = (body: Dict) => add("is.workflow.actions.notification", { WFNotificationActionTitle: "日常記帳", WFNotificationActionBody: body, WFNotificationActionSound: true });
  const currentDate = (format: string) => add("is.workflow.actions.format.date", {
    WFDate: tokenString(actionOutput(add("is.workflow.actions.date", { WFDateActionMode: "Current Date" }, "Date"))),
    WFDateFormatStyle: "Custom", WFDateFormat: format,
  }, "Formatted Date");
  /** 把字典覆寫到待送檔，不詢問位置。 */
  const writePending = (items: Dict[]) => {
    const content = add("is.workflow.actions.dictionary", { WFItems: dictionaryFields(items) }, "Dictionary");
    add("is.workflow.actions.documentpicker.save", {
      WFInput: attachment(actionOutput(content)), WFAskWhereToSave: false, WFFileDestinationPath: tokenString(PENDING_FILE), WFSaveFileOverwrite: true,
    }, "Saved File");
  };
  /** 送出前先存待送檔：事件識別加上要送的欄位。 */
  const savePending = (fields: Fields) => writePending([
    textField(EVENT_KEY_FIELD, tokenString(namedVariable("事件識別"))),
    ...fields.map(([key, value]) => textField(key, tokenString(value))),
  ]);
  /** 清空待送檔：覆寫成沒有 eventKey 的內容。 */
  const clearPending = () => writePending([textField(CLEARED_FIELD, tokenString("1"))]);
  /**
   * 依回應決定待送檔去留：有 transaction（新增，或重送回原結果）或不會成功的錯誤（有 error.code、沒有 retryable）才清空；
   * retryable 或看不懂的回應（例如閘道逾時的 HTML）都保留。stopWhenKept：補送仍沒成功時停止，免得本次記帳覆寫待送檔。
   */
  const settle = (response: Output, stopWhenKept: boolean) => {
    const message = dictionaryValue(response, "message");
    const keep = (body: Dict) => {
      notify(body);
      if (stopWhenKept) add("is.workflow.actions.exit", {});
    };
    const done = stableUuid(`settle-done:${response.uuid}`);
    ifStart(done, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(dictionaryValue(response, "transaction")));
    clearPending();
    notify(tokenString(actionOutput(message)));
    ifOtherwise(done);
    const error = dictionaryValue(response, "error");
    const retry = stableUuid(`settle-retry:${response.uuid}`);
    ifStart(retry, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(dictionaryValue(error, "retryable")));
    keep(tokenString("沒有記下：", actionOutput(message), `。${KEPT_NOTICE}`));
    ifOtherwise(retry);
    const rejected = stableUuid(`settle-rejected:${response.uuid}`);
    ifStart(rejected, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(dictionaryValue(error, "code")));
    clearPending();
    notify(tokenString(actionOutput(message)));
    ifOtherwise(rejected);
    keep(tokenString(UNCONFIRMED_NOTICE));
    ifEnd(rejected);
    ifEnd(retry);
    ifEnd(done);
  };
  const sendTracked = (fields: Fields) => {
    savePending(fields);
    settle(postEntry(fields, namedVariable("事件識別")), false);
  };

  // 讀設定碼：`{網站網址}|{金鑰}`。
  const setupCode = add("is.workflow.actions.gettext", { WFTextActionText: tokenString(SETUP_CODE_PLACEHOLDER) }, "Text");
  const parts = add("is.workflow.actions.text.split", { text: attachment(actionOutput(setupCode)), WFTextSeparator: "Custom", WFTextCustomSeparator: "|" }, "Split Text");
  setVariable("網址", add("is.workflow.actions.getitemfromlist", { WFInput: attachment(actionOutput(parts)), WFItemSpecifier: "First Item" }, "Item from List"));
  setVariable("金鑰", add("is.workflow.actions.getitemfromlist", { WFInput: attachment(actionOutput(parts)), WFItemSpecifier: "Last Item" }, "Item from List"));

  // 本次執行的事件識別：sc-{到毫秒的時間}-{隨機數}。
  const stamp = currentDate("yyyyMMddHHmmssSSS");
  const random = add("is.workflow.actions.number.random", { WFRandomNumberMinimum: 0, WFRandomNumberMaximum: 999999 }, "Random Number");
  setVariable("事件識別", add("is.workflow.actions.gettext", { WFTextActionText: tokenString("sc-", actionOutput(stamp), "-", actionOutput(random)) }, "Text"));

  // 上次沒有確認送出的事件：待送檔的 eventKey 有值才算。檔案不存在或已清空時為空。
  const pendingFile = add("is.workflow.actions.documentpicker.open", {
    WFGetFilePath: tokenString(PENDING_FILE), WFFileErrorIfNotFound: false, WFShowFilePicker: false,
  }, "File");
  const pending = add("is.workflow.actions.detect.dictionary", { WFInput: attachment(actionOutput(pendingFile)) }, "Dictionary");
  const pendingKey = dictionaryValue(pending, EVENT_KEY_FIELD);

  // 有捷徑輸入時是 Apple Pay 刷卡自動化。kind 明確帶 expense、transactionDate 由捷徑帶當天，補送時內容才與原送一致。
  const source = stableUuid("apple-pay-or-manual");
  ifStart(source, { WFCondition: CONDITION_HAS_ANY_VALUE }, shortcutInput());
  setVariable("刷卡類型", add("is.workflow.actions.gettext", { WFTextActionText: tokenString("expense") }, "Text"));
  setVariable("刷卡日期", currentDate("yyyy-MM-dd"));
  const applePayFields: Fields = [
    ["kind", namedVariable("刷卡類型")],
    ["amount", shortcutInput(TRANSACTION_PROPERTIES.amount)],
    ["merchant", shortcutInput(TRANSACTION_PROPERTIES.merchant)],
    ["card", shortcutInput(TRANSACTION_PROPERTIES.card)],
    ["transactionDate", namedVariable("刷卡日期")],
  ];
  // 已有待送檔時不跳選單、不覆寫待送檔：提醒手動處理，這次刷卡照常送出但不留待送檔。
  const applePayPending = stableUuid("apple-pay-pending");
  ifStart(applePayPending, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(pendingKey));
  notify(tokenString(PENDING_WAIT_NOTICE));
  notify(tokenString(actionOutput(dictionaryValue(postEntry(applePayFields, namedVariable("事件識別")), "message"))));
  ifOtherwise(applePayPending);
  sendTracked(applePayFields);
  ifEnd(applePayPending);

  // 否則手動記帳：先處理待送檔，再問收支 → 金額 → 商家 → 品項 → 日期 → 大類 → 子類別 → 付款來源（只有支出）。
  ifOtherwise(source);
  const manualPending = stableUuid("manual-pending");
  ifStart(manualPending, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(pendingKey));
  const pendingMenu = stableUuid("pending-menu");
  add("is.workflow.actions.choosefrommenu", {
    GroupingIdentifier: pendingMenu,
    WFControlFlowMode: 0,
    WFMenuPrompt: tokenString(
      PENDING_PROMPT,
      actionOutput(dictionaryValue(pending, "amount")), " ",
      actionOutput(dictionaryValue(pending, "title")), " ",
      actionOutput(dictionaryValue(pending, "merchant")),
    ),
    WFMenuItems: [PENDING_CHOICES.resend, PENDING_CHOICES.discard],
  });
  add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: pendingMenu, WFControlFlowMode: 1, WFMenuItemTitle: PENDING_CHOICES.resend });
  const resendFields: Fields = RESEND_FIELDS.map((key) => [key, actionOutput(dictionaryValue(pending, key))]);
  settle(postEntry(resendFields, actionOutput(pendingKey)), true);
  add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: pendingMenu, WFControlFlowMode: 1, WFMenuItemTitle: PENDING_CHOICES.discard });
  clearPending();
  add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: pendingMenu, WFControlFlowMode: 2 });
  ifEnd(manualPending);

  const kindMenu = stableUuid("kind-menu");
  add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: kindMenu, WFControlFlowMode: 0, WFMenuPrompt: "支出或收入", WFMenuItems: KIND_CHOICES.map(([label]) => label) });
  for (const [label, kind] of KIND_CHOICES) {
    add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: kindMenu, WFControlFlowMode: 1, WFMenuItemTitle: label });
    setVariable("類型", add("is.workflow.actions.gettext", { WFTextActionText: tokenString(kind) }, "Text"));
  }
  add("is.workflow.actions.choosefrommenu", { GroupingIdentifier: kindMenu, WFControlFlowMode: 2 });
  setVariable("金額", ask("金額", "Number"));
  setVariable("商家", ask("商家（沒有可以留空）", "Text"));
  setVariable("項目", ask("品項", "Text"));
  const date = ask("日期", "Date");
  setVariable("日期", add("is.workflow.actions.format.date", {
    WFDate: tokenString(actionOutput(date)), WFDateFormatStyle: "Custom", WFDateFormat: "yyyy-MM-dd",
  }, "Formatted Date"));

  // 依收支取兩層分類選單：先選大類；大類有子類別時再選（第一個是大類本身），沒有就用大類。
  const options = add("is.workflow.actions.downloadurl", { WFURL: url(OPTIONS_PATH), WFHTTPMethod: "GET", ShowHeaders: true, WFHTTPHeaders: authorization() }, "Contents of URL");
  const menu = dictionaryValue(dictionaryValue(options, "categoryMenus"), namedVariable("類型"));
  setVariable("大類", chooseFromList(dictionaryValue(menu, "groups"), "大類"));
  const subcategories = dictionaryValue(dictionaryValue(menu, "subcategories"), namedVariable("大類"));
  const second = stableUuid("subcategory");
  ifStart(second, { WFCondition: CONDITION_HAS_ANY_VALUE }, actionOutput(subcategories));
  setVariable("分類", chooseFromList(subcategories, "子類別"));
  ifOtherwise(second);
  setVariableFrom("分類", namedVariable("大類"));
  ifEnd(second);

  // 只有支出問付款來源（哪張卡或哪個帳戶）；付款方式由伺服器依來源類型帶入。收入不記付款。
  const payment = stableUuid("payment");
  ifStart(payment, { WFCondition: CONDITION_IS, WFConditionalActionString: "expense" }, namedVariable("類型"));
  setVariable("付款來源", chooseFromList(dictionaryValue(options, "paymentSources"), "付款來源（哪張卡或帳戶）"));
  ifEnd(payment);

  sendTracked([
    ["kind", namedVariable("類型")],
    ["amount", namedVariable("金額")],
    ["title", namedVariable("項目")],
    ["merchant", namedVariable("商家")],
    ["transactionDate", namedVariable("日期")],
    ["category", namedVariable("分類")],
    ["paymentSource", namedVariable("付款來源")],
  ]);
  ifEnd(source);

  return {
    WFWorkflowClientVersion: "2302.0.4",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4292093695, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowImportQuestions: [{ ActionIndex: 0, Category: "Parameter", DefaultValue: SETUP_CODE_PLACEHOLDER, ParameterKey: "WFTextActionText", Text: SETUP_QUESTION }],
    WFWorkflowInputContentItemClasses: [
      "WFAppContentItem", "WFAppStoreAppContentItem", "WFArticleContentItem", "WFContactContentItem", "WFDateContentItem",
      "WFEmailAddressContentItem", "WFFolderContentItem", "WFGenericFileContentItem", "WFImageContentItem", "WFiTunesProductContentItem",
      "WFLocationContentItem", "WFDCMapsLinkContentItem", "WFAVAssetContentItem", "WFPDFContentItem", "WFPhoneNumberContentItem",
      "WFRichTextContentItem", "WFSafariWebPageContentItem", "WFStringContentItem", "WFURLContentItem",
    ],
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTypes: [],
    WFQuickActionSurfaces: [],
    WFWorkflowActions: actions,
  };
}
