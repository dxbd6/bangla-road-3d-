
/* ---------------- WorldMapUI ----------------
   Interactive map: pan, pinch/wheel zoom, region + POI
   labels (Bengali/English), destination search, route +
   alternative route, POI filters. Drawn from the actual
   world coordinates / road graph — no fake destinations. */
var WorldMapUI={
  open:false,scale:0.62,cx:0,cz:0,filter:'all',query:'',
  pointers:{},pinchDist:0,
  el:function(id){return document.getElementById(id)},
  bind:function(){
    var self=this,canvas=this.el('worldMapCanvas');
    if(!canvas||canvas.dataset.bound)return;
    canvas.dataset.bound='1';
    canvas.addEventListener('pointerdown',function(e){
      canvas.setPointerCapture&&canvas.setPointerCapture(e.pointerId);
      self.pointers[e.pointerId]={x:e.clientX,y:e.clientY};
      var pts=Object.values(self.pointers);
      if(pts.length===2)
        self.pinchDist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
    });
    canvas.addEventListener('pointermove',function(e){
      var p=self.pointers[e.pointerId];if(!p)return;
      var d=logicalDelta(e.clientX-p.x,e.clientY-p.y),dx=d.x,dy=d.y;
      p.x=e.clientX;p.y=e.clientY;
      var pts=Object.values(self.pointers);
      if(pts.length===2){
        var d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
        if(self.pinchDist>0)self.zoom(d/self.pinchDist);
        self.pinchDist=d;
      }else{
        self.cx-=dx/self.scale;self.cz+=dy/self.scale;
        self.clampView();self.draw();
      }
    });
    function up(e){delete self.pointers[e.pointerId];self.pinchDist=0}
    canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',up);
    canvas.addEventListener('wheel',function(e){
      e.preventDefault();
      self.zoom(e.deltaY<0?1.14:0.88);
    },{passive:false});
    this.el('mapZoomIn').addEventListener('click',function(){self.zoom(1.3)});
    this.el('mapZoomOut').addEventListener('click',function(){self.zoom(0.77)});
    this.el('mapCenter').addEventListener('click',function(){
      self.cx=G.x;self.cz=G.z;self.draw()});
    document.querySelectorAll('#mapFilterTools [data-filter]')
      .forEach(function(btn){
        btn.addEventListener('click',function(){
          document.querySelectorAll('#mapFilterTools [data-filter]')
            .forEach(function(x){x.classList.remove('sel')});
          btn.classList.add('sel');
          self.filter=btn.dataset.filter;self.draw();
        });
      });
    this.el('destSearch').addEventListener('input',function(){
      self.query=this.value.trim().toLowerCase();self.refreshList();
    });
    this.el('btnAltRoute').addEventListener('click',function(){
      if(!NavigationManager.useAlternative())
        toast('এই গন্তব্যে আলাদা বিকল্প পথ নেই');
      self.refresh();
    });
    this.el('btnCancelRoute').addEventListener('click',function(){
      NavigationManager.cancel();toast('রুট বাতিল হয়েছে');self.refresh();
    });
    this.el('btnCloseWorldMap').addEventListener('click',function(){
      self.toggle(false)});
  },
  clampView:function(){
    this.cx=clamp(this.cx,-360,360);this.cz=clamp(this.cz,-860,860);
    this.scale=clamp(this.scale,0.24,2.6);
  },
  zoom:function(f){this.scale*=f;this.clampView();this.draw()},
  toggle:function(force){
    this.open=force!==undefined?force:!this.open;
    var ov=this.el('worldMapOverlay');
    if(ov)ov.classList.toggle('hidden',!this.open);
    if(this.open){
      this.cx=G.x;this.cz=G.z;
      this.refresh();
    }
  },
  refresh:function(){
    if(!this.open)return;
    this.refreshList();this.draw();
    var sum=this.el('routeSummary');
    if(sum)sum.textContent=NavigationManager.destination
      ?NavigationManager.summaryText()+
        (NavigationManager.instruction?
          ' • '+NavigationManager.instruction:'')
      :'গন্তব্য বেছে নিন';
  },
  refreshList:function(){
    var list=this.el('destList');if(!list)return;
    var self=this,q=this.query;
    var dests=NavigationManager.destinations().filter(function(d){
      if(self.filter!=='all'){
        if(d.kind!=='poi'||d.poi.type!==self.filter)return false;
      }
      if(!q)return true;
      return (d.bn+' '+d.en+' '+(d.sub||'')).toLowerCase()
        .indexOf(q)>=0;
    });
    /* regions first, then POIs; cap the list for phones */
    dests.sort(function(a,b){
      return (a.kind===b.kind?0:a.kind==='region'?-1:1)});
    list.innerHTML='';
    dests.slice(0,42).forEach(function(d){
      var btn=document.createElement('button');
      btn.type='button';
      var dist=Math.hypot(G.x-d.x,G.z-d.z);
      btn.innerHTML=(WORLD_SET.labels==='en'?d.en:d.bn)+
        '<small>'+(d.sub||'')+' • '+
        (dist>=1000?(dist/1000).toFixed(1)+' km':Math.round(dist)+' m')+
        '</small>';
      if(NavigationManager.destination&&
         NavigationManager.destination.id===d.id)
        btn.classList.add('sel');
      btn.addEventListener('click',function(){
        NavigationManager.setDestination(d);
        self.refresh();
      });
      list.appendChild(btn);
    });
    if(!dests.length)
      list.innerHTML='<button type="button">কিছু পাওয়া যায়নি<small>অন্য নামে খুঁজুন</small></button>';
  },
  project:function(canvas,x,z){
    return{x:canvas.width/2+(x-this.cx)*this.scale,
           y:canvas.height/2-(z-this.cz)*this.scale};
  },
  draw:function(){
    var canvas=this.el('worldMapCanvas');if(!canvas)return;
    this.drawMap(canvas,this.scale,this.cx,this.cz,true);
  },
  drawMap:function(canvas,scale,cx,cz,labels){
    var g=canvas.getContext('2d'),W=canvas.width,H=canvas.height;
    var self=this;
    function P(x,z){
      return{x:W/2+(x-cx)*scale,y:H/2-(z-cz)*scale};
    }
    g.fillStyle='#17301f';g.fillRect(0,0,W,H);
    /* water hints: sea south-east, rivers */
    g.fillStyle='#1d5a78';
    var sea=P(300,-700);g.fillRect(sea.x-40*scale,sea.y,220*scale,240*scale);
    g.strokeStyle='rgba(70,150,190,.55)';
    g.lineWidth=Math.max(2,7*scale);
    g.beginPath();
    var r1=P(-330,180),r2=P(-120,60),r3=P(60,-160),r4=P(300,-330);
    g.moveTo(r1.x,r1.y);g.quadraticCurveTo(r2.x,r2.y,r3.x,r3.y);
    g.quadraticCurveTo(r4.x,r4.y,r4.x+80*scale,r4.y+60*scale);g.stroke();
    function road(x0,z0,x1,z1,width,color){
      var a=P(x0,z0),b=P(x1,z1);
      g.strokeStyle=color;g.lineCap='round';
      g.lineWidth=Math.max(2,width*scale);
      g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();
    }
    /* ring + branch roads, then the main spine */
    [-300,300].forEach(function(x){road(x,-540,x,700,13,'#5a646c')});
    WORLD_BRANCHES.forEach(function(b){
      road(0,b.jz,b.side*300,b.jz,b.width,'#5a646c')});
    road(0,-790,0,790,24,'#78828a');
    road(0,-790,0,790,3,'#e6b93c');
    /* alternative route (faint) + active route */
    function routeLine(route,color,width){
      if(!route)return;
      g.strokeStyle=color;g.lineWidth=width;g.lineJoin='round';
      g.beginPath();
      route.points.forEach(function(p,i){
        var q=P(p.x,p.z);
        if(i===0)g.moveTo(q.x,q.y);else g.lineTo(q.x,q.y);
      });
      g.stroke();
    }
    routeLine(NavigationManager.altRoute,'rgba(255,213,77,.55)',
      Math.max(2,4*scale));
    routeLine(NavigationManager.route,'#3ddc97',Math.max(3,6*scale));
    /* POIs */
    WORLD_POIS.forEach(function(p){
      if(self.filter!=='all'&&p.type!==self.filter)return;
      var q=P(p.x,p.z);
      if(q.x<-20||q.x>W+20||q.y<-20||q.y>H+20)return;
      g.fillStyle=POI_TYPES[p.type].color;
      g.beginPath();g.arc(q.x,q.y,Math.max(3,5*scale),0,7);g.fill();
      g.strokeStyle='rgba(0,0,0,.5)';g.lineWidth=1;g.stroke();
    });
    /* region labels */
    if(labels){
      g.textAlign='center';
      var regions=WORLD_BRANCHES.map(function(b){
        return{x:b.side*300,z:b.jz,
          label:WORLD_SET.labels==='en'?b.en:b.bn}});
      regions.push({x:0,z:650,label:WORLD_SET.labels==='en'?'Dhaka':'ঢাকা'});
      regions.push({x:0,z:330,label:WORLD_SET.labels==='en'?'Old Dhaka':'পুরান ঢাকা'});
      regions.push({x:0,z:-650,label:WORLD_SET.labels==='en'?'Chattogram':'চট্টগ্রাম'});
      regions.forEach(function(r){
        var q=P(r.x,r.z);
        if(q.x<-60||q.x>W+60||q.y<-30||q.y>H+30)return;
        g.font='700 '+Math.max(12,17*scale)+'px '+BN_FONT;
        g.fillStyle='rgba(0,0,0,.55)';
        var tw=g.measureText(r.label).width;
        g.fillRect(q.x-tw/2-6,q.y-24*scale-4,tw+12,24*scale+6);
        g.fillStyle='#fff';
        g.fillText(r.label,q.x,q.y-8*scale);
        g.fillStyle='#ffd54d';
        g.beginPath();g.arc(q.x,q.y,Math.max(3,4.5*scale),0,7);g.fill();
      });
      /* destination flag */
      if(NavigationManager.destination){
        var d=NavigationManager.destination,q2=P(d.x,d.z);
        g.fillStyle='#ff5a5a';
        g.beginPath();g.arc(q2.x,q2.y,Math.max(5,8*scale),0,7);g.fill();
        g.strokeStyle='#fff';g.lineWidth=2;g.stroke();
      }
    }
    /* Phase 10 mission objective marker */
    if(typeof MissionManager!=='undefined'&&MissionManager.targetPoint){
      var mp=P(MissionManager.targetPoint.x,MissionManager.targetPoint.z);
      g.strokeStyle='#ffd54d';g.lineWidth=3;
      g.beginPath();g.arc(mp.x,mp.y,Math.max(7,10*scale),0,7);g.stroke();
      g.fillStyle='#ffd54d';
      g.beginPath();g.arc(mp.x,mp.y,Math.max(3,4*scale),0,7);g.fill();
    }
    /* player arrow */
    var pp=P(G.x,G.z);
    var ang=Math.atan2(-Math.cos(G.yaw),-Math.sin(G.yaw));
    g.save();g.translate(pp.x,pp.y);g.rotate(-ang+Math.PI/2);
    g.fillStyle='#35c4ff';g.strokeStyle='#fff';g.lineWidth=2;
    g.beginPath();g.moveTo(0,-13);g.lineTo(8,9);g.lineTo(0,4);
    g.lineTo(-8,9);g.closePath();g.fill();g.stroke();
    g.restore();
    /* north arrow */
    g.fillStyle='#fff';g.font='700 15px '+BN_FONT;g.textAlign='center';
    g.fillText('N ↑',W-28,24);
  },
  drawMinimap:function(){
    if(!WORLD_SET.mapDisplay)return;
    var canvas=this.el('minimap');if(!canvas)return;
    this.drawMap(canvas,0.34,G.x,G.z,false);
  }
};

/* ---------------- WorldManager ---------------- */
var WorldManager={
  timer:0,poiTimer:0,nearPoi:null,trafficTimer:0,minimapTimer:0,
  init:function(){
    WorldChunkManager.define();
    clearWorldCorridors();
    WorldChunkManager.update(0,true);
    WorldMapUI.bind();
    /* restore destination from the previous session */
    if(worldPersist.destination){
      var dest=NavigationManager.findDestination(worldPersist.destination);
      if(dest)NavigationManager.setDestination(dest,true);
    }
    this.syncSettingsUI();
    this.applySettings();
  },
  applySettings:function(){
    var wrap=document.getElementById('minimapWrap');
    if(wrap)wrap.style.display=WORLD_SET.mapDisplay?'block':'none';
    if(typeof scene!=='undefined'&&scene.fog)
      scene.fog.far=WORLD_SET.viewDistance;
    if(typeof camera!=='undefined'){
      camera.far=Math.max(900,WORLD_SET.viewDistance+500);
      camera.updateProjectionMatrix();
    }
    WorldChunkManager.update(0,true);
  },
  syncSettingsUI:function(){
    function seg(id,val){
      document.querySelectorAll('#'+id+' button').forEach(function(b){
        b.classList.toggle('sel',b.dataset.v===val)});
    }
    seg('worldDetailSeg',WORLD_SET.detail);
    seg('worldLabelSeg',WORLD_SET.labels);
    seg('worldVoiceSeg',WORLD_SET.voice?'on':'off');
    seg('worldMapSeg',WORLD_SET.mapDisplay?'on':'off');
    seg('worldAdaptiveSeg',WORLD_SET.adaptive?'on':'off');
    [['worldView','worldViewVal',WORLD_SET.viewDistance],
     ['worldTrafficDist','worldTrafficDistVal',WORLD_SET.trafficDistance],
     ['worldChunkDist','worldChunkDistVal',WORLD_SET.chunkDistance]
    ].forEach(function(r){
      var input=document.getElementById(r[0]);
      var val=document.getElementById(r[1]);
      if(input)input.value=r[2];
      if(val)val.textContent=Math.round(r[2])+'m';
    });
    worldSaveStatusUI();
  },
  update:function(dt){
    WorldChunkManager.update(dt);
    NavigationManager.update(dt);
    /* adaptive performance: shrink streaming under load */
    if(WORLD_SET.adaptive&&typeof adaptQuality==='function'){
      /* adaptQuality already scales pixels; chunk distance is
         reduced in WorldChunkManager.loadDistance() */
    }
    this.minimapTimer-=dt;
    if(this.minimapTimer<=0){
      this.minimapTimer=0.28;
      WorldMapUI.drawMinimap();
      if(WorldMapUI.open)WorldMapUI.draw();
    }
    this.poiTimer-=dt;
    if(this.poiTimer<=0){
      this.poiTimer=0.5;
      this.updatePoiPrompt();
    }
    this.trafficTimer-=dt;
    if(this.trafficTimer<=0){
      this.trafficTimer=2.4;
      this.spawnBranchTraffic();
    }
  },
  updatePoiPrompt:function(){
    var btn=document.getElementById('poiBtn');if(!btn)return;
    var near=LocationDatabase.nearest(G.x,G.z);
    this.nearPoi=(near&&near.dist<20&&G.started)?near.poi:null;
    if(!this.nearPoi){btn.classList.remove('show');return}
    var p=this.nearPoi;
    var action=p.type==='petrol'?'জ্বালানি ভরুন':
      (p.type==='workshop'||p.type==='garage')?'মেরামত করুন':
      p.bn;
    btn.textContent=action+' • '+p.bn;
    btn.classList.add('show');
  },
  usePoi:function(){
    var p=this.nearPoi;if(!p)return;
    if(p.type==='petrol'){
      if(typeof FuelManager!=='undefined')FuelManager.requestRefuel(p);
      else{G.fuel=100;G.engineOn=true;toast('জ্বালানি ভরা হয়েছে • '+p.bn)}
    }else if(p.type==='workshop'||p.type==='garage'){
      if(typeof VehicleRepairManager!=='undefined'){
        var site=null;
        REPAIR_SITES.forEach(function(s){
          if(Math.hypot(G.x-s.x,G.z-s.z)<40)site=s});
        VehicleRepairManager.request(site);
      }
    }else{
      toast(p.bn+' • '+POI_TYPES[p.type].bn);
    }
  },
  /* AI traffic on branch / ring roads near the player, using
     the Phase 5 pool. Vehicles drive the branch, join the
     ring, and return toward the main road. */
  spawnBranchTraffic:function(){
    if(!G.started||typeof obtainVehicle!=='function')return;
    var br=branchAt(G.x,G.z),ring=ringAt(G.x,G.z);
    if(!br&&!ring&&Math.abs(G.x)<40)return;
    var count=0;
    traffic.forEach(function(v){
      if(v.active&&(v.mode==='cross'||v.mode==='ring')&&
         Math.hypot(v.x-G.x,v.z-G.z)<320)count++;
    });
    if(count>=5)return;
    var types=['sedan','suv','microbus','cng','motorcycle','pickup',
      'minibus','batteryRickshaw'];
    var type=pick(types);
    if(!TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])return;
    var v=obtainVehicle(type);
    if(!v)return;
    rollPersonality(v);
    if(br){
      var dir=rng()<.5?br.side:-br.side;
      var along=clamp(Math.abs(G.x)+(rng()<.6?170:-170),36,288);
      v.crossDir=dir;v.dir=dir;v.mode='cross';v.state='drive';
      v.parked=false;v.crossNode=null;v.crossTurnDir=0;
      v.x=dir>0?along-0:-(along);
      if(dir!==br.side)v.x=br.side*along;
      v.z=br.jz+(dir>0?-2.8:2.8);
      v.yaw=dir>0?-Math.PI/2:Math.PI/2;
    }else{
      var side=Math.sign(G.x)||1;
      var rdir=rng()<.5?-1:1;
      v.mode='ring';v.ringSide=side;v.ringDir=rdir;v.dir=rdir;
      v.state='drive';v.parked=false;
      v.x=side*300+rdir*2.8;
      v.z=clamp(G.z+(rng()<.6?rdir*180:-rdir*180),-530,690);
      v.yaw=rdir<0?0:Math.PI;
    }
    if(Math.hypot(v.x-G.x,v.z-G.z)<46)return;
    v.cruise=Math.min(v.spec.cruise,9.5);
    v.speed=v.cruise*.75;v.accel=0;v.indicator=0;
    v.stopPlan=null;v.turnPlan=null;v.retire=false;
    TrafficManager.activate(v);
    TrafficAI.applyVisual(v,.016);
  }
};

/* Phase 8 acceptance self-tests (pure logic + live state) */
function runWorldSelfTests(){
  var out=[];
  function check(name,ok){out.push({name:name,ok:!!ok})}
  check('রোড গ্রাফ সম্পূর্ণ সংযুক্ত (সব অঞ্চলে পৌঁছানো যায়)',
    RoadGraph.connected());
  check('ঢাকা → কক্সবাজার রুট গ্রাফে হিসাব হয়',
    !!RoadGraph.route('j700','cox'));
  check('সিলেট → ঢাকা রুট গ্রাফে হিসাব হয়',
    !!RoadGraph.route('sylhet','j700'));
  check('বিকল্প পথ আছে (রিং রোড দিয়ে)',
    (function(){
      var r=RoadGraph.route('j700','cox');
      if(!r||!r.edges.length)return false;
      var alt=RoadGraph.route('j700','cox',
        {penaltyEdge:r.edges[0]});
      return !!alt&&alt.nodeIds.join('>')!==r.nodeIds.join('>');
    })());
  check('১২ অঞ্চল + পেট্রোল/ওয়ার্কশপ/গ্যারেজ/চেকপোস্ট POI আছে',
    WORLD_BRANCHES.length===10&&
    !!LocationDatabase.nearest(0,620,'petrol')&&
    !!LocationDatabase.nearest(0,620,'workshop')&&
    !!LocationDatabase.nearest(0,620,'garage')&&
    !!LocationDatabase.nearest(0,620,'checkpoint'));
  check('চাঙ্ক স্ট্রিমিং: কাছের চাঙ্ক লোড, দূরের আনলোড',
    WorldChunkManager.chunks.length>=30&&
    WorldChunkManager.stats.loaded>0&&
    WorldChunkManager.stats.loaded<WorldChunkManager.chunks.length);
  check('ওয়ার্ল্ড সেটিংস যাচাই (দূরত্ব সীমা)',
    (function(){
      var was=WORLD_SET.viewDistance;
      applyWorldData({viewDistance:99999,detail:'bogus'});
      var ok=WORLD_SET.viewDistance===760;
      WORLD_SET.viewDistance=was;
      return ok;
    })());
  check('শাখা রাস্তায় নিরাপদ উদ্ধার পয়েন্ট পাওয়া যায়',
    (function(){
      if(typeof SafeSpawnLocator==='undefined')return true;
      var spot=SafeSpawnLocator.find();
      return !!spot&&isFinite(spot.x)&&isFinite(spot.z);
    })());
  check('No Death Mode: সারভাইভাল সবসময় চালু',
    typeof PlayerSafetyManager==='undefined'||
    PlayerSafetyManager.survivalAlwaysOn===true);
  var list=document.getElementById('worldTestList');
  if(list)list.innerHTML=out.map(function(t){
    return '<li>'+(t.ok?'✓ ':'✗ ')+t.name+'</li>'}).join('');
  return out;
}
