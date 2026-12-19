// 出題邏輯的自動化測試:擺位範圍、改降場加權分布、VOR 切換、MSA 提示規則。
// 執行:npm test(或 node --test tests/)
const {test,describe}=require('node:test');
const assert=require('node:assert/strict');
const Data=require('../js/data.js');
const Scenario=require('../js/scenario.js');
const Geo=require('../js/geo.js');

// 固定種子的亂數(mulberry32),失敗時可以重現同一題
function rng(seed){return function(){seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

test('makePos:fi 落在東岸 1.2–8.0 或南端 −3–0.6,VOR 選擇跟 fi<4.5 一致',()=>{
  const r=rng(1);
  for(let i=0;i<5000;i++){
    const p=Scenario.makePos(r);
    assert.ok((p.fi>=1.2&&p.fi<=8.0)||(p.fi>=-3&&p.fi<=0.6),`fi=${p.fi}`);
    assert.equal(p.vor,p.fi<4.5?'HCN':'GID');
  }
});

test('makePos:南端(貓鼻頭到鵝鑾鼻)的起始點約佔 CAPE_SHARE(2 萬題,容差 ±2 個百分點)',()=>{
  const r=rng(11),N=20000;let cape=0;
  for(let i=0;i<N;i++) if(Scenario.makePos(r).fi<1) cape++;
  const pct=cape/N*100, exp=Scenario.CAPE_SHARE*100;
  assert.ok(Math.abs(pct-exp)<2,`南端 ${pct.toFixed(1)}%,預期約 ${exp}%`);
});

test('makePos:南端的位置名稱是鵝鑾鼻、南灣、貓鼻頭外海;英文版用航圖上的拼法',()=>{
  const r=rng(12);
  for(let i=0;i<3000;i++){
    const p=Scenario.makePos(r);
    if(p.fi>=0) continue;
    assert.match(Scenario.posName(p,'zh'),
      /^(鵝鑾鼻|南灣|貓鼻頭)(外海|(北|東北|東|東南|南|西南|西|西北)方\d+ NM 外海)$/,Scenario.posName(p,'zh'));
    assert.match(Scenario.posName(p,'en'),
      /^(off (Eluanbi|Nanwan|Maobitou)|\d+ NM (north|northeast|east|southeast|south|southwest|west|northwest) of (Eluanbi|Nanwan|Maobitou), offshore)$/,
      Scenario.posName(p,'en'));
  }
});

test('makePos:原航向跟方向一致——東岸南下往南飛、北上往北飛',()=>{
  const r=rng(13);
  for(let i=0;i<3000;i++){
    const s=Scenario.makePos(r,'S'), n=Scenario.makePos(r,'N');
    if(s.fi>=1.2) assert.ok(s.trk>90&&s.trk<270,`南下 fi=${s.fi.toFixed(2)} trk=${s.trk.toFixed(0)}`);
    if(n.fi>=1.2) assert.ok(n.trk<90||n.trk>270,`北上 fi=${n.fi.toFixed(2)} trk=${n.trk.toFixed(0)}`);
  }
});

test('makePos:南端沿岸南下往西(往貓鼻頭、RCKW)、北上往東(往鵝鑾鼻)',()=>{
  const r=rng(14);let n=0;
  for(let i=0;i<5000&&n<300;i++){
    const s=Scenario.makePos(r,'S'); if(s.fi>=-2.9&&s.fi<=-1.1){ n++; assert.ok(s.trk>180&&s.trk<360,`南下 fi=${s.fi.toFixed(2)} trk=${s.trk.toFixed(0)}`); }
    const m=Scenario.makePos(r,'N'); if(m.fi>=-2.9&&m.fi<=-1.1) assert.ok(m.trk>0&&m.trk<180,`北上 fi=${m.fi.toFixed(2)} trk=${m.trk.toFixed(0)}`);
  }
  assert.ok(n>50,'抽到的南端樣本太少');
});

test('pickDest:強制指定的改降場優先於權重',()=>{
  const r=rng(2);
  for(const k of ['RCKH','RCLY','RCFN','RCGI','RCYU','RCKW','RCMQ','RCSS']){
    assert.equal(Scenario.pickDest(k,r),k);
  }
});

test('pickDest:auto 模式的分布大致符合 WEIGHT(2 萬題,容差 ±20% 相對誤差)',()=>{
  const r=rng(3),N=20000,count={};
  for(let i=0;i<N;i++){const k=Scenario.pickDest('auto',r);count[k]=(count[k]||0)+1;}
  const tot=Scenario.WEIGHT.reduce((s,[,w])=>s+w,0);
  for(const [k,w] of Scenario.WEIGHT){
    const exp=N*w/tot, got=count[k]||0;
    assert.ok(Math.abs(got-exp)/exp<0.2,`${k}: 抽到 ${got},預期約 ${exp.toFixed(0)}`);
  }
});

describe('crossesRidge:MSA 提示規則',()=>{
  const cases=[
    ['RCKH',{fi:-2},false],['RCKW',{fi:-2},false],['RCGI',{fi:-1},false],
    ['RCFN',{fi:-2},true],['RCYU',{fi:-1},true],
    ['RCGI',{fi:2},false],['RCLY',{fi:7},false],
    ['RCKH',{fi:2},true],['RCKH',{fi:7},true],
    ['RCFN',{fi:3.0},true],['RCFN',{fi:4.0},false],
    ['RCYU',{fi:3.0},true],['RCYU',{fi:4.0},false],
    ['RCKW',{fi:5.0},true],['RCKW',{fi:4.0},false],
    // v2.2.3:台中、松山從哪裡直飛都跨中央山脈,南端(fi<0)也一樣
    ...[-2.5,-1,0.5,1.2,3,4.5,6,8].flatMap(fi=>[['RCMQ',{fi},true],['RCSS',{fi},true]])
  ];
  for(const [dest,pos,exp] of cases){
    test(`${dest} @ fi=${pos.fi} → ${exp}`,()=>{assert.equal(Scenario.crossesRidge(pos,dest),exp)});
  }
});

test('makeScenario:欄位範圍(距台、地速、油量、高度)都符合 docs/HANDOFF.md §2.7 的設定',()=>{
  const r=rng(4),N=20000;
  for(let i=0;i<N;i++){
    const s=Scenario.makeScenario('auto',r);
    assert.ok(s.hh>=7&&s.hh<16,`hh=${s.hh}`);
    assert.ok(s.mm>=0&&s.mm<60,`mm=${s.mm}`);
    assert.equal(s.gs%5,0);
    assert.ok(s.gs>=85&&s.gs<=160,`gs=${s.gs}`);
    assert.ok(Data.DEST[s.dest],`未知改降場 ${s.dest}`);
    assert.equal(s.alt,s.dir==='N'?2500:3000,`${s.dir} 的高度 ${s.alt}`);
    assert.notEqual(s.dest,s.plan.to,'不會改降到原目的地');
    if(s.lr) assert.ok(s.fuel>=25.5&&s.fuel<=32,`long range fuel=${s.fuel}`);
    else assert.ok(s.fuel>=17.5&&s.fuel<=23,`standard fuel=${s.fuel}`);
  }
});

test('makeScenario:long range 油箱比例大約 35%(2 萬題,容差 ±3 個百分點)',()=>{
  const r=rng(5),N=20000;let lr=0;
  for(let i=0;i<N;i++) if(Scenario.makeScenario('auto',r).lr) lr++;
  const pct=lr/N*100;
  assert.ok(Math.abs(pct-35)<3,`long range 比例 ${pct.toFixed(1)}%`);
});

describe('v2.2:南下/北上、回航場不進隨機',()=>{
  test('隨機(auto)不會抽到 RCFN、RCKW(2 萬題)',()=>{
    const r=rng(21);
    for(let i=0;i<20000;i++){
      const s=Scenario.makeScenario('auto',r);
      assert.ok(s.dest!=='RCFN'&&s.dest!=='RCKW',`抽到 ${s.dest}`);
    }
  });
  test('指定 RCFN 一定是南下(RCFN → RCKW)、指定 RCKW 一定是北上',()=>{
    const r=rng(22);
    for(let i=0;i<500;i++){
      const a=Scenario.makeScenario('RCFN',r), b=Scenario.makeScenario('RCKW',r);
      assert.equal(a.dir,'S'); assert.equal(a.dest,'RCFN'); assert.equal(a.alt,3000);
      assert.equal(b.dir,'N'); assert.equal(b.dest,'RCKW'); assert.equal(b.alt,2500);
    }
  });
  test('南下、北上各約一半(2 萬題,容差 ±2 個百分點)',()=>{
    const r=rng(23),N=20000;let north=0;
    for(let i=0;i<N;i++) if(Scenario.makeScenario('auto',r).dir==='N') north++;
    const pct=north/N*100;
    assert.ok(Math.abs(pct-Scenario.NORTH_SHARE*100)<2,`北上 ${pct.toFixed(1)}%`);
  });
  test('狀況文字照方向代換:原目的地與「南下/北上」都對',()=>{
    const r=rng(24);
    for(let i=0;i<3000;i++){
      const s=Scenario.makeScenario('auto',r);
      for(const lang of ['zh','en']){
        const txt=Scenario.trigText(s,lang);
        assert.doesNotMatch(txt,/\{ad\}|\{dir\}/);
        const other=s.plan.to==='RCKW'?'RCFN':'RCKW';
        assert.ok(!txt.includes(other),`${s.dir}/${lang}:${txt}`);
      }
      if(s.trig.id==='coast'){
        assert.ok(Scenario.trigText(s,'zh').includes(s.dir==='N'?'北上':'南下'),Scenario.trigText(s,'zh'));
        assert.ok(Scenario.trigText(s,'en').includes(s.dir==='N'?'northbound':'southbound'),Scenario.trigText(s,'en'));
      }
    }
  });
  test('不認得的改降場代碼當成隨機,不會壞掉',()=>{
    const s=Scenario.makeScenario('XXXX',rng(25));
    assert.ok(Data.DEST[s.dest]); assert.notEqual(s.dest,'XXXX');
  });
});

describe('v2.2.2:改降到報告點(池上、成功、長虹橋)',()=>{
  const PTS=['CHISHANG','CHENGGONG','CHANGHONG'];
  test('三個報告點都在隨機池裡,加起來大約四分之一的題目(2 萬題,容差 ±3 個百分點)',()=>{
    const r=rng(31),N=20000;let n=0;
    for(let i=0;i<N;i++) if(PTS.includes(Scenario.makeScenario('auto',r).dest)) n++;
    const tot=Scenario.WEIGHT.reduce((s,[,w])=>s+w,0), exp=30/tot*100, pct=n/N*100;
    assert.ok(Math.abs(pct-exp)<3,`報告點 ${pct.toFixed(1)}%,預期約 ${exp.toFixed(1)}%`);
  });
  test('指定報告點:南下北上都會出,改降目的地就是它',()=>{
    const r=rng(32);
    for(const k of PTS){
      const dirs=new Set();
      for(let i=0;i<200;i++){ const s=Scenario.makeScenario(k,r); assert.equal(s.dest,k); dirs.add(s.dir); }
      assert.deepEqual([...dirs].sort(),['N','S'],`${k} 應該兩個方向都有`);
    }
  });
  test('報告點從 C8 任何位置直飛都要提示 MSA(會碰到海岸山脈或都蘭一帶)',()=>{
    for(const k of PTS) for(const fi of [-2.5,-1,0.5,1.2,3,4.5,6,8])
      assert.equal(Scenario.crossesRidge({fi},k),true,`${k} @ fi=${fi}`);
  });
  test('座標釘在航圖量到的位置(改了要重新量)',()=>{
    const want={CHISHANG:[23.121,121.219],CHENGGONG:[23.102,121.387],CHANGHONG:[23.465,121.510]};
    for(const [k,[la,lo]] of Object.entries(want)){
      const p=Data.DEST[k];
      assert.equal(p.kind,'pt'); assert.equal(p.lat,la); assert.equal(p.lon,lo);
    }
  });
});

describe('v2.2.2a:恆春西邊外海直接改降港仔鼻(4,000 ft 以上)',()=>{
  test('隨機時約 GZB_SHARE 的題目是這題(2 萬題,容差 ±1.5 個百分點)',()=>{
    const r=rng(41),N=20000;let n=0;
    for(let i=0;i<N;i++) if(Scenario.makeScenario('auto',r).dest===Scenario.GZB) n++;
    const pct=n/N*100, exp=Scenario.GZB_SHARE*100;
    assert.ok(Math.abs(pct-exp)<1.5,`港仔鼻 ${pct.toFixed(1)}%,預期約 ${exp}%`);
  });
  test('港仔鼻一定配恆春西邊外海的起點,反過來也是(一般題目不會抽到港仔鼻)',()=>{
    const r=rng(42);
    for(let i=0;i<20000;i++){
      const s=Scenario.makeScenario('auto',r), west=(s.pos.ref==='HC');
      assert.equal(west, s.dest===Scenario.GZB, `dest=${s.dest} ref=${s.pos.ref}`);
      if(west){
        assert.ok(s.pos.lat>=21.987-1e-9&&s.pos.lat<=22.095+1e-9&&Math.abs(s.pos.lon-120.653)<1e-9,`起點不在西側那段:${s.pos.lat},${s.pos.lon}`);
        assert.equal(s.pos.vor,'HCN');
      }
    }
  });
  test('選單指定港仔鼻:一定出這題,南下北上都有',()=>{
    const r=rng(43), dirs=new Set();
    for(let i=0;i<300;i++){ const s=Scenario.makeScenario('GANGZIHBI',r); assert.equal(s.dest,'GANGZIHBI'); assert.equal(s.pos.ref,'HC'); dirs.add(s.dir); }
    assert.deepEqual([...dirs].sort(),['N','S']);
  });
  test('位置描述以恆春報告點為參考,中英文都對',()=>{
    const r=rng(44);
    for(let i=0;i<200;i++){
      const s=Scenario.makeScenario('GANGZIHBI',r);
      assert.match(Scenario.posName(s.pos,'zh'),/^恆春(外海|(西|西北|西南)方\d+ NM 外海)$/,Scenario.posName(s.pos,'zh'));
      assert.match(Scenario.posName(s.pos,'en'),/^(off Hengchun|\d+ NM (west|northwest|southwest) of Hengchun, offshore)$/,Scenario.posName(s.pos,'en'));
    }
  });
  test('原航向:南下指向 RCKW(繞過貓鼻頭進場)、北上指向貓鼻頭(剛從 RCKW 起飛沿西岸南下)',()=>{
    const Geo=require('../js/geo.js'), r=rng(45);
    for(let i=0;i<300;i++){
      const s=Scenario.makeScenario('GANGZIHBI',r);
      const target = s.dir==='S' ? Data.AD.RCKW : Data.CAPE[0];
      assert.ok(Math.abs(s.pos.trk-Geo.trueBrg(s.pos,target))<1e-9,`${s.dir} trk=${s.pos.trk.toFixed(0)}`);
    }
  });
  test('港仔鼻的座標釘在航圖量到的位置,而且在 NANWAN 西界(120.919E)西邊',()=>{
    const p=Data.DEST.GANGZIHBI;
    assert.equal(p.lat,22.140); assert.equal(p.lon,120.896); assert.equal(p.altMin,4000);
    assert.ok(p.lon<120.919);
  });
});

describe('v2.4:EOP 模式(訓練空域)',()=>{
  const Geo=require('../js/geo.js');
  const N=5000, r=rng(41), all=[];
  for(let i=0;i<N;i++) all.push(Scenario.makeScenario('auto',r,'EOP'));
  test('起始點都在訓練空域裡:縱谷在紫框內,綠島在 GID 東半圓(照玫瑰的 R-000 到 R-180)、10 NM 內',()=>{
    const V=Data.VOR.GID;
    for(const s of all){
      assert.equal(s.mode,'EOP'); assert.equal(s.pos.vor,'GID');
      if(s.area==='VALLEY') assert.ok(Scenario.inPoly(s.pos,Data.AREAS.VALLEY.poly),`縱谷外 ${s.pos.lat},${s.pos.lon}`);
      else{
        const d=Geo.dist(V,s.pos), radial=(Geo.trueBrg(V,s.pos)+V.decl+360)%360;
        assert.ok(d>=0.99&&d<=10.01,`離 GID ${d.toFixed(2)} NM`);
        assert.ok(radial<=180.01,`R-${radial.toFixed(1)} 不在東半邊`);
      }
    }
  });
  test('兩個空域大約各半;高度:縱谷 6,500–9,500、綠島 1,500–9,500,都是 500 的倍數',()=>{
    const v=all.filter(s=>s.area==='VALLEY').length/N;
    assert.ok(Math.abs(v-0.5)<0.03,`縱谷 ${(v*100).toFixed(1)}%`);
    for(const s of all){
      const A=Data.AREAS[s.area];
      assert.ok(s.alt>=A.altMin&&s.alt<=A.altMax&&s.alt%500===0,`${s.area} ${s.alt}`);
    }
  });
  test('改降場:不出台中、松山、港仔鼻;豐年會出;選單指定這三個也不會出',()=>{
    const seen=new Set(all.map(s=>s.dest));
    for(const k of Scenario.EOP_EXCLUDE) assert.ok(!seen.has(k),`抽到 ${k}`);
    assert.ok(seen.has('RCFN'));
    for(const k of Scenario.EOP_EXCLUDE) assert.ok(!Scenario.EOP_EXCLUDE.includes(Scenario.makeScenario(k,rng(7),'EOP').dest));
    assert.equal(Scenario.makeScenario('RCGI',rng(8),'EOP').dest,'RCGI');
  });
  test('從綠島訓練空域不會改降綠島;選單指定綠島時一定從縱谷出發',()=>{
    for(const s of all) if(s.area==='LUDAO') assert.notEqual(s.dest,'RCGI');
    assert.ok(all.some(s=>s.area==='VALLEY'&&s.dest==='RCGI'),'縱谷出發還是會改降綠島');
    const r2=rng(12);
    for(let i=0;i<200;i++){ const s=Scenario.makeScenario('RCGI',r2,'EOP'); assert.equal(s.dest,'RCGI'); assert.equal(s.area,'VALLEY'); }
  });
  test('考官狀況以豐年當本場;改降回豐年時不會抽到讓豐年不能落地的狀況',()=>{
    for(const s of all){
      assert.ok(Scenario.EOP_TRIGGERS.some(g=>g.id===s.trig.id),s.trig.id);
      assert.notEqual(s.trig.id,'coast');
      const txt=Scenario.trigText(s,'zh');
      if(['wx','notam','runway'].includes(s.trig.id)) assert.match(txt,/RCFN/);
      if(s.dest==='RCFN') assert.ok(!['wx','notam','runway'].includes(s.trig.id),`回豐年卻抽到 ${s.trig.id}`);
    }
  });
  test('位置描述:縱谷用鹿野/東和/池上/成功,綠島用綠島;中英文都有空域名稱',()=>{
    for(const s of all.slice(0,300)){
      const zh=Scenario.posName(s.pos,'zh'), en=Scenario.posName(s.pos,'en');
      assert.match(zh,s.area==='VALLEY'?/^縱谷訓練空域，(鹿野|東和|池上|成功)/:/^綠島訓練空域，綠島/);
      assert.match(en,s.area==='VALLEY'?/^Rift Valley training area, /:/^Ludao training area, /);
    }
  });
  test('Stage 2 沒有被影響:沒給 mode 就是原本的題目',()=>{
    const s=Scenario.makeScenario('auto',rng(9));
    assert.equal(s.mode,'S2'); assert.ok(s.pos.fi!==undefined); assert.ok(!s.area);
  });
  test('maxTerrain:往高雄的直線會碰到中央山脈的高標高,往蘭嶼的海上航線沒有',()=>{
    const p={lat:23.0,lon:121.2};
    assert.ok(Scenario.maxTerrain([p,Data.AD.RCKH],5).ft>9000);
    assert.equal(Scenario.maxTerrain([{lat:22.6,lon:121.6},Data.AD.RCLY],5),null);
  });
});

describe('v2.4.1:豐濱報告點只在 EOP 出',()=>{
  test('座標釘在航圖 Fongbin 三角形的位置,C6 走廊的報告點',()=>{
    const p=Data.DEST.FONGBIN;
    assert.equal(p.kind,'pt'); assert.equal(p.lat,23.592); assert.equal(p.lon,121.525); assert.equal(p.corridor,'C6');
  });
  test('EOP 隨機會抽到豐濱,比例照 EOP_WEIGHT(2 萬題,容差 ±1.5 個百分點)',()=>{
    const r=rng(81),N=20000;let n=0;
    for(let i=0;i<N;i++) if(Scenario.makeScenario('auto',r,'EOP').dest==='FONGBIN') n++;
    const tot=Scenario.EOP_WEIGHT.reduce((s,[,w])=>s+w,0), w=Scenario.EOP_WEIGHT.find(x=>x[0]==='FONGBIN')[1];
    const exp=w/tot*100, pct=n/N*100;
    assert.ok(n>0 && Math.abs(pct-exp)<1.5,`豐濱 ${pct.toFixed(1)}%,預期約 ${exp.toFixed(1)}%`);
  });
  test('EOP 指定豐濱:兩個訓練空域都會出',()=>{
    const r=rng(82), areas=new Set();
    for(let i=0;i<200;i++){ const s=Scenario.makeScenario('FONGBIN',r,'EOP'); assert.equal(s.dest,'FONGBIN'); areas.add(s.area); }
    assert.deepEqual([...areas].sort(),['LUDAO','VALLEY']);
  });
  test('Stage 2 不會出豐濱:隨機不抽,指定了也當成隨機',()=>{
    const r=rng(83);
    assert.ok(!Scenario.WEIGHT.some(w=>w[0]==='FONGBIN'));
    assert.ok(Scenario.S2_EXCLUDE.includes('FONGBIN'));
    for(let i=0;i<5000;i++) assert.notEqual(Scenario.makeScenario('auto',r).dest,'FONGBIN');
    for(let i=0;i<500;i++)  assert.notEqual(Scenario.makeScenario('FONGBIN',r).dest,'FONGBIN');
  });
});

describe('v2.4.1:EOP 權重(花蓮與 C6 海岸走廊加重)',()=>{
  const W=Object.fromEntries(Scenario.EOP_WEIGHT);
  test('花蓮跟高雄並列最高,C6 三個報告點比池上高,恆春還在',()=>{
    assert.equal(W.RCYU,Math.max(...Object.values(W)));
    for(const k of ['CHENGGONG','CHANGHONG','FONGBIN']) assert.ok(W[k]>W.CHISHANG,k);
    assert.ok(W.RCKW>0);
  });
  // 太近的目的地每題會被濾掉(EOP_MIN_NM),其他場的實際比例會比權重算的高一點,所以只看範圍
  test('花蓮實際上是最常出的(或並列),但不超過兩成(2 萬題)',()=>{
    const r=rng(84),N=20000,c={};
    for(let i=0;i<N;i++){ const d=Scenario.makeScenario('auto',r,'EOP').dest; c[d]=(c[d]||0)+1; }
    const pct=k=>(c[k]||0)/N*100, top=Math.max(...Object.keys(c).map(pct));
    assert.ok(pct('RCYU')>12 && pct('RCYU')<20,`花蓮 ${pct('RCYU').toFixed(1)}%`);
    assert.ok(top-pct('RCYU')<1.5,`花蓮 ${pct('RCYU').toFixed(1)}%,最高 ${top.toFixed(1)}%`);
  });
});

describe('v2.4.1:C12 縱谷報告點(玉里、光復、壽豐)與最短距離',()=>{
  const C12={YULI:[23.343,121.317],GUANGFU:[23.665,121.417],SHOUFONG:[23.861,121.514]};
  test('座標釘在航圖三角形的位置,C12 走廊,只在 EOP',()=>{
    for(const [k,[la,lo]] of Object.entries(C12)){
      const p=Data.DEST[k];
      assert.equal(p.kind,'pt'); assert.equal(p.lat,la); assert.equal(p.lon,lo); assert.equal(p.corridor,'C12');
      assert.ok(Scenario.S2_EXCLUDE.includes(k)); assert.ok(!Scenario.WEIGHT.some(w=>w[0]===k));
      assert.equal(Object.fromEntries(Scenario.EOP_WEIGHT)[k],5,`${k} 維持正常機率`);
    }
  });
  test('EOP 隨機的目的地一律離起始位置至少 EOP_MIN_NM(5,000 題)',()=>{
    const r=rng(85);
    for(let i=0;i<5000;i++){
      const s=Scenario.makeScenario('auto',r,'EOP'), d=Geo.dist(s.pos,Data.DEST[s.dest]);
      assert.ok(d>=Scenario.EOP_MIN_NM,`${s.area} → ${s.dest} 只有 ${d.toFixed(1)} NM`);
    }
  });
  test('從縱谷出發不會抽到池上、成功;玉里只在夠遠時出',()=>{
    const r=rng(86);
    for(let i=0;i<5000;i++){
      const s=Scenario.makeScenario('auto',r,'EOP');
      if(s.area==='VALLEY') assert.ok(!['CHISHANG','CHENGGONG'].includes(s.dest),s.dest);
    }
  });
  test('指定的目的地太近時會換起點,每個 EOP 目的地指定了都夠遠',()=>{
    const r=rng(87);
    for(const [k] of Scenario.EOP_WEIGHT) for(let i=0;i<100;i++){
      const s=Scenario.makeScenario(k,r,'EOP');
      assert.equal(s.dest,k); assert.ok(Geo.dist(s.pos,Data.DEST[k])>=Scenario.EOP_MIN_NM,`${k} 從 ${s.area}`);
    }
  });
  test('Stage 2 指定 C12 的點也不會出',()=>{
    const r=rng(88);
    for(const k of Object.keys(C12)) for(let i=0;i<200;i++) assert.notEqual(Scenario.makeScenario(k,r).dest,k);
  });
});
