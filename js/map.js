// 平面圖：CAA VFR Chart 裁切的底圖 + 向量疊圖（航路、VOR、距離環、本機符號）。
// 回傳的是字串（img + svg），不直接操作 DOM —— 由 ui.js 的 render() 寫進 innerHTML。
//
// 底圖是獨立的 <img>，不是 SVG 內的 <image>：拉框繪出來的向量樹如果包含一張大點陣圖，
// 捲動時瀏覽器每一影格都要重新光柵化，畫面會撕裂。分開之後點陣圖只解碼一次，
// wrapper 上的 contain:paint 把重繪範圍鎖住。不要把底圖搬回 SVG 裡。
(function(root, factory){
  var Geo, Data, I18n;
  if (typeof module === 'object' && module.exports) {
    Geo = require('./geo.js'); Data = require('./data.js'); I18n = require('./i18n.js');
  } else {
    Geo = root.C8.geo; Data = root.C8.data; I18n = root.C8.i18n;
  }
  var m = factory(Geo, Data, I18n);
  if (typeof module === 'object' && module.exports) module.exports = m;
  else { root.C8 = root.C8 || {}; root.C8.map = m; }
})(this, function(Geo, Data, I18n){
'use strict';

// 底圖裁切範圍：松山（RCSS）到蘭嶼／鵝鑾鼻，西到澎湖，見 tools/make_chart.py 的 CROP。
// v2.2.3 加台中、松山時往北、往西擴大(原本只到 24.30°N,松山在圖外);檔名沿用 chart-south。
// 座標要跟 assets/chart-south.json 的 bounds 一致；換圖時兩邊一起改。
var CHART = {lon0:119.40, lon1:122.05, lat0:21.75, lat1:25.40, src:'assets/chart-south.png'};

// 把需要顯示的點都框進視窗，回傳投影函式 P(lat,lon) -> [x,y]（viewBox 像素）
function makeProj(need,W,H,pad,minSpan){
  var xs=[],ys=[],i;
  for(i=0;i<need.length;i++){xs.push(Geo.wx(need[i].lon));ys.push(Geo.wy(need[i].lat));}
  var x0=Math.min.apply(null,xs),x1=Math.max.apply(null,xs);
  var y0=Math.min.apply(null,ys),y1=Math.max.apply(null,ys);
  var cx=(x0+x1)/2, cy=(y0+y1)/2;
  var sx=Math.max(x1-x0,minSpan), sy=Math.max(y1-y0,minSpan);
  var av=(W-2*pad)/(H-2*pad);
  if(sx/sy>av) sy=sx/av; else sx=sy*av;
  sx*=1.20; sy*=1.20;
  var sc=(W-2*pad)/sx;
  return function(lat,lon){
    return [ W/2+(Geo.wx(lon)-cx)*sc , H/2+(Geo.wy(lat)-cy)*sc ];
  };
}

// 「另一組答案」的航路顏色(v2.2.2a)。直飛是紅色 #C41E5A,另一組用橘色,兩條都要看得清楚
var ALT_COLOR='#E07B00';

/* 圖例擺哪個角(v2.2.3a):台中那組的圖例比較寬,固定放左上角會壓到台中的圈。
   依序試左上、左下(比例尺上面)、右下、右上(指北針左邊),挑第一個沒壓到航線、改降場圈、
   本機符號的角;四個都壓到就退回左上。samples 是 viewBox 座標的點。 */
// 訓練空域的外框點(v2.4):多邊形直接用;半圓(綠島)從 VOR 照玫瑰的 radial 畫弧,再回到圓心
function areaRing(A){
  if(A.poly) return A.poly;
  var V=Data.VOR[A.center], out=[V], r, k=Math.cos(V.lat*Math.PI/180);
  for(r=A.radial[0];r<=A.radial[1]+1e-9;r+=5){
    var b=(r-V.decl)*Math.PI/180;
    out.push({lat:V.lat+A.radius*Math.cos(b)/60, lon:V.lon+A.radius*Math.sin(b)/(60*k)});
  }
  return out;
}

function routeSamples(P,r,s){
  var out=[], lines=[r.pts].concat(r.alt?[r.alt.pts]:[]), i, j, k, a, b;
  for(i=0;i<lines.length;i++) for(j=0;j<lines[i].length-1;j++){
    a=P(lines[i][j].lat,lines[i][j].lon); b=P(lines[i][j+1].lat,lines[i][j+1].lon);
    for(k=0;k<=24;k++) out.push([a[0]+(b[0]-a[0])*k/24, a[1]+(b[1]-a[1])*k/24]);
  }
  out.push(P(s.pos.lat,s.pos.lon), P(Data.DEST[s.dest].lat,Data.DEST[s.dest].lon));
  return out;
}
function legendSpot(w,h,samples,W,H){
  var spots=[[10,12],[10,H-34-h],[W-10-w,H-12-h],[W-34-w,12]], M=12, i, j, x, y, hit;   // M:圈半徑 + 留白
  for(i=0;i<spots.length;i++){
    x=spots[i][0]; y=spots[i][1]; hit=false;
    for(j=0;j<samples.length&&!hit;j++)
      hit = samples[j][0]>x-M && samples[j][0]<x+w+M && samples[j][1]>y-M && samples[j][1]<y+h+M;
    if(!hit) return spots[i];
  }
  return spots[0];
}

// s：情境（makeScenario 的回傳值），r：compute() 的回傳值，lang：圖例的語言
function mapSVG(s,r,lang){
  var W=376,H=436,pad=22;
  var need=r.pts.slice();
  if(r.alt) need=need.concat(r.alt.pts);   // 另一組航路也要框進視窗
  need.push(s.pos,Data.DEST[s.dest]);
  var P=makeProj(need,W,H,pad,0.72);
  var g='',i,p;

  var tl=P(CHART.lat1,CHART.lon0), br=P(CHART.lat0,CHART.lon1);
  var bg='<img class="chartbg" alt="" src="'+CHART.src+'" style="left:'+(tl[0]/W*100).toFixed(4)+
     '%;top:'+(tl[1]/H*100).toFixed(4)+'%;width:'+((br[0]-tl[0])/W*100).toFixed(4)+
     '%;height:'+((br[1]-tl[1])/H*100).toFixed(4)+'%">';
  g+='<rect x="0" y="0" width="'+W+'" height="'+H+'" fill="#F4F0E4" opacity="0.22"/>';

  var a=P(s.pos.lat,s.pos.lon), b=P(Data.DEST[s.dest].lat,Data.DEST[s.dest].lon);

  /* EOP 的訓練空域外框(v2.4,紫色虛線,最先畫、壓在最底下)。縱谷那塊航圖上本來就有紫框,
     綠島那塊航圖上沒有,這裡畫出來學員才知道範圍。 */
  if(s.area){
    var A=Data.AREAS[s.area], ring=areaRing(A), da2='';
    for(i=0;i<ring.length;i++){p=P(ring[i].lat,ring[i].lon);da2+=(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)+' ';}
    g+='<path class="area" d="'+da2+'Z" fill="#8E2A8E" fill-opacity=".07" stroke="#8E2A8E" stroke-width="1.6" stroke-dasharray="5 3"/>';
  }

  /* 另一組答案的航路（橘色,先畫,紅色直飛疊在上面）*/
  if(r.alt){
    var da='';
    for(i=0;i<r.alt.pts.length;i++){p=P(r.alt.pts[i].lat,r.alt.pts[i].lon);da+=(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)+' ';}
    g+='<path d="'+da+'" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round" opacity=".75"/>';
    g+='<path class="alt-route" d="'+da+'" fill="none" stroke="'+ALT_COLOR+'" stroke-width="2.6" stroke-linejoin="round"/>';
    for(i=1;i<r.alt.pts.length-1;i++){
      p=P(r.alt.pts[i].lat,r.alt.pts[i].lon);
      g+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="2.6" fill="'+ALT_COLOR+'" stroke="#fff" stroke-width="1"/>';
    }
  }

  /* 航路（直線）*/
  var d='';
  for(i=0;i<r.pts.length;i++){p=P(r.pts[i].lat,r.pts[i].lon);d+=(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)+' ';}
  g+='<path d="'+d+'" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round" opacity=".75"/>';
  g+='<path d="'+d+'" fill="none" stroke="#C41E5A" stroke-width="2.6" stroke-linejoin="round"/>';
  for(i=1;i<r.pts.length-1;i++){
    p=P(r.pts[i].lat,r.pts[i].lon);
    g+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="2.4" fill="#C41E5A" stroke="#fff" stroke-width="1"/>';
  }

  /* 改降場 */
  p=P(Data.DEST[s.dest].lat,Data.DEST[s.dest].lon);
  g+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="8.5" fill="none" stroke="#C41E5A" stroke-width="2.4"/>';

  /* 作用中的 VOR */
  var V=Data.VOR[s.pos.vor];p=P(V.lat,V.lon);
  if(p[0]>-40&&p[0]<W+40&&p[1]>-40&&p[1]<H+40){
    g+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="7" fill="none" stroke="#0F4C81" stroke-width="2"/>'+
       '<line x1="'+p[0].toFixed(1)+'" y1="'+p[1].toFixed(1)+'" x2="'+a[0].toFixed(1)+'" y2="'+a[1].toFixed(1)+
       '" stroke="#0F4C81" stroke-width="1.4" stroke-dasharray="6 4" opacity=".9"/>';
  }

  /* 10 NM 距離環 */
  var rr=Math.abs(P(s.pos.lat+10/60,s.pos.lon)[1]-a[1]);
  g+='<circle cx="'+a[0].toFixed(1)+'" cy="'+a[1].toFixed(1)+'" r="'+rr.toFixed(1)+
     '" fill="none" stroke="#0E2732" stroke-width="1" stroke-dasharray="2 5" opacity=".6"/>';

  /* ND 本機符號，指向 divert 前的原航向（南下或北上，見 scenario.js 的 planTrack）*/
  var trk=s.pos.trk;
  g+='<g transform="translate('+a[0].toFixed(1)+','+a[1].toFixed(1)+') rotate('+trk.toFixed(0)+')">'+
     '<path d="M0,-13 L8,9 L0,5 L-8,9 Z" fill="#F4F0E4" stroke="#0E2732" stroke-width="1.8" stroke-linejoin="round"/>'+
     '</g>';

  /* 北標與比例尺 */
  g+='<g transform="translate('+(W-18)+',20)"><line x1="0" y1="10" x2="0" y2="-9" stroke="#0E2732" stroke-width="1.4"/>'+
     '<polygon points="0,-12 3.4,-5 -3.4,-5" fill="#0E2732"/><text x="0" y="22" font-size="9" text-anchor="middle" fill="#0E2732">N</text></g>';
  g+='<g transform="translate(16,'+(H-14)+')"><line x1="0" y1="0" x2="'+rr.toFixed(1)+
     '" y2="0" stroke="#0E2732" stroke-width="1.6"/><line x1="0" y1="-3.5" x2="0" y2="3.5" stroke="#0E2732" stroke-width="1.6"/>'+
     '<line x1="'+rr.toFixed(1)+'" y1="-3.5" x2="'+rr.toFixed(1)+'" y2="3.5" stroke="#0E2732" stroke-width="1.6"/>'+
     '<text x="'+(rr/2).toFixed(1)+'" y="-6" font-size="9" text-anchor="middle" fill="#0E2732">10 NM</text></g>';

  /* 有另一組航路時才畫圖例:紅 = 直飛、橘 = 另一組(文字分場,例如「經恆春」「經恆春、高雄、永康」)。
     文字裡的 \n 是換行(英文太長時分兩行)。框的寬度照最長那一行估:中日韓字約 9.5、其他約 5.4
     (font-size 9.5 的 Helvetica),最少維持原本的 118;高度照總行數。擺哪個角見 legendSpot */
  if(r.alt){
    var lg=[['#C41E5A',I18n.t(lang,'map.direct')],[ALT_COLOR,I18n.t(lang,'map.alt.'+s.dest)]];
    var CJK=/[\u3000-\u9fff\uff00-\uffef]/g, tw=0, rows=0, lines, ln, y;
    for(i=0;i<lg.length;i++){
      lines=lg[i][1].split('\n'); rows+=lines.length;
      for(ln=0;ln<lines.length;ln++)
        tw=Math.max(tw,lines[ln].replace(CJK,'').length*5.4+(lines[ln].match(CJK)||[]).length*9.5);
    }
    var lw=Math.max(118,Math.ceil(31+tw+8)), lh=10+rows*14, at=legendSpot(lw,lh,routeSamples(P,r,s),W,H);
    g+='<g class="legend" transform="translate('+at[0]+','+at[1]+')"><rect x="0" y="0" width="'+lw+
       '" height="'+lh+'" rx="3" fill="#F4F0E4" opacity=".92" stroke="#0E2732" stroke-width=".6"/>';
    for(i=0,y=12;i<lg.length;i++){
      lines=lg[i][1].split('\n');
      g+='<line x1="8" y1="'+y+'" x2="26" y2="'+y+'" stroke="'+lg[i][0]+'" stroke-width="2.6"/>';
      for(ln=0;ln<lines.length;ln++,y+=14)
        g+='<text x="31" y="'+(y+3)+'" font-size="9.5" fill="#0E2732">'+lines[ln]+'</text>';
    }
    g+='</g>';
  }

  return '<div class="mapwrap">'+bg+
    '<svg class="mapfg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+I18n.t(lang,'map.aria')+'">'+g+'</svg></div>';
}

return {CHART:CHART, ALT_COLOR:ALT_COLOR, makeProj:makeProj, mapSVG:mapSVG, legendSpot:legendSpot, routeSamples:routeSamples, areaRing:areaRing};
});
