import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildLedgerShortcut,
  CLEARED_FIELD,
  ENTRIES_PATH,
  EVENT_KEY_FIELD,
  KEPT_NOTICE,
  KIND_CHOICES,
  OPTIONS_PATH,
  PENDING_CHOICES,
  PENDING_FILE,
  PENDING_WAIT_NOTICE,
  RESEND_FIELDS,
  UNCONFIRMED_NOTICE,
  SETUP_CODE_PLACEHOLDER,
  tokenString,
} from "../../scripts/shortcut/ledger-shortcut";
import { toPlistXml, type PlistValue } from "../../scripts/shortcut/plist";

type Dict = { [key: string]: PlistValue };
type Action = { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: Dict };

const shortcut = buildLedgerShortcut();
const actions = shortcut.WFWorkflowActions as Action[];
const params = (action: Action) => action.WFWorkflowActionParameters;

/** 走訪參數，找出所有變數參照（具名變數、動作輸出、捷徑輸入）。 */
function references(value: PlistValue, found: Dict[] = []): Dict[] {
  if (Array.isArray(value)) value.forEach((item) => references(item, found));
  else if (value && typeof value === "object") {
    if (typeof value.Type === "string" && ["Variable", "ActionOutput", "ExtensionInput"].includes(value.Type) && !("Variable" in value)) found.push(value);
    Object.values(value).forEach((item) => references(item, found));
  }
  return found;
}

/** JSON 要求本文的欄位名稱。 */
const jsonKeys = (action: Action) => ((params(action).WFJSONValues as Dict).Value as Dict).WFDictionaryFieldValueItems as Dict[];
const keyText = (item: Dict) => ((item.WFKey as Dict).Value as Dict).string;
const urlRequests = actions.filter((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.downloadurl");
/** 記帳請求依序為：Apple Pay（已有待送檔、不追蹤）、Apple Pay（追蹤）、補送、手動。 */
const posts = () => urlRequests.filter((action) => params(action).WFHTTPMethod === "POST");
const attachmentsOf = (item: Dict) => ((item.WFValue as Dict).Value as Dict).attachmentsByRange as Dict;

describe("日常記帳捷徑檔", () => {
  it("匯入時請使用者貼上設定碼，檔案本身不帶任何設定碼", () => {
    const [question] = shortcut.WFWorkflowImportQuestions as Dict[];
    expect(question).toMatchObject({ ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", DefaultValue: SETUP_CODE_PLACEHOLDER });
    expect(actions[0].WFWorkflowActionIdentifier).toBe("is.workflow.actions.gettext");
    expect(toPlistXml(shortcut)).not.toMatch(/lsk_/);
  });

  it("每個變數都在設定之後才使用，每個動作輸出都指向前面的動作", () => {
    const set = new Set<string>();
    const earlierUuids = new Set<string>();
    for (const action of actions) {
      for (const reference of references(params(action))) {
        if (reference.Type === "Variable") expect(set, `變數「${reference.VariableName}」還沒設定就使用`).toContain(reference.VariableName);
        if (reference.Type === "ActionOutput") expect(earlierUuids).toContain(reference.OutputUUID);
      }
      if (action.WFWorkflowActionIdentifier === "is.workflow.actions.setvariable") set.add(params(action).WFVariableName as string);
      if (typeof params(action).UUID === "string") earlierUuids.add(params(action).UUID as string);
    }
  });

  it("如果與選單的區塊都正確開始、分支、結束，而且巢狀不交錯", () => {
    const stack: string[] = [];
    const modes = new Map<string, number[]>();
    for (const action of actions) {
      if (!["is.workflow.actions.conditional", "is.workflow.actions.choosefrommenu"].includes(action.WFWorkflowActionIdentifier)) continue;
      const group = params(action).GroupingIdentifier as string;
      const mode = params(action).WFControlFlowMode as number;
      modes.set(group, [...(modes.get(group) ?? []), mode]);
      if (mode === 0) stack.push(group);
      else expect(stack.at(-1), "分支或結束必須屬於最內層的區塊").toBe(group);
      if (mode === 2) stack.pop();
    }
    expect(stack).toEqual([]);
    for (const sequence of modes.values()) {
      expect(sequence[0]).toBe(0);
      expect(sequence.at(-1)).toBe(2);
      expect(sequence.slice(1, -1).every((mode) => mode === 1)).toBe(true);
    }
  });

  it("手動記帳先選支出或收入，送出合約定義的 kind", () => {
    const schema = readFileSync("specs/truth/contracts/components/schemas/捷徑.yaml", "utf8");
    const request = schema.slice(schema.indexOf("ShortcutEntryRequest:"), schema.indexOf("ShortcutEntryResult:"));
    const menu = actions.find((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.choosefrommenu" && params(action).WFMenuPrompt === "支出或收入");
    expect(params(menu!).WFMenuItems).toEqual(KIND_CHOICES.map(([label]) => label));
    for (const [, kind] of KIND_CHOICES) expect(request).toContain(`        - ${kind}`);
  });

  it("手動記帳依序問金額、商家、品項、日期，最後讓支出選付款來源", () => {
    const prompts = actions.flatMap((action) => {
      const p = params(action);
      if (action.WFWorkflowActionIdentifier === "is.workflow.actions.ask") return [p.WFAskActionPrompt as string];
      if (action.WFWorkflowActionIdentifier === "is.workflow.actions.choosefromlist") return [p.WFChooseFromListActionPrompt as string];
      return [];
    });
    expect(prompts).toEqual(["金額", "商家（沒有可以留空）", "品項", "日期", "大類", "子類別", "付款來源（哪張卡或帳戶）"]);
  });

  it("手動日期與 Apple Pay 刷卡日期都以 yyyy-MM-dd 送出", () => {
    const formats = actions.filter((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.format.date").map((action) => params(action).WFDateFormat);
    expect(formats).toEqual(["yyyyMMddHHmmssSSS", "yyyy-MM-dd", "yyyy-MM-dd"]);
  });

  it("只呼叫捷徑端點，且都帶設定碼金鑰", () => {
    const contract = readFileSync("specs/truth/contracts/openapi.yaml", "utf8");
    expect(contract).toContain("url: /api/v1");
    for (const path of [ENTRIES_PATH, OPTIONS_PATH]) expect(contract).toContain(`  ${path.replace("/api/v1", "")}:`);

    expect(urlRequests).toHaveLength(5);
    for (const request of urlRequests) {
      const url = (params(request).WFURL as Dict).Value as Dict;
      expect([`￼${ENTRIES_PATH}`, `￼${OPTIONS_PATH}`]).toContain(url.string);
      const [header] = ((params(request).WFHTTPHeaders as Dict).Value as Dict).WFDictionaryFieldValueItems as Dict[];
      expect(keyText(header)).toBe("Authorization");
      expect(((header.WFValue as Dict).Value as Dict).string).toBe("Bearer ￼");
    }
  });

  it("送出的欄位都是合約 ShortcutEntryRequest 的欄位", () => {
    const schema = readFileSync("specs/truth/contracts/components/schemas/捷徑.yaml", "utf8");
    const request = schema.slice(schema.indexOf("ShortcutEntryRequest:"), schema.indexOf("ShortcutEntryResult:"));
    const posts = urlRequests.filter((action) => params(action).WFHTTPMethod === "POST");
    const applePay = ["kind", "amount", "merchant", "card", "transactionDate"];
    expect(posts.map((post) => jsonKeys(post).map(keyText))).toEqual([
      applePay,
      applePay,
      [...RESEND_FIELDS],
      ["kind", "amount", "title", "merchant", "transactionDate", "category", "paymentSource"],
    ]);
    for (const key of posts.flatMap((post) => jsonKeys(post).map(keyText))) expect(request).toContain(`\n    ${key}:`);
  });

  it("Apple Pay 分支讀捷徑輸入的金額、商家、卡片", () => {
    for (const applePay of posts().slice(0, 2)) {
      const properties = jsonKeys(applePay).filter((item) => ["amount", "merchant", "card"].includes(keyText(item) as string)).map((item) => {
        const [value] = Object.values(attachmentsOf(item)) as Dict[];
        return [value.Type, ((value.Aggrandizements as Dict[])[0]).PropertyName];
      });
      expect(properties).toEqual([["ExtensionInput", "Amount"], ["ExtensionInput", "Merchant"], ["ExtensionInput", "Card or Pass"]]);
    }
  });
});

describe("防重複記帳", () => {
  const indexOf = (action: Action) => actions.indexOf(action);
  const byId = (identifier: string) => actions.filter((action) => action.WFWorkflowActionIdentifier === identifier);
  const [applePayUntracked, applePayTracked, resend, manual] = posts();
  const headerItems = (action: Action) => ((params(action).WFHTTPHeaders as Dict).Value as Dict).WFDictionaryFieldValueItems as Dict[];
  const eventKeyHeader = (action: Action) => headerItems(action).find((item) => keyText(item) === "Idempotency-Key");
  const singleAttachment = (item: Dict) => {
    const values = Object.values(attachmentsOf(item)) as Dict[];
    expect(values).toHaveLength(1);
    return values[0];
  };
  const outputOf = (uuid: unknown) => actions.find((action) => params(action).UUID === uuid)!;
  const inputOf = (action: Action) => outputOf(((params(action).WFInput as Dict).Value as Dict).OutputUUID);
  const dictionaryItems = (dictionary: Action) => ((params(dictionary).WFItems as Dict).Value as Dict).WFDictionaryFieldValueItems as Dict[];
  const saves = byId("is.workflow.actions.documentpicker.save");
  const isClear = (save: Action) => dictionaryItems(inputOf(save)).map(keyText).join() === CLEARED_FIELD;
  const pendingSaves = saves.filter((save) => !isClear(save));
  const clears = saves.filter(isClear);
  /** 判斷有沒有待送的依據：待送檔轉成字典後的 eventKey。 */
  const pendingKey = () => {
    const [open] = byId("is.workflow.actions.documentpicker.open");
    return actions.find((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.getvalueforkey"
      && params(action).WFDictionaryKey === EVENT_KEY_FIELD
      && params(inputOf(action)).UUID !== undefined
      && inputOf(action).WFWorkflowActionIdentifier === "is.workflow.actions.detect.dictionary"
      && params(inputOf(inputOf(action))).UUID === params(open).UUID)!;
  };
  const conditionsOn = (action: Action) => actions.filter((candidate) => candidate.WFWorkflowActionIdentifier === "is.workflow.actions.conditional"
    && params(candidate).WFControlFlowMode === 0
    && (((params(candidate).WFInput as Dict).Variable as Dict).Value as Dict | undefined)?.OutputUUID === params(action).UUID);

  it("每次執行產生 sc-{時間}-{隨機數} 識別", () => {
    const setKey = actions.find((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.setvariable" && params(action).WFVariableName === "事件識別")!;
    const source = outputOf(((params(setKey).WFInput as Dict).Value as Dict).OutputUUID);
    const token = (params(source).WFTextActionText as Dict).Value as Dict;
    expect(token.string).toBe("sc-￼-￼");
    const [stamp, random] = (Object.values(token.attachmentsByRange as Dict) as Dict[]).map((value) => outputOf(value.OutputUUID));
    expect(params(stamp)).toMatchObject({ WFDateFormat: "yyyyMMddHHmmssSSS" });
    expect(random.WFWorkflowActionIdentifier).toBe("is.workflow.actions.number.random");
  });

  it("每個記帳請求都帶 Idempotency-Key；讀選單不帶", () => {
    for (const post of [applePayUntracked, applePayTracked, manual]) {
      expect(singleAttachment(eventKeyHeader(post)!)).toEqual({ Type: "Variable", VariableName: "事件識別" });
    }
    const resendKey = outputOf(singleAttachment(eventKeyHeader(resend)!).OutputUUID);
    expect(params(resendKey).WFDictionaryKey).toBe(EVENT_KEY_FIELD);
    const options = urlRequests.find((action) => params(action).WFHTTPMethod === "GET")!;
    expect(eventKeyHeader(options)).toBeUndefined();
  });

  it("追蹤的請求送出前先存待送檔，內容是識別加上同樣的欄位", () => {
    expect(pendingSaves).toHaveLength(2);
    for (const [save, post] of [[pendingSaves[0], applePayTracked], [pendingSaves[1], manual]] as const) {
      expect(params(save)).toMatchObject({ WFAskWhereToSave: false, WFSaveFileOverwrite: true, WFFileDestinationPath: tokenString(PENDING_FILE) });
      expect(indexOf(save)).toBeLessThan(indexOf(post));
      const items = dictionaryItems(inputOf(save));
      expect(items.map(keyText)).toEqual([EVENT_KEY_FIELD, ...jsonKeys(post).map(keyText)]);
      expect(items.slice(1).map((item) => item.WFValue)).toEqual(jsonKeys(post).map((item) => item.WFValue));
    }
  });

  it("開頭讀待送檔，找不到時不報錯、不跳檔案選擇", () => {
    const [open] = byId("is.workflow.actions.documentpicker.open");
    expect(params(open)).toMatchObject({ WFGetFilePath: tokenString(PENDING_FILE), WFFileErrorIfNotFound: false, WFShowFilePicker: false });
    expect(indexOf(open)).toBeLessThan(indexOf(applePayUntracked));
  });

  it("有沒有待送只看待送檔的 eventKey，Apple Pay 與手動兩條路都是", () => {
    const key = pendingKey();
    expect(key).toBeDefined();
    expect(conditionsOn(key)).toHaveLength(2);
    expect(conditionsOn(byId("is.workflow.actions.documentpicker.open")[0])).toHaveLength(0);
  });

  it("手動執行有待送檔時先問補送或捨棄，補送讀回待送檔的欄位", () => {
    const menu = actions.find((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.choosefrommenu" && params(action).WFControlFlowMode === 0)!;
    expect(params(menu).WFMenuItems).toEqual([PENDING_CHOICES.resend, PENDING_CHOICES.discard]);
    expect(indexOf(menu)).toBeLessThan(indexOf(resend));
    for (const item of jsonKeys(resend)) {
      expect(params(outputOf(singleAttachment(item).OutputUUID)).WFDictionaryKey).toBe(keyText(item));
    }
    const kindMenu = actions.find((action) => action.WFWorkflowActionIdentifier === "is.workflow.actions.choosefrommenu" && params(action).WFMenuPrompt === "支出或收入")!;
    expect(indexOf(resend)).toBeLessThan(indexOf(kindMenu));
  });

  it("不用刪除檔案：iOS 每次刪檔都會詢問，Apple Pay 自動化會被卡住", () => {
    expect(byId("is.workflow.actions.file.delete")).toHaveLength(0);
  });

  it("清空是覆寫成沒有 eventKey 的內容，不詢問位置", () => {
    for (const clear of clears) {
      expect(params(clear)).toMatchObject({ WFAskWhereToSave: false, WFSaveFileOverwrite: true, WFFileDestinationPath: tokenString(PENDING_FILE) });
      expect(dictionaryItems(inputOf(clear)).map(keyText)).not.toContain(EVENT_KEY_FIELD);
    }
  });

  it("只在確定伺服器處理過才清空待送檔；可重試或看不懂的回應保留，補送沒成功就停止", () => {
    // 追蹤的請求（Apple Pay、補送、手動）各有兩處清空（成功、不會成功的錯誤），捨棄一處。
    expect(clears).toHaveLength(7);
    // 補送那一段的保留分支會停止捷徑：可重試與看不懂的回應各一次。
    const exits = byId("is.workflow.actions.exit");
    expect(exits).toHaveLength(2);
    for (const exit of exits) {
      expect(indexOf(exit)).toBeGreaterThan(indexOf(resend));
      expect(indexOf(exit)).toBeLessThan(indexOf(manual));
    }
    const bodies = byId("is.workflow.actions.notification").map((action) => ((params(action).WFNotificationActionBody as Dict).Value as Dict).string);
    expect(bodies.filter((body) => body === UNCONFIRMED_NOTICE)).toHaveLength(3);
    expect(bodies.filter((body) => body === `沒有記下：￼。${KEPT_NOTICE}`)).toHaveLength(3);
    expect(bodies).toContain(PENDING_WAIT_NOTICE);
  });

  it("Apple Pay 遇到待送檔不跳選單、不覆寫待送檔", () => {
    const [firstSave] = saves;
    const menus = byId("is.workflow.actions.choosefrommenu");
    expect(indexOf(applePayUntracked)).toBeLessThan(indexOf(firstSave));
    expect(menus.every((menu) => indexOf(menu) > indexOf(applePayTracked))).toBe(true);
    const [branch] = conditionsOn(pendingKey());
    expect(indexOf(branch)).toBeLessThan(indexOf(applePayUntracked));
  });

  it("每次產生的內容都一樣", () => {
    expect(toPlistXml(buildLedgerShortcut())).toBe(toPlistXml(shortcut));
  });
});

describe("文字中夾變數", () => {
  it("變數位置放 U+FFFC，範圍以 UTF-16 位置標出", () => {
    const token = tokenString("Bearer ", { Type: "Variable", VariableName: "金鑰" }, "/路徑");
    const value = token.Value as Dict;
    expect(value.string).toBe("Bearer ￼/路徑");
    expect(Object.keys(value.attachmentsByRange as Dict)).toEqual(["{7, 1}"]);
  });
});

describe("plist 序列化", () => {
  it("跳脫 XML 特殊字元，空容器寫成自閉合標籤", () => {
    const xml = toPlistXml({ "a&b": "<x>", list: [], nested: {}, yes: true, count: 3 });
    expect(xml).toContain("<key>a&amp;b</key>");
    expect(xml).toContain("<string>&lt;x&gt;</string>");
    expect(xml).toContain("<array/>");
    expect(xml).toContain("<dict/>");
    expect(xml).toContain("<true/>");
    expect(xml).toContain("<integer>3</integer>");
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("拒絕非整數", () => {
    expect(() => toPlistXml({ value: 1.5 })).toThrow();
  });
});
