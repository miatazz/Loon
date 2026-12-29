/*
@Name：WorkBuddy 签到（Loon 多账号版，手机抓取）
@Author：Cat-zaizai/ZaiZaiCat-Checkin（原 Python 脚本），Loon 多账号适配
@Notice：仅供个人学习与自用，版权归原作者所有；如有侵权请联系删除，将立即删除相关文件，必要时删库。

抓取说明：导入插件并开启 MitM 后，用手机浏览器打开 https://workbuddy.cn/app 登录（或打开 WorkBuddy App），
脚本抓取请求头里的 Bearer 令牌与用户 ID，按 uid 分别保存多账号互不覆盖（解析不到 uid 时按令牌哈希），
抓取通知显示账号总数请核对。只抓到 access_token 时有效期约 60 天，到期重新打开网页版抓一次；
若请求里带 refresh_token 或刷新接口返回新令牌，会一并保存并自动续期。
定时说明：插件内置 cron，每天 08:30 依次执行全部账号并汇总通知，不要再单独添加远程定时脚本，否则会重复执行。

[Script]
http-request ^https:\/\/(www\.codebuddy\.cn|copilot\.tencent\.com|www\.workbuddy\.cn)\/ script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/WORKBUDDY.js,tag=WorkBuddy获取凭证,timeout=10,enable=true
http-response ^https:\/\/(www\.codebuddy\.cn|copilot\.tencent\.com)\/v2\/plugin\/auth\/token\/refresh script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/WORKBUDDY.js,tag=WorkBuddy令牌刷新抓取,requires-body=true,timeout=10,enable=true
cron "30 8 * * *" script-path=https://raw.githubusercontent.com/miatazz/Loon/main/JS/WORKBUDDY.js,tag=WorkBuddy签到,timeout=600,enable=true

[MitM]
hostname = www.codebuddy.cn, copilot.tencent.com, www.workbuddy.cn
*/

var WB_NAME = "WorkBuddy 签到";
var WB_MULTI = "workbuddy_accounts_multi";
var WB_BASE = "https://www.codebuddy.cn";
var WB_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function wbHash(t){var h=5381;t=String(t||"");for(var i=0;i<t.length;i++)h=((h<<5)+h+t.charCodeAt(i))>>>0;return h.toString(16);}
function wbAcctId(a){a=a||{};return String(a.uid||"")||("hash:"+wbHash(a.access_token||""));}
function wbLoad(){
  var list=[];try{list=JSON.parse($persistentStore.read(WB_MULTI)||"[]");if(!Array.isArray(list))list=[];}catch(e){list=[];}
  var map={},order=[];
  list.forEach(function(en){if(!en||!en.auth||!en.auth.access_token)return;var id=wbAcctId(en.auth);en.key=id;
    if(!map[id]){map[id]=en;order.push(id);}
    else if((en.auth.updatedAt||0)>=(map[id].auth.updatedAt||0)){map[id]=en;}});
  return order.map(function(id){return map[id];});
}
function wbSave(list){try{$persistentStore.write(JSON.stringify(list),WB_MULTI);}catch(e){}}
function wbNotify(sub,body){try{$notification.post(WB_NAME,sub||"",body||"");}catch(e){}}
function wbLog(m){try{console.log("[WorkBuddy] "+m);}catch(e){}}

// ---------- 抓取 ----------
function wbCapture(){
  var headers=($request&&$request.headers)||{};
  var get=function(n){for(var k in headers){if(k.toLowerCase()===n)return headers[k];}return "";};
  var auth=String(get("authorization")||"");
  var m=auth.match(/^Bearer\s+(.+)$/i);
  var token=m?m[1].trim():"";
  // 刷新接口响应里也可能带新令牌
  var refreshFromBody="",accessFromBody="";
  if(typeof $response!=="undefined"&&$response&&$response.body){
    try{var b=JSON.parse($response.body);var d=(b&&b.data)||b||{};
      accessFromBody=d.accessToken||d.access_token||"";
      refreshFromBody=d.refreshToken||d.refresh_token||"";}catch(e){}
  }
  if(accessFromBody)token=accessFromBody;
  if(!token||token.length<20){$done({});return;}
  var acct={
    access_token:token,
    refresh_token:String(get("x-refresh-token")||refreshFromBody||""),
    uid:String(get("x-user-id")||""),
    enterprise_id:String(get("x-enterprise-id")||get("x-tenant-id")||""),
    domain:String(get("x-domain")||""),
    updatedAt:Date.now()
  };
  var list=wbLoad();
  var id=wbAcctId(acct);
  var idx=-1;for(var i=0;i<list.length;i++){if(list[i].key===id){idx=i;break;}}
  var isNew=idx<0;
  var changed=true;
  if(!isNew){
    var old=list[idx].auth;
    changed=old.access_token!==acct.access_token;
    // 保留已存的 refresh_token/uid，本次没抓到不覆盖
    if(!acct.refresh_token)acct.refresh_token=old.refresh_token||"";
    if(!acct.uid)acct.uid=old.uid||"";
    if(!acct.enterprise_id)acct.enterprise_id=old.enterprise_id||"";
    if(!acct.domain)acct.domain=old.domain||"";
    list[idx]={key:wbAcctId(acct),auth:acct};
  }else{
    list.push({key:id,auth:acct});
  }
  wbSave(list);
  wbLog("抓取账号 "+(isNew?"新增":"更新")+"，共 "+list.length+" 个");
  if(isNew||changed){
    wbNotify("凭证已保存","共 "+list.length+" 个账号"+(acct.refresh_token?"（含自动续期令牌）":"（未抓到续期令牌，约60天后需重新打开网页版抓取）"));
  }
  $done({});
}

// ---------- 签到 ----------
function wbPost(path,acct,extra){
  return new Promise(function(resolve){
    var headers={
      "Authorization":"Bearer "+acct.access_token,
      "Accept":"application/json",
      "Content-Type":"application/json",
      "User-Agent":WB_UA,
      "X-Requested-With":"XMLHttpRequest",
      "Origin":WB_BASE,
      "Referer":WB_BASE+"/"
    };
    if(acct.uid)headers["X-User-Id"]=acct.uid;
    if(acct.enterprise_id){headers["X-Enterprise-Id"]=acct.enterprise_id;headers["X-Tenant-Id"]=acct.enterprise_id;}
    if(acct.domain)headers["X-Domain"]=acct.domain;
    if(extra)for(var k in extra)headers[k]=extra[k];
    $httpClient.post({url:WB_BASE+path,headers:headers,body:"{}"},function(err,resp,data){
      if(err){resolve({ok:false,error:"网络错误: "+String(err)});return;}
      var status=resp&&(resp.status||resp.statusCode);
      var body=null;try{body=JSON.parse(data||"{}");}catch(e){}
      if(status===401){resolve({ok:false,auth:true,error:"令牌失效 (http=401)"});return;}
      if(!body){resolve({ok:false,error:"响应无法解析 (http="+status+")"});return;}
      var code=(body.code===undefined?-1:body.code);
      if(code!==0){
        var msg=String(body.message||body.msg||"");
        var isAuth=code===401||/登录|token/i.test(msg);
        resolve({ok:false,auth:isAuth,code:code,error:(msg||"请求失败")+" (code="+code+", http="+status+")"});
        return;
      }
      resolve({ok:true,data:body.data||{}});
    });
  });
}
function wbPick(d){for(var i=1;i<arguments.length;i++){if(d&&d[arguments[i]]!==undefined&&d[arguments[i]]!==null)return d[arguments[i]];}return null;}

function wbRefresh(acct){
  if(!acct.refresh_token)return Promise.resolve(false);
  return wbPost("/v2/plugin/auth/token/refresh",acct,{
    "X-Refresh-Token":acct.refresh_token,
    "X-Auth-Refresh-Source":"workbuddy"
  }).then(function(r){
    if(!r.ok)return false;
    var nt=wbPick(r.data,"accessToken","access_token");
    if(!nt)return false;
    acct.access_token=nt;
    var nr=wbPick(r.data,"refreshToken","refresh_token");
    if(nr)acct.refresh_token=nr;
    acct.updatedAt=Date.now();
    return true;
  });
}

function wbRunAccount(acct,label){
  var paths=["/v2/billing/meter/checkin-activity-status","/v2/billing/meter/checkin-status"];
  var tryStatus=function(i){
    return wbPost(paths[i],acct).then(function(r){
      if(r.ok)return r;
      if(i+1<paths.length&&!r.auth)return tryStatus(i+1);
      return r;
    });
  };
  var flow=function(){
    return tryStatus(0).then(function(st){
      if(!st.ok)return st;
      var d=st.data;
      var active=wbPick(d,"active","Active");
      if(active===false)return {ok:true,text:label+"：签到活动未开启，跳过"};
      var done=wbPick(d,"today_checked_in","todayCheckedIn");
      var streak=wbPick(d,"streak_days","streakDays")||0;
      if(done)return {ok:true,text:label+"：今日已签到，连签 "+streak+" 天"};
      return wbPost("/v2/billing/meter/daily-checkin",acct).then(function(ck){
        if(!ck.ok){
          if(ck.code===10001||ck.code===1001)return {ok:true,text:label+"：今日已签到，连签 "+streak+" 天"};
          return ck;
        }
        var credit=wbPick(ck.data,"credit","today_credit","todayCredit");
        var s2=wbPick(ck.data,"streak_days","streakDays");
        return {ok:true,text:label+"：签到成功"+(credit!==null?"，积分 +"+credit:"")+"，连签 "+(s2!==null?s2:streak)+" 天"};
      });
    });
  };
  return flow().then(function(r){
    if(r.ok||!r.auth)return r;
    // 令牌失效：有续期令牌先刷新重试一次
    return wbRefresh(acct).then(function(refreshed){
      if(!refreshed)return {ok:false,auth:true,text:label+"："+r.error+"，请重新打开 workbuddy.cn/app 登录抓取"};
      return flow().then(function(r2){
        if(r2.ok)return r2;
        return {ok:false,auth:!!r2.auth,text:label+"：刷新后仍失败，"+(r2.error||"")};
      });
    });
  }).then(function(r){
    if(!r.text)r.text=label+"："+(r.error||"失败");
    return r;
  });
}

function wbCron(){
  var list=wbLoad();
  if(!list.length){
    wbNotify("未获取到凭证","请确认已加载插件并开启 MitM，手机浏览器打开 workbuddy.cn/app 登录抓取");
    $done();return;
  }
  var summaries=[],authFail=0,idx=0;
  var next=function(){
    if(idx>=list.length){
      wbSave(list);
      wbNotify("共 "+list.length+" 个账号 · 执行完成",summaries.join("\n"));
      $done();return;
    }
    var en=list[idx],label="账号"+(idx+1);
    idx++;
    wbRunAccount(en.auth,label).then(function(r){
      summaries.push(r.text);
      if(!r.ok&&r.auth)authFail++;
      en.key=wbAcctId(en.auth);
      setTimeout(next,idx<list.length?3000:0);
    }).catch(function(e){
      summaries.push(label+"：运行异常 "+String(e));
      next();
    });
  };
  next();
}

// ---------- 入口 ----------
try{
  if(typeof $request!=="undefined"&&$request&&$request.headers){
    wbCapture();
  }else{
    wbCron();
  }
}catch(e){
  wbLog("运行异常: "+String(e));
  try{wbNotify("运行异常",String(e));}catch(e2){}
  $done({});
}
