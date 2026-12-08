
/* ============================================================
   Phase 8 modules (single-file build): WorldManager /
   RegionManager / WorldChunkManager / ChunkLoader /
   ChunkUnloader / RoadNetwork / RoadGraph /
   NavigationManager / WorldMapUI / LocationDatabase /
   BuildingManager / EnvironmentManager /
   WorldStreamingSettings. Map data lives in WORLD_BRANCHES
   (above) + WORLD_POIS / graph data here, separate from the
   chunk rendering code. All scenery is original low-poly
   geometry built in code; no external 3D assets are used.
   ============================================================ */
var WORLD_SET={detail:'high',viewDistance:540,trafficDistance:460,
  chunkDistance:320,labels:'bn',voice:false,mapDisplay:true,adaptive:true};
var WORLD_STORE_KEY='bangla-road-3d.world.v1';
var worldPersist={status:'checking',restored:false,localOk:null};
function applyWorldData(data){
  if(!data||typeof data!=='object')return false;
  if(['low','medium','high'].indexOf(data.detail)>=0)
    WORLD_SET.detail=data.detail;
  if(['bn','en'].indexOf(data.labels)>=0)WORLD_SET.labels=data.labels;
  ['voice','mapDisplay','adaptive'].forEach(function(k){
    if(typeof data[k]==='boolean')WORLD_SET[k]=data[k];});
  if(isFinite(data.viewDistance))
    WORLD_SET.viewDistance=clamp(data.viewDistance,300,760);
  if(isFinite(data.trafficDistance))
    WORLD_SET.trafficDistance=clamp(data.trafficDistance,240,620);
  if(isFinite(data.chunkDistance))
    WORLD_SET.chunkDistance=clamp(data.chunkDistance,220,560);
  return true;
}
function worldSaveStatusUI(){
  var e=document.getElementById('worldSaveStatus');if(!e)return;
  e.textContent={
    checking:'ওয়ার্ল্ড সেটিংস অটো-সেভ পরীক্ষা হচ্ছে…',
    ready:'ওয়ার্ল্ড সেটিংস অটো-সেভ চালু — বদলালেই এই ব্রাউজারে জমে যাবে',
    restored:'✓ আগের ওয়ার্ল্ড সেটিংস ফেরত এসেছে — বদলালেই অটো-সেভ হবে',
    saved:'✓ ওয়ার্ল্ড সেটিংস সেভ হয়েছে — রিলোডেও থাকবে (এই ব্রাউজারে)',
    blocked:'⚠ এই ব্রাউজার অটো-সেভ আটকে দিচ্ছে — সেটিংস ফাইল সেভ/লোড ব্যবহার করুন'
  }[worldPersist.status]||'';
}
function saveWorldSettings(){
  var payload={app:'bangla-road-3d',kind:'world-settings',version:1,
    savedAt:Date.now(),world:WORLD_SET,
    destination:NavigationManager.destination?
      NavigationManager.destination.id:null};
  try{
    var text=JSON.stringify(payload);
    window.localStorage.setItem(WORLD_STORE_KEY,text);
    worldPersist.localOk=
      window.localStorage.getItem(WORLD_STORE_KEY)===text;
  }catch(e){worldPersist.localOk=false}
  worldPersist.status=worldPersist.localOk?'saved':'blocked';
  worldSaveStatusUI();
  return worldPersist.localOk;
}
(function restoreWorldSettings(){
  try{
    var raw=window.localStorage.getItem(WORLD_STORE_KEY);
    worldPersist.localOk=true;
    if(raw){
      var parsed=JSON.parse(raw);
      if(parsed&&applyWorldData(parsed.world)){
        worldPersist.restored=true;worldPersist.status='restored';
        if(parsed.destination)worldPersist.destination=parsed.destination;
      }else worldPersist.status='ready';
    }else worldPersist.status='ready';
  }catch(e){worldPersist.localOk=false;worldPersist.status='blocked'}
  worldSaveStatusUI();
})();

/* ---------------- LocationDatabase ----------------
   Interactive locations that really exist in the world data.
   Branch POIs sit beside the destination plaza (x=±262..286);
   main-road POIs reuse Phase 4-7 places. */
var POI_TYPES={
  petrol:{bn:'পেট্রোল পাম্প',en:'Petrol station',icon:'তেল',color:'#e6b93c'},
  workshop:{bn:'ওয়ার্কশপ',en:'Workshop',icon:'মেরা',color:'#5ab0ff'},
  garage:{bn:'গ্যারেজ',en:'Garage',icon:'P',color:'#7ee2b8'},
  restaurant:{bn:'রেস্টুরেন্ট',en:'Restaurant',icon:'খাবার',color:'#ff9a5a'},
  hotel:{bn:'হোটেল',en:'Hotel',icon:'হোটেল',color:'#d8a7ff'},
  market:{bn:'বাজার',en:'Market',icon:'বাজার',color:'#ffd54d'},
  terminal:{bn:'বাস টার্মিনাল',en:'Bus terminal',icon:'বাস',color:'#6ee7e0'},
  police:{bn:'পুলিশ স্টেশন',en:'Police station',icon:'পুলিশ',color:'#8fb7ff'},
  hospital:{bn:'হাসপাতাল',en:'Hospital',icon:'+',color:'#ff8fa3'},
  parking:{bn:'পার্কিং',en:'Parking',icon:'P',color:'#bfe3d4'},
  school:{bn:'স্কুল',en:'School',icon:'স্কুল',color:'#ffe08a'},
  mosque:{bn:'মসজিদ',en:'Mosque',icon:'মসজিদ',color:'#3ddc97'},
  checkpoint:{bn:'চেকপোস্ট',en:'Checkpoint',icon:'চেক',color:'#ffb020'}
};
function branchPoi(branch,type,along,off,nameBn,nameEn){
  return{id:branch.id+'-'+type,type:type,
    bn:nameBn||(branch.bn+' '+POI_TYPES[type].bn),
    en:nameEn||(branch.en+' '+POI_TYPES[type].en),
    x:branch.side*along,z:branch.jz+off,region:branch.id};
}
var WORLD_POIS=[];
(function buildPoiData(){
  var byId={};
  WORLD_BRANCHES.forEach(function(b){byId[b.id]=b});
  function add(id,type,bn,en,x,z,region){
    WORLD_POIS.push({id:id,type:type,bn:bn,en:en,x:x,z:z,region:region});
  }
  /* main-road locations (Phase 4-7 places) */
  add('dhaka-workshop-poi','workshop','ঢাকা ওয়ার্কশপ','Dhaka Workshop',21,655,'dhaka');
  add('dhaka-terminal','terminal','ঢাকা বাস টার্মিনাল','Dhaka Bus Terminal',-20,700,'dhaka');
  add('dhaka-hospital','hospital','ঢাকা হাসপাতাল','Dhaka Hospital',20,575,'dhaka');
  add('dhaka-school','school','ঢাকা স্কুল','Dhaka School',-20,665,'dhaka');
  add('old-market','market','পুরান ঢাকা বাজার','Old Dhaka Market',-17,320,'old');
  add('old-mosque','mosque','পুরান ঢাকা মসজিদ','Old Dhaka Mosque',17,285,'old');
  add('highway-petrol','petrol','মহাসড়ক পেট্রোল পাম্প','Highway Petrol Station',19,105,'highway');
  add('highway-service-poi','workshop','হাইওয়ে সার্ভিস স্টেশন','Highway Service Station',-21,-108,'highway');
  add('highway-restaurant','restaurant','হাইওয়ে রেস্টুরেন্ট','Highway Restaurant',19,-78,'highway');
  add('village-market','market','গ্রামের বাজার','Village Market',13,-330,'village');
  add('village-school','school','গ্রামের স্কুল','Village School',-14,-382,'village');
  add('ctg-garage-poi','garage','চট্টগ্রাম গ্যারেজ','Chattogram Garage',21,-665,'chattogram');
  add('ctg-police','police','চট্টগ্রাম পুলিশ স্টেশন','Chattogram Police Station',-19,-585,'chattogram');
  add('ctg-hospital','hospital','চট্টগ্রাম হাসপাতাল','Chattogram Hospital',19,-625,'chattogram');
  add('cp-hw','checkpoint','মহাসড়ক চেকপোস্ট','Highway Checkpoint',0,20,'highway');
  add('cp-patrol','checkpoint','হাইওয়ে টহল চেকপোস্ট','Highway Patrol Checkpoint',0,-128,'highway');
  add('cp-ctg','checkpoint','নির্মাণ এলাকা চেকপোস্ট','Construction Checkpoint',0,-600,'chattogram');
  /* one or two interactive locations per branch region */
  var plan={
    rangpur:[['market',272,-14],['petrol',238,13]],
    sylhet:[['hotel',274,-14],['restaurant',246,13]],
    rajshahi:[['market',272,14],['school',240,-13]],
    mymensingh:[['hospital',272,-14],['terminal',240,13]],
    barishal:[['terminal',272,14],['restaurant',242,-13]],
    cumilla:[['petrol',252,-14],['workshop',276,14]],
    khulna:[['garage',274,-14],['police',240,13]],
    noakhali:[['mosque',272,14],['market',240,-13]],
    feni:[['terminal',272,-14],['petrol',238,13]],
    cox:[['hotel',276,-15],['parking',246,14]]
  };
  WORLD_BRANCHES.forEach(function(b){
    (plan[b.id]||[]).forEach(function(p){
      WORLD_POIS.push(branchPoi(b,p[0],p[1],p[2]));
    });
    WORLD_POIS.push(branchPoi(b,'parking',286,b.side>0?13:-13,
      b.bn+' পার্কিং',b.en+' Parking'));
  });
})();
var LocationDatabase={
  all:WORLD_POIS,
  byId:function(id){
    for(var i=0;i<WORLD_POIS.length;i++)
      if(WORLD_POIS[i].id===id)return WORLD_POIS[i];
    return null;
  },
  nearest:function(x,z,type){
    var best=null,bd=1e18;
    WORLD_POIS.forEach(function(p){
      if(type&&p.type!==type)return;
      var d=(p.x-x)*(p.x-x)+(p.z-z)*(p.z-z);
      if(d<bd){bd=d;best=p}
    });
    return best?{poi:best,dist:Math.sqrt(bd)}:null;
  }
};

/* ---------------- RoadGraph ----------------
   Nodes: main junctions/endpoints + branch-end roundabouts.
   Edges carry category, width, lanes, speed limit, surface,
   direction rules and navigation metadata. Dijkstra routing
   runs on this graph; alternative routes use the ring roads. */
var RoadGraph={nodes:{},edges:[],adj:{}};
(function buildRoadGraph(){
  function node(id,x,z,bn,en,kind){
    RoadGraph.nodes[id]={id:id,x:x,z:z,bn:bn,en:en,kind:kind||'junction'};
    RoadGraph.adj[id]=[];
  }
  function edge(a,b,meta){
    var na=RoadGraph.nodes[a],nb=RoadGraph.nodes[b];
    var len=Math.hypot(nb.x-na.x,nb.z-na.z);
    var e={a:a,b:b,length:len,category:meta.category||'regional',
      width:meta.width||12,lanes:meta.lanes||2,
      limit:meta.limit||11.1,surface:meta.surface||'asphalt',
      oneWay:!!meta.oneWay,direction:meta.oneWay?'one-way':'two-way',
      nameBn:meta.nameBn||'',nameEn:meta.nameEn||''};
    RoadGraph.edges.push(e);
    RoadGraph.adj[a].push({to:b,edge:e});
    if(!e.oneWay)RoadGraph.adj[b].push({to:a,edge:e});
    return e;
  }
  node('dhaka-north',0,780,'ঢাকা উত্তর','North Dhaka','city');
  node('chattogram-south',0,-780,'চট্টগ্রাম দক্ষিণ','South Chattogram','city');
  WORLD_JUNCTIONS.forEach(function(jz){
    node('j'+jz,0,jz,'মোড় '+jz,'Junction '+jz,'junction');
  });
  WORLD_BRANCHES.forEach(function(b){
    node(b.id,b.side*300,b.jz,b.bn,b.en,'region');
  });
  var mainMeta=[
    ['dhaka-north','j700',{category:'city',width:26,lanes:6,limit:11.1,nameBn:'ঢাকা শহরের রাস্তা',nameEn:'Dhaka city road'}],
    ['j700','j520',{category:'city',width:26,lanes:6,limit:11.1,nameBn:'মতিঝিল–ফার্মগেট রাস্তা',nameEn:'Motijheel-Farmgate road'}],
    ['j520','j250',{category:'market',width:20,lanes:4,limit:8.3,nameBn:'পুরান ঢাকার বাজার রাস্তা',nameEn:'Old Dhaka market street'}],
    ['j250','j-330',{category:'national',width:26,lanes:6,limit:22.2,nameBn:'ঢাকা–চট্টগ্রাম মহাসড়ক',nameEn:'Dhaka-Chattogram highway'}],
    ['j-330','j-540',{category:'village',width:11,lanes:2,limit:8.3,surface:'concrete',nameBn:'গ্রামের রাস্তা',nameEn:'Village road'}],
    ['j-540','chattogram-south',{category:'city',width:22,lanes:6,limit:11.1,nameBn:'চট্টগ্রাম শহরের রাস্তা',nameEn:'Chattogram city road'}]
  ];
  mainMeta.forEach(function(m){edge(m[0],m[1],m[2])});
  WORLD_BRANCHES.forEach(function(b){
    edge('j'+b.jz,b.id,{category:b.category,width:b.width,lanes:b.lanes,
      limit:b.limit,surface:b.surface,
      nameBn:b.bn+' রাস্তা',nameEn:b.en+' road'});
  });
  /* ring roads join branch ends on each side */
  [-1,1].forEach(function(side){
    var ends=WORLD_BRANCHES.filter(function(b){return b.side===side})
      .sort(function(a,b){return b.jz-a.jz});
    for(var i=0;i<ends.length-1;i++)
      edge(ends[i].id,ends[i+1].id,{category:'regional',width:12,lanes:2,
        limit:13.9,surface:'asphalt',
        nameBn:(side>0?'পূর্ব':'পশ্চিম')+' রিং রোড',
        nameEn:(side>0?'East':'West')+' ring road'});
  });
  /* one-way highway service lane (southbound), for direction
     metadata + a slower alternative on the highway segment */
  edge('j250','j-330',{category:'service',width:4.6,lanes:1,limit:8.3,
    oneWay:true,nameBn:'মহাসড়ক সার্ভিস রোড',nameEn:'Highway service road'});
  RoadGraph.edge=edge;
})();
RoadGraph.nearestNode=function(x,z){
  var best=null,bd=1e18;
  for(var id in this.nodes){
    var n=this.nodes[id],d=(n.x-x)*(n.x-x)+(n.z-z)*(n.z-z);
    if(d<bd){bd=d;best=n}
  }
  return{node:best,dist:Math.sqrt(bd)};
};
/* Dijkstra. opts: {avoidNode, penaltyEdge} for alternatives and
   closure diversion. Returns node ids + points + distance/ETA. */
RoadGraph.route=function(fromId,toId,opts){
  opts=opts||{};
  var dist={},prev={},done={},id;
  for(id in this.nodes)dist[id]=Infinity;
  dist[fromId]=0;
  while(true){
    var cur=null,best=Infinity;
    for(id in dist)if(!done[id]&&dist[id]<best){best=dist[id];cur=id}
    if(cur===null||cur===toId)break;
    done[cur]=true;
    var links=this.adj[cur]||[];
    for(var i=0;i<links.length;i++){
      var link=links[i];
      if(opts.avoidNode&&link.to===opts.avoidNode&&link.to!==toId)continue;
      var cost=link.edge.length;
      if(opts.penaltyEdge&&link.edge===opts.penaltyEdge)cost*=3.2;
      if(opts.closureZ!=null&&link.edge.category==='national'&&
         Math.abs(opts.closureZ-(-40))<1)cost*=1.8;
      if(dist[cur]+cost<dist[link.to]){
        dist[link.to]=dist[cur]+cost;
        prev[link.to]={from:cur,edge:link.edge};
      }
    }
  }
  if(!isFinite(dist[toId]))return null;
  var ids=[toId],edges=[],cur2=toId;
  while(cur2!==fromId){
    var p=prev[cur2];if(!p)return null;
    edges.unshift(p.edge);ids.unshift(p.from);cur2=p.from;
  }
  var eta=0;
  edges.forEach(function(e){eta+=e.length/Math.max(4,e.limit*.72)});
  return{nodeIds:ids,edges:edges,distance:dist[toId],eta:eta,
    points:ids.map(function(nid){
      var n=RoadGraph.nodes[nid];return{x:n.x,z:n.z,id:nid}})};
};
RoadGraph.connected=function(){
  var seen={},stack=['dhaka-north'];seen['dhaka-north']=true;
  while(stack.length){
    var cur=stack.pop();
    (this.adj[cur]||[]).forEach(function(l){
      if(!seen[l.to]){seen[l.to]=true;stack.push(l.to)}
    });
  }
  return Object.keys(this.nodes).every(function(id){return seen[id]});
};

/* ---------------- NavigationManager ---------------- */
var NavigationManager={
  destination:null,route:null,altRoute:null,useAlt:false,
  instruction:'',lastInstruction:'',wrongTimer:0,recalcCount:0,
  arrived:false,timer:0,
  destinations:function(){
    var out=[];
    WORLD_BRANCHES.forEach(function(b){
      out.push({id:'region:'+b.id,kind:'region',bn:b.bn,en:b.en,
        x:b.side*300,z:b.jz,node:b.id,sub:b.sub});
    });
    out.push({id:'region:dhaka',kind:'region',bn:'ঢাকা',en:'Dhaka',
      x:0,z:620,node:'j700',sub:'মতিঝিল–ফার্মগেট'});
    out.push({id:'region:old',kind:'region',bn:'পুরান ঢাকা',en:'Old Dhaka',
      x:0,z:330,node:'j250',sub:'গুলিস্তান ধাঁচের বাজার'});
    out.push({id:'region:chattogram',kind:'region',bn:'চট্টগ্রাম',
      en:'Chattogram',x:0,z:-620,node:'j-540',sub:'জিইসি–আগ্রাবাদ ধাঁচের'});
    WORLD_POIS.forEach(function(p){
      out.push({id:'poi:'+p.id,kind:'poi',poi:p,bn:p.bn,en:p.en,
        x:p.x,z:p.z,node:RoadGraph.nearestNode(p.x,p.z).node.id,
        sub:POI_TYPES[p.type].bn});
    });
    return out;
  },
  findDestination:function(id){
    var list=this.destinations();
    for(var i=0;i<list.length;i++)if(list[i].id===id)return list[i];
    return null;
  },
  compute:function(dest,opts){
    opts=opts||{};
    var near=RoadGraph.nearestNode(G.x,G.z);
    var closure=(typeof closureEvent!=='undefined'&&closureEvent.active)
      ?closureEvent.z:null;
    var r=RoadGraph.route(near.node.id,dest.node,
      {avoidNode:opts.avoidNode,penaltyEdge:opts.penaltyEdge,
       closureZ:closure});
    if(!r)return null;
    /* spur from player to graph + graph node to destination */
    r.points.unshift({x:G.x,z:G.z,id:'player'});
    r.points.push({x:dest.x,z:dest.z,id:'destination'});
    r.distance+=near.dist+
      Math.hypot(dest.x-RoadGraph.nodes[dest.node].x,
                 dest.z-RoadGraph.nodes[dest.node].z);
    r.eta+=near.dist/8;
    return r;
  },
  setDestination:function(dest,quiet){
    this.destination=dest;this.useAlt=false;this.arrived=false;
    this.wrongTimer=0;this.lastInstruction='';
    this.route=this.compute(dest);
    this.altRoute=null;
    if(this.route&&this.route.edges.length){
      /* alternative: penalise the first graph edge so the ring
         roads / other junctions produce a genuinely different
         path where the network allows one */
      var alt=this.compute(dest,{penaltyEdge:this.route.edges[0]});
      if(alt&&alt.nodeIds.join('>')!==this.route.nodeIds.join('>'))
        this.altRoute=alt;
    }
    saveWorldSettings();
    if(!quiet&&typeof toast==='function')
      toast('গন্তব্য: '+dest.bn+' • '+this.summaryText());
    this.update(0,true);
    if(typeof WorldMapUI!=='undefined')WorldMapUI.refresh();
    return this.route;
  },
  cancel:function(){
    this.destination=null;this.route=null;this.altRoute=null;
    this.instruction='';this.arrived=false;
    saveWorldSettings();
    if(typeof WorldMapUI!=='undefined')WorldMapUI.refresh();
    this.renderChip();
  },
  useAlternative:function(){
    if(!this.altRoute)return false;
    var old=this.route;this.route=this.altRoute;this.altRoute=old;
    this.useAlt=!this.useAlt;this.lastInstruction='';
    this.update(0,true);
    if(typeof WorldMapUI!=='undefined')WorldMapUI.refresh();
    return true;
  },
  summaryText:function(){
    if(!this.destination||!this.route)return 'গন্তব্য বেছে নিন';
    var km=(this.route.distance/1000).toFixed(2);
    var mins=Math.max(1,Math.round(this.route.eta/60));
    var t=this.destination.bn+' • '+km+' km • আনুমানিক '+mins+' মিনিট';
    if(this.altRoute)
      t+=' • বিকল্প '+(this.altRoute.distance/1000).toFixed(2)+' km';
    return t;
  },
  distToRoute:function(){
    if(!this.route)return 0;
    var pts=this.route.points,best=1e18;
    for(var i=0;i<pts.length-1;i++){
      var ax=pts[i].x,az=pts[i].z,bx=pts[i+1].x,bz=pts[i+1].z;
      var dx=bx-ax,dz=bz-az,len2=dx*dx+dz*dz||1;
      var t=clamp(((G.x-ax)*dx+(G.z-az)*dz)/len2,0,1);
      var px=ax+dx*t,pz=az+dz*t;
      best=Math.min(best,Math.hypot(G.x-px,G.z-pz));
    }
    return best;
  },
  remaining:function(){
    if(!this.destination)return 0;
    if(!this.route)return Math.hypot(G.x-this.destination.x,
      G.z-this.destination.z);
    /* distance along route from the closest point onward */
    var pts=this.route.points,bestD=1e18,bestRemain=0,suffix=0;
    var segLens=[];
    for(var i=0;i<pts.length-1;i++)
      segLens.push(Math.hypot(pts[i+1].x-pts[i].x,pts[i+1].z-pts[i].z));
    for(var j=pts.length-2;j>=0;j--){
      var ax=pts[j].x,az=pts[j].z,bx=pts[j+1].x,bz=pts[j+1].z;
      var dx=bx-ax,dz=bz-az,len2=dx*dx+dz*dz||1;
      var t=clamp(((G.x-ax)*dx+(G.z-az)*dz)/len2,0,1);
      var d=Math.hypot(G.x-(ax+dx*t),G.z-(az+dz*t));
      if(d<bestD){bestD=d;bestRemain=(1-t)*segLens[j]+suffix}
      suffix+=segLens[j];
    }
    return bestRemain;
  },
  nextTurn:function(){
    if(!this.route)return null;
    var pts=this.route.points;
    /* first route point still ahead of the player */
    var idx=1,bd=1e18;
    for(var i=1;i<pts.length;i++){
      var d=Math.hypot(G.x-pts[i].x,G.z-pts[i].z);
      if(d<bd){bd=d;idx=i}
    }
    if(idx>=pts.length-1)
      return{label:'গন্তব্যে পৌঁছান',en:'Arrive at destination',
        dist:Math.hypot(G.x-this.destination.x,G.z-this.destination.z)};
    var a=pts[idx-1],b=pts[idx],c=pts[idx+1];
    var v1x=b.x-a.x,v1z=b.z-a.z,v2x=c.x-b.x,v2z=c.z-b.z;
    var cross=v1x*v2z-v1z*v2x;
    var dot=v1x*v2x+v1z*v2z;
    var label,en;
    if(dot<0){label='ঘুরে যান (ইউ-টার্ন)';en='Make a U-turn'}
    else if(Math.abs(cross)<0.18*Math.hypot(v1x,v1z)*Math.hypot(v2x,v2z)){
      label='সোজা যান';en='Continue straight'}
    else if(cross>0){label='বামে মোড় নিন';en='Turn left'}
    else{label='ডানে মোড় নিন';en='Turn right'}
    var node=RoadGraph.nodes[b.id];
    if(node&&(node.kind==='region'))
      label+=' — '+node.bn;
    return{label:label,en:en,dist:bd};
  },
  speak:function(text){
    if(!WORLD_SET.voice||!window.speechSynthesis)return;
    try{
      window.speechSynthesis.cancel();
      var u=new SpeechSynthesisUtterance(text);
      u.lang=WORLD_SET.labels==='en'?'en-US':'bn-BD';
      u.rate=1;window.speechSynthesis.speak(u);
    }catch(e){}
  },
  update:function(dt,force){
    this.timer-=dt;
    if(!force&&this.timer>0)return;
    this.timer=0.45;
    if(!this.destination){this.renderChip();return}
    var destDist=Math.hypot(G.x-this.destination.x,
      G.z-this.destination.z);
    if(destDist<26&&!this.arrived){
      this.arrived=true;
      this.instruction='গন্তব্যে পৌঁছেছেন: '+this.destination.bn;
      if(typeof toast==='function')toast('✓ '+this.instruction);
      this.speak(this.instruction);
      this.renderChip();
      return;
    }
    if(this.arrived&&destDist>60)this.arrived=false;
    /* wrong-turn detection + recalculation on the road graph */
    if(G.started&&Math.abs(G.speed)>2&&this.distToRoute()>38){
      this.wrongTimer+=0.45;
      if(this.wrongTimer>3.2){
        this.wrongTimer=0;this.recalcCount++;
        var dest=this.destination;
        this.route=this.compute(dest);
        this.altRoute=null;
        if(this.route&&this.route.edges.length){
          var alt=this.compute(dest,{penaltyEdge:this.route.edges[0]});
          if(alt&&alt.nodeIds.join('>')!==this.route.nodeIds.join('>'))
            this.altRoute=alt;
        }
        if(typeof toast==='function')
          toast('ভুল পথ — নতুন রুট হিসাব করা হয়েছে');
        this.speak('ভুল পথ। নতুন রুট হিসাব করা হয়েছে');
        if(typeof WorldMapUI!=='undefined')WorldMapUI.refresh();
      }
    }else this.wrongTimer=0;
    var turn=this.nextTurn();
    var remain=this.remaining();
    var etaMin=Math.max(1,Math.round(remain/8.5/60));
    var distTxt=remain>=1000?(remain/1000).toFixed(2)+' km'
      :Math.round(remain)+' m';
    var turnDist=turn?(turn.dist>=1000
      ?(turn.dist/1000).toFixed(1)+' km':Math.round(turn.dist)+' m'):'';
    this.instruction=(turn?turn.label+' ('+turnDist+')':'')+
      ' • '+this.destination.bn+' '+distTxt+' • ~'+etaMin+' মিনিট';
    if(turn&&turn.label!==this.lastInstruction&&turn.dist<220){
      this.lastInstruction=turn.label;
      this.speak(turn.label);
    }
    this.renderChip();
  },
  renderChip:function(){
    var chip=document.getElementById('navChip');if(!chip)return;
    if(!this.destination||!G.started){
      chip.classList.remove('show');chip.innerHTML='';return;
    }
    chip.classList.add('show');
    chip.innerHTML='<b>'+this.instruction+'</b>'+
      '<small>'+this.summaryText()+'</small>';
  }
};
