/*
活力伊利签到（Loon 多账号版）
原作者：TG@ZenMoFiShi，源自 ZenmoFeiShi/Qx hlyl.js v1.0.0（2026-12-29）
转换说明：业务逻辑、接口、签到流程与原版一致；仅把 QX 接口换成 Loon 接口，并按用户要求改多账号（账号列表存储，逐个签到，详细通知）。
仅供个人学习与自用，版权归原作者所有；如有侵权请联系删除，将立即删除相关文件，必要时删库。
微信「伊利之家」小程序每日签到。首次使用或登录失效时，开启插件与 MitM 后打开小程序首页自动抓取；登录态不能独立续期，失效需重开小程序。
定时 08:23（插件内置 cron，不要再单独加远程定时脚本，会跑两次）。
*/
const HLYL_NAME = "活力伊利";
const HLYL_KEY = "hlyl_loon_accounts_v1";
const HLYL_LEGACY_KEY = "hlyl_qx_state_v1";
const HLYL_HOST = "https://msmarket.msx.digitalyili.com";
const HLYL_API = HLYL_HOST + "/gateway/api";
const HLYL_TENANT = "1559474730809618433";
const HLYL_APPID = "wx06af0ef532292cd3";
const HLYL_DEFAULT_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.81(0x18005131) NetType/WIFI Language/zh_CN";
const HLYL_CAP_NOTIFY_GAP = 10 * 60 * 1000;
let hlylDoneCalled = false;

function hlylDone(v) {
    if (hlylDoneCalled) return;
    hlylDoneCalled = true;
    if (typeof $done !== "function") return;
    if (v !== undefined) $done(v);
    else $done();
}

function hlylSleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
}

function hlylLoadAccounts() {
    try {
        const raw = $persistentStore.read(HLYL_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        let list = Array.isArray(arr) ? arr.filter(function (a) { return a && a.token; }) : [];
        if (!list.length) {
            const legacyRaw = $persistentStore.read(HLYL_LEGACY_KEY);
            if (legacyRaw) {
                const o = JSON.parse(legacyRaw);
                if (o && o.token) { list = [o]; hlylSaveAccounts(list); }
            }
        }
        return list;
    } catch (e) { return []; }
}

function hlylSaveAccounts(list) {
    try { $persistentStore.write(JSON.stringify(list), HLYL_KEY); } catch (e) {}
}

function hlylLoad() { const l = hlylLoadAccounts(); return l.length ? l[0] : {}; }
function hlylSave(st) {
    const list = hlylLoadAccounts();
    const i = list.findIndex(function (a) { return a.token === st.token; });
    if (i >= 0) list[i] = st; else if (st.token) list.push(st);
    hlylSaveAccounts(list);
}

function hlylNotify(sub, body) {
    try { $notification.post(HLYL_NAME, sub || "", body || ""); } catch (e) {}
}

function hlylHdr(h, name) {
    if (!h) return "";
    const keys = Object.keys(h);
    for (let i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === name.toLowerCase()) return String(h[keys[i]] || "");
    }
    return "";
}

function hlylMaskMobile(m) {
    const s = String(m || "").trim();
    const mt = s.match(/^(\d{3})\d{4}(\d{4})$/);
    return mt ? (mt[1] + "****" + mt[2]) : (s ? s.slice(0, 3) + "****" : "");
}

function hlylSafeText(e, tok) {
    let s = String((e && (e.message || e.error)) || e || "未知错误");
    if (tok && s.indexOf(tok) !== -1) s = s.split(tok).join("***");
    return s.length > 180 ? s.slice(0, 180) : s;
}

function hlylStoreToken(token, extra) {
    let tok = String(token || "").trim();
    if (tok.indexOf("Bearer ") === 0) tok = tok.slice(7).trim();
    if (tok.length < 20) return;
    const list = hlylLoadAccounts();
    const mobile = extra && extra.mobile ? (hlylMaskMobile(extra.mobile) || extra.mobile) : "";
    let idx = -1;
    if (mobile) idx = list.findIndex(function (a) { return a.mobile && a.mobile === mobile; });
    if (idx < 0) idx = list.findIndex(function (a) { return a.token === tok; });
    const isNew = idx < 0;
    const st = isNew ? { token: "", tenantId: HLYL_TENANT, ua: "", referer: "", mobile: "", updatedAt: 0, lastCaptureNotifyAt: 0, lastAuthNotifyDate: "" } : list[idx];
    const changed = tok !== st.token;
    if (extra) {
        if (extra.tenantId) st.tenantId = extra.tenantId;
        if (extra.ua) st.ua = extra.ua;
        if (extra.referer) st.referer = extra.referer;
        if (mobile) st.mobile = mobile;
    }
    if (changed) { st.token = tok; st.updatedAt = Date.now(); st.lastAuthNotifyDate = ""; }
    if (isNew) list.push(st); else list[idx] = st;
    const now = Date.now();
    if ((isNew || changed) && now - Number(st.lastCaptureNotifyAt || 0) > HLYL_CAP_NOTIFY_GAP) {
        st.lastCaptureNotifyAt = now;
        hlylSaveAccounts(list);
        hlylNotify(isNew ? "CK 已获取（新账号）" : "CK 已自动刷新",
            (st.mobile ? st.mobile + " · " : "") + "登录态已保存，当前共 " + list.length + " 个账号");
    } else {
        hlylSaveAccounts(list);
    }
    console.log("[" + HLYL_NAME + "] CK " + (isNew ? "新增账号" : (changed ? "已更新" : "未变化")) + "，共 " + list.length + " 个账号");
}

function hlylCaptureRequest() {
    const url = String(($request && $request.url) || "");
    if (url.indexOf("msmarket.msx.digitalyili.com") === -1 || url.indexOf("/gateway/api/") === -1) return;
    const headers = $request.headers || {};
    const tok = hlylHdr(headers, "access-token");
    if (tok) {
        hlylStoreToken(tok, {
            tenantId: hlylHdr(headers, "tenant-id") || undefined,
            ua: hlylHdr(headers, "User-Agent") || undefined,
            referer: hlylHdr(headers, "Referer") || undefined
        });
    }
}

function hlylCaptureResponse() {
    let j = null;
    try { j = JSON.parse(String(($response && $response.body) || "")); } catch (e) { return; }
    if (!j || typeof j !== "object" || j.status === false) return;
    const d = j.data && typeof j.data === "object" ? j.data : null;
    if (!d) return;
    const tok = d.accessToken || d.access_token || d.token || (typeof d.loginToken === "string" ? d.loginToken : "");
    if (!tok) return;
    const ui = d.userInfo && typeof d.userInfo === "object" ? d.userInfo : {};
    hlylStoreToken(tok, { mobile: d.mobile || ui.mobile || undefined });
}

function hlylIsAuthErr(j) {
    return !!(j && j.status === false && j.error && Number(j.error.code) === 401);
}

function hlylDayStartMs(tsMs) {
    const d = new Date(Number(tsMs) + 8 * 3600 * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 8 * 3600 * 1000;
}

function hlylDateStr(tsMs) {
    return new Date(Number(tsMs) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function hlylFetch(st, method, pathOrUrl, bodyObj) {
    const url = pathOrUrl.indexOf("http") === 0 ? pathOrUrl : (HLYL_API + pathOrUrl);
    const headers = {
        "content-type": "application/json",
        "tenant-id": String(st.tenantId || HLYL_TENANT),
        "access-token": String(st.token || ""),
        "scene": "1106",
        "User-Agent": st.ua || HLYL_DEFAULT_UA,
        "Referer": st.referer || ("https://servicewechat.com/" + HLYL_APPID + "/944/page-frame.html")
    };
    const opts = { url: url, method: method, headers: headers };
    if (method !== "GET") opts.body = JSON.stringify(bodyObj !== undefined && bodyObj !== null ? bodyObj : {});
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await new Promise(function (resolve, reject) {
                const cb = function (error, response, data) {
                    if (error) reject(new Error(String(error)));
                    else resolve({ statusCode: response && response.status, body: data });
                };
                if (method === "GET") $httpClient.get(opts, cb); else $httpClient.post(opts, cb);
            });
            if (!res || Number(res.statusCode) !== 200) throw new Error("HTTP " + (res && res.statusCode));
            const j = JSON.parse(String(res.body || ""));
            return j;
        } catch (e) {
            lastErr = e;
            if (attempt === 0) await hlylSleep(1000);
        }
    }
    throw lastErr || new Error("请求失败");
}

async function hlylAuthCall(st, method, pathOrUrl, bodyObj) {
    let cur = st;
    for (let round = 0; round < 2; round++) {
        const j = await hlylFetch(cur, method, pathOrUrl, bodyObj);
        if (!hlylIsAuthErr(j)) return { st: cur, j: j };
        const freshList = hlylLoadAccounts();
        const fresh = freshList.find(function (a) { return a.mobile && cur.mobile && a.mobile === cur.mobile; });
        if (round === 0 && fresh && fresh.token && fresh.token !== cur.token) {
            cur = fresh;
            continue;
        }
        const err = new Error((j.error && j.error.msg) ? String(j.error.msg) : "登录态失效");
        err.authFail = true;
        throw err;
    }
    throw new Error("登录态校验失败");
}

function hlylAuthFailNotify(st) {
    const day = hlylDateStr(Date.now());
    const useSt = st;
    if (useSt.lastAuthNotifyDate === day) {
        console.log("[" + HLYL_NAME + "] CK 仍失效（今日已提醒）");
        return;
    }
    useSt.lastAuthNotifyDate = day;
    hlylSave(useSt);
    hlylNotify("CK 已失效", "登录态已过期或在其他端重新登录。打开伊利之家小程序进入首页一次即可自动恢复（无需手动复制）");
}

async function hlylFetchSignMap(st, todayTs, backDays) {
    const dates = [];
    for (let i = backDays; i >= 0; i--) dates.push(todayTs - i * 86400000);
    const r = await hlylAuthCall(st, "POST", "/member//sign/list", { signDates: dates, useNewLogic: true });
    const j = r.j;
    if (!j || j.status !== true || !Array.isArray(j.data)) {
        const msg = (j && j.error && j.error.msg) ? String(j.error.msg) : "签到状态查询失败";
        throw new Error(msg);
    }
    const map = {};
    j.data.forEach(function (it) {
        if (it && it.signDate !== undefined && it.signDate !== null) map[String(Number(it.signDate))] = it;
    });
    return { map: map, raw: j.data, st: r.st };
}

function hlylStreak(map, todayTs, todaySigned) {
    let cur = todaySigned ? todayTs : (todayTs - 86400000);
    let n = 0;
    while (n < 400) {
        const it = map[String(cur)];
        if (!it || it.signed !== true) break;
        n++;
        cur -= 86400000;
    }
    return n;
}

function hlylRewardParts(obj, pKey, gKey) {
    const out = [];
    const p = Number(obj && obj[pKey] || 0);
    const g = Number(obj && obj[gKey] || 0);
    if (isFinite(p) && p > 0) out.push("+" + p + "积分");
    if (isFinite(g) && g > 0) out.push("+" + g + "成长值");
    return out;
}

async function hlylSafeGet(st, path, fallbackPath) {
    try {
        const r = await hlylAuthCall(st, "GET", path, null);
        return r.j && r.j.status === true ? r.j.data : null;
    } catch (e) {
        if (fallbackPath) {
            try {
                const r2 = await hlylAuthCall(st, "GET", fallbackPath, null);
                return r2.j && r2.j.status === true ? r2.j.data : null;
            } catch (e2) { return null; }
        }
        return null;
    }
}

async function hlylRunAccount(st) {
    try {
        const ui = await hlylSafeGet(st, "/auth/account/user/info", null);
        if (ui && typeof ui === "object") {
            if (ui.mobile) st.mobile = hlylMaskMobile(ui.mobile);
            if (ui.expiredFlag === true) {
                hlylAuthFailNotify(st);
                return { ok: false, sub: "CK 已失效", lines: ["登录态已过期，打开伊利之家小程序进入首页一次自动恢复"] };
            }
            hlylSave(st);
        }

        const todayTs = hlylDayStartMs(Date.now());
        let ctx = await hlylFetchSignMap(st, todayTs, 62);
        st = ctx.st || st;
        let map = ctx.map;
        let todayItem = map[String(todayTs)];
        let todaySigned = !!(todayItem && todayItem.signed === true);
        const lines = [];
        let sub = "";

        let cfg = null;
        try {
            const cr = await hlylAuthCall(st, "GET", "/member/sign/config", null);
            cfg = cr.j && cr.j.status === true ? cr.j.data : null;
        } catch (e) { cfg = null; }

        if (!todaySigned) {
            const sr = await hlylAuthCall(st, "POST", "/member//daily/sign?isUseNewLogic=1", {});
            const sj = sr.j || {};
            st = sr.st || st;
            ctx = await hlylFetchSignMap(st, todayTs, 62);
            map = ctx.map;
            todayItem = map[String(todayTs)];
            const confirmed = !!(todayItem && todayItem.signed === true);

            if (confirmed) {
                sub = sj.status === true ? "签到成功" : "今日已签到";
                const dayParts = hlylRewardParts(sj.data && sj.data.dailySign, "bonusPoint", "bonusGrowth");
                const contParts = hlylRewardParts(sj.data && sj.data.continuationSign, "bonusPoint", "bonusGrowth");
                if (dayParts.length) lines.push("签到奖励：" + dayParts.join("、"));
                if (contParts.length) lines.push("连续天数奖励：" + contParts.join("、"));
                if (!dayParts.length && !contParts.length) {
                    const recParts = hlylRewardParts(todayItem, "bonusPoints", "bonusGrowths");
                    if (recParts.length) lines.push("今日奖励记录：" + recParts.join("、"));
                }
            } else if (sj.status === false && sj.error) {
                sub = "签到未完成";
                lines.push("原因：" + String(sj.error.msg || ("code " + sj.error.code)));
            } else {
                sub = "签到结果待确认";
                lines.push("签到接口已返回，但状态复核仍未显示今日已签");
            }
        } else {
            sub = "今日已签到";
            const recParts = hlylRewardParts(todayItem, "bonusPoints", "bonusGrowths");
            if (recParts.length) lines.push("今日奖励：" + recParts.join("、"));
        }

        const streak = hlylStreak(map, todayTs, !!(map[String(todayTs)] && map[String(todayTs)].signed === true));
        const ym = hlylDateStr(todayTs).slice(0, 7);
        let monthCount = 0;
        Object.keys(map).forEach(function (k) {
            const it = map[k];
            if (it && it.signed === true && hlylDateStr(Number(it.signDate)).slice(0, 7) === ym) monthCount++;
        });

        let condText = "";
        if (cfg && cfg.dailySignConfig && Number(cfg.dailySignConfig.condition) > 0) {
            condText = " · 连续周期 " + Number(cfg.dailySignConfig.condition) + " 天";
        }
        lines.push("连续签到 " + streak + " 天 · 本月已签 " + monthCount + " 天" + condText);

        const pt = await hlylSafeGet(st, "/member//point/info", null);
        const lv = await hlylSafeGet(st, "/member//level/info", null);
        const tail = [];
        if (pt && pt.totalPoint !== undefined && pt.totalPoint !== null) tail.push("积分 " + pt.totalPoint);
        if (lv && lv.currentLevel !== undefined && lv.currentLevel !== null) tail.push("L" + lv.currentLevel + "（成长 " + (lv.totalGrowth || 0) + "）");
        tail.push("CK 正常");
        lines.push(tail.join(" · "));

        console.log("[" + HLYL_NAME + "] " + (st.mobile || "") + " " + sub + " 连续" + streak + "天");
        return { ok: sub.indexOf("成功") !== -1 || sub.indexOf("已签到") !== -1, sub: sub, lines: lines };
    } catch (e) {
        if (e && e.authFail) {
            hlylAuthFailNotify(st);
            return { ok: false, sub: "CK 已失效", lines: ["登录态失效（" + hlylSafeText(e, st.token) + "），打开伊利之家小程序进入首页一次自动恢复"] };
        }
        console.log("[" + HLYL_NAME + "] 异常：" + hlylSafeText(e, st.token));
        return { ok: false, sub: "执行异常", lines: ["原因：" + hlylSafeText(e, st.token)] };
    }
}

async function hlylRunTask() {
    const list = hlylLoadAccounts();
    if (!list.length) {
        hlylNotify("未获取 CK", "打开伊利之家小程序进入首页一次即可自动获取登录态（无需手动复制）");
        return;
    }
    const results = [];
    for (let i = 0; i < list.length; i++) {
        const r = await hlylRunAccount(list[i]);
        results.push({ label: "账号" + (i + 1) + (list[i].mobile ? "（" + list[i].mobile + "）" : ""), r: r });
        console.log("[" + HLYL_NAME + "] 账号" + (i + 1) + " " + r.sub + " " + r.lines.join("；"));
    }
    const okCount = results.filter(function (x) { return x.r.ok; }).length;
    const fail = results.filter(function (x) { return !x.r.ok; });
    const title = HLYL_NAME + " " + okCount + "/" + results.length + (fail.length ? " 有失败" : " 全部完成");
    const sub = fail.length ? (fail[0].label + " " + fail[0].r.sub) : results.map(function (x) { return x.r.sub; }).join(" · ");
    const bodyText = results.map(function (x) {
        return x.label + "：" + x.r.sub + (x.r.lines.length ? "\n" + x.r.lines.join("\n") : "");
    }).join("\n");
    try { $notification.post(title, sub, bodyText); } catch (e) {}
}

if (typeof $response !== "undefined" && $response) {
    try { hlylCaptureResponse(); } catch (e) { console.log("[" + HLYL_NAME + "] 响应捕获异常：" + hlylSafeText(e, "")); }
    hlylDone({});
} else if (typeof $request !== "undefined" && $request) {
    try { hlylCaptureRequest(); } catch (e) { console.log("[" + HLYL_NAME + "] 请求捕获异常：" + hlylSafeText(e, "")); }
    hlylDone({});
} else {
    hlylRunTask().then(function () {
        hlylDone();
    }, function (e) {
        try { hlylNotify("签到异常", hlylSafeText(e, "")); } catch (e2) {}
        hlylDone();
    });
}
