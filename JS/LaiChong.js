/*
@Name：莱充每日签到与视频分享任务（Loon 多账号版）
@Author：TG@ZenMoFiShi（原 QX 脚本），Loon 多账号适配
@Notice：仅供个人学习与自用，版权归原作者所有；如有侵权请联系删除，将立即删除相关文件，必要时删库。

[Script]
http-request ^https:\/\/saas\.laichon\.com\/api\/app\/.* script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/LaiChong.js,tag=莱充获取凭证,requires-body=false,timeout=10,enable=true
cron "45 8 * * *" script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/LaiChong.js,tag=莱充签到视频与分享,timeout=600,enable=true

[MitM]
hostname = saas.laichon.com
*/
const LC_NAME = "莱充";
const LC_STORE = "laichon_qx_auth_v1";
const LC_MULTI = "laichon_accounts_multi";
const LC_HOST = "https://saas.laichon.com/api/app";
const LC_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.81(0x1800512c) NetType/WIFI Language/zh_CN";
const LC_REFERER = "https://servicewechat.com/wxa68db1dabe823e7e/668/page-frame.html";
const LC_GAP = 2500;
const LC_VIDEO_GAP = 48000;
const LC_VIDEO_TYPE = 5;
const LC_SHARE_TYPE = 8;
const lcIsRequest = typeof $request !== "undefined" && !!$request;

function lcHeader(headers, name) {
    const keys = Object.keys(headers || {});
    for (let i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === name.toLowerCase()) return String(headers[keys[i]] || "");
    }
    return "";
}

function lcLoadLegacy() {
    try { return JSON.parse($persistentStore.read(LC_STORE) || "{}"); } catch (e) { return {}; }
}
function lcHash(text) {
    let h = 5381; const str = String(text || "");
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(16);
}
function lcAccountKey(auth) {
    if (auth && auth.openid) return "openid:" + auth.openid;
    return "hash:" + lcHash((auth && auth.authorization) || "");
}
function lcSaveAccounts(accounts) { $persistentStore.write(JSON.stringify(accounts), LC_MULTI); }
function lcLoadAccounts() {
    let accounts = [];
    try { const parsed = JSON.parse($persistentStore.read(LC_MULTI) || "[]"); if (Array.isArray(parsed)) accounts = parsed; } catch (e) {}
    accounts = accounts.filter(a => a && a.authorization);
    const legacy = lcLoadLegacy();
    if (legacy && legacy.authorization) {
        const key = lcAccountKey(legacy);
        const idx = accounts.findIndex(a => lcAccountKey(a) === key);
        if (idx < 0) { accounts.push(legacy); lcSaveAccounts(accounts); }
        else if (Number(legacy.updatedAt || 0) > Number(accounts[idx].updatedAt || 0)) { accounts[idx] = legacy; lcSaveAccounts(accounts); }
    }
    return accounts;
}
function lcSleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function lcNotify(title, body) { $notification.post(LC_NAME, title, body || ""); }

function lcError(err) {
    return (err && (err.message || err.error)) || String(err || "未知错误");
}

function lcPoints(data) {
    if (!data) return 0;
    const value = data.points !== undefined ? data.points : data.new_points;
    return Number(value) || 0;
}

function lcCstDate() {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    const z = n => String(n).padStart(2, "0");
    return d.getUTCFullYear() + "-" + z(d.getUTCMonth() + 1) + "-" + z(d.getUTCDate());
}

function lcServerTime(text) {
    if (!text) return 0;
    const value = Date.parse(String(text).replace(" ", "T") + "+08:00");
    return isNaN(value) ? 0 : value;
}

function lcMaybeExpired(err) {
    const text = lcError(err) + " " + ((err && err.code) || "");
    return /401|unauth|token|登录|授权|过期|失效/i.test(text);
}

async function lcApi(auth, path, body) {
    const headers = {
        "content-type": "application/json",
        "Authorization": auth.authorization,
        "Service-Code": auth.serviceCode || "WYC-MI-WEIXIN",
        "openid": auth.openid || "",
        "User-Agent": auth.ua || LC_UA,
        "Referer": LC_REFERER,
        "Accept": "application/json"
    };
    const resp = await new Promise((resolve, reject) => {
        $httpClient.post({ url: LC_HOST + path, headers: headers, body: JSON.stringify(body || {}) }, (err, response, data) => {
            if (err) reject(new Error(String(err)));
            else resolve({ statusCode: (response && (response.status || response.statusCode)) || 0, body: data || "" });
        });
    });
    let obj;
    try { obj = JSON.parse(resp.body || "{}"); } catch (e) {
        throw new Error("HTTP " + resp.statusCode + "，返回非 JSON");
    }
    if (resp.statusCode !== 200) {
        const error = new Error("HTTP " + resp.statusCode + " " + (obj.msg || ""));
        error.code = obj.code;
        throw error;
    }
    if (Number(obj.code) !== 0) {
        const error = new Error(obj.msg || ("业务错误 " + obj.code));
        error.code = obj.code;
        throw error;
    }
    return obj.data || {};
}

async function lcClaim(auth, task) {
    if (!task || Number(task.unclaimed_points) <= 0) return 0;
    const amount = Number(task.unclaimed_points) || 0;
    await lcApi(auth, "/task/claim", { period_id: task.id });
    return amount;
}

async function lcWaitVideoSlot(lastAt) {
    const wait = LC_VIDEO_GAP - (Date.now() - lastAt);
    if (wait > 0) await lcSleep(wait);
    const lastSlot = Math.floor((lastAt + 8 * 3600 * 1000) / 60000);
    while (Math.floor((Date.now() + 8 * 3600 * 1000) / 60000) <= lastSlot) {
        await lcSleep(500);
    }
    await lcSleep(500);
}

async function lcFinishTask(auth, task, isVideo) {
    let current = task;
    let progress = Number(current.current_progress) || 0;
    const target = Number(current.target_progress) || 0;
    let completed = 0;
    let claimed = 0;
    let lastError = "";
    let lastAt = 0;
    if (isVideo && Number(task.current_progress) > 0) {
        const updated = lcServerTime(task.updated_at);
        if (updated && Date.now() - updated < 300000) lastAt = updated;
    }
    const maxAttempts = Math.max(target - progress, 0) + 2;
    let attempts = 0;
    while (progress < target && attempts < maxAttempts) {
        attempts++;
        if (isVideo && lastAt) await lcWaitVideoSlot(lastAt);
        let result;
        try {
            result = await lcApi(auth, "/task/complete", { period_id: current.id });
        } catch (e) {
            lastError = lcError(e);
            if (isVideo && (Number(e.code) === 500 || /HTTP 500/.test(lcError(e))) && attempts < maxAttempts) {
                lastAt = Date.now();
                continue;
            }
            break;
        }
        completed++;
        lastAt = Date.now();
        current = result || current;
        const newProgress = Number(result.current_progress);
        if (!isNaN(newProgress)) progress = newProgress;
        if (Number(result.unclaimed_points) > 0) {
            try { claimed += await lcClaim(auth, result); }
            catch (e) { lastError = "领取：" + lcError(e); }
        }
        if (!isVideo && progress < target) await lcSleep(LC_GAP);
    }
    return { completed: completed, progress: progress, target: target, claimed: claimed, error: lastError };
}

async function lcRunAccount(auth) {
    const lines = [];
    let hasError = false;
    let beforePoints = null;
    try {
        beforePoints = lcPoints(await lcApi(auth, "/task/pointsInfo", {}));
    } catch (e) {
        if (lcMaybeExpired(e)) { lines.push("CK 已失效，请重新打开莱充小程序积分页"); return { lines: lines, hasError: true }; }
        throw e;
    }

    try {
        const sign = await lcApi(auth, "/task/signInfo", {});
        if (sign && sign.id) {
            if (sign.is_signed === true || (Number(sign.current_progress) > 0 && String(sign.updated_at || "").slice(0, 10) === lcCstDate())) {
                lines.push("签到：今日已完成");
            } else {
                try {
                    const result = await lcApi(auth, "/task/complete", { period_id: sign.id });
                    if (Number(result.unclaimed_points) > 0) {
                        try { await lcApi(auth, "/task/claim", { period_id: sign.id }); } catch (e) { hasError = true; }
                    }
                    lines.push("签到：成功");
                } catch (e) {
                    const message = lcError(e);
                    if (/已签|重复|已完成/.test(message)) lines.push("签到：今日已完成");
                    else { lines.push("签到：" + message); hasError = true; }
                }
            }
        } else {
            lines.push("签到：未找到签到任务");
        }
    } catch (e) {
        if (lcMaybeExpired(e)) { lines.push("CK 已失效，请重新打开莱充小程序积分页"); return { lines: lines, hasError: true }; }
        lines.push("签到：" + lcError(e));
        hasError = true;
    }

    async function lcRunKind(type, label, isVideo) {
        let tasks = [];
        try {
            const data = await lcApi(auth, "/task/list", {});
            tasks = (data.doing_tasks || []).filter(t => Number(t.task_type) === type);
        } catch (e) {
            lines.push(label + "：获取任务失败 " + lcError(e));
            hasError = true;
            return;
        }
        if (!tasks.length) { lines.push(label + "：暂无任务"); return; }
        for (let i = 0; i < tasks.length; i++) {
            const task = tasks[i];
            const beforeProgress = Number(task.current_progress) || 0;
            const target = Number(task.target_progress) || 0;
            if (beforeProgress >= target) {
                lines.push(label + "：" + beforeProgress + "/" + target + " 已满");
                continue;
            }
            const result = await lcFinishTask(auth, task, isVideo);
            let line = label + "：" + result.progress + "/" + result.target + "（本轮 " + result.completed + " 次";
            if (result.claimed > 0) line += "，领取 " + result.claimed + " 积分";
            line += "）";
            if (result.progress < result.target) {
                if (result.error) line += " " + result.error;
                hasError = true;
            }
            lines.push(line);
            if (i + 1 < tasks.length) await lcSleep(LC_GAP);
        }
    }

    await lcRunKind(LC_VIDEO_TYPE, "视频任务", true);
    await lcSleep(LC_GAP);
    await lcRunKind(LC_SHARE_TYPE, "分享任务", false);

    try {
        const data = await lcApi(auth, "/task/list", {});
        const pending = (data.doing_tasks || []).filter(t => (Number(t.task_type) === LC_VIDEO_TYPE || Number(t.task_type) === LC_SHARE_TYPE) && Number(t.unclaimed_points) > 0);
        let claimed = 0;
        for (let i = 0; i < pending.length; i++) {
            try { claimed += await lcClaim(auth, pending[i]); } catch (e) { hasError = true; }
        }
        if (claimed > 0) lines.push("补领：" + claimed + " 积分");
    } catch (e) {}

    let afterPoints = beforePoints;
    try { afterPoints = lcPoints(await lcApi(auth, "/task/pointsInfo", {})); } catch (e) {}
    const delta = Math.max(0, afterPoints - beforePoints);
    lines.push("积分：" + beforePoints + " → " + afterPoints + "（+" + delta + "）");
    return { lines: lines, hasError: hasError };
}

async function lcRun() {
    const accounts = lcLoadAccounts();
    if (!accounts.length) {
        lcNotify("尚未获取 CK", "请打开莱充小程序，进入积分任务页面");
        return;
    }
    const sections = [];
    let okCount = 0;
    for (let i = 0; i < accounts.length; i++) {
        let result;
        try { result = await lcRunAccount(accounts[i]); }
        catch (e) { result = { lines: ["任务异常：" + lcError(e)], hasError: true }; }
        if (!result.hasError) okCount++;
        sections.push("[账号 " + (i + 1) + "/" + accounts.length + "]\n" + result.lines.join("\n"));
    }
    lcNotify((okCount === accounts.length ? "每日任务完成" : "每日任务需要关注") + "（" + okCount + "/" + accounts.length + "）", sections.join("\n\n"));
}

if (lcIsRequest) {
    try {
        const authorization = lcHeader($request.headers, "Authorization");
        const openid = lcHeader($request.headers, "openid");
        const serviceCode = lcHeader($request.headers, "Service-Code");
        const ua = lcHeader($request.headers, "User-Agent");
        if (/^bearer\s+\S+/i.test(authorization)) {
            const accounts = lcLoadAccounts();
            const probe = { authorization: authorization, openid: openid };
            const key = lcAccountKey(probe);
            const idx = accounts.findIndex(a => lcAccountKey(a) === key);
            const old = idx >= 0 ? accounts[idx] : {};
            const next = {
                authorization: authorization,
                openid: openid || old.openid || "",
                serviceCode: serviceCode || old.serviceCode || "WYC-MI-WEIXIN",
                ua: ua || old.ua || LC_UA,
                updatedAt: Date.now()
            };
            const changed = idx < 0 || next.authorization !== old.authorization || next.openid !== old.openid || next.serviceCode !== old.serviceCode;
            if (idx >= 0) accounts[idx] = next; else accounts.push(next);
            lcSaveAccounts(accounts);
            $persistentStore.write(JSON.stringify(next), LC_STORE);
            if (changed) {
                let msg = "授权信息已更新，共 " + accounts.length + " 个账号，每日任务将自动执行";
                if (!openid) msg += "（未抓到 openid，按凭据区分，请留意账号数是否正确）";
                lcNotify("CK 已保存", msg);
            }
        }
    } catch (e) { console.log("[莱充] CK 保存失败：" + lcError(e)); }
    $done({});
} else {
    lcRun().catch(e => lcNotify("任务异常", lcError(e))).then(() => $done(), () => $done());
}
