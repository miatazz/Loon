/*
@Name：蔚来签到与惊喜商城（Loon 多账号版）
@Author：TG@ZenMoFiShi（原 QX 脚本），Loon 适配，多账号改造
@Notice：本脚本仅供个人学习与自用，版权归原作者所有；如有侵权，请联系删除，将立即删除相关文件，必要时删库。
@MultiAccount：依次切换账号打开蔚来 App 福利中心抓取，按账号标识分别保存多个账号，互不覆盖；旧版单账号凭据会自动迁移。定时依次执行全部账号。若凭据中无法解析账号标识，则按凭据哈希去重，凭据刷新时可能新增一条旧条目，需留意通知中的账号数量。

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

function nioError(json, status) {
const code = String(json.result_code || json.resultCode || status || "unknown");
if (/unauthor|invalid.*token|auth.*fail|login/i.test(code) || status === 401 || status === 403) {
return "登录凭据已失效，请重新打开蔚来福利中心";
}
return json.message || json.resultDesc || json.resultMsg || code;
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

function nioFindAccountId(obj, depth) {
if (!obj || typeof obj!== "object" || depth > 3) return "";
const fields = ["userId", "user_id", "accountId", "account_id", "uid", "memberId", "member_id", "sub", "id"];
for (const f of fields) {
const v = obj[f];
if (v!== undefined && v!== null && String(v).trim()!== "") return String(v).trim();
}
for (const k of Object.keys(obj)) {
const found = nioFindAccountId(obj[k], depth + 1);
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
let id = nioFindAccountId(payload, 0);
if (!id && typeof payload.sub === "string") {
const subJson = nioJson(payload.sub);
id = nioFindAccountId(subJson, 0);
}
if (id) return "id:" + id;
}
}
return "hash:" + nioHash(token);
}

function nioSaveAccounts(accounts) {
$persistentStore.write(JSON.stringify(accounts), NIO_MULTI);
}

function nioLoadAccounts() {
let accounts = [];
try {
const parsed = JSON.parse($persistentStore.read(NIO_MULTI) || "[]");
if (Array.isArray(parsed)) {
accounts = parsed.filter(a => a && a.authorization).map(a => ({
authorization: String(a.authorization),
user_agent: String(a.user_agent || ""),
accountKey: String(a.accountKey || nioAccountKey(a.authorization)),
ts: Number(a.ts) || 0
}));
}
} catch (_) {
accounts = [];
}
// 兼容迁移旧版单账号：旧凭据不在多账号列表中时补入并保留
const legacyAuth = $persistentStore.read(NIO_AUTH) || "";
if (legacyAuth) {
const legacyKey = nioAccountKey(legacyAuth);
if (!accounts.some(a => a.accountKey === legacyKey || a.authorization === legacyAuth)) {
accounts.push({
authorization: legacyAuth,
user_agent: $persistentStore.read(NIO_UA) || "",
accountKey: legacyKey,
ts: Date.now()
});
try { nioSaveAccounts(accounts);} catch (_) {}
}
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
console.log(NIO_NAME + " " + path.split("?")[0] + " HTTP " + response.statusCode);
if (response.statusCode < 200 || response.statusCode >= 300) throw new Error(nioError(json, response.statusCode));
return json;
}

async function nioRunAccount(auth, ua) {
const config = await nioFetch("/n/c/csd-config/config?key=nio-community-h5.nio-community-h5.new-checkin-activity&biz_code=nio-h5-cn", "GET", undefined, auth, ua);
if (!nioOk(config)) throw new Error(nioError(config));
const configData = typeof config.data === "string"? nioJson(config.data): (config.data || {});
const mocId = configData.common && configData.common.moc_id;
if (!mocId) throw new Error("未获取到签到活动 ID");

const sign = await nioFetch("/n/c/award/v2/checkin", "POST", { event: "checkin"}, auth, ua);
if (!nioOk(sign)) throw new Error("每日签到失败：" + nioError(sign));
const signData = sign.data || {};
const lines = ["每日签到：" + (signData.checked_in? "成功": "已签到")];
if (signData.continuous_checkin_days!== undefined) lines.push("连续签到 " + signData.continuous_checkin_days + " 天，累计 " + (signData.accumulate_days || 0) + " 天");

const recommend = await nioFetch("/n/a/csd-page/recommendation/detail/area", "POST", {
area_code: "common_surprise_mall_recommend",
num: 4,
public_features: {}
}, auth, ua);
if (!nioOk(recommend)) throw new Error("惊喜商城商品获取失败：" + nioError(recommend));
const feeds = recommend.data && Array.isArray(recommend.data.feed_list)? recommend.data.feed_list: [];
const product = feeds.map(x => x.feed_detail || {}).find(x => x.spu_code);
if (!product) throw new Error("惊喜商城暂未返回可浏览商品");

const now = Math.floor(Date.now() / 1000);
const view = await nioFetch("/c/award_cn/checkin", "POST", {
event: "life_view",
report_time: String(now),
resource_id: String(product.spu_code)
}, auth, ua, true);
if (!nioOk(view) ||!view.data || view.data.checked_in!== true) throw new Error("商城浏览任务失败：" + nioError(view));
const stats = view.data.stats || {};
lines.push("惊喜商城：浏览成功（" + (product.product_name || product.spu_code) + "）");
if (stats.continuous_days!== undefined) lines.push("商城任务：连续 " + stats.continuous_days + " 天，累计 " + (stats.accumulate_days || 0) + " 天");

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
for (let i = 0; i < accounts.length; i++) {
const account = accounts[i];
const label = "[账号 " + (i + 1) + "/" + accounts.length + "] ";
try {
const lines = await nioRunAccount(account.authorization, account.user_agent || NIO_DEFAULT_UA);
success++;
results.push(label + "成功\n" + lines.join("\n"));
} catch (e) {
console.log(NIO_NAME + " 账号 " + (i + 1) + " 执行失败：" + (e.message || e));
results.push(label + "失败：" + String(e.message || e));
}
}
const title = success === accounts.length? "任务完成": (success > 0? "部分账号失败": "执行失败");
$notification.post(NIO_NAME, title + "（" + success + "/" + accounts.length + " 账号成功）", results.join("\n\n"));
})().catch(e => {
console.log(NIO_NAME + " 执行失败：" + (e.message || e));
$notification.post(NIO_NAME, "执行失败", String(e.message || e));
}).finally(() => $done());
}
