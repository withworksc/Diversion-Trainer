// 答案模型的自動化測試:油量算式、ETA 進位、MSA/日間限定提示文字。
// 執行:npm test(或 node --test tests/)
const {test,describe}=require('node:test');
const assert=require('node:assert/strict');
const Geo=require('../js/geo.js');
const Data=require('../js/data.js');
const Scenario=require('../js/scenario.js');
const Compute=require('../js/compute.js');

function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

test('compute:油量算式 req=burn+reserve,remain=fuel-burn',()=>{
  const r=rng(10);
  for(let i=0;i<2000;i++){
    const s=Scenario.makeScenario('auto',r), res=Compute.compute(s);
    assert.ok(Math.abs(res.req-(res.burn+Data.RESERVE))<1e-9);
    assert.ok(Math.abs(res.remain-(s.fuel-res.burn))<1e-9);
    assert.ok(res.burn>0);
  }
});

test('compute:距離與航向跟 Geo 直接算的結果一致(不是另外抄一份公式)',()=>{
  const r=rng(11);
  for(let i=0;i<2000;i++){
    const s=Scenario.makeScenario('auto',r), res=Compute.compute(s);
    const d=Geo.dist(s.pos,Data.DEST[s.dest]), tt=Geo.trueBrg(s.pos,Data.DEST[s.dest]);
    assert.ok(Math.abs(res.dirD-d)<1e-9);
    assert.ok(Math.abs(res.dirTT-tt)<1e-9);
    assert.ok(Math.abs(res.totD-d)<1e-9); // buildRoute 目前永遠是兩點直線
  }
});

test('compute:目前航路永遠是兩點直線,r.multi 恆為 false',()=>{
  // buildRoute 改成多點連線時,這個測試會失敗,提醒要一起檢查 legTable/answers 的分段顯示
  const r=rng(12);
  for(let i=0;i<2000;i++){
    const s=Scenario.makeScenario('auto',r), res=Compute.compute(s);
    assert.equal(res.multi,false);
    assert.equal(res.legs.length,1);
  }
});

describe('compute:ETA 進位跨過 60 分與跨過午夜',()=>{
  test('mm 加總超過 60 分要進位到下一個小時',()=>{
    assert.equal(Compute.hhmm(10,75),'1115');
  });
  test('跨過午夜要回到 00 開頭',()=>{
    assert.equal(Compute.hhmm(23,90),'0030');
  });
});

test('answers:HOLD 觸發只在考題標記 hold 時出現',()=>{
  const pos=Scenario.makePos(rng(20));
  const base={pos,dest:'RCFN',hh:10,mm:0,gs:110,alt:2500,fuel:20,lr:false};
  const hold={...base,trig:{id:'runway',hold:true}}, turn={...base,trig:{id:'instructor',hold:false}};
  const rHold=Compute.compute(hold), rTurn=Compute.compute(turn);
  const aHold=Compute.answers(hold,rHold), aTurn=Compute.answers(turn,rTurn);
  assert.match(aHold[2],/HOLD/);
  assert.match(aTurn[2],/TURN/);
  assert.doesNotMatch(aTurn[2],/HOLD/);
});

test('answers:MSA 提示只在 r.ridge 為真時出現(大漢山字樣)',()=>{
  const trig={id:'instructor',hold:false};
  const s1={pos:{lat:22.20,lon:120.90,fi:3.0,ref:'DR',side:'on',d:0.4,vor:'HCN'},dest:'RCFN',hh:10,mm:0,gs:110,alt:2500,fuel:20,lr:false,trig};
  const s2={pos:{lat:22.55,lon:120.98,fi:6.5,ref:'JL',side:'on',d:0.4,vor:'GID'},dest:'RCFN',hh:10,mm:0,gs:110,alt:2500,fuel:20,lr:false,trig};
  const r1=Compute.compute(s1), r2=Compute.compute(s2);
  assert.equal(r1.ridge,true); assert.equal(r2.ridge,false);
  assert.match(Compute.answers(s1,r1)[4],/大漢山/);
  assert.doesNotMatch(Compute.answers(s2,r2)[4],/大漢山/);
});

test('answers:無跑道燈的場才會出現日間限定警語',()=>{
  const trig={id:'instructor',hold:false};
  const litDest={pos:{lat:22.20,lon:120.90,fi:3.0,ref:'DR',side:'on',d:0.4,vor:'HCN'},dest:'RCFN',hh:10,mm:0,gs:110,alt:2500,fuel:20,lr:false,trig};
  const darkDest={...litDest,dest:'RCLY'};
  assert.match(Compute.answers(darkDest,Compute.compute(darkDest))[6],/日間限定/);
  assert.doesNotMatch(Compute.answers(litDest,Compute.compute(litDest))[6],/日間限定/);
});

test('answers:油量不足時,燃油答案要出現紅字警告',()=>{
  const trig={id:'instructor',hold:false};
  // 故意擺一個很遠的目的地、油量給很低,逼出 fuel<req 的分支
  const s={pos:{lat:22.05,lon:120.90,fi:1.5,ref:'DR',side:'on',d:0.4,vor:'HCN'},dest:'RCKH',hh:10,mm:0,gs:90,alt:3000,fuel:1.0,lr:false,trig};
  const r=Compute.compute(s);
  assert.ok(s.fuel<r.req);
  assert.match(Compute.answers(s,r)[6],/不可接受/);
});

describe('v2.2:方向與南端起始點',()=>{
  const trig={id:'instructor',hold:false};
  const north={pos:{lat:21.93,lon:120.76,fi:-2,ref:'NW',side:'on',d:0.5,vor:'HCN',trk:80},dir:'N',
               plan:Scenario.DIRS.N,dest:'RCFN',hh:10,mm:0,gs:110,alt:2500,fuel:25,lr:true,trig};
  test('SITUATION 標題帶出原航線與方向',()=>{
    const h=Compute.briefHTML(north,Compute.compute(north));
    assert.match(h,/RCKW → RCFN 北上/);
  });
  test('南端往 RCFN:MSA 提示說的是恆春半島,不是大漢山',()=>{
    const s={...north,dir:'S',plan:Scenario.DIRS.S,alt:3000};
    const A=Compute.answers(s,Compute.compute(s));
    assert.match(A[4],/恆春半島/); assert.doesNotMatch(A[4],/大漢山/);
  });
  test('東岸往 RCFN 的 MSA 提示照舊是大漢山',()=>{
    const s={...north,pos:{lat:22.20,lon:120.90,fi:3.0,ref:'DR',side:'on',d:0.4,vor:'HCN',trk:190},dir:'S',plan:Scenario.DIRS.S,alt:3000};
    const A=Compute.answers(s,Compute.compute(s));
    assert.match(A[4],/大漢山/);
  });
});

describe('v2.2.1:油量答案只報需要與剩餘',()=>{
  const trig={id:'instructor',hold:false};
  const base={dir:'S',plan:Scenario.DIRS.S,pos:{lat:22.20,lon:120.90,fi:3.0,ref:'DR',side:'on',d:0.4,vor:'HCN',trk:190},dir:'S',plan:Scenario.DIRS.S,
              dest:'RCLY',hh:10,mm:0,gs:110,alt:3000,fuel:20,lr:false,trig};
  test('大字只有「需要 X gal」跟「落地剩 Y gal」,沒有保留油的算式',()=>{
    const r=Compute.compute(base), big=Compute.answers(base,r)[6].match(/<p class="big">.*?<\/p>/)[0];
    assert.match(big,/需要 <em>[\d.]+ gal<\/em>/);
    assert.match(big,/落地剩 [\d.]+ gal/);
    assert.doesNotMatch(big,/保留|＋|＝/);
  });
  test('大字的需要 = 這趟燒的油(不含保留油)',()=>{
    const r=Compute.compute(base), big=Compute.answers(base,r)[6].match(/<p class="big">.*?<\/p>/)[0];
    assert.ok(big.includes(r.burn.toFixed(1)+' gal'),`burn=${r.burn.toFixed(1)} big=${big}`);
    assert.ok(!big.includes(r.req.toFixed(1)+' gal'));
  });
  test('保留油還是判斷夠不夠的標準:剩油低於 3.3 gal 要出紅字',()=>{
    const low={...base,dest:'RCKH',fuel:5.0};
    const r=Compute.compute(low);
    assert.ok(r.remain<Data.RESERVE);
    assert.match(Compute.answers(low,r)[6],/不可接受/);
  });
});

describe('v2.2.1:航向報真航向',()=>{
  const trig={id:'instructor',hold:false};
  const s={pos:{lat:22.20,lon:120.90,fi:3.0,ref:'DR',side:'on',d:0.4,vor:'HCN',trk:190},dir:'S',plan:Scenario.DIRS.S,
           dest:'RCLY',hh:10,mm:0,gs:110,alt:3000,fuel:20,lr:false,trig};
  test('第 4 格大字是 TH,值等於第一段的真航跡',()=>{
    const r=Compute.compute(s), A=Compute.answers(s,r);
    const big=A[3].match(/<p class="big">.*?<\/p>/)[0];
    assert.match(big,/TH <em>\d{3}°<\/em>/);
    assert.ok(big.includes(Geo.fmt3(r.first.tt)),`TT=${Geo.fmt3(r.first.tt)} big=${big}`);
    assert.doesNotMatch(big,/MH/);
  });
  test('磁航向還是算給你,放在下面的說明裡',()=>{
    const r=Compute.compute(s), A=Compute.answers(s,r);
    assert.match(A[3],new RegExp('MH '+Geo.fmt3(r.first.mh)+'°'));
    assert.match(A[3],/VAR 4°W/);
  });
  test('TURN 的初始概略轉向也是真航向',()=>{
    const r=Compute.compute(s), A=Compute.answers(s,r);
    assert.ok(A[2].includes('初始概略轉向 '+Geo.fmt3(r.first.tt)+'°'),A[2]);
  });
  test('航段表的欄位是 TH',()=>{
    const r=Compute.compute(s);
    const t=Compute.legTable(r);
    assert.match(t,/<th>TH<\/th>/);
    assert.ok(t.includes(Geo.fmt3(r.legs[0].tt)+'°'));
  });
});

describe('v2.2.2:報告點的答案',()=>{
  const trig={id:'instructor',hold:false};
  const mk=dest=>({pos:{lat:22.60,lon:121.03,fi:7.0,ref:'TML',side:'on',d:0.5,vor:'GID',trk:20},dir:'N',
    plan:Scenario.DIRS.N,dest,hh:10,mm:0,gs:110,alt:2500,fuel:22,lr:false,trig});
  for(const k of ['CHISHANG','CHENGGONG','CHANGHONG']){
    test(`${k}:高度講走廊、沒有機場空域與跑道燈、油量說「到達時剩」`,()=>{
      const s=mk(k), r=Compute.compute(s), A=Compute.answers(s,r,'zh');
      assert.match(A[4],/2,500 ft 或以下，沿 C(6|12) 走廊/);
      assert.doesNotMatch(A[4],/目的地空域/);
      assert.match(A[4],/MSA/);
      assert.match(A[6],/到達時剩/); assert.doesNotMatch(A[6],/落地剩|無跑道燈/);
    });
    test(`${k}:英文版沒有中文,也用 on arrival`,()=>{
      const s=mk(k), r=Compute.compute(s);
      const out=[Compute.briefHTML(s,r,'en'),...Compute.answers(s,r,'en')].join(' ');
      assert.doesNotMatch(out,/[一-鿿]/);
      assert.match(out,/on arrival/); assert.match(out,/reporting point/);
    });
  }
  test('長虹橋的地形提示是 5,520 ft,池上、成功是 3,906 ft',()=>{
    const A=k=>Compute.answers(mk(k),Compute.compute(mk(k)),'zh')[4];
    assert.match(A('CHANGHONG'),/5,520 ft/);
    assert.match(A('CHISHANG'),/3,906 ft/);
    assert.match(A('CHENGGONG'),/3,906 ft/);
  });
});

describe('v2.2.2a:港仔鼻的答案',()=>{
  function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  const s=Scenario.makeScenario('GANGZIHBI',rng(51)), r=Compute.compute(s);
  test('高度答案是 4,000 ft 以上,並提到 NANWAN 與半島上空的限航區',()=>{
    const A=Compute.answers(s,r,'zh');
    assert.match(A[4],/<p class="big">4,000 ft 以上<\/p>/);
    assert.match(A[4],/NANWAN/); assert.match(A[4],/HENGCHUNG/);
    assert.doesNotMatch(A[4],/沿 C\d+ 走廊/);
  });
  test('英文版:4,000 ft or above,沒有中文',()=>{
    const out=[Compute.briefHTML(s,r,'en'),...Compute.answers(s,r,'en')].join(' ');
    assert.match(out,/4,000 ft or above/); assert.doesNotMatch(out,/[一-鿿]/);
  });
  test('距離合理:恆春西邊外海到港仔鼻 12–18 NM,往東北(TH 040–080)',()=>{
    assert.ok(r.totD>12&&r.totD<18,`${r.totD.toFixed(1)} NM`);
    assert.ok(r.first.tt>40&&r.first.tt<80,`TT ${r.first.tt.toFixed(0)}`);
  });
});

describe('v2.2.2a:東部改降高雄的另一組答案(先到恆春,再直飛高雄)',()=>{
  const Map=require('../js/map.js');
  function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  const r0=rng(61), kh=[], other=[];
  // other:沒有另一組的目的地(v2.2.3 起台中也有,排除掉,台中的測試在後面)
  for(let i=0;i<400;i++){ const s=Scenario.makeScenario(i%2?'RCKH':'auto',r0); if(s.dest==='RCKH') kh.push(s); else if(s.dest!=='RCMQ') other.push(s); }

  test('改降高雄才有另一組,航路是 位置 → 恆春 → 高雄(恆春以後直線切)',()=>{
    for(const s of kh){
      const r=Compute.compute(s);
      assert.ok(r.alt,'改降高雄應該有另一組');
      assert.deepEqual(r.alt.pts.slice(1).map(p=>p.k||p.n),['HC','RCKH 高雄']);
      assert.equal(r.alt.legs.length,2);
      const sum=r.alt.legs.reduce((a,l)=>a+l.d,0);
      assert.ok(Math.abs(sum-r.alt.totD)<1e-9);
      assert.ok(r.alt.totD>=r.totD-0.05,'繞恆春不會比直飛近(南端起點時恆春幾乎在直飛線上,容許平面近似的小誤差)');
    }
    for(const s of other) assert.equal(Compute.compute(s).alt,null,`${s.dest} 不該有另一組`);
  });
  test('答案:改降高雄時,第 3–7 格都有另一組;其他目的地沒有',()=>{
    const s=kh[0], r=Compute.compute(s), A=Compute.answers(s,r,'zh');
    for(const i of [2,3,4,5,6]) assert.match(A[i],/class="alt"/,`第 ${i+1} 格沒有另一組`);
    assert.match(A[3],new RegExp('TH <em>'+Geo.fmt3(r.alt.first.tt)+'°'));
    assert.match(A[4],/先回恆春，再直線切到高雄/);
    assert.match(A[5],/恆春 → RCKH 高雄/);
    const s2=other[0], A2=Compute.answers(s2,Compute.compute(s2),'zh');
    assert.doesNotMatch(A2.join(''),/class="alt"/);
  });
  test('英文版的另一組:via Hengchun、報告點用航圖拼法、沒有中文',()=>{
    const s=kh[1], r=Compute.compute(s), out=Compute.answers(s,r,'en').join(' ');
    assert.match(out,/direct to Kaohsiung/); assert.match(out,/Hengchun → RCKH Kaohsiung/);
    assert.doesNotMatch(out,/[一-鿿]/);
  });
  test('地圖:改降高雄時多一條橘色航路與圖例,其他目的地沒有;圖例跟著語言',()=>{
    const s=kh[2], r=Compute.compute(s);
    const zh=Map.mapSVG(s,r,'zh'), en=Map.mapSVG(s,r,'en');
    assert.match(zh,/class="alt-route"/); assert.ok(zh.includes(Map.ALT_COLOR));
    assert.match(zh,/經恆春/); assert.match(en,/Via Hengchun/); assert.doesNotMatch(en,/[一-鿿]/);
    const s2=other[0], m2=Map.mapSVG(s2,Compute.compute(s2),'zh');
    assert.doesNotMatch(m2,/alt-route/); assert.doesNotMatch(m2,/經恆春/);
  });
});

describe('v2.2.3:改降台中、松山(直線)',()=>{
  const trig={id:'instructor',hold:false};
  const east={pos:{lat:22.28,lon:120.88,fi:4.0,ref:'DR',side:'on',d:0.4,vor:'HCN'},hh:10,mm:0,gs:110,alt:3000,fuel:20,lr:false,trig};
  const cape={...east,pos:{lat:21.905,lon:120.715,fi:-3,ref:'MBT',side:'on',d:0.2,vor:'HCN'}};
  test('高度照高雄的做法:3,000 ft 或以下,加上各自的中央山脈標高,不報大漢山、不報恆春半島丘陵',()=>{
    for(const [dest,top] of [['RCMQ','10,145'],['RCSS','12,276']]) for(const base of [east,cape]){
      const s={...base,dest}, r=Compute.compute(s), A=Compute.answers(s,r,'zh');
      const direct=A[4].split('<div class="alt">')[0];   // 台中的另一組(經恆春)另外測
      assert.equal(r.ridge,true);
      assert.match(direct,/3,000 ft 或以下/);
      assert.ok(direct.includes(top),`${dest} @ fi=${s.pos.fi} 沒有 ${top}`);
      assert.doesNotMatch(direct,/大漢山|恆春半島南端/);
    }
  });
  test('有燈、不出日間限定;空域照航圖',()=>{
    for(const [dest,air] of [['RCMQ','Taichung D GND-3500'],['RCSS','Songshan C GND-7000']]){
      const s={...east,dest}, A=Compute.answers(s,Compute.compute(s),'zh');
      assert.doesNotMatch(A[6],/日間限定/);
      assert.ok(A[4].includes(air));
    }
  });
  test('直飛是一段直線;松山沒有另一組;松山比台中、花蓮都遠',()=>{
    const d=k=>Compute.compute({...east,dest:k});
    for(const k of ['RCMQ','RCSS']) assert.equal(d(k).multi,false);
    assert.equal(d('RCSS').alt,null);
    assert.ok(d('RCSS').totD>d('RCMQ').totD && d('RCSS').totD>d('RCYU').totD);
  });
  test('英文版:山名用拼音、沒有中文',()=>{
    const s={...east,dest:'RCSS'}, out=Compute.answers(s,Compute.compute(s),'en').join(' ');
    assert.match(out,/Nanhu Dashan/); assert.match(out,/RCSS Songshan|Songshan C/);
    assert.doesNotMatch(out,/[一-鿿]/);
  });
});

describe('v2.2.3a:台中的另一組答案(恆春 → 高雄 → 永康 → 台中)',()=>{
  const Map=require('../js/map.js');
  const trig={id:'instructor',hold:false};
  const east={pos:{lat:22.28,lon:120.88,fi:4.0,ref:'DR',side:'on',d:0.4,vor:'HCN',trk:200},dest:'RCMQ',hh:10,mm:0,gs:110,alt:3000,fuel:20,lr:false,trig};
  const cape={...east,pos:{lat:21.905,lon:120.715,fi:-3,ref:'MBT',side:'on',d:0.2,vor:'HCN',trk:90}};
  test('航路是 位置 → 恆春 → 高雄 → 永康 → 台中,四段加起來等於總距離',()=>{
    for(const s of [east,cape]){
      const r=Compute.compute(s);
      assert.deepEqual(r.alt.pts.slice(1).map(p=>p.k||p.n),['HC','RCKH 高雄','YK','RCMQ 台中']);
      assert.equal(r.alt.legs.length,4);
      assert.ok(Math.abs(r.alt.legs.reduce((a,l)=>a+l.d,0)-r.alt.totD)<1e-9);
    }
  });
  test('永康在航圖上的三角形附近(台南),高雄 → 永康 → 台中大致往北',()=>{
    const r=Compute.compute(east), L=r.alt.legs;
    assert.ok(Math.abs(Data.YK.lat-23.0165)<0.01&&Math.abs(Data.YK.lon-120.2477)<0.01);
    assert.ok(L[2].tt>330||L[2].tt<30,`高雄 → 永康 TT ${L[2].tt.toFixed(0)}`);
    assert.ok(L[3].tt>0&&L[3].tt<40,`永康 → 台中 TT ${L[3].tt.toFixed(0)}`);
  });
  test('答案:第 3–7 格都有另一組,標題寫經恆春、高雄、永康;高度說明講西部平原、不再提北大武山',()=>{
    const r=Compute.compute(east), A=Compute.answers(east,r,'zh');
    for(const i of [2,3,4,5,6]) assert.match(A[i],/class="alt"/,`第 ${i+1} 格沒有另一組`);
    assert.match(A[2],/經恆春、高雄、永康到台中/); assert.doesNotMatch(A.join(''),/直飛高雄/);
    assert.match(A[4],/沿西部平原北上到台中/);
    assert.doesNotMatch(A[4].split('<div class="alt">')[1],/北大武山/);
    assert.match(A[5],/高雄 → 永康/); assert.match(A[5],/永康 → RCMQ 台中/);
  });
  test('高雄的標題、說明、圖例沒有被改到',()=>{
    const s={...east,dest:'RCKH'}, r=Compute.compute(s), A=Compute.answers(s,r,'zh');
    assert.match(A[2],/先到恆春，再直飛高雄/); assert.match(A[4],/不跨中央山脈/);
    assert.deepEqual(r.alt.pts.slice(1).map(p=>p.k||p.n),['HC','RCKH 高雄']);
    assert.match(Map.mapSVG(s,r,'zh'),/>經恆春</);
  });
  test('英文版:via Hengchun, Kaohsiung and Yongkang、沒有中文',()=>{
    const out=Compute.answers(east,Compute.compute(east),'en').join(' ');
    assert.match(out,/via Hengchun, Kaohsiung and Yongkang to Taichung/); assert.match(out,/Kaohsiung → Yongkang/);
    assert.doesNotMatch(out,/[一-鿿]/);
  });
  test('地圖:橘線經過四個點、圖例寫經恆春、高雄、永康,框夠寬放得下英文',()=>{
    const r=Compute.compute(east);
    const zh=Map.mapSVG(east,r,'zh'), en=Map.mapSVG(east,r,'en');
    assert.match(zh,/class="alt-route"/); assert.match(zh,/經恆春、高雄、永康/);
    assert.match(en,/>Via Hengchun,<\/text>/); assert.match(en,/>Kaohsiung, Yongkang<\/text>/);   // 英文分兩行
    const [w,h]=en.match(/<g class="legend" transform="translate\([\d.]+,[\d.]+\)"><rect x="0" y="0" width="(\d+)" height="(\d+)"/).slice(1).map(Number);
    assert.ok(w>=31+'Kaohsiung, Yongkang'.length*5.4,`圖例框 ${w}px 太窄`); assert.equal(h,10+3*14);
  });
});

test('v2.2.3a:圖例不會壓到航線、改降場圈、本機符號(高雄、台中各 200 題,中英文)',()=>{
  const Map=require('../js/map.js');
  function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  const r0=rng(71); let fallback=0;
  for(let i=0;i<400;i++){
    const s=Scenario.makeScenario(i%2?'RCKH':'RCMQ',r0), r=Compute.compute(s);
    for(const lang of ['zh','en']){
      const m=Map.mapSVG(s,r,lang).match(/<g class="legend" transform="translate\(([\d.-]+),([\d.-]+)\)"><rect x="0" y="0" width="(\d+)" height="(\d+)"/);
      assert.ok(m,'沒有圖例');
      const [x,y,w,h]=m.slice(1).map(Number);
      assert.ok(x>=0&&y>=0&&x+w<=376&&y+h<=436,`圖例超出地圖 ${x},${y},${w}x${h}`);
      // 跟 mapSVG 同一個投影,把兩條航線、本機、改降場的取樣點都拿來檢查(四個角都壓到時會退回左上)
      const P=Map.makeProj(r.pts.concat(r.alt.pts,[s.pos,Data.DEST[s.dest]]),376,436,22,0.72);
      if(Map.routeSamples(P,r,s).some(([px,py])=>px>x-12&&px<x+w+12&&py>y-12&&py<y+h+12)) fallback++;
    }
  }
  assert.equal(fallback,0,`${fallback} 張圖的圖例壓到航線或改降場圈`);
});

describe('v2.2.3b:radial 照航圖羅盤玫瑰算(偏角 3°W,VOR 在玫瑰圓心)',()=>{
  const trig={id:'instructor',hold:false};
  const base={dir:'S',dest:'CHENGGONG',hh:10,mm:26,gs:140,alt:3000,fuel:18.1,lr:false,trig};
  test('VOR 正西方的點:真方位 270 → R-273(不是 VAR 4°W 的 R-274)',()=>{
    const V=Data.VOR.GID, k=Math.cos(V.lat*Math.PI/180);
    const s={...base,pos:{lat:V.lat,lon:V.lon-20/(60*k),fi:7.9,ref:'ZB',side:'on',d:0.5,vor:'GID',trk:200}};
    const r=Compute.compute(s);
    assert.equal(r.radial,'273'); assert.equal(r.dme,20);
  });
  test('使用者回報的那題(知本外海,改降成功):同一個位置現在報 R-275 / 23 DME',()=>{
    // 舊版報 R-276 / 22,照航圖玫瑰畫會偏 1.5 NM(GID 放在機場、又多算 1° 磁差)
    const s={...base,pos:{lat:22.6859,lon:121.0632,fi:7.918,ref:'ZB',side:'on',d:0.5,vor:'GID',trk:200}};
    const r=Compute.compute(s);
    assert.equal(r.radial,'275'); assert.equal(r.dme,23);
  });
  test('航向答案的磁差照舊是 4°W(TT + 4 = MH)',()=>{
    const s={...base,pos:{lat:22.6859,lon:121.0632,fi:7.918,ref:'ZB',side:'on',d:0.5,vor:'GID',trk:200}};
    const r=Compute.compute(s);
    assert.equal(Math.round(r.first.mh),Math.round((r.first.tt+4)%360));
  });
});

describe('v2.4:EOP 的答案與地圖',()=>{
  const Map=require('../js/map.js');
  function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  const r0=rng(51), all=[]; for(let i=0;i<1000;i++) all.push(Scenario.makeScenario('auto',r0,'EOP'));
  test('標題列寫 EOP 與空域名稱,不寫越野航線方向',()=>{
    for(const s of all.slice(0,50)){
      const h=Compute.briefHTML(s,Compute.compute(s),'zh');
      assert.match(h,/EOP · (縱谷|綠島)訓練空域/); assert.doesNotMatch(h,/南下|北上/);
    }
  });
  test('高度格:地形照標高點算(有就報 ft),不出 Stage 2 的大漢山/恆春半島句子;回豐年不說北上 C8',()=>{
    for(const s of all){
      const r=Compute.compute(s), A=Compute.answers(s,r,'zh')[4];
      assert.doesNotMatch(A,/大漢山|恆春半島南端/);
      if(r.terrain) assert.ok(A.includes(r.terrain.ft.toLocaleString('en-US')+' ft'));
      if(s.dest==='RCFN'){ assert.match(A,/回本場/); assert.doesNotMatch(A,/北上/); }
    }
  });
  test('英文版:1000 題 SITUATION 與八格答案沒有中文',()=>{
    for(const s of all){
      const r=Compute.compute(s), out=[Compute.briefHTML(s,r,'en'),...Compute.answers(s,r,'en')].join(' ');
      assert.doesNotMatch(out,/[一-鿿]/);
    }
  });
  test('地圖:畫出訓練空域外框;Stage 2 沒有',()=>{
    const s=all[0], m=Map.mapSVG(s,Compute.compute(s),'zh');
    assert.match(m,/class="area"/);
    const s2=Scenario.makeScenario('RCGI',rng(3));
    assert.doesNotMatch(Map.mapSVG(s2,Compute.compute(s2),'zh'),/class="area"/);
    const ring=Map.areaRing(Data.AREAS.LUDAO), V=Data.VOR.GID;
    for(const p of ring.slice(1)) assert.ok(Math.abs(Geo.dist(V,p)-10)<0.05);
  });
});

describe('v2.4.1:豐濱的答案(EOP)',()=>{
  const r0=rng(91), ss=[]; for(let i=0;i<200;i++) ss.push(Scenario.makeScenario('FONGBIN',r0,'EOP'));
  test('高度講 C6 走廊、沒有機場空域、有航圖地形提示,油量說「到達時剩」',()=>{
    for(const s of ss){
      const A=Compute.answers(s,Compute.compute(s),'zh');
      assert.match(A[4],/沿 C6 走廊/); assert.doesNotMatch(A[4],/目的地空域/);
      assert.match(A[4],/長虹橋北邊/); assert.match(A[4],/MSA|標高/);
      assert.match(A[6],/到達時剩/);
    }
  });
  test('英文版沒有中文,報告點名稱照航圖拼 Fongbin',()=>{
    for(const s of ss.slice(0,50)){
      const r=Compute.compute(s), out=[Compute.briefHTML(s,r,'en'),...Compute.answers(s,r,'en')].join(' ');
      assert.doesNotMatch(out,/[一-鿿]/); assert.match(out,/Fongbin/);
    }
  });
});
