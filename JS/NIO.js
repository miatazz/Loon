/*
@Name：蔚来签到与惊喜商城（Loon 多账号版）
@Author：TG@ZenMoFiShi（原 QX 脚本），Loon 适配，多账号改造
@Notice：本脚本仅供个人学习与自用，版权归原作者所有；如有侵权，请联系删除，将立即删除相关文件，必要时删库。
@MultiAccount：依次切换账号打开蔚来 App 福利中心抓取，按账号标识分别保存多个账号，互不覆盖；旧版单账号凭据会自动迁移且不会反复加回，重复条目会自动合并保留最新。定时依次执行全部账号；某条目签到时明确登录失效且有其他账号成功时，会自动清理该失效条目。若凭据中无法解析账号标识，则按凭据哈希去重，需留意通知中的账号数量。

[Script]
http-request ^https:\/\/gateway-front-external\.nio\.com\/moat\/2001244\/n\/c\/csd-config\/config script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/NIO.js,tag=蔚来获取凭据,requires-body=false,timeout=10,enable=true
http-request ^https:\/\/app\.nio\.com\/n\/c\/award\/v2\/checkin script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/NIO.js,tag=蔚来获取凭据,requires-body=false,timeout=10,enable=true
cron "40 8 * * *" script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/NIO.js,tag=蔚来签到与惊喜商城,timeout=600,enable=true

[MitM]
hostname = app.nio.com, gateway-front-external.nio.com
*/

const NIO_NAME = "蔚来签到与惊喜商城";
const NIO_AUTH = "nio_authorization";
const NIO_UA = "nio_user_agent";
const NIO_MULTI = "nio_accounts_multi";
const NIO_LEGACY_MIGRATED = "nio_legacy_migrated_hash";
const NIO_BASE = "https://gateway-front-external.nio.com/moat/2001244";
const NIO_DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 NIOAppCN/6.11.1";

function nioHeader(headers, name) {
const key = Object.keys(headers || {}).find(k => k.toLowerCase() === name.toLowerCase());
return key? headers[key]: "";
}

function nioJson(text) {
try { return JSON.parse(text || "{}");} catch (_) { return {};}
}

function nioDate() {
return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function nioOk(json) {
return json && (json.result_code === "success" || json.resultCode === "0000");
}

function nioRawDetail(json, status) {
json = json || {};
const parts = [];
if (json.result_code!== undefined && json.result_code!== null && json.result_code!== "") parts.push("result_code=" + json.result_code);
if (json.resultCode!== undefined && json.resultCode!== null && json.resultCode!== "") parts.push("resultCode=" + json.resultCode);
const msg = json.message || json.resultDesc || json.resultMsg || "";
if (msg) parts.push("message=" + msg);
if (status) parts.push("HTTP " + status);
return parts.length? "（原始 " + parts.join("，") + "）": "";
}

function nioIsAuthFailure(json, status) {
json = json || {};
const text = [json.result_code, json.resultCode, json.message, json.resultDesc, json.resultMsg].filter(v => v!== undefined && v!== null).join(" ");
return status === 401 || status === 403 || /unauthor|invalid.*token|token.*invalid|auth.*fail|login|not.*logged|登录|未登录|失效|过期|重新登录/i.test(text);
}

function nioError(json, status) {
json = json || {};
const detail = nioRawDetail(json, status);
if (nioIsAuthFailure(json, status)) {
return "登录凭据已失效，请重新打开蔚来福利中心" + detail;
}
const msg = json.message || json.resultDesc || json.resultMsg || String(json.result_code || json.resultCode || status || "unknown");
return msg + detail;
}

function nioStageError(stage, label, json, status) {
const e = new Error(label + nioError(json, status));
e.nioStage = stage;
e.nioAuthFailure = nioIsAuthFailure(json, status);
return e;
}

/* ---------- 多账号存储 ---------- */

function nioHash(text) {
let h1 = 0x811c9dc5;
let h2 = 5381;
const s = String(text || "");
for (let i = 0; i < s.length; i++) {
const c = s.charCodeAt(i);
h1 ^= c;
h1 = Math.imul(h1, 0x01000193) >>> 0;
h2 = ((h2 << 5) + h2 + c) >>> 0;
}
return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function nioB64UrlDecode(segment) {
let s = String(segment || "").replace(/-/g, "+").replace(/_/g, "/");
while (s.length % 4) s += "=";
const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
let out = "";
let buffer = 0;
let bits = 0;
for (let i = 0; i < s.length; i++) {
const ch = s[i];
if (ch === "=") break;
const val = chars.indexOf(ch);
if (val < 0) return "";
buffer = (buffer << 6) | val;
bits += 6;
if (bits >= 8) {
bits -= 8;
out += String.fromCharCode((buffer >> bits) & 0xff);
}
}
try { return decodeURIComponent(escape(out));} catch (_) { return out;}
}

const NIO_ID_FIELDS_STRONG = ["userId", "user_id", "accountId", "account_id", "uid", "memberId", "member_id", "openId", "open_id", "unionId", "union_id", "customerId", "customer_id", "personId", "person_id", "loginId", "login_id", "nioId", "nio_id", "accountNo", "account_no", "userNo", "user_no"];
const NIO_ID_FIELDS_WEAK = ["sub", "id"];

function nioParseNested(value) {
// 嵌套 JSON 字符串（可能被 URL 编码）也递归解析
if (typeof value!== "string") return null;
let s = value.trim();
if (!s) return null;
if (s[0]!== "{" && s[0]!== "[") {
try {
const decoded = decodeURIComponent(s).trim();
if (decoded[0] === "{" || decoded[0] === "[") s = decoded;
else return null;
} catch (_) { return null; }
}
try {
const parsed = JSON.parse(s);
return (parsed && typeof parsed === "object")? parsed: null;
} catch (_) { return null; }
}

function nioFindAccountId(obj, fields, depth) {
if (depth > 6 || obj === null || obj === undefined) return "";
if (typeof obj === "string") {
const nested = nioParseNested(obj);
return nested? nioFindAccountId(nested, fields, depth + 1): "";
}
if (typeof obj!== "object") return "";
if (Array.isArray(obj)) {
for (const item of obj) {
const found = nioFindAccountId(item, fields, depth + 1);
if (found) return found;
}
return "";
}
for (const f of fields) {
const v = obj[f];
if (v === undefined || v === null) continue;
if (typeof v === "object") {
const found = nioFindAccountId(v, fields, depth + 1);
if (found) return found;
continue;
}
const s = String(v).trim();
if (!s) continue;
// 字段值本身是嵌套 JSON 时，先进去找真正的账号标识
const nested = nioParseNested(s);
if (nested) {
const found = nioFindAccountId(nested, fields, depth + 1);
if (found) return found;
continue;
}
return s;
}
for (const k of Object.keys(obj)) {
const found = nioFindAccountId(obj[k], fields, depth + 1);
if (found) return found;
}
return "";
}

function nioAccountKey(auth) {
const token = String(auth || "").replace(/^Bearer\s+/i, "").trim();
const parts = token.split(".");
if (parts.length === 3) {
const payloadText = nioB64UrlDecode(parts[1]);
if (payloadText) {
const payload = nioJson(payloadText);
// 先在整个 payload（含嵌套 JSON 字符串）里找强标识字段，再退到 sub/id
let id = nioFindAccountId(payload, NIO_ID_FIELDS_STRONG, 0);
if (!id) id = nioFindAccountId(payload, NIO_ID_FIELDS_WEAK, 0);
if (id) return "id:" + id;
}
}
return "hash:" + nioHash(token);
}

function nioSaveAccounts(accounts) {
$persistentStore.write(JSON.stringify(accounts), NIO_MULTI);
}

function nioLoadAccounts() {
let raw = [];
try {
const parsed = JSON.parse($persistentStore.read(NIO_MULTI) || "[]");
if (Array.isArray(parsed)) {
raw = parsed.filter(a => a && a.authorization).map(a => ({
authorization: String(a.authorization),
user_agent: String(a.user_agent || ""),
accountKey: String(a.accountKey || ""),
ts: Number(a.ts) || 0
}));
}
} catch (_) {
raw = [];
}
// 用当前解析器重算 accountKey，合并同 key 重复条目（保留 ts 最新一条）
let dirty = false;
const merged = [];
const indexByKey = {};
for (const entry of raw) {
const key = nioAccountKey(entry.authorization);
if (key!== entry.accountKey) dirty = true;
entry.accountKey = key;
if (Object.prototype.hasOwnProperty.call(indexByKey, key)) {
dirty = true;
const idx = indexByKey[key];
if (entry.ts >= merged[idx].ts) merged[idx] = entry;
} else {
indexByKey[key] = merged.length;
merged.push(entry);
}
}
let accounts = merged;
// 兼容迁移旧版单账号：用已迁移哈希标记，同一旧凭据只迁移一次，
// 已合并/已清理的旧凭据不会被反复加回；抓取新凭据后旧键变化会重新走一遍判断
const legacyAuth = $persistentStore.read(NIO_AUTH) || "";
if (legacyAuth) {
const legacyHash = nioHash(legacyAuth);
if (($persistentStore.read(NIO_LEGACY_MIGRATED) || "")!== legacyHash) {
const legacyKey = nioAccountKey(legacyAuth);
if (!accounts.some(a => a.accountKey === legacyKey || a.authorization === legacyAuth)) {
accounts.push({
authorization: legacyAuth,
user_agent: $persistentStore.read(NIO_UA) || "",
accountKey: legacyKey,
ts: Date.now()
});
dirty = true;
}
try { $persistentStore.write(legacyHash, NIO_LEGACY_MIGRATED);} catch (_) {}
}
}
if (dirty) {
try { nioSaveAccounts(accounts);} catch (_) {}
}
return accounts;
}

/* ---------- 接口请求 ---------- */

async function nioFetch(path, method, body, auth, ua, form) {
const headers = {
Accept: "application/json, text/plain, */*",
Authorization: auth,
"User-Agent": ua,
"Accept-Language": "zh-CN,zh-Hans;q=0.9",
Origin: "null"
};
let payload;
if (body!== undefined) {
if (form) {
headers["Content-Type"] = "application/x-www-form-urlencoded";
payload = Object.keys(body).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(body[k])).join("&");
} else {
headers["Content-Type"] = "application/json";
payload = JSON.stringify(body);
}
}
const response = await new Promise((resolve, reject) => {
const request = { url: NIO_BASE + path, headers, body: payload, timeout: 30000};
const callback = (error, resp, data) => error? reject(new Error(String(error))): resolve({ statusCode: resp && resp.status, body: data});
if ((method || "GET").toUpperCase() === "GET") $httpClient.get(request, callback);
else $httpClient.post(request, callback);
});
const json = nioJson(response.body);
console.log(NIO_NAME + " " + path.split("?")[0] + " HTTP " + response.statusCode + (nioOk(json)? "": " " + nioRawDetail(json, response.statusCode)));
if (response.statusCode < 200 || response.statusCode >= 300) {
const e = new Error(nioError(json, response.statusCode));
e.nioJson = json;
e.nioStatus = response.statusCode;
e.nioAuthFailure = nioIsAuthFailure(json, response.statusCode);
throw e;
}
return json;
}

async function nioCall(stage, label, fn) {
try {
return await fn();
} catch (e) {
if (e && e.nioStage) throw e;
const err = new Error(label + String((e && e.message) || e));
err.nioStage = stage;
err.nioAuthFailure = !!(e && e.nioAuthFailure);
throw err;
}
}

async function nioRunAccount(auth, ua) {
const config = await nioCall("config", "获取签到配置失败：", () => nioFetch("/n/c/csd-config/config?key=nio-community-h5.nio-community-h5.new-checkin-activity&biz_code=nio-h5-cn", "GET", undefined, auth, ua));
if (!nioOk(config)) throw nioStageError("config", "获取签到配置失败：", config);
const configData = typeof config.data === "string"? nioJson(config.data): (config.data || {});
const mocId = configData.common && configData.common.moc_id;
if (!mocId) throw new Error("未获取到签到活动 ID");

const sign = await nioCall("checkin", "每日签到失败：", () => nioFetch("/n/c/award/v2/checkin", "POST", { event: "checkin"}, auth, ua));
if (!nioOk(sign)) throw nioStageError("checkin", "每日签到失败：", sign);
const signData = sign.data || {};
const lines = ["每日签到：" + (signData.checked_in? "成功": "已签到")];
if (signData.continuous_checkin_days!== undefined) lines.push("连续签到 " + signData.continuous_checkin_days + " 天，累计 " + (signData.accumulate_days || 0) + " 天");

const recommend = await nioCall("recommend", "惊喜商城商品获取失败：", () => nioFetch("/n/a/csd-page/recommendation/detail/area", "POST", {
area_code: "common_surprise_mall_recommend",
num: 4,
public_features: {}
}, auth, ua));
if (!nioOk(recommend)) throw nioStageError("recommend", "惊喜商城商品获取失败：", recommend);
const feeds = recommend.data && Array.isArray(recommend.data.feed_list)? recommend.data.feed_list: [];
const firstFeed = feeds.length && feeds[0] && typeof feeds[0] === "object"? feeds[0]: {};
const firstDetail = firstFeed.feed_detail && typeof firstFeed.feed_detail === "object"? firstFeed.feed_detail: {};
console.log(NIO_NAME + " 惊喜商城推荐 result_code=" + String(recommend.result_code || recommend.resultCode || "unknown") + " feed_list=" + feeds.length + " 首项字段=" + Object.keys(firstFeed).join(",") + " feed_detail字段=" + Object.keys(firstDetail).join(","));
let product = null;
for (const item of feeds) {
if (!item || typeof item !== "object") continue;
const detail = item.feed_detail && typeof item.feed_detail === "object"? item.feed_detail: {};
const merged = Object.assign({}, item, detail);
const resourceId = merged.spu_code || merged.spuCode || merged.product_code || merged.resource_id || merged.id;
if (resourceId !== undefined && resourceId !== null && String(resourceId).trim() !== "") {
product = { resource_id: String(resourceId), name: String(merged.product_name || merged.name || merged.title || resourceId) };
break;
}
}
if (!product) {
lines.push("惊喜商城：暂无可浏览商品，已跳过");
} else {
const now = Math.floor(Date.now() / 1000);
const view = await nioCall("mall_view", "商城浏览任务失败：", () => nioFetch("/c/award_cn/checkin", "POST", {
event: "life_view",
report_time: String(now),
resource_id: product.resource_id
}, auth, ua, true));
if (!nioOk(view) ||!view.data || view.data.checked_in!== true) throw nioStageError("mall_view", "商城浏览任务失败：", view);
const stats = view.data.stats || {};
lines.push("惊喜商城：浏览成功（" + product.name + "）");
if (stats.continuous_days!== undefined) lines.push("商城任务：连续 " + stats.continuous_days + " 天，累计 " + (stats.accumulate_days || 0) + " 天");
}

try {
await nioFetch("/n/a/gameplay/v1/moc/checkin_activity/card/ack", "POST", { date_str: nioDate()}, auth, ua);
} catch (e) {
console.log(NIO_NAME + " 日签卡确认跳过：" + (e.message || e));
}

return lines;
}

/* ---------- 入口 ---------- */

if (typeof $request!== "undefined") {
try {
const auth = nioHeader($request.headers, "Authorization");
const ua = nioHeader($request.headers, "User-Agent");
if (auth) {
const accounts = nioLoadAccounts();
const key = nioAccountKey(auth);
const idx = accounts.findIndex(a => a.accountKey === key);
const isNew = idx < 0;
const changed = isNew || accounts[idx].authorization!== auth;
const entry = {
authorization: auth,
user_agent: ua || (isNew? "": accounts[idx].user_agent),
accountKey: key,
ts: Date.now()
};
if (isNew) accounts.push(entry);
else accounts[idx] = entry;
nioSaveAccounts(accounts);
// 同步旧键，兼容回退旧版插件
$persistentStore.write(auth, NIO_AUTH);
if (ua) $persistentStore.write(ua, NIO_UA);
if (changed) {
const pos = (isNew? accounts.length: idx + 1) + "/" + accounts.length;
let body = "已保存账号 " + pos + " 的凭据，共 " + accounts.length + " 个账号，定时将依次执行";
if (key.indexOf("hash:") === 0) {
body += "\n提示：凭据中未解析到账号标识，按凭据哈希去重；若该账号凭据刷新，可能新增一条旧条目，请留意账号数量";
}
$notification.post(NIO_NAME, "凭据获取成功（多账号）", body);
}
}
} catch (e) {
console.log(NIO_NAME + " 凭据保存失败：" + (e.message || e));
}
$done({});
} else {
(async () => {
const accounts = nioLoadAccounts();
if (!accounts.length) {
$notification.post(NIO_NAME, "缺少登录凭据", "请打开蔚来 App 福利中心，等待凭据获取通知；多账号请依次切换账号抓取");
return;
}
const results = [];
let success = 0;
const staleIndexes = [];
for (let i = 0; i < accounts.length; i++) {
const account = accounts[i];
const label = "[账号 " + (i + 1) + "/" + accounts.length + "] ";
try {
const lines = await nioRunAccount(account.authorization, account.user_agent || NIO_DEFAULT_UA);
success++;
results.push(label + "成功\n" + lines.join("\n"));
} catch (e) {
console.log(NIO_NAME + " 账号 " + (i + 1) + " 执行失败：" + (e.message || e));
// 仅签到阶段明确登录失效才标记待清理；商城等后续阶段失效不自动删除
if (e && e.nioStage === "checkin" && e.nioAuthFailure) staleIndexes.push(i);
results.push(label + "失败：" + String(e.message || e));
}
}
let cleanupNote = "";
if (staleIndexes.length && success > 0) {
// 有其他账号成功时自愈清理失效条目；全部失效时不清理，避免误删后无凭据
const remaining = accounts.filter((_, i) => staleIndexes.indexOf(i) < 0);
try {
nioSaveAccounts(remaining);
const legacyAuth = $persistentStore.read(NIO_AUTH) || "";
if (legacyAuth && staleIndexes.some(i => accounts[i].authorization === legacyAuth)) {
// 旧键指向已清理凭据：标记已迁移防止加回，并同步为剩余账号兼容回退
$persistentStore.write(nioHash(legacyAuth), NIO_LEGACY_MIGRATED);
if (remaining.length) {
$persistentStore.write(remaining[0].authorization, NIO_AUTH);
if (remaining[0].user_agent) $persistentStore.write(remaining[0].user_agent, NIO_UA);
}
}
cleanupNote = "\n\n已清理失效条目 " + staleIndexes.length + " 条，剩余 " + remaining.length + " 个账号；如为真实账号请重新抓取";
console.log(NIO_NAME + cleanupNote);
} catch (e) {
console.log(NIO_NAME + " 清理失效条目失败：" + (e.message || e));
}
} else if (staleIndexes.length && success === 0) {
cleanupNote = "\n\n全部账号均登录失效，未自动清理条目，请依次切换账号重新打开蔚来福利中心抓取";
}
const title = success === accounts.length? "任务完成": (success > 0? "部分账号失败": "执行失败");
$notification.post(NIO_NAME, title + "（" + success + "/" + accounts.length + " 账号成功）", results.join("\n\n") + cleanupNote);
})().catch(e => {
console.log(NIO_NAME + " 执行失败：" + (e.message || e));
$notification.post(NIO_NAME, "执行失败", String(e.message || e));
}).finally(() => $done());
}
