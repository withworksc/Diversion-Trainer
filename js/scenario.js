// 航路與出題邏輯。純函式、不碰 DOM：出題器不讀任何表單元素，
// 強制改降場、隨機亂數都用參數注入（ui.js 負責讀表單、compute.js 的測試靠這個重現題目）。
(function(root, factory){
  var Geo, Data, I18n;
  if (typeof module === 'object' && module.exports) {
    Geo = require('./geo.js'); Data = require('./data.js'); I18n = require('./i18n.js');
  } else {
    Geo = root.C8.geo; Data = root.C8.data; I18n = root.C8.i18n;
  }
  var m = factory(Geo, Data, I18n);
  if (typeof module === 'object' && module.exports) module.exports = m;
  else { root.C8 = root.C8 || {}; root.C8.scenario = m; }
})(this, function(Geo, Data, I18n){
'use strict';

var CHAIN = Data.CHAIN, CAPE = Data.CAPE, AD = Data.AD, DEST = Data.DEST;

/* ---------- 方向(v2.2 起南下、北上都有) ----------
   南下是原本的 RCFN → RCKW;北上是回程 RCKW → RCFN。alt 是出題當下的高度:C8 走廊
   南下 3,000 ft、北上 2,500 ft(docs/HANDOFF.md §2.7),姿態訓練的高度表也跟著這個值。 */
// zh/en 的方向字在 js/i18n.js 的 dir.S / dir.N,這裡只留資料
var DIRS = {
  S:{from:'RCFN', to:'RCKW', alt:3000},
  N:{from:'RCKW', to:'RCFN', alt:2500}
};
var NORTH_SHARE = 0.5;

// 指定回航場時方向就定了:改降 RCFN 只可能發生在南下(原目的地 RCKW),RCKW 只可能在北上
function pickDir(force,rnd){
  if(force===DIRS.S.from) return 'S';
  if(force===DIRS.N.from) return 'N';
  return rnd()<NORTH_SHARE ? 'N' : 'S';
}

/* ---------- 起始點 ----------
   fi 是航線上的小數索引:0 = 鵝鑾鼻、8.0 = 知本(CHAIN,南→北);負的是南端 CAPE
   (-1 = 鵝鑾鼻南方、-3 = 貓鼻頭)。大部分起始點在東岸(九棚南方 fi 1.2 到知本,知本、
   達仁、港仔鼻一帶);CAPE_SHARE 的比例落在南端,貓鼻頭到鵝鑾鼻外海(v2.2)。
   fi<4.5(達仁以南)用 HCN,北半段用 GID —— 中央山脈在北段會遮蔽 HCN。 */
var FI_MIN = -CAPE.length, FI_MAX = CHAIN.length-1;
var COAST_FI = [1.2, 8.0], CAPE_FI = [FI_MIN, 0.6], CAPE_SHARE = 0.2;
function node(i){ return i>=0 ? CHAIN[i] : CAPE[CAPE.length+i]; }

// 八方位的代號(對應 i18n 的 side.*);描述文字兩種語言都在 i18n
var DIR8 = ['N','NE','E','SE','S','SW','W','NW'];
function compass(from,to){ return DIR8[Math.round(Geo.trueBrg(from,to)/45)%8]; }

// 位置描述用的節點查表(CHAIN + CAPE,用 k 當 key)
var NODES = {};
(function(){
  var i;
  for(i=0;i<CHAIN.length;i++) NODES[CHAIN[i].k]=CHAIN[i];
  for(i=0;i<CAPE.length;i++) NODES[CAPE[i].k]=CAPE[i];
  NODES[Data.HC.k]=Data.HC;
  for(var k in Data.AREA_REFS) if(Object.prototype.hasOwnProperty.call(Data.AREA_REFS,k)) NODES[k]=Data.AREA_REFS[k];
})();

/* 位置的文字描述。出題時只存結構(ref 參考點、side 方位、d 距離),文字在這裡才組出來——
   這樣切換語言時,已經出的題目也會跟著換(v2.2.1a)。
   位置本身學員是看 radial/DME 判斷,這行只是輔助說明(使用者確認過)。 */
function posName(pos,lang){
  var ref=NODES[pos.ref], name=Data.ptName(ref,lang);
  if(pos.area){   // EOP(v2.4):「縱谷訓練空域,池上西南方 3 NM」——不在海上,不說「外海」
    var area=Data.L(Data.AREAS[pos.area],'n',lang);
    if(pos.side==='on') return I18n.t(lang,'pos.areaOn',{area:area, ref:name});
    return I18n.t(lang,'pos.area',{area:area, ref:name, side:I18n.t(lang,'side.'+pos.side), d:pos.d.toFixed(0)});
  }
  if(pos.side==='on') return I18n.t(lang,'pos.on',{ref:name});
  return I18n.t(lang,'pos.off',{ref:name, side:I18n.t(lang,'side.'+pos.side), d:pos.d.toFixed(0)});
}

// 原航線在這一點的真航向(改降前機頭指的方向,地圖上的本機符號用)。
// 南下往 fi 變小的方向飛,過了貓鼻頭就是 RCKW;北上反過來,過了知本就是 RCFN。
function planTrack(me,fi,dir){
  var j, nxt;
  if(dir==='N'){ j=Math.floor(fi)+1; nxt = j<=FI_MAX ? node(j) : AD[DIRS.N.to]; }
  else         { j=Math.ceil(fi)-1;  nxt = j>=FI_MIN ? node(j) : AD[DIRS.S.to]; }
  return Geo.trueBrg(me,nxt);
}

// dir:'S' / 'N'(沒給當南下),只影響 trk
function makePos(rnd,dir){
  rnd = rnd || Math.random;
  var R = rnd()<CAPE_SHARE ? CAPE_FI : COAST_FI;
  var fi = R[0]+rnd()*(R[1]-R[0]);
  var i0=Math.min(Math.floor(fi),FI_MAX-1), t=fi-i0;
  var a=node(i0), b=node(i0+1);
  var me={lat:a.lat+(b.lat-a.lat)*t, lon:a.lon+(b.lon-a.lon)*t};
  var ni=Math.max(FI_MIN,Math.min(FI_MAX,Math.round(fi)));
  var ref=node(ni), d=Geo.dist(ref,me);
  // 東岸是南北向,照舊說「北方/南方」;南端海岸是東西向,改用八方位
  var side = (d<1.6) ? 'on' : (fi<0.5 ? compass(ref,me) : (fi>ni?'N':'S'));
  return {k:'XC', ref:ref.k, side:side, d:d, lat:me.lat, lon:me.lon, fi:fi,
          vor:(fi<4.5?'HCN':'GID'), trk:planTrack(me,fi,dir)};
}

/* ---------- 恆春西邊外海 → 直接改降港仔鼻(v2.2.2a) ----------
   使用者:有機會在恆春外海直接改降港仔鼻,但高度要 4,000 ft 以上(直線越過半島上空的
   Hengchun E、HENGCHUN A、HENGCHUNG 限航區,見 data.js 的 PTS.GANGZIHBI)。
   這種題目的起點固定在 Data.HCW 那段海面、目的地固定是港仔鼻;隨機時有 GZB_SHARE 的
   機率出這題,選單指定港仔鼻時一定出這題。一般題目不會抽到港仔鼻(不在 WEIGHT 裡)。 */
var GZB = 'GANGZIHBI', GZB_SHARE = 0.08, GZB_FI = -4;   // fi 給一個「鵝鑾鼻以西」的值:HCN、南端規則
function makeHengchunWestPos(rnd,dir){
  var a=Data.HCW.north, b=Data.HCW.south, t=rnd();
  var me={lat:a.lat+(b.lat-a.lat)*t, lon:a.lon+(b.lon-a.lon)*t};
  var d=Geo.dist(Data.HC,me);
  // 原航線:南下是繞過貓鼻頭往 RCKW 進場,北上是剛從 RCKW 起飛、沿西岸往貓鼻頭
  var nxt = (dir==='N') ? CAPE[0] : AD[DIRS.S.to];
  return {k:'XC', ref:Data.HC.k, side:(d<1.6)?'on':compass(Data.HC,me), d:d, lat:me.lat, lon:me.lon,
          fi:GZB_FI, vor:'HCN', trk:Geo.trueBrg(me,nxt)};
}

function buildRoute(pos,destKey){
  return [pos, DEST[destKey]];
}

// 「另一組答案」的航路(v2.2.2a):改降高雄時,除了直飛(跨中央山脈)之外,再給一條先回恆春、
// 恆春以後直線切到高雄的航路(使用者:高雄西部可以直接切直線)。這段直線會經過外海的
// RCR34 限航區(SFC–14,000 ft),使用者決定答案不提,見 docs/HANDOFF.md。
// v2.2.3a 台中也有另一組(使用者指定):恆春 → 高雄 → 永康 → 台中,每段直線,沿西部平原北上。
// (v2.2.3 先試過恆春直線切台中,那段貼著中央山脈西側,已換掉。)
// ALT_VIA:每個場「位置之後、目的地之前」依序經過的點;沒列的目的地回傳 null。
var ALT_VIA = {RCKH:['HC'], RCMQ:['HC','RCKH','YK']};
var VIA_PT = {HC:Data.HC, YK:Data.YK, RCKH:AD.RCKH};
function altRoute(pos,destKey){
  var via=ALT_VIA[destKey], pts=[pos], i;
  if(!via) return null;
  for(i=0;i<via.length;i++) pts.push(VIA_PT[via[i]]);
  pts.push(AD[destKey]);
  return pts;
}

/* 直線是否跨過中央山脈（只用來提示 MSA，不改航路 —— 出題器故意只飛直線，
   見 docs/HANDOFF.md §3.2）。這是粗略規則，只涵蓋 C8 段本身會遇到的幾種情形；
   RCYU 目的地在某些 fi 的直線實際上仍會切到海岸山脈邊緣，見 §6 未決問題。
   南端(fi<0,鵝鑾鼻以西)另外處理:往東北去 RCFN/RCYU 的直線會切過恆春半島南端
   (不是中央山脈,compute.js 的提示文字也不同);往 RCKH 走西岸外海,不過山。 */
function crossesRidge(pos,destKey){
  if(pos.area) return false;   // EOP(v2.4):地形用 maxTerrain 照航圖標高點算,不用下面這套 C8 規則
  var fi=pos.fi;
  // 報告點(池上、成功、長虹橋)從 C8 任何位置直飛都會碰到海岸山脈或都蘭一帶的地形
  // (在航圖上畫線看過),一律提示;地形細節在 data.js 各點的 ridge 欄位
  if(Data.isPoint(destKey)) return true;
  // 台中、松山(v2.2.3)從哪裡直飛都要橫越中央山脈,南端也一樣
  if(destKey==='RCMQ'||destKey==='RCSS') return true;
  if(fi<0) return destKey==='RCFN'||destKey==='RCYU';
  if(destKey==='RCGI'||destKey==='RCLY') return false;
  if(destKey==='RCKH') return true;
  if(destKey==='RCFN'||destKey==='RCYU') return fi<3.6;
  if(destKey==='RCKW') return fi>4.7;
  return false;
}

/* ---------- 航線附近最高的標高(v2.4)----------
   pts:航路的點;nm:航線兩側多寬。回傳 {ft, lat, lon},附近沒有標高點就回 null。
   標高點是航圖上的數字(Data.TERRAIN),所以只看得到圖上有標的點——這是「圖上最高標高」,
   不是真的地形剖面。 */
function maxTerrain(pts,nm){
  var best=null, i, j, T=Data.TERRAIN;
  for(i=0;i<pts.length-1;i++){
    var a=pts[i], b=pts[i+1], ab=Geo.dxy(a,b), L2=ab[0]*ab[0]+ab[1]*ab[1];
    for(j=0;j<T.length;j++){
      if(best && T[j][2]<=best.ft) continue;
      var p={lat:T[j][0],lon:T[j][1]}, ap=Geo.dxy(a,p);
      var u=L2 ? Math.max(0,Math.min(1,(ap[0]*ab[0]+ap[1]*ab[1])/L2)) : 0;
      if(Math.hypot(ap[0]-u*ab[0],ap[1]-u*ab[1])<=nm) best={ft:T[j][2], lat:p.lat, lon:p.lon};
    }
  }
  return best;
}

/* ---------- EOP 模式(v2.4)----------
   使用者:分成 Stage 2 跟 EOP 兩個 mode。Stage 2 就是原本的越野航線題,一點都不動;
   EOP 的起始點在兩個訓練空域(見 data.js 的 AREAS),本場是豐年。
   改降場:使用者說「理論上不會到台中跟松山,剩下的都有可能」;港仔鼻那種題型是專門從恆春
   西邊外海越過半島的,高度答案寫死 4,000 以上,也不出。比例是暫定的。
   考官狀況(使用者選):天氣、NOTAM、跑道入侵都套在本場 RCFN;沿岸雲底那句換成訓練空域
   天氣轉差。改降回豐年時,不抽會讓豐年不能落地的那幾個。 */
var EOP_HOME='RCFN';
// v2.4.1:使用者要 C6 海岸走廊的點(成功、長虹橋、豐濱)和花蓮多出一點,「尤其花蓮,但也不要
// 高到太誇張」。花蓮 10 → 20(跟高雄並列最常出,約 16%),C6 三個報告點 5 → 8(各約 6.5%)。
// 恆春本來就在,維持 15。C12 縱谷的點(池上、玉里、光復、壽豐)使用者說「維持正常機率」,各 5。
var EOP_WEIGHT=[['RCKH',20],['RCLY',15],['RCGI',15],['RCKW',15],['RCYU',20],['RCFN',10],
                ['CHENGGONG',8],['CHANGHONG',8],['FONGBIN',8],
                ['CHISHANG',5],['YULI',5],['GUANGFU',5],['SHOUFONG',5]];
var EOP_EXCLUDE=['RCMQ','RCSS','GANGZIHBI'];
// v2.4.1:豐濱只在 EOP 出(使用者:在 EOP 的題庫裡)。Stage 2 不隨機抽,選單也藏起來
var S2_EXCLUDE=['FONGBIN','YULI','GUANGFU','SHOUFONG'];
var EOP_TRIGGERS=[
  {id:'wx',         hold:false, home:true},
  {id:'instructor', hold:false},
  {id:'area',       hold:false},
  {id:'notam',      hold:false, home:true},
  {id:'runway',     hold:true,  home:true},
  {id:'pax',        hold:false}
];
var EOP_AREA_SHARE=0.5;   // 縱谷、綠島各半(暫定)
var NO_DIVERT_FROM={LUDAO:'RCGI'};   // 這個空域出發時不改降到這個場(綠島空域 → 綠島)
// v2.4.1:使用者:在縱谷時出的改降點不會太近,像玉里就太近。每題照起始位置算,直線距離
// 不到 EOP_MIN_NM 的目的地不抽。20 NM 是暫定的:縱谷出發時池上、成功一定排除,玉里、豐年只有
// 從空域南邊出發才會出。兩個訓練空域都套用。
var EOP_MIN_NM=20;
function farEnough(pos,dest){ return Geo.dist(pos,DEST[dest])>=EOP_MIN_NM; }

// 點在多邊形裡(經緯度直接當平面,範圍只有十幾 NM,夠用)
function inPoly(p,poly){
  var inside=false, i, j;
  for(i=0,j=poly.length-1;i<poly.length;j=i++){
    var a=poly[i], b=poly[j];
    if(((a.lat>p.lat)!==(b.lat>p.lat)) && (p.lon < (b.lon-a.lon)*(p.lat-a.lat)/(b.lat-a.lat)+a.lon)) inside=!inside;
  }
  return inside;
}
// 從某點往真方位 brg 走 nm(平面近似,跟 Geo.dist 同一套)
function offset(o,brg,nm){
  var k=Math.cos(Geo.rad(o.lat));
  return {lat:o.lat+nm*Math.cos(Geo.rad(brg))/60, lon:o.lon+nm*Math.sin(Geo.rad(brg))/(60*k)};
}
function makeAreaPos(rnd,areaKey){
  var A=Data.AREAS[areaKey], me, i;
  if(A.poly){
    var la=A.poly.map(function(p){return p.lat}), lo=A.poly.map(function(p){return p.lon});
    var la0=Math.min.apply(null,la), la1=Math.max.apply(null,la), lo0=Math.min.apply(null,lo), lo1=Math.max.apply(null,lo);
    for(i=0;i<1000;i++){
      me={lat:la0+rnd()*(la1-la0), lon:lo0+rnd()*(lo1-lo0)};
      if(inPoly(me,A.poly)) break;
    }
  }else{
    // 半圓:radial 照 VOR 的羅盤玫瑰(磁),換成真方位要扣偏角;面積均勻所以半徑取開根號,離 VOR 至少 1 NM
    var V=Data.VOR[A.center], R=A.radius;
    var radial=A.radial[0]+rnd()*(A.radial[1]-A.radial[0]);
    me=offset(V, radial-V.decl, Math.sqrt(1+rnd()*(R*R-1)));
  }
  var best=null, d;
  for(i=0;i<A.refs.length;i++){ d=Geo.dist(NODES[A.refs[i]],me); if(!best||d<best.d) best={k:A.refs[i],d:d}; }
  return {k:'XC', area:areaKey, ref:best.k, side:(best.d<1.6)?'on':compass(NODES[best.k],me), d:best.d,
          lat:me.lat, lon:me.lon, vor:'GID', trk:rnd()*360};
}
function pickFrom(list,rnd){
  var tot=0,i;for(i=0;i<list.length;i++)tot+=list[i][1];
  var r=rnd()*tot;
  for(i=0;i<list.length;i++){r-=list[i][1];if(r<=0)return list[i][0]}
  return list[list.length-1][0];
}
function makeEopScenario(force,rnd){
  var forced = (force && force!=='auto' && DEST[force] && EOP_EXCLUDE.indexOf(force)<0) ? force : null;
  var areaKey = rnd()<EOP_AREA_SHARE ? 'VALLEY' : 'LUDAO';
  // 使用者:從綠島訓練空域不會改降綠島。選單指定綠島時就一定從縱谷出發;隨機時綠島空域不抽綠島
  if(forced && NO_DIVERT_FROM[areaKey]===forced) areaKey='VALLEY';
  var pos=makeAreaPos(rnd,areaKey), dest, i;
  if(forced){
    // 指定的目的地太近:先在同一個空域重抽位置,不行就換另一個空域(例如指定池上一定從綠島空域出)
    for(i=0;i<200 && !farEnough(pos,forced);i++){
      if(i===100){ var other=(areaKey==='VALLEY')?'LUDAO':'VALLEY'; if(NO_DIVERT_FROM[other]!==forced) areaKey=other; }
      pos=makeAreaPos(rnd,areaKey);
    }
    dest=forced;
  }else{
    var list=EOP_WEIGHT.filter(function(w){ return NO_DIVERT_FROM[areaKey]!==w[0] && farEnough(pos,w[0]); });
    dest=pickFrom(list,rnd);
  }
  var A=Data.AREAS[areaKey];
  var trigs = EOP_TRIGGERS.filter(function(g){ return !(dest===EOP_HOME && g.home); });
  var trig=pick(trigs,rnd);
  var hh=Math.floor(lerp(rnd,7,16)), mm=Math.floor(lerp(rnd,0,60));
  var gs=Math.round(lerp(rnd,85,158)/5)*5;
  var lr=rnd()<0.35;
  var fuel=lr?Math.round(lerp(rnd,25.5,32)*10)/10:Math.round(lerp(rnd,17.5,23)*10)/10;
  var alt=A.altMin+Math.floor(rnd()*((A.altMax-A.altMin)/500+1))*500;
  return {mode:'EOP', area:areaKey, pos:pos, dir:null, plan:{from:EOP_HOME, to:EOP_HOME, alt:alt},
          dest:dest, trig:{id:trig.id, hold:trig.hold}, hh:hh, mm:mm, gs:gs, alt:alt, fuel:fuel, lr:lr};
}

/* ---------- 題目產生 ---------- */
// 隨機只抽這四個。回航(南下回 RCFN、北上回 RCKW)實際上很少考,不放進隨機(v2.2,
// 使用者:通常不太會轉降豐年);選單還是可以指定,指定了方向就跟著定(見 pickDir)。
// v2.2.2 加上三個報告點(使用者:會有機會改降到池上、成功、長虹橋),各 10,
// 合起來大約四分之一的題目。比例是暫定的。
// v2.2.3 加上台中、松山,各 5(使用者決定,距離長,出現少一點)。
var WEIGHT=[['RCKH',25],['RCLY',25],['RCGI',20],['RCYU',10],
            ['CHISHANG',10],['CHENGGONG',10],['CHANGHONG',10],
            ['RCMQ',5],['RCSS',5]];

// force：'auto' 或指定 ICAO 代碼；rnd：可注入固定種子的亂數
function pickDest(force,rnd){
  rnd = rnd || Math.random;
  if(force && force!=='auto') return force;
  var tot=0,i;for(i=0;i<WEIGHT.length;i++)tot+=WEIGHT[i][1];
  var r=rnd()*tot;
  for(i=0;i<WEIGHT.length;i++){r-=WEIGHT[i][1];if(r<=0)return WEIGHT[i][0]}
  return WEIGHT[WEIGHT.length-1][0];
}

// 考官給的狀況。只存 id,文字兩種語言都在 js/i18n.js 的 trig.*(用 {ad} 原目的地、
// {dir} 南下/北上 代換),切換語言時已經出的題目也會跟著換。
var TRIGGERS=[
  {id:'wx',         hold:false},
  {id:'instructor', hold:false},
  {id:'coast',      hold:false},
  {id:'notam',      hold:false},
  {id:'runway',     hold:true},
  {id:'pax',        hold:false}
];

// s:makeScenario 的回傳值
function trigText(s,lang){
  return I18n.t(lang,'trig.'+s.trig.id,
    {ad:s.plan.to, dir:s.dir?I18n.t(lang,'dir.'+s.dir):''});
}

function lerp(rng,a,b){return a+rng()*(b-a)}
function pick(a,rng){return a[Math.floor(rng()*a.length)]}

// force：強制改降場（'auto' 或 ICAO 代碼）；rnd：可注入固定種子的亂數
// mode:'S2'(預設,原本的越野航線題)或 'EOP'(v2.4,訓練空域)
function makeScenario(force,rnd,mode){
  rnd = rnd || Math.random;
  if(mode==='EOP') return makeEopScenario(force,rnd);
  if(force && force!=='auto' && (!DEST[force] || S2_EXCLUDE.indexOf(force)>=0)) force='auto';   // 不認得的、只屬於 EOP 的,當成隨機
  var dir=pickDir(force,rnd), plan=DIRS[dir], pos, destKey;
  if(force===GZB || ((!force||force==='auto') && rnd()<GZB_SHARE)){
    pos=makeHengchunWestPos(rnd,dir); destKey=GZB;
  }else{
    pos=makePos(rnd,dir); destKey=pickDest(force,rnd);
  }
  var trig=pick(TRIGGERS,rnd);
  var hh=Math.floor(lerp(rnd,7,16)), mm=Math.floor(lerp(rnd,0,60));
  var gs=Math.round(lerp(rnd,85,158)/5)*5;
  var lr=rnd()<0.35;
  var fuel=lr?Math.round(lerp(rnd,25.5,32)*10)/10:Math.round(lerp(rnd,17.5,23)*10)/10;
  return {mode:'S2',pos:pos,dir:dir,plan:plan,dest:destKey,trig:trig,hh:hh,mm:mm,gs:gs,alt:plan.alt,fuel:fuel,lr:lr};
}

return {WEIGHT:WEIGHT, TRIGGERS:TRIGGERS, DIRS:DIRS, NORTH_SHARE:NORTH_SHARE, CAPE_SHARE:CAPE_SHARE,
  GZB:GZB, GZB_SHARE:GZB_SHARE, ALT_VIA:ALT_VIA,
  EOP_WEIGHT:EOP_WEIGHT, EOP_EXCLUDE:EOP_EXCLUDE, S2_EXCLUDE:S2_EXCLUDE, EOP_MIN_NM:EOP_MIN_NM, EOP_TRIGGERS:EOP_TRIGGERS, EOP_HOME:EOP_HOME,
  maxTerrain:maxTerrain, inPoly:inPoly, makeAreaPos:makeAreaPos,
  makePos:makePos, posName:posName, trigText:trigText, buildRoute:buildRoute, altRoute:altRoute,
  crossesRidge:crossesRidge, pickDir:pickDir, pickDest:pickDest, makeScenario:makeScenario};
});
