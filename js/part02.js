
/* ---------------- utils ---------------- */
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
var rng=mulberry32(20261207);
function rr(a,b){return a+rng()*(b-a)}
function pick(arr){return arr[Math.floor(rng()*arr.length)]}
function clamp(v,a,b){return v<a?a:(v>b?b:v)}
function lerp(a,b,t){return a+(b-a)*t}
var BN_FONT='"Hind Siliguri","Noto Sans Bengali",sans-serif';
/* Rotation: measure the *visual* viewport (mobile browser
   chrome and rotation change it without always firing a window
   resize). A tap first asks for a real landscape lock
   (fullscreen + screen.orientation.lock). Inside an app webview
   or iframe that lock is often refused even when the phone's
   auto-rotate is on, so if the viewport is still portrait the
   game rotates its own stage instead (body.forceLandscape) —
   turning the phone sideways then gives a landscape game.
   viewportSize() always reports the logical stage size. */
var forcedLandscape=false,landscapeFallbackTimer=null;
function rawViewportSize(){
  var vv=window.visualViewport;
  var w=(vv&&vv.width)?vv.width:window.innerWidth;
  var h=(vv&&vv.height)?vv.height:window.innerHeight;
  return {w:Math.max(1,Math.round(w)),h:Math.max(1,Math.round(h))};
}
function syncForcedLandscape(){
  var raw=rawViewportSize();
  var on=forcedLandscape&&raw.h>raw.w;
  if(document.body)
    document.body.classList.toggle('forceLandscape',on);
  return on;
}
function viewportSize(){
  var raw=rawViewportSize();
  return syncForcedLandscape()?{w:raw.h,h:raw.w}:raw;
}
/* Pointer deltas arrive in physical screen axes; on the rotated
   stage the logical axes are swapped. */
function logicalDelta(dx,dy){
  return (document.body&&
    document.body.classList.contains('forceLandscape'))
    ?{x:dy,y:-dx}:{x:dx,y:dy};
}
function refreshViewportNow(){
  syncForcedLandscape();
  if(typeof camera!=='undefined'&&camera&&
     typeof applyQuality==='function'){
    var vs=viewportSize();
    camera.aspect=vs.w/vs.h;
    camera.updateProjectionMatrix();
    applyQuality();
  }
}
function setForcedLandscape(on,announce){
  forcedLandscape=!!on;
  refreshViewportNow();
  if(on&&announce&&typeof toast==='function')
    toast('ল্যান্ডস্কেপ মোড চালু — ফোনটি পাশে ঘুরিয়ে ধরুন');
}
function requestLandscape(){
  var raw=rawViewportSize();
  if(raw.w>=raw.h){
    setForcedLandscape(false);
    if(typeof toast==='function')toast('ল্যান্ডস্কেপ মোড চালু হয়েছে');
    return;
  }
  var touch=(window.matchMedia&&
      window.matchMedia('(pointer:coarse)').matches)||
    (navigator.maxTouchPoints||0)>0;
  if(!touch){
    if(typeof toast==='function')
      toast('ল্যান্ডস্কেপের জন্য উইন্ডোটি চওড়া করুন');
    return;
  }
  var settled=false;
  var finish=function(){
    if(settled)return;
    settled=true;
    clearTimeout(landscapeFallbackTimer);
    var now=rawViewportSize();
    if(now.w>=now.h){
      setForcedLandscape(false);
      if(typeof toast==='function')toast('ল্যান্ডস্কেপ মোড চালু হয়েছে');
    }else setForcedLandscape(true,true);
  };
  clearTimeout(landscapeFallbackTimer);
  landscapeFallbackTimer=setTimeout(finish,600);
  var lock=function(){
    try{
      if(screen.orientation&&screen.orientation.lock){
        var p=screen.orientation.lock('landscape');
        if(p&&p.then)p.then(function(){setTimeout(finish,200)},
          function(){finish()});
        else setTimeout(finish,200);
      }else finish();
    }catch(e){finish()}
  };
  try{
    var el=document.documentElement;
    var fs=null;
    if(el.requestFullscreen){
      try{fs=el.requestFullscreen({navigationUI:'hide'})}
      catch(e){fs=el.requestFullscreen()}
    }else if(el.webkitRequestFullscreen)
      fs=el.webkitRequestFullscreen();
    if(fs&&fs.then)fs.then(lock,function(){lock()});
    else lock();
  }catch(e){lock()}
}

function canvasTex(w,h,draw,rx,ry){
  var c=document.createElement('canvas');c.width=w;c.height=h;
  draw(c.getContext('2d'),w,h);
  var t=new THREE.CanvasTexture(c);
  t.colorSpace=THREE.SRGBColorSpace;
  t.anisotropy=4;
  if(rx){t.wrapS=THREE.RepeatWrapping;t.repeat.x=rx}
  if(ry){t.wrapT=THREE.RepeatWrapping;t.repeat.y=ry}
  return t;
}
function speckle(g,w,h,n,cols,s0,s1){
  for(var i=0;i<n;i++){g.fillStyle=pick(cols);
    g.globalAlpha=rr(.12,.5);
    g.fillRect(rng()*w,rng()*h,rr(s0,s1),rr(s0,s1));}
  g.globalAlpha=1;
}

/* ============================================================
   Phase 4 — Bangladesh environment zones along one connected
   route (drive toward -z): modern Dhaka -> Old Dhaka ->
   intercity highway -> rural village -> Chattogram.
   Fictional streets inspired by real areas, not geographic
   replicas. Zone data drives road surface, divider, bounds,
   traffic lanes, scenery chunks and the location HUD.
   ============================================================ */
var ROAD_LEN=1600, ROAD_HALF=13, SPAWN_Z=620, spawnZ=620, spawnX=-4.5, spawnYaw=0;
var ZONES=[
  {id:'dhaka',    z0:430,  z1:800,  roadHalf:13,   divider:true,  bound:16.45,
   name:'মতিঝিল, ঢাকা', sub:'Motijheel–Farmgate, Dhaka'},
  {id:'old',      z0:180,  z1:430,  roadHalf:10.2, divider:true,  bound:16.45,
   name:'পুরান ঢাকা', sub:'Old Dhaka • গুলিস্তান ধাঁচের বাজার'},
  {id:'highway',  z0:-170, z1:180,  roadHalf:13,   divider:true,  bound:12.55,
   name:'ঢাকা–চট্টগ্রাম মহাসড়ক', sub:'Intercity Highway'},
  {id:'village',  z0:-470, z1:-170, roadHalf:5.6,  divider:false, bound:26,
   name:'গ্রামবাংলা', sub:'Rural Bangladesh'},
  {id:'chattogram',z0:-800,z1:-470, roadHalf:11.2, divider:true,  bound:16.45,
   name:'চট্টগ্রাম', sub:'Chattogram • জিইসি–আগ্রাবাদ ধাঁচের'}
];
function zoneAt(z){
  for(var i=0;i<ZONES.length;i++)if(z>=ZONES[i].z0&&z<=ZONES[i].z1)return ZONES[i];
  return z>0?ZONES[0]:ZONES[ZONES.length-1];
}
/* ============================================================
   Phase 8 — Large open-world Bangladesh map system.
   The Phase 4 main road stays the north-south spine. Ten
   drivable branch roads leave its junctions for inspired
   regions, and east/west ring roads join the branch ends, so
   the player can drive between regions (and take alternative
   routes) without teleporting or hitting a dead end. This is
   a connected prototype inspired by real geography, not a
   claim that fictional roads are exact real-world roads.
   World data (regions / roads / locations) is kept separate
   from the rendering code below. Coordinates are metres:
   main road x=0, branch ends / ring roads x=±300.
   ============================================================ */
var WORLD_BRANCHES=[
  {id:'rangpur',bn:'রংপুর',en:'Rangpur',jz:700,side:-1,theme:'rice',
   category:'regional',width:12,lanes:2,limit:13.9,surface:'asphalt',
   sub:'ধানক্ষেত ও বাজার',subEn:'Rice fields and market'},
  {id:'sylhet',bn:'সিলেট',en:'Sylhet',jz:700,side:1,theme:'tea',
   category:'hill',width:12,lanes:2,limit:11.1,surface:'asphalt',
   sub:'চা বাগান ও পাহাড়',subEn:'Tea gardens and hills'},
  {id:'rajshahi',bn:'রাজশাহী',en:'Rajshahi',jz:520,side:-1,theme:'mango',
   category:'city',width:12,lanes:2,limit:11.1,surface:'asphalt',
   sub:'আমবাগান ও শহর',subEn:'Mango groves and city'},
  {id:'mymensingh',bn:'ময়মনসিংহ',en:'Mymensingh',jz:520,side:1,theme:'riverTown',
   category:'city',width:12,lanes:2,limit:11.1,surface:'asphalt',
   sub:'নদীপাড়ের শহর',subEn:'Riverside town'},
  {id:'barishal',bn:'বরিশাল',en:'Barishal',jz:250,side:-1,theme:'port',
   category:'market',width:12,lanes:2,limit:8.3,surface:'concrete',
   sub:'নদীবন্দর ও বাজার',subEn:'River port and market'},
  {id:'cumilla',bn:'কুমিল্লা',en:'Cumilla',jz:250,side:1,theme:'service',
   category:'national',width:14,lanes:2,limit:16.7,surface:'asphalt',
   sub:'মহাসড়ক সার্ভিস এলাকা',subEn:'Highway service area'},
  {id:'khulna',bn:'খুলনা',en:'Khulna',jz:-330,side:-1,theme:'industrial',
   category:'regional',width:12,lanes:2,limit:11.1,surface:'concrete',
   sub:'খাল ও শিল্প এলাকা',subEn:'Canal and industrial area'},
  {id:'noakhali',bn:'নোয়াখালী',en:'Noakhali',jz:-330,side:1,theme:'coastVillage',
   category:'village',width:11,lanes:2,limit:8.3,surface:'concrete',
   sub:'উপকূলীয় গ্রাম ও পুকুর',subEn:'Coastal village and ponds'},
  {id:'feni',bn:'ফেনী',en:'Feni',jz:-540,side:-1,theme:'town',
   category:'market',width:12,lanes:2,limit:8.3,surface:'asphalt',
   sub:'শহর ও বাস টার্মিনাল',subEn:'Town and bus terminal'},
  {id:'cox',bn:'কক্সবাজার',en:"Cox's Bazar",jz:-540,side:1,theme:'beach',
   category:'coastal',width:13,lanes:2,limit:11.1,surface:'asphalt',
   sub:'সমুদ্র সৈকত ও হোটেল',subEn:'Beach and hotels'}
];
var WORLD_JUNCTIONS=[700,520,250,-330,-540];
function branchAt(x,z){
  for(var i=0;i<WORLD_BRANCHES.length;i++){
    var b=WORLD_BRANCHES[i];
    if(Math.abs(z-b.jz)<=7.4&&x*b.side>10&&x*b.side<318)return b;
  }
  return null;
}
function ringAt(x,z){
  if(Math.abs(Math.abs(x)-300)<=7.4&&z>=-548&&z<=708)
    return x>0?'east':'west';
  return null;
}
function worldRegionAt(x,z){
  var b=branchAt(x,z);
  if(b&&Math.abs(x)>42)return b;
  if(ringAt(x,z)&&Math.abs(x)>240){
    var best=null,bd=1e9;
    WORLD_BRANCHES.forEach(function(br){
      if(br.side!==Math.sign(x))return;
      var d=Math.abs(z-br.jz);
      if(d<bd){bd=d;best=br}
    });
    return best;
  }
  return null;
}
function dividerAt(z){return zoneAt(z).divider}
function boundAt(z){return zoneAt(z).bound}
/* Road-surface model shared by rendering + vehicle physics:
   grip scales lateral tire grip, rough drives suspension
   vibration, drag adds rolling resistance (mud/brick/gravel). */
function surfaceAtRaw(x,z){
  var br=branchAt(x,z);
  if(br&&Math.abs(x)>12){
    if(Math.abs(z-br.jz)>6.1)
      return{id:'shoulder',label:'রাস্তার ধার',grip:.74,rough:.8,drag:.8};
    if(br.surface==='concrete')
      return{id:'concrete',label:'কংক্রিটের রাস্তা',grip:.96,rough:.28,drag:.1};
    return{id:'asphalt',label:br.bn+' রাস্তা',grip:1,rough:.16,drag:0};
  }
  if(ringAt(x,z)&&Math.abs(Math.abs(x)-300)<=6.1)
    return{id:'asphalt',label:'রিং রোডের অ্যাসফল্ট',grip:1,rough:.15,drag:0};
  var zn=zoneAt(z),ax=Math.abs(x);
  if(zn.id==='village'){
    if(ax<=5.6)return{id:'concrete',label:'কংক্রিটের রাস্তা',grip:.96,rough:.25,drag:.12};
    if(ax<=8.6)return{id:'brick',label:'ইটের রাস্তা',grip:.82,rough:.75,drag:.55};
    return{id:'mud',label:'মাটির রাস্তা',grip:.55,rough:1,drag:1.5};
  }
  if(zn.id==='old'&&ax>8.4)
    return{id:'brick',label:'ভাঙা ইটের ধার',grip:.8,rough:.8,drag:.5};
  if(zn.id==='chattogram'&&z<-575&&z>-625&&x>2.5)
    return{id:'gravel',label:'নির্মাণাধীন রাস্তা',grip:.68,rough:.9,drag:.8};
  if(ax>zn.roadHalf+0.4)
    return{id:'shoulder',label:'রাস্তার ধার',grip:.72,rough:.85,drag:.9};
  if(zn.id==='highway')
    return{id:'highway',label:'মহাসড়কের অ্যাসফল্ট',grip:1.02,rough:.08,drag:0};
  return{id:'asphalt',label:'অ্যাসফল্ট',grip:1,rough:.15,drag:0};
}
/* Phase 9: weather changes grip/drag per surface type. */
function surfaceAt(x,z){
  var s=surfaceAtRaw(x,z);
  if(typeof ENV!=='undefined'&&ENV.cur&&ENV.cur.wet>.03){
    var wet=ENV.cur.wet;
    s.grip*=RoadSurfaceWeather.surfaceWetMul(s.id,wet);
    if(s.id==='mud')s.drag+=wet*1.1;
    else if(s.id==='brick'||s.id==='gravel')s.drag+=wet*.3;
    if(wet>.45)s.label=s.label+' • ভেজা';
  }
  return s;
}

/* ---------------- textures ---------------- */
var asphaltTex=canvasTex(1024,1024,function(g,w,h){
  g.fillStyle='#3e434a';g.fillRect(0,0,w,h);
  speckle(g,w,h,5200,['#2c3034','#3d4248','#454b52','#26292d'],1,3.2);
  for(var i=0;i<26;i++){g.fillStyle='rgba(20,22,25,.16)';
    g.beginPath();g.ellipse(rng()*w,rng()*h,rr(30,130),rr(14,60),rng()*3,0,7);g.fill()}
  var px=function(m){return (m+ROAD_HALF)/(ROAD_HALF*2)*w};
  function solid(m,color,width){g.fillStyle=color;g.fillRect(px(m)-width/2,0,width,h)}
  function dashed(m,color,width){
    g.fillStyle=color;
    for(var y=0;y<h;y+=170)g.fillRect(px(m)-width/2,y,width,86);
  }
  solid(-11.8,'#e8e8e2',7); solid(11.8,'#e8e8e2',7);
  solid(-1.35,'#e6b93c',6); solid(1.35,'#e6b93c',6);
  dashed(-4.5,'#f2f2ec',7); dashed(4.5,'#f2f2ec',7);
  dashed(-8,'#f2f2ec',7);   dashed(8,'#f2f2ec',7);
  g.fillStyle='rgba(0,0,0,.25)';g.fillRect(px(-1),0,px(1)-px(-1),h);
},1,ROAD_LEN/24);

var footpathTex=canvasTex(256,256,function(g,w,h){
  g.fillStyle='#9a8f83';g.fillRect(0,0,w,h);
  speckle(g,w,h,900,['#8a7f72','#aa9f92','#7d7264'],1,3);
  g.strokeStyle='rgba(60,52,44,.55)';g.lineWidth=3;
  for(var i=0;i<=4;i++){g.beginPath();g.moveTo(i*64,0);g.lineTo(i*64,h);g.stroke();
    g.beginPath();g.moveTo(0,i*64);g.lineTo(w,i*64);g.stroke()}
},1.4,ROAD_LEN/3.4);

var curbTex=canvasTex(128,64,function(g,w,h){
  g.fillStyle='#e9e9e4';g.fillRect(0,0,w,h);
  g.fillStyle='#1c1e20';
  g.beginPath();g.moveTo(0,h);g.lineTo(42,0);g.lineTo(86,0);g.lineTo(44,h);g.fill();
  g.beginPath();g.moveTo(86,h);g.lineTo(128,0);g.lineTo(128,h);g.fill();
  speckle(g,w,h,120,['#555','#999'],1,2.4);
},ROAD_LEN/1.6,1);

var zebraTex=canvasTex(512,128,function(g,w,h){
  g.clearRect(0,0,w,h);g.fillStyle='rgba(240,240,235,.92)';
  for(var x=8;x<w-40;x+=64)g.fillRect(x,8,40,h-16);
  speckle(g,w,h,500,['#34383d'],1,3);
});

var SHOPS=['বাংলা বাজার','ঢাকা ফ্যাশন','রহিম স্টোর','জনতা ফার্মেসি','আল-আমিন হোটেল',
  'মোবাইল সার্ভিস','নিউ মার্কেট','সোনার বাংলা জুয়েলার্স','চা ও নাস্তা','বই ঘর',
  'ইলেকট্রনিক্স হাউস','মিষ্টান্ন ভাণ্ডার','কম্পিউটার জোন','ফার্নিচার মার্ট',
  'কাঁচাবাজার','মাছের বাজার','ফলের দোকান','সবজি বাজার','কাপড়ের দোকান',
  'হার্ডওয়্যার স্টোর','মুদি দোকান','বিরিয়ানি হাউস','ফাস্টফুড কর্নার',
  'সেলুন','টেইলার্স','ঘড়ি মেরামত','জুতার দোকান','খেলনার দোকান'];
var FACADE_COLS=['#cbb79b','#b7c4c9','#d8c6a5','#a9b8a4','#c9a9a0','#b9b3c9','#d3d8ce','#c2a878'];
function facadeTexture(withShop,palette){
  var base=pick(palette||FACADE_COLS), shop=pick(SHOPS);
  var signCol=pick(['#006a4e','#a31e2c','#14508c','#7a3b8f','#b45f06','#0d6e6e']);
  /* Phase 9: a matching emissive canvas (lit windows + shop
     glass only) so buildings light up at night. */
  var ec=document.createElement('canvas');ec.width=512;ec.height=640;
  var eg=ec.getContext('2d');
  eg.fillStyle='#000';eg.fillRect(0,0,512,640);
  var tex=canvasTex(512,640,function(g,w,h){
    g.fillStyle=base;g.fillRect(0,0,w,h);
    speckle(g,w,h,700,['rgba(0,0,0,.25)','rgba(255,255,255,.3)'],1,3);
    var shopH=withShop?150:26, floors=6, fh=(h-shopH)/floors;
    for(var f=0;f<floors;f++){
      var y=f*fh;
      g.fillStyle='rgba(0,0,0,.16)';g.fillRect(0,y+fh-4,w,4);
      for(var i=0;i<5;i++){
        var x=26+i*96, lit=rng()<.42;
        g.fillStyle='#5b5148';g.fillRect(x-4,y+16,66,fh-34);
        g.fillStyle=lit?'#ffe9a8':pick(['#2e4757','#3a5a6e','#24333d','#54707f']);
        g.fillRect(x,y+20,58,fh-42);
        if(lit){eg.fillStyle='#ffca7a';eg.fillRect(x,y+20,58,fh-42)}
        g.fillStyle='rgba(255,255,255,.28)';
        g.beginPath();g.moveTo(x+6,y+fh-24);g.lineTo(x+30,y+22);g.lineTo(x+44,y+22);g.lineTo(x+20,y+fh-24);g.fill();
        g.fillStyle='rgba(0,0,0,.35)';g.fillRect(x+27,y+20,3,fh-42);
        if(rng()<.4){g.fillStyle='#cfd4d6';g.fillRect(x+8,y+fh-30,34,20);
          g.fillStyle='#8b9397';for(var s=0;s<3;s++)g.fillRect(x+11,y+fh-26+s*6,28,2)}
      }
    }
    if(withShop){
      var sy=h-shopH;
      g.fillStyle=signCol;g.fillRect(0,sy,w,58);
      eg.fillStyle='#8a8a8a';eg.fillRect(0,sy,w,58);
      g.fillStyle='#fff';g.font='700 40px '+BN_FONT;g.textAlign='center';g.textBaseline='middle';
      g.fillText(shop,w/2,sy+31);
      g.fillStyle='#20262b';g.fillRect(14,sy+66,w-28,shopH-72);
      for(var i2=0;i2<4;i2++){
        var gx=26+i2*122;
        g.fillStyle=pick(['#3d5a68','#54626a','#2f444e']);
        g.fillRect(gx,sy+72,104,shopH-84);
        eg.fillStyle='#c99a55';eg.fillRect(gx,sy+72,104,shopH-84);
        g.fillStyle='rgba(255,235,180,.5)';g.fillRect(gx+8,sy+80,88,16);
        g.fillStyle='rgba(255,255,255,.22)';
        g.beginPath();g.moveTo(gx+14,sy+shopH-14);g.lineTo(gx+52,sy+74);g.lineTo(gx+70,sy+74);g.lineTo(gx+32,sy+shopH-14);g.fill();
      }
    }
  });
  var et=new THREE.CanvasTexture(ec);
  et.colorSpace=THREE.SRGBColorSpace;et.anisotropy=4;
  tex.userData.emissiveMap=et;
  return tex;
}
function gantryTexture(){
  return canvasTex(1024,224,function(g,w,h){
    g.fillStyle='#0a6b43';g.fillRect(0,0,w,h);
    g.strokeStyle='#fff';g.lineWidth=7;g.strokeRect(9,9,w-18,h-18);
    g.fillStyle='#fff';g.textAlign='center';
    g.font='700 74px '+BN_FONT;
    g.fillText('মতিঝিল',w*0.27,92); g.fillText('ফার্মগেট',w*0.73,92);
    g.font='600 52px '+BN_FONT;
    g.fillText('Motijheel',w*0.27,168); g.fillText('Farmgate',w*0.73,168);
    g.fillRect(w/2-3,18,6,h-36);
    function arrow(x){g.beginPath();g.moveTo(x,34);g.lineTo(x+26,78);g.lineTo(x+9,78);
      g.lineTo(x+9,190);g.lineTo(x-9,190);g.lineTo(x-9,78);g.lineTo(x-26,78);g.fill()}
    arrow(66);arrow(w-66);
  });
}
function boardTexture(lines,bg,fg){
  return canvasTex(512,320,function(g,w,h){
    g.fillStyle=bg;g.fillRect(0,0,w,h);
    g.strokeStyle=fg;g.lineWidth=8;g.strokeRect(10,10,w-20,h-20);
    g.fillStyle=fg;g.textAlign='center';g.textBaseline='middle';
    var n=lines.length;
    lines.forEach(function(L,i){
      g.font='700 '+(i===0?64:46)+'px '+BN_FONT;
      g.fillText(L,w/2,h*(i+1)/(n+1)+4);
    });
  });
}
function speedSignTexture(limit){
  return canvasTex(256,256,function(g,w,h){
    g.fillStyle='#fff';g.beginPath();g.arc(128,128,122,0,7);g.fill();
    g.lineWidth=30;g.strokeStyle='#c1272d';g.beginPath();g.arc(128,128,104,0,7);g.stroke();
    g.fillStyle='#14181b';g.font='700 104px '+BN_FONT;g.textAlign='center';g.textBaseline='middle';
    g.fillText(String(limit||40),128,134);
  });
}
function plateTexture(){
  return canvasTex(512,144,function(g,w,h){
    g.fillStyle='#f5f5f0';g.fillRect(0,0,w,h);
    g.strokeStyle='#222';g.lineWidth=8;g.strokeRect(6,6,w-12,h-12);
    g.fillStyle='#14181b';g.textAlign='center';
    g.font='700 52px '+BN_FONT;g.fillText('ঢাকা মেট্রো-গ',w/2,58);
    g.font='700 58px '+BN_FONT;g.fillText('১২-৩৪৫৬',w/2,120);
  });
}
function trainSideTexture(){
  return canvasTex(1024,192,function(g,w,h){
    g.fillStyle='#d7dde0';g.fillRect(0,0,w,h);
    g.fillStyle='#006a4e';g.fillRect(0,h-52,w,52);
    g.fillStyle='#c1272d';g.fillRect(0,h-62,w,10);
    for(var i=0;i<7;i++){var x=40+i*140;
      g.fillStyle='#22333d';g.fillRect(x,34,104,66);
      g.fillStyle='rgba(255,255,255,.25)';g.fillRect(x+8,40,40,54);}
    g.fillStyle='#9aa5aa';g.fillRect(478,26,68,128);
    g.fillStyle='#22333d';g.fillRect(488,36,24,60);g.fillRect(518,36,24,60);
  });
}
function cloudTexture(){
  return canvasTex(256,128,function(g,w,h){
    g.clearRect(0,0,w,h);
    for(var i=0;i<26;i++){
      var x=rr(40,w-40),y=rr(48,h-34),r=rr(16,40);
      var gr=g.createRadialGradient(x,y,0,x,y,r);
      gr.addColorStop(0,'rgba(255,255,255,.75)');
      gr.addColorStop(1,'rgba(255,255,255,0)');
      g.fillStyle=gr;g.beginPath();g.arc(x,y,r,0,7);g.fill();
    }
  });
}

/* Phase 4 road-surface textures: one canvas per surface type,
   lane markings drawn in road metres so they line up with the
   physics lanes. Repeated along the zone length. */
function surfaceTexture(kind,halfM,lenM){
  return canvasTex(768,768,function(g,w,h){
    var px=function(m){return (m+halfM)/(halfM*2)*w};
    function band(m0,m1,color){g.fillStyle=color;g.fillRect(px(m0),0,px(m1)-px(m0),h)}
    function solid(m,color,width){g.fillStyle=color;g.fillRect(px(m)-width/2,0,width,h)}
    function dashed(m,color,width,gap){
      g.fillStyle=color;
      for(var y=0;y<h;y+=gap)g.fillRect(px(m)-width/2,y,width,gap*0.52);
    }
    function cracks(n){
      g.strokeStyle='rgba(18,20,22,.5)';g.lineWidth=2;
      for(var i=0;i<n;i++){
        var x=rng()*w,y=rng()*h;g.beginPath();g.moveTo(x,y);
        for(var s=0;s<5;s++){x+=rr(-46,46);y+=rr(10,54);g.lineTo(x,y)}
        g.stroke();
      }
    }
    function patches(n){
      for(var i=0;i<n;i++){g.fillStyle='rgba(22,25,28,.34)';
        g.beginPath();g.ellipse(rng()*w,rng()*h,rr(26,96),rr(16,58),rng()*3,0,7);g.fill()}
    }
    if(kind==='village'){
      band(-halfM,halfM,'#7d6a4e');                       // mud shoulders
      speckle(g,w,h,2600,['#6b5a40','#8d7a58','#5d4e36'],1.5,4);
      band(-8.6,8.6,'#9a5a44');                           // brick bands
      g.strokeStyle='rgba(70,36,26,.55)';g.lineWidth=2;
      for(var y=0;y<h;y+=26){g.beginPath();g.moveTo(px(-8.6),y);g.lineTo(px(8.6),y);g.stroke()}
      for(var bx=-8.6;bx<=8.6;bx+=0.9){
        g.beginPath();g.moveTo(px(bx),0);g.lineTo(px(bx),h);g.stroke();
      }
      band(-5.6,5.6,'#a9a49a');                           // concrete centre
      speckle(g,w,h,1800,['#97917f','#b8b2a4','#8a8574'],1,3);
      g.strokeStyle='rgba(80,76,66,.7)';g.lineWidth=3;
      for(var cy=0;cy<h;cy+=128){g.beginPath();g.moveTo(px(-5.6),cy);g.lineTo(px(5.6),cy);g.stroke()}
      solid(-5.35,'#e8e4d8',5);solid(5.35,'#e8e4d8',5);
      dashed(0,'#f2e9c8',6,150);
      patches(3);
    }else if(kind==='old'){
      band(-halfM,halfM,'#4a423c');
      speckle(g,w,h,4200,['#3a342f','#574e45','#2f2a26'],1,3.4);
      band(-halfM,-8.4,'#8f5540');band(8.4,halfM,'#8f5540');   // brick edges
      g.strokeStyle='rgba(66,34,24,.5)';g.lineWidth=2;
      for(var y2=0;y2<h;y2+=24){g.beginPath();g.moveTo(0,y2);g.lineTo(w,y2);g.stroke()}
      band(-8.4,8.4,'#43474d');
      speckle(g,w,h,3000,['#2e3237','#4d535a','#26292e'],1,3);
      solid(-8.05,'#e8e8e2',6);solid(8.05,'#e8e8e2',6);
      solid(-1.25,'#e6b93c',5);solid(1.25,'#e6b93c',5);
      dashed(-4.5,'rgba(242,242,236,.75)',6,190);dashed(4.5,'rgba(242,242,236,.75)',6,190);
      patches(16);cracks(11);
      for(var i=0;i<3;i++){                                // manholes
        var mx=px(pick([-6.4,-2.8,3.1,6.6])),my=rng()*h;
        g.fillStyle='#2b2f33';g.beginPath();g.arc(mx,my,17,0,7);g.fill();
        g.strokeStyle='#565d63';g.lineWidth=3;g.beginPath();g.arc(mx,my,13,0,7);g.stroke();
      }
    }else if(kind==='highway'){
      band(-halfM,halfM,'#3a3f45');
      speckle(g,w,h,3600,['#2c3034','#454b52','#33383e'],1,2.6);
      band(-halfM,-11.9,'#565b52');band(11.9,halfM,'#565b52'); // shoulders
      solid(-11.8,'#f2f2ec',7);solid(11.8,'#f2f2ec',7);
      solid(-1.35,'#e6b93c',6);solid(1.35,'#e6b93c',6);
      dashed(-4.5,'#f6f6f0',8,170);dashed(4.5,'#f6f6f0',8,170);
      dashed(-8,'#f6f6f0',8,170);dashed(8,'#f6f6f0',8,170);
      g.fillStyle='rgba(0,0,0,.22)';g.fillRect(px(-1),0,px(1)-px(-1),h);
      patches(4);
    }else{                                                 // chattogram
      band(-halfM,halfM,'#40454c');
      speckle(g,w,h,3800,['#2e3237','#4a5058','#26292e'],1,3);
      solid(-10.5,'#e8e8e2',6);solid(10.5,'#e8e8e2',6);
      solid(-1.3,'#e6b93c',5);solid(1.3,'#e6b93c',5);
      dashed(-4.6,'#f2f2ec',7,175);dashed(4.6,'#f2f2ec',7,175);
      dashed(-7.8,'rgba(242,242,236,.8)',6,175);dashed(7.8,'rgba(242,242,236,.8)',6,175);
      g.fillStyle='rgba(0,0,0,.2)';g.fillRect(px(-1),0,px(1)-px(-1),h);
      patches(9);cracks(6);
    }
  },1,Math.max(1,Math.round(lenM/26)));
}
var paddyTex=canvasTex(512,512,function(g,w,h){
  g.fillStyle='#5d9440';g.fillRect(0,0,w,h);
  for(var i=0;i<5200;i++){
    g.strokeStyle=pick(['#6fae4c','#4c7f34','#84c25c','#3f6e2c']);
    g.globalAlpha=rr(.35,.85);g.lineWidth=1.6;
    var x=rng()*w,y=rng()*h;
    g.beginPath();g.moveTo(x,y);g.lineTo(x+rr(-3,3),y-rr(6,15));g.stroke();
  }
  g.globalAlpha=1;
},7,7);
var fieldTex=canvasTex(512,512,function(g,w,h){
  g.fillStyle='#7a9a52';g.fillRect(0,0,w,h);
  speckle(g,w,h,3600,['#688544','#8cae62','#59763a','#a8b878'],2,6);
},9,9);
var waterTex=canvasTex(256,256,function(g,w,h){
  g.fillStyle='#2e6b7a';g.fillRect(0,0,w,h);
  for(var i=0;i<90;i++){
    g.strokeStyle='rgba(190,230,240,'+rr(.12,.4)+')';g.lineWidth=rr(1,2.6);
    var y=rng()*h,x=rng()*w,len=rr(18,72);
    g.beginPath();g.moveTo(x,y);
    g.quadraticCurveTo(x+len/2,y+rr(-4,4),x+len,y);g.stroke();
  }
},3,3);

