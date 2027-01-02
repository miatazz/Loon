/*
淘宝闪购幸运星（Loon 单账号版）
原作者：Mist，源自 yang7758258/ohhh_QL-Script shangou_daily.js v1.7（2026-12-22，青龙版）
转换说明：业务逻辑、接口、签名与任务顺序与原版一致；仅把 Node/青龙接口换成 Loon 接口，单账号存储（抓到覆盖）。
与原版差异（明示）：移除作者助力 P2P 模块（原版默认先助作者）、住宅代理与平板桥接（Loon 不适用，请求走手机出口）、
环境变量改插件参数（经纬度/城市/夺宝开关）；x5sec 改为抓取时自动存入对应账号。
仅供个人学习与自用，版权归原作者所有；如有侵权请联系删除，将立即删除相关文件，必要时删库。
抓取：开启插件与 MitM 后，打开微信「饿了么」小程序或淘宝闪购，登录后进入会员/幸运星页自动抓 Cookie，重新抓取会覆盖旧账号；旧多账号版已抓的第一个账号自动迁移，不用重抓。
定时 09:20（插件内置 cron，不要再单独加远程定时脚本，会跑两次）。幸运星领奖可能被滑块/风控拦截，通知会如实报。
*/
"use strict";


/* ---------------------------- 常量 ---------------------------- */

const GATEWAY = "waimai-guide.ele.me";
/** 握手接口：必须是业务接口，才能拿到"用户级" _m_h5_tk（公共接口只给游客令牌） */
const PRIME_API = "mtop.alsc.user.session.ele.check";
const APP_KEY = "12574478";
const JSV = "2.7.5";
const SUB_VER = "5.0";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

/** 免单活动（ETMD） */
const ETMD = {
  bizScene: "ETMD",
  version: "1.10.29",
  collectionId: "2602",
  signQuery: ["mtop.koubei.interactioncenter.sign.component.querysigninfo", "1.0", "alscTE55RJS59KBpKaL4kk"],
  signDo: ["mtop.koubei.interactioncenter.sign.component.recordsignin", "1.1", "alscTE55RJS59KBpKaL4kk"],
  home: ["mtop.alsc.interact.et.md.homepage", "1.0", "alsc6AD8Rni21gsqJ5rceg"],
  draw: ["mtop.ele.growth.fission.client.etmd.et.icondraw", "1.0", "alsc6AD8Rni21gsqJ5rceg"],
};

/** 幸运星活动（interact_center） */
const LUCKY = {
  bizScene: "interact_center",
  pageVersion: "1.4.34",
  fallbackCollectionId: "3112",
  home: "mtop.alsc.interact.et.interact.center.homepage",
  signInReceive: "mtop.alsc.interact.playapp.signin.component.signinandreceive",
  signInOnly: "mtop.alsc.interact.playapp.signin.component.recordsignin",
  // 专用签到查询：homepage 里的 signIn 组件会返回 SIGN_IN_QUERY_FAILED，此接口才是数据源
  signQuery: "mtop.alsc.interact.playapp.signin.component.querysignin",
  lotteryDraw: "mtop.alsc.interact.playapp.reward.lottery.draw",
};

/** 任务系统（两活动共用同一套接口） */
const COMMON = {
  timestamp: "mtop.common.gettimestamp",
};

/** 任务系统（两活动共用同一套接口） */
const TASK = {
  query: "mtop.ele.biz.growth.task.core.querytask",
  receive: "mtop.ele.biz.growth.task.core.receivetask",
  pageview: "mtop.ele.biz.growth.task.event.pageview",
  trigger: "mtop.ele.biz.growth.task.event.trigger",
  prize: "mtop.ele.biz.growth.task.core.receiveprize",
};

/** 风控票据（前端包硬编码常量） */
const ASAC = {
  SIGNIN: "alsc3Lhy681SA5TT4iLHgL3",
  PRIZE: "alscadOjfleDPawx9zVoT0",
  PAGEVIEW: "alscFS8BNTO6jivYS7XOAM",
  TRIGGER: "2A21607NIIT1ND5C4YXJ6C",
  LOTTERY: "alscdZLQXT9DEAlXvQQOLO",
  MD_DRAW: "alsc6AD8Rni21gsqJ5rceg",
};

const CPN_CODES = [
  "PLAY_NOTICE_CPN",
  "INTERACT_RESOURCE_CPN",
  "MORE_MENU_CPN",
  "STAR_MSG_CONTENT_CPN",
  "PLAY_RESOURCE_CPN",
  "INTERACT_CENTER_SKIN_COMPONENT",
  "INTERACT_CENTER_BUBBLE",
  "INTERACT_CENTER_LOTTERY",
];

/** 账号级风控特征：命中即本轮停写 */
// 只认"账号级/奖励级"风控，避免把 HAS_SIGN_IN、参数错误等业务提示误判成风控
const RISK_RE = /FAIL_BIZ_USER_RISK|RISK_USER|USER_RISK|risk_check_error|用户存在风险/;
// 明确属于"已被处理过"的业务提示：不算风控
const ALREADY_RE = /HAS_SIGN_IN|ALREADY|REPEAT|已经签到|已签到|重复助力|SHARER_HAVE_VOTED/;
const isRisk = (s) => RISK_RE.test(String(s || ""));

const VERSION = "v1.7-miniprogram-single-fix4";
/* ---------------------------- 配置（全部来自环境变量） ---------------------------- */

const ARG = (typeof $argument === "object" && $argument) || {};
const env = (k, d) => {
  const map = { SHANGOU_LAT: ARG.lat, SHANGOU_LNG: ARG.lng, SHANGOU_CITY_ID: ARG.cityId,
    SHANGOU_LOTTERY: ARG.lottery === true ? "1" : ARG.lottery, SHANGOU_TASKS: ARG.tasks === false ? "off" : ARG.tasks };
  const v = map[k];
  return v === undefined || v === "" || v === null ? d : v;
};
const flag = (k, d) => String(env(k, d)).toLowerCase();

/** 所有可配置项集中在这里：新增功能只加字段，不改散落各处的 env() 调用 */
const CONFIG = {
  cookies: env("SHANGOU_CK", ""),
  lat: Number(env("SHANGOU_LAT", "39.90923")),
  lng: Number(env("SHANGOU_LNG", "116.397428")),
  cityId: Number(env("SHANGOU_CITY_ID", "126")),

  // 请求 UA：默认与饿了么 App 原生请求一致（避免"Windows Chrome 访问 App 会话"被判异常）
  ua: env("SHANGOU_UA", "eleme/60169590 CFNetwork/3896.200.61 Darwin/27.2.0").trim(),

  // 真机身份令牌（领奖/打点必需）
  umt: env("SHANGOU_UMT", "").trim(),
  utdid: env("SHANGOU_UTDID", "").trim(),
  eleUa: env("SHANGOU_ELE_UA", "").trim(),

  /**
   * 人机验证通行证（可选）
   * 幸运星任务接口（bizScene=interact_center）会要求 TMD 滑块。
   * 在任意真机/浏览器上手动过一次后，会种下 x5sec Cookie，
   * 把它填到这里（整段 "x5sec=xxxx" 或只填值都行），脚本会自动并入 Cookie。
   */
  x5sec: env("SHANGOU_X5SEC", "").trim(),

  // 模块开关
  tasks: flag("SHANGOU_TASKS", "on") !== "off",
  lottery: flag("SHANGOU_LOTTERY", "0") === "1",
  push: flag("SHANGOU_PUSH", "on") !== "off",
  p2p: false,   // Loon 版移除作者助力模块（原版默认先助作者）
  debug: flag("SHANGOU_DEBUG", "0") === "1",

  // 数值
  drawMax: Math.max(1, Number(env("SHANGOU_DRAW_MAX", "6")) || 6),
  delay: Math.max(0, Number(env("SHANGOU_DELAY", "8")) || 8),

  // 节奏（毫秒）：浏览打点 / 三方触发 / 领奖，各自一对 min~max 随机
  pace: {
    view: [Number(env("SHANGOU_PACE_VIEW_MIN", "5000")), Number(env("SHANGOU_PACE_VIEW_MAX", "10000"))],
    trigger: [Number(env("SHANGOU_PACE_TRIGGER_MIN", "3000")), Number(env("SHANGOU_PACE_TRIGGER_MAX", "5000"))],
    claim: [Number(env("SHANGOU_PACE_CLAIM_MIN", "2200")), Number(env("SHANGOU_PACE_CLAIM_MAX", "3100"))],
  },




  /**
   * 微信小程序环境伪装（默认 开）
   * 饿了么 H5 网关(appkey 12574478)对桌面/App UA 判 "405::行为受限"，且会触发
   * TMD 滑块(FAIL_SYS_USER_VALIDATE)。改成微信小程序 UA + Referer servicewechat
   * + x-tap:wx + 小程序 x-ele-ua + aladdin 参数并入 data 后，接口才真正放行。
   * （参考 checkinhub 的 eleme.py 实测：UA 不对就一定被拦）
   */
  mp: flag("SHANGOU_MP", "1") !== "0",
  mpAppid: env("SHANGOU_MP_APPID", "wxece3a9a4c82f58c9").trim(),
  mpWxVer: env("SHANGOU_MP_WXVER", "8.0.58").trim(),
  mpVersion: env("SHANGOU_MP_VERSION", "12.8.8").trim(),
};

const DRY = false;
const DRAW_ONLY = false;
const CLAIM_ONLY = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) { console.log(String(msg)); }
/** 按 [min,max] 随机等待 */
function pace(pair) {
  const [a, b] = pair || [2000, 3000];
  const lo = Math.max(200, Math.min(a, b));
  const hi = Math.max(lo, Math.max(a, b));
  return sleep(lo + Math.random() * (hi - lo));
}

/* ---------------------------- 工具 ---------------------------- */

function md5(input) {
  function rl(n, c) { return (n << c) | (n >>> (32 - c)); }
  function add(x, y) { const l = (x & 0xffff) + (y & 0xffff); const m = (x >> 16) + (y >> 16) + (l >> 16); return (m << 16) | (l & 0xffff); }
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = []; for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const bytes = unescape(encodeURIComponent(String(input))).split("").map((c) => c.charCodeAt(0));
  const origLen = bytes.length;
  bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
  const bitLen = origLen * 8;
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = []; for (let i = 0; i < 16; i++) M[i] = bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) | (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = add(add(add(F, A), K[i]), M[g]);
      A = D; D = C; C = B; B = add(B, rl(F, S[i]));
    }
    a0 = add(a0, A); b0 = add(b0, B); c0 = add(c0, C); d0 = add(d0, D);
  }
  return [a0, b0, c0, d0].map((n) => [0, 8, 16, 24].map((sh) => ((n >> sh) & 0xff).toString(16).padStart(2, "0")).join("")).join("");
}

function pad(text, width) {
  const used = [...String(text)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  return String(text) + " ".repeat(Math.max(1, width - used));
}

/** uid 脱敏：保留前 3 位 + **** + 后 2 位（任意长度都适用） */
const maskUid = (v) => {
  const s = String(v || "");
  if (!s) return "";
  if (s.length <= 5) return "***";
  return s.slice(0, 3) + "****" + s.slice(-2);
};

function pickNumber(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isFinite(n) && n !== 0) return n;
  }
  return 0;
}

/* ---------------------------- 传输（Loon $httpClient） ---------------------------- */

function requestOnce(host, pathname, opts) {
  const headers = Object.assign({ "accept": "application/json" }, opts.headers || {});
  return new Promise((resolve, reject) => {
    // Loon 官方文档：timeout 单位毫秒（默认5000）；node 可填 DIRECT 指定直连，避免分流送代理节点
    const req = { url: "https://" + host + pathname, headers, timeout: 15000, node: "DIRECT", "auto-cookie": false };
    const cb = (err, resp, data) => {
      if (err) { reject(new Error(String((err && err.message) || err))); return; }
      const status = (resp && resp.status) || 0;
      let json;
      try { json = JSON.parse(String(data || "")); }
      catch (e) { reject(new Error("响应非 JSON(" + status + ") " + String(data || "").slice(0, 120))); return; }
      const rh = {};
      const rawH = (resp && resp.headers) || {};
      for (const k of Object.keys(rawH)) rh[k.toLowerCase()] = rawH[k];
      if (rh["set-cookie"] && !Array.isArray(rh["set-cookie"])) rh["set-cookie"] = [rh["set-cookie"]];
      resolve({ json, headers: rh, status });
    };
    if ((opts.method || "GET") === "POST") $httpClient.post(Object.assign(req, { body: opts.body || "" }), cb);
    else $httpClient.get(req, cb);
  });
}

async function request(host, pathname, options) {
  const opts = options || {};
  const label = opts.label || (host + pathname.split("?")[0]);
  try {
    return await requestOnce(host, pathname, opts);
  } catch (err) {
    log("[net] " + label + " 失败（" + String((err && err.message) || err).slice(0, 80) + "），重试一次");
    await sleep(800);
    return requestOnce(host, pathname, opts);
  }
}

let requestImpl = request;

/* ---------------------------- mtop 客户端 ---------------------------- */

/** 把 SHANGOU_X5SEC 并入账号 Cookie（已存在则覆盖） */
function withX5sec(cookie, explicit) {
  const v = explicit || CONFIG.x5sec;
  if (!v) return cookie;
  const val = /^x5sec=/.test(v) ? v.slice(6) : v;
  if (!val) return cookie;
  const rest = cookie
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("x5sec="));
  rest.push("x5sec=" + val);
  return rest.join("; ");
}

class Mtop {
  constructor(cookie, opt) {
    this.cookie = withX5sec(String(cookie || "").trim(), opt && opt.x5sec);
    this.lat = Number((opt && opt.lat) || 0);
    this.lng = Number((opt && opt.lng) || 0);
    this.cityId = (opt && opt.cityId) || 0;
    // 真机身份令牌：领奖（receiveprize）必须带 x-umt，否则百川决策直接判 RISK_USER
    const dev = opt || {};
    this.umt = dev.umt || "";
    this.utdid = dev.utdid || "";
    this.eleUa = dev.eleUa || "";
    this.ua = dev.ua || "";
    this.uid = "";
    const uHit = /(?:^|;\s*)UTUSER=([^;]+)/.exec(this.cookie);
    if (uHit) this.uid = uHit[1];
    this.mp = CONFIG.mp;
    if (this.mp) {
      // 每个账号派生一份稳定的"安卓微信小程序设备"（与 App 的 iPad 指纹区分开）
      const h = md5(this.cookie + "|mp");
      const models = ["22081212C", "PHB110", "V2134A", "SM-S9080", "PJZ110", "LIO-AN00", "M2011K2C", "PGT-AN10"];
      const vers = ["13", "12", "14", "11"];
      const model = models[parseInt(h.slice(0, 2), 16) % models.length];
      const aver = vers[parseInt(h.slice(2, 4), 16) % vers.length];
      const appid = CONFIG.mpAppid;
      const wxv = CONFIG.mpWxVer;
      this.ua = "Mozilla/5.0 (Linux; Android " + aver + "; " + model + " Build/TKQ1.220829.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.0.0 Mobile Safari/537.36 XWEB/1160 MMWEBSDK/20230805 MicroMessenger/" + wxv + " WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android";
      this.utdid = (h + h).slice(0, 24);
      this.eleUa = "RenderWay/miniProgram MiniAppId/" + appid + " MiniAppVersion/" + CONFIG.mpVersion + " DeviceId/" + (this.uid || "") + " AppName/Wechat Xiaomi/" + model + "/Android " + aver + " Wechat/" + wxv + " channel/wechat_app subChannel/wechat_app.default Longitude/" + this.lng.toFixed(4) + " Latitude/" + this.lat.toFixed(4);
    }
    this.risky = false;        // 兼容旧判断：任一风控
    this.riskSign = false;     // 仅签到被拦
    this.riskClaim = false;    // 仅领奖被拦
    this.riskDraw = false;     // 仅抽奖被拦
    this.limit405 = false;
    this.dead = false;          // 会话失效（SID 过期 / 未登录）
    this.requests = 0;
  }

  /* ---- cookie ---- */
  get(name) {
    const hit = this.cookie.split(";").map((s) => s.trim()).find((s) => s.startsWith(name + "="));
    return hit ? hit.slice(name.length + 1) : "";
  }

  set(name, value) {
    const parts = this.cookie.split(";").map((s) => s.trim()).filter(Boolean);
    const idx = parts.findIndex((s) => s.split("=")[0] === name);
    if (idx >= 0) parts[idx] = name + "=" + value;
    else parts.push(name + "=" + value);
    this.cookie = parts.join("; ");
  }

  get token() {
    const tk = this.get("_m_h5_tk");
    return tk ? tk.split("_")[0] : "";
  }

  /**
   * 申领 _m_h5_tk。
   *
   * 【重要】必须用"业务接口"握手，不能用公共接口：
   *   - mtop.common.gettimestamp 是匿名接口，下发的是**游客级** _m_h5_tk；
   *   - 拿游客令牌去调签到/领奖等需要身份的业务接口，风控分会被叠加；
   *   - 干净出口 IP 下勉强能过，机房/云服务器 IP 会直接判 USER_RISK。
   * 因此优先用 alsc.user.session.ele.check（业务接口，下发用户级令牌），
   * 公共接口仅作最后兜底。
   */
  async prime(force) {
    if (force) { this.set("_m_h5_tk", ""); this.set("_m_h5_tk_enc", ""); }
    if (this.token) return true;

    const bizPath =
      "/h5/" + PRIME_API + "/1.0/5.0/?jsv=" + JSV + "&appKey=" + APP_KEY +
      "&t=" + Date.now() + "&sign=0&api=" + PRIME_API + "&v=1.0" +
      "&type=originaljson&dataType=json&data=%7B%7D";
    const pubPath =
      "/h5/mtop.common.gettimestamp/1.0/5.0/?jsv=" + JSV + "&appKey=" + APP_KEY +
      "&t=" + Date.now() + "&sign=0&api=mtop.common.gettimestamp&v=1.0" +
      "&type=originaljson&dataType=json&data=%7B%7D";

    for (let i = 0; i < 3; i += 1) {
      // 第一优先：业务接口（用户级令牌）
      try {
        const res = await requestImpl(GATEWAY, bizPath, Object.assign({
          headers: this.headers({ "user-agent": this.ua || CONFIG.ua || UA }), label: GATEWAY + " " + PRIME_API,
        }, this.mp ? { method: "POST", body: "" } : {}));
        this.absorb(res.headers);
      } catch (err) {
        log("[net] 握手 " + PRIME_API + " 失败：" + String((err && err.message) || err).slice(0, 80));
      }
      if (this.token) { log("[令牌] _m_h5_tk 申领成功（业务接口）"); return true; }

      // 兜底：公共接口（游客令牌，仅当业务接口完全拿不到令牌时用）
      if (i >= 1) {
        try {
          const res = await requestImpl(GATEWAY, pubPath, Object.assign({
            headers: this.headers({ "user-agent": this.ua || CONFIG.ua || UA }),
          }, this.mp ? { method: "POST", body: "" } : {}));
          this.absorb(res.headers);
        } catch (err) {
          /* 忽略 */
        }
        if (this.token) { log("[令牌] _m_h5_tk 申领成功（公共接口兜底）"); return true; }
      }
      await sleep(500);
    }
    log("[令牌] _m_h5_tk 申领失败：握手响应未下发令牌（Set-Cookie 未命中）");
    return false;
  }

  /** 统一构造请求头（带上真机令牌，缺一不可） */
  headers(extra) {
    const h = { "cookie": this.cookie, "accept": "application/json" };
    if (this.umt && !this.mp) h["x-umt"] = this.umt;
    if (this.utdid) h["x-utdid"] = this.utdid;
    if (this.eleUa) h["x-ele-ua"] = this.eleUa;
    if (this.mp) {
      h["accept"] = "application/json,text/plain,*/*";
      h["accept-language"] = "zh-CN,zh;q=0.9";
      h["content-type"] = "application/x-www-form-urlencoded";
      h["referer"] = "https://servicewechat.com/" + CONFIG.mpAppid + "/831/page-frame.html";
      h["origin"] = "https://servicewechat.com";
      h["x-tap"] = "wx";
      if (this.uid) h["x-uid"] = this.uid;
    }
    return Object.assign(h, extra || {});
  }

  /** 收 Set-Cookie 里的 _m_h5_tk / _m_h5_tk_enc */
  absorb(headers) {
    // Loon resp.headers 的 set-cookie 可能是合并成一条字符串（多段以逗号连接），
    // 不像 Node 是数组；用正则从整段里提取，避免只取到第一段丢掉 _m_h5_tk
    const raw = (headers && headers["set-cookie"]) || [];
    const text = (Array.isArray(raw) ? raw.join("\n") : String(raw));
    const re = /(?:^|[,;\n]\s*)(_m_h5_tk_enc|_m_h5_tk)=([^;,\s]+)/g;
    let m;
    while ((m = re.exec(text))) { if (m[2]) this.set(m[1], m[2]); }
  }

  /* ---- 请求 ---- */
  async call(api, ver, data, opt) {
    const o = opt || {};
    let payload = typeof data === "string" ? data : JSON.stringify(data);
    if (this.mp && o.aladdin) {
      // 小程序环境：aladdin 投放参数必须同时进 data（biz），否则 CLIENT_PARAM_ALADDIN_DEVICEINFO_ERROR
      const base = typeof data === "string" ? JSON.parse(data) : data;
      payload = JSON.stringify(Object.assign({}, base, {
        platform: "android",
        product: "eleme",
        prodVersion: o.aladdin.prodVersion,
        ttid: o.aladdin.ttid,
        locationInfos: o.aladdin.locationInfos,
      }));
    }
    let last = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const t = String(Date.now());
      const sign = md5(this.token + "&" + t + "&" + APP_KEY + "&" + payload);
      const qs = [
        "jsv=" + JSV,
        "appKey=" + APP_KEY,
        "t=" + t,
        "sign=" + sign,
        "api=" + api,
        "v=" + ver,
        "type=originaljson",
        "dataType=json",
        "data=" + encodeURIComponent(payload),
      ];
      if (o.aladdin) {
        qs.push("platform=android");
        qs.push("product=eleme");
        qs.push("prodVersion=" + o.aladdin.prodVersion);
        qs.push("ttid=" + encodeURIComponent(o.aladdin.ttid));
        qs.push("locationInfos=" + encodeURIComponent(o.aladdin.locationInfos));
      }
      const pathname = "/h5/" + api + "/" + ver + "/" + SUB_VER + "/?" + qs.join("&");

      const headers = this.headers({ "user-agent": o.ua || this.ua || CONFIG.ua || UA });
      if (o.asac) headers.asac = o.asac;
      if (this.mp) headers["x-eleme-requestid"] = Array.from({length:32},()=>"0123456789ABCDEF"[Math.floor(Math.random()*16)]).join("") + "|" + t;

      this.requests += 1;
      let res;
      try {
        res = await requestImpl(GATEWAY, pathname, this.mp ? { headers, method: "POST", body: "", label: GATEWAY + " " + api } : { headers, label: GATEWAY + " " + api });
      } catch (err) {
        const msg = String((err && err.message) || err).slice(0, 100);
        log("[net] " + api + " 网络失败（已重试）：" + msg);
        return { ok: false, ret: "网络异常 " + api + "：" + msg, data: {}, raw: {}, networkError: true };
      }
      this.absorb(res.headers);

      const body = res.json || {};
      const ret = Array.isArray(body.ret) ? body.ret[0] || "" : String(body.ret || "");
      last = { ok: ret.startsWith("SUCCESS"), ret, raw: body, data: (body.data && body.data.data) || body.data || {} };

      if (/SESSION_EXPIRED|NOT_LOGIN|USER_STATUS_ERROR/i.test(ret)) {
        this.dead = true;       // Cookie 已失效，继续请求只会加重风控，立即停
        return last;
      }
      if (/TOKEN_EMPTY|TOKEN_EXOIRED|TOKEN_EXPIRED/i.test(ret)) {
        // 首次请求必然拿不到 token：调业务接口握手拿用户级 _m_h5_tk 后重试
        await this.prime(true).catch(() => {});
        await sleep(400);
        continue;
      }
      // 风控分级：只标对应能力，不整轮中止
      //   signin.*  → riskSign（签到被拦，但任务/领奖可能还能做）
      //   receiveprize → riskClaim（领奖被拦，打点继续）
      const riskHit = isRisk(ret) ||
        (!ALREADY_RE.test(ret) && /RISK_USER|FAIL_BIZ_USER_RISK|USER_RISK/.test(JSON.stringify(last.data).slice(0, 400)));
      if (riskHit) {
        const isSignApi = /signin|sign\.component|signinfo/i.test(api);
        const isClaimApi = /receiveprize/i.test(api);
        if (isSignApi) this.riskSign = true;
        else if (isClaimApi) { this.riskClaim = true; this.risky = true; }
        else this.risky = true;
        if (CONFIG.debug) log("[risk] " + api + " sign=" + isSignApi + " claim=" + isClaimApi + " -> " + String(ret).slice(0, 70));
      }
      return last;
    }
    return last || { ok: false, ret: "无响应", data: {}, raw: {} };
  }

  /* ---- 公共参数 ---- */
  get aladdin() {
    const loc = JSON.stringify({ lng: this.lng, lat: this.lat });
    return {
      prodVersion: "12.8.8",
      ttid: "android@eleme_android_12.8.8",
      locationInfos: JSON.stringify([loc]),
    };
  }

  get locInfo() {
    return JSON.stringify([JSON.stringify({ lng: this.lng, lat: this.lat })]);
  }
}

/* ---------------------------- 抽奖记账 ---------------------------- */

const STORE = { read: (k) => { try { return $persistentStore.read(k); } catch (e) { return null; } }, write: (v, k) => { try { $persistentStore.write(v, k); } catch (e) {} } };

/** 从 icondraw 回包里抽奖品信息（不同期结构不同，逐层兜底） */
function parseDrawPrize(data) {
  const d = data || {};
  const win = d.popupShareWinV2 || {};
  const cards = d.mainCard || d.cardList || [];
  const first = Array.isArray(cards) ? cards[0] || {} : {};
  const name = win.prizeName || first.couponName || first.cardName || d.prizeName || "";
  const amount = win.prizeValue || first.amount || first.number || "";
  const type = win.drawResult || first.showStatus || d.cardType || "";
  return {
    name: String(name || "").trim(),
    amount: String(amount || "").trim(),
    type: String(type || "").trim(),
    code: String(d.errorCode || "").trim(),
  };
}

/** 抽奖成功即落盘，便于事后核对"抽到了什么" */
function recordDraw(uid, prize) {
  let list = [];
  try { list = JSON.parse(STORE.read("shangou_draws_v1") || "[]"); } catch (err) { list = []; }
  if (!Array.isArray(list)) list = [];
  list.push({ at: new Date().toISOString(), uid: uid || "", name: prize.name, amount: prize.amount, type: prize.type });
  STORE.write(JSON.stringify(list.slice(-200)), "shangou_draws_v1");
}

/* ---------------------------- 日内状态 ---------------------------- */


function loadState() {
  try {
    const st = JSON.parse(STORE.read("shangou_state_v1") || "null");
    if (st && st.date === today()) return st;
  } catch (err) {}
  return { date: today(), prizeRisk: false };
}

function saveState(st) {
  STORE.write(JSON.stringify(Object.assign({ date: today() }, st)), "shangou_state_v1");
}

/* 跨天持久缓存：copyId 是活动期固定值，签到组件查询失败时用它兜底 */
function loadCache() {
  try {
    const o = JSON.parse(STORE.read("shangou_cache_v1") || "null");
    return o && typeof o === "object" ? o : {};
  } catch (err) { return {}; }
}
function saveCache(o) { STORE.write(JSON.stringify(o), "shangou_cache_v1"); }

function today() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
}

/* ---------------------------- 任务引擎 ---------------------------- */

function stageState(task) {
  const stages = task.missionStageDTOS || [];
  for (let i = 0; i < stages.length; i += 1) {
    const st = stages[i] || {};
    const sa = st.sourceAction || {};
    // FAIL 是可重试的：服务端允许对已 FAIL 的阶段再次领奖（实测 9 个全部补领成功）
    const claimable =
      st.status === "FINISH" &&
      st.rewardStatus !== "SUCCESS" &&
      sa.actionSubtype !== "NO_REWARD" &&
      sa.actionSubSubType !== "REWARD_SEND_AUTO" &&
      sa.actionSubSubType !== "NOTIFY_REACH_STAGE";
    if (claimable) return { index: i, stage: st };
  }
  return null;
}

const actionType = (task) => ((task.actionConfig || {}).actionType || "").toUpperCase();

async function runTaskScene(client, scene, onProgress) {
  const progress = typeof onProgress === "function" ? onProgress : () => {};
  const lines = [];
  const aladdin = client.aladdin;
  const biz = scene.bizScene;

  const body = {
    bizScene: biz,
    accountPlan: "HAVANA_COMMON",
    longitude: client.lng,
    latitude: client.lat,
    locationInfos: client.locInfo,
    missionCollectionId: scene.collectionId,
    launchChannels: "[]",
  };

  if (DRY) return { tasks: 0, done: 0, claimed: 0, reward: 0, note: "dry" };
  // 签到被拦不影响任务；只有领奖被拦才跳过领奖，打点继续
  if (client.risky && client.riskClaim) {
    // 仍允许打点，领奖环节会自动跳过
  }

  const first = await client.call(TASK.query, "1.0", body, { aladdin });
  if (!first.ok) {
    const ret = String(first.ret || "");
    const punish = ((first.data && first.data.url) || "").toString();
    if (/USER_VALIDATE/.test(ret)) {
      // 打印一次性验证链接：在真机/浏览器打开并完成滑动，即可拿到 x5sec
      if (punish) {
        log("│ · 如需自动跑幸运星任务：把下面链接在手机/浏览器打开，完成滑动后");
        log("│   完成滑动后重新打开饿了么小程序，插件会自动抓取新的 x5sec");
        log("│   " + punish);
      }
      return {
        tasks: 0, done: 0, claimed: 0, reward: 0,
        needCaptcha: true,
        captchaUrl: punish,
        note: "任务接口要求人机验证（TMD滑块）",
      };
    }
    if (/CLIENT_PARAM_ALADDIN/i.test(ret)) {
      return { tasks: 0, done: 0, claimed: 0, reward: 0, note: "缺少 aladdin 投放参数（platform/ttid/locationInfos）" };
    }
    return { tasks: 0, done: 0, claimed: 0, reward: 0, note: ret.slice(0, 60) };
  }

  const list = first.data.mlist || [];
  if (!list.length) {
    return { tasks: 0, done: 0, claimed: 0, reward: 0,
      note: "ret=" + String(first.ret).slice(0, 40) + " keys=" + Object.keys(first.data || {}).slice(0, 6).join(",") };
  }
  let acted = 0;
  let skipped405 = 0;
  const acts = [];          // 本轮实际打点/触发成功的任务（用于日志与推送）

  for (const task of list) {
    // 打点不因风控中断：只有 405 连续限流才停
    const type = actionType(task);
    const kv = (task.actionConfig || {}).actionValue || {};

    if (CLAIM_ONLY) continue;   // 只领奖模式：跳过所有打点/触发

    if (type === "PAGEVIEW") {
      // 前端真实构造：sync + viewTime=pageStageTime + asac 放 data，缺一个都只是 SUCCESS 不推进状态
      const stageTime = parseInt(kv.pageStageTime, 10);
      const payload = {
        sync: true,
        bizScene: biz,
        accountPlan: "HAVANA_COMMON",
        longitude: client.lng,
        latitude: client.lat,
        locationInfos: client.locInfo,
        collectionId: task.missionCollectionId,
        missionId: task.missionDefId,
        pageFrom: kv.pageSpm || "",
        actionCode: "PAGEVIEW",
        viewTime: String(Number.isFinite(stageTime) && stageTime > 0 ? stageTime : 15),
        asac: ASAC.PAGEVIEW,
      };
      if (task.instanceId) payload.instanceId = task.instanceId;
      const r = await client.call(TASK.pageview, "1.1", payload, { aladdin, asac: ASAC.PAGEVIEW });
      if (r.ok) {
        acted += 1;
        const nm = (task.name || task.showTitle || String(task.missionDefId)).slice(0, 16);
        acts.push({ name: nm, type: "浏览" });
        progress({ type: "act", name: nm });
      }
      else if (/405|行为受限/i.test(r.ret)) {
        // 405 多为单任务维度，跳过它继续跑其余任务（不再因连续 3 次整轮停）
        client.limit405 = true;
        skipped405 += 1;
        if (skipped405 >= 20) {
          lines.push("打点被限流 20 次，本轮停止打点");
          break;
        }
      } else if (isRisk(r.ret)) {
        // 打点被风控：记下继续下一个任务，不整轮中断
        client.risky = true;
        skipped405 += 1;
      }
      // 打点限速：默认 5–10 秒随机（可用 SHANGOU_PACE_VIEW_MIN/MAX 调整）
      await pace(CONFIG.pace.view);
      continue;
    }

    if (type === "THIRD") {
      // 三方任务 trigger 的 bizScene 规则（实测验证）：
      //   1) 换量/浏览类（scenceCode inter_change / commercial_click）→ bizScene = missionDefId
      //   2) commercial_click 需按 finalStageCount 触发多次（如 3 次）
      //   3) 商业付费类（闲鱼小游戏/飞猪/滴滴）回 417 时改用 scenceCode 重试
      const av = (task.actionConfig || {}).actionValue || {};
      const scenceCode = av.scenceCode || "";
      const finalStage = Number(av.finalStageCount) || 1;
      let bizScene = String(task.missionDefId);
      let done = false;
      for (let k = 0; k < finalStage; k += 1) {
        const now = Date.now();
        const payload = {
          bizScene: bizScene,
          latitude: client.lat,
          longitude: client.lng,
          riskScene: "duobao_external",
          eventType: "THIRD",
          eventSubType: "EVENT_FINISH",
          eventId: now,
          eventIdemPotent: now,
          eventTime: now,
          triggerType: "SYNC",
          collectionId: String(task.missionCollectionId),
          missionId: String(task.missionDefId),
          missionXId: task.missionXId || "",
          accountPlan: "HAVANA_COMMON",
          locationInfos: client.locInfo,
        };
        const r = await client.call(TASK.trigger, "1.1", payload, { aladdin, asac: ASAC.TRIGGER });
        if (/417/.test(String(r.ret || "")) && scenceCode && bizScene !== scenceCode) {
          bizScene = scenceCode;      // 商业付费类改走 scenceCode
          k -= 1;
          await sleep(2000);
          continue;
        }
        if (r.ok) done = true;
        else if (/405|行为受限/.test(r.ret)) break;   // 仅跳出该任务的 bizScene 重试，不影响其他任务
        else if (isRisk(r.ret)) { client.risky = true; break; }
        // 触发类放慢：默认 3–5 秒
        await pace(CONFIG.pace.trigger);
      }
      if (done) {
        acted += 1;
        const nm2 = (task.name || task.showTitle || String(task.missionDefId)).slice(0, 16);
        acts.push({ name: nm2, type: "互动" });
        progress({ type: "act", name: nm2, sub: "互动" });
      }
    }
  }

  // 服务端状态是异步落库的，稍等再重查，否则会误判"打完还是 RUNNING"
  await sleep(2500);

  // 重新拉一次，拿最新完成状态
  let rewardTotal = 0;
  let claimed = 0;
  let claimBlocked = 0;     // 被风控挡下的领奖数（继续尝试其他任务）
  const details = [];
  // 有真机令牌时不再受"当日风控"标记限制（该标记只用于无令牌场景防刷）
  const state = client.umt ? { date: today(), prizeRisk: false } : loadState();
  if (state.prizeRisk && !client.umt) {
    return { tasks: list.length, done: acted, claimed: 0, reward: 0, note: "今日领奖已被风控，跳过" };
  }
  {
    const second = await client.call(TASK.query, "1.0", body, { aladdin });
    const fresh = (second.data && second.data.mlist) || [];
    if (CONFIG.debug) {
      const st2 = fresh.map((t) => {
        const s = (t.missionStageDTOS || [{}])[0] || {};
        return (t.name || "").slice(0, 8) + "=" + (s.status || "?") + "/" + (s.rewardStatus || "?");
      });
      log("[claim-q] ok=" + second.ok + " ret=" + String(second.ret).slice(0, 40) + " n=" + fresh.length + " | " + st2.join(", ").slice(0, 500));
    }
    for (const task of fresh) {
      const hit = stageState(task);
      if (!hit) continue;
      const st = hit.stage;
      const payload = {
        missionCollectionId: task.missionCollectionId,
        missionId: task.missionDefId,
        missionXId: task.missionXId,
        extInfo: JSON.stringify({ triggerScene: "MISSION_LIST" }),
        asac: ASAC.PRIZE,
        bizScene: biz,
        accountPlan: "HAVANA_COMMON",
        latitude: client.lat,
        longitude: client.lng,
        locationInfos: client.locInfo,
      };
      if (task.instanceId) payload.instanceId = task.instanceId;
      if (st.stageCount) payload.count = st.stageCount;
      if (st.stageSum) payload.sum = st.stageSum;

      const r = await client.call(TASK.prize, "1.0", payload, { aladdin, asac: ASAC.PRIZE });
      if (r.ok) {
        claimed += 1;
        const stars = (st.rewards || []).reduce((n, it) => n + pickNumber(it.value), 0);
        rewardTotal += stars;
        const nm3 = (task.name || task.showTitle || String(task.missionDefId)).slice(0, 18);
        details.push({ name: nm3, stars });
        progress({ type: "claim", name: nm3, stars });
      } else if (isRisk(JSON.stringify(r.data))) {
        // 领奖被风控：记录后**继续尝试下一个**（不再整轮中断）
        client.riskClaim = true;
        claimBlocked += 1;
        if (CONFIG.debug) log("[risk-claim] " + (task.name || task.missionDefId) + " -> " + JSON.stringify(r.data).slice(0, 160));
        if (!client.umt) saveState({ prizeRisk: true });
      } else if (CONFIG.debug) {
        log("[claim-fail] " + (task.name || task.missionDefId) + " -> " + String(r.ret).slice(0, 70) + " | " + JSON.stringify(r.data).slice(0, 140));
      }
      // 领奖间隔：默认 2.2–3.1 秒（短窗口连领会被判 RISK_USER）
      await pace(CONFIG.pace.claim);
    }
  }

  const noteClaim = claimBlocked ? "领奖被拦 " + claimBlocked + " 项（已尽力尝试）" : "";
  return { tasks: list.length, done: acted, claimed, reward: rewardTotal, details, acts,
    blocked: claimBlocked, note: noteClaim };
}

/* ---------------------------- 单账号流程 ---------------------------- */

class Account {
  constructor(raw) {
    const o = (raw && typeof raw === "object") ? raw : {};
    const cookie = String(o.cookie || "").trim();
    this.client = new Mtop(cookie, {
      lat: CONFIG.lat, lng: CONFIG.lng, cityId: CONFIG.cityId,
      umt: o.umt || CONFIG.umt, utdid: o.utdid || CONFIG.utdid,
      eleUa: o.eleUa || CONFIG.eleUa, ua: o.ua || CONFIG.ua, x5sec: o.x5sec || "",
    });
    const unb = /unb=(\d+)/.exec(cookie);
    this.uid = o.id || (unb ? unb[1] : "");
    this.alias = o.alias || maskUid(this.uid) || "账号";
    this.raw = o;
  }

  async run() {
    const c = this.client;
    const out = [];
    // 实时输出：每产生一行立刻写日志（不再等整轮跑完）
    log("");
    log("┌─ 淘宝闪购 · " + this.alias + " " + "─".repeat(30));
    const push = (line) => {
      out.push(line);
      log("│ " + (ICON[line.kind] || "·") + " " + pad(line.name, 12) + line.text);
      return line;
    };
    await c.prime();

    /* ---------------- 免单 ---------------- */
    const mdSign = await c.call(ETMD.signQuery[0], ETMD.signQuery[1], {
      bizScene: ETMD.bizScene,
      latitude: c.lat,
      longitude: c.lng,
    }, { asac: ETMD.signQuery[2] });

    if (c.dead) {
      return {
        lines: [{ name: "会话", text: "Cookie 已失效（" + String(mdSign.ret).slice(0, 30) + "），请重新打开饿了么小程序抓取", kind: "warn" }],
        requests: c.requests,
        risky: false,
      };
    }

    const signData = (mdSign.data && mdSign.data.data) || mdSign.data || {};
    let signText = "";
    if (!mdSign.ok) {
      signText = "查询失败 " + mdSign.ret.slice(0, 40);
    } else if (signData.signIn) {
      const cycle = pickNumber((signData.extInfo || {}).signInCycleDays, 5);
      const dayIdx = pickNumber(signData.index, 1);
      const total = pickNumber((signData.extInfo || {}).signInTotalreward, 0);
      signText = "今日已签到（连签第 " + dayIdx + "/" + cycle + " 天" + (total ? "，本轮累计 " + total + " 次机会" : "") + "）";
    } else if (DRY) {
      signText = "待签到（dry 未提交）";
    } else {
      const rs = await c.call(ETMD.signDo[0], ETMD.signDo[1], {
        bizScene: ETMD.bizScene,
        latitude: c.lat,
        longitude: c.lng,
      }, { asac: ETMD.signDo[2] });
      const rsData = (rs.data && rs.data.data) || rs.data || {};
      if (rs.ok) {
        const cycle = pickNumber((signData.extInfo || {}).signInCycleDays, 5);
        const dayIdx = pickNumber(signData.index, (signData.signInPrizeList || []).filter((x) => x && x.today).length || 1, 1);
        const gain = pickNumber((signData.extInfo || {}).remainToBounty, 1);
        const total = pickNumber((signData.extInfo || {}).signInTotalreward, 0);
        signText = "签到成功：连签第 " + dayIdx + "/" + cycle + " 天，今日 +" + gain + " 次机会" + (total ? "（本轮累计 " + total + " 次）" : "");
      } else if (ALREADY_RE.test(JSON.stringify(rsData) + rs.ret)) {
        signText = "今日已签到";
      } else if (isRisk(JSON.stringify(rsData) + " " + rs.ret)) {
        signText = "签到被拦（" + String(rsData.errorMsg || rs.ret).slice(0, 24) + "），下轮重试";
      } else {
        signText = "签到失败 " + ((rsData.errorMsg || rs.ret) + "").slice(0, 30);
      }
    }
    push({ name: "免单签到", text: signText, kind: signText.includes("成功") || signText.includes("已签") ? "ok" : "warn" });

    const home = await c.call(ETMD.home[0], ETMD.home[1], {
      bizScene: ETMD.bizScene,
      version: ETMD.version,
      latitude: c.lat,
      longitude: c.lng,
    }, { asac: ETMD.home[2] });
    const homeData = (home.data && home.data.data) || home.data || {};
    const mainPage = (homeData.mainPage && homeData.mainPage.data) || {};
    const tips = mainPage.mainCardTips || "";
    const collectionId = mainPage.missionCollectionId || ETMD.collectionId;

    // 机会数：主页文案有 "可抽N次" / "当前还有N次" / "还有N次" 三种形态
    const homeText = JSON.stringify(mainPage || {});
    const chanceHit = /可抽(\d+)次/.exec(homeText)
      || /当前还有(\d+)次/.exec(homeText)
      || /还有(\d+)次/.exec(homeText)
      || /(\d+)次抽奖机会/.exec(homeText);
    const chances = chanceHit ? Number(chanceHit[1]) : 0;

    let draws = 0;
    let drawNote = tips || "无提示";
    const won = [];
    const drawLog = [];       // 逐次抽奖结果
    if (!DRY && chances > 0) {
      const maxDraw = CONFIG.drawMax;
      for (let i = 0; i < maxDraw; i += 1) {
        const r = await c.call(ETMD.draw[0], ETMD.draw[1], {
          bizScene: ETMD.bizScene,
          version: ETMD.version,
          latitude: c.lat,
          longitude: c.lng,
          cityId: c.cityId,
          districtId: 0,
          provinceId: 0,
          token: "",
        }, { asac: ETMD.draw[2] });
        const d = (r.data && r.data.data) || r.data || {};
        if (r.ok && !d.errorCode) {
          draws += 1;
          const prize = parseDrawPrize(d);
          const label = prize.name
            ? prize.name + (prize.amount ? " ×" + prize.amount : "")
            : "已抽（服务端未回奖品名）";
          won.push(label);
          recordDraw(this.uid, prize);
          drawLog.push("第 " + draws + " 次：" + label);
          await sleep(900 + Math.random() * 600);
          continue;
        }
        const code = String(d.errorCode || "");
        drawNote = code === "25" ? "抽奖机会已用尽"
          : code === "23" ? "今日免单券已抽完"
          : /抽完|NO_COUPON_LEFT/.test(JSON.stringify(d)) ? "今日免单券已抽完"
          : d.errorMsg || code || r.ret;
        if (isRisk(JSON.stringify(d))) c.riskDraw = true;
        break;
      }
    }
    // 机会为 0 时也探一次，拿到服务端真实原因（25 机会不足 / 23 券池抽完）
    if (!DRY && chances === 0) {
      const probe = await c.call(ETMD.draw[0], ETMD.draw[1], {
        bizScene: ETMD.bizScene,
        version: ETMD.version,
        latitude: c.lat,
        longitude: c.lng,
        cityId: c.cityId,
        districtId: 0,
        provinceId: 0,
        token: "",
      }, { asac: ETMD.draw[2] });
      const pd = (probe.data && probe.data.data) || probe.data || {};
      const code = String(pd.errorCode || "");
      drawNote = code === "25" ? "服务端：机会不足(25)"
        : code === "23" ? "服务端：今日券池已抽完(23)"
        : pd.errorMsg || code || drawNote;
    }

    push({
      name: "免单抽奖",
      text: draws > 0
        ? "共抽 " + draws + " 次｜" + String(drawNote).slice(0, 18)
        : (chances > 0 ? "机会 " + chances + " 次未成：" + String(drawNote).slice(0, 20)
                       : "今日 0 次机会（" + String(drawNote).slice(0, 18) + "）"),
      kind: draws > 0 ? "ok" : "info",
    });
    // 逐次列出：每一抽抽到了什么
    for (const line of drawLog) push({ name: "　└ 抽奖", text: line, kind: "ok" });

    /* ---------------- 幸运星 ---------------- */
    const luckyHome = await c.call(LUCKY.home, "1.0", {
      bizScene: LUCKY.bizScene,
      version: LUCKY.pageVersion,
      latitude: c.lat,
      longitude: c.lng,
      cpnCodes: JSON.stringify(CPN_CODES),
    });
    const lh = (luckyHome.data && luckyHome.data.data) || luckyHome.data || {};
    const star = Number((((lh.property || {}).data || {}).STAR || {}).amount || 0);

    // 签到：两种模式都要覆盖
    //   SIGNIN_AND_RECEIVE  → signinandreceive（签到并领奖）
    //   RECEIVE_AND_SIGNIN  → recordsignin（本身即发放奖励，再调 signinandreceive 会报"不支持独立领奖"）
    // 先用专用接口 querysignin 取签到数据；homepage 的 signIn 组件常返回 SIGN_IN_QUERY_FAILED
    const sq = await c.call(LUCKY.signQuery, "1.0", {
      bizScene: LUCKY.bizScene, latitude: c.lat, longitude: c.lng,
    }, { asac: ASAC.PAGEVIEW });
    // 双源取签到数据：homepage signIn 组件（Python 实测版 v1.6.2 取 copyId 处）+
    // querysignin 专用接口；任一源有今日数据就用，copyId 两源互补
    const unwrapSign = (mod) => {
      if (!mod || typeof mod !== "object") return {};
      if (mod.data && typeof mod.data === "object" && (mod.data.signInQueryPrizeDTOS || mod.data.extInfo)) return mod.data;
      if (mod.signInQueryPrizeDTOS || mod.extInfo) return mod;
      if (mod.data && typeof mod.data === "object") return mod.data;
      return {};
    };
    const homeSd = unwrapSign(lh.signIn);
    const sqSd = unwrapSign(sq.data);
    const pickToday = (d) => (d.signInQueryPrizeDTOS || []).find((x) => x && x.today) || {};
    const homeToday = pickToday(homeSd);
    const sqToday = pickToday(sqSd);
    const sd = Object.keys(sqToday).length ? sqSd : homeSd;
    const signPayload = Object.keys(sqToday).length ? sqToday : homeToday;
    const strategy = sd.signInRewardStrategy || homeSd.signInRewardStrategy || sqSd.signInRewardStrategy || "";
    const liveCopyId = ((signPayload.extInfo || {}).copyId) || (sd.extInfo || {}).copyId ||
      ((homeToday.extInfo || {}).copyId) || (homeSd.extInfo || {}).copyId ||
      ((sqToday.extInfo || {}).copyId) || (sqSd.extInfo || {}).copyId || "";
    const cache = loadCache();
    if (liveCopyId && cache.copyId !== liveCopyId) {
      cache.copyId = liveCopyId;
      saveCache(cache);
    }
    const copyId = liveCopyId || cache.copyId || "";
    let luckySign = "今日无签到模块";

    if (signPayload.signIn) {
      const dayIdx = pickNumber(signPayload.dayNo, 1);
      const cycle = pickNumber((sd.extInfo || {}).signInCycleDays, 0);
      const gotValue = (((signPayload.extInfo || {}).stageAward || [])[0] || {}).value || "";
      luckySign = "今日已签到（连签第 " + dayIdx + " 天" + (cycle > 1 ? "，周期 " + cycle + " 天" : "") +
        (gotValue ? "，今日奖励 " + gotValue + " 星" : "") + "）";
    } else if (DRY) {
      luckySign = "待签到（dry 未提交）";
    } else if (!c.riskSign) {
      // 无 copyId 也直连签到接口试（Python 实测版行为）：payload 只带
      // bizScene+坐标(+copyId)，额外带 actCode/sceneCode/prizeMark/signInDay
      // 现在会报 FAIL_BIZ_REWARD_MODE_NOT_SIGNIN_AND_RECEIVE（2026-12-12 实测）
      const payload = { bizScene: LUCKY.bizScene, latitude: c.lat, longitude: c.lng };
      if (copyId) payload.copyId = copyId;
      const order = strategy === "SIGNIN_AND_RECEIVE"
        ? [LUCKY.signInReceive, LUCKY.signInOnly]
        : [LUCKY.signInOnly, LUCKY.signInReceive];
      let lastMsg = "";
      for (const api of order) {
        const r = await c.call(api, "1.0", payload, { asac: ASAC.SIGNIN });
        const d = (r.data && r.data.data) || r.data || {};
        if (r.ok) {
          const rewards = d.rewards || [];
          const sum = rewards.reduce((n, it) => n + pickNumber(it.equityValue, it.prizeValue, it.value), 0);
          const dayIdx = pickNumber(signPayload.dayNo, d.signInIndex, 1);
          const cycle = pickNumber((sd.extInfo || {}).signInCycleDays, 0);
          luckySign = "签到成功：连签第 " + dayIdx + " 天" + (cycle > 1 ? "（周期 " + cycle + " 天）" : "") + "，今日 +" + sum + " 星";
          break;
        }
        lastMsg = [d.errorMsg, d.errorCode, r.ret].filter(Boolean).join(" | ");
        if (/ALREADY|已签到|REPEAT|HAS_SIGN/i.test(lastMsg)) { luckySign = "今日已签到"; break; }
        if (isRisk(lastMsg)) { luckySign = "签到被拦（" + lastMsg.slice(0, 20) + "），下轮重试"; break; }
        if (/REWARD_MODE|不支持独立领奖|ILLEGAL_ARGUMENT/i.test(lastMsg)) continue;
        luckySign = "签到未成 " + lastMsg.slice(0, 26);
        break;
      }
      if (!luckySign || luckySign === "今日无签到模块") luckySign = "签到未成 " + lastMsg.slice(0, 26);
    }
    push({ name: "幸运星签到", text: luckySign, kind: luckySign.includes("成功") || luckySign.includes("已签") ? "ok" : "warn" });

    if (DRAW_ONLY) {
      return { lines: out, requests: c.requests, risky: c.risky };
    }

    /* 任务 */
    let taskText = "已关闭";
    if (CONFIG.tasks) {
      const cid = (((lh.resource || {}).data || {}).INTERACT_RESOURCE_CPN || [])[0];
      const collection = (cid && cid.missionCollectionId) || LUCKY.fallbackCollectionId;
      const onProg = (e) => {
        if (e.type === "act") log("│ · 打点 " + e.name + (e.sub ? "（" + e.sub + "）" : ""));
        else if (e.type === "claim") log("│ · 领奖 " + e.name + (e.stars ? " +" + e.stars + " 星" : ""));
      };
      log("│ · 开始幸运星任务…");
      const r1 = await runTaskScene(c, { bizScene: LUCKY.bizScene, collectionId: collection }, onProg);
      if (r1.needCaptcha && !DRY) {
        push({
          name: "幸运星任务",
          text: CONFIG.x5sec
            ? "滑块验证未通过（已存 x5sec 可能过期，请手动过滑块后重开小程序抓取）"
            : "接口要求滑块验证；在手机上手动过一次滑块后重新打开饿了么小程序抓取 x5sec 即可恢复",
          kind: "warn",
        });
      } else if (!r1.tasks && r1.note && !DRY) {
        push({ name: "任务诊断", text: String(r1.note).slice(0, 60), kind: "info" });
      }
      await sleep(900);
      log("│ · 开始免单任务…");
      const r2 = await runTaskScene(c, { bizScene: ETMD.bizScene, collectionId: collectionId }, onProg);
      taskText = "幸运星 " + r1.done + " 项/领 " + r1.claimed + "，免单 " + r2.done + " 项/领 " + r2.claimed +
        (r1.reward ? "，+" + r1.reward + " 星" : "");

      // 幸运星：完成清单 + 每个任务多少星
      const luckyGain = (r1.details || []).filter((x) => x && x.stars > 0).sort((a, b) => b.stars - a.stars);
      push({
        name: "幸运星任务",
        text: "完成 " + (r1.acts || []).length + " 项｜领奖 " + luckyGain.length + " 项" +
          (r1.reward ? "｜共 +" + r1.reward + " 星" : "") +
          (r1.blocked ? "｜领奖被拦 " + r1.blocked + " 项" : "") + (c.limit405 ? "｜打点限流" : ""),
        kind: "info",
      });
      for (const item of luckyGain.slice(0, 20)) {
        push({ name: "　└ " + item.name, text: "+" + item.stars + " 星", kind: "ok" });
      }
      const luckyActOnly = (r1.acts || []).filter((a) => !luckyGain.some((g) => g.name === a.name));
      if (luckyActOnly.length) {
        push({
          name: "　└ 已完成未计星",
          text: luckyActOnly.slice(0, 8).map((a) => a.name).join("、") +
            (luckyActOnly.length > 8 ? " 等 " + luckyActOnly.length + " 项" : ""),
          kind: "info",
        });
      }

      // 免单：完成清单 + 每项奖励（免单卡）
      const mdGain = (r2.details || []).filter((x) => x && x.stars > 0);
      push({
        name: "免单任务",
        text: "完成 " + (r2.acts || []).length + " 项｜领奖 " + mdGain.length + " 项" +
          (mdGain.length ? "｜获免单卡 " + mdGain.reduce((n, x) => n + x.stars, 0) + " 张" : ""),
        kind: "info",
      });
      for (const item of mdGain.slice(0, 20)) {
        push({ name: "　└ " + item.name, text: "免单卡 ×" + item.stars, kind: "ok" });
      }
      const mdActOnly = (r2.acts || []).filter((a) => !mdGain.some((g) => g.name === a.name));
      if (mdActOnly.length) {
        push({
          name: "　└ 已完成未发奖",
          text: mdActOnly.slice(0, 8).map((a) => a.name).join("、") +
            (mdActOnly.length > 8 ? " 等 " + mdActOnly.length + " 项" : ""),
          kind: "info",
        });
      }
      const blk = (r1.blocked || 0) + (r2.blocked || 0);
      if (blk) taskText += "（领奖被拦 " + blk + " 项，已全部尝试）";
      else if (c.limit405) taskText += "（打点限流，下轮继续）";
    }
    if (!CONFIG.tasks) push({ name: "任务领奖", text: taskText, kind: "info" });

    /* 夺宝（可选）：入参逆向自 engage-hub 前端包（Python 实测版 v1.6.2）——
       缺 componentId/bizCode/extParams 或 bizScene 写 interact_center 会 FAIL_SYS_BIZPARAM_MISSED */
    if (CONFIG.lottery && !DRY) {
      const lots = (((lh.resource || {}).data || {}).INTERACT_CENTER_LOTTERY || [])
        .filter((x) => x && x.actId && x.componentId);
      if (!lots.length) {
        push({ name: "夺宝抽奖", text: "本次无夺宝入口", kind: "info" });
      }
      for (const lot of lots) {
        const r = await c.call(LUCKY.lotteryDraw, "1.0", {
          actId: lot.actId,
          componentId: lot.componentId,
          bizScene: "INTERACT_CENTER_LOT",
          bizCode: "INTERACT_CENTER_LOT",
          longitude: String(c.lng),
          latitude: String(c.lat),
          extParams: JSON.stringify({ desc: "幸运福利" }),
        }, { asac: ASAC.LOTTERY });
        const d = (r.data && r.data.data) || r.data || {};
        let text;
        if (r.ok) {
          const items = Array.isArray(d) ? d : [d];
          const names = items.map((it) => {
            const info = (it && (it.materialInfo || it.rightMaterialInfoDTO)) || {};
            const dis = (it && it.discountInfo) || {};
            return info.title || dis.benefitType || (it && it.prizeType) || "奖励";
          }).filter(Boolean);
          text = "已抽：" + (names.join("、") || "奖励");
        } else {
          text = String(d.errorMsg || r.ret || "").slice(0, 40);
          if (/NO_ENOUGH_REMAIN|CHANCE|已抽完|次数/.test(text)) text = "今日次数已用完";
          else if (/未中奖|NO_DECISION_STRATEGY|NOT_WINNING/.test(text)) text = "未中奖";
        }
        push({ name: "夺宝抽奖", text, kind: r.ok ? "ok" : "info" });
      }
    } else if (!CONFIG.lottery) {
      // 开关关也留一行状态，避免日志无夺宝行被误判为未触发/故障
      push({ name: "夺宝抽奖", text: "已关闭（插件开关关，未抽）", kind: "info" });
    }

    const starAfter = await c.call(LUCKY.home, "1.0", {
      bizScene: LUCKY.bizScene,
      version: LUCKY.pageVersion,
      latitude: c.lat,
      longitude: c.lng,
      cpnCodes: JSON.stringify(CPN_CODES),
    });
    const lh2 = (starAfter.data && starAfter.data.data) || starAfter.data || {};
    const starEnd = Number((((lh2.property || {}).data || {}).STAR || {}).amount || star) || star;
    push({ name: "幸运星", text: "余额 " + starEnd + (starEnd >= star ? "（+" + (starEnd - star) + "）" : ""), kind: "info" });

    return { lines: out, requests: c.requests, risky: c.risky, streamed: true };
  }
}

/* ---------------------------- 账号解析 ---------------------------- */

const ACCOUNT_KEY = "shangou_account_single";
const LEGACY_MULTI_KEY = "shangou_accounts_multi";
function loadStored() {
  try {
    const o = JSON.parse(STORE.read(ACCOUNT_KEY) || "null");
    if (o && o.cookie) return o;
  } catch (e) {}
  // 迁移旧多账号版已抓凭据：取第一个账号写入单账号存储，不用重抓
  try {
    const arr = JSON.parse(STORE.read(LEGACY_MULTI_KEY) || "[]");
    if (Array.isArray(arr) && arr[0] && arr[0].cookie) {
      STORE.write(JSON.stringify(arr[0]), ACCOUNT_KEY);
      log("[淘宝闪购] 已迁移旧版已抓账号（单账号），不用重抓");
      return arr[0];
    }
  } catch (e) {}
  return null;
}
function loadAccount() { const o = loadStored(); return o ? new Account(o) : null; }

/* ---------------------------- 输出 ---------------------------- */

const ICON = { ok: "✅", info: "ℹ️", warn: "⚠️" };

/** 把详细结果压缩成 4 行推送摘要（日志仍是全量明细） */
function compactSummary(alias, lines) {
  const pick = (name) => (lines.find((l) => l.name === name) || {}).text || "";
  const out = [];

  // 签到
  const md = pick("免单签到");
  const lk = pick("幸运星签到");
  const okMd = /成功|已签到/.test(md);
  const okLk = /成功|已签到/.test(lk);
  if (md || lk) {
    out.push("签到 " + (okMd ? "免单✅" : "免单✖") + " / " + (okLk ? "幸运星✅" : "幸运星✖"));
  }

  // 抽免单
  const draw = pick("免单抽奖");
  if (draw) {
    const n = /共抽 (\d+) 次/.exec(draw);
    if (n) {
      const prizes = lines.filter((l) => l.name === "　└ 抽奖").map((l) => (l.text.split("：")[1] || "").trim());
      const uniq = Array.from(new Set(prizes));
      out.push("抽免单 " + n[1] + " 次" + (uniq.length ? " → " + uniq.slice(0, 2).join("、") : ""));
    } else {
      const why = /机会不足|券池|机会已用尽/.test(draw) ? "无机会" : "未抽";
      out.push("抽免单 " + why);
    }
  }

  // 任务
  const lt = pick("幸运星任务");
  const mt = pick("免单任务");
  if (lt || mt) {
    const m1 = /领奖 (\d+) 项/.exec(lt || "");
    const m2 = /共 \+(\d+) 星/.exec(lt || "");
    const m3 = /获免单卡 (\d+) 张/.exec(mt || "");
    const seg = [];
    if (m1 && m1[1] !== "0") seg.push("领 " + m1[1] + " 项" + (m2 ? " +" + m2[1] + " 星" : ""));
    if (m3 && m3[1] !== "0") seg.push("免单卡 ×" + m3[1]);
    out.push("任务 " + (seg.length ? seg.join("，") : "无新增"));
  }

  // 余额
  const star = pick("幸运星");
  if (star) out.push(star.replace(/^余额 /, "余额 "));

  // 异常/会话
  const dead = lines.find((l) => l.name === "会话" || l.name === "异常");
  if (dead) out.push("⚠ " + dead.text.slice(0, 40));

  return "【" + alias + "】\n" + out.map((s) => "· " + s).join("\n");
}

function render(alias, lines, streamed) {
  if (!streamed) {
    log("");
    log("┌─ 淘宝闪购 · " + alias + " " + "─".repeat(30));
    for (const line of lines) {
      log("│ " + (ICON[line.kind] || "·") + " " + pad(line.name, 12) + line.text);
    }
  }
  log("└" + "─".repeat(42));
}

/* ---------------------------- 入口 ---------------------------- */

async function main() {
  const acc = loadAccount();
  if (!acc) {
    const msg = "尚未抓到账号：开启插件与 MitM 后，打开微信「饿了么」小程序或淘宝闪购页面，登录后进入会员/幸运星页自动抓取 Cookie。";
    log("[淘宝闪购] " + msg);
    try { $notification.post("淘宝闪购幸运星 0/1", "未抓到账号", msg); } catch (e) {}
    return;
  }
  log("淘宝闪购每日任务 " + VERSION + " · 单账号 " + acc.alias);
  let result;
  try { result = await acc.run(); }
  catch (err) { result = { lines: [{ name: "异常", text: String((err && err.message) || err).slice(0, 120), kind: "warn" }], requests: 0 }; }
  // 把申领/刷新后的 _m_h5_tk 等 Cookie 写回存储，下轮直接带令牌跑
  try { const e = loadStored() || acc.raw || {}; e.cookie = acc.client.cookie; STORE.write(JSON.stringify(e), ACCOUNT_KEY); } catch (e) {}
  render(acc.alias, result.lines, result.streamed);
  const lines = result.lines || [];
  const ok = !lines.some((l) => l.kind === "warn");
  const firstWarn = lines.filter((l) => l.kind === "warn").map((l) => l.name + "：" + l.text)[0] || "";
  const body = lines.map((l) => "· " + l.name + " " + l.text).join("\n");
  log(body);
  try { $notification.post("淘宝闪购幸运星 " + (ok ? "1/1" : "0/1"), firstWarn.slice(0, 80), body); } catch (e) {}
}

/* ---------------------------- 抓取 Cookie ---------------------------- */

function hdr(headers, name) {
  if (!headers) return "";
  for (const k of Object.keys(headers)) if (k.toLowerCase() === name.toLowerCase()) return String(headers[k] || "");
  return "";
}
function cookieVal(cookie, name) {
  const hit = String(cookie || "").split(";").map((x) => x.trim()).find((x) => x.startsWith(name + "="));
  return hit ? hit.slice(name.length + 1) : "";
}
function capture() {
  const url = String(($request && $request.url) || "");
  if (!/waimai-guide\.ele\.me|tb\.ele\.me/.test(url)) return;
  const headers = $request.headers || {};
  const cookie = hdr(headers, "cookie");
  if (!cookie || cookie.length < 40) return;
  const id = cookieVal(cookie, "unb") || cookieVal(cookie, "UTUSER") || cookieVal(cookie, "USERID") || cookieVal(cookie, "userId");
  if (!id) return; // 未登录/游客请求不存，避免空账号
  const prev = loadStored();
  const isNew = !prev;
  const same = prev && String(prev.id) === String(id);
  const entry = same ? prev : { id: String(id) };
  const changed = entry.cookie !== cookie;
  entry.cookie = cookie;
  // 小程序请求常不带 _m_h5_tk：保留此前申领到的令牌，避免重抓把令牌清掉
  for (const tn of ["_m_h5_tk", "_m_h5_tk_enc"]) {
    if (!cookieVal(cookie, tn) && prev && cookieVal(prev.cookie, tn)) {
      entry.cookie += "; " + tn + "=" + cookieVal(prev.cookie, tn);
    }
  }
  entry.alias = maskUid(String(id));
  const x5 = cookieVal(cookie, "x5sec");
  if (x5) entry.x5sec = x5; else if (!same) delete entry.x5sec;
  const umt = hdr(headers, "x-umt"); if (umt) entry.umt = umt;
  const utdid = hdr(headers, "x-utdid"); if (utdid) entry.utdid = utdid;
  const eleUa = hdr(headers, "x-ele-ua"); if (eleUa) entry.eleUa = eleUa;
  entry.updatedAt = Date.now();
  STORE.write(JSON.stringify(entry), ACCOUNT_KEY);
  log("[淘宝闪购] CK " + (isNew ? "已获取" : same ? (changed ? "已更新" : "未变化") : "已覆盖为新账号") + "（单账号）" + (x5 ? "，含 x5sec" : ""));
  const gap = 10 * 60 * 1000;
  if ((isNew || changed) && Date.now() - Number(entry.lastCapNotifyAt || 0) > gap) {
    entry.lastCapNotifyAt = Date.now();
    STORE.write(JSON.stringify(entry), ACCOUNT_KEY);
    try { $notification.post("淘宝闪购幸运星", isNew ? "CK 已获取" : same ? "CK 已自动刷新" : "CK 已覆盖为新账号",
      entry.alias + " 登录态已保存（单账号）" + (x5 ? "（含 x5sec）" : "")); } catch (e) {}
  }
}

let __doneCalled = false;
function finish() { if (!__doneCalled) { __doneCalled = true; if (typeof $done === "function") $done(); } }
if (typeof $request !== "undefined" && $request && $request.url) {
  try { capture(); } catch (e) { log("[淘宝闪购] 抓取异常 " + String((e && e.message) || e)); }
  finish();
} else if (ARG.__test) {
  globalThis.__SHANGOU_TEST__ = { md5, Mtop, Account, loadAccount, loadStored, capture, main, runTaskScene,
    setTransport: (fn) => { requestImpl = fn; }, request };
} else {
  main().catch((err) => log("[淘宝闪购] fatal " + String((err && err.stack) || err))).then(finish, finish);
}
