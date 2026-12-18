/*
@Name：老娘舅中式快餐签到与积分商城（Loon 多账号版）
@Author：TG@ZenMoFiShi（原 QX 脚本），Loon 多账号适配
@Notice：仅供个人学习与自用，版权归原作者所有；如有侵权请联系删除，将立即删除相关文件，必要时删库。

多账号说明：依次切换账号打开老娘舅中式快餐小程序首页抓取，按账号标识（解析不到时按凭据哈希）分别保存、互不覆盖；旧单账号 laoniangjiu_qx_auth_v1 自动迁移。抓取通知会显示当前账号总数，请核对。
定时说明：插件内置 cron，每 2 小时整点 +10 分（00:10、02:10 … 22:10）依次执行全部账号并汇总通知，不要再单独添加远程定时脚本，否则会重复执行。

[Script]
http-request ^https:\/\/(?:webapi|qmwebapi)\.qmai\.cn\/web\/.* script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/LNJ.js,tag=老娘舅获取凭证,requires-body=false,timeout=10,enable=true
http-response ^https:\/\/(?:webapi|qmwebapi)\.qmai\.cn\/web\/account-center\/oauth\/mini-app-login script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/LNJ.js,tag=老娘舅登录抓取,requires-body=true,timeout=10,enable=true
cron "10 0,2,4,6,8,10,12,14,16,18,20,22 * * *" script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/LNJ.js,tag=老娘舅中式快餐签到,timeout=600,enable=true

[MitM]
hostname = webapi.qmai.cn, qmwebapi.qmai.cn
*/

const LNJ_NAME = "老娘舅中式快餐";
const LNJ_STATE_KEY = "laoniangjiu_qx_auth_v1";
const LNJ_MULTI_KEY = "laoniangjiu_accounts_multi";
const LNJ_MIGRATED_KEY = "laoniangjiu_legacy_migrated_hash";
const LNJ_BASE = "https://webapi.qmai.cn/web";
const LNJ_APPID = "wx6970ed1a10abf76e";
const LNJ_STORE_ID = "32090";
const LNJ_ACTIVITY_ID = "1211599998900015105";
const LNJ_SHOP_ID = "292098";
const LNJ_LONGITUDE = 116.03198459201388;
const LNJ_LATITUDE = 33.200481228298614;
const LNJ_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.81(0x1800512c) NetType/WIFI Language/zh_CN";

function lnjHeader(headers, name) {
const keys = Object.keys(headers || {});
for (let i = 0; i < keys.length; i++) {
if (keys[i].toLowerCase() === name.toLowerCase()) return String(headers[keys[i]] || "");
}
return "";
}

function lnjJson(text) {
try { return JSON.parse(text || "{}") || {};} catch (e) { return {};}
}

function lnjLog(text) {
console.log("[老娘舅] " + text);
}

function lnjNotify(title, body) {
$notification.post(LNJ_NAME, title, body || "");
}

function lnjHash(text) {
let h = 5381;
const str = String(text || "");
for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
return h.toString(16);
}

// ---- 账号标识解析（防御式：字段 / 嵌套 JSON 字符串 / URL 编码 / JWT）----
const LNJ_ID_FIELDS = ["userId", "uid", "memberId", "customerId", "openId", "openid", "unionId", "accountId", "id", "sub"];

function lnjIdFromObject(obj, depth) {
if (!obj || typeof obj!== "object" || depth > 4) return "";
for (let i = 0; i < LNJ_ID_FIELDS.length; i++) {
const v = obj[LNJ_ID_FIELDS[i]];
if (v!== null && v!== undefined && String(v).trim()!== "" && String(v)!== "0") return String(v).trim();
}
const keys = Object.keys(obj);
for (let i = 0; i < keys.length; i++) {
const v = obj[keys[i]];
if (v && typeof v === "object") {
const found = lnjIdFromObject(v, depth + 1);
if (found) return found;
} else if (typeof v === "string" && v.length > 2 && (v[0] === "{" || v.indexOf("%7B") === 0 || v.indexOf("%7b") === 0)) {
let s = v;
try { s = decodeURIComponent(v);} catch (e) {}
const found = lnjIdFromObject(lnjJson(s), depth + 1);
if (found) return found;
}
}
return "";
}

function lnjB64UrlDecode(s) {
let t = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
while (t.length % 4) t += "=";
try {
const bin = atob(t);
let out = "";
for (let i = 0; i < bin.length; i++) out += "%" + ("0" + bin.charCodeAt(i).toString(16)).slice(-2);
return decodeURIComponent(out);
} catch (e) { return "";}
}

function lnjIdFromToken(token) {
const tok = String(token || "").trim();
if (!tok) return "";
// JWT
const parts = tok.split(".");
if (parts.length === 3) {
const payload = lnjJson(lnjB64UrlDecode(parts[1]));
const id = lnjIdFromObject(payload, 0);
if (id) return id;
}
// JSON / URL 编码 JSON 形式的 token
let s = tok;
try { s = decodeURIComponent(tok);} catch (e) {}
if (s[0] === "{") {
const id = lnjIdFromObject(lnjJson(s), 0);
if (id) return id;
}
// key=value&... 形式
if (s.indexOf("=") > 0) {
const pairs = s.split(/[&;]/);
const obj = {};
pairs.forEach(p => {
const idx = p.indexOf("=");
if (idx > 0) obj[p.slice(0, idx).trim()] = p.slice(idx + 1).trim();
});
const id = lnjIdFromObject(obj, 0);
if (id) return id;
}
return "";
}

function lnjAccountKey(st) {
if (!st) return "hash:" + lnjHash("");
const id = String(st.accountId || "").trim() || lnjIdFromToken(st.token);
if (id) return "id:" + id;
return "hash:" + lnjHash(st.token || "");
}

function lnjDefaults(st) {
const out = Object.assign({}, st || {});
if (!out.appid) out.appid = LNJ_APPID;
if (!out.storeId) out.storeId = LNJ_STORE_ID;
if (!out.activityId) out.activityId = LNJ_ACTIVITY_ID;
if (!out.shopId) out.shopId = LNJ_SHOP_ID;
const id = String(out.accountId || "").trim() || lnjIdFromToken(out.token);
if (id) out.accountId = id;
return out;
}

// ---- 多账号存储 ----
function lnjLoadLegacy() {
try { return lnjJson($persistentStore.read(LNJ_STATE_KEY) || "{}");} catch (e) { return {};}
}

function lnjSaveAccounts(accounts) {
$persistentStore.write(JSON.stringify(accounts), LNJ_MULTI_KEY);
}

function lnjLoadAccounts() {
let accounts = [];
try {
const parsed = JSON.parse($persistentStore.read(LNJ_MULTI_KEY) || "[]");
if (Array.isArray(parsed)) accounts = parsed;
} catch (e) {}
accounts = accounts.filter(a => a && a.token).map(lnjDefaults);
// 用当前解析器重算 key，合并同账号重复条目，保留最新凭据
const merged = [];
accounts.forEach(a => {
const idx = merged.findIndex(x => lnjAccountKey(x) === lnjAccountKey(a) || x.token === a.token);
if (idx < 0) merged.push(a);
else if (Number(a.updatedAt || 0) >= Number(merged[idx].updatedAt || 0)) merged[idx] = Object.assign({}, merged[idx], a);
else merged[idx] = Object.assign({}, a, merged[idx]);
});
accounts = merged;
// legacy 单账号自动迁移（幂等：记录已迁移凭据哈希，清理后不会加回）
const legacy = lnjLoadLegacy();
if (legacy && legacy.token && lnjHash(legacy.token)!== $persistentStore.read(LNJ_MIGRATED_KEY)) {
const entry = lnjDefaults(legacy);
const idx = accounts.findIndex(a => lnjAccountKey(a) === lnjAccountKey(entry) || a.token === entry.token);
if (idx < 0) accounts.push(entry);
else if (Number(entry.updatedAt || 0) > Number(accounts[idx].updatedAt || 0)) accounts[idx] = Object.assign({}, accounts[idx], entry);
$persistentStore.write(lnjHash(legacy.token), LNJ_MIGRATED_KEY);
lnjSaveAccounts(accounts);
}
return accounts;
}

// 保存单个账号：同账号更新、新账号追加；同步 legacy key 供回滚
function lnjSaveAccount(nextIn) {
const next = lnjDefaults(nextIn);
const accounts = lnjLoadAccounts();
const idx = accounts.findIndex(a => lnjAccountKey(a) === lnjAccountKey(next) || a.token === next.token);
const isNew = idx < 0;
if (isNew) accounts.push(next);
else accounts[idx] = Object.assign({}, accounts[idx], next);
lnjSaveAccounts(accounts);
$persistentStore.write(JSON.stringify(accounts[isNew? accounts.length - 1: idx]), LNJ_STATE_KEY);
$persistentStore.write(lnjHash(next.token), LNJ_MIGRATED_KEY);
return { accounts: accounts, isNew: isNew, entry: accounts[isNew? accounts.length - 1: idx]};
}

function lnjFindAccount(probe) {
const accounts = lnjLoadAccounts();
return accounts.find(a => lnjAccountKey(a) === lnjAccountKey(probe) || (probe.token && a.token === probe.token)) || null;
}

function lnjFmt(n) {
const v = Number(n);
if (!isFinite(v)) return String(n);
return String(Math.round(v * 100) / 100);
}

function lnjCstNow() {
const d = new Date(Date.now() + 8 * 3600 * 1000);
const pad = n => (n < 10? "0" + n: String(n));
return {
day: d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()),
hour: d.getUTCHours()
};
}

function lnjOk(json) {
return!!json && json.status === true && Number(json.code) === 0;
}

function lnjAuthError(json) {
const code = Number(json && json.code);
const msg = String((json && (json.message || json.msg)) || "");
return code === 9001 || code === 401 || /登录超时|登录失效|登录过期|重新登录|未登录|未授权|token/i.test(msg);
}

function lnjRefererAppid(headers) {
const ref = lnjHeader(headers, "Referer");
const m = String(ref).match(/servicewechat\.com\/(wx[0-9a-f]+)\//i);
return m? m[1]: "";
}

function lnjCaptureNotify(saved, had, hashFallback) {
const total = saved.accounts.length;
const title = saved.isNew? "CK 获取成功": "CK 已自动刷新";
let body = (saved.isNew? "新账号登录态已保存": "登录态已更新") + "，当前共 " + total + " 个账号，每 2 小时自动签到";
if (hashFallback) body += "\n未解析到账号标识，按凭据哈希去重：凭据刷新可能多出旧条目，请核对账号数是否正确";
lnjNotify(title, body);
}

// 写入/刷新某账号 token；返回是否发生变化
function lnjSetToken(token, fromLogin, extra) {
const tok = String(token || "").trim();
if (!tok) return false;
const probe = Object.assign({}, extra || {}, { token: tok});
const old = lnjFindAccount(probe);
if (old && old.token === tok &&!extra) return false;
const next = Object.assign({}, old || {}, extra || {}, { token: tok, updatedAt: Date.now()});
if (fromLogin) next.loginAt = Date.now();
const changed =!old || old.token!== tok ||
(extra && ((extra.storeId && String(extra.storeId)!== String(old.storeId || "")) ||
(extra.accountId && String(extra.accountId)!== String(old.accountId || ""))));
if (!changed) return false;
const saved = lnjSaveAccount(next);
lnjLog((saved.isNew? "CK 获取成功": "CK 已自动刷新") + "（" + tok.length + " 位），当前共 " + saved.accounts.length + " 个账号");
lnjCaptureNotify(saved,!!old, lnjAccountKey(saved.entry).indexOf("hash:") === 0);
return true;
}

function lnjCaptureRequest() {
const appid = lnjRefererAppid($request.headers);
if (appid && appid!== LNJ_APPID) return;
const tok = lnjHeader($request.headers, "Qm-User-Token");
const sid = lnjHeader($request.headers, "store-id");
if (!tok) {
// 无 token 时无法归属账号；只有一个账号时才更新其门店
if (sid) {
const accounts = lnjLoadAccounts();
if (accounts.length === 1 && sid!== String(accounts[0].storeId || "")) {
accounts[0].storeId = sid;
lnjSaveAccount(accounts[0]);
}
}
return;
}
const extra = {};
if (sid) extra.storeId = sid;
lnjSetToken(tok, false, Object.keys(extra).length? extra: null);
}

function lnjCaptureLogin() {
const appid = lnjRefererAppid((typeof $request!== "undefined" && $request && $request.headers) || {});
if (appid && appid!== LNJ_APPID) return;
const json = lnjJson(typeof $response!== "undefined" && $response? $response.body: "");
const data = json && json.data? json.data: {};
if (!data.token) return;
const extra = {};
const id = lnjIdFromObject(data, 0);
if (id) extra.accountId = id;
if (data.store && data.store.storeId && /^\d+$/.test(String(data.store.storeId))) {
extra.storeId = String(data.store.storeId);
}
lnjSetToken(data.token, true, Object.keys(extra).length? extra: null);
}

function lnjFetch(opts) {
return new Promise((resolve, reject) => {
$httpClient.post(opts, (err, response, data) => {
if (err) reject(new Error(String(err)));
else resolve({ statusCode: (response && (response.status || response.statusCode)) || 0, body: data || ""});
});
});
}

async function lnjPost(st, path, body) {
const headers = {
"Accept": "v=1.0",
"content-type": "application/json",
"Qm-From": "wechat",
"Qm-From-Type": "catering",
"store-id": String(st.storeId || LNJ_STORE_ID),
"Qm-User-Token": String(st.token || ""),
"Accept-Language": "zh-CN",
"User-Agent": LNJ_UA,
"Referer": "https://servicewechat.com/" + (st.appid || LNJ_APPID) + "/346/page-frame.html"
};
const opts = {
url: LNJ_BASE + path,
headers: headers,
body: JSON.stringify(body)
};
let lastErr = null;
for (let attempt = 0; attempt < 2; attempt++) {
try {
const res = await lnjFetch(opts);
if (!res || res.statusCode < 200 || res.statusCode >= 300) throw new Error("HTTP " + (res && res.statusCode));
return lnjJson(res.body);
} catch (e) {
lastErr = e;
if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 1200));
}
}
throw new Error((lastErr && (lastErr.error || lastErr.message)) || String(lastErr || "网络错误"));
}

async function lnjGetShopId(st) {
try {
const r = await lnjPost(st, "/mall-apiserver/store/integral/list", {
longitude: Number(st.longitude || LNJ_LONGITUDE),
latitude: Number(st.latitude || LNJ_LATITUDE),
pageNo: 1,
pageSize: 1,
appid: st.appid
});
const first = lnjOk(r) && Array.isArray(r.data)? r.data[0]: null;
const sid = first && first.storeInfo && first.storeInfo.storeId;
if (sid) {
const val = String(sid);
if (val!== st.shopId) {
st.shopId = val;
lnjSaveAccount(st);
}
return val;
}
} catch (e) {
lnjLog("门店查询失败：" + (e.message || e));
}
return String(st.shopId || LNJ_SHOP_ID);
}

async function lnjGetGoods(st, shopId) {
const all = [];
for (let page = 1; page <= 10; page++) {
const r = await lnjPost(st, "/mall-apiserver/integral/item/goods", {
categoryId: "0",
page: page,
pageSize: 100,
shopId: shopId,
appid: st.appid
});
if (!lnjOk(r)) {
if (page === 1) throw new Error((r.message || "积分商品查询失败") + (r.code!== undefined? "（code=" + r.code + "）": ""));
break;
}
const d = r.data || {};
const list = Array.isArray(d.data)? d.data: [];
list.forEach(item => all.push(item));
const total = Number(d.total || 0);
if (!list.length || all.length >= total) break;
}
return all;
}

function lnjRedeemable(goods, points) {
return (goods || []).filter(g => {
if (!g || g.pointsPrice === null || g.pointsPrice === undefined) return false;
if (points!== null && Number(g.pointsPrice) > points + 1e-9) return false;
if (g.remainStocks!== null && g.remainStocks!== undefined && Number(g.remainStocks) <= 0) return false;
if (g.timeCycleExtraVo && g.timeCycleExtraVo.saleIng === false) return false;
return true;
}).sort((a, b) => Number(a.pointsPrice) - Number(b.pointsPrice));
}

// 单账号任务：返回 { notify: 是否需要通知, title, body}，不直接发通知（由汇总统一发）
async function lnjTaskOne(st) {
const now = lnjCstNow();
const appid = st.appid || LNJ_APPID;
const activityId = st.activityId || LNJ_ACTIVITY_ID;
let stats = await lnjPost(st, "/cmk-center/sign/userSignStatistics", { activityId: activityId, appid: appid});
if (!lnjOk(stats)) {
if (lnjAuthError(stats)) {
lnjLog("CK 已失效：" + (stats.message || stats.code));
const firstToday = st.lastAuthNotify!== now.day;
if (firstToday) {
st.lastAuthNotify = now.day;
lnjSaveAccount(st);
}
return {
notify: firstToday,
title: "CK 已失效",
body: "❌ CK 已失效（" + (stats.message || "code=" + stats.code) + "），请打开老娘舅中式快餐小程序首页一次，重新登录"
};
}
throw new Error((stats.message || "签到状态查询失败") + (stats.code!== undefined? "（code=" + stats.code + "）": ""));
}
const before = stats.data || {};
let already = Number(before.signStatus) === 1;
if (already && st.lastNotifyDate === now.day) {
lnjLog("今日已完成，CK 保活成功");
return { notify: false, title: "今日已签到", body: "✅ 今日已完成，CK 保活成功"};
}
if (!already && now.hour < 6) {
lnjLog("夜间保活完成，白天再签到");
return { notify: false, title: "夜间保活", body: "夜间保活完成，白天再签到"};
}
let signedNow = false;
let gain = 0;
const extras = [];
if (!already) {
const act = await lnjPost(st, "/cmk-center/sign/takePartInSign", {
activityId: activityId,
storeId: String(st.storeId || LNJ_STORE_ID),
appid: appid,
timestamp: String(Date.now()),
v: 1,
version: 1
});
if (lnjOk(act)) {
signedNow = true;
const list = (act.data && Array.isArray(act.data.rewardDetailList))? act.data.rewardDetailList: [];
list.forEach(r => {
if (!r) return;
const n = Number(r.sendNum || 0);
const nm = String(r.rewardName || "");
if (Number(r.rewardType) === 2 || /积分/.test(nm)) gain += n;
else if (nm) extras.push(nm + (n > 1? "×" + n: ""));
});
lnjLog("签到成功" + (gain? " +" + lnjFmt(gain) + " 积分": ""));
} else if (lnjAuthError(act)) {
lnjLog("CK 已失效：" + (act.message || act.code));
const firstToday = st.lastAuthNotify!== now.day;
if (firstToday) {
st.lastAuthNotify = now.day;
lnjSaveAccount(st);
}
return {
notify: firstToday,
title: "CK 已失效",
body: "❌ CK 已失效（" + (act.message || "code=" + act.code) + "），请打开老娘舅中式快餐小程序首页一次，重新登录"
};
} else if (/已签/.test(String(act.message || ""))) {
already = true;
lnjLog("今日已签到：" + act.message);
} else {
throw new Error((act.message || "签到失败") + (act.code!== undefined? "（code=" + act.code + "）": ""));
}
const after = await lnjPost(st, "/cmk-center/sign/userSignStatistics", { activityId: activityId, appid: appid});
if (lnjOk(after)) stats = after;
}
const sd = (lnjOk(stats) && stats.data)? stats.data: before;
const signDays = Number(sd.signDays || before.signDays || 0);

let points = null;
try {
const p = await lnjPost(st, "/catering/crm/points-info", { appid: appid});
if (lnjOk(p) && p.data && p.data.totalPoints!== null && p.data.totalPoints!== undefined) points = Number(p.data.totalPoints);
} catch (e) {
lnjLog("积分查询失败：" + (e.message || e));
}
if (points === null) {
try {
const p2 = await lnjPost(st, "/mall-apiserver/integral/user/points-info", { appid: appid});
if (lnjOk(p2) && p2.data && p2.data.totalPoints!== null && p2.data.totalPoints!== undefined) points = Number(p2.data.totalPoints);
} catch (e2) {
lnjLog("积分查询失败：" + (e2.message || e2));
}
}

let goods = [];
let goodsErr = "";
try {
const shopId = await lnjGetShopId(st);
goods = await lnjGetGoods(st, shopId);
} catch (e) {
goodsErr = e.message || String(e);
lnjLog("可兑换商品查询失败：" + goodsErr);
}

const lines = [];
const head = signedNow? "✅ 签到成功": "✅ 今日已签到";
const gainText = signedNow && gain > 0? " +" + lnjFmt(gain) + " 积分": "";
const extraText = signedNow && extras.length? "，获得 " + extras.join("、"): "";
const daysText = signDays > 0? "（连续 " + signDays + " 天）": "";
lines.push(head + gainText + extraText + daysText);
lines.push("当前积分：" + (points === null? "查询失败": lnjFmt(points)));

if (goodsErr) {
lines.push("可兑换商品：查询失败");
} else {
const redeem = lnjRedeemable(goods, points);
if (redeem.length) {
lines.push("可兑换商品（" + redeem.length + "）：");
redeem.slice(0, 5).forEach(g => {
lines.push("· " + g.goodsName + " " + lnjFmt(g.pointsPrice) + " 积分");
});
if (redeem.length > 5) lines.push("…等共 " + redeem.length + " 件");
} else if (goods.length) {
const cheapest = lnjRedeemable(goods, null)[0];
lines.push("可兑换商品：暂无" + (cheapest? "（最低 " + lnjFmt(cheapest.pointsPrice) + " 积分：" + cheapest.goodsName + "）": ""));
} else {
lines.push("可兑换商品：暂无");
}
}
const body = lines.join("\n");
lnjLog(body.replace(/\n/g, " | "));
st.lastNotifyDate = now.day;
if (signedNow) st.lastSignedDate = now.day;
lnjSaveAccount(st);
const subtitle = signedNow? "签到成功": (already || lnjOk(stats)? "今日已签到": "签到失败");
return { notify: true, title: subtitle, body: body};
}

async function lnjTask() {
const accounts = lnjLoadAccounts();
if (!accounts.length) {
lnjNotify("尚未获取 CK", "请打开老娘舅中式快餐小程序首页一次，自动获取登录态");
return;
}
lnjLog("共 " + accounts.length + " 个账号，依次执行");
const results = [];
for (let i = 0; i < accounts.length; i++) {
try {
const r = await lnjTaskOne(accounts[i]);
results.push({ index: i + 1, notify: r.notify, title: r.title, body: r.body});
} catch (err) {
const msg = (err && (err.message || err.error)) || String(err || "未知错误");
lnjLog("账号" + (i + 1) + " 任务失败：" + msg);
results.push({ index: i + 1, notify: true, title: "签到失败", body: "❌ 签到失败：" + msg.slice(0, 160)});
}
}
// 保留原版节流：全部账号今日已通知/夜间保活时不重复打扰，只记日志
if (!results.some(r => r.notify)) {
lnjLog("本轮无需通知（今日已通知或夜间保活）");
return;
}
if (accounts.length === 1) {
lnjNotify(results[0].title, results[0].body);
return;
}
const okCount = results.filter(r => r.body.indexOf("✅") === 0).length;
const body = results.map(r => "" + r.body).join("\n");
lnjNotify("签到汇总（" + okCount + "/" + accounts.length + " 成功）", body);
}

if (typeof $response!== "undefined" && $response) {
try { lnjCaptureLogin();} catch (e) { lnjLog("登录响应保存失败：" + (e.message || e));}
$done({ body: $response.body});
} else if (typeof $request!== "undefined" && $request) {
try { lnjCaptureRequest();} catch (e) { lnjLog("CK 保存失败：" + (e.message || e));}
$done({});
} else {
lnjTask().catch(err => {
const msg = (err && (err.message || err.error)) || String(err || "未知错误");
lnjLog("任务失败：" + msg);
lnjNotify("签到失败", msg.slice(0, 160));
}).then(() => $done(), () => $done());
}
