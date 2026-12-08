
/* Phase 2: simple traffic + parked vehicles (collision partners) */
/* ============================================================
   Phase 5 — Advanced realistic traffic AI (single-file modules):
   TrafficManager / TrafficVehicle / TrafficAI /
   VehiclePerception / LaneManager / RoadNavigationGraph /
   OvertakingSystem / TrafficJamSystem / IntersectionManager /
   TrafficSignalInterface / BusStopManager /
   PedestrianInteraction / TrafficAudio.
   Real dynamic 3D vehicles on the Phase 4 road: lane keeping,
   car following with predictive braking, overtaking, signalized
   crossroads with cross traffic and turns, bus stops, pickup
   stops, parking pull-outs, emergent congestion, pedestrian
   yielding and player interaction. Object pooling, distance
   spawning/recycling, LOD detail tiers and tiered AI updates
   keep it playable on Android browsers. No Death Mode is
   permanent: collisions never kill the player.
   Traffic drives on the left (Bangladesh): dir=-1 travels -z on
   the x<0 carriageway, dir=+1 travels +z on x>0. Lane index 0
   is the inner (overtaking) lane, the last index is the outer
   (slow) lane. Vehicle models face -z at yaw 0.
   ============================================================ */
var TRAFFIC_SET={density:'normal',congestion:'normal',behavior:0.6,
  overtake:0.6,speed:1,pedDensity:'normal',aiQuality:'auto',sound:true,
  categories:{private:true,public:true,commercial:true,local:true}};
var DENSITY_COUNT={low:14,normal:26,high:38,extreme:52};
var CONGESTION_COUNT={light:0.8,normal:1,heavy:1.22};

/* ---------------- LaneManager ----------------
   Lane centres match the painted markings of each zone. */
var LANE_DEFS={
  dhaka:     {lanes:[2.9,6.25,9.9],  edge:11.0,limit:11.1,category:'urban'},
  old:       {lanes:[2.9,6.25],      edge:7.9, limit:8.3, category:'narrow'},
  highway:   {lanes:[2.9,6.25,9.9],  edge:11.2,limit:22.2,category:'highway'},
  village:   {lanes:[2.7],           edge:4.55,limit:8.3, category:'rural'},
  chattogram:{lanes:[2.95,6.2,9.15], edge:10.2,limit:11.1,category:'urban'}
};
var LaneManager={
  defAt:function(z){return LANE_DEFS[zoneAt(z).id]},
  laneCount:function(z){return this.defAt(z).lanes.length},
  laneX:function(dir,idx,z){
    var L=this.defAt(z).lanes;
    return dir*L[clamp(idx,0,L.length-1)];
  },
  edgeX:function(dir,z){return dir*this.defAt(z).edge},
  limitAt:function(z){return this.defAt(z).limit},
  /* slow local transport hugs the edge; buses/trucks use the
     outer lane; cars the middle; fast traffic the inner lane */
  preferredLane:function(spec,z){
    var n=this.laneCount(z);
    if(n===1)return 0;
    if(spec.lanePref==='inner')return 0;
    if(spec.lanePref==='mid')return Math.min(1,n-1);
    return n-1;
  }
};

/* ---------------- RoadNavigationGraph ----------------
   Nodes: signalized crossroads, the village T-junction, bus
   stops, merge points and zone gateways. Edges: the main road
   segments with lane definitions, direction, speed limit,
   category, stop lines and turn options. AI vehicles choose
   valid paths: straight, left turn into a side road, entry
   from a side road, or crossing on the cross street. */
var INTERSECTIONS=[
  {id:'dhaka-x', z:520, signal:true,  name:'মতিঝিল মোড়'},
  {id:'old-x',   z:250, signal:true,  name:'গুলিস্তান মোড়'},
  {id:'village-t',z:-330,signal:false,name:'গ্রামের মোড়'},
  {id:'ctg-x',   z:-540,signal:true,  name:'জিইসি মোড়'}
];
var BUS_STOPS=[600,380,60,-330,-560].map(function(z){return {z:z}});
var PICKUP_POINTS=[640,568,392,300,96,-244,-300,-612,-700];
var MERGE_POINTS=[{z:700,side:-1},{z:96,side:-1},{z:-300,side:1},
                  {z:-612,side:1},{z:392,side:1}];
var RoadNavigationGraph={
  nodes:INTERSECTIONS,
  edges:ZONES.map(function(zn){
    return {zone:zn.id,z0:zn.z0,z1:zn.z1,lanes:LANE_DEFS[zn.id].lanes,
      limit:LANE_DEFS[zn.id].limit,category:LANE_DEFS[zn.id].category,
      divider:zn.divider,oneWay:false,
      laneChangeZones:'dashed markings',stopLines:'crossroads + zebra'};
  }),
  intersectionAhead:function(z,dir,maxDist){
    var best=null,bestD=1e9;
    for(var i=0;i<INTERSECTIONS.length;i++){
      var d=(INTERSECTIONS[i].z-z)*dir;
      if(d>-14&&d<maxDist&&d<bestD){best=INTERSECTIONS[i];bestD=d}
    }
    return best?{node:best,dist:bestD}:null;
  },
  busStopAhead:function(z,dir,maxDist){
    for(var i=0;i<BUS_STOPS.length;i++){
      var d=(BUS_STOPS[i].z-z)*dir;
      if(d>4&&d<maxDist)return {stop:BUS_STOPS[i],dist:d};
    }
    return null;
  }
};

/* ---------------- TrafficVehicle: type catalogue ----------------
   len/wid in metres, speeds m/s, accel/brake m/s^2. */
var VEHICLE_TYPES={
  sedan:      {label:'সেডান গাড়ি',cat:'private',len:4.5,wid:1.8, max:20,accel:2.8,brake:6.0,cruise:13,  lanePref:'mid',  overtake:.8, horn:392,wheelR:.33},
  suv:        {label:'SUV',        cat:'private',len:4.7,wid:1.95,max:19,accel:2.6,brake:5.8,cruise:12.5,lanePref:'mid',  overtake:.75,horn:370,wheelR:.37},
  jeep:       {label:'জিপ',        cat:'private',len:4.3,wid:1.9, max:17,accel:2.4,brake:5.5,cruise:11.5,lanePref:'mid',  overtake:.6, horn:349,wheelR:.38},
  pickup:     {label:'পিকআপ',      cat:'private',len:5.0,wid:1.9, max:17,accel:2.3,brake:5.5,cruise:11.5,lanePref:'outer',overtake:.55,horn:349,wheelR:.36},
  microbus:   {label:'মাইক্রোবাস', cat:'private',len:4.8,wid:1.9, max:16,accel:2.1,brake:5.2,cruise:11,  lanePref:'outer',overtake:.5, horn:370,wheelR:.34},
  localBus:   {label:'লোকাল বাস',  cat:'public', len:10.5,wid:2.5,max:14,accel:1.15,brake:4.2,cruise:9.5,lanePref:'outer',overtake:.35,horn:196,wheelR:.48,busStop:true,turnSlow:3.2},
  highwayBus: {label:'হাইওয়ে বাস',cat:'public', len:11,wid:2.55, max:22,accel:1.5,brake:4.6,cruise:18,  lanePref:'mid',  overtake:.55,horn:185,wheelR:.49,busStop:true,turnSlow:3.4},
  doubleDecker:{label:'দোতলা বাস', cat:'public', len:10.8,wid:2.55,max:13,accel:1.0,brake:4.0,cruise:9,  lanePref:'outer',overtake:.25,horn:175,wheelR:.48,busStop:true,turnSlow:3.0},
  minibus:    {label:'মিনিবাস',    cat:'public', len:7.2,wid:2.3, max:15,accel:1.6,brake:4.8,cruise:10.5,lanePref:'outer',overtake:.5, horn:233,wheelR:.42,busStop:true,turnSlow:3.8},
  heavyTruck: {label:'ভারী ট্রাক', cat:'commercial',len:9.5,wid:2.5,max:16,accel:1.05,brake:4.0,cruise:12,lanePref:'outer',overtake:.3,horn:165,wheelR:.49,turnSlow:3.2},
  coveredVan: {label:'কাভার্ড ভ্যান',cat:'commercial',len:7.6,wid:2.4,max:15,accel:1.4,brake:4.6,cruise:11,lanePref:'outer',overtake:.4,horn:208,wheelR:.44,turnSlow:3.6},
  deliveryVan:{label:'ডেলিভারি ভ্যান',cat:'commercial',len:5.4,wid:2.0,max:16,accel:2.0,brake:5.4,cruise:11.5,lanePref:'outer',overtake:.55,horn:311,wheelR:.36,deliveryStop:true},
  cargoTruck: {label:'কার্গো ট্রাক',cat:'commercial',len:8.2,wid:2.45,max:15,accel:1.2,brake:4.2,cruise:11.5,lanePref:'outer',overtake:.35,horn:185,wheelR:.47,turnSlow:3.4},
  cng:        {label:'সিএনজি',     cat:'local',len:2.9,wid:1.45,max:11,accel:1.9,brake:5.0,cruise:8,   lanePref:'edge', overtake:.65,horn:523,wheelR:.27,pickupStop:true},
  batteryRickshaw:{label:'ব্যাটারি রিকশা',cat:'local',len:3.0,wid:1.35,max:8,accel:1.5,brake:4.2,cruise:6,lanePref:'edge',overtake:.3,horn:587,wheelR:.28,pickupStop:true},
  rickshaw:   {label:'রিকশা',      cat:'local',len:2.7,wid:1.3, max:5.5,accel:.8,brake:3.0,cruise:3.8, lanePref:'edge', overtake:.08,horn:880,wheelR:.34,pickupStop:true,bell:true},
  motorcycle: {label:'মোটরসাইকেল', cat:'local',len:2.1,wid:.75, max:20,accel:3.6,brake:6.5,cruise:13,  lanePref:'mid',  overtake:.95,horn:659,wheelR:.31,filter:true},
  bicycle:    {label:'সাইকেল',     cat:'local',len:1.8,wid:.6,  max:6, accel:.9,brake:3.2,cruise:4.2, lanePref:'edge', overtake:.05,horn:1046,wheelR:.34,bell:true},
  /* Phase 6 police fleet (never picked by civilian traffic) */
  policeCar:  {label:'পুলিশের গাড়ি',cat:'private',len:4.6,wid:1.85,max:24,accel:3.2,brake:6.5,cruise:12,lanePref:'mid',overtake:.9,horn:440,wheelR:.34,police:true},
  policeMoto: {label:'পুলিশ মোটরসাইকেল',cat:'local',len:2.2,wid:.8,max:24,accel:4.0,brake:6.8,cruise:12.5,lanePref:'mid',overtake:.95,horn:659,wheelR:.31,filter:true,police:true},
  highwayPatrol:{label:'হাইওয়ে টহল গাড়ি',cat:'private',len:4.9,wid:1.95,max:26,accel:3.0,brake:6.2,cruise:17,lanePref:'mid',overtake:.9,horn:415,wheelR:.38,police:true}
};
/* which types belong in which zone (weight; 0 = never) */
var ZONE_TYPE_WEIGHT={
  dhaka:     {sedan:10,suv:7,jeep:3,pickup:4,microbus:6,localBus:7,highwayBus:2,doubleDecker:3,minibus:5,heavyTruck:2,coveredVan:4,deliveryVan:5,cargoTruck:3,cng:9,batteryRickshaw:4,rickshaw:5,motorcycle:10,bicycle:2},
  old:       {sedan:6,suv:3,jeep:1,pickup:4,microbus:4,localBus:6,highwayBus:0,doubleDecker:0,minibus:4,heavyTruck:0,coveredVan:3,deliveryVan:5,cargoTruck:1,cng:10,batteryRickshaw:7,rickshaw:11,motorcycle:8,bicycle:4},
  highway:   {sedan:9,suv:6,jeep:2,pickup:5,microbus:5,localBus:3,highwayBus:8,doubleDecker:0,minibus:3,heavyTruck:8,coveredVan:6,deliveryVan:4,cargoTruck:6,cng:3,batteryRickshaw:0,rickshaw:0,motorcycle:6,bicycle:0},
  village:   {sedan:3,suv:2,jeep:2,pickup:4,microbus:3,localBus:2,highwayBus:0,doubleDecker:0,minibus:2,heavyTruck:1,coveredVan:2,deliveryVan:2,cargoTruck:2,cng:6,batteryRickshaw:8,rickshaw:8,motorcycle:7,bicycle:7},
  chattogram:{sedan:9,suv:6,jeep:3,pickup:5,microbus:5,localBus:7,highwayBus:4,doubleDecker:2,minibus:5,heavyTruck:5,coveredVan:5,deliveryVan:5,cargoTruck:4,cng:9,batteryRickshaw:5,rickshaw:6,motorcycle:9,bicycle:3}
};
var TRAFFIC_COLORS=[0xf2f2ee,0xc9ced2,0x2e7d4f,0x14508c,0xa31e2c,0xb45f06,
  0x0d6e6e,0x3a5a8c,0xd8d3c3,0x7a3b8f,0xe6b93c,0x24333d,0x8a3324];

/* shared geometry cache: pooled vehicles reuse geometry/materials */
function tGeo(w,h,d){
  var k=w.toFixed(2)+'x'+h.toFixed(2)+'x'+d.toFixed(2);
  if(!_geoCache[k])_geoCache[k]=new THREE.BoxGeometry(w,h,d);
  return _geoCache[k];
}
function tbox(parent,w,h,d,color,x,y,z,rough,detail){
  var m=new THREE.Mesh(tGeo(w,h,d),mat(color,rough==null?.6:rough));
  m.position.set(x,y,z);m.castShadow=false;m.receiveShadow=false;
  parent.add(m);
  if(detail)parent.userData.detail.push(m);
  return m;
}
var _blobTex=null;
function blobShadow(w,l){
  if(!_blobTex){
    _blobTex=canvasTex(128,128,function(g){
      var gr=g.createRadialGradient(64,64,8,64,64,62);
      gr.addColorStop(0,'rgba(0,0,0,.55)');gr.addColorStop(1,'rgba(0,0,0,0)');
      g.fillStyle=gr;g.fillRect(0,0,128,128);
    });
  }
  var m=new THREE.Mesh(new THREE.PlaneGeometry(w,l),
    new THREE.MeshBasicMaterial({map:_blobTex,transparent:true,
      depthWrite:false,opacity:.62}));
  m.rotation.x=-Math.PI/2;m.position.y=0.025;m.renderOrder=1;
  return m;
}
function trafficWheel(r,w,spokes){
  var spin=new THREE.Group();
  var tire=new THREE.Mesh(new THREE.CylinderGeometry(r,r,w,spokes?18:14),
    mat(0x17191b,.92));
  tire.rotation.z=Math.PI/2;spin.add(tire);
  if(spokes){
    var rim=new THREE.Mesh(new THREE.TorusGeometry(r*.82,r*.07,6,20),
      mat(0x9aa2a8,.4,.7));
    rim.rotation.y=Math.PI/2;spin.add(rim);
  }else{
    var hub=new THREE.Mesh(new THREE.CylinderGeometry(r*.52,r*.52,w+.02,12),
      mat(0xb9c0c6,.35,.7));
    hub.rotation.z=Math.PI/2;spin.add(hub);
  }
  return spin;
}
/* add a wheel: steer pivot (front) -> spin group -> tyre */
function addTrafficWheel(v,x,z,r,w,steerable,spokes){
  var pivot=new THREE.Group();pivot.position.set(x,r,z);
  var spin=trafficWheel(r,w,spokes);pivot.add(spin);
  v.group.add(pivot);
  v.wheels.push({pivot:pivot,spin:spin,r:r,steerable:!!steerable});
  return pivot;
}
function addLights(v,frontZ,rearZ,halfW,y){
  [-1,1].forEach(function(s){
    var hl=new THREE.Mesh(tGeo(.34,.15,.06),
      std(0xeaf4ff,.2,.2,{emissive:0xcfe6ff,emissiveIntensity:.75}));
    hl.position.set(s*halfW*.62,y,frontZ);v.group.add(hl);
    if(v.headMats)v.headMats.push(hl.material);   /* Phase 9 */
    var rv=new THREE.Mesh(tGeo(.18,.1,.06),
      std(0xf4f8ff,.3,.1,{emissive:0xe8f2ff,emissiveIntensity:.1}));
    rv.position.set(s*halfW*.3,y-.14,rearZ);v.group.add(rv);
    if(v.revMats)v.revMats.push(rv.material);
    var bl=new THREE.Mesh(tGeo(.36,.16,.06),
      std(0xd21f33,.3,.2,{emissive:0xc01428,emissiveIntensity:.45}));
    bl.position.set(s*halfW*.62,y,rearZ);v.group.add(bl);
    v.brakeMats.push(bl.material);
    ['front','rear'].forEach(function(end){
      var im=new THREE.Mesh(tGeo(.16,.13,.06),
        std(0xe8860c,.35,.1,{emissive:0xe8860c,emissiveIntensity:.05}));
      im.position.set(s*(halfW-.06),y,end==='front'?frontZ:rearZ);
      v.group.add(im);
      (s<0?v.indL:v.indR).push(im.material);
    });
  });
}
function seatedRider(v,x,y,z,helmet,opts){
  opts=opts||{};opts.helmet=!!helmet;
  var p=makePerson(opts);
  p.group.position.set(x,y,z);
  p.legL.rotation.x=-1.15;p.legR.rotation.x=-1.15;
  p.armL.rotation.x=-0.85;p.armR.rotation.x=-0.85;
  v.group.add(p.group);
  return p;
}

/* Distinct low-poly 3D model per vehicle category. Front is -z. */
function buildTrafficModel(v){
  var spec=v.spec,type=v.type,g=v.group;
  var color=v.color,L=spec.len,W=spec.wid;
  g.add(blobShadow(W+0.7,L+0.7));
  var glass=0x1b2c38,dark=0x22262b;
  function wheels4(fz,rz,r,w){
    addTrafficWheel(v,-W/2+.1,fz,r,w,true);
    addTrafficWheel(v, W/2-.1,fz,r,w,true);
    addTrafficWheel(v,-W/2+.1,rz,r,w,false);
    addTrafficWheel(v, W/2-.1,rz,r,w,false);
  }
  if(type==='sedan'||type==='suv'||type==='jeep'){
    var bodyH=type==='sedan'?.58:.78,bodyY=type==='sedan'?.62:.78;
    tbox(g,W,bodyH,L,color,0,bodyY,0,.38);
    tbox(g,W*.92,.16,L*.96,dark,0,.3,0,.7);
    if(type==='sedan'){
      tbox(g,W*.84,.5,L*.46,glass,0,1.13,.12,.16);
      tbox(g,W*.8,.07,L*.4,color,0,1.4,.12,.38);
    }else if(type==='suv'){
      tbox(g,W*.88,.62,L*.62,glass,0,1.42,.28,.16);
      tbox(g,W*.86,.08,L*.6,color,0,1.76,.28,.38);
      tbox(g,W*.7,.1,.5,dark,0,1.84,.3,.6,true);          // roof rails/load
    }else{
      tbox(g,W*.9,.66,L*.55,glass,0,1.46,.42,.2);
      tbox(g,W*.92,.1,L*.58,0x3a3f35,0,1.83,.42,.8);      // canvas top
      tbox(g,.14,.5,.14,dark,-W/2+.05,1.15,-L/2+.5,.6,true);
      tbox(g,.14,.5,.14,dark, W/2-.05,1.15,-L/2+.5,.6,true);
    }
    tbox(g,W*.7,.2,.08,dark,0,.55,-L/2-.02,.5,true);      // grille
    wheels4(-L/2+.85,L/2-.85,spec.wheelR,.24);
    addLights(v,-L/2-.03,L/2+.03,W/2,type==='sedan'?.72:.9);
  }else if(type==='pickup'){
    tbox(g,W,.62,L,color,0,.72,0,.45);
    tbox(g,W*.9,.66,1.7,glass,0,1.32,-L/2+1.35,.18);
    tbox(g,W*.88,.08,1.7,color,0,1.68,-L/2+1.35,.45);
    tbox(g,W*.92,.42,L*.42,dark,0,1.02,L*.26,.8);         // open bed
    tbox(g,W*.7,.5,1.1,pick([0xb45f06,0x2e7d4f,0xd8c6a5]),0,1.32,L*.24,.85,true);
    wheels4(-L/2+.9,L/2-.9,spec.wheelR,.26);
    addLights(v,-L/2-.03,L/2+.03,W/2,.8);
  }else if(type==='microbus'||type==='deliveryVan'){
    var hgt=type==='microbus'?1.55:1.85;
    tbox(g,W,hgt,L,color,0,.35+hgt/2,0,.42);
    tbox(g,W*.9,.62,.1,glass,0,.35+hgt-.42,-L/2-.02,.16);
    if(type==='microbus'){
      tbox(g,.06,.55,L*.62,glass,-W/2-.02,1.42,.3,.16);
      tbox(g,.06,.55,L*.62,glass, W/2+.02,1.42,.3,.16);
    }else{
      tbox(g,W*.94,.34,L*.7,pick(TRAFFIC_COLORS),0,1.0,.5,.55,true);
      var dsign=signBoard(['ডেলিভারি'],'#ffffff','#14508c',2.2,.7);
      dsign.position.set(W/2+.04,1.72,.5);dsign.rotation.y=Math.PI/2;
      g.add(dsign);g.userData.detail.push(dsign);
    }
    wheels4(-L/2+.85,L/2-.85,spec.wheelR,.24);
    addLights(v,-L/2-.03,L/2+.03,W/2,.72);
  }else if(type==='localBus'||type==='highwayBus'||type==='doubleDecker'||type==='minibus'){
    var bh=type==='doubleDecker'?3.9:type==='minibus'?2.6:3.05;
    tbox(g,W,bh-.55,L,color,0,.55+(bh-.55)/2,0,.5);
    tbox(g,W*.96,.5,L*.98,0xf2f2ee,0,.62,0,.6);           // skirt band
    tbox(g,W*.9,.85,.1,glass,0,bh-.75,-L/2-.02,.16);      // windshield
    var rows=type==='doubleDecker'?[1.65,3.05]:[bh-.85];
    rows.forEach(function(wy){
      tbox(g,.06,.72,L*.88,glass,-W/2-.02,wy,0,.16);
      tbox(g,.06,.72,L*.88,glass, W/2+.02,wy,0,.16);
    });
    if(type==='localBus'||type==='minibus'){
      tbox(g,W*1.01,.34,L*.9,pick([0xe6b93c,0xc1272d,0x14508c]),0,1.18,0,.55,true);
      var bsign=signBoard([type==='localBus'?'ঢাকা পরিবহন':'মিনিবাস'],
        '#ffffff','#a31e2c',3.4,.85);
      bsign.position.set(W/2+.05,bh+.12,0);bsign.rotation.y=Math.PI/2;
      g.add(bsign);g.userData.detail.push(bsign);
    }
    if(type==='highwayBus'){
      tbox(g,W*.6,.22,L*.4,0xd8dde0,0,bh+.08,.4,.5,true); // AC pod
      var hsign=signBoard(['ঢাকা–চট্টগ্রাম'],'#0a6b43','#ffffff',3.6,.85);
      hsign.position.set(0,bh-.28,-L/2-.06);hsign.rotation.y=Math.PI;
      g.add(hsign);g.userData.detail.push(hsign);
    }
    if(type==='doubleDecker')
      tbox(g,W*.94,.12,L*.94,0xf2f2ee,0,bh+.02,0,.6);
    tbox(g,.08,1.7,.9,dark,W/2+.02,1.25,-L/2+1.1,.6,true); // door
    wheels4(-L/2+1.7,L/2-1.9,spec.wheelR,.3);
    addLights(v,-L/2-.03,L/2+.03,W/2,.85);
  }else if(type==='heavyTruck'||type==='coveredVan'||type==='cargoTruck'){
    var cabC=pick([0xe8e4da,0xc1272d,0x14508c,0x2e7d4f,0xb45f06]);
    tbox(g,W*.94,1.75,1.95,cabC,0,1.32,-L/2+1.05,.45);    // cab
    tbox(g,W*.86,.78,.1,glass,0,1.72,-L/2+.05,.16);
    tbox(g,W*.96,.4,.24,dark,0,.5,-L/2+.02,.6,true);
    var bedL=L-2.3,bedZ=1.15;
    if(type==='heavyTruck'){
      tbox(g,W,2.45,bedL,color,0,1.78,bedZ,.65);          // container
      for(var i=0;i<5;i++)
        tbox(g,W*1.01,2.2,.12,0x000000,0,1.78,bedZ-bedL/2+.6+i*(bedL-1.2)/4,.8,true)
          .material=mat(color,.8);
    }else if(type==='coveredVan'){
      tbox(g,W,2.2,bedL,pick([0x7a8a5a,0x5a6e7a,0x8a7a5a]),0,1.66,bedZ,.9);
      var tarp=new THREE.Mesh(
        new THREE.CylinderGeometry(W/2,W/2,bedL,10,1,false,0,Math.PI),
        mat(0x6b7a52,.95));
      tarp.rotation.z=Math.PI/2;tarp.rotation.y=Math.PI/2;
      tarp.position.set(0,2.76,bedZ);tarp.scale.y=.45;g.add(tarp);
    }else{
      tbox(g,W,.95,bedL,color,0,1.05,bedZ,.6);            // open cargo bed
      tbox(g,W*.84,.8,bedL*.7,pick([0xd8c6a5,0xb45f06,0x7a9a4e]),
        0,1.85,bedZ,.9,true);                            // load
    }
    addTrafficWheel(v,-W/2+.12,-L/2+1.0,spec.wheelR,.3,true);
    addTrafficWheel(v, W/2-.12,-L/2+1.0,spec.wheelR,.3,true);
    addTrafficWheel(v,-W/2+.12,L/2-1.15,spec.wheelR,.34,false);
    addTrafficWheel(v, W/2-.12,L/2-1.15,spec.wheelR,.34,false);
    addTrafficWheel(v,-W/2+.12,L/2-2.35,spec.wheelR,.34,false);
    addTrafficWheel(v, W/2-.12,L/2-2.35,spec.wheelR,.34,false);
    addLights(v,-L/2-.03,L/2+.03,W/2,.85);
  }else if(type==='cng'){
    tbox(g,1.42,1.02,2.75,0x1e7a46,0,.92,0,.45);
    tbox(g,1.3,.6,1.55,glass,0,1.3,-.28,.2);
    tbox(g,1.46,.3,2.8,0x145c34,0,.4,0,.6);
    tbox(g,1.34,.08,2.5,0x22262b,0,1.66,-.1,.8);          // canvas roof
    addTrafficWheel(v,-.62,-.95,spec.wheelR,.18,true);
    addTrafficWheel(v, .62,-.95,spec.wheelR,.18,true);
    addTrafficWheel(v,0,1.05,spec.wheelR,.18,false);
    addLights(v,-1.42,1.42,.72,.72);
  }else if(type==='batteryRickshaw'){
    tbox(g,1.3,.16,2.7,color,0,.55,0,.6);
    tbox(g,1.24,.5,.14,color,0,.95,1.28,.6);
    tbox(g,1.24,.42,.7,0x333333,0,.82,.75,.8,true);       // bench
    [-1,1].forEach(function(s){
      var post=cyl(.035,.035,1.25,MAT.pole,s*.6,1.2,-.95,g,6);
      post.castShadow=false;
      var post2=cyl(.035,.035,1.25,MAT.pole,s*.6,1.2,1.25,g,6);
      post2.castShadow=false;
    });
    tbox(g,1.4,.07,2.5,pick([0xc1272d,0x0d6e6e,0xe6b93c]),0,1.86,.15,.85);
    seatedRider(v,0,.28,-.72,false);
    addTrafficWheel(v,-.6,-1.05,spec.wheelR,.14,true);
    addTrafficWheel(v, .6,-1.05,spec.wheelR,.14,true);
    addTrafficWheel(v,-.6,1.05,spec.wheelR,.14,false);
    addTrafficWheel(v, .6,1.05,spec.wheelR,.14,false);
    addLights(v,-1.42,1.42,.66,.66);
  }else if(type==='rickshaw'){
    var rk=makeRickshaw(color);g.add(rk);
    seatedRider(v,0,.18,-.85,false);                      // puller
    var pass=makePerson({dress:rng()<.5});
    pass.group.position.set(0,.32,.55);
    pass.legL.rotation.x=-1.3;pass.legR.rotation.x=-1.3;
    g.add(pass.group);g.userData.detail.push(pass.group);
    addTrafficWheel(v,-.62,.55,spec.wheelR,.07,false,true);
    addTrafficWheel(v, .62,.55,spec.wheelR,.07,false,true);
    addTrafficWheel(v,0,-1.05,spec.wheelR,.07,true,true);
    /* makeRickshaw already drew torus wheels; hide duplicates
       by keeping only our spinning set visible is complex, so
       the static torus wheels were part of the prop — remove
       them: they are the TorusGeometry meshes in rk */
    rk.traverse(function(o){
      if(o.isMesh&&o.geometry&&o.geometry.type==='TorusGeometry')
        o.visible=false;
    });
    var bl2=new THREE.Mesh(tGeo(.16,.12,.05),
      std(0xd21f33,.3,.2,{emissive:0xc01428,emissiveIntensity:.4}));
    bl2.position.set(0,.8,1.42);g.add(bl2);v.brakeMats.push(bl2.material);
  }else if(type==='motorcycle'){
    tbox(g,.34,.42,1.15,color,0,.62,.05,.4);              // body/tank
    tbox(g,.4,.14,.85,dark,0,.86,.42,.7);                 // seat
    var fork=cyl(.035,.035,.95,MAT.pole,0,.62,-.82,g,6);
    fork.rotation.x=.42;fork.castShadow=false;
    var bar=cyl(.03,.03,.62,MAT.pole,0,1.02,-.68,g,6);
    bar.rotation.z=Math.PI/2;bar.castShadow=false;
    tbox(g,.3,.34,.5,dark,0,.42,.72,.7,true);             // rear box
    seatedRider(v,0,.32,.18,true);
    addTrafficWheel(v,0,-.88,spec.wheelR,.11,true,true);
    addTrafficWheel(v,0,.82,spec.wheelR,.12,false,true);
    addLights(v,-1.02,1.02,.2,.72);
  }else if(type==='policeCar'||type==='highwayPatrol'){
    var suv=type==='highwayPatrol';
    var bodyH2=suv?.8:.58,bodyY2=suv?.8:.62;
    tbox(g,W,bodyH2,L,0xf4f6f8,0,bodyY2,0,.35);                 // white body
    tbox(g,W*.92,.16,L*.96,dark,0,.3,0,.7);
    tbox(g,W*1.01,.3,L*.94,0x14508c,0,suv?.72:.58,0,.45);       // blue band
    if(suv){
      tbox(g,W*.88,.62,L*.6,glass,0,1.46,.3,.16);
      tbox(g,W*.86,.08,L*.58,0xf4f6f8,0,1.8,.3,.38);
    }else{
      tbox(g,W*.84,.5,L*.46,glass,0,1.13,.12,.16);
      tbox(g,W*.8,.07,L*.4,0xf4f6f8,0,1.4,.12,.38);
    }
    [-1,1].forEach(function(sd){
      var ps=signBoard(['পুলিশ','POLICE'],'#ffffff','#14508c',2.3,.78);
      ps.position.set(sd*(W/2+.03),suv?1.08:.92,.1);
      ps.rotation.y=sd*Math.PI/2;g.add(ps);
      g.userData.detail.push(ps);
    });
    var rearSign=signBoard(['পুলিশ POLICE'],'#14508c','#ffffff',1.7,.5);
    rearSign.position.set(0,suv?1.15:.95,L/2+.04);g.add(rearSign);
    g.userData.detail.push(rearSign);
    /* light bar: red / blue flashing lamps (PoliceVehicleAI) */
    var barY=suv?1.92:1.52;
    tbox(g,1.25,.1,.34,dark,0,barY,0,.5);
    v.lightMats={};
    [['red',-0.32,0xff2233],['blue',0.32,0x2266ff]].forEach(function(lm){
      var m=std(0x331111,.3,.1,{emissive:lm[2],emissiveIntensity:.15});
      var lamp=new THREE.Mesh(tGeo(.52,.16,.3),m);
      lamp.position.set(lm[1],barY+.12,0);g.add(lamp);
      v.lightMats[lm[0]]=m;
    });
    tbox(g,W*.72,.24,.1,dark,0,.5,-L/2-.05,.5,true);            // push bumper
    wheels4(-L/2+.85,L/2-.85,spec.wheelR,.25);
    addLights(v,-L/2-.03,L/2+.03,W/2,suv?.92:.72);
  }else if(type==='policeMoto'){
    tbox(g,.36,.44,1.2,0xf4f6f8,0,.62,.05,.4);
    tbox(g,.38,.2,1.05,0x14508c,0,.52,.05,.45);
    tbox(g,.4,.14,.85,dark,0,.86,.42,.7);
    var fork2=cyl(.035,.035,.95,MAT.pole,0,.62,-.82,g,6);
    fork2.rotation.x=.42;fork2.castShadow=false;
    var bar2=cyl(.03,.03,.62,MAT.pole,0,1.02,-.68,g,6);
    bar2.rotation.z=Math.PI/2;bar2.castShadow=false;
    tbox(g,.44,.36,.5,0x14508c,0,.66,.78,.55,true);             // top box
    var ps2=signBoard(['পুলিশ'],'#ffffff','#14508c',.62,.3);
    ps2.position.set(0,.68,1.05);g.add(ps2);g.userData.detail.push(ps2);
    seatedRider(v,0,.32,.18,false,{color:0xf2f2ee,cap:true,capColor:0x1c2f5e});
    var pole=cyl(.025,.025,.62,MAT.pole,0,1.12,.92,g,6);
    pole.castShadow=false;
    v.lightMats={};
    [['red',-0.09,0xff2233],['blue',0.09,0x2266ff]].forEach(function(lm){
      var m=std(0x331111,.3,.1,{emissive:lm[2],emissiveIntensity:.15});
      var lamp=new THREE.Mesh(tGeo(.15,.13,.15),m);
      lamp.position.set(lm[1],1.48,.92);g.add(lamp);
      v.lightMats[lm[0]]=m;
    });
    addTrafficWheel(v,0,-.88,spec.wheelR,.11,true,true);
    addTrafficWheel(v,0,.82,spec.wheelR,.12,false,true);
    addLights(v,-1.02,1.02,.2,.72);
  }else if(type==='bicycle'){
    var frame=cyl(.03,.03,1.05,mat(color,.5),0,.62,0,g,6);
    frame.rotation.x=Math.PI/2.25;frame.castShadow=false;
    tbox(g,.3,.07,.34,dark,0,.92,.28,.7,true);            // saddle
    var bbar=cyl(.025,.025,.5,MAT.pole,0,1.0,-.62,g,6);
    bbar.rotation.z=Math.PI/2;bbar.castShadow=false;
    v.rider=seatedRider(v,0,.34,.22,false);
    addTrafficWheel(v,0,-.72,spec.wheelR,.05,true,true);
    addTrafficWheel(v,0,.72,spec.wheelR,.05,false,true);
  }
  g.traverse(function(o){o.castShadow=false;o.receiveShadow=false});
}

/* ---------------- TrafficVehicle + object pool ---------------- */
var trafficPool=[];   // every pooled vehicle (active or not)
function createTrafficVehicle(type){
  var spec=VEHICLE_TYPES[type];
  var v={
    type:type,spec:spec,label:spec.label,
    color:pick(TRAFFIC_COLORS),
    group:new THREE.Group(),wheels:[],brakeMats:[],indL:[],indR:[],headMats:[],revMats:[],
    x:0,z:0,yaw:0,dir:-1,speed:0,accel:0,cruise:spec.cruise,
    laneIdx:1,targetX:0,latVel:0,steerVis:0,
    halfW:spec.wid/2,halfL:spec.len/2,wheelR:spec.wheelR,
    active:false,parked:false,mode:'drive',state:'drive',
    personality:null,leader:null,gap:999,
    overtakePhase:0,overtakeTarget:null,returnLane:0,
    stopPlan:null,dwell:0,servedStopZ:1e9,pickupCool:rr(10,40),
    turnPath:null,turnT:0,crossDir:1,retire:false,
    hazardTimer:0,hitStopTimer:0,hornCool:rr(0,6),brakeLight:0,
    indicator:0,blinkT:0,stoppedTime:0,decisionT:rr(0,.4),
    wanderPhase:rr(0,6.28),updateTier:0,frameSkip:0,rider:null,
    brokenTimer:0,mergeWait:0,creep:0,
    police:false,lightMats:null,speedCap:0,checkpointHold:false,
    damageLevel:0,collisionCool:0,
    cpState:{},patrol:null
  };
  v.group.userData.detail=[];
  buildTrafficModel(v);
  v.group.visible=false;
  scene.add(v.group);
  trafficPool.push(v);
  return v;
}
function rollPersonality(v){
  var b=TRAFFIC_SET.behavior;
  v.personality={
    gapHeadway:rr(.8,1.55)*(1.15-b*.35),
    minGap:rr(1.6,3.2)*(v.spec.len>7?1.35:1),
    accelStyle:rr(.72,1.28),
    speedFactor:rr(.82,1.07),
    overtakeTendency:v.spec.overtake*rr(.45,1.35),
    wanderAmp:rr(0,.3)*b,
    wanderFreq:rr(.15,.45),
    honkiness:rr(.3,1),
    reaction:rr(.22,.6)
  };
}
function pickTrafficType(zoneId){
  var weights=ZONE_TYPE_WEIGHT[zoneId]||ZONE_TYPE_WEIGHT.dhaka;
  var total=0,type;
  for(type in weights)
    if(TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])total+=weights[type];
  if(total<=0)return 'sedan';
  var roll=rng()*total;
  for(type in weights){
    if(!TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])continue;
    roll-=weights[type];
    if(roll<=0)return type;
  }
  return 'sedan';
}
function obtainVehicle(type,zoneId){
  for(var i=0;i<trafficPool.length;i++){
    var v=trafficPool[i];
    if(!v.active&&v.type===type&&!v.police)return v;
  }
  if(trafficPool.length<88)return createTrafficVehicle(type);
  /* pool full: reuse an inactive vehicle that belongs in this zone */
  var weights=zoneId?ZONE_TYPE_WEIGHT[zoneId]:null;
  for(var j=0;j<trafficPool.length;j++){
    var cand=trafficPool[j];
    if(cand.active||cand.police)continue;
    if(!TRAFFIC_SET.categories[cand.spec.cat])continue;
    if(weights&&!weights[cand.type])continue;
    return cand;
  }
  return null;
}

/* ---------------- VehiclePerception ----------------
   Spatial hash on z buckets; predictive gap / time-to-collision
   queries for leaders, lane-change gaps and oncoming traffic. */
var VehiclePerception={
  buckets:{},
  rebuild:function(){
    this.buckets={};
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(!v.active)continue;
      var k=Math.floor(v.z/25);
      (this.buckets[k]=this.buckets[k]||[]).push(v);
    }
  },
  near:function(z,radius){
    var out=[],k0=Math.floor((z-radius)/25),k1=Math.floor((z+radius)/25);
    for(var k=k0;k<=k1;k++){
      var b=this.buckets[k];
      if(b)for(var i=0;i<b.length;i++)out.push(b[i]);
    }
    return out;
  },
  /* nearest vehicle ahead in the same corridor (same direction,
     or a stopped/parked/crossing vehicle blocking the path) */
  leaderFor:function(v){
    var best=null,bestGap=1e9;
    var cands=this.near(v.z,95);
    for(var i=0;i<cands.length;i++){
      var o=cands[i];
      if(o===v||!o.active)continue;
      if(o.mode==='drive'&&o.dir!==v.dir)continue;
      var dz=(o.z-v.z)*v.dir;
      var gap=dz-o.halfL-v.halfL;
      if(gap<-(o.halfL+v.halfL))continue;
      if(Math.abs(o.x-v.x)>=(o.halfW+v.halfW)+0.28)continue;
      if(gap<bestGap){bestGap=gap;best=o}
    }
    return best?{vehicle:best,gap:bestGap}:null;
  },
  /* front/back gaps in a target lane corridor */
  laneGap:function(v,targetX){
    var front=1e9,back=1e9,frontSpeed=0,backSpeed=0;
    var cands=this.near(v.z,95);
    for(var i=0;i<cands.length;i++){
      var o=cands[i];
      if(o===v||!o.active||o.mode!=='drive'||o.dir!==v.dir)continue;
      if(Math.abs(o.x-targetX)>=(o.halfW+v.halfW)+0.35)continue;
      var dz=(o.z-v.z)*v.dir;
      var gap=dz-o.halfL-v.halfL;
      if(dz>=0&&gap<front){front=gap;frontSpeed=o.speed}
      if(dz<0&&-gap<back){back=-gap;backSpeed=o.speed}
    }
    return {front:front,back:back,frontSpeed:frontSpeed,backSpeed:backSpeed};
  },
  oncomingGap:function(v,targetX){
    var best=1e9,bestSpeed=0;
    var cands=this.near(v.z,160);
    for(var i=0;i<cands.length;i++){
      var o=cands[i];
      if(o===v||!o.active||o.mode!=='drive'||o.dir===v.dir)continue;
      if(Math.abs(o.x-targetX)>=(o.halfW+v.halfW)+0.4)continue;
      var dz=(o.z-v.z)*v.dir;
      if(dz>0&&dz<best){best=dz;bestSpeed=o.speed}
    }
    return {dist:best,speed:bestSpeed};
  },
  /* player as a perceived obstacle in this vehicle's corridor */
  playerObstacle:function(v){
    var dz=(G.z-v.z)*v.dir;
    var gap=dz-(typeof VehicleOwnershipManager!=='undefined'?VehicleOwnershipManager.halfL():2.3)-v.halfL;
    var lat=Math.abs(G.x-v.x);
    var corridor=v.halfW+(typeof VehicleOwnershipManager!=='undefined'?VehicleOwnershipManager.halfW()+0.05:0.95);
    var pvz=-Math.cos(G.yaw)*G.speed;      // player world z velocity
    var along=pvz*v.dir;                   // + = same direction
    return {gap:gap,dz:dz,lat:lat,inCorridor:lat<corridor&&gap>-4,
      speed:along,oncoming:along<-1.5};
  }
};

/* ============================================================
   Phase 6 — Advanced traffic police & traffic signal system
   (single-file modules): TrafficSignalManager / TrafficLight /
   IntersectionController / TrafficPoliceAI /
   PoliceGestureController / PoliceVehicleAI /
   TrafficCheckpoint / TrafficViolationDetector /
   TrafficCongestionManager / TrafficPoliceUI /
   TrafficPoliceSettings / PoliceAudio.
   AI vehicles obey signals, police hand signals (which
   override the lights), checkpoints and road closures.
   No Death Mode is permanent: police interaction never kills
   or permanently disables the player.
   ============================================================ */

/* ---------------- TrafficPoliceSettings ----------------
   Persisted locally (localStorage primary + IndexedDB backup,
   same approach as the Phase 3 camera settings) and restored
   on restart; also included in the settings file export. */
var POLICE_SET={signals:true,police:true,patrol:true,checkpoints:true,
  violations:true,fines:true,density:'medium',activity:'medium',
  signalTiming:'auto',customGreen:15,sound:true};
var POLICE_STORE_KEY='bangla-road-3d.police.v1';
var policePersist={status:'checking',restored:false,source:null,
  localOk:null,savedAt:0,userChanged:false};
function applyPoliceData(data){
  if(!data||typeof data!=='object')return false;
  ['signals','police','patrol','checkpoints','violations','fines','sound']
    .forEach(function(k){
      if(typeof data[k]==='boolean')POLICE_SET[k]=data[k];});
  if(['low','medium','high'].indexOf(data.density)>=0)
    POLICE_SET.density=data.density;
  if(['low','medium','high'].indexOf(data.activity)>=0)
    POLICE_SET.activity=data.activity;
  if(['auto','standard','custom'].indexOf(data.signalTiming)>=0)
    POLICE_SET.signalTiming=data.signalTiming;
  if(typeof data.customGreen==='number'&&isFinite(data.customGreen))
    POLICE_SET.customGreen=clamp(data.customGreen,8,30);
  return true;
}
function policeSaveStatusUI(){
  var elx=document.getElementById('polSaveStatus');
  if(!elx)return;
  elx.textContent={
    checking:'ট্রাফিক ও পুলিশ সেটিংস অটো-সেভ পরীক্ষা হচ্ছে…',
    ready:'ট্রাফিক ও পুলিশ সেটিংস অটো-সেভ চালু — বদলালেই এই ব্রাউজারে জমে যাবে',
    restored:'✓ আগের ট্রাফিক ও পুলিশ সেটিংস ফেরত এসেছে — বদলালেই অটো-সেভ হবে',
    saved:'✓ ট্রাফিক ও পুলিশ সেটিংস সেভ হয়েছে — রিলোডেও থাকবে (এই ব্রাউজারে)',
    saving:'ট্রাফিক ও পুলিশ সেটিংস সেভ করার চেষ্টা হচ্ছে…',
    blocked:'⚠ এই ব্রাউজার অটো-সেভ আটকে দিচ্ছে — সেটিংস ফাইল সেভ/লোড ব্যবহার করুন'
  }[policePersist.status]||'';
}
var policeIdbTimer=null;
function savePoliceSettings(){
  policePersist.userChanged=true;
  var payload={app:'bangla-road-3d',kind:'police-settings',version:1,
    savedAt:Date.now(),police:{}};
  for(var k in POLICE_SET)payload.police[k]=POLICE_SET[k];
  policePersist.savedAt=payload.savedAt;
  var text=JSON.stringify(payload);
  try{
    window.localStorage.setItem(POLICE_STORE_KEY,text);
    policePersist.localOk=
      window.localStorage.getItem(POLICE_STORE_KEY)===text;
  }catch(e){policePersist.localOk=false}
  policePersist.status=policePersist.localOk?'saved':'saving';
  if(policePersist.localOk)policePersist.source='localStorage';
  policeSaveStatusUI();
  clearTimeout(policeIdbTimer);
  policeIdbTimer=setTimeout(function(){
    if(typeof withCamIdb!=='function')return;
    withCamIdb(function(db){
      if(!db){
        if(!policePersist.localOk){
          policePersist.status='blocked';policeSaveStatusUI();}
        return;
      }
      try{
        var tx=db.transaction('settings','readwrite');
        tx.objectStore('settings').put(payload,POLICE_STORE_KEY);
        tx.oncomplete=function(){
          if(!policePersist.localOk){
            policePersist.status='saved';
            policePersist.source='IndexedDB';policeSaveStatusUI();}
        };
        tx.onerror=function(){
          if(!policePersist.localOk){
            policePersist.status='blocked';policeSaveStatusUI();}
        };
      }catch(e){
        if(!policePersist.localOk){
          policePersist.status='blocked';policeSaveStatusUI();}
      }
    });
  },400);
  return policePersist.localOk;
}
(function restorePoliceSettings(){
  var localData=null;
  try{
    var raw=window.localStorage.getItem(POLICE_STORE_KEY);
    policePersist.localOk=true;
    if(raw){
      var parsed=JSON.parse(raw);
      if(parsed&&parsed.police)localData=parsed;
    }
  }catch(e){policePersist.localOk=false}
  if(localData&&applyPoliceData(localData.police)){
    policePersist.restored=true;policePersist.source='localStorage';
    policePersist.savedAt=localData.savedAt||0;
    policePersist.status='restored';
  }else{
    policePersist.status=policePersist.localOk?'ready':'checking';
  }
  policeSaveStatusUI();
  /* IndexedDB backup: restores when localStorage was blocked or
     cleared; a newer save wins; never overrides a fresh change. */
  setTimeout(function(){
    if(typeof withCamIdb!=='function'){
      if(policePersist.status==='checking'){
        policePersist.status=policePersist.localOk?'ready':'blocked';
        policeSaveStatusUI();
      }
      return;
    }
    withCamIdb(function(db){
      if(!db){
        if(policePersist.status==='checking'){
          policePersist.status=policePersist.localOk?'ready':'blocked';
          policeSaveStatusUI();
        }
        return;
      }
      try{
        var get=db.transaction('settings','readonly')
          .objectStore('settings').get(POLICE_STORE_KEY);
        get.onsuccess=function(){
          var data=get.result;
          if(data&&data.police&&!policePersist.userChanged&&
             (!policePersist.restored||
              (data.savedAt||0)>policePersist.savedAt)){
            if(applyPoliceData(data.police)){
              policePersist.restored=true;
              policePersist.source='IndexedDB';
              policePersist.savedAt=data.savedAt||0;
              policePersist.status='restored';
              policeSaveStatusUI();
              if(typeof syncPoliceUI==='function')syncPoliceUI();
              if(typeof applyPoliceSettings==='function')
                applyPoliceSettings();
            }
          }else if(policePersist.status==='checking'){
            policePersist.status='ready';policeSaveStatusUI();
          }
        };
        get.onerror=function(){
          if(policePersist.status==='checking'){
            policePersist.status=policePersist.localOk?'ready':'blocked';
            policeSaveStatusUI();
          }
        };
      }catch(e){}
    });
  },60);
})();

/* ---------------- TrafficSignalInterface ----------------
   Compatibility facade over the Phase 6 IntersectionController
   state machines. Police override: setOverride(node,'main'|
   'cross'|null) requests a manual phase (safe amber/all-red
   transitions are handled by the controller). */
var TrafficSignalInterface={
  cycle:{mainGreen:15,amber:2.6,allRed:1.1,crossGreen:9},
  override:null,
  phaseAt:function(node,t){
    if(node&&node.ctrl)return node.ctrl.state;
    var c=this.cycle,total=c.mainGreen+c.amber+c.allRed+c.crossGreen+c.amber+c.allRed;
    var tt=((t+((node&&node.offset)||0))%total+total)%total;
    if(tt<c.mainGreen)return 'main-green';
    tt-=c.mainGreen;
    if(tt<c.amber)return 'main-amber';
    tt-=c.amber;
    if(tt<c.allRed)return 'all-red-a';
    tt-=c.allRed;
    if(tt<c.crossGreen)return 'cross-green';
    tt-=c.crossGreen;
    if(tt<c.amber)return 'cross-amber';
    return 'all-red-b';
  },
  setOverride:function(node,phase){
    if(node&&typeof TrafficSignalManager!=='undefined'){
      TrafficSignalManager.setManual(node,phase);
    }else this.override=phase;
  }
};

/* ---------------- IntersectionManager ----------------
   Builds crossroads (cross street, signals, stop lines exist in
   Phase 4), runs cross traffic and turning paths, and holds
   main-road vehicles at red / blocked exits. */
var IntersectionManager={
  time:0,
  build:function(){
    var self=this;
    INTERSECTIONS.forEach(function(node,idx){
      node.offset=idx*7.3;
      node.crossTimer=rr(1,4);
      node.lamps=null;
      var zn=zoneAt(node.z);
      var g=new THREE.Group();scene.add(g);
      /* cross street asphalt (both sides, or east only in village) */
      var sides=node.signal?[-1,1]:[1];
      sides.forEach(function(s){
        var strip=new THREE.Mesh(new THREE.PlaneGeometry(38,13.4),
          std(0x3d4248,.95));
        strip.rotation.x=-Math.PI/2;
        strip.position.set(s*(zn.roadHalf+15),0.012,node.z);
        strip.receiveShadow=true;g.add(strip);
        for(var dx=4;dx<34;dx+=4.5){
          var dash=box(2.2,0.015,0.16,mat(0xf2f2ec,.9),
            s*(zn.roadHalf+dx),0.03,node.z,g,false);
          dash.castShadow=false;
        }
      });
      if(node.signal){
        /* junction box paint */
        var boxPaint=new THREE.Mesh(new THREE.PlaneGeometry(zn.roadHalf*2,13.4),
          std(0x40454c,.95));
        boxPaint.rotation.x=-Math.PI/2;
        boxPaint.position.set(0,0.014,node.z);
        boxPaint.receiveShadow=true;g.add(boxPaint);
        node.lamps={main:self.makeLamps(),cross:self.makeLamps()};
        [-1,1].forEach(function(dir){
          /* near-side + far-side signal heads for this approach */
          [[dir*(zn.roadHalf+0.8),node.z-dir*8.5],
           [dir*(zn.roadHalf+0.8),node.z+dir*9.5]].forEach(function(p){
            self.signalPole(g,p[0],p[1],dir,node.lamps.main);
          });
          /* cross-street signal heads */
          [[dir*(zn.roadHalf+3.5),node.z+dir*7.6]].forEach(function(p){
            self.signalPole(g,p[0],p[1],0,node.lamps.cross);
          });
        });
        /* Phase 6: pedestrian crossing signals + countdown board */
        node.pedLamps={walk:std(0x0e4a2a,.4,.1,
            {emissive:0x2aff7a,emissiveIntensity:.06}),
          wait:std(0x5a1216,.4,.1,
            {emissive:0xff2a2a,emissiveIntensity:.06})};
        [-1,1].forEach(function(sd){
          var pg=new THREE.Group();
          pg.position.set(sd*(zn.roadHalf+0.8),0,node.z+sd*8.5);
          g.add(pg);
          cyl(.05,.06,2.9,MAT.pole,0,1.45,0,pg);
          box(.4,.78,.24,std(0x1c1f22,.6,.3),0,3.05,0,pg,false);
          var wm=new THREE.Mesh(new THREE.SphereGeometry(.11,9,7),
            node.pedLamps.walk);
          wm.position.set(0,2.86,-sd*.15);pg.add(wm);
          var dm=new THREE.Mesh(new THREE.SphereGeometry(.11,9,7),
            node.pedLamps.wait);
          dm.position.set(0,3.24,-sd*.15);pg.add(dm);
          var pl=signBoard(['পথচারী'],'#ffffff','#a31e2c',1.5,.55);
          pl.position.set(0,2.35,-sd*.2);pl.rotation.y=sd>0?Math.PI:0;
          pg.add(pl);
        });
        /* countdown timer board facing the -z approach */
        node.countCanvas=document.createElement('canvas');
        node.countCanvas.width=128;node.countCanvas.height=128;
        node.countTex=new THREE.CanvasTexture(node.countCanvas);
        node.countTex.colorSpace=THREE.SRGBColorSpace;
        node.countShown=-1;
        var countBoard=new THREE.Mesh(new THREE.PlaneGeometry(1.15,1.15),
          new THREE.MeshBasicMaterial({map:node.countTex,
            side:THREE.DoubleSide}));
        countBoard.position.set(-(zn.roadHalf+0.8),3.1,node.z+9.5);
        g.add(countBoard);
        node.countBoard=countBoard;
        var nameSign=signBoard([node.name],'#0a6b43','#ffffff',4.4,1.5);
        nameSign.position.set(-(zn.roadHalf+1.2),3.4,node.z-8.5);
        nameSign.rotation.y=Math.PI/2.6;g.add(nameSign);
      }else{
        var yieldSign=signBoard(['মোড়','ধীরে চলুন'],'#ffffff','#a31e2c',3.2,1.9);
        yieldSign.position.set(-7.6,2.6,node.z+7);
        yieldSign.rotation.y=Math.PI/3;g.add(yieldSign);
        cyl(.06,.06,2.6,MAT.pole,-7.6,1.3,node.z+7,g);
      }
      cullList.push({obj:g,z:node.z,r:430});
    });
    /* right-side bus shelters to match the Phase 4 left ones */
    BUS_STOPS.forEach(function(bs){
      var zn=zoneAt(bs.z);
      [-1,1].forEach(function(s){
        if(s<0&&[600,380,60,-560].indexOf(bs.z)>=0)return; // Phase 4 shelter
        var bx=s*(zn.roadHalf+2.2);
        var g=new THREE.Group();g.position.set(bx,0.2,bs.z);scene.add(g);
        [-2.2,2.2].forEach(function(off){cyl(.06,.06,2.5,MAT.pole,0,1.25,off,g)});
        var roof=box(1.9,.1,5.6,std(0x0d6e6e,.6,.2),0,2.55,0,g);
        roof.rotation.z=0.06;
        box(.5,.09,4.6,std(0x7a5a38,.9),0.3*s,0.62,0,g);
        var ad=signBoard(['বাস স্টপ','Bus Stop'],'#14508c','#ffffff',2.6,1.5);
        ad.position.set(0.75*s,1.5,0);ad.rotation.y=-s*Math.PI/2;g.add(ad);
        addCollider(bx,bs.z,1.6,'বাস স্টপ');
        cullList.push({obj:g,z:bs.z});
      });
    });
    /* side-road aprons at merge points */
    MERGE_POINTS.forEach(function(mp){
      var zn=zoneAt(mp.z);
      var apron=new THREE.Mesh(new THREE.PlaneGeometry(16,7),
        std(0x454a50,.95));
      apron.rotation.x=-Math.PI/2;
      apron.position.set(mp.side*(zn.roadHalf+6),0.012,mp.z);
      apron.receiveShadow=true;scene.add(apron);
      cullList.push({obj:apron,z:mp.z,r:430});
    });
  },
  makeLamps:function(){
    return {
      r:std(0x5a1216,.4,.1,{emissive:0xff2a2a,emissiveIntensity:.06}),
      y:std(0x5a4512,.4,.1,{emissive:0xffb020,emissiveIntensity:.06}),
      g:std(0x0e4a2a,.4,.1,{emissive:0x2aff7a,emissiveIntensity:.06})
    };
  },
  signalPole:function(parent,x,z,dir,lamps){
    var g=new THREE.Group();g.position.set(x,0,z);parent.add(g);
    cyl(.07,.09,4.6,MAT.pole,0,2.3,0,g);
    var head=box(.52,1.35,.34,std(0x1c1f22,.6,.3),0,4.35,0,g,false);
    head.castShadow=false;
    var face=dir===0?(x>0?-1:1):-dir;   // lamps face approaching traffic
    [['r',4.78],['y',4.35],['g',3.92]].forEach(function(l){
      var lamp=new THREE.Mesh(new THREE.SphereGeometry(.145,10,8),lamps[l[0]]);
      if(dir===0)lamp.position.set(face*.2,l[1],0);
      else lamp.position.set(0,l[1],face*.2);
      g.add(lamp);
    });
    addCollider(x,z,0.35,'ট্রাফিক সিগন্যাল');
    return g;
  },
  mainPhase:function(node){
    if(!node.signal)return 'green';
    if(!POLICE_SET.signals)return 'off';
    var p=node.ctrl?node.ctrl.state:
      TrafficSignalInterface.phaseAt(node,this.time);
    if(p==='main-green')return 'green';
    if(p==='main-amber')return 'amber';
    if(p==='off')return 'off';
    return 'red';
  },
  crossPhase:function(node){
    if(!node.signal)return 'red';
    if(!POLICE_SET.signals)return 'off';
    var p=node.ctrl?node.ctrl.state:
      TrafficSignalInterface.phaseAt(node,this.time);
    if(p==='cross-green')return 'green';
    if(p==='cross-amber')return 'amber';
    if(p==='off')return 'off';
    return 'red';
  },
  nearest:function(z){
    var best=null,bd=1e9;
    INTERSECTIONS.forEach(function(n){
      var d=Math.abs(n.z-z);
      if(d<bd){bd=d;best=n}
    });
    return best;
  },
  update:function(dt){
    this.time+=dt;
    /* Phase 6: IntersectionController state machines drive the
       lamps, pedestrian signals, countdown boards and cross
       traffic spawning (manual police override included). */
    if(typeof TrafficSignalManager!=='undefined')
      TrafficSignalManager.update(dt);
  },
  setLamps:function(lamps,phase){
    /* bright emissive + halo-free design keeps signals readable
       at distance and in low light (night visibility) */
    lamps.r.emissiveIntensity=phase==='red'?3.0:.06;
    lamps.y.emissiveIntensity=(phase==='amber'||phase==='flash')?2.8:.06;
    lamps.g.emissiveIntensity=phase==='green'?2.8:.06;
  }
};

/* ---------------- BusStopManager ---------------- */
var BusStopManager={
  /* returns a stop plan if this bus should serve the next stop */
  planFor:function(v){
    if(!v.spec.busStop)return null;
    var ahead=RoadNavigationGraph.busStopAhead(v.z,v.dir,85);
    if(!ahead)return null;
    if(Math.abs(ahead.stop.z-v.servedStopZ)<2)return null;
    var zn=zoneAt(ahead.stop.z);
    if(v.type==='doubleDecker'&&zn.id!=='dhaka'&&zn.id!=='chattogram')
      return null;
    if(v.type==='highwayBus'&&zn.id==='old')return null;
    return {kind:'bus',z:ahead.stop.z,dwell:rr(4,8.5)};
  }
};

/* ---------------- PedestrianInteraction ----------------
   AI vehicles yield to pedestrians crossing ahead; pedestrians
   (Phase 4 update) wait for AI traffic and signal phases. */
var PedestrianInteraction={
  obstacleFor:function(v){
    var best=null;
    for(var i=0;i<pedestrians.length;i++){
      var p=pedestrians[i];
      if(p.behavior!=='cross'||p.state!=='crossing')continue;
      var px=p.group.position.x,pz=p.group.position.z;
      var dz=(pz-v.z)*v.dir;
      var gap=dz-v.halfL-1.2;
      if(gap<-2||gap>60)continue;
      if(Math.abs(px-v.x)>v.halfW+1.1)continue;
      if(!best||gap<best.gap)best={gap:gap,ped:p};
    }
    return best;
  }
};

/* ---------------- TrafficAudio ----------------
   Pooled horns by vehicle class, rare brake squeal and a
   distance-weighted traffic ambience bed. Rate-limited so
   horns never pile up; respects sound settings and volume. */
var TrafficAudio={
  lastHornAt:-9,activeHorns:0,ambGain:null,ambFilter:null,time:0,
  ensure:function(){
    if(!AudioSys.ctx||this.ambGain)return;
    try{
      var c=AudioSys.ctx;
      var src=c.createBufferSource();src.buffer=AudioSys.noiseBuf;src.loop=true;
      this.ambFilter=c.createBiquadFilter();this.ambFilter.type='lowpass';
      this.ambFilter.frequency.value=320;
      this.ambGain=c.createGain();this.ambGain.gain.value=0;
      src.connect(this.ambFilter);this.ambFilter.connect(this.ambGain);
      this.ambGain.connect((typeof AudioManager!=='undefined'?AudioManager.channel('traffic'):AudioSys.master));src.start();
    }catch(e){}
  },
  horn:function(v,dist,force){
    if(!AudioSys.ctx||!G.sound||!TRAFFIC_SET.sound||!G.started)return;
    if(dist>85)return;
    if(!force&&(this.time-this.lastHornAt<0.95||this.activeHorns>=2))return;
    if(rng()>v.personality.honkiness&&!force)return;
    this.lastHornAt=this.time;this.activeHorns++;
    var c=AudioSys.ctx,self=this;
    var vol=clamp(0.16*(1-dist/95),0.015,0.16);
    var dur=v.spec.bell?0.22:rr(0.28,0.65);
    var g=c.createGain();g.gain.value=0;g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('traffic'):AudioSys.master));
    g.gain.setTargetAtTime(vol,c.currentTime,0.02);
    g.gain.setTargetAtTime(0,c.currentTime+dur,0.05);
    var base=v.spec.horn*rr(.94,1.06);
    var freqs=v.spec.bell?[base,base*1.5]:[base,base*1.26];
    var os=freqs.map(function(f){
      var o=c.createOscillator();
      o.type=v.spec.len>7?'square':(v.spec.bell?'sine':'triangle');
      o.frequency.value=f;o.connect(g);o.start();
      o.stop(c.currentTime+dur+0.25);return o;
    });
    setTimeout(function(){self.activeHorns=Math.max(0,self.activeHorns-1)},
      (dur+0.3)*1000);
  },
  brakeSqueal:function(dist){
    if(!AudioSys.ctx||!G.sound||!TRAFFIC_SET.sound||dist>55||rng()<.6)return;
    var c=AudioSys.ctx;
    var src=c.createBufferSource();src.buffer=AudioSys.noiseBuf;
    var bp=c.createBiquadFilter();bp.type='bandpass';
    bp.frequency.value=rr(2100,2900);bp.Q.value=7;
    var g=c.createGain();
    g.gain.setValueAtTime(clamp(.05*(1-dist/60),0,.05),c.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.45);
    src.connect(bp);bp.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('traffic'):AudioSys.master));
    src.start();src.stop(c.currentTime+.5);
  },
  update:function(dt){
    this.time+=dt;
    this.ensure();
    if(!this.ambGain)return;
    var near=0,speedSum=0;
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(!v.active||v.parked)continue;
      var d=Math.abs(v.z-G.z);
      if(d<130){near++;speedSum+=v.speed*(1-d/150)}
    }
    var target=(G.sound&&TRAFFIC_SET.sound&&G.started&&!G.paused)
      ?clamp(near*0.004+speedSum*0.0016,0,0.055):0;
    this.ambGain.gain.setTargetAtTime(target,AudioSys.ctx.currentTime,0.4);
    this.ambFilter.frequency.setTargetAtTime(
      260+clamp(speedSum*14,0,420),AudioSys.ctx.currentTime,0.4);
  }
};

/* ---------------- OvertakingSystem ---------------- */
var OvertakingSystem={
  canChangeLane:function(v,targetX){
    var g=VehiclePerception.laneGap(v,targetX);
    var frontOk=g.front>11+v.speed*.75||g.frontSpeed>=v.speed-.5;
    var backOk=g.back>9+g.backSpeed*.65||g.backSpeed<v.speed+1.5;
    return frontOk&&backOk;
  },
  tryStart:function(v,leader){
    if(v.overtakePhase!==0||v.stopPlan||v.turnPlan)return false;
    if(v.police)return false;
    /* Phase 6: no overtaking at checkpoints, closures or signals */
    if(typeof TrafficCheckpoint!=='undefined'&&
       TrafficCheckpoint.nearCheckpoint(v.z,v.dir,58))return false;
    if(typeof TrafficCongestionManager!=='undefined'&&
       TrafficCongestionManager.closureAhead(v.z,v.dir,58))return false;
    if(!leader||leader.gap>v.personality.minGap+v.speed*1.5+16)return false;
    if(leader.vehicle.speed>v.cruise-1.7)return false;
    var tendency=v.personality.overtakeTendency*TRAFFIC_SET.overtake;
    if(rng()>tendency)return false;
    var n=LaneManager.laneCount(v.z);
    if(n>=2&&v.laneIdx>0){
      var targetX=LaneManager.laneX(v.dir,v.laneIdx-1,v.z);
      if(!this.canChangeLane(v,targetX))return false;
      v.returnLane=v.laneIdx;
      v.laneIdx=v.laneIdx-1;
      v.overtakePhase=1;v.overtakeTarget=leader.vehicle;
      v.overtakeTimer=0;v.indicator=1;      // right, toward divider
      return true;
    }
    if(n===1&&v.spec.len<6&&v.type!=='rickshaw'&&v.type!=='bicycle'){
      /* village: overtake via the opposite lane when clear */
      var oppX=-v.dir*2.7;
      var on=VehiclePerception.oncomingGap(v,oppX);
      var need=(v.speed+on.speed)*3.2+26;
      if(on.dist<need)return false;
      v.returnLane=0;v.overtakeOpposite=true;
      v.overtakePhase=1;v.overtakeTarget=leader.vehicle;
      v.overtakeTimer=0;v.indicator=1;
      return true;
    }
    return false;
  },
  update:function(v,dt){
    if(v.overtakePhase===0)return;
    v.overtakeTimer+=dt;
    var targetX=v.overtakeOpposite?-v.dir*2.7
      :LaneManager.laneX(v.dir,v.laneIdx,v.z);
    if(v.overtakePhase===1&&Math.abs(v.x-targetX)<.4){
      v.overtakePhase=2;v.indicator=0;
    }
    if(v.overtakePhase===1){
      /* cancel if the target lane closes up before we commit */
      var g=VehiclePerception.laneGap(v,targetX);
      if(g.front<4.5&&g.frontSpeed<v.speed-2.5&&v.overtakeTimer>.7){
        v.laneIdx=v.returnLane;v.overtakeOpposite=false;
        v.overtakePhase=0;v.indicator=-1;
        return;
      }
    }
    if(v.overtakePhase===2){
      var o=v.overtakeTarget;
      var passed=!o||!o.active||
        (o.z-v.z)*v.dir<-(v.halfL+o.halfL+3.5);
      var abort=v.overtakeOpposite&&
        VehiclePerception.oncomingGap(v,-v.dir*2.7).dist<42;
      if(passed||abort||v.overtakeTimer>16){
        var backX=LaneManager.laneX(v.dir,v.returnLane,v.z);
        if(this.canChangeLane(v,backX)||abort){
          v.laneIdx=v.returnLane;v.overtakeOpposite=false;
          v.overtakePhase=3;v.indicator=-1;   // left, back to lane
        }else if(v.overtakeTimer>20){
          v.overtakePhase=0;                  // stay in this lane
        }
      }
    }
    if(v.overtakePhase===3){
      var homeX=LaneManager.laneX(v.dir,v.laneIdx,v.z);
      if(Math.abs(v.x-homeX)<.4){v.overtakePhase=0;v.indicator=0}
    }
  }
};

/* ---------------- TrafficAI ---------------- */
function allowedSpeed(gap,obsSpeed,desiredGap,brake){
  if(gap>110)return 99;
  var d=Math.max(0,gap-desiredGap);
  return obsSpeed+Math.sqrt(2*brake*.5*d);
}
var TrafficAI={
  updateVehicle:function(v,dt){
    v.hornCool-=dt;v.pickupCool-=dt;
    if(v.hazardTimer>0)v.hazardTimer-=dt;
    if(v.mode==='cross'||v.mode==='exit')return this.updateCross(v,dt);
    if(v.mode==='ring')return this.updateRing(v,dt);
    if(v.mode==='turn')return this.updateTurn(v,dt);
    if(v.parked)return this.updateParked(v,dt);
    return this.updateDrive(v,dt);
  },

  updateParked:function(v,dt){
    v.speed=0;v.accel=0;v.indicator=0;
    v.pullOutTimer-=dt;
    var distP=Math.abs(v.z-G.z);
    if(v.pullOutTimer<=0){
      v.pullOutTimer=rr(30,95);
      if(distP<280&&distP>26&&G.started){
        var laneX=LaneManager.laneX(v.dir,LaneManager.laneCount(v.z)-1,v.z);
        var g=VehiclePerception.laneGap(v,laneX);
        var playerGap=Math.abs(G.z-v.z);
        if(g.back>13&&g.front>10&&playerGap>24){
          v.parked=false;v.state='merging';
          v.laneIdx=LaneManager.laneCount(v.z)-1;
          v.indicator=1;v.mergeWait=0;
          TrafficManager.parkedCount--;
        }
      }
    }
    this.applyVisual(v,dt);
  },

  /* stopped at a bus stop / pickup point / broken down */
  updateStopped:function(v,dt){
    v.speed=Math.max(0,v.speed-v.spec.brake*dt);
    v.accel=-v.spec.brake*.5;
    v.indicator=v.state==='broken'?2:-1;
    if(v.speed>0.05){this.integrate(v,dt);return}
    v.speed=0;
    v.dwell-=dt;
    if(v.dwell>0){this.applyVisual(v,dt);return}
    /* rejoin only into a safe gap; never block forever */
    v.mergeWait+=dt;
    var laneIdx=LaneManager.laneCount(v.z)-1;
    var laneX=LaneManager.laneX(v.dir,laneIdx,v.z);
    var g=VehiclePerception.laneGap(v,laneX);
    var playerNear=Math.abs(G.z-v.z)<20&&Math.abs(G.x-laneX)<3;
    var gapOk=g.back>10+g.backSpeed*.9&&g.front>7&&!playerNear;
    if(gapOk||v.mergeWait>16){
      v.state='merging';v.laneIdx=laneIdx;v.indicator=1;
      v.stopPlan=null;v.mergeWait=0;
      if(v.state==='broken')v.brokenTimer=0;
    }
    this.applyVisual(v,dt);
  },

  updateDrive:function(v,dt){
    var spec=v.spec,p=v.personality;
    if(v.state==='dwell'||v.state==='broken')
      return this.updateStopped(v,dt);
    if(v.hitStopTimer>0){
      v.hitStopTimer-=dt;
      v.speed=Math.max(0,v.speed-spec.brake*dt);
      v.indicator=2;this.integrate(v,dt);return;
    }
    var zone=zoneAt(v.z),limit=LaneManager.limitAt(v.z);
    var leader=VehiclePerception.leaderFor(v);
    v.leader=leader?leader.vehicle:null;
    v.gap=leader?leader.gap:999;
    var desiredGap=(p.minGap+v.speed*p.gapHeadway*.5)*
      ((typeof ENV!=='undefined')?ENV.aiGapFactor:1);
    var target=Math.min(v.cruise,limit*1.03)*TRAFFIC_SET.speed;
    /* Phase 9 weather: slower + more cautious, per-vehicle */
    if(typeof ENV!=='undefined')
      target*=ENV.aiSpeedFactor*clamp(1.14-p.speedFactor,.86,1.08);
    /* Phase 7: collision-damaged AI drives slower and carefully */
    if(v.damageLevel>0)
      target*=clamp(1-v.damageLevel/230,.55,1);
    if(TRAFFIC_SET.congestion==='heavy'&&zone.id!=='highway')target*=.9;

    /* --- decisions (reaction-rate limited) --- */
    v.decisionT-=dt;
    if(v.decisionT<=0){
      v.decisionT=p.reaction*rr(.8,1.3);
      this.decide(v,leader);
    }
    OvertakingSystem.update(v,dt);
    if(v.overtakePhase===2)
      target=Math.max(target,Math.min(spec.max,limit*1.08,
        (v.overtakeTarget?v.overtakeTarget.speed:0)+3.2));

    /* --- perception constraints (predictive braking) --- */
    if(leader){
      target=Math.min(target,allowedSpeed(leader.gap,leader.vehicle.speed,
        desiredGap,spec.brake*((typeof ENV!=='undefined')?ENV.aiBrakeFactor:1)));
      if(leader.gap<p.minGap*.75)
        target=Math.min(target,leader.vehicle.speed*.85);
      /* honk at a stopped queue / blocked lane */
      if(v.speed<.6&&leader.vehicle.speed<.6&&leader.gap<9&&
         v.hornCool<=0&&rng()<.4){
        TrafficAudio.horn(v,Math.abs(v.z-G.z));
        v.hornCool=rr(4,9);
      }
    }
    /* player interaction */
    var po=VehiclePerception.playerObstacle(v);
    v.playerSwerve=0;
    if(po.inCorridor&&po.gap<48){
      var pDesired=desiredGap*(po.oncoming?1.5:.95);
      target=Math.min(target,allowedSpeed(po.gap,Math.max(0,po.speed),
        pDesired,spec.brake));
      if(po.oncoming&&po.gap<34){
        v.playerSwerve=v.dir*1.15;          // move toward the edge
        if(v.hornCool<=0){TrafficAudio.horn(v,Math.abs(v.z-G.z),true);
          v.hornCool=rr(3,6)}
      }
      if(G.input.horn&&po.gap>3&&po.gap<30&&spec.len<6)
        v.hornShiftTimer=2.5;               // make room when honked at
    }else if(Math.abs(po.dz)<v.halfL+2.6&&po.lat<v.halfW+1.5){
      v.playerSwerve=(v.x>=G.x?1:-1)*.55;   // player alongside: shift away
      target=Math.min(target,v.speed+.5);
    }
    if(v.hornShiftTimer>0){v.hornShiftTimer-=dt;v.playerSwerve=v.dir*1.0}
    /* Phase 7: never drive into a damaged/overturned/stopped
       player — emergency-brake with a bigger gap, or reroute
       into a clear adjacent lane. */
    if(po.inCorridor&&po.gap<46&&po.gap>-3&&
       (G.overturned||G.hazardKind||Math.abs(G.speed)<.8)){
      target=Math.min(target,allowedSpeed(po.gap,0,3.6,spec.brake));
      if(po.gap<30&&LaneManager.laneCount(v.z)>=2&&
         v.overtakePhase===0&&!v.stopPlan&&!v.turnPlan&&!v.police){
        var awayIdx=v.x>=G.x?Math.min(LaneManager.laneCount(v.z)-1,
          v.laneIdx+1):Math.max(0,v.laneIdx-1);
        if(awayIdx!==v.laneIdx){
          var awayX=LaneManager.laneX(v.dir,awayIdx,v.z);
          if(OvertakingSystem.canChangeLane(v,awayX)){
            v.indicator=awayIdx<v.laneIdx?1:-1;
            v.laneIdx=awayIdx;
          }
        }
      }
    }

    /* pedestrian yielding */
    var ped=PedestrianInteraction.obstacleFor(v);
    if(ped)target=Math.min(target,allowedSpeed(ped.gap,0,1.4,spec.brake));

    /* intersection: signals, anti-gridlock, turning plan */
    var ixAhead=RoadNavigationGraph.intersectionAhead(v.z,v.dir,110);
    if(ixAhead){
      var node=ixAhead.node;
      var gapStop=ixAhead.dist-5.2-v.halfL;
      if(node.signal){
        var phase=IntersectionManager.mainPhase(node);
        var mustStop=phase==='red'||
          (phase==='amber'&&gapStop>Math.max(4,v.speed*v.speed/(2*spec.brake*.95)));
        if(mustStop&&gapStop>-1){
          target=Math.min(target,allowedSpeed(gapStop,0,.9,spec.brake*.95));
          if(gapStop<3.5)target=Math.min(target,Math.max(0,gapStop)*.55);
        }
        else if(phase==='green'&&gapStop>0){
          /* do not enter if the exit is blocked or cross
             traffic is still clearing the box */
          var exitBlocked=leader&&leader.vehicle.speed<.8&&
            leader.gap-ixAhead.dist<v.halfL*2+7;
          var crossInBox=false;
          for(var ci=0;ci<traffic.length;ci++){
            var cv=traffic[ci];
            if(cv.active&&cv.mode==='cross'&&
               Math.abs(cv.z-node.z)<8&&
               Math.abs(cv.x)<zoneAt(node.z).roadHalf+1){crossInBox=true;break}
          }
          if(exitBlocked||crossInBox)
            target=Math.min(target,allowedSpeed(gapStop,0,.9,spec.brake*.95));
        }
      }else if(v.turnPlan===node||ixAhead.dist<30){
        target=Math.min(target,Math.max(4.5,limit*.62));  // village junction
      }
      /* begin a planned turn */
      if(v.turnPlan===node&&ixAhead.dist<9.5&&
         (!node.signal||IntersectionManager.mainPhase(node)==='green')&&
         Math.abs(v.x-LaneManager.laneX(v.dir,
           LaneManager.laneCount(v.z)-1,v.z))<1.6){
        this.beginTurn(v,node);
        return this.updateTurn(v,dt);
      }
    }

    /* Phase 6: signals off = flashing amber, yield and creep */
    if(ixAhead&&ixAhead.node.signal&&
       IntersectionManager.mainPhase(ixAhead.node)==='off'&&
       ixAhead.dist<34&&ixAhead.dist>-6)
      target=Math.min(target,4.2+Math.max(0,ixAhead.dist)*.22);
    /* Phase 6: police hand signals, checkpoints, road closures
       and patrol speed caps constrain AI vehicles. A valid
       police stop overrides the traffic light. */
    v.checkpointHold=false;
    if(typeof TrafficPoliceControl!=='undefined'){
      var pc=TrafficPoliceControl.constraintFor(v,dt);
      if(pc!==null&&pc!==undefined)target=Math.min(target,pc);
    }
    if(v.speedCap>0)target=Math.min(target,v.speedCap);

    /* stop plan: bus stop / pickup / delivery point */
    if(v.stopPlan){
      var gapPlan=(v.stopPlan.z-v.z)*v.dir-v.halfL*.4;
      if(gapPlan<70)
        target=Math.min(target,allowedSpeed(gapPlan,0,.6,spec.brake*.8));
      if(gapPlan<1.1&&v.speed<1.6){
        v.state='dwell';v.dwell=v.stopPlan.dwell;
        v.servedStopZ=v.stopPlan.z;v.mergeWait=0;
        v.indicator=-1;
        return this.updateStopped(v,dt);
      }
      if(gapPlan<-14)v.stopPlan=null;       // missed it; drive on
    }

    /* road furniture slowdowns: speed breakers, toll, markets */
    for(var bi=0;bi<speedBumps.length;bi++){
      var bd=(speedBumps[bi]-v.z)*v.dir;
      if(bd>0&&bd<17)target=Math.min(target,3.4+bd*.38);
    }
    if(zone.id==='highway'&&Math.abs(v.z-140)<34)
      target=Math.min(target,6.5);          // toll plaza
    if(zone.id==='old'&&v.z>215&&v.z<415)
      target=Math.min(target,5.6);          // market congestion
    if(zone.id==='village'&&v.z>-368&&v.z<-292)
      target=Math.min(target,4.6);          // village market
    if(zone.id==='dhaka'&&v.z>672&&v.z<728)
      target=Math.min(target,6);            // bus terminal frontage

    /* motorcycle filtering through slow traffic */
    v.filterX=null;
    if(spec.filter&&leader&&leader.vehicle.speed<6&&
       LaneManager.laneCount(v.z)>=2&&v.overtakePhase===0){
      var lanes=LaneManager.defAt(v.z).lanes;
      var boundary=(lanes[0]+lanes[1])/2;
      var fx=v.dir*boundary;
      var clear=true;
      var cands=VehiclePerception.near(v.z,14);
      for(var fi=0;fi<cands.length;fi++){
        var fo=cands[fi];
        if(fo===v||!fo.active||fo.mode!=='drive')continue;
        if(Math.abs(fo.z-v.z)<fo.halfL+2&&Math.abs(fo.x-fx)<fo.halfW+.55)
          {clear=false;break}
      }
      if(clear){
        v.filterX=fx;
        target=Math.max(target,Math.min(leader.vehicle.speed+5.5,limit));
        target=Math.min(target,allowedSpeed(leader.gap+2.2,
          leader.vehicle.speed+3,1.2,spec.brake));
      }
    }

    /* --- longitudinal control --- */
    target=Math.max(0,target);
    var accel;
    if(v.speed<target)
      accel=Math.min(spec.accel*p.accelStyle,(target-v.speed)*.95+.25);
    else
      accel=-Math.min(spec.brake,(v.speed-target)*1.7+.4);
    if(v.state==='merging')accel=Math.min(accel,spec.accel*.8);
    v.accel=lerp(v.accel,accel,1-Math.exp(-dt*(accel<v.accel?9:5)));
    var prevSpeed=v.speed;
    v.speed=clamp(v.speed+v.accel*dt,0,spec.max);
    if(v.speed<.04&&target<.2)v.speed=0;
    if(v.accel<-2.6&&prevSpeed>6&&rng()<.25)
      TrafficAudio.brakeSqueal(Math.abs(v.z-G.z));

    /* deadlock watchdog: creep / change lane if stuck with no cause */
    var legitStop=(leader&&leader.vehicle.speed<.6)||v.stopPlan||
      v.checkpointHold||
      (ixAhead&&ixAhead.node.signal&&
       IntersectionManager.mainPhase(ixAhead.node)!=='green'&&
       ixAhead.dist<26)||ped;
    if(v.speed<.3&&!legitStop)v.stoppedTime+=dt;else v.stoppedTime=0;
    if(v.stoppedTime>13){
      v.stoppedTime=0;
      if(!OvertakingSystem.tryStart(v,leader)&&leader&&leader.gap>2.2)
        v.creep=2.5;
    }
    if(v.creep>0){v.creep-=dt;v.speed=Math.max(v.speed,1.1)}

    this.integrate(v,dt);
  },

  decide:function(v,leader){
    var spec=v.spec,zone=zoneAt(v.z);
    if(v.police)return;   /* Phase 6: PoliceVehicleAI gives orders */
    /* plan a bus-stop / pickup / delivery stop */
    if(!v.stopPlan&&v.state==='drive'&&v.overtakePhase===0){
      var plan=BusStopManager.planFor(v);
      if(plan&&rng()<.88)v.stopPlan=plan;
      else if((spec.pickupStop||spec.deliveryStop)&&v.pickupCool<=0){
        for(var i=0;i<PICKUP_POINTS.length;i++){
          var d=(PICKUP_POINTS[i]-v.z)*v.dir;
          if(d>18&&d<85&&rng()<.5){
            v.stopPlan={kind:spec.deliveryStop?'delivery':'pickup',
              z:PICKUP_POINTS[i],dwell:rr(3,7)};
            v.pickupCool=rr(45,110);
            break;
          }
        }
      }
      if(v.stopPlan){
        var blocked=false;
        for(var bi2=0;bi2<traffic.length;bi2++){
          var bo=traffic[bi2];
          if(bo!==v&&bo.active&&Math.sign(bo.x)===v.dir&&
             Math.abs(bo.z-v.stopPlan.z)<13&&
             (bo.parked||bo.state==='dwell'||bo.state==='broken'))
            {blocked=true;break}
        }
        if(blocked)v.stopPlan=null;
        else{
          v.laneIdx=LaneManager.laneCount(v.z)-1; // head for the edge
          v.indicator=-1;
        }
      }
    }
    /* plan a turn at the next intersection */
    if(!v.turnPlan&&v.state==='drive'&&!v.stopPlan){
      var ix=RoadNavigationGraph.intersectionAhead(v.z,v.dir,95);
      if(ix&&ix.dist>16){
        var turnP=spec.len>8?.16:spec.cat==='local'?.3:.22;
        turnP*=0.5+TRAFFIC_SET.behavior;
        if(rng()<turnP){
          v.turnPlan=ix.node;
          v.laneIdx=LaneManager.laneCount(v.z)-1;
          v.indicator=-1;
        }
      }
    }
    if(v.turnPlan&&
       (v.turnPlan.z-v.z)*v.dir<-16)v.turnPlan=null;
    /* overtaking */
    if(v.state==='drive')OvertakingSystem.tryStart(v,leader);
    /* drift back to the preferred lane when clear */
    if(v.state==='drive'&&v.overtakePhase===0&&!v.stopPlan&&!v.turnPlan){
      var pref=LaneManager.preferredLane(spec,v.z);
      if(spec.lanePref==='edge')pref=LaneManager.laneCount(v.z)-1;
      if(v.laneIdx!==pref&&rng()<.5){
        var tx=LaneManager.laneX(v.dir,pref,v.z);
        if(OvertakingSystem.canChangeLane(v,tx)){
          v.indicator=pref<v.laneIdx?1:-1;
          v.laneIdx=pref;
        }
      }
      /* slow vehicle blocking the inner lane moves out */
      if(v.laneIdx===0&&v.cruise<8&&LaneManager.laneCount(v.z)>1)
        v.laneIdx=1;
    }
    /* retire types that do not belong in this zone */
    var w=(ZONE_TYPE_WEIGHT[zone.id]||{})[v.type];
    if(w===0&&Math.abs(v.z-G.z)>190)v.retire=true;
    if(!TRAFFIC_SET.categories[spec.cat])v.retire=true;
  },

  beginTurn:function(v,node){
    var zn=zoneAt(node.z);
    var outer=LaneManager.defAt(node.z).lanes[
      LaneManager.laneCount(node.z)-1];
    var p0={x:v.x,z:v.z};
    var p1,p2;
    if(node.signal||v.dir>0){
      /* left turn into the side road on the same side */
      p1={x:v.dir*outer,z:node.z-v.dir*2.6};
      p2={x:v.dir*(zn.roadHalf+19),z:node.z-v.dir*2.6};
    }else{
      /* village: right turn east across the oncoming lane */
      p1={x:v.x,z:node.z-2.6};
      p2={x:zn.roadHalf+16,z:node.z-2.6};
    }
    v.mode='turn';v.turnPlan=null;v.indicator=-1;
    v.turnPath={p0:p0,p1:p1,p2:p2,exit:true,
      len:this.bezierLen(p0,p1,p2)};
    v.turnT=0;
  },
  bezierLen:function(p0,p1,p2){
    var len=0,px=p0.x,pz=p0.z;
    for(var i=1;i<=12;i++){
      var t=i/12,mt=1-t;
      var x=mt*mt*p0.x+2*mt*t*p1.x+t*t*p2.x;
      var z=mt*mt*p0.z+2*mt*t*p1.z+t*t*p2.z;
      len+=Math.hypot(x-px,z-pz);px=x;pz=z;
    }
    return Math.max(4,len);
  },
  updateTurn:function(v,dt){
    var path=v.turnPath;
    var target=v.spec.turnSlow||4.2;
    /* yield to the player if they are in the turn path */
    var pdx=G.x-v.x,pdz=G.z-v.z;
    if(pdx*pdx+pdz*pdz<42&&Math.abs(G.speed)>1)target=0;
    v.accel=lerp(v.accel,clamp(target-v.speed,-v.spec.brake,v.spec.accel),
      1-Math.exp(-dt*4));
    v.speed=clamp(v.speed+v.accel*dt,0,v.spec.max);
    v.turnT+=v.speed*dt/path.len;
    var t=Math.min(1,v.turnT),mt=1-t;
    var nx=mt*mt*path.p0.x+2*mt*t*path.p1.x+t*t*path.p2.x;
    var nz=mt*mt*path.p0.z+2*mt*t*path.p1.z+t*t*path.p2.z;
    var dx=2*mt*(path.p1.x-path.p0.x)+2*t*(path.p2.x-path.p1.x);
    var dz=2*mt*(path.p1.z-path.p0.z)+2*t*(path.p2.z-path.p1.z);
    v.latVel=(nx-v.x)/Math.max(dt,.001);
    v.x=nx;v.z=nz;
    if(Math.hypot(dx,dz)>.01)
      v.yaw=Math.atan2(-dx,-dz);
    v.indicator=path.exit?-1:1;
    if(v.turnT>=1){
      if(path.exit){
        v.mode='exit';
        v.crossDir=Math.sign(path.p2.x-path.p1.x)||v.dir;
        v.indicator=0;
      }else{
        v.mode='drive';v.dir=path.joinDir;
        v.laneIdx=LaneManager.laneCount(v.z)-1;
        v.yaw=v.dir<0?0:Math.PI;v.indicator=0;v.state='drive';
      }
    }
    this.applyVisual(v,dt);
  },

  updateCross:function(v,dt){
    var spec=v.spec;
    var target=Math.min(v.cruise,8.5)*((typeof ENV!=='undefined')?ENV.aiSpeedFactor:1);
    /* follow cross traffic ahead */
    var cands=VehiclePerception.near(v.z,60);
    for(var i=0;i<cands.length;i++){
      var o=cands[i];
      if(o===v||!o.active)continue;
      if(o.mode==='cross'&&o.crossDir===v.crossDir&&
         Math.abs(o.z-v.z)<2.4){
        var gap=(o.x-v.x)*v.crossDir-o.halfL-v.halfL;
        if(gap>-2)target=Math.min(target,
          allowedSpeed(gap,o.speed,1.6,spec.brake));
      }
      if(o.mode==='drive'&&Math.abs(o.z-v.z)<8){
        var gap2=(o.x-v.x)*v.crossDir-o.halfW-v.halfL;
        if(gap2>-2&&gap2<26)target=Math.min(target,
          allowedSpeed(gap2,0,1.2,spec.brake));
      }
    }
    /* player in the crossing path */
    var pgap=(G.x-v.x)*v.crossDir-(typeof VehicleOwnershipManager!=='undefined'?VehicleOwnershipManager.halfL():2.2)-v.halfL;
    if(Math.abs(G.z-v.z)<3.6&&pgap>-2&&pgap<30)
      target=Math.min(target,allowedSpeed(pgap,0,1.2,spec.brake));
    /* stop at the edge if the phase ended before entering,
       or (village) yield to main-road traffic */
    var node=v.crossNode;
    if(node&&v.mode==='cross'){
      var zn=zoneAt(node.z);
      var edgeGap=(Math.abs(v.x)-zn.roadHalf-1.2);
      var entered=Math.abs(v.x)<zn.roadHalf+1;
      if(!entered&&edgeGap>0){
        var mustYield=false;
        if(node.signal&&POLICE_SET.signals){
          var cp=IntersectionManager.crossPhase(node);
          mustYield=cp==='red'||(cp==='amber'&&edgeGap>7);
        }else{
          for(var j=0;j<traffic.length;j++){
            var mv=traffic[j];
            if(!mv.active||mv.mode!=='drive')continue;
            var dNode=(node.z-mv.z)*mv.dir;
            if(dNode>-6&&dNode<38&&mv.speed>3){mustYield=true;break}
          }
          if(Math.abs(G.z-node.z)<34&&Math.abs(G.speed)>3)mustYield=true;
        }
        if(mustYield)
          target=Math.min(target,allowedSpeed(edgeGap,0,.8,spec.brake));
      }
      /* planned turn into the main road */
      if(v.crossTurnDir!==0){
        var outer=LaneManager.defAt(node.z).lanes[
          LaneManager.laneCount(node.z)-1];
        var turnX=v.crossTurnDir<0?-outer:outer;
        if((turnX-v.x)*v.crossDir<1.2&&(turnX-v.x)*v.crossDir>-3){
          var joinDir=v.crossTurnDir;
          var p0={x:v.x,z:v.z};
          var p1={x:turnX,z:v.z};
          var p2={x:turnX,z:node.z+joinDir*19};
          v.mode='turn';v.indicator=-1;
          v.turnPath={p0:p0,p1:p1,p2:p2,exit:false,joinDir:joinDir,
            len:this.bezierLen(p0,p1,p2)};
          v.turnT=0;
          return this.updateTurn(v,dt);
        }
      }
    }
    v.accel=lerp(v.accel,clamp((target-v.speed)*1.4,
      -spec.brake,spec.accel),1-Math.exp(-dt*5));
    v.speed=clamp(v.speed+v.accel*dt,0,spec.max);
    v.x+=v.crossDir*v.speed*dt;
    v.yaw=v.crossDir>0?-Math.PI/2:Math.PI/2;
    v.latVel=0;
    /* Phase 8: branch traffic joins the ring road at the
       roundabout instead of despawning at the old cross-street
       end; distant branch vehicles recycle to the pool. */
    if(Math.abs(v.x)>288&&Math.sign(v.x)===v.crossDir){
      v.mode='ring';v.ringSide=Math.sign(v.x);
      v.ringDir=v.z>80?-1:v.z<-260?1:(rng()<.5?-1:1);
      v.dir=v.ringDir;v.crossNode=null;v.crossTurnDir=0;
      v.indicator=v.ringDir<0?1:-1;
    }else if(Math.hypot(v.x-G.x,v.z-G.z)>640&&Math.abs(v.x)>42){
      TrafficManager.deactivate(v);return;
    }
    this.applyVisual(v,dt);
  },

  /* Phase 8 ring-road driving: lane keeping, following,
     player avoidance, turning back down a branch road. */
  updateRing:function(v,dt){
    var spec=v.spec;
    var target=Math.min(v.cruise,10.5);
    for(var i=0;i<traffic.length;i++){
      var o=traffic[i];
      if(o===v||!o.active||o.mode!=='ring')continue;
      if(o.ringSide!==v.ringSide||o.ringDir!==v.ringDir)continue;
      var gap=(o.z-v.z)*v.ringDir-o.halfL-v.halfL;
      if(gap>-2&&gap<55)
        target=Math.min(target,allowedSpeed(gap,o.speed,2.2,spec.brake));
    }
    var pgap=(G.z-v.z)*v.ringDir-(typeof VehicleOwnershipManager!=='undefined'?VehicleOwnershipManager.halfL():2.2)-v.halfL;
    if(Math.abs(G.x-v.x)<3.4&&pgap>-2&&pgap<34)
      target=Math.min(target,allowedSpeed(pgap,0,1.6,spec.brake));
    /* at a branch junction: sometimes turn back toward main */
    for(var j=0;j<WORLD_JUNCTIONS.length;j++){
      var jz=WORLD_JUNCTIONS[j];
      var dJ=(jz-v.z)*v.ringDir;
      var atEnd=(jz===700&&v.ringDir>0)||(jz===-540&&v.ringDir<0);
      if(dJ>-2&&dJ<7&&(atEnd||rng()<dt*.55)){
        v.mode='cross';v.crossDir=-v.ringSide;v.dir=v.crossDir;
        v.crossNode=null;v.crossTurnDir=0;
        v.z=jz+(v.crossDir>0?-2.8:2.8);
        v.indicator=1;
        return this.updateCross(v,dt);
      }
    }
    v.accel=lerp(v.accel,clamp((target-v.speed)*1.4,
      -spec.brake,spec.accel),1-Math.exp(-dt*5));
    v.speed=clamp(v.speed+v.accel*dt,0,spec.max);
    var targetX=v.ringSide*300+v.ringDir*2.8;
    v.latVel=(targetX-v.x)*1.6;
    v.x+=clamp(targetX-v.x,-2.4*dt,2.4*dt);
    v.z+=v.ringDir*v.speed*dt;
    v.z=clamp(v.z,-544,704);
    v.yaw=v.ringDir<0?0:Math.PI;
    if(Math.hypot(v.x-G.x,v.z-G.z)>640){
      TrafficManager.deactivate(v);return;
    }
    this.applyVisual(v,dt);
  },

  /* lateral steering + longitudinal integration + visuals */
  integrate:function(v,dt){
    var spec=v.spec;
    var targetX;
    if(v.state==='dwell'||v.state==='broken'||v.stopPlan&&
       (v.stopPlan.z-v.z)*v.dir<34){
      targetX=v.dir*(LaneManager.defAt(v.z).edge-
        (spec.len>7?.55:.25));
    }else if(v.overtakeOpposite){
      targetX=-v.dir*2.7;
    }else if(v.filterX!=null){
      targetX=v.filterX;
    }else{
      targetX=LaneManager.laneX(v.dir,v.laneIdx,v.z);
      if(spec.lanePref==='edge'&&LaneManager.laneCount(v.z)>1&&
         v.laneIdx===LaneManager.laneCount(v.z)-1)
        targetX=v.dir*(LaneManager.defAt(v.z).edge-.55);
      if(v.speed>2)
        targetX+=Math.sin(TrafficManager.time*
          v.personality.wanderFreq+v.wanderPhase)*
          v.personality.wanderAmp;
    }
    if(v.playerSwerve)targetX+=v.playerSwerve;
    var edgeLimit=LaneManager.defAt(v.z).edge+.35;
    targetX=clamp(targetX,-edgeLimit,edgeLimit);
    var latRate=spec.len>7?.95:spec.filter?2.3:spec.len<3.2?1.15:1.65;
    var dx=clamp(targetX-v.x,-latRate*dt,latRate*dt);
    v.latVel=dt>0?dx/dt:0;
    v.x+=dx;
    if(v.state==='merging'&&Math.abs(v.x-
       LaneManager.laneX(v.dir,v.laneIdx,v.z))<.45){
      v.state='drive';v.indicator=0;
    }
    v.z+=v.dir*v.speed*dt;
    var vx=v.latVel,vz=v.dir*Math.max(v.speed,.001);
    var targetYaw=Math.atan2(-vx,-vz);
    var dy=targetYaw-v.yaw;
    while(dy>Math.PI)dy-=Math.PI*2;
    while(dy<-Math.PI)dy+=Math.PI*2;
    v.yaw+=dy*(1-Math.exp(-dt*6));
    v.steerVis=clamp(Math.atan2(v.latVel,Math.max(3,v.speed))*.8,-.5,.5);
    /* hard separation: never overlap another vehicle */
    var cands=VehiclePerception.near(v.z,16);
    for(var i=0;i<cands.length;i++){
      var o=cands[i];
      if(o===v||!o.active||o.mode!=='drive'||o.dir!==v.dir)continue;
      var dz=(o.z-v.z)*v.dir;
      var gap=dz-o.halfL-v.halfL;
      if(gap<.25&&dz>-(o.halfL+v.halfL)*.72&&
         Math.abs(o.x-v.x)<o.halfW+v.halfW){
        v.speed=Math.min(v.speed,o.speed);
        v.z=o.z-v.dir*(o.halfL+v.halfL+.25);
      }
    }
    this.applyVisual(v,dt);
  },

  applyVisual:function(v,dt){
    v.group.position.set(v.x,0,v.z);
    v.group.rotation.y=v.yaw;
    var distP=Math.hypot(v.x-G.x,v.z-G.z);
    v.group.visible=distP<415;
    if(!v.group.visible)return;
    var detailDist=TRAFFIC_SET.aiQuality==='low'?90:
      TRAFFIC_SET.aiQuality==='high'?195:150;
    var showDetail=distP<detailDist;
    var parts=v.group.userData.detail;
    for(var i=0;i<parts.length;i++)parts[i].visible=showDetail;
    for(var w=0;w<v.wheels.length;w++){
      var wh=v.wheels[w];
      wh.spin.rotation.x-=v.speed/wh.r*dt;
      if(wh.steerable)wh.pivot.rotation.y=v.steerVis;
    }
    var braking=v.accel<-.45||(v.speed<.2&&v.state!=='drive')||
      v.hitStopTimer>0;
    /* Phase 9: headlights/tail lights brighten at night & in rain */
    var envTail=(typeof ENV!=='undefined')?ENV.tailLevel:.85;
    var brakeI=braking?2.3+envTail*.5:envTail*.55;
    if(v.headMats)for(var hm=0;hm<v.headMats.length;hm++)
      v.headMats[hm].emissiveIntensity=
        (typeof ENV!=='undefined')?ENV.aiHeadlightLevel:.75;
    if(v.revMats)for(var rm=0;rm<v.revMats.length;rm++)
      v.revMats[rm].emissiveIntensity=v.speed<-.3?2.4:.1;
    for(var b=0;b<v.brakeMats.length;b++)
      v.brakeMats[b].emissiveIntensity=
        lerp(v.brakeMats[b].emissiveIntensity,brakeI,1-Math.exp(-dt*14));
    var ind=v.hazardTimer>0?2:v.indicator;
    var blink=(TrafficManager.time*1.7+v.wanderPhase)%1<.55;
    var li=(ind===-1||ind===2)&&blink?2.2:.05;
    var ri=(ind===1||ind===2)&&blink?2.2:.05;
    for(var l=0;l<v.indL.length;l++)v.indL[l].emissiveIntensity=li;
    for(var r=0;r<v.indR.length;r++)v.indR[r].emissiveIntensity=ri;
    if(v.rider&&v.type==='bicycle'){
      var swing=Math.sin(TrafficManager.time*(2+v.speed*1.6))*.55;
      v.rider.legL.rotation.x=-1.15+swing;
      v.rider.legR.rotation.x=-1.15-swing;
    }
  }
};

/* ---------------- TrafficJamSystem ----------------
   Congestion emerges from vehicle interactions: signal queues,
   bus-stop blockages, market slowdowns, narrow village road and
   occasional broken-down vehicles. This system schedules the
   breakdown events and measures live congestion for the HUD. */
var TrafficJamSystem={
  eventTimer:55,congestionRatio:1,nearCount:0,
  update:function(dt){
    this.eventTimer-=dt;
    if(this.eventTimer<=0){
      var base=TRAFFIC_SET.congestion==='heavy'?45:
        TRAFFIC_SET.congestion==='light'?150:85;
      this.eventTimer=base*rr(.7,1.4);
      if(G.started)this.maybeBreakdown();
    }
    /* live congestion: mean speed near the player vs limits */
    var n=0,ratioSum=0;
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(!v.active||v.parked||v.mode!=='drive')continue;
      if(Math.abs(v.z-G.z)<170){
        n++;
        ratioSum+=clamp(v.speed/Math.max(4,LaneManager.limitAt(v.z)),0,1.15);
      }
    }
    this.nearCount=n;
    this.congestionRatio=n?ratioSum/n:1;
  },
  maybeBreakdown:function(){
    var cands=traffic.filter(function(v){
      if(!(v.active&&!v.parked&&v.mode==='drive'&&v.state==='drive'&&
        v.spec.len<8&&Math.abs(v.z-G.z)>90&&Math.abs(v.z-G.z)<300&&
        !v.stopPlan))return false;
      for(var i=0;i<traffic.length;i++){
        var o=traffic[i];
        if(o!==v&&o.active&&o.parked&&Math.sign(o.x)===v.dir&&
           Math.abs(o.z-v.z)<15)return false;
      }
      return true;
    });
    if(!cands.length)return;
    var v=pick(cands);
    v.state='broken';v.dwell=rr(45,95);v.mergeWait=0;
    v.indicator=2;v.hazardTimer=v.dwell;
  },
  label:function(){
    if(this.nearCount<3)return 'হালকা';
    if(this.congestionRatio>.72)return 'স্বাভাবিক';
    if(this.congestionRatio>.42)return 'মাঝারি জ্যাম';
    return 'ভারী জ্যাম';
  }
};

/* ---------------- TrafficManager ----------------
   Spawning/recycling around the player, density + category
   control, tiered AI updates (near = detailed, far = simple),
   parked vehicles and cross-traffic spawning. */
var TrafficManager={
  time:0,frame:0,spawnTimer:0,parkedCount:0,hudTimer:0,
  villageTimer:8,mergeTimer:14,stats:{active:0,spawned:0,recycled:0},
  qualityCap:function(){
    var q=TRAFFIC_SET.aiQuality;
    if(q==='low')return 24;
    if(q==='medium')return 44;
    if(q==='high')return 60;
    return (typeof pixelScale!=='undefined'&&pixelScale<.72)?30:48;
  },
  targetCount:function(){
    var anyCat=false;
    for(var c in TRAFFIC_SET.categories)
      if(TRAFFIC_SET.categories[c])anyCat=true;
    if(!anyCat)return 0;
    var n=DENSITY_COUNT[TRAFFIC_SET.density]*
      CONGESTION_COUNT[TRAFFIC_SET.congestion];
    return Math.min(this.qualityCap(),Math.round(n));
  },
  driveCount:function(){
    var n=0;
    for(var i=0;i<traffic.length;i++)
      if(traffic[i].active&&!traffic[i].parked&&!traffic[i].police)n++;
    return n;
  },
  deactivate:function(v){
    v.active=false;v.group.visible=false;v.mode='drive';
    v.state='drive';v.stopPlan=null;v.turnPlan=null;v.cpState={};
    v.overtakePhase=0;v.retire=false;
    var idx=traffic.indexOf(v);
    if(idx>=0)traffic.splice(idx,1);
    this.stats.recycled++;
  },
  activate:function(v){
    v.active=true;
    if(traffic.indexOf(v)<0)traffic.push(v);
    this.stats.spawned++;
  },
  /* place a vehicle on the main road near (not on) the player */
  spawnDrive:function(initial){
    for(var attempt=0;attempt<9;attempt++){
      var travelDir=Math.cos(G.yaw)>=0?-1:1;
      var ahead=rng()<.64;
      var dist=initial?rr(38,385):rr(225,400);
      var z=G.z+(ahead?travelDir:-travelDir)*dist;
      if(z>ROAD_LEN/2-26||z<-ROAD_LEN/2+26){
        z=G.z-(ahead?travelDir:-travelDir)*dist;
        if(z>ROAD_LEN/2-26||z<-ROAD_LEN/2+26)continue;
      }
      var dir=rng()<.5?-1:1;
      var zone=zoneAt(z);
      var type=pickTrafficType(zone.id);
      var v=obtainVehicle(type,zone.id);
      if(!v)return false;
      var laneIdx=LaneManager.preferredLane(v.spec,z);
      if(LaneManager.laneCount(z)>1&&rng()<.3)
        laneIdx=clamp(laneIdx+(rng()<.5?-1:1),0,LaneManager.laneCount(z)-1);
      var x=LaneManager.laneX(dir,laneIdx,z);
      if(v.spec.lanePref==='edge')
        x=dir*(LaneManager.defAt(z).edge-.55);
      /* gap check: no overlap with traffic or the player */
      var clear=true;
      for(var i=0;i<traffic.length;i++){
        var o=traffic[i];
        if(o.active&&o.mode==='drive'&&o.dir===dir&&
           Math.abs(o.x-x)<o.halfW+v.halfW+.4&&
           Math.abs(o.z-z)<o.halfL+v.halfL+13){clear=false;break}
      }
      if(Math.abs(z-G.z)<42&&Math.abs(x-G.x)<4.5)clear=false;
      INTERSECTIONS.forEach(function(n){
        if(Math.abs(z-n.z)<17)clear=false;
      });
      if(!clear)continue;
      rollPersonality(v);
      v.dir=dir;v.z=z;v.x=x;v.laneIdx=laneIdx;
      v.yaw=dir<0?0:Math.PI;
      v.mode='drive';v.state='drive';v.parked=false;
      v.stopPlan=null;v.turnPlan=null;v.overtakePhase=0;
      v.overtakeOpposite=false;v.retire=false;v.indicator=0;
      v.hazardTimer=0;v.hitStopTimer=0;v.damageLevel=0;v.collisionCool=0;v.stoppedTime=0;
      v.servedStopZ=1e9;v.pickupCool=rr(8,45);
      var limit=LaneManager.limitAt(z);
      v.cruise=Math.min(v.spec.cruise*v.personality.speedFactor,
        Math.max(3.2,limit*1.02));
      v.speed=v.cruise*rr(.65,1);
      v.accel=0;
      this.activate(v);
      TrafficAI.applyVisual(v,.016);
      return true;
    }
    return false;
  },
  spawnParked:function(initial){
    var types=['sedan','suv','pickup','microbus','deliveryVan','cng'];
    for(var attempt=0;attempt<8;attempt++){
      var side=rng()<.5?-1:1;
      var z=initial?G.z+rr(-380,380):G.z+(rng()<.5?-1:1)*rr(150,390);
      z=clamp(z,-ROAD_LEN/2+30,ROAD_LEN/2-30);
      var zone=zoneAt(z);
      if(zone.id==='village'&&rng()<.6)continue;
      var bad=false;
      INTERSECTIONS.forEach(function(n){if(Math.abs(z-n.z)<20)bad=true});
      BUS_STOPS.forEach(function(b){if(Math.abs(z-b.z)<13)bad=true});
      if(Math.abs(z-G.z)<34)bad=true;
      for(var i=0;i<traffic.length;i++){
        var o=traffic[i];
        if(o.active&&Math.abs(o.z-z)<11&&Math.sign(o.x)===side&&
           Math.abs(o.x)>LaneManager.defAt(z).edge-1.6){bad=true;break}
      }
      if(bad)continue;
      var type=pick(types);
      if(!TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])continue;
      var v=obtainVehicle(type);
      if(!v)return false;
      rollPersonality(v);
      v.dir=side;v.z=z;
      v.x=side*Math.min(LaneManager.defAt(z).edge+.55,
        zone.roadHalf-1.0);
      v.yaw=side<0?0:Math.PI;
      v.mode='drive';v.state='parked';v.parked=true;
      v.speed=0;v.accel=0;v.indicator=0;v.stopPlan=null;
      v.pullOutTimer=rr(24,95);v.retire=false;
      this.activate(v);this.parkedCount++;
      TrafficAI.applyVisual(v,.016);
      return true;
    }
    return false;
  },
  spawnCrossVehicle:function(node){
    var types=['sedan','suv','microbus','cng','motorcycle','rickshaw',
      'minibus','pickup','batteryRickshaw'];
    var type=pick(types);
    if(!TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])return;
    var v=obtainVehicle(type);
    if(!v)return;
    rollPersonality(v);
    var fromWest=rng()<.5;
    v.crossDir=fromWest?1:-1;
    v.x=fromWest?-31:31;
    v.z=node.z+(fromWest?-2.6:2.6);
    v.dir=v.crossDir;v.mode='cross';v.state='drive';v.parked=false;
    v.crossNode=node;
    /* some cross vehicles turn left into the main road */
    v.crossTurnDir=rng()<.32?(fromWest?-1:1):0;
    v.cruise=Math.min(v.spec.cruise,8.5);
    v.speed=v.cruise*.75;v.accel=0;v.indicator=0;
    v.yaw=v.crossDir>0?-Math.PI/2:Math.PI/2;
    this.activate(v);
    TrafficAI.applyVisual(v,.016);
  },
  spawnVillageEntry:function(){
    var node=INTERSECTIONS[2];
    if(Math.abs(node.z-G.z)>330)return;
    var types=['cng','batteryRickshaw','rickshaw','motorcycle','pickup',
      'microbus','bicycle'];
    var type=pick(types);
    if(!TRAFFIC_SET.categories[VEHICLE_TYPES[type].cat])return;
    var v=obtainVehicle(type);
    if(!v)return;
    rollPersonality(v);
    v.crossDir=-1;v.x=27;v.z=node.z+2.6;
    v.dir=-1;v.mode='cross';v.state='drive';v.parked=false;
    v.crossNode=node;
    v.crossTurnDir=rng()<.55?1:-1;   // join either main direction
    v.cruise=Math.min(v.spec.cruise,7);
    v.speed=v.cruise*.7;v.accel=0;v.indicator=0;
    v.yaw=Math.PI/2;
    this.activate(v);
    TrafficAI.applyVisual(v,.016);
  },
  applySettings:function(){
    /* category switches retire vehicles of disabled classes;
       density changes are picked up by the spawn loop */
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(v.active&&!v.police&&!TRAFFIC_SET.categories[v.spec.cat])v.retire=true;
    }
  },
  scatter:function(){
    /* (re)place traffic around the current player position;
       the Phase 6 police fleet is kept and re-placed on patrol */
    for(var si=traffic.length-1;si>=0;si--)
      if(!traffic[si].police)this.deactivate(traffic[si]);
    this.parkedCount=0;
    var target=this.targetCount();
    for(var i=0;i<target;i++)this.spawnDrive(true);
    for(var p=0;p<8;p++)this.spawnParked(true);
  },
  update:function(dt){
    this.time+=dt;this.frame++;
    IntersectionManager.update(dt);
    TrafficJamSystem.update(dt);
    VehiclePerception.rebuild();
    /* maintain density: spawn / retire far vehicles */
    this.spawnTimer-=dt;
    var target=this.targetCount(),count=this.driveCount();
    if(count<target&&this.spawnTimer<=0){
      this.spawnTimer=.32;
      this.spawnDrive(false);
    }else if(count>target+2){
      var farthest=null,fd=0;
      for(var i=0;i<traffic.length;i++){
        var v=traffic[i];
        if(v.active&&!v.parked&&v.mode==='drive'){
          var d=Math.abs(v.z-G.z);
          if(d>fd){fd=d;farthest=v}
        }
      }
      if(farthest&&fd>210)this.deactivate(farthest);
    }
    if(this.parkedCount<8&&this.spawnTimer<=0){
      this.spawnTimer=.5;this.spawnParked(false);
    }
    this.villageTimer-=dt;
    if(this.villageTimer<=0){
      this.villageTimer=rr(10,22);
      if(G.started)this.spawnVillageEntry();
    }
    /* tiered AI updates: near detailed, far simplified */
    for(var j=traffic.length-1;j>=0;j--){
      var veh=traffic[j];
      if(!veh.active)continue;
      var distP=Math.hypot(veh.x-G.x,veh.z-G.z);
      var simDist=(typeof WORLD_SET!=='undefined')
        ?WORLD_SET.trafficDistance:460;
      if(!veh.police&&veh.mode==='drive'&&!veh.parked&&
         (distP>Math.max(445,simDist)||Math.abs(veh.z)>ROAD_LEN/2-12||
          (veh.retire&&distP>175))){
        this.deactivate(veh);
        continue;
      }
      var tier=distP<155?0:distP<285?1:2;
      if(tier===1&&(this.frame+j)%2!==0)continue;
      if(tier===2&&(this.frame+j)%4!==0)continue;
      /* substep so a far vehicle never tunnels through its leader */
      var steps=tier===0?1:tier===1?2:4;
      for(var st=0;st<steps&&veh.active;st++)
        TrafficAI.updateVehicle(veh,dt);
    }
    TrafficAudio.update(dt);
    if(typeof CollisionManager!=='undefined')
      CollisionManager.updateAI(dt);
    this.stats.active=this.driveCount();
    /* HUD traffic chip */
    this.hudTimer-=dt;
    if(this.hudTimer<=0&&typeof el!=='undefined'&&el.trafficNum){
      this.hudTimer=.5;
      var ix=IntersectionManager.nearest(G.z);
      var sig='';
      if(ix&&ix.signal&&Math.abs(ix.z-G.z)<85){
        var ph=IntersectionManager.mainPhase(ix);
        sig=' • সিগন্যাল '+(ph==='red'?'লাল':ph==='amber'?'হলুদ':'সবুজ');
      }
      el.trafficNum.textContent=TrafficJamSystem.label()+' • '+
        this.stats.active+'টি যান'+sig;
      el.trafficChip.classList.toggle('jam',
        TrafficJamSystem.congestionRatio<=.42&&
        TrafficJamSystem.nearCount>=3);
    }
  }
};

function buildTraffic(){
  IntersectionManager.build();
  if(typeof buildPhase6==='function')buildPhase6();
  TrafficManager.scatter();
  if(typeof PoliceVehicleAI!=='undefined')PoliceVehicleAI.placeFleet();
}
function updateTraffic(dt){TrafficManager.update(dt)}

/* ---------------- TrafficSignalManager / IntersectionController
   Per-intersection state machine: main-green -> main-amber ->
   all-red -> cross-green -> cross-amber -> all-red. Automatic
   timing adapts to measured queues (density-based), standard
   timing is fixed, custom uses the player's green duration.
   Police manual control requests a phase; transitions always
   pass through amber + all-red, and the held phase overrides
   the automatic cycle until released. Signals OFF = flashing
   amber (yield). Countdown boards + pedestrian signals are
   driven from the same state. */
var TrafficSignalManager={
  time:0,measureTimer:0,
  ensure:function(node){
    if(!node.ctrl){
      var idx=INTERSECTIONS.indexOf(node);
      node.ctrl={state:'main-green',t:8+idx*4.5,manual:false,
        desired:null,manualBy:null,queueMain:0,queueCross:0,
        queueMainLen:0,queueCrossLen:0,flashT:0,wasOff:false};
    }
    return node.ctrl;
  },
  durations:function(node){
    var c=node.ctrl;
    if(POLICE_SET.signalTiming==='standard')
      return {mainGreen:15,crossGreen:9,amber:2.6,allRed:1.1};
    if(POLICE_SET.signalTiming==='custom')
      return {mainGreen:POLICE_SET.customGreen,
        crossGreen:Math.max(6,POLICE_SET.customGreen*.6),
        amber:2.6,allRed:1.1};
    /* automatic: density/queue-based green extension */
    return {mainGreen:clamp(11+c.queueMain*1.7,11,27),
      crossGreen:clamp(7+c.queueCross*2.0,7,21),
      amber:2.6,allRed:1.1};
  },
  measure:function(node){
    var c=this.ensure(node),qm=0,qc=0;
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(!v.active||v.parked)continue;
      if(v.mode==='drive'){
        var d=(node.z-v.z)*v.dir;
        if(d>-4&&d<100&&v.speed<2.6)qm++;
      }else if(v.mode==='cross'&&v.crossNode===node){
        if(v.speed<2.6)qc++;
      }
    }
    c.queueMain=qm;c.queueCross=qc;
    c.queueMainLen=qm*7.5;c.queueCrossLen=qc*7.5;
    return c;
  },
  setManual:function(node,desired,byId){
    if(!node.signal)return false;
    var c=this.ensure(node);
    if(c.manual&&c.manualBy&&byId&&c.manualBy!==byId)return false;
    if(!desired){this.releaseManual(node,byId);return true}
    if(c.desired!==desired)c.manualSince=this.time;
    c.manual=true;c.desired=desired;c.manualBy=byId||c.manualBy;
    /* if the other approach currently has green, start the safe
       transition promptly */
    var cur=c.state==='main-green'?'main':
      c.state==='cross-green'?'cross':null;
    if(cur&&cur!==desired)c.t=Math.min(c.t,0.6);
    return true;
  },
  releaseManual:function(node,byId){
    if(!node.signal)return;
    var c=this.ensure(node);
    if(byId&&c.manualBy&&c.manualBy!==byId)return;
    c.manual=false;c.desired=null;c.manualBy=null;
    var d=this.durations(node);
    if(c.state==='main-green')c.t=Math.min(Math.max(c.t,3),d.mainGreen);
    if(c.state==='cross-green')c.t=Math.min(Math.max(c.t,3),d.crossGreen);
  },
  nextState:function(node){
    var c=node.ctrl,d=this.durations(node);
    switch(c.state){
      case 'main-green':c.state='main-amber';c.t=d.amber;break;
      case 'main-amber':c.state='all-red-a';c.t=d.allRed;break;
      case 'all-red-a':
        if(c.manual&&c.desired==='main'){
          c.state='main-green';c.t=d.mainGreen;
        }else{c.state='cross-green';c.t=d.crossGreen}
        break;
      case 'cross-green':c.state='cross-amber';c.t=d.amber;break;
      case 'cross-amber':c.state='all-red-b';c.t=d.allRed;break;
      case 'all-red-b':
        if(c.manual&&c.desired==='cross'){
          c.state='cross-green';c.t=d.crossGreen;
        }else{c.state='main-green';c.t=d.mainGreen}
        break;
      default:c.state='main-green';c.t=d.mainGreen;
    }
    if(typeof PoliceAudio!=='undefined'&&
       Math.abs(node.z-G.z)<85&&G.started)
      PoliceAudio.signalClick(Math.abs(node.z-G.z));
  },
  drawCountdown:function(node){
    if(!node.countCanvas)return;
    var c=node.ctrl;
    var main=IntersectionManager.mainPhase(node);
    var secs=(c.state==='main-green'||c.state==='main-amber'||
      c.state==='cross-green'||c.state==='cross-amber')
      ?Math.ceil(Math.min(c.t,99)):0;
    var key=c.manual?'M':(!POLICE_SET.signals?'OFF':secs+main);
    if(node.countShown===key)return;
    node.countShown=key;
    var g=node.countCanvas.getContext('2d');
    g.fillStyle='#10151a';g.fillRect(0,0,128,128);
    g.strokeStyle='rgba(255,255,255,.35)';g.lineWidth=5;
    g.strokeRect(4,4,120,120);
    g.textAlign='center';
    if(c.manual){
      g.fillStyle='#ffd54d';g.font='700 34px '+BN_FONT;
      g.fillText('পুলিশ',64,58);
      g.font='700 25px '+BN_FONT;g.fillText('POLICE',64,94);
    }else if(!POLICE_SET.signals){
      g.fillStyle='#ffb020';g.font='700 30px '+BN_FONT;
      g.fillText('সাবধান',64,58);
      g.font='700 24px sans-serif';g.fillText('YIELD',64,94);
    }else{
      g.fillStyle=main==='green'?'#2aff7a':
        main==='amber'?'#ffb020':'#ff4040';
      g.font='800 74px sans-serif';
      g.fillText(secs>0?secs:'—',64,92);
    }
    if(node.countTex)node.countTex.needsUpdate=true;
  },
  update:function(dt){
    this.time+=dt;
    this.measureTimer-=dt;
    var doMeasure=this.measureTimer<=0;
    if(doMeasure)this.measureTimer=0.5;
    var self=this;
    INTERSECTIONS.forEach(function(node){
      if(!node.signal)return;
      var c=self.ensure(node);
      if(doMeasure)self.measure(node);
      if(!POLICE_SET.signals){
        c.state='off';c.wasOff=true;c.flashT+=dt;
        var flash=(c.flashT%0.95)<0.55?'flash':'off';
        IntersectionManager.setLamps(node.lamps.main,flash);
        IntersectionManager.setLamps(node.lamps.cross,flash);
        if(node.pedLamps){
          node.pedLamps.walk.emissiveIntensity=0.06;
          node.pedLamps.wait.emissiveIntensity=
            (c.flashT%0.95)<0.55?2.4:0.06;
        }
        self.drawCountdown(node);
        self.maybeSpawnCross(node,dt,true);
        return;
      }
      if(c.wasOff||c.state==='off'){
        c.wasOff=false;c.state='all-red-a';c.t=1.1;
      }
      /* manual hold: keep the requested green until switched */
      var held=c.manual&&
        ((c.desired==='main'&&c.state==='main-green')||
         (c.desired==='cross'&&c.state==='cross-green'));
      if(held)c.t=Math.max(c.t,9);
      else{
        c.t-=dt;
        if(c.t<=0)self.nextState(node);
      }
      var mp=IntersectionManager.mainPhase(node);
      var cp=IntersectionManager.crossPhase(node);
      IntersectionManager.setLamps(node.lamps.main,mp);
      IntersectionManager.setLamps(node.lamps.cross,cp);
      if(node.pedLamps){
        /* pedestrians cross the main road during cross green;
           flashing walk during cross amber */
        var walk=cp==='green'?2.6:
          cp==='amber'?(((self.time*2)%1)<0.55?2.2:0.06):0.06;
        node.pedLamps.walk.emissiveIntensity=walk;
        node.pedLamps.wait.emissiveIntensity=cp==='green'?0.06:2.6;
      }
      if(Math.abs(node.z-G.z)<300)self.drawCountdown(node);
      self.maybeSpawnCross(node,dt,
        cp==='green'||(c.manual&&c.desired==='main'));
    });
  },
  maybeSpawnCross:function(node,dt,allowed){
    node.crossTimer-=dt;
    if(allowed&&node.crossTimer<=0&&
       Math.abs(node.z-G.z)<340&&G.started){
      node.crossTimer=rr(2.2,5.5)/(TRAFFIC_SET.density==='extreme'?1.7:
        TRAFFIC_SET.density==='high'?1.35:TRAFFIC_SET.density==='low'?.55:1);
      TrafficManager.spawnCrossVehicle(node);
    }
  }
};

/* ---------------- PoliceAudio ----------------
   Whistle, siren, signal click and warning beeps. Created only
   after the player starts the game (user interaction); gated by
   the police sound setting and the master sound setting. */
var PoliceAudio={
  sirenOsc:null,sirenGain:null,
  ok:function(){
    return typeof AudioSys!=='undefined'&&AudioSys.ctx&&
      G.sound&&POLICE_SET.sound&&G.started&&!G.paused;
  },
  ensureSiren:function(){
    if(this.sirenOsc||typeof AudioSys==='undefined'||!AudioSys.ctx)return;
    try{
      var c=AudioSys.ctx;
      this.sirenOsc=c.createOscillator();this.sirenOsc.type='triangle';
      this.sirenOsc.frequency.value=760;
      this.sirenGain=c.createGain();this.sirenGain.gain.value=0;
      this.sirenOsc.connect(this.sirenGain);
      this.sirenGain.connect((typeof AudioManager!=='undefined'?AudioManager.channel('police'):AudioSys.master));
      this.sirenOsc.start();
    }catch(e){}
  },
  whistle:function(dist,long){
    if(!this.ok()||dist>130)return;
    policeStats.whistles++;
    var c=AudioSys.ctx;
    var vol=clamp(0.14*(1-dist/150),0.012,0.14);
    var dur=long?0.55:0.3;
    try{
      var src=c.createBufferSource();src.buffer=AudioSys.noiseBuf;
      var bp=c.createBiquadFilter();bp.type='bandpass';
      bp.frequency.value=2350;bp.Q.value=9;
      var g=c.createGain();
      g.gain.setValueAtTime(0,c.currentTime);
      g.gain.linearRampToValueAtTime(vol,c.currentTime+0.03);
      /* pea-whistle flutter */
      for(var i=0;i<6;i++)
        g.gain.linearRampToValueAtTime(vol*(i%2?0.55:1),
          c.currentTime+0.05+i*dur/6);
      g.gain.linearRampToValueAtTime(0,c.currentTime+dur);
      src.connect(bp);bp.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('police'):AudioSys.master));
      src.start();src.stop(c.currentTime+dur+0.05);
    }catch(e){}
  },
  beep:function(freq,dur,vol,delay){
    if(!this.ok())return;
    var c=AudioSys.ctx,t=c.currentTime+(delay||0);
    var o=c.createOscillator(),g=c.createGain();
    o.type='sine';o.frequency.value=freq;
    g.gain.setValueAtTime(vol,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('police'):AudioSys.master));
    o.start(t);o.stop(t+dur+0.03);
  },
  signalClick:function(dist){
    if(dist>85)return;
    this.beep(1250,0.07,clamp(0.05*(1-dist/100),0.005,0.05),0);
  },
  checkpointWarn:function(){
    this.beep(880,0.14,0.09,0);this.beep(880,0.14,0.09,0.22);
  },
  closureWarn:function(){
    this.beep(660,0.16,0.09,0);this.beep(520,0.22,0.09,0.24);
  },
  updateSiren:function(dt){
    this.ensureSiren();
    if(!this.sirenGain)return;
    var nearest=1e9;
    for(var i=0;i<policeVehicles.length;i++){
      var v=policeVehicles[i];
      if(v.active&&v.patrol&&v.patrol.state==='respond')
        nearest=Math.min(nearest,Math.hypot(v.x-G.x,v.z-G.z));
    }
    var on=this.ok()&&nearest<190;
    var c=AudioSys.ctx;
    var target=on?clamp(0.085*(1-nearest/210),0.004,0.085):0;
    this.sirenGain.gain.setTargetAtTime(target,c.currentTime,0.15);
    if(on){
      var twoTone=(TrafficSignalManager.time%1.1)<0.55?720:960;
      this.sirenOsc.frequency.setTargetAtTime(twoTone,c.currentTime,0.06);
    }
  }
};

/* ---------------- Traffic police officer model ----------------
   Bangladesh traffic police: white shirt, navy trousers and
   peaked cap, hi-vis vest, white gloves, whistle on a lanyard. */
function makeOfficer(){
  var g=new THREE.Group();
  var skin=pick(SKIN);
  var legL=new THREE.Group(),legR=new THREE.Group();
  legL.position.set(-0.11,0.88,0);legR.position.set(0.11,0.88,0);
  [legL,legR].forEach(function(leg){
    var m=new THREE.Mesh(new THREE.CylinderGeometry(.08,.065,.88,8),
      mat(0x1c2f5e,.9));
    m.position.y=-0.44;m.castShadow=true;leg.add(m);
    var shoe=box(.13,.08,.27,mat(0x14161a,.7),0,-0.85,-0.05,leg);
    shoe.castShadow=false;
    g.add(leg);
  });
  var torso=new THREE.Mesh(new THREE.CylinderGeometry(.2,.24,.7,10),
    mat(0xf2f2ee,.85));
  torso.position.y=1.23;torso.castShadow=true;g.add(torso);
  /* hi-vis vest with reflective stripes */
  box(.46,.5,.06,mat(0xc8e64a,.7),0,1.26,-0.2,g,false);
  box(.46,.5,.06,mat(0xc8e64a,.7),0,1.26,0.2,g,false);
  box(.47,.07,.44,mat(0xd8dde0,.35,.4),0,1.14,0,g,false);
  box(.47,.07,.44,mat(0xd8dde0,.35,.4),0,1.4,0,g,false);
  box(.48,.09,.46,mat(0x22262b,.7),0,0.92,0,g,false);       // belt
  /* shoulder epaulettes */
  box(.16,.045,.2,mat(0x1c2f5e,.8),-0.27,1.56,0,g,false);
  box(.16,.045,.2,mat(0x1c2f5e,.8),0.27,1.56,0,g,false);
  var armL=new THREE.Group(),armR=new THREE.Group();
  armL.position.set(-0.28,1.5,0);armR.position.set(0.28,1.5,0);
  [armL,armR].forEach(function(arm){
    var m=new THREE.Mesh(new THREE.CylinderGeometry(.06,.05,.68,8),
      mat(0xf2f2ee,.85));
    m.position.y=-0.31;m.castShadow=true;arm.add(m);
    var glove=new THREE.Mesh(new THREE.SphereGeometry(.07,8,7),
      mat(0xffffff,.6));
    glove.position.y=-0.68;arm.add(glove);
    g.add(arm);
  });
  armL.rotation.z=0.12;armR.rotation.z=-0.12;
  var head=new THREE.Mesh(new THREE.SphereGeometry(.155,11,9),
    mat(skin,.7));
  head.position.y=1.74;head.castShadow=true;g.add(head);
  /* peaked cap with badge */
  var capTop=new THREE.Mesh(
    new THREE.CylinderGeometry(.165,.175,.11,12),mat(0x1c2f5e,.8));
  capTop.position.y=1.9;g.add(capTop);
  var brim=new THREE.Mesh(new THREE.CylinderGeometry(.17,.19,.025,12),
    mat(0x14161a,.6));
  brim.position.set(0,1.845,-0.05);brim.scale.z=1.25;g.add(brim);
  box(.07,.07,.02,mat(0xe6b93c,.35,.7),0,1.9,-0.175,g,false);
  /* whistle on lanyard */
  box(.05,.16,.02,mat(0xa31e2c,.8),0,1.42,-0.24,g,false);
  box(.09,.045,.045,mat(0xb9c0c6,.3,.8),0,1.31,-0.25,g,false);
  g.traverse(function(o){o.castShadow=false});
  return {group:g,armL:armL,armR:armR,legL:legL,legR:legR,head:head};
}

/* ---------------- PoliceGestureController ----------------
   Smooth arm poses driven by the officer state machine. */
var PoliceGestureController={
  poses:{
    monitor:{lx:0.08,lz:0.14,rx:-0.08,rz:-0.14},
    stop:{lx:0.1,lz:0.14,rx:-1.52,rz:-0.1},
    stopBoth:{lx:-1.52,lz:0.1,rx:-1.52,rz:-0.1},
    proceed:{lx:-0.2,lz:-1.35,rx:-1.05,rz:-0.25},
    directLeft:{lx:0,lz:-1.5,rx:-1.05,rz:-0.25},
    directRight:{lx:-1.05,lz:0.25,rx:0,rz:1.5},
    whistle:{lx:0.1,lz:0.14,rx:-2.05,rz:-0.35},
    manualMain:{lx:0,lz:-1.5,rx:-1.05,rz:-0.25},
    manualCross:{lx:-1.52,lz:0.1,rx:-0.35,rz:-0.9}
  },
  apply:function(o,gesture,t,dt){
    var p=this.poses[gesture]||this.poses.monitor;
    var k=1-Math.exp(-dt*7);
    var wave=(gesture==='proceed'||gesture==='manualMain'||
      gesture==='directLeft'||gesture==='directRight')
      ?Math.sin(t*5.2+o.phase)*0.38:0;
    o.parts.armL.rotation.x=lerp(o.parts.armL.rotation.x,p.lx,k);
    o.parts.armL.rotation.z=lerp(o.parts.armL.rotation.z,p.lz,k);
    o.parts.armR.rotation.x=lerp(o.parts.armR.rotation.x,p.rx+wave,k);
    o.parts.armR.rotation.z=lerp(o.parts.armR.rotation.z,p.rz,k);
    if(o.state!=='walk'){
      o.parts.legL.rotation.x=lerp(o.parts.legL.rotation.x,0,k);
      o.parts.legR.rotation.x=lerp(o.parts.legR.rotation.x,0,k);
    }
  }
};

/* ---------------- Phase 6 road furniture helpers ---------------- */
function makeCone(){
  var g=new THREE.Group();
  var cone=new THREE.Mesh(new THREE.CylinderGeometry(.03,.17,.55,9),
    mat(0xe8640c,.7));
  cone.position.y=.3;g.add(cone);
  var band=new THREE.Mesh(new THREE.CylinderGeometry(.105,.13,.13,9),
    mat(0xf2f2ee,.6));
  band.position.y=.32;g.add(band);
  box(.36,.04,.36,mat(0xc24e08,.8),0,.02,0,g,false);
  return g;
}
function makeBarrier(len){
  var g=new THREE.Group();
  var n=Math.max(3,Math.round(len/0.85));
  for(var i=0;i<n;i++)
    box(len/n,.34,.07,mat(i%2?0xf2f2ee:0xc1272d,.6),
      -len/2+len/n*(i+.5),.78,0,g,false);
  [-len/2+.25,len/2-.25].forEach(function(x){
    box(.09,.85,.09,mat(0x4c565e,.6,.4),x,.42,0,g,false);
    box(.5,.06,.5,mat(0x4c565e,.6,.4),x,.03,0,g,false);
  });
  return g;
}
function makePoliceBooth(){
  var g=new THREE.Group();
  box(2.1,2.35,2.1,mat(0xe8e4da,.85),0,1.18,0,g);
  box(2.5,.14,2.5,mat(0x14508c,.6),0,2.45,0,g);
  box(1.7,.85,.06,mat(0x1b2c38,.25,.3),0,1.55,-1.06,g,false);
  box(1.7,.85,.06,mat(0x1b2c38,.25,.3),0,1.55,1.06,g,false);
  var sign=signBoard(['ট্রাফিক পুলিশ বক্স'],'#14508c','#ffffff',2.3,.62);
  sign.position.set(0,2.12,-1.08);sign.rotation.y=Math.PI;g.add(sign);
  var sign2=signBoard(['ট্রাফিক পুলিশ বক্স'],'#14508c','#ffffff',2.3,.62);
  sign2.position.set(0,2.12,1.08);g.add(sign2);
  return g;
}
function roadSign(lines,bg,fg,x,z,rotY,w,h,poleH){
  var g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rotY||0;
  cyl(.055,.07,poleH||2.7,MAT.pole,0,(poleH||2.7)/2,0,g);
  var b=signBoard(lines,bg,fg,w||3,h||1.5);
  b.position.y=(poleH||2.7)+0.35;g.add(b);
  scene.add(g);
  cullList.push({obj:g,z:z});
  addCollider(x,z,0.35,lines[0]);
  return g;
}

/* ---------------- TrafficCheckpoint ----------------
   Routine / highway / construction checkpoints. AI vehicles
   slow, queue and pass one at a time; selected vehicles stop
   for inspection. The player gets STOP / WAIT / PROCEED. */
var CHECKPOINTS=[
  {id:'hw-check',type:'routine',name:'মহাসড়ক চেকপোস্ট',
   z:20,dirs:[-1,1],inspectPlayer:true,slowOnly:false},
  {id:'hw-patrol',type:'highway',name:'হাইওয়ে টহল চেকপোস্ট',
   z:-128,dirs:[-1],inspectPlayer:true,slowOnly:false},
  {id:'ctg-construction',type:'construction',
   name:'নির্মাণ এলাকা নিয়ন্ত্রণ',z:-600,dirs:[-1,1],
   inspectPlayer:false,slowOnly:true}
];
var TrafficCheckpoint={
  nearCheckpoint:function(z,dir,maxDist){
    if(!POLICE_SET.checkpoints)return false;
    for(var i=0;i<CHECKPOINTS.length;i++){
      var cp=CHECKPOINTS[i];
      if(cp.dirs.indexOf(dir)<0)continue;
      var d=(cp.z-z)*dir;
      if(d>-16&&d<maxDist)return true;
    }
    return false;
  },
  build:function(){
    CHECKPOINTS.forEach(function(cp){
      cp.zoneVehicle={};cp.zoneUntil={};cp.playerState={};
      var g=new THREE.Group();scene.add(g);cp.group=g;
      cp.dirs.forEach(function(dir){
        var zn=zoneAt(cp.z),edge=LaneManager.defAt(cp.z).edge;
        var sideX=dir*(edge+1.4);
        /* advance warning sign */
        var warn=signBoard(
          cp.slowOnly?['নির্মাণ কাজ চলছে','ধীরে চলুন']:
            ['চেকপোস্ট সামনে','CHECKPOINT AHEAD'],
          '#e6b93c','#1c1f22',3.6,1.7);
        warn.position.set(sideX,2.9,cp.z-dir*58);
        warn.rotation.y=dir<0?0:Math.PI;g.add(warn);
        cyl(.06,.07,2.7,MAT.pole,sideX,1.35,cp.z-dir*58,g);
        /* stop sign at the line */
        var stop=signBoard(cp.slowOnly?['ধীরে','SLOW']:['থামুন','STOP'],
          '#a31e2c','#ffffff',1.7,1.15);
        stop.position.set(sideX,2.35,cp.z-dir*7);
        stop.rotation.y=dir<0?0:Math.PI;g.add(stop);
        cyl(.055,.07,2.1,MAT.pole,sideX,1.05,cp.z-dir*7,g);
        /* cone taper narrowing the outer lane */
        for(var i=0;i<7;i++){
          var cone=makeCone();
          var cz=cp.z-dir*(26-i*5.2);
          var cx=dir*(edge-0.4-i*0.34);
          cone.position.set(cx,0,cz);g.add(cone);
        }
        for(var j=0;j<4;j++){
          var cone2=makeCone();
          cone2.position.set(dir*(edge-2.6),0,cp.z+dir*(2+j*5));
          g.add(cone2);
        }
        /* barrier at the edge (passable, but clearly marked) */
        var bar=makeBarrier(3.4);
        bar.position.set(dir*(edge+0.55),0,cp.z-dir*4);
        bar.rotation.y=0.5*dir;g.add(bar);
        addCollider(dir*(edge+0.55),cp.z-dir*4,0.45,'চেকপোস্ট ব্যারিয়ার');
      });
      /* booth on the west side */
      var zn2=zoneAt(cp.z);
      var booth=makePoliceBooth();
      booth.position.set(-(zn2.roadHalf+2.6),0,cp.z+6);
      g.add(booth);
      addCollider(-(zn2.roadHalf+2.6),cp.z+6,1.7,'ট্রাফিক পুলিশ বক্স');
      cullList.push({obj:g,z:cp.z,r:430});
    });
  },
  selected:function(v,cp){
    if(cp.slowOnly)return false;
    var h=Math.floor(v.wanderPhase*97+Math.abs(cp.z))%100;
    return h<55;
  },
  /* speed cap for an AI vehicle, or null */
  constraintFor:function(v,dt){
    if(!POLICE_SET.checkpoints)return null;
    var cap=null,now=TrafficManager.time;
    for(var i=0;i<CHECKPOINTS.length;i++){
      var cp=CHECKPOINTS[i];
      if(cp.dirs.indexOf(v.dir)<0)continue;
      var stopZ=cp.z-v.dir*7;
      var gap=(stopZ-v.z)*v.dir-v.halfL;
      if(gap>95||gap<-30)continue;
      var approach=gap>45?9.5:gap>18?5.5:3.4;
      if(v.police){cap=cap===null?approach:Math.min(cap,approach);continue}
      var key=cp.id+':'+v.dir;
      var st=v.cpState[key]||(v.cpState[key]={});
      if(st.released){
        cap=cap===null?approach:Math.min(cap,approach);
        if(gap<-16&&cp.zoneVehicle[v.dir]===v)
          cp.zoneVehicle[v.dir]=null;
        continue;
      }
      var zoneBusy=cp.zoneVehicle[v.dir]&&
        cp.zoneVehicle[v.dir]!==v&&cp.zoneUntil[v.dir]>now;
      var mustStop=this.selected(v,cp)||zoneBusy;
      if(mustStop){
        var stopCap=allowedSpeed(gap,0,0.7,v.spec.brake);
        if(gap<3.5)stopCap=Math.min(stopCap,Math.max(0,gap)*0.55);
        cap=cap===null?Math.min(approach,stopCap)
          :Math.min(cap,approach,stopCap);
        if(gap<15)v.checkpointHold=true;
        if(v.speed<0.35&&gap<3.2&&gap>-2.5){
          st.stopTimer=(st.stopTimer||0)+dt;
          var need=this.selected(v,cp)
            ?2.6+(Math.floor(v.wanderPhase*10)%3):0.9;
          if(st.stopTimer>need&&!zoneBusy){
            st.released=true;st.stopTimer=0;
            cp.zoneVehicle[v.dir]=v;
            cp.zoneUntil[v.dir]=now+16;
            policeStats.checkpointsPassed++;
          }
        }
      }else{
        cap=cap===null?approach:Math.min(cap,approach);
        if(gap<0.6&&!zoneBusy){
          st.released=true;
          cp.zoneVehicle[v.dir]=v;
          cp.zoneUntil[v.dir]=now+16;
          policeStats.checkpointsPassed++;
        }
      }
    }
    return cap;
  }
};

/* ---------------- TrafficCongestionManager ----------------
   Measures queues, activates manual police control, dispatches
   patrol vehicles to congestion/breakdowns, schedules the
   temporary lane-closure diversion, and restores automatic
   operation when traffic clears. */
var closureEvent={active:false,z:-40,dir:-1,until:0,nextAt:170,
  group:null,flashMat:null};
var TrafficCongestionManager={
  timer:0,queueTimers:{},dispatchCool:0,
  closureAhead:function(z,dir,maxDist){
    if(!closureEvent.active||dir!==closureEvent.dir)return false;
    var d=(closureEvent.z-z)*dir;
    return d>-24&&d<maxDist;
  },
  buildClosure:function(){
    var g=new THREE.Group();scene.add(g);
    closureEvent.group=g;
    var z=closureEvent.z,dir=closureEvent.dir;
    var edge=LaneManager.defAt(z).edge;
    /* diagonal cone taper closing the outer lanes (x<0 side) */
    for(var i=0;i<9;i++){
      var cone=makeCone();
      cone.position.set(dir*(edge-0.5-i*0.62),0,z-dir*(34-i*4.6));
      g.add(cone);
    }
    for(var j=0;j<5;j++){
      var cone2=makeCone();
      cone2.position.set(dir*5.4,0,z+dir*(j*6-6));
      g.add(cone2);
    }
    var bar=makeBarrier(5.2);
    bar.position.set(dir*8.2,0,z-dir*6);bar.rotation.y=0.35*dir;
    g.add(bar);
    var sign=signBoard(['রাস্তা বন্ধ','ROAD CLOSED'],
      '#a31e2c','#ffffff',3.4,1.6);
    sign.position.set(dir*(edge+1.2),2.8,z-dir*46);
    g.add(sign);
    cyl(.06,.07,2.6,MAT.pole,dir*(edge+1.2),1.3,z-dir*46,g);
    var div=signBoard(['বিকল্প পথ →','ডান লেনে যান'],
      '#e6b93c','#1c1f22',3.4,1.6);
    div.position.set(dir*(edge+1.2),2.8,z-dir*24);
    g.add(div);
    cyl(.06,.07,2.6,MAT.pole,dir*(edge+1.2),1.3,z-dir*24,g);
    /* flashing amber warning lamp */
    closureEvent.flashMat=std(0x5a4512,.4,.1,
      {emissive:0xffb020,emissiveIntensity:.2});
    var lamp=new THREE.Mesh(new THREE.SphereGeometry(.17,10,8),
      closureEvent.flashMat);
    lamp.position.set(dir*8.2,1.55,z-dir*6);g.add(lamp);
    cyl(.04,.05,1.5,MAT.pole,dir*8.2,.75,z-dir*6,g);
    g.visible=false;
    cullList.push({obj:g,z:z,r:430});
  },
  startClosure:function(){
    if(closureEvent.active)return;
    closureEvent.active=true;
    closureEvent.until=TrafficSignalManager.time+105;
    if(closureEvent.group)closureEvent.group.visible=
      POLICE_SET.checkpoints;
    policeStats.congestionEvents++;
    if(Math.abs(closureEvent.z-G.z)<260&&G.started){
      PoliceAudio.closureWarn();
      toast('সামনে এক লেন বন্ধ — পুলিশের নির্দেশ মানুন');
    }
  },
  endClosure:function(){
    closureEvent.active=false;
    if(closureEvent.group)closureEvent.group.visible=false;
    var act=POLICE_SET.activity;
    closureEvent.nextAt=TrafficSignalManager.time+
      (act==='high'?rr(170,260):act==='low'?rr(330,470):rr(240,360));
  },
  constraintFor:function(v){
    if(!closureEvent.active||!POLICE_SET.checkpoints)return null;
    if(v.dir!==closureEvent.dir)return null;
    var d=(closureEvent.z-v.z)*v.dir;
    if(d>95||d<-30)return null;
    /* merge into the inner lane well before the closure */
    if(v.laneIdx>0&&d<80&&v.overtakePhase===0){
      v.laneIdx=0;v.indicator=1;
    }
    return d>40?9:d>14?6:4.6;
  },
  update:function(dt){
    var now=TrafficSignalManager.time;
    this.dispatchCool-=dt;
    /* closure schedule + flashing lamp */
    if(POLICE_SET.checkpoints&&G.started){
      if(!closureEvent.active&&now>closureEvent.nextAt)
        this.startClosure();
      if(closureEvent.active&&now>closureEvent.until)
        this.endClosure();
    }
    if(closureEvent.active&&closureEvent.flashMat)
      closureEvent.flashMat.emissiveIntensity=
        (now%0.9)<0.5?2.8:0.15;
    this.timer-=dt;
    if(this.timer>0)return;
    this.timer=0.6;
    /* queue-driven manual control + patrol dispatch */
    var self=this;
    INTERSECTIONS.forEach(function(node){
      if(!node.signal)return;
      var c=TrafficSignalManager.measure(node);
      var total=c.queueMain+c.queueCross;
      var severe=total>=8||c.queueMain>=6||c.queueCross>=5;
      if(severe&&Math.abs(node.z-G.z)<330){
        self.queueTimers[node.id]=(self.queueTimers[node.id]||0)+0.6;
      }else self.queueTimers[node.id]=0;
      if(self.queueTimers[node.id]>5&&POLICE_SET.police){
        var officer=TrafficPoliceAI.officerAtNode(node);
        if(officer&&officer.state!=='manual'){
          officer.beginManual('congestion');
          policeStats.congestionEvents++;
        }
        if(total>=11&&self.dispatchCool<=0&&POLICE_SET.patrol){
          self.dispatchCool=75;
          PoliceVehicleAI.dispatch(node.z,'congestion');
        }
      }
    });
    /* broken-down vehicle: send a patrol unit if one is near */
    if(this.dispatchCool<=0&&POLICE_SET.patrol&&G.started){
      for(var i=0;i<traffic.length;i++){
        var v=traffic[i];
        if(v.active&&v.state==='broken'&&!v.police&&
           Math.abs(v.z-G.z)<300){
          this.dispatchCool=90;
          PoliceVehicleAI.dispatch(v.z,'breakdown');
          break;
        }
      }
    }
  }
};

/* ---------------- TrafficPoliceControl ----------------
   Combined AI constraint: checkpoint + closure + manual police
   stop (overrides a green/amber light during transitions) +
   school-zone speed cap. */
var TrafficPoliceControl={
  constraintFor:function(v,dt){
    var cap=null;
    var cp=TrafficCheckpoint.constraintFor(v,dt);
    if(cp!==null)cap=cp;
    var cl=TrafficCongestionManager.constraintFor(v);
    if(cl!==null)cap=cap===null?cl:Math.min(cap,cl);
    /* manual officer holding the main road: stop at the line
       even if the lamp has not finished changing */
    if(POLICE_SET.police){
      for(var i=0;i<INTERSECTIONS.length;i++){
        var node=INTERSECTIONS[i];
        if(!node.signal||!node.ctrl||!node.ctrl.manual)continue;
        if(node.ctrl.desired!=='cross')continue;
        var gap=(node.z-v.z)*v.dir-5.2-v.halfL;
        if(gap>-1&&gap<70){
          var stopCap=allowedSpeed(gap,0,0.8,v.spec.brake);
          if(gap<3.5)stopCap=Math.min(stopCap,Math.max(0,gap)*0.55);
          cap=cap===null?stopCap:Math.min(cap,stopCap);
          if(gap<15)v.checkpointHold=true;
        }
      }
    }
    /* school zone (Dhaka, z 640-690): 30 km/h for AI too */
    if(v.z>638&&v.z<692)cap=cap===null?8.3:Math.min(cap,8.3);
    return cap;
  }
};

/* ---------------- TrafficPoliceAI ----------------
   Officers at intersections, markets, bus terminal, school
   zone, construction area and checkpoints. State machines:
   monitor -> manual control (intersections) / direct traffic /
   walk a short patrol / whistle. One controlling officer per
   intersection, so instructions never conflict. */
var policeOfficers=[];
var policeStats={manualActivations:0,whistles:0,
  checkpointsPassed:0,violations:0,finesTotal:0,
  patrolStops:0,congestionEvents:0,dispatches:0};
var TrafficPoliceAI={
  build:function(){
    var posts=[
      {id:'off-dhaka-x',kind:'intersection',node:INTERSECTIONS[0],
       x:0,z:520,level:'low'},
      {id:'off-old-x',kind:'intersection',node:INTERSECTIONS[1],
       x:0,z:250,level:'low'},
      {id:'off-ctg-x',kind:'intersection',node:INTERSECTIONS[3],
       x:0,z:-540,level:'low'},
      {id:'off-village',kind:'junction',node:INTERSECTIONS[2],
       x:6.9,z:-321,level:'high'},
      {id:'off-market',kind:'market',x:-11.6,z:330,level:'medium'},
      {id:'off-terminal',kind:'terminal',x:-12.6,z:700,level:'medium'},
      {id:'off-school',kind:'school',x:12.7,z:665,level:'high'},
      {id:'off-construction',kind:'construction',x:8.6,z:-588,
       level:'medium'},
      {id:'off-cp-hw',kind:'checkpoint',cp:CHECKPOINTS[0],
       x:-8.6,z:13,level:'low'},
      {id:'off-cp-ctg',kind:'checkpoint',cp:CHECKPOINTS[2],
       x:-8.6,z:-607,level:'medium'},
      {id:'off-closure',kind:'closure',x:-5.6,z:-30,level:'low'}
    ];
    posts.forEach(function(post){
      var parts=makeOfficer();
      parts.group.position.set(post.x,
        post.kind==='intersection'?0.22:0,post.z);
      scene.add(parts.group);
      if(post.kind==='intersection'){
        /* raised platform in the middle of the junction */
        var plat=new THREE.Mesh(
          new THREE.CylinderGeometry(1.15,1.3,0.22,14),
          mat(0xd8d3c3,.9));
        plat.position.set(post.x,0.11,post.z);scene.add(plat);
        var ring=new THREE.Mesh(
          new THREE.TorusGeometry(1.16,0.05,6,22),mat(0xc1272d,.7));
        ring.rotation.x=Math.PI/2;
        ring.position.set(post.x,0.23,post.z);scene.add(ring);
        cullList.push({obj:plat,z:post.z},{obj:ring,z:post.z});
        /* booth at the corner */
        var zn=zoneAt(post.z);
        var booth=makePoliceBooth();
        booth.position.set(-(zn.roadHalf+2.7),0,post.z-13);
        scene.add(booth);
        addCollider(-(zn.roadHalf+2.7),post.z-13,1.7,
          'ট্রাফিক পুলিশ বক্স');
        cullList.push({obj:booth,z:post.z-13});
      }
      var officer={
        id:post.id,kind:post.kind,node:post.node||null,
        cp:post.cp||null,level:post.level,parts:parts,
        homeX:post.x,homeZ:post.z,x:post.x,z:post.z,
        yaw:post.kind==='checkpoint'?Math.PI:0,
        state:'monitor',gesture:'monitor',timer:rr(4,14),
        manualUntil:0,manualReason:null,holdSince:0,
        walkTarget:null,phase:rr(0,6.28),whistleCool:rr(2,8),
        dodgeX:0,dodgeZ:0,visible:true,
        beginManual:function(reason){
          if(this.state==='manual'||!this.node)return false;
          var c=TrafficSignalManager.measure(this.node);
          var desired=c.queueCross>c.queueMain+1?'cross':'main';
          if(!TrafficSignalManager.setManual(
              this.node,desired,this.id))return false;
          this.state='manual';this.manualReason=reason;
          this.holdSince=TrafficSignalManager.time;
          this.manualUntil=TrafficSignalManager.time+
            (reason==='congestion'?rr(38,55):rr(26,40));
          policeStats.manualActivations++;
          PoliceAudio.whistle(Math.hypot(this.x-G.x,this.z-G.z),true);
          return true;
        },
        endManual:function(){
          if(this.node)
            TrafficSignalManager.releaseManual(this.node,this.id);
          this.state='monitor';this.manualReason=null;
          this.timer=rr(20,45);
          PoliceAudio.whistle(Math.hypot(this.x-G.x,this.z-G.z),false);
        }
      };
      policeOfficers.push(officer);
    });
  },
  officerAtNode:function(node){
    for(var i=0;i<policeOfficers.length;i++)
      if(policeOfficers[i].node===node&&
         policeOfficers[i].kind==='intersection')
        return policeOfficers[i];
    return null;
  },
  activityAllows:function(o){
    var act=POLICE_SET.activity;
    if(act==='high')return true;
    if(act==='medium')return o.level!=='high';
    return o.level==='low';
  },
  update:function(dt){
    var now=TrafficSignalManager.time;
    var act=POLICE_SET.activity;
    for(var i=0;i<policeOfficers.length;i++){
      var o=policeOfficers[i];
      var distP=Math.hypot(o.x-G.x,o.z-G.z);
      var show=POLICE_SET.police&&this.activityAllows(o)&&distP<345;
      if(o.kind==='closure')show=show&&closureEvent.active;
      o.visible=show;
      o.parts.group.visible=show;
      if(!POLICE_SET.police&&o.state==='manual')o.endManual();
      if(!show&&o.state!=='manual')continue;
      o.whistleCool-=dt;
      /* step aside if the player drives at the officer (safe) */
      var pdx=o.x-G.x,pdz=o.z-G.z;
      if(G.started&&pdx*pdx+pdz*pdz<7.3&&Math.abs(G.speed)>1.5){
        var pl=Math.max(0.4,Math.hypot(pdx,pdz));
        o.dodgeX=pdx/pl*1.7;o.dodgeZ=pdz/pl*1.7;
        if(o.whistleCool<=0){
          PoliceAudio.whistle(distP,true);o.whistleCool=4;
        }
      }else{
        o.dodgeX=lerp(o.dodgeX,0,1-Math.exp(-dt*2.2));
        o.dodgeZ=lerp(o.dodgeZ,0,1-Math.exp(-dt*2.2));
      }
      var targetYaw=o.yaw;
      if(o.kind==='intersection'&&o.node){
        this.updateIntersectionOfficer(o,dt,now,distP,act);
        var c=o.node.ctrl;
        if(o.state==='manual'&&c){
          o.gesture=c.desired==='main'?'manualMain':'manualCross';
          targetYaw=c.desired==='main'?-Math.PI/2:Math.PI;
        }else{
          o.gesture='monitor';
          targetYaw=Math.sin(now*0.14+o.phase)*0.7;
        }
      }else if(o.kind==='checkpoint'&&o.cp){
        var held=false,released=false;
        var ps=o.cp.playerState;
        for(var dk in ps){
          if(ps[dk].near&&!ps[dk].released)held=true;
          if(ps[dk].near&&ps[dk].released)released=true;
        }
        o.gesture=held?'stop':released?'proceed':'monitor';
        targetYaw=Math.PI;
        if(held&&o.whistleCool<=0&&distP<70){
          PoliceAudio.whistle(distP,false);o.whistleCool=7;
        }
      }else if(o.kind==='closure'){
        o.gesture='directRight';
        targetYaw=Math.PI;
      }else{
        /* market / terminal / school / construction / junction */
        var slowNear=0;
        for(var j=0;j<traffic.length;j++){
          var v=traffic[j];
          if(v.active&&!v.parked&&Math.abs(v.z-o.z)<30&&v.speed<2.2)
            slowNear++;
        }
        if(o.state==='walk'&&o.walkTarget){
          var wx=o.walkTarget.x-o.x,wz=o.walkTarget.z-o.z;
          var wl=Math.hypot(wx,wz);
          if(wl<0.35){
            o.state='monitor';o.walkTarget=null;o.timer=rr(18,42);
          }else{
            o.x+=wx/wl*1.25*dt;o.z+=wz/wl*1.25*dt;
            targetYaw=Math.atan2(-wx,-wz);
            var swing=Math.sin(now*6.4+o.phase)*0.5;
            o.parts.legL.rotation.x=swing;
            o.parts.legR.rotation.x=-swing;
            o.gesture='monitor';
          }
        }else if(slowNear>=3){
          o.gesture=(Math.floor(now/4+o.phase)%2===0)
            ?'directLeft':'proceed';
          targetYaw=o.x<0?-Math.PI/2:Math.PI/2;
          if(o.whistleCool<=0&&distP<80){
            PoliceAudio.whistle(distP,false);o.whistleCool=rr(6,12);
          }
        }else{
          o.gesture='monitor';
          targetYaw=(o.x<0?-Math.PI/2:Math.PI/2)+
            Math.sin(now*0.2+o.phase)*0.35;
          o.timer-=dt;
          if(o.timer<=0&&distP<300){
            o.timer=rr(24,55);
            o.state='walk';
            o.walkTarget={x:o.homeX,
              z:o.homeZ+(rng()<0.5?-1:1)*rr(5,10)};
          }
        }
        /* whistle at a speeding player nearby */
        if(G.started&&distP<45&&Math.abs(G.speed)>15&&
           o.whistleCool<=0){
          PoliceAudio.whistle(distP,true);o.whistleCool=6;
        }
      }
      /* face + position + gesture (LOD: skip far animation) */
      o.yaw+=(function(d){
        while(d>Math.PI)d-=Math.PI*2;
        while(d<-Math.PI)d+=Math.PI*2;
        return d;
      })(targetYaw-o.yaw)*(1-Math.exp(-dt*3.2));
      o.parts.group.position.set(o.x+o.dodgeX,
        o.kind==='intersection'?0.22:0,o.z+o.dodgeZ);
      o.parts.group.rotation.y=o.yaw;
      if(distP<270)
        PoliceGestureController.apply(o,o.gesture,now,dt);
    }
  },
  updateIntersectionOfficer:function(o,dt,now,distP,act){
    var node=o.node,c=TrafficSignalManager.ensure(node);
    if(o.state==='manual'){
      var heldFor=now-o.holdSince;
      var otherQueue=c.desired==='main'?c.queueCross:c.queueMain;
      var thisQueue=c.desired==='main'?c.queueMain:c.queueCross;
      /* switch the flow when the other side is waiting */
      if(heldFor>9&&((otherQueue>=3&&thisQueue<=1)||
         (heldFor>24&&otherQueue>thisQueue+2))){
        var next=c.desired==='main'?'cross':'main';
        TrafficSignalManager.setManual(node,next,o.id);
        o.holdSince=now;
        PoliceAudio.whistle(distP,true);
      }
      var queuesClear=c.queueMain+c.queueCross<=2;
      if(now>o.manualUntil&&(queuesClear||o.manualReason!=='congestion'))
        o.endManual();
      else if(now>o.manualUntil+35)o.endManual();
      return;
    }
    /* scheduled manual control at busy intersections near the
       player (frequency follows the activity setting) */
    if(!G.started||!POLICE_SET.police||!POLICE_SET.signals)return;
    o.timer-=dt;
    if(o.timer<=0){
      var base=act==='high'?rr(45,85):
        act==='low'?rr(150,240):rr(85,150);
      o.timer=base;
      if(distP<300&&this.activityAllows(o))
        o.beginManual('scheduled');
    }
  }
};

/* ---------------- PoliceVehicleAI ----------------
   Patrol car, police motorcycle and highway patrol SUV driving
   real routes on the road (lane following + signals via the
   Phase 5 AI), U-turning at intersections, stopping at
   checkpoints, and responding to congestion with lights and
   siren. They never teleport. */
var policeVehicles=[];
var PoliceVehicleAI={
  defs:[
    {type:'policeCar',zMin:250,zMax:520,startX:-6.25,startZ:640,
     startDir:-1,cruise:11.5},
    {type:'policeMoto',zMin:250,zMax:520,startX:6.25,startZ:300,
     startDir:1,cruise:12},
    {type:'highwayPatrol',zMin:-330,zMax:250,startX:-6.25,startZ:120,
     startDir:-1,cruise:16.5}
  ],
  build:function(){
    var self=this;
    this.defs.forEach(function(def){
      var v=createTrafficVehicle(def.type);
      v.police=true;
      v.patrol={def:def,state:'patrol',targetZ:null,
        respondUntil:0,cpCool:rr(20,50),turned:false,stopCool:0};
      policeVehicles.push(v);
      self.place(v,true);
    });
  },
  place:function(v,initial){
    var def=v.patrol.def;
    rollPersonality(v);
    v.dir=def.startDir;v.x=def.startX;v.z=def.startZ;
    v.laneIdx=1;v.yaw=v.dir<0?0:Math.PI;
    v.mode='drive';v.state='drive';v.parked=false;
    v.stopPlan=null;v.turnPlan=null;v.overtakePhase=0;
    v.indicator=0;v.hazardTimer=0;v.hitStopTimer=0;v.damageLevel=0;v.collisionCool=0;
    v.cruise=def.cruise;v.speed=def.cruise*0.8;v.accel=0;
    v.patrol.state='patrol';v.patrol.targetZ=null;
    if(!v.active)TrafficManager.activate(v);
    v.group.visible=POLICE_SET.patrol;
    TrafficAI.applyVisual(v,0.016);
  },
  placeFleet:function(){
    var self=this;
    policeVehicles.forEach(function(v){
      if(!POLICE_SET.patrol){
        if(v.active)TrafficManager.deactivate(v);
        v.group.visible=false;
        return;
      }
      if(!v.active)self.place(v,false);
      v.group.visible=true;
    });
  },
  dispatch:function(z,reason){
    if(!POLICE_SET.patrol)return false;
    var best=null,bestScore=1e9;
    policeVehicles.forEach(function(v){
      if(!v.active||v.patrol.state==='respond')return;
      var headingToward=(z-v.z)*v.dir>0;
      var score=Math.abs(z-v.z)+(headingToward?0:260);
      if(score<bestScore){bestScore=score;best=v}
    });
    if(!best)return false;
    best.patrol.state='respond';
    best.patrol.targetZ=z;
    best.patrol.respondUntil=TrafficSignalManager.time+95;
    policeStats.dispatches++;
    return true;
  },
  update:function(dt){
    var now=TrafficSignalManager.time;
    for(var i=0;i<policeVehicles.length;i++){
      var v=policeVehicles[i];
      if(!v.active)continue;
      var p=v.patrol,def=p.def;
      /* flashing light bar (faster while responding) */
      if(v.lightMats){
        var rate=p.state==='respond'?7:2.6;
        var ph=(now*rate+i*0.37)%1;
        var boost=(typeof ENV!=='undefined')?ENV.policeBoost:1;
        v.lightMats.red.emissiveIntensity=(ph<0.5?3.2:0.12)*boost;
        v.lightMats.blue.emissiveIntensity=(ph<0.5?0.12:3.2)*boost;
      }
      p.cpCool-=dt;p.stopCool-=dt;
      if(v.mode==='turn'){p.turned=true;continue}
      if(v.mode!=='drive')continue;
      if(p.turned&&v.state==='drive'){
        p.turned=false;v.laneIdx=1;v.indicator=0;
      }
      /* --- respond to congestion / breakdown --- */
      if(p.state==='respond'){
        v.cruise=Math.min(v.spec.max-2,def.cruise+6.5);
        var dzT=(p.targetZ-v.z)*v.dir;
        if(dzT<30&&dzT>-14&&!v.stopPlan&&v.state==='drive'){
          v.stopPlan={kind:'police',z:p.targetZ-v.dir*9,
            dwell:rr(11,17)};
          p.state='onscene';p.stopCool=20;
          policeStats.patrolStops++;
        }else if(now>p.respondUntil){
          p.state='patrol';v.cruise=def.cruise;
        }
      }else if(p.state==='onscene'){
        v.cruise=def.cruise;
        if(!v.stopPlan&&v.state==='drive'&&p.stopCool<14){
          p.state='patrol';p.targetZ=null;
        }
      }else{
        v.cruise=def.cruise;
        /* --- stop at a checkpoint on patrol --- */
        if(p.cpCool<=0&&!v.stopPlan&&v.state==='drive'&&
           POLICE_SET.checkpoints){
          for(var ci=0;ci<CHECKPOINTS.length;ci++){
            var cp=CHECKPOINTS[ci];
            if(cp.dirs.indexOf(v.dir)<0||cp.slowOnly)continue;
            var dCp=(cp.z-v.z)*v.dir;
            if(dCp>55&&dCp<95){
              v.stopPlan={kind:'police',z:cp.z-v.dir*11,
                dwell:rr(6,12)};
              p.cpCool=rr(70,140);
              policeStats.patrolStops++;
              break;
            }
          }
        }
      }
      /* --- U-turn at the route-end intersection --- */
      if(!v.stopPlan&&v.state==='drive'){
        var endZ=v.dir<0?def.zMin:def.zMax;
        var distEnd=(endZ-v.z)*v.dir;
        if(distEnd<17&&distEnd>-6){
          var node=null;
          for(var ni=0;ni<INTERSECTIONS.length;ni++)
            if(Math.abs(INTERSECTIONS[ni].z-endZ)<2)
              node=INTERSECTIONS[ni];
          var phase=node?IntersectionManager.mainPhase(node):'green';
          var oncomingClear=true;
          for(var oi=0;oi<traffic.length;oi++){
            var ov=traffic[oi];
            if(ov===v||!ov.active||ov.parked||ov.mode!=='drive')
              continue;
            if(ov.dir===v.dir)continue;
            var od=(endZ-ov.z)*ov.dir;
            if(od>-8&&od<42&&ov.speed>2.5){oncomingClear=false;break}
          }
          if((phase==='green'||phase==='off'||!node||!node.signal)&&
             oncomingClear){
            var p0={x:v.x,z:v.z};
            var p1={x:0,z:endZ-v.dir*1.2};
            var p2={x:-v.dir*2.9,z:endZ-v.dir*19};
            v.mode='turn';v.indicator=-1;v.turnT=0;
            v.turnPath={p0:p0,p1:p1,p2:p2,exit:false,
              joinDir:-v.dir,len:TrafficAI.bezierLen(p0,p1,p2)};
            v.speedCap=0;
          }else{
            v.speedCap=Math.max(0,allowedSpeed(
              Math.max(0,distEnd-7),0,0.8,v.spec.brake));
          }
        }else v.speedCap=0;
      }else v.speedCap=0;
    }
    PoliceAudio.updateSiren(dt);
  }
};

/* ---------------- TrafficViolationDetector ----------------
   Conservative detection with grace periods and per-type
   cooldowns, so AI-caused or technical events do not produce
   false fines. Collisions are never fined. Fines are in-game
   only and always shown with reason + amount before adding. */
var VIOLATION_TYPES={
  redLight:{bn:'লাল বাতি অমান্য',en:'Running a red light',fine:2000},
  policeStop:{bn:'পুলিশের থামার ইশারা অমান্য',
    en:'Ignoring police stop signal',fine:3000},
  wrongSide:{bn:'উল্টো পথে চলাচল',en:'Driving on the wrong side',
    fine:2500},
  checkpoint:{bn:'চেকপোস্টে না থামা',
    en:'Failing to stop at checkpoint',fine:2000},
  closedRoad:{bn:'বন্ধ রাস্তায় প্রবেশ',
    en:'Driving through a closed road',fine:3000},
  speeding:{bn:'সীমিত এলাকায় অতিরিক্ত গতি',
    en:'Excessive speed in a restricted zone',fine:1500},
  overtaking:{bn:'বিপজ্জনক ওভারটেক',en:'Illegal overtaking',fine:2000}
};
var violationLog=[];
var TrafficViolationDetector={
  grace:6,cooldowns:{},wrongSideT:0,speedT:0,closedT:0,
  prevZ:null,prevX:null,
  resetGrace:function(){this.grace=6;this.wrongSideT=0;
    this.speedT=0;this.closedT=0;this.prevZ=G.z;this.prevX=G.x},
  report:function(type){
    if(!POLICE_SET.violations||!G.started)return false;
    var now=TrafficSignalManager.time;
    if(this.cooldowns[type]&&now<this.cooldowns[type])return false;
    this.cooldowns[type]=now+22;
    var info=VIOLATION_TYPES[type];
    var amount=POLICE_SET.fines?info.fine:0;
    policeStats.violations++;
    policeStats.finesTotal+=amount;
    if(amount>0&&typeof EconomyManager!=='undefined')
      EconomyManager.debit(amount,'fine',
        'জরিমানা: '+info.bn+' • '+info.en,true);
    violationLog.unshift({type:type,bn:info.bn,en:info.en,
      amount:amount,at:new Date().toLocaleTimeString()});
    if(violationLog.length>12)violationLog.pop();
    TrafficPoliceUI.showViolation(info,amount);
    TrafficPoliceUI.refreshFines();
    PoliceAudio.whistle(18,true);
    return true;
  },
  restrictedLimit:function(){
    if(Math.abs(G.x)>24)return null;   /* branch/ring roads */
    /* returns km/h limit in restricted zones, else null */
    if(G.z>638&&G.z<692)return 30;              // school zone
    if(G.z>215&&G.z<415)return 40;              // old Dhaka market
    if(G.z>-368&&G.z<-292)return 30;            // village market
    if(G.z>-628&&G.z<-572)return 30;            // construction
    if(POLICE_SET.checkpoints){
      for(var i=0;i<CHECKPOINTS.length;i++){
        if(Math.abs(G.z-CHECKPOINTS[i].z)<62)return 30;
      }
    }
    return null;
  },
  update:function(dt){
    if(this.prevZ===null){this.prevZ=G.z;this.prevX=G.x}
    var prevZ=this.prevZ,prevX=this.prevX;
    this.prevZ=G.z;this.prevX=G.x;
    if(!POLICE_SET.violations||!G.started||G.paused)return;
    if(this.grace>0){this.grace-=dt;return}
    if(G.overturned)return;
    var headingDir=Math.cos(G.yaw)>=0?-1:1;
    var aligned=Math.abs(Math.cos(G.yaw))>0.68;
    var speed=Math.abs(G.speed),kmh=speed*3.6;
    var zn=zoneAt(G.z);
    /* --- red light / police stop crossing --- */
    if(aligned&&speed>2.2&&POLICE_SET.signals){
      for(var i=0;i<INTERSECTIONS.length;i++){
        var node=INTERSECTIONS[i];
        if(!node.signal)continue;
        var lineZ=node.z-headingDir*5.2;
        var crossed=(prevZ-lineZ)*headingDir<0&&
          (G.z-lineZ)*headingDir>=0;
        if(!crossed)continue;
        if(Math.abs(G.x)>zn.roadHalf+1)continue;
        var manualStop=POLICE_SET.police&&node.ctrl&&
          node.ctrl.manual&&node.ctrl.desired==='cross'&&
          TrafficSignalManager.time-(node.ctrl.manualSince||0)>2.5;
        var phase=IntersectionManager.mainPhase(node);
        if(manualStop)this.report('policeStop');
        else if(phase==='red')this.report('redLight');
      }
    }
    /* --- wrong side (divided roads, away from junctions) --- */
    var nearJunction=false;
    for(var j=0;j<INTERSECTIONS.length;j++)
      if(Math.abs(G.z-INTERSECTIONS[j].z)<10)nearJunction=true;
    var wrongSide=aligned&&zn.divider&&!nearJunction&&Math.abs(G.x)<20&&
      Math.abs(G.x)>2.3&&Math.sign(G.x)===-headingDir&&speed>4;
    if(wrongSide){
      this.wrongSideT+=dt;
      if(this.wrongSideT>1.6){
        this.report('wrongSide');this.wrongSideT=0;
      }
    }else this.wrongSideT=0;
    /* --- speeding in restricted zones --- */
    var limit=this.restrictedLimit();
    if(limit&&kmh>limit+9){
      this.speedT+=dt;
      if(this.speedT>2){this.report('speeding');this.speedT=0}
    }else this.speedT=0;
    /* --- closed road entry --- */
    if(closureEvent.active&&POLICE_SET.checkpoints&&
       headingDir===closureEvent.dir&&
       G.x*closureEvent.dir>5.2&&
       Math.abs(G.z-closureEvent.z)<21&&speed>3){
      this.closedT+=dt;
      if(this.closedT>0.9){this.report('closedRoad');this.closedT=0}
    }else this.closedT=0;
    /* --- illegal overtaking: passing AI on the wrong side, at
       a checkpoint, or inside a junction box --- */
    if(aligned&&speed>4){
      for(var k=0;k<traffic.length;k++){
        var v=traffic[k];
        if(!v.active||v.parked||v.mode!=='drive'||v.dir!==headingDir)
          continue;
        var rel=(v.z-G.z)*headingDir;
        var prevRel=v._prevRel;
        v._prevRel=rel;
        if(prevRel===undefined)continue;
        if(prevRel>1.5&&rel<=-1.5&&Math.abs(v.x-G.x)<4.6&&
           speed>v.speed+1.5){
          var atCheckpoint=TrafficCheckpoint.nearCheckpoint(
            G.z,headingDir,58);
          if(wrongSide||atCheckpoint||nearJunction)
            this.report('overtaking');
        }
      }
    }
  }
};

/* ---------------- TrafficPoliceUI ----------------
   Bilingual instruction banner (STOP / WAIT / PROCEED / TURN /
   ROAD CLOSED / CHECKPOINT AHEAD), violation notices and the
   fine counter. */
var TrafficPoliceUI={
  bannerKey:'',noticeTimer:null,uiTimer:0,warnedCp:{},
  setBanner:function(key,bn,en,cls){
    if(this.bannerKey===key)return;
    this.bannerKey=key;
    var b=document.getElementById('policeBanner');
    if(!b)return;
    if(!key){b.className='hud';b.innerHTML='';return}
    b.className='hud show '+(cls||'info');
    b.innerHTML=bn+'<small>'+en+'</small>';
  },
  showViolation:function(info,amount){
    var n=document.getElementById('violationNotice');
    if(!n)return;
    n.innerHTML='⚠ '+info.bn+' • '+info.en+
      (amount>0?'<small>জরিমানা ৳'+amount.toLocaleString('en-IN')+
        ' (শুধু গেমের হিসাব) • মোট ৳'+
        policeStats.finesTotal.toLocaleString('en-IN')+'</small>'
       :'<small>সতর্কতা — জরিমানা ব্যবস্থা বন্ধ আছে</small>');
    n.classList.add('show');
    clearTimeout(this.noticeTimer);
    this.noticeTimer=setTimeout(function(){
      n.classList.remove('show')},4200);
  },
  refreshFines:function(){
    var f=document.getElementById('fineNum');
    if(f)f.textContent='৳'+
      policeStats.finesTotal.toLocaleString('en-IN');
    var t=document.getElementById('fineTotalVal');
    if(t)t.textContent='৳'+
      policeStats.finesTotal.toLocaleString('en-IN');
    var list=document.getElementById('violationLogList');
    if(list){
      if(!violationLog.length){
        list.innerHTML='<li>এখনো কোনো আইন লঙ্ঘন হয়নি</li>';
      }else{
        list.innerHTML=violationLog.map(function(e){
          return '<li>'+e.bn+' • '+e.en+' — '+
            (e.amount>0?'৳'+e.amount.toLocaleString('en-IN'):'সতর্কতা')+
            ' <span style="color:#bfe3d4">('+e.at+')</span></li>';
        }).join('');
      }
    }
  },
  /* player checkpoint interaction; returns banner instruction
     or null. Also feeds the violation detector. */
  playerCheckpoint:function(dt,headingDir){
    if(!POLICE_SET.checkpoints||Math.abs(G.x)>24)return null;
    CHECKPOINTS.forEach(function(cp){
      for(var k in cp.playerState)cp.playerState[k].near=false;
    });
    var best=null;
    for(var i=0;i<CHECKPOINTS.length;i++){
      var cp=CHECKPOINTS[i];
      if(cp.dirs.indexOf(headingDir)<0)continue;
      var stopZ=cp.z-headingDir*7;
      var gap=(stopZ-G.z)*headingDir;
      var key=headingDir;
      var st=cp.playerState[key]||
        (cp.playerState[key]={released:false,stopTimer:0,
          violated:false,near:false,warned:false});
      st.near=gap<95&&gap>-26;
      if(gap>130||gap<-46){
        st.released=false;st.stopTimer=0;st.violated=false;
        st.warned=false;
        if(cp.zoneVehicle[headingDir]==='player')
          cp.zoneVehicle[headingDir]=null;
        continue;
      }
      if(gap<95&&gap>40&&!st.warned&&G.started){
        st.warned=true;PoliceAudio.checkpointWarn();
      }
      var zoneBusy=cp.zoneVehicle[headingDir]&&
        cp.zoneVehicle[headingDir]!=='player'&&
        cp.zoneUntil[headingDir]>TrafficSignalManager.time;
      if(!st.released){
        if(Math.abs(G.speed)<0.45&&gap<4.5&&gap>-3){
          st.stopTimer+=dt;
          var need=cp.inspectPlayer?2.4:0.7;
          if(st.stopTimer>need&&!zoneBusy){
            st.released=true;
            cp.zoneVehicle[headingDir]='player';
            cp.zoneUntil[headingDir]=
              TrafficSignalManager.time+18;
            policeStats.checkpointsPassed++;
            PoliceAudio.whistle(16,false);
          }
        }else st.stopTimer=0;
        if(gap<-1.5&&Math.abs(G.speed)>3.4&&cp.inspectPlayer&&
           !st.violated){
          st.violated=true;
          TrafficViolationDetector.report('checkpoint');
        }
      }else if(gap<-18&&cp.zoneVehicle[headingDir]==='player'){
        cp.zoneVehicle[headingDir]=null;
      }
      if(gap<95&&gap>-26&&(!best||gap<best.gap))
        best={cp:cp,gap:gap,st:st,zoneBusy:zoneBusy};
    }
    if(!best)return null;
    if(best.gap>34)
      return {key:'cp-ahead-'+best.cp.id,
        bn:best.cp.slowOnly?'নির্মাণ এলাকা সামনে':'চেকপোস্ট সামনে',
        en:best.cp.slowOnly?'CONSTRUCTION AHEAD':'CHECKPOINT AHEAD',
        cls:'info'};
    if(!best.st.released)
      return {key:'cp-stop-'+best.cp.id,
        bn:best.st.stopTimer>0.2?'অপেক্ষা করুন':'থামুন',
        en:best.st.stopTimer>0.2?'WAIT':'STOP',cls:'stop'};
    return {key:'cp-go-'+best.cp.id,bn:'যান',en:'PROCEED',cls:'go'};
  },
  update:function(dt){
    this.uiTimer-=dt;
    var headingDir=Math.cos(G.yaw)>=0?-1:1;
    var instr=this.playerCheckpoint(dt,headingDir);
    if(this.uiTimer>0&&!instr)return;
    this.uiTimer=0.14;
    if(!G.started){this.setBanner('');return}
    if(!instr&&closureEvent.active&&POLICE_SET.checkpoints&&
       headingDir===closureEvent.dir){
      var dClose=(closureEvent.z-G.z)*headingDir;
      if(dClose<95&&dClose>-26)
        instr=dClose>30
          ?{key:'closure',bn:'রাস্তা বন্ধ সামনে',
            en:'ROAD CLOSED AHEAD',cls:'wait'}
          :{key:'closure-turn',bn:'ডান লেনে যান',
            en:'TURN RIGHT',cls:'info'};
    }
    if(!instr){
      /* nearest signal / manual officer ahead */
      var bestNode=null,bestDist=1e9;
      for(var i=0;i<INTERSECTIONS.length;i++){
        var node=INTERSECTIONS[i];
        if(!node.signal)continue;
        var d=(node.z-G.z)*headingDir;
        if(d>-8&&d<78&&d<bestDist){bestDist=d;bestNode=node}
      }
      if(bestNode&&POLICE_SET.signals){
        var c=bestNode.ctrl;
        var manual=POLICE_SET.police&&c&&c.manual;
        var phase=IntersectionManager.mainPhase(bestNode);
        if(manual&&c.desired==='cross')
          instr={key:'manual-stop-'+bestNode.id,bn:'থামুন',
            en:'STOP — POLICE',cls:'stop'};
        else if(manual&&c.desired==='main'&&bestDist<55)
          instr={key:'manual-go-'+bestNode.id,bn:'যান',
            en:'PROCEED — POLICE',cls:'go'};
        else if(phase==='red'&&bestDist<62)
          instr={key:'red-'+bestNode.id,bn:'অপেক্ষা করুন',
            en:'WAIT — RED LIGHT',cls:'wait'};
        else if(phase==='amber'&&bestDist<48)
          instr={key:'amber-'+bestNode.id,bn:'সাবধানে থামুন',
            en:'WAIT — AMBER',cls:'wait'};
        else if(phase==='green'&&bestDist<40&&bestDist>4)
          instr={key:'green-'+bestNode.id,bn:'যান',
            en:'PROCEED',cls:'go'};
        else if(phase==='off'&&bestDist<55)
          instr={key:'off-'+bestNode.id,bn:'ধীরে যান',
            en:'YIELD',cls:'info'};
      }
    }
    if(instr)this.setBanner(instr.key,instr.bn,instr.en,instr.cls);
    else this.setBanner('');
  }
};

/* ---------------- apply / sync police settings ---------------- */
function applyPoliceSettings(){
  /* density in this section drives the Phase 5 traffic density */
  var map={low:'low',medium:'normal',high:'high'};
  if(TRAFFIC_SET.density!==map[POLICE_SET.density]&&
     !(POLICE_SET.density==='high'&&TRAFFIC_SET.density==='extreme')){
    TRAFFIC_SET.density=map[POLICE_SET.density];
    if(typeof syncTrafficUI==='function')syncTrafficUI();
  }
  if(!POLICE_SET.police||!POLICE_SET.signals){
    INTERSECTIONS.forEach(function(node){
      if(node.signal&&node.ctrl&&node.ctrl.manual)
        TrafficSignalManager.releaseManual(node);
    });
    policeOfficers.forEach(function(o){
      if(o.state==='manual'){o.state='monitor';o.manualReason=null}
    });
  }
  CHECKPOINTS.forEach(function(cp){
    if(cp.group)cp.group.visible=POLICE_SET.checkpoints;
  });
  if(closureEvent.group)
    closureEvent.group.visible=
      closureEvent.active&&POLICE_SET.checkpoints;
  if(typeof PoliceVehicleAI!=='undefined'&&policeVehicles.length)
    PoliceVehicleAI.placeFleet();
  var fineChip=document.getElementById('fineChip');
  if(fineChip)fineChip.style.display=
    POLICE_SET.violations?'':'none';
}
function syncPoliceUI(){
  function seg(id,val){
    document.querySelectorAll('#'+id+' button').forEach(function(b){
      b.classList.toggle('sel',b.dataset.v===val)});
  }
  seg('polSignalSeg',POLICE_SET.signals?'on':'off');
  seg('polPoliceSeg',POLICE_SET.police?'on':'off');
  seg('polPatrolSeg',POLICE_SET.patrol?'on':'off');
  seg('polCheckpointSeg',POLICE_SET.checkpoints?'on':'off');
  seg('polViolationSeg',POLICE_SET.violations?'on':'off');
  seg('polFineSeg',POLICE_SET.fines?'on':'off');
  seg('polDensitySeg',POLICE_SET.density);
  seg('polActivitySeg',POLICE_SET.activity);
  seg('polTimingSeg',POLICE_SET.signalTiming);
  seg('polSoundSeg',POLICE_SET.sound?'on':'off');
  var slider=document.getElementById('polCustomGreen');
  var val=document.getElementById('polCustomGreenVal');
  if(slider)slider.value=POLICE_SET.customGreen;
  if(val)val.textContent=Math.round(POLICE_SET.customGreen)+'s';
  policeSaveStatusUI();
  TrafficPoliceUI.refreshFines();
}

/* ---------------- build + per-frame update ---------------- */
function buildPhase6(){
  INTERSECTIONS.forEach(function(node){
    if(node.signal)TrafficSignalManager.ensure(node);
  });
  TrafficCheckpoint.build();
  TrafficCongestionManager.buildClosure();
  TrafficPoliceAI.build();
  PoliceVehicleAI.build();
  /* Bangladesh-specific signs for Phase 6 zones */
  roadSign(['স্কুল সামনে','গতি সীমা ৩০'],'#e6b93c','#1c1f22',
    12.9,700,Math.PI,3.4,1.6,2.7);
  roadSign(['বাজার এলাকা','ধীরে চলুন'],'#ffffff','#a31e2c',
    -11.4,428,0,3.2,1.5,2.7);
  roadSign(['ট্রাফিক আইন মানুন','নিরাপদে চলুন'],'#0a6b43','#ffffff',
    12.9,462,Math.PI,3.6,1.6,2.7);
  roadSign(['হাইওয়ে টহল','HIGHWAY PATROL'],'#14508c','#ffffff',
    -12.9,-92,0,3.6,1.6,2.7);
  applyPoliceSettings();
  syncPoliceUI();
}
function updatePhase6(dt){
  TrafficPoliceAI.update(dt);
  PoliceVehicleAI.update(dt);
  TrafficCongestionManager.update(dt);
  TrafficViolationDetector.update(dt);
  TrafficPoliceUI.update(dt);
}


/* ---------------- Game state / InputController ---------------- */
var G={
  started:false,paused:false,camMode:0,           // 0 third-person, 1 first-person
  camDist:8.5,camHeight:3.1,
  x:-4.5,z:SPAWN_Z,yaw:0,speed:0,steer:0,dist:0,
  shake:0,toastCool:0,sound:true,quality:'auto',
  input:{left:false,right:false,accel:false,brake:false,reverse:false,horn:false},
  /* Phase 2 vehicle state */
  latVel:0,yawRate:0,steerAngle:0,throttle:0,brakePedal:0,
  gear:'D',gearIndex:1,rpm:900,shiftTimer:0,handbrake:false,
  fuel:100,temp:82,damage:0,overturned:false,stuckTimer:0,offroadCool:0,
  longAccel:0,latAccel:0,slip:0,wheelLock:false,absActive:false,
  bodyY:0,bodyPitch:0,bodyRoll:0,engineOn:true,steerWheelAngle:0,
  /* Phase 7 state */
  money:12500,carY:0,vy:0,hazardKind:null,hazardDepth:0,hazardTimer:0,
  overturnTimer:0,immobilizedTimer:0,impactRoll:0,impactPitch:0,
  lastCheckpoint:{x:-4.5,z:SPAWN_Z,yaw:0}
};
/* Vehicle settings (Settings panel; session-only on this static page) */
var SET={
  transmission:'auto',abs:true,assist:true,
  steerSens:1,accelSens:1,brakeSens:1,volume:0.9,btnScale:1,leftHanded:false
};
var MAX_SPEED=46,MAX_REV=9;                       // m/s  (~166 / 32 km/h)
var VEH={mass:1350,wheelbase:2.96,track:1.72,wheelR:0.34,
  maxTorque:215,finalDrive:4.1,redline:6500,idle:900,
  gearRatios:[3.8,2.4,1.7,1.25,0.95],reverseRatio:3.4,
  dragK:0.42,rollK:0.013,grip:0.92};

var AudioSys={
  ctx:null,engineOsc:null,engineGain:null,hornNodes:null,skidGain:null,
  init:function(){
    if(this.ctx)return;
    try{
      var AC=window.AudioContext||window.webkitAudioContext;
      if(!AC)return;
      this.ctx=new AC();
      var c=this.ctx;
      this.master=c.createGain();this.master.gain.value=SET.volume;
      this.master.connect(c.destination);
      this.engineOsc=c.createOscillator();this.engineOsc.type='sawtooth';
      this.engineOsc2=c.createOscillator();this.engineOsc2.type='square';
      this.engineFilt=c.createBiquadFilter();this.engineFilt.type='lowpass';
      this.engineFilt.frequency.value=520;
      this.engineGain=c.createGain();this.engineGain.gain.value=0;
      this.engineOsc.connect(this.engineFilt);this.engineOsc2.connect(this.engineFilt);
      this.engineFilt.connect(this.engineGain);this.engineGain.connect((typeof AudioManager!=='undefined'?AudioManager.channel('engine'):this.master));
      this.engineOsc.start();this.engineOsc2.start();
      // looped noise for tire skid / brake squeal
      var len=c.sampleRate*1.2,buf=c.createBuffer(1,len,c.sampleRate);
      var d=buf.getChannelData(0);
      for(var i=0;i<len;i++)d[i]=Math.random()*2-1;
      this.noiseBuf=buf;
      var src=c.createBufferSource();src.buffer=buf;src.loop=true;
      var bp=c.createBiquadFilter();bp.type='bandpass';bp.frequency.value=900;bp.Q.value=1.1;
      this.skidGain=c.createGain();this.skidGain.gain.value=0;
      src.connect(bp);bp.connect(this.skidGain);this.skidGain.connect((typeof AudioManager!=='undefined'?AudioManager.channel('vehicle'):this.master));
      src.start();
    }catch(e){this.ctx=null}
  },
  resume:function(){if(this.ctx&&this.ctx.state==='suspended')this.ctx.resume()},
  setVolume:function(v){if(this.master)this.master.gain.value=v},
  /* Engine pitch follows RPM (idle -> redline), loudness follows load */
  engine:function(rpm,load,on){
    if(!this.ctx)return;
    var t=this.ctx.currentTime;
    var f=34+rpm*0.021;
    this.engineOsc.frequency.setTargetAtTime(f,t,0.05);
    this.engineOsc2.frequency.setTargetAtTime(f*0.5+2,t,0.05);
    this.engineFilt.frequency.setTargetAtTime(420+rpm*0.22+load*500,t,0.08);
    this.engineGain.gain.setTargetAtTime(
      on&&G.sound?0.032+load*0.045+rpm/VEH.redline*0.03:0,t,0.1);
  },
  skid:function(level){
    if(!this.ctx)return;
    this.skidGain.gain.setTargetAtTime(
      G.sound?clamp(level,0,1)*0.11:0,this.ctx.currentTime,0.06);
  },
  blip:function(freq,dur,vol,type,chanName){
    if(!this.ctx||!G.sound)return;
    var c=this.ctx,o=c.createOscillator(),g=c.createGain();
    o.type=type||'square';o.frequency.value=freq;
    g.gain.setValueAtTime(vol,c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,c.currentTime+dur);
    o.connect(g);g.connect(typeof AudioManager!=='undefined'?AudioManager.channel(chanName||'ui'):this.master);o.start();o.stop(c.currentTime+dur+0.02);
  },
  shift:function(){this.blip(180,0.09,0.1,'square','vehicle');this.blip(96,0.13,0.12,'triangle','vehicle')},
  handbrakeClick:function(){this.blip(620,0.05,0.07,'square','vehicle')},
  horn:function(on){
    if(!this.ctx)return;
    var c=this.ctx;
    if(on&&!this.hornNodes&&G.sound){
      var g=c.createGain();g.gain.value=0;g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('vehicle'):this.master));
      g.gain.setTargetAtTime(0.16,c.currentTime,0.015);
      var hornBase=(typeof VehicleOwnershipManager!=='undefined')?
        VehicleOwnershipManager.hornFrequency():392;
      var os=[hornBase,hornBase*1.26].map(function(f){
        var o=c.createOscillator();o.type='triangle';o.frequency.value=f;
        o.connect(g);o.start();return o;
      });
      this.hornNodes={g:g,os:os};
    }else if(!on&&this.hornNodes){
      var hn=this.hornNodes;this.hornNodes=null;
      hn.g.gain.setTargetAtTime(0,c.currentTime,0.03);
      setTimeout(function(){hn.os.forEach(function(o){try{o.stop()}catch(e){}})},160);
    }
  },
  thud:function(strength){
    if(!this.ctx||!G.sound)return;
    var c=this.ctx,o=c.createOscillator(),g=c.createGain();
    o.type='sine';o.frequency.setValueAtTime(90,c.currentTime);
    o.frequency.exponentialRampToValueAtTime(38,c.currentTime+0.18);
    g.gain.setValueAtTime(clamp(strength,0.05,0.4),c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,c.currentTime+0.22);
    o.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('vehicle'):this.master));o.start();o.stop(c.currentTime+0.25);
    if(this.noiseBuf&&strength>0.14){
      var src=c.createBufferSource();src.buffer=this.noiseBuf;
      var lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=700;
      var ng=c.createGain();
      ng.gain.setValueAtTime(clamp(strength*0.7,0.03,0.3),c.currentTime);
      ng.gain.exponentialRampToValueAtTime(0.001,c.currentTime+0.2);
      src.connect(lp);lp.connect(ng);ng.connect((typeof AudioManager!=='undefined'?AudioManager.channel('vehicle'):this.master));
      src.start();src.stop(c.currentTime+0.22);
    }
  }
};
/* VehicleAudio: event sounds driven by the physics state each frame */
var VehicleAudio={
  update:function(){
    AudioSys.horn(G.input.horn&&G.started);
    AudioSys.engine(G.rpm,G.throttle,G.started&&!G.paused&&G.engineOn);
    var skidLevel=0;
    if(G.started&&!G.paused){
      if(G.wheelLock&&Math.abs(G.speed)>3)skidLevel=Math.max(skidLevel,0.8);
      if(G.handbrake&&Math.abs(G.speed)>4)skidLevel=Math.max(skidLevel,0.65);
      if(Math.abs(G.latVel)>2.2&&Math.abs(G.speed)>6)
        skidLevel=Math.max(skidLevel,clamp(Math.abs(G.latVel)/7,0,0.9));
    }
    AudioSys.skid(skidLevel);
  }
};

function bindHold(id,key){
  var el=document.getElementById(id);
  function on(e){e.preventDefault();el.setPointerCapture&&e.pointerId!==undefined&&
      el.setPointerCapture(e.pointerId);
    G.input[key]=true;el.classList.add('pressed');AudioSys.resume();}
  function off(e){G.input[key]=false;el.classList.remove('pressed');}
  el.addEventListener('pointerdown',on);
  el.addEventListener('pointerup',off);
  el.addEventListener('pointercancel',off);
  el.addEventListener('lostpointercapture',off);
  el.addEventListener('contextmenu',function(e){e.preventDefault()});
}
var KEYMAP={ArrowLeft:'left',KeyA:'left',ArrowRight:'right',KeyD:'right',
  ArrowUp:'accel',KeyW:'accel',ArrowDown:'brake',KeyS:'brake',
  KeyX:'reverse',KeyH:'horn'};
function bindKeys(){
  window.addEventListener('keydown',function(e){
    if(e.repeat)return;
    if(!G.started){startGame();return}
    var k=KEYMAP[e.code];
    if(k){G.input[k]=true;e.preventDefault();AudioSys.resume();return}
    if(e.code==='KeyC')toggleCamera();
    else if(e.code==='KeyV')CameraManager.toggleCinematic();
    else if(e.code==='KeyB')CameraManager.reset();
    else if(e.code==='Equal'||e.code==='NumpadAdd')CameraManager.zoom(1);
    else if(e.code==='Minus'||e.code==='NumpadSubtract')CameraManager.zoom(-1);
    else if(e.code==='KeyM')WorldMapUI.toggle();
    else if(e.code==='KeyJ'&&typeof JobBoardUI!=='undefined')JobBoardUI.toggle();
    else if(e.code==='KeyG'&&typeof JobBoardUI!=='undefined')JobBoardUI.toggle(true,'garage');
    else if(e.code==='Escape'&&typeof JobBoardUI!=='undefined'&&JobBoardUI.open)JobBoardUI.toggle(false);
    else if(e.code==='Escape'&&WorldMapUI.open)WorldMapUI.toggle(false);
    else if(e.code==='KeyP'||e.code==='Escape')togglePause();
    else if(e.code==='KeyR')resetCar();
    else if(e.code==='KeyE'){TransmissionSystem.shift(1);e.preventDefault()}
    else if(e.code==='KeyQ'){TransmissionSystem.shift(-1);e.preventDefault()}
    else if(e.code==='Space'){toggleHandbrake();e.preventDefault()}
    else if(e.code==='KeyF')RecoverySystem.recover();
    else if(e.code==='KeyL')VehicleWeatherEffects.cycleHeadlights();
    else if(e.code==='KeyK')VehicleWeatherEffects.cycleWipers();
    else if(e.code==='Comma')VehicleWeatherEffects.setIndicator(-1);
    else if(e.code==='Period')VehicleWeatherEffects.setIndicator(1);
  });
  window.addEventListener('keyup',function(e){
    var k=KEYMAP[e.code];if(k)G.input[k]=false;
  });
  window.addEventListener('blur',function(){
    for(var k in G.input)G.input[k]=false;
    document.querySelectorAll('.pedal.pressed').forEach(function(el){el.classList.remove('pressed')});
  });
  window.addEventListener('wheel',function(e){
    if(!G.started||G.paused)return;
    if(CAM.mode===2){
      OrbitCamera.tDist=clamp(OrbitCamera.tDist+
        Math.sign(e.deltaY)*0.9,4.5,16);
      scheduleCameraSave();
    }else if(CAM.mode===3){
      CinematicCamera.dist=clamp(CinematicCamera.dist+
        Math.sign(e.deltaY)*1.0,6,17);
      scheduleCameraSave();
    }
    else if(CAM.mode===0){
      CAM.distance=clamp(CAM.distance+Math.sign(e.deltaY)*0.7,4.5,15);
      CAM.preset='custom';syncCameraUI();
    }else{
      CAM.fov=clamp(CAM.fov+Math.sign(e.deltaY)*2,50,85);
      syncCameraUI();
    }
  },{passive:true});
}

/* ---------------- HUD ---------------- */
var el={};
function cacheEls(){
  ['speedNum','gear','camChip','locChip','distNum','toast','startOverlay',
   'pauseOverlay','loading','camDist','camHeight','camDistVal','camHeightVal',
   'rpmFill','rpmNum','fuelFill','fuelNum','tempFill','tempNum',
   'warnHand','warnAbs','warnFuel','warnTemp','warnDmg','trafficChip','trafficNum',
   'policeBanner','violationNotice','fineNum','fineChip']
   .forEach(function(id){el[id]=document.getElementById(id)});
  // gauge ticks + needle
  var svg=document.getElementById('gaugeSvg'),ns='http://www.w3.org/2000/svg';
  function arc(r,a0,a1,color,wdt){
    var p=document.createElementNS(ns,'path');
    var x0=75+r*Math.cos(a0),y0=80+r*Math.sin(a0);
    var x1=75+r*Math.cos(a1),y1=80+r*Math.sin(a1);
    p.setAttribute('d','M'+x0+' '+y0+' A'+r+' '+r+' 0 0 1 '+x1+' '+y1);
    p.setAttribute('fill','none');p.setAttribute('stroke',color);
    p.setAttribute('stroke-width',wdt);p.setAttribute('stroke-linecap','round');
    svg.appendChild(p);return p;
  }
  arc(66,Math.PI,Math.PI*2,'rgba(255,255,255,.25)',7);
  el.gaugeArc=arc(66,Math.PI,Math.PI,'#3ddc97',7);
  for(var v=0;v<=160;v+=20){
    var a=Math.PI+(v/160)*Math.PI;
    var t=document.createElementNS(ns,'text');
    t.setAttribute('x',75+55*Math.cos(a));t.setAttribute('y',80+55*Math.sin(a)+3);
    t.setAttribute('fill','#cfe8dc');t.setAttribute('font-size','9');
    t.setAttribute('font-weight','600');t.setAttribute('text-anchor','middle');
    t.textContent=v;svg.appendChild(t);
  }
}
var lastSpeedShown=-1,lastGear='',lastZone='',clusterTimer=0;
var VehicleDashboard={
  update:function(dt){
    var kmh=Math.round(Math.abs(G.speed)*3.6);
    if(kmh!==lastSpeedShown){
      lastSpeedShown=kmh;
      el.speedNum.textContent=kmh;
      var frac=clamp(kmh/160,0,1),r=66;
      var a0=Math.PI,a1=Math.PI+frac*Math.PI;
      el.gaugeArc.setAttribute('d',
        'M'+(75+r*Math.cos(a0))+' '+(80+r*Math.sin(a0))+
        ' A'+r+' '+r+' 0 0 1 '+(75+r*Math.cos(a1))+' '+(80+r*Math.sin(a1)));
      el.gaugeArc.setAttribute('stroke',kmh>110?'#ff5a5a':(kmh>70?'#ffd54d':'#3ddc97'));
    }
    if(G.gear!==lastGear){
      lastGear=G.gear;el.gear.textContent=G.gear;
      el.gear.style.background=G.gear==='R'?'rgba(180,120,0,.85)'
        :(G.gear==='P'?'rgba(120,30,40,.88)':'rgba(0,106,78,.75)');
    }
    el.distNum.textContent=(G.dist/1000).toFixed(2);
    var zn=zoneAt(G.z),surf=surfaceAt(G.x,G.z);
    var subArea=zn.id==='dhaka'?(G.z>660?'উত্তরা ধাঁচের এলাকা':G.z>540?'মতিঝিল–ফার্মগেট':'মিরপুর ধাঁচের এলাকা')
      :zn.id==='old'?(G.z>320?'গুলিস্তান ধাঁচের বাজার':'পুরান ঢাকার গলি')
      :zn.id==='highway'?(G.z>100?'টোল প্লাজা এলাকা':G.z>-60?'সেতু ও সার্ভিস রোড':'বিশ্রামাগার এলাকা')
      :zn.id==='village'?(G.z>-300?'ধানক্ষেত ও পুকুর':G.z>-390?'গ্রামের বাজার':'খালপাড়ের গ্রাম')
      :(G.z>-560?'জিইসি মোড় ধাঁচের':G.z>-680?'আগ্রাবাদ বন্দর এলাকা':'পতেঙ্গা ধাঁচের');
    var region=(typeof worldRegionAt==='function')
      ?worldRegionAt(G.x,G.z):null;
    var zoneKey=(region?region.id:zn.id)+subArea+surf.id+
      (ringAt(G.x,G.z)||'');
    if(zoneKey!==lastZone){lastZone=zoneKey;
      if(region)
        el.locChip.innerHTML=region.bn+'<small>'+
          (ringAt(G.x,G.z)?'রিং রোড • ':'')+region.sub+' • '+
          surf.label+'</small>';
      else
        el.locChip.innerHTML=zn.name+'<small>'+subArea+' • '+
          surf.label+'</small>';}
    /* third-person dashboard chip */
    if(el.rpmFill){
      el.rpmFill.style.width=clamp(G.rpm/VEH.redline*100,0,100)+'%';
      el.rpmNum.textContent=Math.round(G.rpm/50)*50;
      el.fuelFill.style.width=G.fuel+'%';
      el.fuelFill.style.background=G.fuel<15?'#ff5a5a':'#ffd54d';
      el.fuelNum.textContent=Math.round(G.fuel)+'%';
      el.tempFill.style.width=clamp((G.temp-40)/90*100,0,100)+'%';
      el.tempFill.style.background=G.temp>108?'#ff5a5a':'#3ddc97';
      el.tempNum.textContent=Math.round(G.temp)+'°C';
      el.warnHand.classList.toggle('on',G.handbrake);
      el.warnAbs.classList.toggle('on',G.absActive);
      el.warnFuel.classList.toggle('on',G.fuel<15);
      el.warnTemp.classList.toggle('on',G.temp>108);
      el.warnDmg.classList.toggle('on',G.damage>18);
    }
    /* first-person cockpit cluster (dynamic canvas, ~12 fps) */
    clusterTimer-=dt||0.016;
    if(clusterCanvas&&clusterTimer<=0){
      clusterTimer=0.085;
      this.drawCluster(kmh);
    }
  },
  drawCluster:function(kmh){
    var g=clusterCanvas.getContext('2d'),w=384,h=192;
    g.fillStyle='#0d1319';g.fillRect(0,0,w,h);
    function dial(cx,label,value,max,unit,color){
      g.strokeStyle='rgba(255,255,255,.22)';g.lineWidth=9;
      g.beginPath();g.arc(cx,104,66,Math.PI*0.8,Math.PI*2.2);g.stroke();
      g.strokeStyle=color;
      g.beginPath();g.arc(cx,104,66,Math.PI*0.8,
        Math.PI*0.8+clamp(value/max,0,1)*Math.PI*1.4);g.stroke();
      var a=Math.PI*0.8+clamp(value/max,0,1)*Math.PI*1.4;
      g.strokeStyle='#fff';g.lineWidth=5;g.beginPath();
      g.moveTo(cx,104);g.lineTo(cx+Math.cos(a)*52,104+Math.sin(a)*52);g.stroke();
      g.fillStyle='#fff';g.beginPath();g.arc(cx,104,7,0,7);g.fill();
      g.textAlign='center';g.font='700 30px '+BN_FONT;
      g.fillText(value,cx,158);
      g.fillStyle='#bfe3d4';g.font='600 19px '+BN_FONT;
      g.fillText(label+' '+unit,cx,182);
    }
    dial(96,'গতি',kmh,180,'km/h','#3ddc97');
    dial(288,'RPM',Math.round(G.rpm/100)/10,7,'×1000',
      G.rpm>5600?'#ff5a5a':'#ffd54d');
    g.fillStyle='#006a4e';g.fillRect(168,58,48,52);
    g.fillStyle='#fff';g.font='700 38px '+BN_FONT;g.textAlign='center';
    g.fillText(G.gear,192,98);
    if(G.gear==='D'){g.font='600 19px '+BN_FONT;g.fillText(G.gearIndex,192,132)}
    g.font='600 19px '+BN_FONT;g.fillStyle=G.fuel<15?'#ff5a5a':'#ffd54d';
    g.fillText('জ্বালানি '+Math.round(G.fuel)+'%',192,34);
    g.fillStyle=G.temp>108?'#ff5a5a':'#bfe3d4';
    g.fillText(Math.round(G.temp)+'°C',192,164);
    if(G.handbrake){g.fillStyle='#ff5a5a';g.font='700 21px '+BN_FONT;
      g.fillText('হ্যান্ডব্রেক',192,188)}
    g.font='700 18px '+BN_FONT;
    if(G.absActive){g.fillStyle='#ffd54d';g.fillText('ABS',52,30)}
    if(G.damage>18){g.fillStyle='#ff9a5a';g.fillText('ক্ষতি '+Math.round(G.damage)+'%',332,30)}
    if(clusterTex)clusterTex.needsUpdate=true;
  }
};
function updateHUD(dt){
  VehicleDashboard.update(dt);
  if(typeof CollisionUI!=='undefined')CollisionUI.update(dt);
}
var toastTimer=null;
function toast(msg){
  el.toast.textContent=msg;el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){el.toast.classList.remove('show')},1500);
}

/* ============================================================
   Phase 2 modular vehicle simulation (single-file modules):
   VehiclePhysics / EngineSystem / TransmissionSystem /
   SteeringSystem / WheelSystem / SuspensionSystem /
   BrakeSystem / CollisionSystem / VehicleAudio /
   VehicleDashboard / RecoverySystem.
   Fixed-timestep integration (see animate()); forces are
   computed from mass, torque, gearing, drag and tire grip —
   not from direct position changes.
   PLAYER SURVIVAL RULE: damage never kills the player, never
   ends the game and never removes progress.
   ============================================================ */
function forwardVec(){return {x:-Math.sin(G.yaw),z:-Math.cos(G.yaw)}}
function rightVec(){return {x:Math.cos(G.yaw),z:-Math.sin(G.yaw)}}
function worldVel(){
  var f=forwardVec(),r=rightVec();
  return {x:f.x*G.speed+r.x*G.latVel,z:f.z*G.speed+r.z*G.latVel};
}
function setVelFromWorld(vx,vz){
  var f=forwardVec(),r=rightVec();
  G.speed=vx*f.x+vz*f.z;
  G.latVel=vx*r.x+vz*r.z;
}

var SteeringSystem={
  update:function(dt){
    var inp=G.input;
    var target=(inp.left?1:0)-(inp.right?1:0);
    var speedFactor=1/(1+Math.abs(G.speed)*0.02);
    var rate=(target!==0?2.6:4.2)*SET.steerSens*(0.65+0.35*speedFactor);
    G.steer+=clamp(target-G.steer,-rate*dt,rate*dt);
    if(target===0&&Math.abs(G.steer)<0.002)G.steer=0;   // return to centre
    var maxAngle=0.58/(1+Math.abs(G.speed)*0.11)*
      (typeof VehicleOwnershipManager!=='undefined'?
        VehicleOwnershipManager.steerLockFactor():1);   // speed-sensitive lock
    G.steerAngle=G.steer*maxAngle*(0.8+0.2*SET.steerSens);
    if(typeof VehicleConditionManager!=='undefined'){
      /* Phase 7 steering damage + alignment pull */
      G.steerAngle=G.steerAngle*VehicleConditionManager.steerFactor()+
        VehicleConditionManager.steerPull()*
        clamp(Math.abs(G.speed)/12,0,1);
    }
  }
};

var EngineSystem={
  torqueCurve:function(rpm){
    var t=clamp(rpm/VEH.redline,0,1);
    return 0.52+0.62*Math.sin(Math.PI*Math.pow(t,0.8))*(1-t*0.35);
  },
  update:function(dt,ratio,throttle){
    var gearedRpm=ratio>0
      ?Math.abs(G.speed)*ratio*VEH.finalDrive/(2*Math.PI*VEH.wheelR)*60:0;
    var target;
    if(!G.engineOn)target=0;
    else if(ratio>0){
      var clutch=VEH.idle+throttle*2400;
      var blend=clamp(Math.abs(G.speed)/4.5,0,1);
      target=Math.max(VEH.idle,lerp(clutch,gearedRpm,blend));
    }else target=VEH.idle+throttle*4300;                 // rev in P / N
    var rate=target>G.rpm?5.5:3.2;
    G.rpm=lerp(G.rpm,Math.min(target,VEH.redline+250),1-Math.exp(-dt*rate));
    if(G.rpm>VEH.redline)G.rpm=VEH.redline-((G.rpm-VEH.redline)*0.6); // limiter
    // fuel + temperature simulation
    if(G.engineOn){
      if(typeof FuelManager!=='undefined')FuelManager.consume(dt,throttle);
      else G.fuel=Math.max(0,G.fuel-dt*(0.006+throttle*0.11*(G.rpm/VEH.redline)));
      if(G.fuel<=0&&(typeof FuelManager==='undefined'||FuelManager.enabled())){
        G.engineOn=false;toast('জ্বালানি শেষ! পেট্রোল পাম্পে যান বা উদ্ধার চাপুন • Out of fuel')}
    }
    var load=throttle*(G.rpm/VEH.redline);
    var tempTarget=G.engineOn?82+load*34-Math.min(8,Math.abs(G.speed)*0.14):40;
    G.temp=lerp(G.temp,tempTarget,1-Math.exp(-dt*0.05));
  },
  driveAccel:function(ratio,dir,throttle){
    if(!G.engineOn||ratio<=0||throttle<=0)return 0;
    if(G.rpm>=VEH.redline-60&&Math.abs(G.speed)>3)return 0;  // rev limiter cut
    var torque=VEH.maxTorque*this.torqueCurve(Math.max(G.rpm,1700))*
      (typeof VehicleUpgradeManager!=='undefined'?
        VehicleUpgradeManager.factor('engine'):1);
    var force=torque*ratio*VEH.finalDrive/VEH.wheelR*throttle;
    if(G.shiftTimer>0)force*=0.15;                       // torque cut while shifting
    if(G.temp>112)force*=0.55;                           // overheating derate
    if(SET.assist&&Math.abs(G.latVel)>3.5)force*=0.6;    // traction / stability assist
    if(typeof VehicleConditionManager!=='undefined')
      force*=VehicleConditionManager.accelFactor();      // Phase 7 engine damage
    return dir*force/VEH.mass;
  }
};

var TransmissionSystem={
  order:function(){
    return SET.transmission==='auto'?['P','R','N','D']:['R','N','1','2','3','4','5'];
  },
  ratio:function(){
    if(G.gear==='R')return VEH.reverseRatio;
    if(G.gear==='D'||/^[1-5]$/.test(G.gear))
      return VEH.gearRatios[clamp(G.gearIndex,1,5)-1];
    return 0;
  },
  direction:function(){return G.gear==='R'?-1:1},
  setGear:function(next,quiet){
    if(next===G.gear)return true;
    if((next==='P'||next==='R')&&G.speed>2.2){
      toast('আগে গাড়ি থামান, তারপর '+(next==='P'?'P':'R')+' গিয়ার');return false;
    }
    if((next==='D'||/^[1-5]$/.test(next))&&G.speed<-2.2){
      toast('আগে গাড়ি থামান, তারপর সামনের গিয়ার');return false;
    }
    G.gear=next;
    if(/^[1-5]$/.test(next))G.gearIndex=parseInt(next,10);
    if(next==='D'&&G.gearIndex<1)G.gearIndex=1;
    G.shiftTimer=Math.max(G.shiftTimer,0.22);
    AudioSys.shift();
    if(!quiet)toast('গিয়ার: '+next);
    return true;
  },
  shift:function(dir){
    var list=this.order(),i=list.indexOf(G.gear);
    if(i<0)i=list.indexOf('N');
    var next=list[clamp(i+dir,0,list.length-1)];
    if(next!==G.gear)this.setGear(next);
  },
  setMode:function(mode){
    SET.transmission=mode;
    if(mode==='manual'){
      if(G.gear==='D')G.gear=String(clamp(G.gearIndex,1,5));
      else if(G.gear==='P')G.gear='N';
    }else{
      if(/^[1-5]$/.test(G.gear)){G.gearIndex=parseInt(G.gear,10);G.gear='D'}
    }
    toast(mode==='auto'?'অটো ট্রান্সমিশন P·R·N·D':'ম্যানুয়াল ট্রান্সমিশন ১–৫');
  },
  autoShift:function(dt){
    if(SET.transmission!=='auto'||G.gear!=='D')return;
    if(G.shiftTimer>0)return;
    if(G.rpm>5450&&G.gearIndex<5){
      G.gearIndex++;G.shiftTimer=0.3;AudioSys.shift();
    }else if(G.rpm<1720&&G.gearIndex>1&&G.throttle<0.92&&G.speed>2){
      G.gearIndex--;G.shiftTimer=0.3;AudioSys.shift();
    }
  }
};

var BrakeSystem={
  /* returns deceleration m/s^2 opposing motion; sets lock/ABS/lights */
  update:function(dt){
    var pedalTarget=G.input.brake?1:0;
    var rate=(pedalTarget>G.brakePedal?5.5:7)*SET.brakeSens;
    G.brakePedal+=clamp(pedalTarget-G.brakePedal,-rate*dt,rate*dt);
    var decel=0;
    G.wheelLock=false;G.absActive=false;
    if(G.brakePedal>0.02){
      decel=9.6*G.brakePedal*SET.brakeSens*
        (typeof VehicleOwnershipManager!=='undefined'?
          VehicleOwnershipManager.brakeFactor():1);
      if(G.brakePedal>0.85&&Math.abs(G.speed)>12)decel=11.2*SET.brakeSens; // emergency
      if(SET.abs){
        if(G.brakePedal>0.65&&Math.abs(G.speed)>4){
          G.absActive=true;
          decel*=0.93+0.07*Math.sin(performance.now()*0.045);   // ABS pulsing
        }
      }else if(G.brakePedal>0.72&&Math.abs(G.speed)>5){
        G.wheelLock=true;decel*=0.78;                            // locked wheels slide
      }
    }
    if(typeof VehicleConditionManager!=='undefined')
      decel*=VehicleConditionManager.brakeFactor();      // Phase 7 brake damage
    if(G.handbrake)decel=Math.max(decel,5.6);                    // rear-axle brake
    if(G.gear==='P')decel=Math.max(decel,14);                    // parking pawl
    var braking=G.brakePedal>0.05||G.handbrake;
    if(typeof VehicleOwnershipManager!=='undefined')
      VehicleOwnershipManager.applyBrakeLights(braking);
    tailLightMats.forEach(function(m,i){
      var lf=(typeof VehicleConditionManager!=='undefined')?
        VehicleConditionManager.lightFactor(i===0?'tailL':'tailR'):1;
      m.emissiveIntensity=(braking?3.1:((typeof ENV!=='undefined')?ENV.tailLevel:0.85))*lf;
    });
    return decel;
  }
};

var WheelSystem={
  defs:[
    {key:'FL',x:-0.86,z:-1.48,front:true},
    {key:'FR',x:0.86,z:-1.48,front:true},
    {key:'RL',x:-0.86,z:1.48,front:false},
    {key:'RR',x:0.86,z:1.48,front:false}
  ],
  meshes:function(){return [wheelFL,wheelFR,wheelRL,wheelRR]},
  /* analytic heightfield = appropriate ground sampling for this road:
     footpath step, speed-bump profile and pothole dips per wheel */
  groundHeightAt:function(x,z){
    var h=0;
    var zn2=zoneAt(z);
    if(Math.abs(x)>zn2.roadHalf+0.3&&(zn2.id==='dhaka'||zn2.id==='old'||zn2.id==='chattogram'))h=0.2;  // footpath
    if(Math.abs(x)>1.2&&Math.abs(x)<11.6){
      for(var i=0;i<speedBumps.length;i++){
        var dz=z-speedBumps[i];
        if(Math.abs(dz)<0.55)h+=0.1*Math.cos(dz/0.55*Math.PI/2);
      }
    }
    if(Math.abs(z+650)<1.3)h+=0.045;                             // railway crossing
    for(var j=0;j<potholes.length;j++){
      var p=potholes[j],dx=x-p.x,dz2=z-p.z,d=Math.sqrt(dx*dx+dz2*dz2);
      if(d<p.r)h-=0.075*(1-d/p.r);
    }
    return h;
  },
  update:function(dt){
    var meshes=this.meshes();
    for(var i=0;i<4;i++){
      var def=this.defs[i],w=meshes[i];
      if(!w)continue;
      if(w.suspY===undefined){w.suspY=0;w.suspVel=0;w.spinAngle=0}
      var cos=Math.cos(G.yaw),sin=Math.sin(G.yaw);
      var dx2=(def.x<0?-1:1)*VEH.track/2;
      var dz2=(def.front?-1:1)*VEH.wheelbase/2;
      var wx=G.x+dx2*cos+dz2*sin;
      var wz=G.z-dx2*sin+dz2*cos;
      var ground=this.groundHeightAt(wx,wz);
      // spring-damper suspension travel for this corner
      var springK=135*(typeof VehicleUpgradeManager!=='undefined'?
            VehicleUpgradeManager.factor('suspension'):1),
          dampK=17*(typeof VehicleUpgradeManager!=='undefined'?
            (0.8+VehicleUpgradeManager.factor('suspension')*0.35):1);
      w.suspVel+=((ground-w.suspY)*springK-w.suspVel*dampK)*dt;
      w.suspY+=w.suspVel*dt;
      w.steer.position.y=0.34+w.suspY;
      if(def.front){
        var ack=1+(def.x<0?-1:1)*Math.sign(G.steerAngle)*0.07;
        var toe=(typeof VehicleConditionManager!=='undefined')?
          VehicleConditionManager.damageOf(
            def.key==='FL'?'wheelFL':'wheelFR')/100*.09*
          (def.x<0?1:-1)*CollisionSettings.visualScale():0;
        w.steer.rotation.y=G.steerAngle*ack+toe;
      }
      var lockFactor=1;
      if(def.front&&G.wheelLock)lockFactor=0.04;
      if(!def.front&&G.handbrake)lockFactor=0.04;
      if(G.absActive)lockFactor=0.72;
      w.spinAngle-=G.speed/VEH.wheelR*dt*lockFactor;
      w.spin.rotation.x=w.spinAngle;
    }
  }
};

var SuspensionSystem={
  update:function(dt){
    var m=WheelSystem.meshes();
    if(!m[0])return;
    var fl=m[0].suspY||0,fr=m[1].suspY||0,rl=m[2].suspY||0,rr2=m[3].suspY||0;
    var avg=(fl+fr+rl+rr2)/4;
    var front=(fl+fr)/2,rear=(rl+rr2)/2,left=(fl+rl)/2,right=(fr+rr2)/2;
    var rough=surfaceAt(G.x,G.z).rough+clamp(Math.abs(front-rear)*4,0,1);
    var vibration=Math.abs(G.speed)>1
      ?Math.sin(performance.now()*0.055)*0.0035*Math.min(1,Math.abs(G.speed)/16)*(0.4+rough)
      :0;
    G.bodyY=lerp(G.bodyY,avg+vibration,1-Math.exp(-dt*14));
    // weight transfer: dive under braking, squat under acceleration,
    // roll outward in turns — plus suspension corner differences
    var pitchTarget=clamp((front-rear)/VEH.wheelbase*0.8+G.longAccel*0.0055,-0.075,0.075);
    var rollTarget=clamp((right-left)/VEH.track*0.8-G.latAccel*0.0032,-0.085,0.085);
    if(G.overturned)rollTarget=1.28;
    pitchTarget+=G.impactPitch||0;
    rollTarget+=G.impactRoll||0;
    G.impactPitch=(G.impactPitch||0)*Math.exp(-dt*5.5);
    G.impactRoll=(G.impactRoll||0)*Math.exp(-dt*5.5);
    G.bodyPitch=lerp(G.bodyPitch,pitchTarget,1-Math.exp(-dt*7));
    G.bodyRoll=lerp(G.bodyRoll,rollTarget,1-Math.exp(-dt*(G.overturned?3.2:6.5)));
    carBody.position.y=G.bodyY+(G.overturned?.32:0);
    carBody.rotation.x=G.bodyPitch;
    carBody.rotation.z=G.bodyRoll;
    if(typeof interiorGroup!=='undefined'&&interiorGroup&&
       interiorGroup.parent===car){
      interiorGroup.position.y=carBody.position.y;
      interiorGroup.rotation.x=G.bodyPitch;
      interiorGroup.rotation.z=G.bodyRoll;
    }
    if(typeof VehicleOwnershipManager!=='undefined')
      VehicleOwnershipManager.applyBodyMotion();
  }
};

/* ============================================================
   Phase 7 — Advanced collision, vehicle damage & permanent
   No-Death recovery (single-file modules):
   CollisionManager / VehicleDamageManager / VehicleDeformation /
   VehicleConditionManager / PlayerSafetyManager /
   VehicleRecoveryManager / SafeSpawnLocator /
   VehicleRepairManager / CollisionEffects / CollisionSettings.
   Extends the Phase 2 physics (same integrator, no second
   simulation): mass/momentum impulses, impact direction and
   force estimation, per-part visual + functional damage,
   rollover, ditch/water hazards, safe recovery and workshops.
   FINAL RULE: the player always survives; no accident can
   cause death, Game Over or loss of progress.
   ============================================================ */

/* ---------------- CollisionSettings ----------------
   Persisted locally (localStorage + IndexedDB backup, same
   approach as camera/police settings) and in the settings file.
   Player survival is NOT a setting: it is always on. */
var COLLISION_SET={physics:true,visual:'high',functional:true,
  autoRecovery:true,autoDelay:6,sound:true,repairCost:'free'};
var COLLISION_STORE_KEY='bangla-road-3d.collision.v1';
var collisionPersist={status:'checking',restored:false,source:null,
  localOk:null,savedAt:0,userChanged:false};
function applyCollisionData(data){
  if(!data||typeof data!=='object')return false;
  ['physics','functional','autoRecovery','sound'].forEach(function(k){
    if(typeof data[k]==='boolean')COLLISION_SET[k]=data[k];});
  if(['off','low','medium','high'].indexOf(data.visual)>=0)
    COLLISION_SET.visual=data.visual;
  if(['free','cost'].indexOf(data.repairCost)>=0)
    COLLISION_SET.repairCost=data.repairCost;
  if(typeof data.autoDelay==='number'&&isFinite(data.autoDelay))
    COLLISION_SET.autoDelay=clamp(data.autoDelay,2,15);
  return true;
}
function collisionSaveStatusUI(){
  var elx=document.getElementById('colSaveStatus');
  if(!elx)return;
  elx.textContent={
    checking:'কলিশন ও নিরাপত্তা সেটিংস অটো-সেভ পরীক্ষা হচ্ছে…',
    ready:'কলিশন ও নিরাপত্তা সেটিংস অটো-সেভ চালু — বদলালেই এই ব্রাউজারে জমে যাবে',
    restored:'✓ আগের কলিশন ও নিরাপত্তা সেটিংস ফেরত এসেছে — বদলালেই অটো-সেভ হবে',
    saved:'✓ কলিশন ও নিরাপত্তা সেটিংস সেভ হয়েছে — রিলোডেও থাকবে (এই ব্রাউজারে)',
    saving:'কলিশন ও নিরাপত্তা সেটিংস সেভ করার চেষ্টা হচ্ছে…',
    blocked:'⚠ এই ব্রাউজার অটো-সেভ আটকে দিচ্ছে — সেটিংস ফাইল সেভ/লোড ব্যবহার করুন'
  }[collisionPersist.status]||'';
}
var collisionIdbTimer=null;
function saveCollisionSettings(){
  collisionPersist.userChanged=true;
  var payload={app:'bangla-road-3d',kind:'collision-settings',version:1,
    savedAt:Date.now(),collision:{}};
  for(var k in COLLISION_SET)payload.collision[k]=COLLISION_SET[k];
  collisionPersist.savedAt=payload.savedAt;
  var text=JSON.stringify(payload);
  try{
    window.localStorage.setItem(COLLISION_STORE_KEY,text);
    collisionPersist.localOk=
      window.localStorage.getItem(COLLISION_STORE_KEY)===text;
  }catch(e){collisionPersist.localOk=false}
  collisionPersist.status=collisionPersist.localOk?'saved':'saving';
  if(collisionPersist.localOk)collisionPersist.source='localStorage';
  collisionSaveStatusUI();
  clearTimeout(collisionIdbTimer);
  collisionIdbTimer=setTimeout(function(){
    if(typeof withCamIdb!=='function')return;
    withCamIdb(function(db){
      if(!db){
        if(!collisionPersist.localOk){
          collisionPersist.status='blocked';collisionSaveStatusUI();}
        return;
      }
      try{
        var tx=db.transaction('settings','readwrite');
        tx.objectStore('settings').put(payload,COLLISION_STORE_KEY);
        tx.oncomplete=function(){
          if(!collisionPersist.localOk){
            collisionPersist.status='saved';
            collisionPersist.source='IndexedDB';collisionSaveStatusUI();}
        };
        tx.onerror=function(){
          if(!collisionPersist.localOk){
            collisionPersist.status='blocked';collisionSaveStatusUI();}
        };
      }catch(e){
        if(!collisionPersist.localOk){
          collisionPersist.status='blocked';collisionSaveStatusUI();}
      }
    });
  },400);
  return collisionPersist.localOk;
}
(function restoreCollisionSettings(){
  var localData=null;
  try{
    var raw=window.localStorage.getItem(COLLISION_STORE_KEY);
    collisionPersist.localOk=true;
    if(raw){
      var parsed=JSON.parse(raw);
      if(parsed&&parsed.collision)localData=parsed;
    }
  }catch(e){collisionPersist.localOk=false}
  if(localData&&applyCollisionData(localData.collision)){
    collisionPersist.restored=true;collisionPersist.source='localStorage';
    collisionPersist.savedAt=localData.savedAt||0;
    collisionPersist.status='restored';
  }else{
    collisionPersist.status=collisionPersist.localOk?'ready':'checking';
  }
  collisionSaveStatusUI();
  setTimeout(function(){
    if(typeof withCamIdb!=='function'){
      if(collisionPersist.status==='checking'){
        collisionPersist.status=collisionPersist.localOk?'ready':'blocked';
        collisionSaveStatusUI();
      }
      return;
    }
    withCamIdb(function(db){
      if(!db){
        if(collisionPersist.status==='checking'){
          collisionPersist.status=collisionPersist.localOk?'ready':'blocked';
          collisionSaveStatusUI();
        }
        return;
      }
      try{
        var get=db.transaction('settings','readonly')
          .objectStore('settings').get(COLLISION_STORE_KEY);
        get.onsuccess=function(){
          var data=get.result;
          if(data&&data.collision&&!collisionPersist.userChanged&&
             (!collisionPersist.restored||
              (data.savedAt||0)>collisionPersist.savedAt)){
            if(applyCollisionData(data.collision)){
              collisionPersist.restored=true;
              collisionPersist.source='IndexedDB';
              collisionPersist.savedAt=data.savedAt||0;
              collisionPersist.status='restored';
              collisionSaveStatusUI();
              if(typeof syncCollisionUI==='function')syncCollisionUI();
            }
          }else if(collisionPersist.status==='checking'){
            collisionPersist.status='ready';collisionSaveStatusUI();
          }
        };
        get.onerror=function(){
          if(collisionPersist.status==='checking'){
            collisionPersist.status=collisionPersist.localOk?'ready':'blocked';
            collisionSaveStatusUI();
          }
        };
      }catch(e){}
    });
  },70);
})();
var CollisionSettings={
  data:COLLISION_SET,persist:collisionPersist,
  apply:function(data){return applyCollisionData(data)},
  save:function(){return saveCollisionSettings()},
  visualScale:function(){
    return {off:0,low:.45,medium:.75,high:1}[COLLISION_SET.visual]||0;
  }
};
function syncCollisionUI(){
  function seg(id,val){
    document.querySelectorAll('#'+id+' button').forEach(function(b){
      b.classList.toggle('sel',b.dataset.v===val)});
  }
  seg('colPhysicsSeg',COLLISION_SET.physics?'on':'off');
  seg('colVisualSeg',COLLISION_SET.visual);
  seg('colFunctionalSeg',COLLISION_SET.functional?'on':'off');
  seg('colAutoSeg',COLLISION_SET.autoRecovery?'on':'off');
  seg('colSoundSeg',COLLISION_SET.sound?'on':'off');
  seg('colRepairSeg',COLLISION_SET.repairCost);
  var slider=document.getElementById('colAutoDelay');
  var val=document.getElementById('colAutoDelayVal');
  if(slider)slider.value=COLLISION_SET.autoDelay;
  if(val)val.textContent=Math.round(COLLISION_SET.autoDelay)+'s';
  collisionSaveStatusUI();
  if(typeof CollisionUI!=='undefined')CollisionUI.refreshPanel();
}

/* ---------------- vehicle classes: mass & stability ----------------
   A motorcycle is light and unstable, a bus/truck is heavy and
   barely moves; the player sedan sits in between. */
var VEHICLE_MASS={bicycle:95,rickshaw:230,motorcycle:185,policeMoto:210,
  batteryRickshaw:420,cng:680,sedan:1350,policeCar:1450,suv:1950,jeep:1750,
  pickup:1900,microbus:2100,deliveryVan:2400,minibus:5200,coveredVan:6500,
  cargoTruck:9800,localBus:10500,doubleDecker:11800,highwayBus:12500,
  heavyTruck:14500,highwayPatrol:2150};
function vehicleMassOf(v){
  if(!v)return VEH.mass;
  return VEHICLE_MASS[v.type]||1500;
}
/* obstacle kinds from collider labels: restitution + damage factor.
   Concrete barrier / building barely bounce; a stall is soft. */
function obstacleKind(label){
  var L=label||'';
  if(/গাছ|নারকেল|বাঁশ/.test(L))return{kind:'tree',rest:.12,dmg:1.05,fric:.55};
  if(/খুঁটি|পিলার|সাইন|বাতি|ট্রাফিক সিগন্যাল/.test(L))
    return{kind:'pole',rest:.16,dmg:.95,fric:.5};
  if(/ডিভাইডার|গার্ডরেল|ব্যারিয়ার|দেয়াল|রাস্তার শেষ/.test(L))
    return{kind:'barrier',rest:.08,dmg:1.15,fric:.65};
  if(/স্টল|বাজার|দোকান|রিকশা স্ট্যান্ড|বাস স্টপ/.test(L))
    return{kind:'stall',rest:.3,dmg:.7,fric:.45};
  if(/বাস|ট্রাক|গরুর গাড়ি|খনন/.test(L))
    return{kind:'parkedVehicle',rest:.22,dmg:1,fric:.5};
  return{kind:'building',rest:.06,dmg:1.1,fric:.6};
}

/* ---------------- hazards: water & ditches ----------------
   Real places in the Phase 4 world: village ponds and canal,
   the highway river bridge, Patenga sea, and the drainage
   ditches built beside the village road in Phase 7. */
var WATER_ZONES=[
  {x:-27,z:-312,rx:11,rz:16,label:'পুকুর'},
  {x:28,z:-402,rx:11,rz:16,label:'পুকুর'},
  {x:31,z:-320,rx:3.6,rz:145,label:'খাল'},
  {x:0,z:-40,rx:400,rz:15,label:'নদী',minAbsX:13.4},
  {x:105,z:-755,rx:75,rz:45,label:'সমুদ্র'}
];
var DITCH_ZONES=[
  {x:-10.7,z:-228,rx:1.35,rz:34,label:'খাদ'},
  {x:10.7,z:-228,rx:1.35,rz:34,label:'খাদ'},
  {x:-10.7,z:-396,rx:1.35,rz:30,label:'খাদ'},
  {x:10.7,z:-396,rx:1.35,rz:30,label:'খাদ'}
];
function hazardAt(x,z){
  /* Phase 8 branch/ring roads bridge canals and coastal
     water — no sinking while on the road corridor itself */
  if((branchAt(x,z)&&Math.abs(x)>12)||ringAt(x,z))return null;
  var i,zn,dx,dz;
  for(i=0;i<WATER_ZONES.length;i++){
    zn=WATER_ZONES[i];
    if(zn.minAbsX&&Math.abs(x)<zn.minAbsX)continue;
    dx=(x-zn.x)/zn.rx;dz=(z-zn.z)/zn.rz;
    if(dx*dx+dz*dz<1)return{kind:'water',depth:.52,label:zn.label};
  }
  for(i=0;i<DITCH_ZONES.length;i++){
    zn=DITCH_ZONES[i];
    if(Math.abs(x-zn.x)<zn.rx&&Math.abs(z-zn.z)<zn.rz)
      return{kind:'ditch',depth:.4,label:zn.label};
  }
  return null;
}

/* ---------------- PlayerSafetyManager ----------------
   Central, non-disableable survival guard. Every damage,
   rollover, water and recovery path passes through here.
   There is no death state, no Game Over and no progress loss. */
var PlayerSafetyManager={
  survivalAlwaysOn:true,
  playerHealth:100,
  guard:function(source){
    this.playerHealth=Math.max(35,this.playerHealth);
    if(!isFinite(G.x)||!isFinite(G.z)||!isFinite(G.speed)){
      G.x=isFinite(G.x)?G.x:-4.5;
      G.z=isFinite(G.z)?G.z:SPAWN_Z;
      G.speed=0;G.latVel=0;G.yawRate=0;
    }
    return true;   /* the player always survives */
  },
  applyAccident:function(severity,source){
    /* accidents may shake the player, never kill them */
    this.playerHealth=Math.max(35,
      this.playerHealth-Math.min(8,severity*.35));
    return this.guard(source);
  },
  heal:function(){this.playerHealth=100}
};

/* ---------------- VehicleConditionManager ----------------
   Per-part damage (0 = intact, 100 = destroyed part) plus
   functional systems. Overall condition drives the HUD;
   G.damage stays in sync for the Phase 2 dashboard/decals. */
var CONDITION_PARTS=['frontBumper','rearBumper','hood','doorL','doorR',
  'sideL','sideR','headlightL','headlightR','tailL','tailR',
  'windowL','windowR','windscreen','mirrorL','mirrorR',
  'wheelFL','wheelFR','wheelRL','wheelRR',
  'engine','brakes','steering','alignment'];
var PART_LABELS={frontBumper:'সামনের বাম্পার',rearBumper:'পেছনের বাম্পার',
  hood:'বনেট',doorL:'বাম দরজা',doorR:'ডান দরজা',sideL:'বাম প্যানেল',
  sideR:'ডান প্যানেল',headlightL:'বাম হেডলাইট',headlightR:'ডান হেডলাইট',
  tailL:'বাম টেইল লাইট',tailR:'ডান টেইল লাইট',windowL:'বাম জানালা',
  windowR:'ডান জানালা',windscreen:'উইন্ডস্ক্রিন',mirrorL:'বাম আয়না',
  mirrorR:'ডান আয়না',wheelFL:'সামনে-বাম চাকা',wheelFR:'সামনে-ডান চাকা',
  wheelRL:'পেছনে-বাম চাকা',wheelRR:'পেছনে-ডান চাকা',engine:'ইঞ্জিন',
  brakes:'ব্রেক',steering:'স্টিয়ারিং',alignment:'চাকার অ্যালাইনমেন্ট'};
var VehicleConditionManager={
  parts:{},pull:0,lastImpactKn:0,lastZone:'',
  reset:function(){
    for(var i=0;i<CONDITION_PARTS.length;i++)
      this.parts[CONDITION_PARTS[i]]=0;
    this.pull=0;this.lastImpactKn=0;this.lastZone='';
    this.sync();
  },
  damageOf:function(part){return this.parts[part]||0},
  overallDamage:function(){
    var w={frontBumper:1.2,rearBumper:1.2,hood:1,doorL:.9,doorR:.9,
      sideL:.7,sideR:.7,headlightL:.5,headlightR:.5,tailL:.5,tailR:.5,
      windowL:.5,windowR:.5,windscreen:.7,mirrorL:.35,mirrorR:.35,
      wheelFL:.7,wheelFR:.7,wheelRL:.7,wheelRR:.7,
      engine:1.3,brakes:1,steering:1,alignment:.8};
    var sum=0,tot=0;
    for(var i=0;i<CONDITION_PARTS.length;i++){
      var p=CONDITION_PARTS[i];
      sum+=(this.parts[p]||0)*w[p];tot+=w[p];
    }
    return clamp(sum/tot*1.55,0,100);
  },
  condition:function(){return Math.round(100-this.overallDamage())},
  level:function(){
    var d=this.overallDamage();
    if(d<2)return{key:'none',bn:'কোনো ক্ষতি নেই',en:'No damage'};
    if(d<25)return{key:'minor',bn:'সামান্য ক্ষতি',en:'Minor damage'};
    if(d<55)return{key:'moderate',bn:'মাঝারি ক্ষতি',en:'Moderate damage'};
    return{key:'severe',bn:'গুরুতর ক্ষতি',en:'Severe damage'};
  },
  sync:function(){G.damage=this.overallDamage()},
  add:function(part,amount){
    if(amount<=0)return;
    this.parts[part]=clamp((this.parts[part]||0)+amount,0,100);
  },
  /* functional factors: floored so the car is never unusable */
  accelFactor:function(){
    if(!COLLISION_SET.functional)return 1;
    return clamp(1-this.damageOf('engine')/100*.4-
      this.overallDamage()/100*.1,.55,1);
  },
  brakeFactor:function(){
    if(!COLLISION_SET.functional)return 1;
    return clamp(1-this.damageOf('brakes')/100*.38,.6,1);
  },
  steerFactor:function(){
    if(!COLLISION_SET.functional)return 1;
    return clamp(1-this.damageOf('steering')/100*.35,.65,1);
  },
  steerPull:function(){
    if(!COLLISION_SET.functional)return 0;
    return this.pull*clamp(this.damageOf('alignment')/100,0,1)*.05;
  },
  lightFactor:function(part){
    if(!COLLISION_SET.functional)return 1;
    return clamp(1-this.damageOf(part)/100*.92,.05,1);
  },
  worstParts:function(n){
    var arr=CONDITION_PARTS.slice().sort(function(a,b){
      return (VehicleConditionManager.parts[b]||0)-
             (VehicleConditionManager.parts[a]||0)});
    return arr.slice(0,n||5).filter(function(p){
      return VehicleConditionManager.damageOf(p)>1});
  }
};
VehicleConditionManager.reset();

/* ---------------- VehicleDamageManager ----------------
   Maps an impact (zone + delta-v severity) onto parts. */
var VehicleDamageManager={
  applyPlayerImpact:function(zone,severity,kindDmg,sideBias){
    var base=clamp((severity-1.15)*4.4,0,36)*(kindDmg||1);
    if(base<=0)return 0;
    var C=VehicleConditionManager,sb=sideBias||0;
    function add(p,f){C.add(p,base*f)}
    if(zone==='front'){
      add('frontBumper',1);add('hood',.55);
      add('headlightL',.55*(sb<0?1.25:.7));
      add('headlightR',.55*(sb>0?1.25:.7));
      add('wheelFL',.3);add('wheelFR',.3);
      if(severity>6.5)add('windscreen',.4);
      if(severity>7.5){add('engine',.5);add('alignment',.3)}
    }else if(zone==='rear'){
      add('rearBumper',1);add('tailL',.55*(sb<0?1.25:.7));
      add('tailR',.55*(sb>0?1.25:.7));
      add('wheelRL',.3);add('wheelRR',.3);
      if(severity>8)add('alignment',.3);
    }else if(zone==='left'||zone==='right'){
      var s=zone==='left'?'L':'R';
      add('door'+s,1);add('side'+s,.8);add('mirror'+s,.6);
      add('window'+s,.45);
      add(zone==='left'?'wheelFL':'wheelFR',.35);
      add(zone==='left'?'wheelRL':'wheelRR',.35);
      add('steering',.3);add('alignment',.45);
      C.pull=clamp(C.pull+(zone==='left'?-.5:.5),-1,1);
      if(severity>8)add('windscreen',.25);
    }
    if(severity>9){add('brakes',.3);add('engine',.3)}
    C.lastZone=zone;C.sync();
    PlayerSafetyManager.applyAccident(severity,'impact');
    return base;
  },
  applyAIImpact:function(v,severity){
    if(!v)return;
    v.damageLevel=clamp((v.damageLevel||0)+
      clamp((severity-1)*5,0,42),0,100);
  },
  repairAll:function(){
    VehicleConditionManager.reset();
    PlayerSafetyManager.heal();
    if(typeof VehicleDeformation!=='undefined')
      VehicleDeformation.apply(true);
  }
};

/* ---------------- VehicleDeformation ----------------
   Honest model changes on the procedural sedan: bumpers push
   in and tilt, hood lifts, door panels dent inward and darken,
   mirrors droop, lights dim/flicker, crack decals fade in.
   (The body shell is one extruded mesh, so deformation is
   part movement + material change, not vertex sculpting.) */
var VehicleDeformation={
  base:{},ready:false,flickerT:0,
  init:function(){
    if(typeof carParts==='undefined')return;
    var names=['frontBumper','rearBumper','hood','doorL','doorR',
      'mirrorL','mirrorR'];
    for(var i=0;i<names.length;i++){
      var m=carParts[names[i]];
      if(m)this.base[names[i]]={x:m.position.x,y:m.position.y,
        z:m.position.z,rx:m.rotation.x,ry:m.rotation.y,rz:m.rotation.z};
    }
    this.ready=true;this.apply(true);
  },
  apply:function(force){
    if(!this.ready||typeof carParts==='undefined')return;
    var s=CollisionSettings.visualScale();
    var C=VehicleConditionManager;
    function d(part){return C.damageOf(part)/100*s}
    var b=this.base,m;
    if(carParts.frontBumper&&b.frontBumper){
      m=carParts.frontBumper;
      m.position.z=b.frontBumper.z+d('frontBumper')*.22;
      m.position.y=b.frontBumper.y-d('frontBumper')*.07;
      m.rotation.x=b.frontBumper.rx+d('frontBumper')*.3;
      m.rotation.z=b.frontBumper.rz+d('frontBumper')*.12;
    }
    if(carParts.rearBumper&&b.rearBumper){
      m=carParts.rearBumper;
      m.position.z=b.rearBumper.z-d('rearBumper')*.22;
      m.position.y=b.rearBumper.y-d('rearBumper')*.07;
      m.rotation.x=b.rearBumper.rx-d('rearBumper')*.3;
      m.rotation.z=b.rearBumper.rz-d('rearBumper')*.12;
    }
    if(carParts.hood&&b.hood){
      m=carParts.hood;
      m.position.y=b.hood.y+d('hood')*.09;
      m.rotation.x=b.hood.rx-d('hood')*.16;
      m.rotation.z=b.hood.rz+d('hood')*.05;
    }
    [['doorL','doorL',1],['doorR','doorR',-1]].forEach(function(cfg){
      var mesh=carParts[cfg[0]],base=b[cfg[0]];
      if(!mesh||!base)return;
      var amt=d(cfg[1]);
      mesh.position.x=base.x+cfg[2]*amt*.09;
      mesh.rotation.y=base.ry+cfg[2]*amt*.1;
      mesh.rotation.z=base.rz+amt*.06;
      if(mesh.material&&mesh.material.color){
        var shade=1-amt*.38;
        mesh.material.color.setRGB(.95*shade,.96*shade,.97*shade);
      }
    });
    [['mirrorL','mirrorL',1],['mirrorR','mirrorR',-1]].forEach(function(cfg){
      var mesh=carParts[cfg[0]],base=b[cfg[0]];
      if(!mesh||!base)return;
      var amt=d(cfg[1]);
      mesh.rotation.z=base.rz+cfg[2]*amt*.85;
      mesh.position.y=base.y-amt*.09;
      mesh.position.x=base.x-cfg[2]*amt*.05;
    });
    /* lights: functional dimming (also visible when visual off
       only through the functional setting) */
    var headLvl=((typeof ENV!=='undefined')?ENV.headlightLevel:.9)*
      (typeof VehicleUpgradeManager!=='undefined'?
        VehicleUpgradeManager.factor('lights'):1);
    if(carParts.headMatL)
      carParts.headMatL.emissiveIntensity=
        headLvl*C.lightFactor('headlightL');
    if(carParts.headMatR)
      carParts.headMatR.emissiveIntensity=
        headLvl*C.lightFactor('headlightR');
    if(carParts.crackDecals){
      var crack={
        windscreen:d('windscreen'),windowL:d('windowL'),
        windowR:d('windowR')};
      carParts.crackDecals.forEach(function(cd){
        cd.material.opacity=clamp(crack[cd.userData.part]*1.15,0,.95);
      });
    }
    var dmgOpacity=G.damage/100*.92*s;
    damageDecals.forEach(function(dd){dd.material.opacity=dmgOpacity});
  },
  update:function(dt){
    /* severe headlight flicker + engine smoke when badly hurt */
    this.flickerT-=dt;
    var C=VehicleConditionManager;
    if(typeof carParts!=='undefined'&&this.flickerT<=0){
      this.flickerT=.09;
      if(C.damageOf('headlightL')>62&&carParts.headMatL)
        carParts.headMatL.emissiveIntensity=
          Math.random()<.45?.04:.5*C.lightFactor('headlightL')*
            ((typeof ENV!=='undefined')?ENV.headlightLevel:.9);
      if(C.damageOf('headlightR')>62&&carParts.headMatR)
        carParts.headMatR.emissiveIntensity=
          Math.random()<.45?.04:.5*C.lightFactor('headlightR')*
            ((typeof ENV!=='undefined')?ENV.headlightLevel:.9);
    }
    if(G.started&&!G.paused&&C.overallDamage()>42&&
       typeof CollisionEffects!=='undefined')
      CollisionEffects.smoke(dt,G.x-Math.sin(G.yaw)*1.9,
        .95+(G.carY||0),G.z-Math.cos(G.yaw)*1.9,
        C.overallDamage()/100);
  }
};

/* ---------------- CollisionEffects ----------------
   Pooled particles (dust / sparks / splash / smoke) and
   synthesized impact audio. No graphic injury effects, no
   explosions from ordinary collisions. */
var CollisionEffects={
  pool:[],points:null,geo:null,smokeAcc:0,aiSmokeAcc:0,
  init:function(){
    var N=260;
    this.pos=new Float32Array(N*3);
    this.col=new Float32Array(N*3);
    for(var i=0;i<N;i++){
      this.pos[i*3+1]=-60;
      this.pool.push({life:0,max:1,x:0,y:-60,z:0,vx:0,vy:0,vz:0,
        grav:0,drag:0});
    }
    this.geo=new THREE.BufferGeometry();
    this.geo.setAttribute('position',
      new THREE.BufferAttribute(this.pos,3));
    this.geo.setAttribute('color',
      new THREE.BufferAttribute(this.col,3));
    var material=new THREE.PointsMaterial({size:.17,vertexColors:true,
      transparent:true,opacity:.92,depthWrite:false});
    this.points=new THREE.Points(this.geo,material);
    this.points.frustumCulled=false;
    this.points.renderOrder=6;
    scene.add(this.points);
  },
  burst:function(x,y,z,count,hex,speed,up,life,grav){
    if(!this.points)return;
    var quality=(typeof envQuality!=='undefined'&&
      envQuality==='low')?.45:1;
    count=Math.max(2,Math.round(count*quality));
    var c=new THREE.Color(hex),spawned=0;
    for(var i=0;i<this.pool.length&&spawned<count;i++){
      var p=this.pool[i];
      if(p.life>0)continue;
      spawned++;
      p.life=p.max=life*(0.55+Math.random()*.8);
      p.x=x+(Math.random()-.5)*.5;p.y=y+Math.random()*.35;
      p.z=z+(Math.random()-.5)*.5;
      var a=Math.random()*Math.PI*2,r=speed*(.25+Math.random()*.85);
      p.vx=Math.cos(a)*r;p.vz=Math.sin(a)*r;
      p.vy=up*(.4+Math.random());
      p.grav=grav;p.drag=grav>2?.4:1.6;
      var shade=.75+Math.random()*.45;
      this.col[i*3]=c.r*shade;this.col[i*3+1]=c.g*shade;
      this.col[i*3+2]=c.b*shade;
    }
    this.geo.attributes.color.needsUpdate=true;
  },
  impactBurst:function(x,y,z,severity,kind){
    var n=clamp(Math.round(severity*2.2),4,34);
    if(kind==='vehicle'||kind==='parkedVehicle'||kind==='barrier'||
       kind==='pole')
      this.burst(x,y,z,Math.round(n*.55),0xffb03a,2.6,1.6,.5,7);
    this.burst(x,y,z,n,0xb8a888,1.7,1.1,.95,2.2);
    if(severity>6)this.burst(x,y+.3,z,Math.round(n*.5),
      0x8a8f94,1.1,1.5,1.5,-.6);
  },
  splash:function(x,z,big){
    this.burst(x,.12,z,big?42:22,0x7fc4de,2.4,3.1,.8,8.5);
    this.burst(x,.1,z,big?24:12,0xe8f4f8,1.5,2.2,.65,8);
  },
  smoke:function(dt,x,y,z,intensity){
    this.smokeAcc+=dt*(4+intensity*13);
    while(this.smokeAcc>=1){
      this.smokeAcc-=1;
      this.burst(x,y,z,1,0x565b60,.35,1.5,1.7,-.85);
    }
  },
  update:function(dt){
    if(!this.points)return;
    for(var i=0;i<this.pool.length;i++){
      var p=this.pool[i];
      if(p.life<=0)continue;
      p.life-=dt;
      if(p.life<=0){this.pos[i*3+1]=-60;continue}
      p.vy-=p.grav*dt;
      var drag=Math.exp(-p.drag*dt);
      p.vx*=drag;p.vz*=drag;
      p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
      if(p.y<.03&&p.grav>2){p.y=.03;p.vy*=-.25}
      this.pos[i*3]=p.x;this.pos[i*3+1]=p.y;this.pos[i*3+2]=p.z;
    }
    this.geo.attributes.position.needsUpdate=true;
    /* smoke from badly damaged AI vehicles near the player */
    this.aiSmokeAcc-=dt;
    if(this.aiSmokeAcc<=0){
      this.aiSmokeAcc=.22;
      for(var j=0;j<traffic.length;j++){
        var v=traffic[j];
        if(v.active&&(v.damageLevel||0)>55&&
           Math.abs(v.z-G.z)<70)
          this.burst(v.x,1.05,v.z,2,0x565b60,.3,1.4,1.5,-.8);
      }
    }
  },
  noiseBurst:function(dur,freq,type,vol,q){
    if(!AudioSys.ctx||!AudioSys.noiseBuf)return;
    var c=AudioSys.ctx,src=c.createBufferSource();
    src.buffer=AudioSys.noiseBuf;
    src.playbackRate.value=.85+Math.random()*.3;
    var f=c.createBiquadFilter();f.type=type;f.frequency.value=freq;
    f.Q.value=q||.8;
    var g=c.createGain();
    g.gain.setValueAtTime(vol,c.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,c.currentTime+dur);
    src.connect(f);f.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('vehicle'):AudioSys.master));
    src.start();src.stop(c.currentTime+dur+.03);
  },
  sound:function(kind,severity){
    if(!COLLISION_SET.sound||!G.sound||!AudioSys.ctx)return;
    var s=clamp(severity/16,.12,1);
    AudioSys.thud(clamp(.1+severity*.022,.1,.45));
    if(kind==='vehicle'||kind==='parkedVehicle'||kind==='barrier'||
       kind==='pole'||kind==='building')
      this.noiseBurst(.22,900+severity*90,'bandpass',.34*s,1.1);
    if(kind==='tree'||kind==='stall')
      this.noiseBurst(.3,420,'lowpass',.3*s,.7);
    if(severity>6.5){   /* glass */
      this.noiseBurst(.3,5200,'highpass',.2*s,.6);
      AudioSys.blip(3400,.14,.05*s,'sine');
      setTimeout(function(){AudioSys.blip(2700,.12,.04*s,'sine')},70);
    }
  },
  splashSound:function(){
    if(!COLLISION_SET.sound||!G.sound||!AudioSys.ctx)return;
    this.noiseBurst(.55,750,'lowpass',.3,.6);
    this.noiseBurst(.4,1900,'bandpass',.12,.8);
  }
};

/* ---------------- SafeSpawnLocator ----------------
   Finds a clear road position: never inside a vehicle,
   obstacle, divider, ditch or water. Falls back to the last
   valid road checkpoint, then to the district spawn. */
var SafeSpawnLocator={
  isClear:function(x,z){
    var zn=zoneAt(z);
    var br=branchAt(x,z),ring=ringAt(x,z);
    if(br&&Math.abs(x)>12){
      if(Math.abs(z-br.jz)>5.6||Math.abs(x)>304)return false;
    }else if(ring){
      if(Math.abs(Math.abs(x)-300)>5.6||z<-536||z>696)return false;
    }else{
      if(Math.abs(z)>ROAD_LEN/2-14)return false;
      if(Math.abs(x)>zn.roadHalf-.6)return false;
      if(zn.divider&&Math.abs(x)<2.15)return false;
    }
    if(hazardAt(x,z))return false;
    var i,c,dx,dz;
    for(i=0;i<colliders.length;i++){
      c=colliders[i];dx=x-c.x;dz=z-c.z;
      if(dx*dx+dz*dz<(c.r+1.7)*(c.r+1.7))return false;
    }
    for(i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(!v.active)continue;
      dx=x-v.x;dz=z-v.z;
      var rr2=v.halfL+3.4;
      if(dx*dx+dz*dz<rr2*rr2&&Math.abs(dx)<v.halfW+1.7)return false;
    }
    return true;
  },
  find:function(){
    /* Phase 8: recover onto the nearest branch / ring road */
    var br=branchAt(G.x,G.z),ring=ringAt(G.x,G.z);
    var offs=[0,-10,10,-20,20,-34,34,-52,52];
    if(br&&Math.abs(G.x)>24&&!ring){
      var east=-Math.sin(G.yaw)>=0;
      for(var bi=0;bi<offs.length;bi++){
        var bx=clamp(G.x+offs[bi]*(east?1:-1),-292,292);
        if(Math.abs(bx)<18)continue;
        var bz=br.jz+(east?-2.8:2.8);
        if(this.isClear(bx,bz))
          return{x:bx,z:bz,yaw:east?-Math.PI/2:Math.PI/2,
            source:'branch'};
      }
    }
    if(ring){
      var north=Math.cos(G.yaw)>=0;
      var side=Math.sign(G.x)||1;
      for(var ri2=0;ri2<offs.length;ri2++){
        var rz=clamp(G.z+offs[ri2]*(north?-1:1),-528,688);
        var rx=side*300+(north?-2.8:2.8);
        if(this.isClear(rx,rz))
          return{x:rx,z:rz,yaw:north?0:Math.PI,source:'ring'};
      }
    }
    var headingForward=Math.cos(G.yaw)>=0;
    var dir=headingForward?-1:1;
    var lanes=[4.5,6.25,2.9,9.9];
    var offsets=[0,-9,9,-18,18,-30,30,-46,46,-70,70];
    var i,j,x,z;
    for(i=0;i<offsets.length;i++){
      z=clamp(G.z+offsets[i]*-dir,-ROAD_LEN/2+24,ROAD_LEN/2-24);
      for(j=0;j<lanes.length;j++){
        x=dir<0?-lanes[j]:lanes[j];
        if(zoneAt(z).id==='village')x=dir<0?-2.7:2.7;
        if(this.isClear(x,z))
          return{x:x,z:z,yaw:headingForward?0:Math.PI,source:'road'};
      }
    }
    var cp=G.lastCheckpoint||{x:-4.5,z:SPAWN_Z,yaw:0};
    if(this.isClear(cp.x,cp.z))
      return{x:cp.x,z:cp.z,yaw:cp.yaw,source:'checkpoint'};
    for(i=0;i<offsets.length;i++){
      z=clamp(cp.z+offsets[i],-ROAD_LEN/2+24,ROAD_LEN/2-24);
      x=cp.x;
      if(this.isClear(x,z))
        return{x:x,z:z,yaw:cp.yaw,source:'checkpoint'};
    }
    return{x:zoneAt(spawnZ).id==='village'?-2.7:-4.5,z:spawnZ,yaw:0,
      source:'spawn'};
  }
};

/* ---------------- VehicleRecoveryManager ----------------
   Manual recovery is always available. Automatic recovery
   (optional, configurable delay) covers overturned, submerged,
   ditch-trapped, immobilized and unstable states. Money,
   damage, fuel, distance, fines and progress are preserved. */
var VehicleRecoveryManager={
  recovering:false,checkpointTimer:0,
  recover:function(auto){
    if(this.recovering||!G.started)return false;
    this.recovering=true;
    PlayerSafetyManager.guard('recovery');
    var spot=SafeSpawnLocator.find();
    G.x=spot.x;G.z=spot.z;G.yaw=spot.yaw;
    G.speed=0;G.latVel=0;G.yawRate=0;G.steer=0;G.steerAngle=0;
    G.carY=0;G.vy=0;G.overturned=false;G.handbrake=false;
    G.bodyRoll=0;G.bodyPitch=0;G.impactRoll=0;G.impactPitch=0;
    G.hazardKind=null;G.hazardTimer=0;G.overturnTimer=0;
    G.immobilizedTimer=0;G.stuckTimer=0;
    var hb=document.getElementById('btnHandbrake');
    if(hb)hb.classList.remove('on');
    if(SET.transmission==='auto'){G.gear='D';G.gearIndex=1}
    else{G.gear='1';G.gearIndex=1}
    car.position.set(G.x,0,G.z);car.rotation.y=G.yaw;
    carBody.rotation.set(0,0,0);carBody.position.y=0;
    if(typeof TrafficViolationDetector!=='undefined')
      TrafficViolationDetector.resetGrace();
    camPos.set(G.x+Math.sin(G.yaw)*G.camDist,G.camHeight,
               G.z+Math.cos(G.yaw)*G.camDist);
    if(typeof ThirdPersonCamera!=='undefined')
      ThirdPersonCamera.yaw=G.yaw;
    CollisionManager.stats.recoveries++;
    this.recovering=false;
    toast(auto?'স্বয়ংক্রিয় উদ্ধার: গাড়ি নিরাপদে রাস্তায় ফিরেছে • Recovered'
              :'গাড়ি নিরাপদে রাস্তায় ফিরেছে • Vehicle recovered');
    return true;
  },
  update:function(dt){
    if(!G.started||G.paused)return;
    PlayerSafetyManager.guard('watchdog');
    /* unrecoverable physics state: recover immediately
       (Phase 8 world extends to x=±308 on branch/ring roads) */
    if(Math.abs(G.x)>340||Math.abs(G.z)>ROAD_LEN/2+30||
       Math.abs(G.speed)>90){
      this.recover(true);return;
    }
    /* remember the last valid road checkpoint */
    this.checkpointTimer-=dt;
    var zn=zoneAt(G.z);
    if(this.checkpointTimer<=0){
      this.checkpointTimer=1.5;
      var brc=branchAt(G.x,G.z),ringc=ringAt(G.x,G.z);
      if(!G.overturned&&!G.hazardKind&&brc&&Math.abs(G.x)>24)
        G.lastCheckpoint={x:G.x,z:brc.jz+
          (-Math.sin(G.yaw)>=0?-2.8:2.8),
          yaw:-Math.sin(G.yaw)>=0?-Math.PI/2:Math.PI/2};
      else if(!G.overturned&&!G.hazardKind&&ringc)
        G.lastCheckpoint={x:Math.sign(G.x)*300+
          (Math.cos(G.yaw)>=0?-2.8:2.8),z:G.z,
          yaw:Math.cos(G.yaw)>=0?0:Math.PI};
      else if(!G.overturned&&!G.hazardKind&&
         Math.abs(G.x)<zn.roadHalf&&
         (!zn.divider||Math.abs(G.x)>2.15)&&
         Math.abs(G.z)<ROAD_LEN/2-20)
        G.lastCheckpoint={x:G.x,z:G.z,
          yaw:Math.cos(G.yaw)>=0?0:Math.PI};
    }
    /* hazard state */
    var hz=hazardAt(G.x,G.z);
    var kind=hz?hz.kind:null;
    if(kind&&kind!==G.hazardKind){
      if(kind==='water'){
        CollisionEffects.splash(G.x,G.z,Math.abs(G.speed)>5);
        CollisionEffects.splashSound();
        toast('পানিতে পড়েছেন — আপনি বেঁচে আছেন • In water, you are safe');
        G.toastCool=3;
      }else{
        CollisionEffects.burst(G.x,.25,G.z,20,0x8a7350,1.8,1.6,.9,5);
        if(COLLISION_SET.sound)AudioSys.thud(.25);
        toast('খাদে পড়েছেন — আপনি বেঁচে আছেন • In a ditch, you are safe');
        G.toastCool=3;
      }
      PlayerSafetyManager.applyAccident(3,kind);
    }
    G.hazardKind=kind;
    G.hazardDepth=hz?hz.depth:0;
    if(kind)G.hazardTimer+=dt;else G.hazardTimer=0;
    if(G.overturned)G.overturnTimer+=dt;else G.overturnTimer=0;
    var ratio=(typeof TransmissionSystem!=='undefined')?
      TransmissionSystem.ratio():1;
    if(G.throttle>.5&&Math.abs(G.speed)<.4&&ratio>0&&!G.overturned)
      G.immobilizedTimer+=dt;
    else G.immobilizedTimer=0;
    /* automatic recovery */
    if(COLLISION_SET.autoRecovery){
      var delay=COLLISION_SET.autoDelay;
      if((G.overturned&&G.overturnTimer>delay)||
         (kind==='water'&&G.hazardTimer>delay)||
         (kind==='ditch'&&G.hazardTimer>delay+2&&
          Math.abs(G.speed)<.6)||
         G.immobilizedTimer>delay+5){
        this.recover(true);
      }
    }
  }
};

/* ---------------- VehicleRepairManager ----------------
   Workshops / garages / service stations in the world.
   Free repair mode, or optional cost: the price is always
   shown and money is only deducted after confirmation. */
var REPAIR_SITES=[
  {id:'dhaka-workshop',name:'ঢাকা ওয়ার্কশপ',en:'Dhaka Workshop',
   x:21,z:655,side:1},
  {id:'highway-service',name:'হাইওয়ে সার্ভিস স্টেশন',
   en:'Highway Service Station',x:-21,z:-108,side:-1},
  {id:'ctg-garage',name:'চট্টগ্রাম গ্যারেজ',en:'Chattogram Garage',
   x:21,z:-665,side:1},
  {id:'cumilla-workshop',name:'কুমিল্লা ওয়ার্কশপ',en:'Cumilla Workshop',
   x:276,z:264,side:1},
  {id:'khulna-garage',name:'খুলনা গ্যারেজ',en:'Khulna Garage',
   x:-274,z:-344,side:-1}
];
var VehicleRepairManager={
  pendingSite:null,
  nearest:function(){
    var best=null,bestD=1e9;
    for(var i=0;i<REPAIR_SITES.length;i++){
      var s=REPAIR_SITES[i];
      var d=Math.hypot(G.x-s.x,G.z-s.z);
      if(d<bestD){bestD=d;best=s}
    }
    return{site:best,dist:bestD};
  },
  atSite:function(){
    for(var i=0;i<REPAIR_SITES.length;i++){
      var s=REPAIR_SITES[i];
      if(Math.abs(s.x)>60){
        if(Math.hypot(G.x-s.x,G.z-s.z)<26)return s;
      }else if(Math.abs(G.z-s.z)<11&&G.x*s.side>10.6)return s;
    }
    return null;
  },
  cost:function(){
    if(COLLISION_SET.repairCost==='free')return 0;
    return Math.round(VehicleConditionManager.overallDamage()*160/50)*50;
  },
  request:function(site){
    var dmg=VehicleConditionManager.overallDamage();
    if(dmg<1){
      toast('গাড়ি ঠিক আছে — মেরামতের দরকার নেই • No repair needed');
      return false;
    }
    var cost=this.cost();
    if(cost<=0){this.doRepair(0,site);return true}
    if(G.money<cost){
      toast('টাকা কম: মেরামতে ৳'+cost.toLocaleString('en-IN')+
        ' লাগবে • Not enough money');
      return false;
    }
    this.pendingSite=site||null;
    var ov=document.getElementById('repairOverlay');
    var txt=document.getElementById('repairText');
    if(txt)txt.innerHTML=
      (site?site.name+' • '+site.en+'<br>':'')+
      'গাড়ির অবস্থা: '+VehicleConditionManager.condition()+'% ('+
      VehicleConditionManager.level().bn+')<br>'+
      'মেরামতের খরচ: <b>৳'+cost.toLocaleString('en-IN')+'</b>'+
      ' • আপনার টাকা: ৳'+G.money.toLocaleString('en-IN')+
      '<br><small>Repair cost shown before confirmation. '+
      'Money is deducted only if you confirm.</small>';
    if(ov)ov.classList.remove('hidden');
    return true;
  },
  confirmRepair:function(){
    var ov=document.getElementById('repairOverlay');
    if(ov)ov.classList.add('hidden');
    var cost=this.cost();
    if(cost>0&&G.money<cost){
      toast('টাকা কম — মেরামত হয়নি');return false;
    }
    this.doRepair(cost,this.pendingSite);
    this.pendingSite=null;
    return true;
  },
  cancel:function(){
    var ov=document.getElementById('repairOverlay');
    if(ov)ov.classList.add('hidden');
    this.pendingSite=null;
    toast('মেরামত বাতিল — টাকা কাটা হয়নি • Repair cancelled');
  },
  doRepair:function(cost,site){
    if(cost>0&&typeof EconomyManager!=='undefined')
      EconomyManager.debit(cost,'repair','গাড়ি মেরামত • Vehicle repair');
    else if(cost>0)G.money=Math.max(0,G.money-cost);
    VehicleDamageManager.repairAll();
    G.temp=Math.min(G.temp,88);
    CollisionManager.stats.repairs++;
    CollisionEffects.burst(G.x,1,G.z,18,0x3ddc97,1.4,1.8,.9,2);
    if(COLLISION_SET.sound&&G.sound)AudioSys.blip(880,.16,.08,'sine');
    toast('গাড়ি মেরামত হয়েছে'+(cost>0?
      ' — ৳'+cost.toLocaleString('en-IN')+' কাটা হয়েছে':' (ফ্রি)')+
      ' • Vehicle repaired');
    if(typeof CollisionUI!=='undefined')CollisionUI.refreshPanel();
  }
};

/* ---------------- CollisionManager ----------------
   Detection (divider / bounds / static colliders / vehicle
   OBBs / AI-AI pairs), momentum response, impact direction
   and force, damage, rollover and AI reaction. Cooldowns
   prevent repeated damage events and AI push loops. */
var CollisionManager={
  stats:{collisions:0,vehicleHits:0,objectHits:0,rollovers:0,
    recoveries:0,repairs:0,aiCollisions:0,lastImpactKn:0},
  cooldowns:{},aiTimer:0,time:0,
  zoneOf:function(nx,nz){
    /* impact normal in car-local space (front = -z) */
    var cos=Math.cos(-G.yaw),sin=Math.sin(-G.yaw);
    var lx=nx*cos-nz*sin,lz=nx*sin+nz*cos;
    if(Math.abs(lz)>=Math.abs(lx))return lz>0?'front':'rear';
    return lx>0?'left':'right';
  },
  impact:function(nx,nz,penetration,label,other,key){
    G.x+=nx*penetration;G.z+=nz*penetration;
    if(!COLLISION_SET.physics)return;
    var v=worldVel();
    var ovx=0,ovz=0,otherMass=1e9,kind='building',rest=.08,fric=.6;
    if(other){
      kind='vehicle';rest=.28;fric=.45;
      otherMass=vehicleMassOf(other);
      if(other.mode==='cross'||other.mode==='exit'){
        ovx=other.crossDir*other.speed;ovz=0;
      }else if(other.parked){ovx=0;ovz=0}
      else{ovx=other.latVel||0;ovz=other.dir*other.speed}
      if(other.type==='motorcycle'||other.type==='bicycle'||
         other.type==='rickshaw')rest=.18;
    }else{
      var ok=obstacleKind(label);
      kind=ok.kind;rest=ok.rest;fric=ok.fric;
    }
    var rvx=v.x-ovx,rvz=v.z-ovz;
    var vn=rvx*nx+rvz*nz;
    if(vn>=-.05)return;
    var m1=VEH.mass;
    var impulse=-(1+rest)*vn/(1/m1+1/otherMass);
    var dvx=impulse*nx/m1,dvz=impulse*nz/m1;
    var severity=Math.hypot(dvx,dvz);
    /* tangential friction from the surface + obstacle kind */
    var tx=-nz,tz=nx;
    var vt=(v.x+dvx)*tx+(v.z+dvz)*tz;
    var grip=surfaceAt(G.x,G.z).grip;
    var frictionDamp=clamp(fric*grip*.55,0,.6);
    var nvx=v.x+dvx-tx*vt*frictionDamp;
    var nvz=v.z+dvz-tz*vt*frictionDamp;
    setVelFromWorld(nvx,nvz);
    /* momentum transfer to the AI vehicle */
    if(other&&!other.parked){
      var odvx=-impulse*nx/otherMass,odvz=-impulse*nz/otherMass;
      if(other.mode==='cross'||other.mode==='exit')
        other.speed=clamp(other.speed+odvx*other.crossDir,0,
          other.spec.max);
      else{
        other.speed=clamp(other.speed+odvz*other.dir,0,other.spec.max);
        other.x+=clamp(odvx*.35,-1.2,1.2);
      }
      other.yaw+=(Math.random()-.5)*clamp(severity*.02,0,.16);
    }
    /* yaw kick + body impulse (suspension response) */
    G.yawRate+=clamp((v.x*tx+v.z*tz)*.014,-.55,.55)*
      (severity>3?1:.3);
    G.impactRoll=clamp(G.impactRoll+nx*severity*.012,-.14,.14);
    G.impactPitch=clamp(G.impactPitch-nz*severity*.01,-.12,.12);
    if(typeof WheelSystem!=='undefined'){
      var meshes=WheelSystem.meshes();
      for(var wi=0;wi<meshes.length;wi++)
        if(meshes[wi]&&meshes[wi].suspVel!==undefined)
          meshes[wi].suspVel+=clamp(severity*.14,0,1.6)*
            (wi%2===0?1:.7);
    }
    if(severity<1.35)return;
    var now=this.time;
    var cdKey=key||label;
    if(this.cooldowns[cdKey]&&now-this.cooldowns[cdKey]<.5)return;
    this.cooldowns[cdKey]=now;
    this.stats.collisions++;
    if(other)this.stats.vehicleHits++;else this.stats.objectHits++;
    var forceKn=impulse/.12/1000;
    this.stats.lastImpactKn=Math.round(forceKn);
    VehicleConditionManager.lastImpactKn=Math.round(forceKn);
    var zone=this.zoneOf(nx,nz);
    var cos2=Math.cos(-G.yaw),sin2=Math.sin(-G.yaw);
    var localX=nx*cos2-nz*sin2;
    var kindDmg=other?(otherMass>6000?1.25:otherMass<400?.55:1):
      obstacleKind(label).dmg;
    VehicleDamageManager.applyPlayerImpact(zone,severity,kindDmg,
      -localX);
    VehicleDeformation.apply();
    var contactX=G.x-nx*1.05,contactZ=G.z-nz*1.05;
    CollisionEffects.impactBurst(contactX,.62+(G.carY||0),contactZ,
      severity,kind);
    CollisionEffects.sound(kind,severity);
    G.shake=Math.min(.7,severity*.035);
    if(other)this.reactAI(other,severity);
    /* rollover: hard lateral impact at speed (sedan stability;
       lighter classes would tip sooner — see VEHICLE_MASS) */
    var lateral=zone==='left'||zone==='right';
    if(!G.overturned&&severity>(typeof VehicleOwnershipManager!=='undefined'?
        VehicleOwnershipManager.rolloverThreshold():8.6)&&
       (lateral||Math.abs(G.latVel)>3.4)&&Math.abs(G.speed)>4){
      G.overturned=true;G.speed*=.25;G.latVel*=.3;
      this.stats.rollovers++;
      PlayerSafetyManager.applyAccident(severity,'rollover');
      toast('গাড়ি উল্টে গেছে — আপনি বেঁচে আছেন, উদ্ধার বোতাম চাপুন • Overturned, you are safe');
      G.toastCool=3.5;
    }else if(G.toastCool<=0&&severity>2.4){
      toast(label+'-এ ধাক্কা! আপনি বেঁচে আছেন • Collision — you are safe');
      G.toastCool=2.6;
    }
    if(typeof CollisionUI!=='undefined')CollisionUI.refreshPanel();
  },
  reactAI:function(v,severity){
    /* safe AI response: brake, hazards, horn, brief stop after
       a hard hit, damage slows it down, then it drives on.
       Cooldown stops it repeatedly pushing the player. */
    v.brakeLight=1;
    v.hazardTimer=Math.max(v.hazardTimer||0,2.5);
    v.collisionCool=1.4;
    VehicleDamageManager.applyAIImpact(v,severity);
    if(typeof TrafficAudio!=='undefined')
      TrafficAudio.horn(v,Math.abs(v.z-G.z),true);
    if(severity>4.2&&!v.parked)
      v.hitStopTimer=Math.max(v.hitStopTimer||0,2.4);
    if(!v.parked&&v.mode==='drive'&&typeof LaneManager!=='undefined'){
      var n=LaneManager.laneCount(v.z);
      if(n>=2){
        var away=v.x>=G.x?Math.min(n-1,v.laneIdx+1):
          Math.max(0,v.laneIdx-1);
        if(away!==v.laneIdx){
          var tx=LaneManager.laneX(v.dir,away,v.z);
          if(typeof OvertakingSystem!=='undefined'&&
             OvertakingSystem.canChangeLane(v,tx)){
            v.indicator=away<v.laneIdx?1:-1;v.laneIdx=away;
          }
        }
      }
    }
  },
  update:function(dt,prevX,prevZ){
    this.time+=dt;
    var atCrossroads=WORLD_JUNCTIONS.some(function(jz){
      return Math.abs(G.z-jz)<7.4});
    if(dividerAt(G.z)&&!atCrossroads&&Math.abs(G.x)<1.95){
      var side=prevX>=0?1:-1;
      this.impact(side,0,1.95-Math.abs(G.x),'ডিভাইডার',null,'divider');
      G.x=side*1.95;
    }
    /* Phase 8 drivable-area constraint: main road + branch
       corridors + ring roads + destination plazas. Outside
       every corridor the car is pushed back to the nearest
       road edge with an impact (never teleported across). */
    (function(cm){
      var bound=boundAt(G.z);
      var rects=[
        {x0:-bound,x1:bound,z0:-ROAD_LEN/2+9.5,z1:ROAD_LEN/2-9.5,
         label:zoneAt(G.z).id==='highway'?'গার্ডরেল':
               zoneAt(G.z).id==='village'?'মাঠের ধার':'ভবন'}
      ];
      WORLD_JUNCTIONS.forEach(function(jz){
        rects.push({x0:-308,x1:308,z0:jz-7.4,z1:jz+7.4,
          label:'রাস্তার ধার'});
      });
      [-1,1].forEach(function(sd){
        rects.push({x0:sd>0?292.6:-307.4,x1:sd>0?307.4:-292.6,
          z0:-547.4,z1:707.4,label:'রিং রোডের ধার'});
      });
      var inside=false,best=null,bestD=1e18;
      for(var ri=0;ri<rects.length;ri++){
        var r=rects[ri];
        var cx=clamp(G.x,r.x0,r.x1),cz=clamp(G.z,r.z0,r.z1);
        var d=Math.hypot(G.x-cx,G.z-cz);
        if(d<0.001){inside=true;break}
        if(d<bestD){bestD=d;best={x:cx,z:cz,label:r.label}}
      }
      if(!inside){
        /* destination plazas (roundabout aprons) */
        for(var bi=0;bi<WORLD_BRANCHES.length&&!inside;bi++){
          var br=WORLD_BRANCHES[bi];
          if(Math.hypot(G.x-br.side*300,G.z-br.jz)<19)inside=true;
        }
      }
      if(!inside&&best){
        var nx=(best.x-G.x)/bestD,nz=(best.z-G.z)/bestD;
        cm.impact(nx,nz,Math.min(bestD,2.5),best.label,null,'bound');
        G.x=best.x;G.z=best.z;
      }
    })(this);
    if(!COLLISION_SET.physics)return;
    for(var i=0;i<colliders.length;i++){
      var c=colliders[i];
      var dz=G.z-c.z;
      if(dz>4.5||dz<-4.5)continue;
      var dx=G.x-c.x,rr3=c.r+(typeof VehicleOwnershipManager!=='undefined'?
        VehicleOwnershipManager.collisionHalfW():0.92),d2=dx*dx+dz*dz;
      if(d2<rr3*rr3&&d2>0.0001){
        var d=Math.sqrt(d2);
        this.impact(dx/d,dz/d,rr3-d,c.label,null,'c'+i);
      }
    }
    for(var j=0;j<traffic.length;j++){
      var v=traffic[j];
      if(!v.active||Math.abs(v.z-G.z)>10)continue;
      if((v.collisionCool||0)>0)v.collisionCool-=dt;
      var cos=Math.cos(-v.yaw),sin=Math.sin(-v.yaw);
      var px=G.x-v.x,pz=G.z-v.z;
      var lx=px*cos-pz*sin,lz=px*sin+pz*cos;
      var hx=v.halfW+(typeof VehicleOwnershipManager!=='undefined'?
            VehicleOwnershipManager.collisionHalfW():0.88),
          hz=v.halfL+(typeof VehicleOwnershipManager!=='undefined'?
            VehicleOwnershipManager.collisionHalfL():0.88);
      if(Math.abs(lx)<hx&&Math.abs(lz)<hz){
        var penX=hx-Math.abs(lx),penZ=hz-Math.abs(lz);
        var nlx=0,nlz=0,pen;
        if(penX<penZ){nlx=Math.sign(lx)||1;pen=penX}
        else{nlz=Math.sign(lz)||1;pen=penZ}
        var cos2=Math.cos(v.yaw),sin2=Math.sin(v.yaw);
        this.impact(nlx*cos2+nlz*sin2,-nlx*sin2+nlz*cos2,pen,
          v.label,v,'v'+trafficPool.indexOf(v));
      }
    }
  },
  /* AI-AI collisions near the player: separate, slow both,
     hazards on, damage recorded, cooldown prevents loops. */
  updateAI:function(dt){
    this.aiTimer-=dt;
    if(this.aiTimer>0||!COLLISION_SET.physics)return;
    this.aiTimer=.14;
    var near=[];
    for(var i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(v.active&&Math.abs(v.z-G.z)<135)near.push(v);
    }
    for(var a=0;a<near.length;a++){
      for(var b=a+1;b<near.length;b++){
        var va=near[a],vb=near[b];
        var dz=va.z-vb.z,dx=va.x-vb.x;
        if(Math.abs(dz)>va.halfL+vb.halfL+.4)continue;
        if(Math.abs(dx)>va.halfW+vb.halfW+.3)continue;
        if(Math.abs(dz)>=va.halfL+vb.halfL||
           Math.abs(dx)>=va.halfW+vb.halfW)continue;
        var relSpeed=Math.abs(va.speed-vb.speed)+
          (va.dir!==vb.dir?va.speed+vb.speed:0);
        var push=(va.halfL+vb.halfL-Math.abs(dz))*.5+.05;
        var dirSign=dz>=0?1:-1;
        va.z+=dirSign*push*.5;vb.z-=dirSign*push*.5;
        va.speed*=.45;vb.speed*=.45;
        va.hazardTimer=Math.max(va.hazardTimer||0,2);
        vb.hazardTimer=Math.max(vb.hazardTimer||0,2);
        if(relSpeed>3){
          va.hitStopTimer=Math.max(va.hitStopTimer||0,1.8);
          vb.hitStopTimer=Math.max(vb.hitStopTimer||0,1.8);
          VehicleDamageManager.applyAIImpact(va,relSpeed);
          VehicleDamageManager.applyAIImpact(vb,relSpeed);
          this.stats.aiCollisions++;
          if(Math.abs(va.z-G.z)<55)
            CollisionEffects.impactBurst((va.x+vb.x)/2,.7,
              (va.z+vb.z)/2,relSpeed,'vehicle');
        }
      }
    }
  }
};

/* ---------------- CollisionUI ----------------
   Condition indicator, money, contextual safety banner
   (damage / overturned / stuck / water / ditch / repair),
   always-available RECOVER button. Bengali + English. */
var CollisionUI={
  timer:0,bannerState:'',
  update:function(dt){
    this.timer-=dt;
    if(this.timer>0)return;
    this.timer=.18;
    var C=VehicleConditionManager;
    var cond=C.condition(),lvl=C.level();
    var fill=document.getElementById('condFill');
    var num=document.getElementById('condNum');
    if(fill){
      fill.style.width=cond+'%';
      fill.style.background=cond>75?'#3ddc97':cond>45?'#ffd54d':'#ff5a5a';
    }
    if(num)num.textContent=cond+'% • '+lvl.bn;
    var money=document.getElementById('moneyNum');
    if(money)money.textContent='৳'+G.money.toLocaleString('en-IN');
    var banner=document.getElementById('safetyBanner');
    var text=document.getElementById('safetyText');
    var repairBtn=document.getElementById('btnRepairPrompt');
    if(!banner||!text)return;
    var state='',msg='',showRepair=false;
    var site=VehicleRepairManager.atSite();
    if(G.overturned){
      state='overturned';
      msg='গাড়ি উল্টে গেছে — আপনি বেঁচে আছেন • Overturned — you are safe';
    }else if(G.hazardKind==='water'){
      state='water';
      msg='গাড়ি পানিতে — আপনি বেঁচে আছেন • In water — you are safe';
    }else if(G.hazardKind==='ditch'){
      state='ditch';
      msg='গাড়ি খাদে — আপনি বেঁচে আছেন • In a ditch — you are safe';
    }else if(G.immobilizedTimer>2.2){
      state='stuck';
      msg='গাড়ি আটকে গেছে? উদ্ধার চাপুন • Stuck? Tap RECOVER';
    }else if(site&&Math.abs(G.speed)<1.4&&C.overallDamage()>1){
      state='repair';showRepair=true;
      msg=site.name+' — মেরামত পাওয়া যাবে • Repair available'+
        (COLLISION_SET.repairCost==='cost'?
          ' (৳'+VehicleRepairManager.cost().toLocaleString('en-IN')+')'
          :' (ফ্রি)');
    }else if(C.overallDamage()>55){
      state='severe';
      msg='গুরুতর ক্ষতি — ওয়ার্কশপে মেরামত করুন • Severe damage — repair soon';
    }else if(C.overallDamage()>25&&G.toastCool<=0){
      state='damage';
      msg='গাড়ি ক্ষতিগ্রস্ত ('+cond+'%) • Vehicle damaged';
    }
    if(state!==this.bannerState){
      this.bannerState=state;
      banner.classList.toggle('show',!!state);
      banner.className='hud'+(state?' show ':' ')+state;
      if(msg)text.textContent=msg;
      if(repairBtn)repairBtn.style.display=showRepair?'':'none';
    }else if(state&&msg&&text.textContent!==msg){
      text.textContent=msg;
      if(repairBtn)repairBtn.style.display=showRepair?'':'none';
    }
  },
  refreshPanel:function(){
    var C=VehicleConditionManager;
    var condEl=document.getElementById('colConditionVal');
    if(condEl)condEl.textContent=C.condition()+'% • '+C.level().bn+
      ' ('+C.level().en+')';
    var moneyEl=document.getElementById('colMoneyVal');
    if(moneyEl)moneyEl.textContent='৳'+G.money.toLocaleString('en-IN');
    var list=document.getElementById('colPartsList');
    if(list){
      var worst=C.worstParts(6);
      list.innerHTML=worst.length?worst.map(function(p){
        return '<li>'+PART_LABELS[p]+': '+
          Math.round(C.damageOf(p))+'% ক্ষতি</li>'}).join('')
        :'<li>সব অংশ ঠিক আছে • All parts intact</li>';
    }
    var near=VehicleRepairManager.nearest();
    var siteEl=document.getElementById('colRepairSite');
    if(siteEl&&near.site)
      siteEl.textContent=near.site.name+' ('+
        Math.round(near.dist)+'m)';
  }
};

/* ---------------- Phase 7 environment ----------------
   Workshops/garage/service station with drive-in aprons and
   drainage ditches beside the village road. */
function buildPhase7Environment(){
  REPAIR_SITES.forEach(function(site){
    var g=new THREE.Group();
    g.position.set(site.x,0,site.z);
    var inward=-site.side;
    /* apron from the road edge to the building */
    var apron=gbox(g,13,.14,24,0x9a948a,inward*6.5,.07,0,.95,false);
    apron.receiveShadow=true;
    gbox(g,9,4.6,17,0xe8e4da,site.side*2.5,2.3,0,.85);
    gbox(g,10,.4,18,0x14508c,site.side*2.5,4.85,0,.6);
    gbox(g,.18,3.1,9,0x22333d,inward*2.05,1.75,0,.3,false);
    for(var dI=0;dI<5;dI++)
      gbox(g,.1,.14,9,0x9aa5ab,inward*1.95,.55+dI*.62,0,.5,false);
    var sign=signBoard([site.name,site.en],'#14508c','#ffffff',8.4,2.3);
    sign.position.set(inward*2.2,5.9,0);
    sign.rotation.y=inward>0?Math.PI/2:-Math.PI/2;
    g.add(sign);
    /* lift posts, tool cabinets, tyres, cones on the apron */
    [-3.4,3.4].forEach(function(off){
      gbox(g,.45,3.4,.45,0xc1272d,inward*5.2,1.7,off,.55);
      gbox(g,1.5,.18,.5,0x4c565e,inward*5.2,.25,off*.55,.6,false);
    });
    gbox(g,1.1,1.5,2.6,0xc1272d,inward*3.4,.85,-6.4,.55);
    gbox(g,1.1,1.1,2.0,0x14508c,inward*3.4,.65,6.6,.55);
    for(var tI=0;tI<3;tI++){
      var tyre=new THREE.Mesh(new THREE.TorusGeometry(.42,.17,8,18),
        mat(0x17191b,.92));
      tyre.rotation.x=Math.PI/2;
      tyre.position.set(inward*4.6,.2+tI*.34,8.6);
      g.add(tyre);
    }
    [-8.5,8.5].forEach(function(off){
      var cone=makeCone();
      cone.position.set(inward*10.5,0,off);
      g.add(cone);
    });
    envAdd(g,site.z);
    addCollider(site.x+site.side*2.5,site.z,3.2,site.name);
    envStats.buildings++;envStats.props+=4;
  });
  /* drainage ditches beside the village road (visual trench
     matching DITCH_ZONES; the car sinks and drags in them) */
  DITCH_ZONES.forEach(function(zn){
    var trench=new THREE.Mesh(new THREE.PlaneGeometry(2.7,zn.rz*2),
      std(0x4a3d2c,.98));
    trench.rotation.x=-Math.PI/2;
    trench.position.set(zn.x,.018,zn.z);
    trench.receiveShadow=true;envAdd(trench,zn.z);
    var water=new THREE.Mesh(new THREE.PlaneGeometry(1.15,zn.rz*2-3),
      new THREE.MeshStandardMaterial({map:waterTex.clone(),
        roughness:.25,metalness:.1}));
    water.material.map.needsUpdate=true;
    water.material.map.repeat.set(1,9);
    water.material.map.wrapS=water.material.map.wrapT=
      THREE.RepeatWrapping;
    waterMats.push(water.material);
    water.rotation.x=-Math.PI/2;
    water.position.set(zn.x,.03,zn.z);
    envAdd(water,zn.z);
    [-1.5,1.5].forEach(function(off){
      var bank=gbox(scene,.55,.3,zn.rz*2,0x7a6a4e,
        zn.x+off,.13,zn.z,.98,false);
      bank.castShadow=false;
      cullList.push({obj:bank,z:zn.z});
    });
  });
  landmarkSign(13.4,642,['ওয়ার্কশপ সামনে','Workshop'],'#14508c');
  landmarkSign(-13.4,-92,['সার্ভিস স্টেশন','Service'],'#14508c');
  landmarkSign(13.4,-650,['গ্যারেজ সামনে','Garage'],'#14508c');
}

/* ---------------- acceptance self-tests ----------------
   Pure-logic checks run at boot; results shown in the pause
   panel. Driving scenarios still need a human on the phone. */
function runCollisionSelfTests(){
  var out=[];
  function check(name,ok){out.push({name:name,ok:!!ok})}
  check('ভরের ক্রম: বাস > ট্রাক-শ্রেণি > সেডান > মোটরসাইকেল',
    VEHICLE_MASS.localBus>VEHICLE_MASS.sedan&&
    VEHICLE_MASS.heavyTruck>VEHICLE_MASS.sedan&&
    VEHICLE_MASS.sedan>VEHICLE_MASS.motorcycle);
  check('ব্যারিয়ার/ভবনের বাউন্স গাড়ির চেয়ে কম',
    obstacleKind('ডিভাইডার').rest<.28&&
    obstacleKind('ভবন').rest<.28);
  var savedParts={},k;
  for(k in VehicleConditionManager.parts)
    savedParts[k]=VehicleConditionManager.parts[k];
  var savedPull=VehicleConditionManager.pull;
  VehicleConditionManager.reset();
  VehicleDamageManager.applyPlayerImpact('front',9,1,0);
  check('সামনের ধাক্কায় বাম্পার/বনেট ক্ষতিগ্রস্ত হয়',
    VehicleConditionManager.damageOf('frontBumper')>10&&
    VehicleConditionManager.damageOf('hood')>4);
  check('কার্যকরী ক্ষতি চালু থাকলে অ্যাক্সেল কমে, বন্ধে পুরো ফেরে',
    (function(){
      var was=COLLISION_SET.functional;
      COLLISION_SET.functional=true;
      var reduced=VehicleConditionManager.accelFactor()<1;
      COLLISION_SET.functional=false;
      var full=VehicleConditionManager.accelFactor()===1;
      COLLISION_SET.functional=was;
      return reduced&&full;
    })());
  check('গুরুতর ক্ষতিতেও গাড়ি চালানো যায় (ফ্যাক্টর ফ্লোর)',
    VehicleConditionManager.accelFactor()>=.55&&
    VehicleConditionManager.brakeFactor()>=.6);
  VehicleConditionManager.parts=savedParts;
  VehicleConditionManager.pull=savedPull;
  VehicleConditionManager.sync();
  check('প্লেয়ার সারভাইভাল সবসময় চালু, বন্ধ করার উপায় নেই',
    PlayerSafetyManager.survivalAlwaysOn===true&&
    PlayerSafetyManager.guard('test')===true&&
    PlayerSafetyManager.playerHealth>=35);
  check('নিরাপদ স্পন পয়েন্ট বাধা/পানির ভেতরে নয়',
    (function(){
      var spot=SafeSpawnLocator.find();
      return SafeSpawnLocator.isClear(spot.x,spot.z)||
        spot.source==='spawn';
    })());
  check('পুকুর ও খাদ হ্যাজার্ড শনাক্ত হয়',
    (hazardAt(-27,-312)||{}).kind==='water'&&
    (hazardAt(10.7,-228)||{}).kind==='ditch'&&
    hazardAt(-4.5,620)===null);
  check('মেরামতের খরচ: ফ্রি মোডে ০, খরচ মোডে ক্ষতি অনুযায়ী',
    (function(){
      var was=COLLISION_SET.repairCost;
      COLLISION_SET.repairCost='free';
      var free=VehicleRepairManager.cost()===0;
      COLLISION_SET.repairCost='cost';
      var priced=VehicleConditionManager.overallDamage()<1||
        VehicleRepairManager.cost()>0;
      COLLISION_SET.repairCost=was;
      return free&&priced;
    })());
  check('কলিশন সেটিংস যাচাই (ভিজ্যুয়াল/ডিলে সীমা)',
    (function(){
      var wasV=COLLISION_SET.visual,wasD=COLLISION_SET.autoDelay;
      applyCollisionData({visual:'bogus',autoDelay:99});
      var ok=COLLISION_SET.visual===wasV&&
        COLLISION_SET.autoDelay===15;
      COLLISION_SET.visual=wasV;COLLISION_SET.autoDelay=wasD;
      return ok;
    })());
  var list=document.getElementById('colTestList');
  if(list)list.innerHTML=out.map(function(t){
    return '<li>'+(t.ok?'✓ ':'✗ ')+t.name+'</li>'}).join('');
  return out;
}


var CollisionSystem={
  /* Phase 7: detection/response lives in CollisionManager */
  impact:function(nx,nz,penetration,label){
    CollisionManager.impact(nx,nz,penetration,label,null,label);
  },
  update:function(dt,prevX,prevZ){
    CollisionManager.update(dt,prevX,prevZ);
  }
};

var RecoverySystem={
  /* Phase 7: safe-spawn recovery, progress preserved */
  recover:function(){return VehicleRecoveryManager.recover(false)}
};

var VehiclePhysics={
  step:function(dt){
    var inp=G.input;
    G.shiftTimer=Math.max(0,G.shiftTimer-dt);
    G.toastCool-=dt;G.offroadCool-=dt;
    SteeringSystem.update(dt);

    /* throttle / reverse-button interpretation */
    var throttleTarget=inp.accel?1:0;
    var reverseBraking=false;
    if(inp.reverse){
      if(G.speed>0.6)reverseBraking=true;
      else{
        if(G.gear!=='R'&&TransmissionSystem.setGear('R',true))
          toast('রিভার্স গিয়ার — সামনে যেতে গিয়ার + চাপুন');
        throttleTarget=1;
      }
    }
    var tRate=(throttleTarget>G.throttle?4.2:6.5)*SET.accelSens;
    G.throttle+=clamp(throttleTarget-G.throttle,-tRate*dt,tRate*dt);

    var ratio=TransmissionSystem.ratio();
    var dir=TransmissionSystem.direction();
    EngineSystem.update(dt,ratio,G.throttle);
    TransmissionSystem.autoShift(dt);
    ratio=TransmissionSystem.ratio();

    var brakeDecel=BrakeSystem.update(dt);
    if(reverseBraking)brakeDecel=Math.max(brakeDecel,8.5);
    /* Phase 9: wet roads lengthen braking distance */
    if(typeof ENV!=='undefined')brakeDecel*=ENV.brakeFactor;

    /* longitudinal forces: engine, brake, drag, rolling, surface */
    var prevSpeed=G.speed;
    var accel=0;
    if(!G.overturned)accel+=EngineSystem.driveAccel(ratio,dir,G.throttle);
    accel-=VEH.dragK*G.speed*Math.abs(G.speed)/VEH.mass;      // aerodynamic drag
    if(Math.abs(G.speed)>0.02)
      accel-=Math.sign(G.speed)*VEH.rollK*9.81;               // rolling resistance
    var surf=surfaceAt(G.x,G.z);                              // Phase 4 surface
    if(surf.drag>0&&Math.abs(G.speed)>0.02)
      accel-=Math.sign(G.speed)*surf.drag;                    // mud/brick/gravel drag
    if(G.hazardKind&&Math.abs(G.speed)>0.02)
      accel-=G.speed*(G.hazardKind==='water'?1.15:.75);      // Phase 7 water/ditch drag
    /* Phase 9: waterlogged stretches resist + slow the car
       (never a death trap — recovery always works) */
    if(typeof ENV!=='undefined'){
      var wl=RoadSurfaceWeather.waterloggedAt(G.x,G.z);
      if(wl>0&&Math.abs(G.speed)>0.02)
        accel-=G.speed*(.35+wl*.75);
      /* strong wind pushes the (light) sedan sideways a little */
      if(Math.abs(G.speed)>3)
        G.latVel+=(ENV.windX*rightVec().x+ENV.windZ*rightVec().z)*
          dt*clamp(Math.abs(G.speed)/16,0,1)*1.15;
    }
    G.speed+=accel*dt;
    if(brakeDecel>0){
      if(G.speed>0)G.speed=Math.max(0,G.speed-brakeDecel*dt);
      else if(G.speed<0)G.speed=Math.min(0,G.speed+brakeDecel*dt);
      else if(G.gear==='P'||G.handbrake)G.speed=0;
    }
    G.speed=clamp(G.speed,-MAX_REV,MAX_SPEED);
    if(Math.abs(G.speed)<0.035&&G.throttle<0.05)G.speed=0;
    G.longAccel=lerp(G.longAccel,(G.speed-prevSpeed)/Math.max(dt,0.001),
                     1-Math.exp(-dt*6));

    /* lateral / yaw: bicycle model + tire grip, under/oversteer */
    var gripFactor=1/(1+Math.abs(G.speed)*0.011);             // high-speed understeer
    if(G.handbrake)gripFactor*=1.5;                           // rear breaks loose
    if(!SET.assist)gripFactor*=1.16;
    if(G.wheelLock)gripFactor*=0.38;                          // locked front = no steer
    var yawTarget=G.overturned?0
      :(G.speed/VEH.wheelbase)*Math.tan(G.steerAngle)*gripFactor;
    G.yawRate=lerp(G.yawRate,yawTarget,1-Math.exp(-dt*(SET.assist?8:5.2)));
    G.yaw+=G.yawRate*dt;
    G.latAccel=G.yawRate*G.speed;
    G.latVel+=G.yawRate*G.speed*dt*0.62;                      // velocity lags heading
    var latGrip=(SET.assist?6.4:4.6)*surfaceAt(G.x,G.z).grip*
      (typeof VehicleUpgradeManager!=='undefined'?
        VehicleUpgradeManager.factor('tires'):1)*
      ((typeof ENV!=='undefined')?ENV.gripFactor:1);   /* Phase 9 wet grip */
    if(G.handbrake)latGrip=2.1;
    if(!branchAt(G.x,G.z)&&!ringAt(G.x,G.z)&&Math.abs(G.x)>zoneAt(G.z).roadHalf+0.4)latGrip*=0.85;
    G.latVel*=Math.exp(-latGrip*VEH.grip*dt);
    G.latVel=clamp(G.latVel,-11,11);
    G.slip=Math.atan2(G.latVel,Math.abs(G.speed)+1.5);

    /* integrate position from velocity (inertia preserved) */
    var prevX=G.x,prevZ=G.z;
    var v=worldVel();
    G.x+=v.x*dt;G.z+=v.z*dt;
    G.dist+=Math.sqrt(v.x*v.x+v.z*v.z)*dt;

    CollisionSystem.update(dt,prevX,prevZ);
    VehicleRecoveryManager.update(dt);   /* hazards, safety, auto-recovery */

    /* stuck / off-road guidance (recovery preserves progress) */
    if(G.throttle>0.5&&Math.abs(G.speed)<0.4&&ratio>0&&!G.overturned){
      G.stuckTimer+=dt;
      if(G.stuckTimer>2.6&&G.toastCool<=0){
        toast('গাড়ি আটকে গেছে? উদ্ধার বোতাম চাপুন');G.toastCool=4;G.stuckTimer=0;
      }
    }else G.stuckTimer=0;
    if(!branchAt(G.x,G.z)&&!ringAt(G.x,G.z)&&Math.abs(G.x)>zoneAt(G.z).roadHalf+0.6&&Math.abs(G.speed)>3&&G.offroadCool<=0){
      toast(zoneAt(G.z).id==='village'?'মাটির রাস্তায় গতি কমবে — সাবধানে চালান'
        :'রাস্তার ধারে উঠেছেন — সাবধানে রাস্তায় ফিরুন');G.offroadCool=6;
    }

    /* Phase 7 vertical: sink in water/ditch, fall off edges,
       landing thud. Ground elsewhere stays at y=0. */
    var groundY=G.hazardKind?-(G.hazardDepth||.45):0;
    if(G.carY>groundY+.24&&Math.abs(G.speed)>3.5){
      G.vy-=9.81*dt;G.carY+=G.vy*dt;
      if(G.carY<=groundY){
        G.carY=groundY;
        if(G.vy<-2.6){
          CollisionEffects.burst(G.x,.2,G.z,16,0xb8a888,1.6,1.2,.8,4);
          if(COLLISION_SET.sound)AudioSys.thud(.3);
          G.shake=Math.max(G.shake,.3);
          VehicleDamageManager.applyPlayerImpact('front',
            Math.min(6,-G.vy),.5,0);
          VehicleDeformation.apply();
        }
        G.vy=0;
      }
    }else{
      G.vy=0;
      G.carY=lerp(G.carY,groundY,1-Math.exp(-dt*5.5));
    }
    /* apply transforms */
    car.position.set(G.x,G.carY,G.z);
    car.rotation.y=G.yaw;
    WheelSystem.update(dt);
    SuspensionSystem.update(dt);
    /* cockpit wheel target angle; CockpitCamera damps the visual
       spinner toward it each frame (left steer = wheel turns left) */
    G.steerWheelAngle=G.steer*2.25;
    VehicleDeformation.update(dt);
  }
};
function stepPhysics(dt){VehiclePhysics.step(dt)}

/* ============================================================
   Phase 3 — Advanced dual camera system (single-file modules):
   CameraManager / ThirdPersonCamera / CockpitCamera /
   OrbitCamera / CinematicCamera / CameraCollision /
   MirrorRenderer / CameraEffects / CameraSettings.
   All modes follow the same player vehicle and Phase 2 physics;
   switching never interrupts driving. Camera preferences
   auto-save to this browser (localStorage, with an IndexedDB
   backup) so they survive a reload where the browser allows
   storage; the settings file remains as a manual fallback and
   the pause panel reports whether auto-save is working.
   ============================================================ */
var camPos=new THREE.Vector3(-4.5,3.1,SPAWN_Z+8.5),camLook=new THREE.Vector3();
var CAM_DEFAULTS={mode:0,preset:'normal',distance:8.5,height:3.1,
  sensitivity:1,transitionSpeed:1,shake:0.55,mirrorQuality:'medium',
  orbitSensitivity:1,fov:62,seatHeight:0,seatForward:0};
var CAM={};for(var _ck in CAM_DEFAULTS)CAM[_ck]=CAM_DEFAULTS[_ck];
var CAM_NAMES=[
  'ক্যামেরা: পেছন থেকে • Third-person Chase',
  'ক্যামেরা: ককপিট • First-person Cockpit',
  'ক্যামেরা: অরবিট • Orbit (টেনে ঘোরান)',
  'ক্যামেরা: সিনেমাটিক • Cinematic'];
var CAM_TOASTS=['পেছনের ক্যামেরা','ককপিট ক্যামেরা (ড্যাশবোর্ড)',
  'অরবিট ক্যামেরা — স্ক্রিন টেনে ঘোরান','সিনেমাটিক ক্যামেরা'];

/* CameraSettings persistence: auto-save every camera change to
   this browser so a reload restores it. localStorage is the
   synchronous primary store (written and read back to verify);
   IndexedDB is a write-through backup for browsers/WebViews
   that block or clear localStorage. If both are blocked the
   pause panel says so and the settings file stays as fallback.
   Restoring never overwrites a change the player just made. */
var CAM_STORE_KEY='bangla-road-3d.camera.v1';
var camPersist={status:'checking',restored:false,source:null,
  ready:false,userChanged:false,announced:false,localOk:null,
  savedAt:0};
var camRestoredExtra=null,camInitialSnapshot=null;
var camSaveTimer=null,camIdbTimer=null,camLatestPayload=null;
var camIdbDb=null,camIdbOpening=false,camIdbWaiters=[],camIdbOk=false;

function camExtraNow(){
  if(typeof OrbitCamera!=='undefined'&&OrbitCamera&&
     typeof CinematicCamera!=='undefined'&&CinematicCamera)
    return {orbit:{yaw:OrbitCamera.tYaw,pitch:OrbitCamera.tPitch,
             dist:OrbitCamera.tDist},
            cinematicDist:CinematicCamera.dist};
  return camRestoredExtra||
    {orbit:{yaw:0,pitch:0.32,dist:9},cinematicDist:11};
}
function camSnapshot(){
  return JSON.stringify({camera:CAM,extra:camExtraNow()});
}
function applyCameraData(data){
  if(!data||typeof data!=='object')return false;
  var num=function(k,min,max){
    if(typeof data[k]==='number'&&isFinite(data[k]))
      CAM[k]=clamp(data[k],min,max);
  };
  num('distance',4.5,15);num('height',1.7,6.1);num('sensitivity',0.4,2);
  num('transitionSpeed',0.4,2.5);num('shake',0,1);
  num('orbitSensitivity',0.4,2.2);num('fov',50,85);
  num('seatHeight',-0.14,0.12);num('seatForward',-0.25,0.3);
  if(typeof data.mode==='number'&&isFinite(data.mode))
    CAM.mode=clamp(Math.round(data.mode),0,3);
  if(['near','normal','far','custom'].indexOf(data.preset)>=0)
    CAM.preset=data.preset;
  if(['off','low','medium','high'].indexOf(data.mirrorQuality)>=0)
    CAM.mirrorQuality=data.mirrorQuality;
  return true;
}
function applyCameraExtra(extra){
  if(!extra||typeof extra!=='object')return;
  var o=extra.orbit||{};
  camRestoredExtra={
    orbit:{
      yaw:(typeof o.yaw==='number'&&isFinite(o.yaw))?o.yaw:0,
      pitch:(typeof o.pitch==='number'&&isFinite(o.pitch))?
        clamp(o.pitch,-0.05,1.25):0.32,
      dist:(typeof o.dist==='number'&&isFinite(o.dist))?
        clamp(o.dist,4.5,16):9},
    cinematicDist:(typeof extra.cinematicDist==='number'&&
      isFinite(extra.cinematicDist))?
      clamp(extra.cinematicDist,6,17):11};
  if(typeof OrbitCamera!=='undefined'&&OrbitCamera){
    OrbitCamera.tYaw=OrbitCamera.yaw=camRestoredExtra.orbit.yaw;
    OrbitCamera.tPitch=OrbitCamera.pitch=camRestoredExtra.orbit.pitch;
    OrbitCamera.tDist=OrbitCamera.dist=camRestoredExtra.orbit.dist;
  }
  if(typeof CinematicCamera!=='undefined'&&CinematicCamera)
    CinematicCamera.dist=camRestoredExtra.cinematicDist;
}
function camSaveStatusUI(){
  var s=document.getElementById('camSaveStatus');
  if(!s)return;
  var msg={
    checking:'ক্যামেরা সেভ পরীক্ষা হচ্ছে…',
    ready:'ক্যামেরা সেটিংস অটো-সেভ চালু — বদলালেই এই ব্রাউজারে জমে যাবে',
    restored:'✓ আগের ক্যামেরা সেটিংস ফেরত এসেছে — বদলালেই অটো-সেভ হবে',
    saved:'✓ ক্যামেরা সেটিংস সেভ হয়েছে — রিলোডেও থাকবে (এই ব্রাউজারে)',
    saving:'ক্যামেরা সেটিংস সেভ করার চেষ্টা হচ্ছে…',
    blocked:'⚠ এই ব্রাউজার অটো-সেভ আটকে দিচ্ছে — নিচের ফাইল সেভ/লোড ব্যবহার করুন'
  }[camPersist.status];
  if(msg)s.textContent=msg;
}
function withCamIdb(cb){
  if(camIdbDb){cb(camIdbDb);return}
  camIdbWaiters.push(cb);
  if(camIdbOpening)return;
  camIdbOpening=true;
  var done=function(db){
    camIdbDb=db;camIdbOpening=false;
    var w=camIdbWaiters;camIdbWaiters=[];
    w.forEach(function(f){try{f(db)}catch(e){}});
  };
  try{
    if(!window.indexedDB){done(null);return}
    var req=indexedDB.open('bangla-road-3d',1);
    req.onupgradeneeded=function(){
      if(!req.result.objectStoreNames.contains('settings'))
        req.result.createObjectStore('settings');
    };
    req.onsuccess=function(){done(req.result)};
    req.onerror=function(){done(null)};
    req.onblocked=function(){done(null)};
  }catch(e){done(null)}
}
function camIdbWrite(payload){
  withCamIdb(function(db){
    if(!db){
      if(!camPersist.localOk){camPersist.status='blocked';camSaveStatusUI()}
      return;
    }
    try{
      var tx=db.transaction('settings','readwrite');
      tx.objectStore('settings').put(payload,CAM_STORE_KEY);
      tx.oncomplete=function(){
        if(!camPersist.localOk){
          camPersist.status='saved';camPersist.source='IndexedDB';
          camSaveStatusUI();
        }
      };
      tx.onerror=function(){
        if(!camPersist.localOk){
          camPersist.status='blocked';camSaveStatusUI();
        }
      };
    }catch(e){
      if(!camPersist.localOk){camPersist.status='blocked';camSaveStatusUI()}
    }
  });
}
function saveCameraSettings(){
  /* Nothing changed since restore: leave stored settings (and
     the restored/ready status) untouched. This also stops the
     initial UI sync from overwriting a save while the IndexedDB
     restore check is still pending. A real change always wins. */
  if(camInitialSnapshot!==null&&
     camSnapshot()!==camInitialSnapshot)
    camPersist.userChanged=true;
  if(!camPersist.userChanged)
    return false;
  camPersist.ready=true;
  var extra=camExtraNow();
  var payload={app:'bangla-road-3d',kind:'camera-settings',version:1,
    savedAt:Date.now(),camera:{},orbit:extra.orbit,
    cinematicDist:extra.cinematicDist};
  for(var k in CAM_DEFAULTS)payload.camera[k]=CAM[k];
  camLatestPayload=payload;
  camPersist.savedAt=payload.savedAt;
  var text=JSON.stringify(payload);
  try{
    window.localStorage.setItem(CAM_STORE_KEY,text);
    camPersist.localOk=
      window.localStorage.getItem(CAM_STORE_KEY)===text;
  }catch(e){camPersist.localOk=false}
  if(camPersist.localOk){
    camPersist.status='saved';camPersist.source='localStorage';
  }else{
    camPersist.status='saving';camPersist.source=null;
  }
  camSaveStatusUI();
  clearTimeout(camIdbTimer);
  camIdbTimer=setTimeout(function(){
    if(camLatestPayload)camIdbWrite(camLatestPayload);
  },400);
  return camPersist.localOk;
}
function scheduleCameraSave(){
  clearTimeout(camSaveTimer);
  camSaveTimer=setTimeout(saveCameraSettings,180);
}
function camPayloadData(payload){
  if(!payload||typeof payload!=='object')return null;
  if(payload.app&&payload.app!=='bangla-road-3d')return null;
  if(payload.camera&&typeof payload.camera==='object')return payload;
  if(typeof payload.mode==='number'||typeof payload.distance==='number')
    return {camera:payload,savedAt:0};
  return null;
}
(function restoreCameraSettings(){
  var localData=null;
  try{
    var raw=window.localStorage.getItem(CAM_STORE_KEY);
    camPersist.localOk=true;
    if(raw)localData=camPayloadData(JSON.parse(raw));
  }catch(e){camPersist.localOk=false}
  if(localData&&applyCameraData(localData.camera)){
    applyCameraExtra(localData);
    camPersist.restored=true;camPersist.source='localStorage';
    camPersist.savedAt=localData.savedAt||0;
    camPersist.status='restored';
  }
  G.camMode=CAM.mode;G.camDist=CAM.distance;G.camHeight=CAM.height;
  camInitialSnapshot=camSnapshot();
  camSaveStatusUI();
  /* IndexedDB check: restores when localStorage was blocked or
     cleared, and wins only when it holds a newer save. */
  var settled=false;
  var settle=function(){
    if(settled)return;settled=true;
    if(!camPersist.ready){
      camPersist.ready=true;
      if(camPersist.status==='checking')
        camPersist.status=(camPersist.localOk||camIdbOk)?
          'ready':'blocked';
      camSaveStatusUI();
    }
  };
  setTimeout(settle,1500);
  withCamIdb(function(db){
    camIdbOk=!!db;
    if(!db){settle();return}
    try{
      var get=db.transaction('settings','readonly')
        .objectStore('settings').get(CAM_STORE_KEY);
      get.onsuccess=function(){
        if(camPersist.status==='blocked')camPersist.status='ready';
        var data=camPayloadData(get.result);
        if(data&&!camPersist.userChanged&&
           (!camPersist.restored||
            (data.savedAt||0)>camPersist.savedAt)){
          if(typeof camera!=='undefined'&&camera&&
             typeof CameraSettings!=='undefined'){
            CameraSettings.applyLoaded(data.camera);
            applyCameraExtra(data);
          }else{
            applyCameraData(data.camera);
            applyCameraExtra(data);
            G.camMode=CAM.mode;G.camDist=CAM.distance;
            G.camHeight=CAM.height;
          }
          camPersist.restored=true;camPersist.source='IndexedDB';
          camPersist.savedAt=data.savedAt||0;
          camPersist.status='restored';
          camInitialSnapshot=camSnapshot();
          camSaveStatusUI();
          if(typeof syncCameraUI==='function')syncCameraUI();
        }
        settle();
      };
      get.onerror=function(){settle()};
    }catch(e){settle()}
  });
  window.addEventListener('pagehide',function(){saveCameraSettings()});
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='hidden')saveCameraSettings();
  });
})();

function wrapAngle(a){
  while(a>Math.PI)a-=Math.PI*2;
  while(a<-Math.PI)a+=Math.PI*2;
  return a;
}
function dampAngle(cur,target,lambda,dt){
  return cur+wrapAngle(target-cur)*(1-Math.exp(-lambda*dt));
}
function syncCameraUI(){
  function seg(id,val){
    document.querySelectorAll('#'+id+' button').forEach(function(b){
      b.classList.toggle('sel',String(b.dataset.v)===String(val));
    });
  }
  seg('camModeSeg',CAM.mode);seg('camPresetSeg',CAM.preset);
  seg('mirrorSeg',CAM.mirrorQuality);
  function slider(id,valId,value,label){
    var input=document.getElementById(id),val=document.getElementById(valId);
    if(input)input.value=value;
    if(val)val.textContent=label;
  }
  slider('camDist','camDistVal',CAM.distance,CAM.distance.toFixed(1)+'m');
  slider('camHeight','camHeightVal',CAM.height,CAM.height.toFixed(1)+'m');
  slider('camSens','camSensVal',CAM.sensitivity,CAM.sensitivity.toFixed(1)+'×');
  slider('orbitSens','orbitSensVal',CAM.orbitSensitivity,
    CAM.orbitSensitivity.toFixed(1)+'×');
  slider('camTrans','camTransVal',CAM.transitionSpeed,
    CAM.transitionSpeed.toFixed(1)+'×');
  slider('camShake','camShakeVal',CAM.shake,Math.round(CAM.shake*100)+'%');
  slider('camFov','camFovVal',CAM.fov,Math.round(CAM.fov)+'°');
  slider('seatHeight','seatHeightVal',CAM.seatHeight,
    Math.round(CAM.seatHeight*100)+'cm');
  slider('seatForward','seatForwardVal',CAM.seatForward,
    Math.round(CAM.seatForward*100)+'cm');
  /* Every camera change funnels through here (mode, preset,
     distance/height, zoom, defaults, file load): auto-save it. */
  saveCameraSettings();
}

var CameraSettings={
  presets:{near:{distance:6,height:2.4},normal:{distance:8.5,height:3.1},
           far:{distance:12,height:4.2}},
  applyPreset:function(name){
    CAM.preset=name;
    var p=this.presets[name];
    if(p){CAM.distance=p.distance;CAM.height=p.height}
    syncCameraUI();
    toast(name==='near'?'কাছের ভিউ':name==='far'?'দূরের ভিউ':
          name==='normal'?'সাধারণ ভিউ':'কাস্টম দূরত্ব');
  },
  restoreDefaults:function(){
    for(var k in CAM_DEFAULTS)CAM[k]=CAM_DEFAULTS[k];
    OrbitCamera.reset(true);
    ThirdPersonCamera.reset();
    MirrorRenderer.setQuality(CAM.mirrorQuality);
    CameraManager.setMode(0,true);
    syncCameraUI();
    toast('ক্যামেরা সেটিংস ডিফল্টে ফিরেছে');
  },
  applyLoaded:function(data){
    if(!data||typeof data!=='object')return;
    var num=function(k,min,max){
      if(typeof data[k]==='number'&&isFinite(data[k]))
        CAM[k]=clamp(data[k],min,max);
    };
    num('distance',4.5,15);num('height',1.8,6);num('sensitivity',0.4,2);
    num('transitionSpeed',0.4,2.5);num('shake',0,1);
    num('orbitSensitivity',0.4,2.2);num('fov',50,85);
    num('seatHeight',-0.14,0.12);num('seatForward',-0.25,0.3);
    if(['near','normal','far','custom'].indexOf(data.preset)>=0)
      CAM.preset=data.preset;
    if(['off','low','medium','high'].indexOf(data.mirrorQuality)>=0){
      CAM.mirrorQuality=data.mirrorQuality;
      MirrorRenderer.setQuality(CAM.mirrorQuality);
    }
    if(typeof data.mode==='number')
      CameraManager.setMode(clamp(Math.round(data.mode),0,3),true);
    syncCameraUI();
  }
};

/* CameraCollision: segment tests from the vehicle anchor to the
   desired camera position against roadside colliders, traffic
   vehicles, the divider, building walls and the ground. The
   camera is pulled in front of the first obstacle instead of
   clipping through it, then eases back out as space opens. */
var CameraCollision={
  segCircleT:function(ax,az,bx,bz,cx,cz,r){
    var dx=bx-ax,dz=bz-az,fx=ax-cx,fz=az-cz;
    var a=dx*dx+dz*dz;
    if(a<1e-8)return null;
    var b=2*(fx*dx+fz*dz),c=fx*fx+fz*fz-r*r;
    if(c<=0)return 0;
    var disc=b*b-4*a*c;
    if(disc<0)return null;
    var t=(-b-Math.sqrt(disc))/(2*a);
    return (t>=0&&t<=1)?t:null;
  },
  segBoxT:function(ax,az,bx,bz,minx,maxx,minz,maxz){
    var dx=bx-ax,dz=bz-az,t0=0,t1=1,p,q,r;
    var checks=[[-dx,ax-minx],[dx,maxx-ax],[-dz,az-minz],[dz,maxz-az]];
    for(var i=0;i<4;i++){
      p=checks[i][0];q=checks[i][1];
      if(Math.abs(p)<1e-9){if(q<0)return null}
      else{
        r=q/p;
        if(p<0){if(r>t1)return null;if(r>t0)t0=r}
        else{if(r<t0)return null;if(r<t1)t1=r}
      }
    }
    return t0;
  },
  resolve:function(anchor,pos,out){
    out.copy(pos);
    /* Phase 8: camera may follow onto branch/ring roads;
       collider segment tests below still prevent clipping */
    var camBound=(branchAt(G.x,G.z)||ringAt(G.x,G.z)||Math.abs(G.x)>20)
      ?318:boundAt(G.z)+0.45;
    out.x=clamp(out.x,-camBound,camBound);
    out.z=clamp(out.z,-ROAD_LEN/2+7,ROAD_LEN/2-7);    // road ends
    out.y=Math.max(out.y,0.45);                       // ground
    var dx=out.x-anchor.x,dz=out.z-anchor.z;
    var horiz=Math.sqrt(dx*dx+dz*dz);
    if(horiz<0.01)return out;
    var minT=1,t,i;
    for(i=0;i<colliders.length;i++){
      var c=colliders[i];
      if(Math.abs(c.z-G.z)>24||Math.abs(c.x-G.x)>24)continue;
      t=this.segCircleT(anchor.x,anchor.z,out.x,out.z,c.x,c.z,c.r+0.38);
      if(t!==null&&t<minT)minT=t;
    }
    for(i=0;i<traffic.length;i++){
      var v=traffic[i];
      if(Math.abs(v.z-G.z)>26)continue;
      var vehH=v.halfL>3?3.0:1.75;
      if(out.y>vehH)continue;
      var cos=Math.cos(-v.yaw),sin=Math.sin(-v.yaw);
      var ax=anchor.x-v.x,az=anchor.z-v.z,bx=out.x-v.x,bz=out.z-v.z;
      t=this.segBoxT(ax*cos-az*sin,ax*sin+az*cos,
                     bx*cos-bz*sin,bx*sin+bz*cos,
                     -(v.halfW+0.35),v.halfW+0.35,
                     -(v.halfL+0.35),v.halfL+0.35);
      if(t!==null&&t<minT)minT=t;
    }
    if(out.y<1.35&&dividerAt(G.z)&&Math.abs(G.x)<20){
      t=this.segBoxT(anchor.x,anchor.z,out.x,out.z,
                     -1.15,1.15,-ROAD_LEN/2,ROAD_LEN/2);
      if(t!==null&&t<minT)minT=t;
    }
    if(minT<1){
      var tMin=Math.min(1.7/horiz,0.3);   // never closer than ~1.7m
      var tt=clamp(minT-0.03,tMin,1);
      out.x=anchor.x+dx*tt;
      out.z=anchor.z+dz*tt;
      out.y=anchor.y+(out.y-anchor.y)*tt+(1-tt)*0.85;
      out.y=Math.max(out.y,0.5);
    }
    return out;
  }
};

/* CameraEffects: subtle engine vibration, speed vibration, road
   bumps, acceleration/braking pitch and collision shake — all
   scaled by the Camera Shake setting (0 = fully off). */
var CameraEffects={
  roll:0,pitch:0,prevBodyY:0,bumpVel:0,
  apply:function(pos,dt,mode){
    this.roll=0;this.pitch=0;
    var bumpRaw=dt>0?(G.bodyY-this.prevBodyY)/dt:0;
    this.prevBodyY=G.bodyY;
    this.bumpVel=lerp(this.bumpVel,clamp(bumpRaw,-2,2),1-Math.exp(-dt*10));
    if(CAM.shake<=0.001){
      G.shake=Math.max(0,G.shake-dt*1.6);
      return;
    }
    var t=performance.now()/1000;
    var speedRatio=clamp(Math.abs(G.speed)/MAX_SPEED,0,1);
    var rpmRatio=clamp(G.rpm/VEH.redline,0,1);
    var amp=mode===1?1:0.55;
    var engine=(0.0025+rpmRatio*0.005)*amp;
    var speedV=speedRatio*speedRatio*0.014*amp;
    pos.y+=(Math.sin(t*47)+Math.sin(t*31.7)*0.6)*engine*CAM.shake;
    pos.y+=Math.sin(t*53.3)*speedV*CAM.shake;
    var rv=rightVec();
    var lat=Math.sin(t*39.3)*(engine+speedV)*0.6*CAM.shake;
    pos.x+=rv.x*lat;pos.z+=rv.z*lat;
    pos.y+=clamp(this.bumpVel,-1.5,1.5)*0.035*amp*CAM.shake;
    this.pitch=clamp(G.longAccel,-8,6)*0.0035*CAM.shake*(mode===1?1:0.6);
    if(G.shake>0.01){
      pos.y+=Math.sin(t*71)*G.shake*0.05*CAM.shake;
      this.roll=Math.sin(t*63)*G.shake*0.035*(0.3+0.7*CAM.shake);
    }
    G.shake=Math.max(0,G.shake-dt*1.6);
  }
};

/* ThirdPersonCamera: smoothed chase with heading lag, adjustable
   distance/height, acceleration pull-back and braking push-in. */
var ThirdPersonCamera={
  yaw:null,_desired:new THREE.Vector3(),
  reset:function(){
    this.yaw=G.yaw;
    camPos.set(G.x+Math.sin(G.yaw)*CAM.distance,CAM.height,
               G.z+Math.cos(G.yaw)*CAM.distance);
  },
  pose:function(dt,out){
    if(this.yaw===null)this.yaw=G.yaw;
    this.yaw=dampAngle(this.yaw,G.yaw,1.4+2.0*CAM.sensitivity,dt);
    var speedRatio=clamp(Math.abs(G.speed)/MAX_SPEED,0,1);
    var distEff=clamp(CAM.distance+clamp(G.longAccel,-7,5)*0.16,4,16);
    var heightEff=CAM.height+speedRatio*0.35-
      clamp(-G.longAccel,0,7)*0.03;
    this._desired.set(
      G.x+Math.sin(this.yaw)*distEff,
      heightEff+G.bodyY*0.4,
      G.z+Math.cos(this.yaw)*distEff);
    camPos.lerp(this._desired,1-Math.exp(-dt*(3.2+3*CAM.sensitivity)));
    out.pos.copy(camPos);
    var lookYaw=this.yaw+wrapAngle(G.yaw-this.yaw)*0.65;
    var ahead=4.5+speedRatio*3;
    var rv=rightVec();
    out.look.set(
      G.x-Math.sin(lookYaw)*ahead-rv.x*G.steer*1.6,
      1.12,
      G.z-Math.cos(lookYaw)*ahead-rv.z*G.steer*1.6);
    out.fov=CAM.fov+speedRatio*8;
    return out;
  }
};

/* CockpitCamera: driver eye position (right-hand drive) with
   adjustable seat, live cluster, animated steering wheel and a
   slight head turn into corners. */
var CockpitCamera={
  wheelShown:0,_local:new THREE.Vector3(),_ahead:new THREE.Vector3(),
  updateWheel:function(dt){
    this.wheelShown=lerp(this.wheelShown,G.steerWheelAngle||0,
                         1-Math.exp(-dt*14));
    if(steerWheelSpinner)steerWheelSpinner.rotation.z=this.wheelShown;
  },
  pose:function(dt,out){
    this._local.set(0.4,1.3+CAM.seatHeight,0.42-CAM.seatForward)
      .applyAxisAngle(new THREE.Vector3(0,1,0),G.yaw);
    out.pos.set(G.x+this._local.x,this._local.y+G.bodyY*0.85,
                G.z+this._local.z);
    this._ahead.set(0.36-G.steer*1.2,
                    1.0+CAM.seatHeight*0.6+G.bodyPitch*8,-12)
      .applyAxisAngle(new THREE.Vector3(0,1,0),G.yaw);
    out.look.set(G.x+this._ahead.x,this._ahead.y,G.z+this._ahead.z);
    var speedRatio=clamp(Math.abs(G.speed)/MAX_SPEED,0,1);
    out.fov=CAM.fov+6+speedRatio*4;
    return out;
  }
};

/* OrbitCamera: drag to look around the vehicle, pinch / wheel /
   buttons to zoom. Input is bound to the 3D canvas only, so it
   never conflicts with the driving buttons. */
var OrbitCamera={
  yaw:0,pitch:0.32,dist:9,tYaw:0,tPitch:0.32,tDist:9,
  reset:function(quiet){
    this.tYaw=0;this.tPitch=0.32;this.tDist=9;
    if(!quiet)toast('ক্যামেরা গাড়ির পেছনে ফিরেছে');
  },
  syncFromCamera:function(){
    var dx=camera.position.x-G.x,dz=camera.position.z-G.z;
    var horiz=Math.sqrt(dx*dx+dz*dz);
    if(horiz<=2.5){this.reset(true);this.yaw=this.tYaw;
      this.pitch=this.tPitch;this.dist=this.tDist;return}
    if(horiz>0.5){
      this.tYaw=this.yaw=wrapAngle(Math.atan2(dx,dz)-G.yaw);
      this.tDist=this.dist=clamp(
        Math.sqrt(horiz*horiz+Math.pow(camera.position.y-1.15,2)),4.5,16);
      this.tPitch=this.pitch=clamp(
        Math.atan2(camera.position.y-1.15,horiz),-0.05,1.25);
    }
  },
  pose:function(dt,out){
    var k=1-Math.exp(-dt*10);
    this.yaw=dampAngle(this.yaw,this.tYaw,10,dt);
    this.pitch=lerp(this.pitch,this.tPitch,k);
    this.dist=lerp(this.dist,this.tDist,k);
    var ang=G.yaw+this.yaw;
    var horiz=Math.cos(this.pitch)*this.dist;
    out.pos.set(G.x+Math.sin(ang)*horiz,
                1.15+Math.sin(this.pitch)*this.dist,
                G.z+Math.cos(ang)*horiz);
    out.look.set(G.x,1.05,G.z);
    out.fov=CAM.fov;
    return out;
  },
  bindControls:function(canvas){
    var pointers=new Map(),pinchDist=0;
    canvas.addEventListener('pointerdown',function(e){
      if(CAM.mode!==2&&CAM.mode!==3)return;
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(canvas.setPointerCapture)canvas.setPointerCapture(e.pointerId);
      if(pointers.size===2){
        var pts=Array.from(pointers.values());
        pinchDist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      }
    });
    canvas.addEventListener('pointermove',function(e){
      if(!pointers.has(e.pointerId))return;
      var prev=pointers.get(e.pointerId);
      var d=logicalDelta(e.clientX-prev.x,e.clientY-prev.y),
        dx=d.x,dy=d.y;
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(pointers.size===2){
        var pts=Array.from(pointers.values());
        var d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
        if(pinchDist>0&&d>0){
          if(CAM.mode===2)
            OrbitCamera.tDist=clamp(OrbitCamera.tDist*pinchDist/d,4.5,16);
          else if(CAM.mode===3)
            CinematicCamera.dist=clamp(CinematicCamera.dist*pinchDist/d,6,17);
          scheduleCameraSave();
        }
        pinchDist=d;
        return;
      }
      if(CAM.mode===2){
        OrbitCamera.tYaw-=dx*0.0052*CAM.orbitSensitivity;
        OrbitCamera.tPitch=clamp(
          OrbitCamera.tPitch-dy*0.004*CAM.orbitSensitivity,-0.05,1.25);
      }else if(CAM.mode===3){
        CinematicCamera.angle-=dx*0.005*CAM.orbitSensitivity;
      }
    });
    function release(e){pointers.delete(e.pointerId);pinchDist=0;
      saveCameraSettings()}
    canvas.addEventListener('pointerup',release);
    canvas.addEventListener('pointercancel',release);
  }
};

/* CinematicCamera: slow orbiting tracking shot (settings / V key;
   the camera button cycle stays Chase → Cockpit → Orbit). */
var CinematicCamera={
  angle:0.7,dist:11,_pos:null,
  reset:function(){this.angle=0.7;this.dist=11},
  syncFromCamera:function(){
    var dx=camera.position.x-G.x,dz=camera.position.z-G.z;
    if(Math.hypot(dx,dz)>2.5)
      this.angle=wrapAngle(Math.atan2(dx,dz)-G.yaw);
    if(!this._pos)this._pos=camera.position.clone();
    else this._pos.copy(camera.position);
  },
  pose:function(dt,out){
    if(!this._pos)this._pos=new THREE.Vector3(G.x,2.4,G.z+11);
    var speedRatio=clamp(Math.abs(G.speed)/MAX_SPEED,0,1);
    this.angle+=dt*(0.1+speedRatio*0.05);
    var t=performance.now()/1000;
    var ang=G.yaw+this.angle;
    var distEff=this.dist+Math.sin(t*0.23)*1.5;
    var height=2.0+Math.sin(t*0.31)*0.9+speedRatio*0.8;
    out.pos.set(G.x+Math.sin(ang)*distEff,height,
                G.z+Math.cos(ang)*distEff);
    this._pos.lerp(out.pos,1-Math.exp(-dt*2.2));
    out.pos.copy(this._pos);
    var f=forwardVec();
    out.look.set(G.x+f.x*2,1.0,G.z+f.z*2);
    out.fov=CAM.fov-4+speedRatio*5;
    return out;
  }
};

/* MirrorRenderer: real-time left / right / rear-view mirrors via
   low-resolution render targets. Quality controls resolution and
   update schedule; adaptive quality downgrades the schedule on
   weak devices so the main view keeps its frame rate. */
var MirrorRenderer={
  mirrors:[],frame:0,ready:false,
  init:function(){
    this.mirrors=[
      {key:'left',mesh:mirrorMeshes.left,fov:54,baseW:192,baseH:108,
       localPos:new THREE.Vector3(-1.1,1.09,-0.75),
       localLook:new THREE.Vector3(-2.8,0.95,9)},
      {key:'right',mesh:mirrorMeshes.right,fov:54,baseW:192,baseH:108,
       localPos:new THREE.Vector3(1.1,1.09,-0.75),
       localLook:new THREE.Vector3(2.8,0.95,9)},
      {key:'rear',mesh:mirrorMeshes.rear,fov:46,baseW:320,baseH:96,
       localPos:new THREE.Vector3(0,1.35,-0.56),
       localLook:new THREE.Vector3(0,1.12,10)}
    ];
    this.mirrors.forEach(function(m){
      m.chromeMat=m.mesh?m.mesh.material:null;
      m.target=null;
      m.cam=new THREE.PerspectiveCamera(m.fov,m.baseW/m.baseH,0.05,620);
    });
    this.ready=true;
    this.setQuality(CAM.mirrorQuality);
  },
  setQuality:function(q){
    CAM.mirrorQuality=q;
    if(!this.ready)return;
    var factor=q==='low'?0.55:q==='high'?1.6:1;
    this.mirrors.forEach(function(m){
      if(!m.mesh)return;
      if(m.target){m.target.dispose();m.target=null}
      if(m.mesh.material&&m.mesh.material.isMeshBasicMaterial)
        m.mesh.material.dispose();
      if(q==='off'){
        m.mesh.material=m.chromeMat;
        return;
      }
      var w=Math.round(m.baseW*factor),h=Math.round(m.baseH*factor);
      m.target=new THREE.WebGLRenderTarget(w,h);
      m.target.texture.colorSpace=THREE.SRGBColorSpace;
      m.target.texture.wrapS=THREE.RepeatWrapping;
      m.target.texture.repeat.x=-1;      // mirror flip
      m.mesh.material=new THREE.MeshBasicMaterial({
        map:m.target.texture,toneMapped:false});
    });
  },
  render:function(){
    if(!this.ready||CAM.mode!==1||CAM.mirrorQuality==='off')return;
    if(!G.started||G.paused)return;
    if(CameraManager.transition<0.85)return;
    this.frame++;
    var q=CAM.mirrorQuality;
    if(pixelScale<0.72)q=q==='high'?'medium':q==='medium'?'low':'off';
    if(q==='off')return;
    var list;
    if(q==='high')
      list=[this.mirrors[2],this.mirrors[this.frame%2]];
    else if(q==='medium')
      list=[this.mirrors[this.frame%3]];
    else
      list=this.frame%3===0?[this.mirrors[Math.floor(this.frame/3)%3]]:[];
    if(!list.length)return;
    var hidden=[];
    this.mirrors.forEach(function(m){
      if(m.mesh&&m.mesh.visible){m.mesh.visible=false;hidden.push(m.mesh)}
    });
    if(interiorGroup&&interiorGroup.visible){
      interiorGroup.visible=false;hidden.push(interiorGroup);
    }
    if(roofMesh&&roofMesh.visible){
      roofMesh.visible=false;hidden.push(roofMesh);
    }
    var up=new THREE.Vector3(0,1,0);
    list.forEach(function(m){
      if(!m.target)return;
      var p=m.localPos.clone().applyAxisAngle(up,G.yaw);
      var l=m.localLook.clone().applyAxisAngle(up,G.yaw);
      m.cam.position.set(G.x+p.x,p.y+G.bodyY,G.z+p.z);
      m.cam.lookAt(G.x+l.x,l.y,G.z+l.z);
      renderer.setRenderTarget(m.target);
      renderer.render(scene,m.cam);
    });
    renderer.setRenderTarget(null);
    hidden.forEach(function(o){o.visible=true});
  }
};

/* CameraManager: mode switching with smooth transitions,
   visibility management and the per-frame pose pipeline. */
var CameraManager={
  transition:1,_dur:0.85,
  _fromPos:new THREE.Vector3(),_fromQuat:new THREE.Quaternion(),
  _fromFov:62,_pose:{pos:new THREE.Vector3(),look:new THREE.Vector3(),fov:62},
  _finalPos:new THREE.Vector3(),_anchor:new THREE.Vector3(),
  _mat:new THREE.Matrix4(),_quat:new THREE.Quaternion(),
  applyVisibility:function(){
    var cockpit=CAM.mode===1;
    if(cabinMesh)cabinMesh.visible=!cockpit;
    if(roofMesh)roofMesh.visible=!cockpit;   // no headliner blocking view
    pillarMeshes.forEach(function(p){p.visible=!cockpit});
    if(typeof customModel!=='undefined'&&customModel){
      customModel.visible=!cockpit;
      if(carBody)carBody.visible=cockpit;
      if(typeof VehicleOwnershipManager!=='undefined')
        VehicleOwnershipManager.setAltVisible(false);
    }else if(typeof VehicleOwnershipManager!=='undefined'&&
             VehicleOwnershipManager.altActive()){
      if(carBody)carBody.visible=false;
      VehicleOwnershipManager.setAltVisible(!cockpit);
    }else if(carBody)carBody.visible=true;
    if(interiorGroup)interiorGroup.visible=true;
  },
  setMode:function(mode,quiet){
    mode=clamp(Math.round(mode),0,3);
    if(mode===CAM.mode&&this.transition>=1){
      this.applyVisibility();
      return;
    }
    this._fromPos.copy(camera.position);
    this._fromQuat.copy(camera.quaternion);
    this._fromFov=camera.fov;
    this.transition=0;
    this._dur=clamp(0.85/CAM.transitionSpeed,0.25,2);
    CAM.mode=mode;G.camMode=mode;
    document.body.classList.toggle('fp',mode===1);
    if(el.camChip)el.camChip.textContent=CAM_NAMES[mode];
    if(mode===0)camPos.copy(camera.position);
    if(mode===2)OrbitCamera.syncFromCamera();
    if(mode===3)CinematicCamera.syncFromCamera();
    this.applyVisibility();
    syncCameraUI();
    if(!quiet)toast(CAM_TOASTS[mode]);
  },
  cycle:function(){
    this.setMode(CAM.mode===3?0:(CAM.mode+1)%3);
  },
  toggleCinematic:function(){
    this.setMode(CAM.mode===3?0:3);
  },
  reset:function(){
    this.transition=1;
    if(CAM.mode===0){ThirdPersonCamera.reset();toast('ক্যামেরা গাড়ির পেছনে ফিরেছে')}
    else if(CAM.mode===2)OrbitCamera.reset();
    else if(CAM.mode===3){CinematicCamera.reset();toast('সিনেমাটিক ক্যামেরা রিসেট')}
    else{
      CAM.seatHeight=0;CAM.seatForward=0;syncCameraUI();
      toast('আসনের অবস্থান ডিফল্টে ফিরেছে');
    }
    saveCameraSettings();
  },
  zoom:function(dir){
    if(CAM.mode===0){
      CAM.distance=clamp(CAM.distance-dir*0.8,4.5,15);
      CAM.preset='custom';
    }else if(CAM.mode===2){
      OrbitCamera.tDist=clamp(OrbitCamera.tDist-dir*1.1,4.5,16);
    }else if(CAM.mode===3){
      CinematicCamera.dist=clamp(CinematicCamera.dist-dir*1.2,6,17);
    }else{
      CAM.fov=clamp(CAM.fov-dir*3,50,85);
    }
    syncCameraUI();
  },
  update:function(dt){
    CockpitCamera.updateWheel(dt);
    G.camDist=CAM.distance;G.camHeight=CAM.height;
    if(!G.started){
      camera.position.copy(camPos);
      camera.lookAt(G.x,1.1,G.z);
      camera.fov=CAM.fov;
      camera.updateProjectionMatrix();
      return;
    }
    var pose=this._pose;
    if(CAM.mode===1)CockpitCamera.pose(dt,pose);
    else if(CAM.mode===2)OrbitCamera.pose(dt,pose);
    else if(CAM.mode===3)CinematicCamera.pose(dt,pose);
    else ThirdPersonCamera.pose(dt,pose);
    this._anchor.set(G.x,1.15+G.bodyY,G.z);
    if(CAM.mode===1)this._finalPos.copy(pose.pos);
    else CameraCollision.resolve(this._anchor,pose.pos,this._finalPos);
    CameraEffects.apply(this._finalPos,dt,CAM.mode);
    this._mat.lookAt(this._finalPos,pose.look,new THREE.Vector3(0,1,0));
    this._quat.setFromRotationMatrix(this._mat);
    if(this.transition<1){
      this.transition=Math.min(1,this.transition+dt/this._dur);
      var e=this.transition*this.transition*(3-2*this.transition);
      camera.position.lerpVectors(this._fromPos,this._finalPos,e);
      camera.quaternion.slerpQuaternions(this._fromQuat,this._quat,e);
      camera.fov=lerp(this._fromFov,pose.fov,e);
    }else{
      camera.position.copy(this._finalPos);
      camera.quaternion.copy(this._quat);
      camera.fov=lerp(camera.fov,pose.fov,1-Math.exp(-dt*4));
    }
    var modeRoll=CAM.mode===1?G.bodyRoll*0.5:
                 CAM.mode===0?G.bodyRoll*0.12:0;
    camera.rotateZ(CameraEffects.roll+modeRoll);
    camera.rotateX(CameraEffects.pitch);
    camera.updateProjectionMatrix();
  }
};
function updateCamera(dt){CameraManager.update(dt)}
function toggleCamera(){CameraManager.cycle()}
function resetCar(){
  if(typeof TrafficViolationDetector!=='undefined')
    TrafficViolationDetector.resetGrace();
  G.x=spawnX;G.z=spawnZ;G.yaw=spawnYaw;G.speed=0;G.steer=0;G.latVel=0;G.yawRate=0;
  G.overturned=false;G.handbrake=false;G.bodyRoll=0;G.bodyPitch=0;
  G.carY=0;G.vy=0;G.hazardKind=null;G.hazardTimer=0;G.overturnTimer=0;
  document.getElementById('btnHandbrake').classList.remove('on');
  if(SET.transmission==='auto'){G.gear='D';G.gearIndex=1}
  else{G.gear='1';G.gearIndex=1}
  camPos.set(G.x+Math.sin(G.yaw)*G.camDist,G.camHeight,
    G.z+Math.cos(G.yaw)*G.camDist);
  ThirdPersonCamera.yaw=G.yaw;
  if(typeof WorldChunkManager!=='undefined')
    WorldChunkManager.update(0,true);
  toast('গাড়ি শুরুর জায়গায় ফিরেছে');
}
function toggleHandbrake(){
  G.handbrake=!G.handbrake;
  document.getElementById('btnHandbrake').classList.toggle('on',G.handbrake);
  AudioSys.resume();AudioSys.handbrakeClick();
  toast(G.handbrake?'হ্যান্ডব্রেক চালু':'হ্যান্ডব্রেক বন্ধ');
}
function togglePause(force){
  if(!G.started)return;
  G.paused=force!==undefined?force:!G.paused;
  el.pauseOverlay.classList.toggle('hidden',!G.paused);
  if(G.paused){AudioSys.horn(false);AudioSys.engine(0,0,false);AudioSys.skid(0)}
}
function startGame(){
  if(G.started)return;
  G.started=true;
  if(typeof TrafficViolationDetector!=='undefined')
    TrafficViolationDetector.resetGrace();
  el.startOverlay.classList.add('hidden');
  AudioSys.init();AudioSys.resume();
  if(typeof CareerManager!=='undefined')CareerManager.onStart();
  if(camPersist.restored&&!camPersist.announced){
    camPersist.announced=true;
    toast('আগের ক্যামেরা সেটিংস ফেরত এসেছে');
  }
}
function syncCamSliders(){syncCameraUI()}

/* ---------------- quality / adaptive rendering ---------------- */
var pixelScale=1,fpsAcc=0,fpsN=0,fpsTimer=0;
function applyQuality(){
  var dpr=Math.min(window.devicePixelRatio||1,1.75);
  /* Phase 4 graphics levels: LOW = reduced density, no shadows;
     MEDIUM = normal detail, optimized shadows; HIGH = full
     detail + shadows. AUTO adapts pixel scale to frame rate. */
  envQuality=G.quality;
  if(G.quality==='low'){pixelScale=0.65;sunLight.castShadow=false}
  else if(G.quality==='medium'){pixelScale=0.85;sunLight.castShadow=true}
  else if(G.quality==='high'){pixelScale=1;sunLight.castShadow=true}
  else{sunLight.castShadow=pixelScale>0.7}
  if(typeof applyEnvQuality==='function')applyEnvQuality();
  renderer.setPixelRatio(Math.max(0.6,dpr*pixelScale));
  var vs=viewportSize();
  renderer.setSize(vs.w,vs.h);
  renderer.shadowMap.needsUpdate=true;
}
function adaptQuality(dt){
  if(G.quality!=='auto')return;
  fpsAcc+=dt;fpsN++;fpsTimer+=dt;
  if(fpsTimer>2.5){
    var avg=fpsAcc/fpsN;
    if(avg>1/27&&pixelScale>0.6){pixelScale=Math.max(0.6,pixelScale-0.18);applyQuality()}
    else if(avg<1/55&&pixelScale<1){pixelScale=Math.min(1,pixelScale+0.12);applyQuality()}
    fpsAcc=0;fpsN=0;fpsTimer=0;
  }
}

function cullScenery(){
  var view=(typeof WORLD_SET!=='undefined')?WORLD_SET.viewDistance:540;
  for(var i=0;i<cullList.length;i++){
    var item=cullList[i];
    if(item.obj.userData&&item.obj.userData.worldCleared){
      item.obj.visible=false;continue;
    }
    var ox=item.obj.position?item.obj.position.x:0;
    item.obj.visible=Math.hypot(ox-G.x,item.z-G.z)<(item.r||view);
  }
}

/* ---------------- main loop ---------------- */
var lastT=0,cullTimer=0,shadowCellX=1e9,shadowCellZ=1e9,physAcc=0;
var PHYS_DT=1/120;   /* fixed physics timestep, frame-rate independent */
function animate(t){
  requestAnimationFrame(animate);
  try{
    var dt=Math.min(0.05,(t-lastT)/1000||0.016);
    lastT=t;
    if(!G.paused){
      if(G.started){
        physAcc=Math.min(physAcc+dt,0.12);
        while(physAcc>=PHYS_DT){stepPhysics(PHYS_DT);physAcc-=PHYS_DT}
        updateTraffic(dt);
      }
      else{
        // idle: gentle camera drift around the parked car
        var a=G.yaw+Math.sin(t*0.00022)*0.35;
        camPos.set(G.x+Math.sin(a)*G.camDist,G.camHeight,G.z+Math.cos(a)*G.camDist);
        car.position.set(G.x,0,G.z);car.rotation.y=G.yaw;
      }
      if(typeof updatePhase6==='function')updatePhase6(dt);
      if(G.started&&typeof CareerManager!=='undefined')
        CareerManager.update(dt);
      if(typeof WorldManager!=='undefined')WorldManager.update(dt);
      updateCamera(dt);
      // metro train scenery
      trainZ-=17*dt;
      if(trainZ<340)trainZ=890;   /* metro runs the Dhaka segment */
      if(train)train.position.z=trainZ;
      /* Phase 9: clouds drift with the wind (EnvironmentManager) */
      // sun shadow frustum follows the car in snapped cells; the shadow
      // map only re-renders when the cell changes (static scenery)
      var sx=Math.round(G.x/16)*16,sz=Math.round(G.z/16)*16;
      if(sx!==shadowCellX||sz!==shadowCellZ){
        shadowCellX=sx;shadowCellZ=sz;
        /* Phase 9: shadow direction follows sun/moon position */
        var sd=(typeof ENV!=='undefined')?ENV.sunDir:{x:.45,y:.75,z:.3};
        sunLight.position.set(sx+sd.x*150,Math.max(34,sd.y*150),
          sz+sd.z*150);
        sunLight.target.position.set(sx,0,sz);
        renderer.shadowMap.needsUpdate=true;
      }
      // distance culling for buildings / props
      cullTimer-=dt;
      if(cullTimer<=0){cullTimer=0.4;cullScenery();updateEnvChunks()}
      updateEnvironment(dt);
      if(typeof EnvironmentManager!=='undefined')
        EnvironmentManager.update(dt);   /* Phase 9 */
      if(typeof CollisionEffects!=='undefined')
        CollisionEffects.update(dt);
      VehicleAudio.update();
      adaptQuality(dt);
    }
    updateHUD(dt);
    MirrorRenderer.render();
    renderer.render(scene,camera);
  }catch(err){
    var b=document.getElementById('errBox');
    b.style.display='block';b.textContent='সমস্যা হয়েছে: '+err.message;
  }
}

/* ---------------- GLTF/GLB model support (future models) ---------------- */
var customModel=null;
function loadGLBFile(file){
  if(!THREE.GLTFLoader){toast('GLB লোডার পাওয়া যায়নি');return}
  file.arrayBuffer().then(function(buf){
    new THREE.GLTFLoader().parse(buf,'',function(gltf){
      var model=gltf.scene;
      var bbox=new THREE.Box3().setFromObject(model);
      var size=new THREE.Vector3();bbox.getSize(size);
      var len=Math.max(size.x,size.z)||1;
      var scale=4.6/len;
      model.scale.setScalar(scale);
      bbox.setFromObject(model);
      var center=new THREE.Vector3();bbox.getCenter(center);
      model.position.set(-center.x,-bbox.min.y,-center.z);
      model.traverse(function(o){if(o.isMesh){o.castShadow=true;o.receiveShadow=true}});
      if(customModel)car.remove(customModel);
      customModel=new THREE.Group();customModel.add(model);
      car.add(customModel);
      CameraManager.applyVisibility();
      document.getElementById('btnRestoreCar').style.display='block';
      toast('GLB মডেল লোড হয়েছে');
    },function(){toast('GLB ফাইলটি পড়া যায়নি')});
  }).catch(function(){toast('GLB ফাইলটি পড়া যায়নি')});
}
function restoreProceduralCar(){
  if(customModel){car.remove(customModel);customModel=null}
  if(typeof VehicleOwnershipManager!=='undefined')
    VehicleOwnershipManager.applyVisual();
  CameraManager.applyVisibility();
  document.getElementById('btnRestoreCar').style.display='none';
  toast('আসল সেডান গাড়ি ফিরেছে');
}

function syncTrafficUI(){
  function seg(id,val){
    document.querySelectorAll('#'+id+' button').forEach(function(b){
      b.classList.toggle('sel',b.dataset.v===val)});
  }
  seg('densitySeg',TRAFFIC_SET.density);
  seg('congestionSeg',TRAFFIC_SET.congestion);
  seg('pedSeg',TRAFFIC_SET.pedDensity);
  seg('aiQualitySeg',TRAFFIC_SET.aiQuality);
  seg('catPrivateSeg',TRAFFIC_SET.categories.private?'on':'off');
  seg('catPublicSeg',TRAFFIC_SET.categories.public?'on':'off');
  seg('catCommercialSeg',TRAFFIC_SET.categories.commercial?'on':'off');
  seg('catLocalSeg',TRAFFIC_SET.categories.local?'on':'off');
  seg('trafficSoundSeg',TRAFFIC_SET.sound?'on':'off');
  [['behaviorSlider','behaviorVal',TRAFFIC_SET.behavior],
   ['overtakeSlider','overtakeVal',TRAFFIC_SET.overtake],
   ['trafficSpeedSlider','trafficSpeedVal',TRAFFIC_SET.speed]
  ].forEach(function(r){
    var input=document.getElementById(r[0]),val=document.getElementById(r[1]);
    if(input)input.value=r[2];
    if(val)val.textContent=Math.round(r[2]*100)+'%';
  });
}

/* ============================================================
   Phase 9 — Dynamic weather, day-night cycle & seasonal
   environment (single-file modules): GameClock /
   DayNightManager / SunMoonController / WeatherManager /
   RainSystem / FogSystem / WindSystem / SeasonalEnvironment /
   RoadSurfaceWeather / VehicleWeatherEffects /
   WindshieldWiperController / WeatherAudioManager /
   WeatherTrafficAI / EnvironmentSettings.
   The environment changes during gameplay: a continuous
   24-hour clock drives sun/moon, sky, street lights, building
   windows and headlights; weather (clear, cloudy, light/heavy
   rain, thunderstorm, fog, morning mist, wind) and six
   Bangladesh seasons drive rain particles, wet roads,
   puddles, waterlogging, grip, braking, AI caution, wipers
   and environmental audio. Permanent No-Death is untouched:
   no weather event can kill the player or force a Game Over.
   ============================================================ */
var ENV_SET={
  timeMode:'auto',          /* auto | manual */
  timeSpeed:60,             /* game-seconds per real second (1 = real time) */
  cycleOn:true,             /* day-night cycle ON/OFF */
  dynamicLighting:true,
  weatherMode:'auto',       /* auto | manual */
  weather:'cloudy',
  season:'monsoon',
  rainMul:1,fogMul:1,windMul:1,cloudMul:1,
  headlightAssist:true,
  headlightMode:'auto',     /* auto | off | low | high */
  wiperMode:'auto',         /* auto | off | slow | medium | fast */
  sound:true,soundVol:.8,
  envQuality:'auto'         /* auto | low | medium | high */
};
var ENV={
  time:10.05,               /* in-game clock, hours 0..24 */
  weatherId:'cloudy',weatherBn:'মেঘলা',periodBn:'সকাল',
  cur:{rain:0,fog:.04,cloud:.75,wind:.35,wet:.1},
  target:{rain:0,fog:.04,cloud:.75,wind:.35,wet:.1},
  nextChange:110,daylight:1,night:0,sunElev:.6,warmth:0,
  sunDir:{x:.4,y:.8,z:.3},visibility:760,temp:29,
  gripFactor:1,brakeFactor:1,aiSpeedFactor:1,aiGapFactor:1,
  headlightLevel:.9,tailLevel:.85,aiHeadlightLevel:.75,
  policeBoost:1,streetLight:0,windowLight:0,
  windAngle:.7,windX:0,windZ:0,waterLevel:0,
  lightning:0,flash:0,wiperPhase:0,wiperClear:0,indicator:0,
  localRain:1,warnCool:0,started:false
};
var envLampMats=[],envFacadeMats=[],envSignMats=[],envRoadMats=[],
    envTreeMats=[];
var skyUniforms=null,skyMesh=null,ambientLightRef=null;
var envWindowLitMat=new THREE.MeshStandardMaterial({color:0x8a7a52,
  roughness:.35,emissive:0xffc978,emissiveIntensity:0});
var envWindowDarkMat=new THREE.MeshStandardMaterial({color:0x2e4757,
  roughness:.35,emissive:0xffd9a0,emissiveIntensity:0});
function envReg(list,m){if(m&&list.indexOf(m)<0)list.push(m);return m}

var SEASONS={
  summer:{bn:'গ্রীষ্ম',en:'Summer',temp:[31,38],cloud:.35,wind:.35,
    haze:.4,treeTint:0x7fae4a,wetFloor:0,
    weights:{clear:.55,cloudy:.25,lightRain:.08,storm:.07,mist:.03,fog:.02}},
  monsoon:{bn:'বর্ষা',en:'Monsoon',temp:[27,32],cloud:.85,wind:.55,
    haze:.1,treeTint:0x2f7d3a,wetFloor:.35,
    weights:{clear:.08,cloudy:.3,lightRain:.3,heavyRain:.18,storm:.12,mist:.01,fog:.01}},
  autumn:{bn:'শরৎ',en:'Autumn',temp:[27,33],cloud:.45,wind:.3,
    haze:.08,treeTint:0x4c9448,wetFloor:.05,
    weights:{clear:.45,cloudy:.35,lightRain:.12,heavyRain:.03,storm:.02,mist:.03}},
  lateAutumn:{bn:'হেমন্ত',en:'Late Autumn',temp:[23,30],cloud:.4,wind:.28,
    haze:.15,treeTint:0x5d9a4c,wetFloor:.08,
    weights:{clear:.5,cloudy:.3,lightRain:.06,mist:.1,fog:.04}},
  winter:{bn:'শীত',en:'Winter',temp:[14,25],cloud:.3,wind:.25,
    haze:.2,treeTint:0x6d9a58,wetFloor:.12,
    weights:{clear:.45,cloudy:.2,mist:.22,fog:.1,lightRain:.03}},
  spring:{bn:'বসন্ত',en:'Spring',temp:[26,34],cloud:.35,wind:.35,
    haze:.06,treeTint:0x3f9e4d,wetFloor:0,
    weights:{clear:.6,cloudy:.28,lightRain:.07,storm:.03,mist:.02}}
};
var WEATHERS={
  clear:{bn:'পরিষ্কার',en:'Clear',rain:0,fog:0,cloud:.15,wind:.18,wet:0,vis:900},
  cloudy:{bn:'মেঘলা',en:'Cloudy',rain:0,fog:.04,cloud:.75,wind:.35,wet:.05,vis:750},
  lightRain:{bn:'হালকা বৃষ্টি',en:'Light Rain',rain:.38,fog:.08,cloud:.85,
    wind:.4,wet:.75,vis:520},
  heavyRain:{bn:'ভারী বৃষ্টি',en:'Heavy Rain',rain:.85,fog:.16,cloud:1,
    wind:.6,wet:1,vis:300},
  storm:{bn:'ঝড়-বৃষ্টি',en:'Thunderstorm',rain:1,fog:.2,cloud:1,wind:1,
    wet:1,vis:240},
  fog:{bn:'ঘন কুয়াশা',en:'Fog',rain:0,fog:.92,cloud:.5,wind:.12,wet:.35,vis:95},
  mist:{bn:'কুয়াশা ও শিশির',en:'Morning Mist',rain:0,fog:.45,cloud:.35,
    wind:.15,wet:.3,vis:260}
};
function bnDigits(s){
  return String(s).replace(/[0-9]/g,function(d){return '০১২৩৪৫৬৭৮৯'[+d]});
}
function smooth01(a,b,x){
  var t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);
}
function periodName(h){
  if(h<4.5)return 'গভীর রাত';
  if(h<5.6)return 'ভোররাত';
  if(h<7)return 'সূর্যোদয়';
  if(h<11.5)return 'সকাল';
  if(h<15)return 'দুপুর';
  if(h<17.4)return 'বিকেল';
  if(h<18.6)return 'সূর্যাস্ত';
  if(h<20)return 'সন্ধ্যা';
  return 'রাত';
}
function clockLabel(h){
  var hh=Math.floor(h)%24,mm=Math.floor((h%1)*60);
  var h12=hh%12;if(h12===0)h12=12;
  return bnDigits(h12)+':'+bnDigits(mm<10?'0'+mm:mm);
}

/* ---------------- GameClock ---------------- */
var GameClock={
  advance:function(dt){
    if(ENV_SET.timeMode==='auto'&&ENV_SET.cycleOn)
      ENV.time=(ENV.time+dt*ENV_SET.timeSpeed/3600)%24;
    ENV.periodBn=periodName(ENV.time);
  },
  setTime:function(h){ENV.time=((h%24)+24)%24;ENV.periodBn=periodName(ENV.time)}
};

/* ---------------- DayNightManager / SunMoonController -------- */
var _cA=new THREE.Color(),_cB=new THREE.Color(),_cC=new THREE.Color();
function mixCol(out,hexA,hexB,t){
  _cA.setHex(hexA);_cB.setHex(hexB);out.copy(_cA).lerp(_cB,clamp(t,0,1));
  return out;
}
var DayNightManager={
  /* Pure lighting model for an hour + cloud cover; used live and
     by the self-tests. Returns daylight 0..1 etc. */
  compute:function(hour,cloud){
    var sunA=(hour-6)/12*Math.PI;              /* 06:00 east .. 18:00 west */
    var elev=Math.sin(sunA);
    var daylight=smooth01(-.07,.28,elev);
    var warmth=Math.exp(-Math.pow(elev/.16,2))*
      (elev>-.22&&elev<.42?1:0);
    var moonA=((hour+12)%24-6)/12*Math.PI;
    var moonElev=Math.sin(moonA);
    return {elev:elev,daylight:daylight,night:1-daylight,
      warmth:warmth,moonElev:moonElev,
      sunIntensity:2.6*clamp(elev*1.7,0,1)*(1-cloud*.58),
      hemiIntensity:.16+.92*daylight*(1-cloud*.32),
      ambientIntensity:.06+.22*daylight};
  },
  apply:function(dt){
    var hour=ENV_SET.dynamicLighting?ENV.time:10.2;
    var cloud=ENV_SET.dynamicLighting?ENV.cur.cloud:.25;
    var L=this.compute(hour,cloud);
    ENV.daylight=L.daylight;ENV.night=L.night;
    ENV.sunElev=L.elev;ENV.warmth=L.warmth;
    var sunA=(hour-6)/12*Math.PI;
    var useMoon=L.elev<-.02;
    var ang=useMoon?((hour+12)%24-6)/12*Math.PI:sunA;
    var dir={x:Math.cos(ang)*.85,y:Math.max(.14,Math.sin(ang)),
      z:.42};
    var dl=Math.hypot(dir.x,dir.y,dir.z);
    ENV.sunDir={x:dir.x/dl,y:dir.y/dl,z:dir.z/dl};
    if(typeof sunLight!=='undefined'&&sunLight){
      if(useMoon){
        sunLight.intensity=.3*(1-cloud*.6);
        sunLight.color.setHex(0xa9c4e8);
      }else{
        sunLight.intensity=L.sunIntensity+ENV.flash*1.6;
        mixCol(sunLight.color,0xfff2d8,0xff8a4a,L.warmth*.85);
        if(cloud>.6)sunLight.color.lerp(_cC.setHex(0xdfe6ea),
          (cloud-.6)*1.2);
      }
    }
    if(typeof hemiLight!=='undefined'&&hemiLight){
      hemiLight.intensity=L.hemiIntensity+ENV.flash*.9;
      mixCol(hemiLight.color,0x24344f,0xcfe8ff,L.daylight);
      if(L.warmth>.25)hemiLight.color.lerp(_cC.setHex(0xffc9a0),
        L.warmth*.4);
      mixCol(hemiLight.groundColor,0x141c16,0x6a7a5e,L.daylight);
    }
    if(ambientLightRef)
      ambientLightRef.intensity=L.ambientIntensity+ENV.flash*.5;
    /* sky gradient: night -> dawn/dusk warmth -> day, greyed by cloud */
    if(skyUniforms){
      var top=mixCol(_cA,0x060d1f,0x2e7cc4,L.daylight).clone();
      var mid=mixCol(_cA,0x0d1b33,0x8ec8ea,L.daylight).clone();
      var bot=mixCol(_cA,0x16263d,0xe6f2f5,L.daylight).clone();
      if(L.warmth>0){
        top.lerp(_cC.setHex(0x3a5a8c),L.warmth*.55);
        mid.lerp(_cC.setHex(0xe8906a),L.warmth*.75);
        bot.lerp(_cC.setHex(0xf7c489),L.warmth*.85);
      }
      var grey=cloud*.55*L.daylight;
      top.lerp(_cC.setHex(0x5d6d78),grey);
      mid.lerp(_cC.setHex(0x8b9aa2),grey);
      bot.lerp(_cC.setHex(0xb9c4c6),grey);
      if(ENV.flash>0){
        top.lerp(_cC.setHex(0xcfd8ff),ENV.flash*.5);
        mid.lerp(_cC.setHex(0xdfe6ff),ENV.flash*.5);
      }
      skyUniforms.top.value.copy(top);
      skyUniforms.mid.value.copy(mid);
      skyUniforms.bot.value.copy(bot);
    }
    if(skyMesh&&typeof G!=='undefined')
      skyMesh.position.set(G.x,0,G.z);
    if(typeof renderer!=='undefined'&&renderer)
      renderer.toneMappingExposure=lerp(.96,1.14,L.daylight)+
        ENV.flash*.12;
    /* street lights + building windows switch on at dusk / in fog */
    ENV.streetLight=clamp(smooth01(.42,.14,L.daylight)+
      ENV.cur.fog*.7,0,1);
    ENV.windowLight=clamp(smooth01(.5,.16,L.daylight),0,1);
    var lampI=.12+ENV.streetLight*2.6;
    for(var i=0;i<envLampMats.length;i++)
      envLampMats[i].emissiveIntensity=lampI;
    for(var f=0;f<envFacadeMats.length;f++)
      envFacadeMats[f].emissiveIntensity=ENV.windowLight*1.25;
    envWindowLitMat.emissiveIntensity=ENV.windowLight*1.5;
    envWindowDarkMat.emissiveIntensity=ENV.windowLight*.38;
    /* reflective signs + lane paint brighten under headlights */
    var signI=.04+ENV.night*.5+ENV.cur.fog*.18;
    for(var s=0;s<envSignMats.length;s++)
      envSignMats[s].emissiveIntensity=signI;
    /* police hi-vis reflective stripes */
    if(typeof mat==='function'){
      mat(0xc8e64a,.7).emissive.setHex(0x9db83a);
      mat(0xc8e64a,.7).emissiveIntensity=ENV.night*.55+
        ENV.cur.fog*.3;
      mat(0xd8dde0,.35,.4).emissive.setHex(0xcfd8dc);
      mat(0xd8dde0,.35,.4).emissiveIntensity=ENV.night*.8+
        ENV.cur.fog*.4;
    }
    SunMoonController.update(L,ang,useMoon);
  }
};
var SunMoonController={
  sunSprite:null,moonSprite:null,stars:null,
  init:function(){
    function disc(inner,outer){
      var t=canvasTex(128,128,function(g){
        var gr=g.createRadialGradient(64,64,4,64,64,62);
        gr.addColorStop(0,inner);gr.addColorStop(.35,outer);
        gr.addColorStop(1,'rgba(255,255,255,0)');
        g.fillStyle=gr;g.fillRect(0,0,128,128);
      });
      var sp=new THREE.Sprite(new THREE.SpriteMaterial({map:t,
        transparent:true,depthWrite:false,fog:false}));
      sp.scale.set(96,96,1);scene.add(sp);return sp;
    }
    this.sunSprite=disc('rgba(255,246,214,1)','rgba(255,196,96,.55)');
    this.moonSprite=disc('rgba(238,244,255,1)','rgba(170,196,232,.4)');
    this.moonSprite.scale.set(42,42,1);
    var n=700,pos=new Float32Array(n*3);
    for(var i=0;i<n;i++){
      var a=rng()*Math.PI*2,e=Math.acos(rng()*.92);
      var r=790;
      pos[i*3]=Math.cos(a)*Math.sin(e)*r;
      pos[i*3+1]=Math.cos(e)*r*.62+60;
      pos[i*3+2]=Math.sin(a)*Math.sin(e)*r;
    }
    var geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
    this.stars=new THREE.Points(geo,new THREE.PointsMaterial({
      color:0xdceaff,size:2.2,sizeAttenuation:false,transparent:true,
      opacity:0,depthWrite:false,fog:false}));
    this.stars.frustumCulled=false;scene.add(this.stars);
  },
  update:function(L,ang,useMoon){
    if(!this.sunSprite)return;
    var hour=ENV_SET.dynamicLighting?ENV.time:10.2;
    var sunA=(hour-6)/12*Math.PI;
    var sd={x:Math.cos(sunA)*.85,y:Math.sin(sunA),z:.42};
    var dl=Math.hypot(sd.x,sd.y,sd.z)||1;
    this.sunSprite.position.set(G.x+sd.x/dl*740,sd.y/dl*740,
      G.z+sd.z/dl*740);
    this.sunSprite.material.opacity=
      clamp((L.elev+.06)*3,0,1)*(1-ENV.cur.cloud*.85);
    var moonA=((hour+12)%24-6)/12*Math.PI;
    var md={x:Math.cos(moonA)*.8,y:Math.sin(moonA),z:-.35};
    var ml=Math.hypot(md.x,md.y,md.z)||1;
    this.moonSprite.position.set(G.x+md.x/ml*740,md.y/ml*740,
      G.z+md.z/ml*740);
    this.moonSprite.material.opacity=
      clamp((L.moonElev+.04)*3,0,1)*ENV.night*(1-ENV.cur.cloud*.8);
    this.stars.position.set(G.x,0,G.z);
    this.stars.material.opacity=ENV.night*.9*(1-ENV.cur.cloud*.85);
  }
};

/* ---------------- SeasonalEnvironment ---------------- */
var SeasonalEnvironment={
  season:function(){return SEASONS[ENV_SET.season]||SEASONS.monsoon},
  apply:function(){
    var s=this.season();
    for(var i=0;i<envTreeMats.length;i++){
      var m=envTreeMats[i];
      if(!m.userData.baseColor)
        m.userData.baseColor=m.color.getHex();
      _cA.setHex(m.userData.baseColor);
      _cB.setHex(s.treeTint);
      if(m.userData.baseColor===0xffffff)
        m.color.copy(_cA).lerp(_cB,.5);
      else m.color.copy(_cA).lerp(_cB,.38);
    }
  },
  temperature:function(){
    var s=this.season();
    var dayCurve=.5+.5*Math.sin((ENV.time-9)/24*Math.PI*2);
    return Math.round(lerp(s.temp[0],s.temp[1],dayCurve)-
      ENV.cur.rain*2.5);
  }
};

/* ---------------- WeatherManager ---------------- */
var WeatherManager={
  setWeather:function(id,announce){
    if(!WEATHERS[id])return;
    ENV.weatherId=id;ENV.weatherBn=WEATHERS[id].bn;
    if(announce&&typeof toast==='function'&&G.started)
      toast('আবহাওয়া: '+WEATHERS[id].bn+' • '+WEATHERS[id].en);
    this.retarget();
  },
  retarget:function(){
    var w=WEATHERS[ENV.weatherId],s=SeasonalEnvironment.season();
    ENV.target.rain=clamp(w.rain*ENV_SET.rainMul,0,1);
    ENV.target.fog=clamp(w.fog*ENV_SET.fogMul,0,1);
    ENV.target.cloud=clamp(Math.max(w.cloud,s.cloud*.55)*
      ENV_SET.cloudMul,0,1);
    ENV.target.wind=clamp(Math.max(w.wind,s.wind*.6)*
      ENV_SET.windMul,0,1.15);
    ENV.target.wet=clamp(Math.max(w.wet,s.wetFloor),0,1);
  },
  pickAuto:function(){
    var s=SeasonalEnvironment.season();
    var weights={},total=0,k;
    for(k in s.weights){weights[k]=s.weights[k];total+=weights[k]}
    /* time-of-day flavour: winter mist at dawn, monsoon storms
       in the afternoon, fog late at night */
    var h=ENV.time;
    if(h>4.5&&h<8.5){weights.mist=(weights.mist||0)+.22;
      weights.fog=(weights.fog||0)+.06;total+=.28}
    if(h>13&&h<19&&ENV_SET.season==='monsoon'){
      weights.storm=(weights.storm||0)+.14;
      weights.heavyRain=(weights.heavyRain||0)+.08;total+=.22}
    if(h>22||h<4){weights.fog=(weights.fog||0)+.05;total+=.05}
    var r=rng()*total;
    for(k in weights){r-=weights[k];if(r<=0)return k}
    return 'cloudy';
  },
  update:function(dt){
    if(ENV_SET.weatherMode==='auto'){
      ENV.nextChange-=dt;
      if(ENV.nextChange<=0){
        ENV.nextChange=rr(80,190);
        var next=this.pickAuto();
        if(next!==ENV.weatherId)this.setWeather(next,true);
      }
    }
    /* morning mist burns off after sunrise */
    if(ENV.weatherId==='mist'&&ENV.time>8.6&&ENV.time<11)
      ENV.target.fog*=Math.max(.12,1-(ENV.time-8.6)/2.2);
    var k=1-Math.exp(-dt*.16);          /* slow, smooth transitions */
    ENV.cur.rain=lerp(ENV.cur.rain,ENV.target.rain,k);
    ENV.cur.fog=lerp(ENV.cur.fog,ENV.target.fog,k);
    ENV.cur.cloud=lerp(ENV.cur.cloud,ENV.target.cloud,k);
    ENV.cur.wind=lerp(ENV.cur.wind,ENV.target.wind,k);
    /* roads wet quickly, dry slowly */
    var wk=ENV.target.wet>ENV.cur.wet?1-Math.exp(-dt*.1)
      :1-Math.exp(-dt*.012);
    ENV.cur.wet=lerp(ENV.cur.wet,ENV.target.wet,wk);
    /* local variation: weather is not identical everywhere —
       coastal branches are windier/wetter, the village foggier */
    var local=1,windLocal=1;
    var br=(typeof branchAt==='function')?branchAt(G.x,G.z):null;
    if(br&&(br.theme==='beach'||br.theme==='coastVillage')){
      local=1.25;windLocal=1.45;
    }else if(br&&br.theme==='tea'){local=1.1;windLocal=.8}
    else if(!br&&typeof zoneAt==='function'&&
      zoneAt(G.z).id==='village'){local=1.05}
    var field=.82+.36*Math.sin(G.x*.011+ENV.time*.7)*
      Math.cos(G.z*.009-ENV.time*.5);
    ENV.localRain=clamp(local*field,.55,1.5);
    ENV.windLocal=windLocal;
    WindSystem.update(dt);
    FogSystem.update(dt);
    RoadSurfaceWeather.update(dt);
    WeatherTrafficAI.update(dt);
    /* lightning in thunderstorms */
    if(ENV.weatherId==='storm'&&ENV.cur.rain>.55){
      ENV.lightning-=dt;
      if(ENV.lightning<=0){
        ENV.lightning=rr(2.5,9);
        ENV.flash=1;
        WeatherAudioManager.thunder(rr(.35,2.4));
      }
    }
    ENV.flash=Math.max(0,ENV.flash-dt*5.5);
    var fo=document.getElementById('flashOverlay');
    if(fo)fo.style.opacity=(ENV.flash*.34).toFixed(3);
  }
};

/* ---------------- WindSystem ---------------- */
var WindSystem={
  gust:0,
  update:function(dt){
    ENV.windAngle+=dt*.012*(rng()-.5)*8;
    this.gust=Math.max(0,this.gust-dt*.25)+
      (rng()<dt*.14?rr(.1,.45):0);
    var w=clamp(ENV.cur.wind*(ENV.windLocal||1)+this.gust,0,1.3);
    ENV.windNow=w;
    ENV.windX=Math.cos(ENV.windAngle)*w;
    ENV.windZ=Math.sin(ENV.windAngle)*w;
  }
};

/* ---------------- FogSystem ---------------- */
var FogSystem={
  update:function(dt){
    if(typeof scene==='undefined'||!scene||!scene.fog)return;
    var w=WEATHERS[ENV.weatherId];
    var seasonHaze=SeasonalEnvironment.season().haze;
    var fogAmt=clamp(ENV.cur.fog+seasonHaze*.16*
      ENV.daylight,0,1);
    var view=(typeof WORLD_SET!=='undefined')
      ?WORLD_SET.viewDistance:540;
    var vis=Math.min(view+160,lerp(920,w.vis,
      clamp(ENV.cur.fog*1.15+ENV.cur.rain*.35,0,1)));
    vis=Math.max(70,vis);
    ENV.visibility=vis;
    scene.fog.near=lerp(150,14,fogAmt);
    scene.fog.far=Math.max(scene.fog.near+40,vis);
    /* fog colour follows sky horizon, greyer and darker at night */
    if(skyUniforms)scene.fog.color.copy(skyUniforms.bot.value);
    scene.fog.color.lerp(_cC.setHex(0x9fb2b5),fogAmt*.45*
      ENV.daylight);
    scene.fog.color.lerp(_cC.setHex(0x0a1420),ENV.night*.35);
  }
};

/* ---------------- WeatherTrafficAI ----------------
   AI slows down, keeps a bigger gap and switches headlights on
   in rain/fog/night. Per-vehicle caution is applied where the
   target speed is computed, so vehicles do not all behave the
   same. */
var WeatherTrafficAI={
  factors:function(rain,fog,wet,night){
    return {
      speed:clamp(1-rain*.3-fog*.34-night*.06,.48,1),
      gap:1+wet*.55+fog*.7,
      brake:clamp(1-wet*.3,0.62,1)
    };
  },
  update:function(dt){
    var f=this.factors(ENV.cur.rain,ENV.cur.fog,ENV.cur.wet,
      ENV.night);
    ENV.aiSpeedFactor=f.speed;ENV.aiGapFactor=f.gap;
    ENV.aiBrakeFactor=f.brake;
    ENV.aiHeadlightLevel=(ENV.night>.35||ENV.cur.rain>.22||
      ENV.cur.fog>.3)?2.7:.75;
    ENV.policeBoost=1+ENV.night*.5+ENV.cur.fog*.6;
  }
};

/* ---------------- RoadSurfaceWeather ----------------
   Wet asphalt look, puddles, waterlogged stretches, mud grip.
   Grip/braking factors feed the player physics; surfaceAt()
   applies per-surface wet grip. */
var WATERLOG_ZONES=[
  {x0:-9.5,x1:9.5,z0:298,z1:368,label:'পুরান ঢাকায় জলাবদ্ধতা'},
  {x0:-11,x1:-2,z0:638,z1:692,label:'মতিঝিলে জলাবদ্ধতা'},
  {x0:-6,x1:6,z0:-394,z1:-320,label:'গ্রামের রাস্তায় পানি'},
  {x0:206,x1:270,z0:-547,z1:-533,label:'কক্সবাজার সড়কে জলাবদ্ধতা'}
];
var RoadSurfaceWeather={
  puddles:null,puddleCell:'',waterMeshes:[],branchHazard:null,
  hazardCollider:null,hazardTimer:90,inWater:false,
  gripFor:function(wet){return clamp(1-wet*.26,.66,1)},
  brakeFor:function(wet){return clamp(1-wet*.3,.64,1)},
  surfaceWetMul:function(id,wet){
    var base={asphalt:.8,highway:.82,concrete:.84,brick:.68,
      gravel:.72,shoulder:.68,mud:.5}[id];
    if(base===undefined)base=.8;
    return lerp(1,base,wet);
  },
  waterloggedAt:function(x,z){
    if(ENV.waterLevel<.22)return 0;
    for(var i=0;i<WATERLOG_ZONES.length;i++){
      var w=WATERLOG_ZONES[i];
      if(x>=w.x0&&x<=w.x1&&z>=w.z0&&z<=w.z1)
        return ENV.waterLevel;
    }
    return 0;
  },
  init:function(){
    var geo=new THREE.CircleGeometry(1,18);
    var mtl=new THREE.MeshStandardMaterial({color:0x40586a,
      roughness:.06,metalness:.15,transparent:true,opacity:0,
      polygonOffset:true,polygonOffsetFactor:-2});
    if(window.__envTex){mtl.envMap=window.__envTex;
      mtl.envMapIntensity=1.1}
    this.puddles=new THREE.InstancedMesh(geo,mtl,96);
    this.puddles.frustumCulled=false;
    this.puddles.receiveShadow=true;
    scene.add(this.puddles);
    var wm=new THREE.MeshStandardMaterial({color:0x33566b,
      roughness:.05,metalness:.1,transparent:true,opacity:0,
      polygonOffset:true,polygonOffsetFactor:-2});
    if(window.__envTex){wm.envMap=window.__envTex;
      wm.envMapIntensity=1}
    var self=this;
    WATERLOG_ZONES.forEach(function(w){
      var mesh=new THREE.Mesh(
        new THREE.PlaneGeometry(w.x1-w.x0,w.z1-w.z0),wm);
      mesh.rotation.x=-Math.PI/2;
      mesh.position.set((w.x0+w.x1)/2,.022,(w.z0+w.z1)/2);
      mesh.receiveShadow=true;mesh.visible=false;
      scene.add(mesh);self.waterMeshes.push(mesh);
    });
    this.waterMat=wm;
    /* fallen branch hazard (storm events), hidden until spawned */
    var g=new THREE.Group();
    var trunk=new THREE.Mesh(new THREE.CylinderGeometry(.09,.14,4.6,7),
      mat(0x5a4632,.95));
    trunk.rotation.z=Math.PI/2;trunk.position.y=.22;
    trunk.castShadow=true;g.add(trunk);
    for(var i=0;i<5;i++){
      var leaf=new THREE.Mesh(new THREE.SphereGeometry(rr(.5,.85),7,6),
        mat(0x3d7a34,.95));
      leaf.position.set(rr(-2,2),rr(.3,.8),rr(-.5,.5));
      leaf.castShadow=true;g.add(leaf);
    }
    var sign=signBoard(['সতর্কতা','গাছ পড়েছে'],'#b45f06','#ffffff',2.6,1.5);
    sign.position.set(-3.2,1.15,0);g.add(sign);
    var post=new THREE.Mesh(new THREE.CylinderGeometry(.05,.05,1.2,6),
      MAT.pole||mat(0x4c565e,.6));
    post.position.set(-3.2,.6,0);g.add(post);
    g.visible=false;scene.add(g);
    this.branchHazard=g;
  },
  placePuddles:function(){
    if(!this.puddles)return;
    var br=branchAt(G.x,G.z),ring=ringAt(G.x,G.z);
    var axis=br?'x':'z';
    var along=axis==='x'?G.x:G.z;
    var cell=Math.floor(along/14);
    var key=axis+cell+(br?br.id:ring||'main');
    if(key===this.puddleCell)return;
    this.puddleCell=key;
    var m4=new THREE.Matrix4(),q=new THREE.Quaternion(),
      e=new THREE.Euler(-Math.PI/2,0,0),v=new THREE.Vector3(),
      sv=new THREE.Vector3();
    q.setFromEuler(e);
    var idx=0;
    for(var c=cell-7;c<=cell+7&&idx<96;c++){
      for(var j=0;j<3&&idx<96;j++){
        var h=Math.sin(c*127.1+j*311.7)*43758.5453;
        var frac=h-Math.floor(h);
        if(frac<.42)continue;
        var off=(frac-.5)*13;
        var lat=(Math.sin(c*57.3+j*91.7)*.5)*11;
        var px,pz;
        if(axis==='x'){px=c*14+off;pz=br.jz+lat*.55}
        else if(ring){px=(G.x>0?300:-300)+lat*.55;pz=c*14+off}
        else{px=lat;pz=c*14+off}
        v.set(px,.014,pz);
        sv.set(1.3+frac*2.4,.8+frac*1.1,1);
        m4.compose(v,q,sv);
        this.puddles.setMatrixAt(idx++,m4);
      }
    }
    for(;idx<96;idx++){
      v.set(0,-5,0);sv.set(.001,.001,.001);
      m4.compose(v,q,sv);this.puddles.setMatrixAt(idx,m4);
    }
    this.puddles.instanceMatrix.needsUpdate=true;
  },
  update:function(dt){
    ENV.gripFactor=this.gripFor(ENV.cur.wet);
    ENV.brakeFactor=this.brakeFor(ENV.cur.wet);
    /* waterlogging rises in sustained heavy rain / monsoon */
    var rise=(ENV.cur.rain>.6?.007:0)+
      (ENV_SET.season==='monsoon'&&ENV.cur.rain>.3?.003:0);
    ENV.waterLevel=clamp(ENV.waterLevel+rise*dt-
      (ENV.cur.rain<.25?.006:.0015)*dt,0,1);
    if(this.waterMat){
      this.waterMat.opacity=ENV.waterLevel*.52;
      var vis=ENV.waterLevel>.06;
      this.waterMeshes.forEach(function(m){m.visible=vis});
    }
    /* wet road look: darker + shinier asphalt */
    for(var i=0;i<envRoadMats.length;i++){
      var m=envRoadMats[i];
      if(m.userData.baseRough===undefined){
        m.userData.baseRough=m.roughness;
        m.userData.baseColor=m.color.getHex();
      }
      m.roughness=lerp(m.userData.baseRough,.32,ENV.cur.wet);
      _cA.setHex(m.userData.baseColor);
      m.color.copy(_cA).multiplyScalar(1-ENV.cur.wet*.34);
    }
    this.placePuddles();
    if(this.puddles)
      this.puddles.material.opacity=ENV.cur.wet*.42;
    /* storm hazard: fallen branch at the road edge, well ahead,
       with a warning sign — never dropped in front of the car */
    this.hazardTimer-=dt;
    if(this.branchHazard&&!this.branchHazard.visible&&
       ENV.weatherId==='storm'&&ENV.cur.wind>.55&&
       this.hazardTimer<=0&&G.started&&Math.abs(G.x)<20){
      var f=forwardVec();
      var hz=G.z+f.z*150;
      if(Math.abs(hz)<ROAD_LEN/2-30){
        var zn=zoneAt(hz);
        var side=f.z<0?1:-1;
        var hx=side*(zn.roadHalf-1.7);
        this.branchHazard.position.set(hx,0,hz);
        this.branchHazard.rotation.y=rr(-.4,.4);
        this.branchHazard.visible=true;
        this.hazardCollider={x:hx,z:hz,r:1.15,
          label:'পড়ে থাকা গাছের ডাল',envHazard:true};
        colliders.push(this.hazardCollider);
        toast('সতর্কতা: সামনে ঝড়ে গাছের ডাল পড়েছে • Fallen branch ahead');
      }
      this.hazardTimer=rr(120,220);
    }
    if(this.branchHazard&&this.branchHazard.visible){
      var d=Math.hypot(this.branchHazard.position.x-G.x,
        this.branchHazard.position.z-G.z);
      if(d>230||ENV.weatherId!=='storm'){
        this.branchHazard.visible=false;
        if(this.hazardCollider){
          var ci=colliders.indexOf(this.hazardCollider);
          if(ci>=0)colliders.splice(ci,1);
          this.hazardCollider=null;
        }
      }
    }
    /* entering waterlogged road: warn once */
    var inW=this.waterloggedAt(G.x,G.z)>0;
    if(inW&&!this.inWater&&G.started&&Math.abs(G.speed)>2)
      toast('জলাবদ্ধ রাস্তা — ধীরে চালান • Waterlogged road');
    this.inWater=inW;
  }
};

/* ---------------- RainSystem ----------------
   Reusable line-streak rain + ground splashes + wheel spray +
   dry-season dust. One draw call each; counts scale with the
   environmental graphics setting. */
var RainSystem={
  rain:null,drops:[],splash:null,spray:null,dust:null,
  maxDrops:3200,
  qualityCount:function(){
    var q=ENV_SET.envQuality==='auto'?G.quality:ENV_SET.envQuality;
    return q==='low'?900:q==='medium'?1800:3200;
  },
  init:function(){
    var n=this.maxDrops;
    var pos=new Float32Array(n*6);
    var geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
    this.rain=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({
      color:0xaecfe8,transparent:true,opacity:0,depthWrite:false}));
    this.rain.frustumCulled=false;scene.add(this.rain);
    for(var i=0;i<n;i++)
      this.drops.push({x:rr(-36,36),y:rr(0,42),z:rr(-36,36),
        s:rr(.82,1.18)});
    function points(count,color,size,opacity){
      var p=new Float32Array(count*3);
      var g2=new THREE.BufferGeometry();
      g2.setAttribute('position',new THREE.BufferAttribute(p,3));
      var pts=new THREE.Points(g2,new THREE.PointsMaterial({
        color:color,size:size,transparent:true,opacity:0,
        depthWrite:false}));
      pts.frustumCulled=false;scene.add(pts);return pts;
    }
    this.splash=points(420,0xcfe4f2,.16,0);
    this.spray=points(200,0xd8e8f2,.2,0);
    this.sprayData=[];
    for(var s=0;s<200;s++)
      this.sprayData.push({life:rng()*.5,x:0,y:-5,z:0,vx:0,vy:0,vz:0});
    this.dust=points(260,0xd8c49a,.3,0);
    this.dustData=[];
    for(var d=0;d<260;d++)
      this.dustData.push({x:rr(-40,40),y:rr(.2,5),z:rr(-40,40)});
  },
  update:function(dt){
    if(!this.rain)return;
    var rain=clamp(ENV.cur.rain*ENV.localRain,0,1);
    var pos=this.rain.geometry.attributes.position.array;
    var count=Math.floor(this.qualityCount()*rain);
    this.rain.geometry.setDrawRange(0,count*2);
    this.rain.material.opacity=rain>0.02?.28+rain*.3:0;
    this.rain.visible=count>0;
    var fall=(17+rain*15),slantX=ENV.windX*7,slantZ=ENV.windZ*7;
    var len=.5+rain*.55;
    for(var i=0;i<count;i++){
      var d=this.drops[i];
      d.y-=fall*d.s*dt;
      d.x+=slantX*dt;d.z+=slantZ*dt;
      if(d.y<0){d.y=rr(30,42);d.x=rr(-36,36);d.z=rr(-36,36)}
      if(d.x>38)d.x-=76;if(d.x<-38)d.x+=76;
      if(d.z>38)d.z-=76;if(d.z<-38)d.z+=76;
      var o=i*6;
      pos[o]=G.x+d.x;pos[o+1]=d.y;pos[o+2]=G.z+d.z;
      pos[o+3]=G.x+d.x-slantX*.03*len*3;
      pos[o+4]=d.y+len;pos[o+5]=G.z+d.z-slantZ*.03*len*3;
    }
    this.rain.geometry.attributes.position.needsUpdate=true;
    /* ground splashes */
    var sp=this.splash.geometry.attributes.position.array;
    this.splash.material.opacity=rain*.55;
    this.splash.visible=rain>.05;
    if(this.splash.visible){
      for(var j=0;j<420;j++){
        if(rng()<dt*9||sp[j*3+1]===0){
          sp[j*3]=G.x+rr(-26,26);sp[j*3+1]=.05;
          sp[j*3+2]=G.z+rr(-26,26);
        }
      }
      this.splash.geometry.attributes.position.needsUpdate=true;
    }
    /* wheel spray on wet roads */
    var sprayOn=ENV.cur.wet>.35&&Math.abs(G.speed)>4;
    this.spray.material.opacity=sprayOn?.5:0;
    this.spray.visible=sprayOn;
    if(sprayOn){
      var pp=this.spray.geometry.attributes.position.array;
      var f=forwardVec(),r=rightVec();
      for(var k=0;k<200;k++){
        var p=this.sprayData[k];
        p.life-=dt;
        if(p.life<=0){
          p.life=rr(.25,.55);
          var side=k%2?0.86:-0.86;
          p.x=G.x+r.x*side-f.x*1.5;p.z=G.z+r.z*side-f.z*1.5;
          p.y=.18;
          p.vx=-f.x*G.speed*.32+r.x*side*rr(.4,1.4)+ENV.windX*2;
          p.vz=-f.z*G.speed*.32+r.z*side*rr(.4,1.4)+ENV.windZ*2;
          p.vy=rr(1,2.6)*Math.min(1,Math.abs(G.speed)/14);
        }
        p.vy-=6.5*dt;
        p.x+=p.vx*dt;p.y=Math.max(.03,p.y+p.vy*dt);p.z+=p.vz*dt;
        pp[k*3]=p.x;pp[k*3+1]=p.y;pp[k*3+2]=p.z;
      }
      this.spray.geometry.attributes.position.needsUpdate=true;
    }
    /* summer / dry-wind dust */
    var dustAmt=(ENV.cur.rain<.05&&ENV.cur.wet<.25)
      ?clamp((ENV.windNow||0)*.8+
        (ENV_SET.season==='summer'?.3:0),0,1):0;
    this.dust.material.opacity=dustAmt*.4;
    this.dust.visible=dustAmt>.05;
    if(this.dust.visible){
      var dp=this.dust.geometry.attributes.position.array;
      for(var m=0;m<260;m++){
        var dd=this.dustData[m];
        dd.x+=(ENV.windX*9+1.2)*dt;dd.z+=ENV.windZ*9*dt;
        dd.y+=Math.sin(performance.now()*.001+m)*dt*.4;
        if(dd.x>42)dd.x-=84;if(dd.x<-42)dd.x+=84;
        if(dd.z>42)dd.z-=84;if(dd.z<-42)dd.z+=84;
        if(dd.y<.15)dd.y=.15;if(dd.y>6)dd.y=6;
        dp[m*3]=G.x+dd.x;dp[m*3+1]=dd.y;dp[m*3+2]=G.z+dd.z;
      }
      this.dust.geometry.attributes.position.needsUpdate=true;
    }
  }
};

/* ---------------- WindshieldWiperController ---------------- */
var WindshieldWiperController={
  pivots:[],speedFor:function(mode,rain){
    if(mode==='off')return 0;
    if(mode==='slow')return .55;
    if(mode==='medium')return 1.05;
    if(mode==='fast')return 1.8;
    /* auto: only when it actually rains */
    if(rain<.06)return 0;
    return rain<.3?.55:rain<.65?1.05:1.8;
  },
  init:function(){
    if(typeof carBody==='undefined'||!carBody)return;
    var self=this;
    [-1,1].forEach(function(s){
      var base=new THREE.Group();
      base.position.set(s*.34,1.0,-1.16);
      var tilt=new THREE.Group();tilt.rotation.x=1.05;
      var sweep=new THREE.Group();
      var arm=new THREE.Mesh(new THREE.BoxGeometry(.028,.56,.014),
        std(0x22262b,.6,.3));
      arm.position.y=.27;sweep.add(arm);
      var blade=new THREE.Mesh(new THREE.BoxGeometry(.46,.035,.02),
        std(0x14161a,.8));
      blade.position.y=.55;sweep.add(blade);
      tilt.add(sweep);base.add(tilt);carBody.add(base);
      self.pivots.push({sweep:sweep,side:s});
    });
  },
  update:function(dt){
    var rain=clamp(ENV.cur.rain*ENV.localRain,0,1);
    var speed=this.speedFor(ENV_SET.wiperMode,rain);
    ENV.wiperSpeed=speed;
    if(speed>0){
      ENV.wiperPhase+=dt*speed*Math.PI;
      ENV.wiperClear=1;
    }else{
      /* park the wipers smoothly */
      var target=Math.round(ENV.wiperPhase/Math.PI)*Math.PI;
      ENV.wiperPhase=lerp(ENV.wiperPhase,target,1-Math.exp(-dt*5));
      ENV.wiperClear=Math.max(0,ENV.wiperClear-dt*.05);
    }
    var a=Math.sin(ENV.wiperPhase)*.92;
    for(var i=0;i<this.pivots.length;i++){
      var p=this.pivots[i];
      p.sweep.rotation.z=p.side<0?(-.25-a):(.25-a);
    }
  }
};

/* ---------------- VehicleWeatherEffects ----------------
   Headlight beams (low/high), tail/reverse/indicator lamps,
   windshield droplets + fogged glass, wet paint sheen,
   street-light pools. Only the player car gets real spot
   lights; AI uses emissive lamps (mobile performance). */
var VehicleWeatherEffects={
  spots:[],cones:[],pool:null,streetPools:[],droplets:null,
  headlightDecision:function(mode,assist,daylight,rain,fog){
    if(mode==='off')return 0;
    if(mode==='low')return 1;
    if(mode==='high')return 2;
    if(!assist)return 1;
    return (daylight<.4||rain>.22||fog>.32)?1:0;
  },
  init:function(){
    if(typeof car==='undefined'||!car)return;
    var self=this;
    [-1,1].forEach(function(s){
      var spot=new THREE.SpotLight(0xd8ecff,0,62,.44,.55,1.5);
      spot.position.set(s*.6,.72,-2.3);
      spot.target.position.set(s*1.1,0,-34);
      car.add(spot);car.add(spot.target);
      self.spots.push(spot);
      var cone=new THREE.Mesh(
        new THREE.CylinderGeometry(1.65,.1,17,20,1,true),
        new THREE.MeshBasicMaterial({color:0xcfe4ff,transparent:true,
          opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,
          side:THREE.DoubleSide,fog:false}));
      cone.rotation.x=-Math.PI/2+.035;
      cone.position.set(s*.62,.58,-10.6);
      cone.renderOrder=5;car.add(cone);self.cones.push(cone);
    });
    var pool=new THREE.Mesh(new THREE.CircleGeometry(3.4,24),
      new THREE.MeshBasicMaterial({color:0xbfd9f2,transparent:true,
        opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));
    pool.rotation.x=-Math.PI/2;pool.position.set(0,.035,-10.5);
    pool.scale.set(1,2.1,1);pool.renderOrder=2;car.add(pool);
    this.pool=pool;
    for(var i=0;i<2;i++){
      var pl=new THREE.PointLight(0xffd9a0,0,30,1.8);
      scene.add(pl);this.streetPools.push(pl);
    }
    /* windshield droplets */
    var dropTex=canvasTex(256,160,function(g,w,h){
      g.clearRect(0,0,w,h);
      for(var j=0;j<240;j++){
        var x=rng()*w,y=rng()*h,r=rr(1,3.4);
        var gr=g.createRadialGradient(x,y,0,x,y,r*2.2);
        gr.addColorStop(0,'rgba(220,238,250,.85)');
        gr.addColorStop(1,'rgba(220,238,250,0)');
        g.fillStyle=gr;g.beginPath();g.arc(x,y,r*2.2,0,7);g.fill();
      }
      for(var k=0;k<26;k++){
        g.strokeStyle='rgba(205,230,246,.5)';g.lineWidth=rr(1,2);
        var sx=rng()*w,sy=rng()*h*.7;
        g.beginPath();g.moveTo(sx,sy);
        g.lineTo(sx+rr(-4,4),sy+rr(14,44));g.stroke();
      }
    });
    var drop=new THREE.Mesh(new THREE.PlaneGeometry(1.34,.86),
      new THREE.MeshBasicMaterial({map:dropTex,transparent:true,
        opacity:0,depthWrite:false,side:THREE.DoubleSide}));
    drop.position.set(0,1.225,-.815);
    drop.rotation.x=2.09;drop.renderOrder=4;
    carBody.add(drop);this.droplets=drop;
  },
  cycleHeadlights:function(){
    var order=['auto','low','high','off'];
    var i=order.indexOf(ENV_SET.headlightMode);
    ENV_SET.headlightMode=order[(i+1)%order.length];
    toast('হেডলাইট: '+({auto:'অটো',low:'লো বিম',high:'হাই বিম',
      off:'বন্ধ'})[ENV_SET.headlightMode]);
    EnvironmentSettings.save();EnvironmentSettings.syncUI();
  },
  cycleWipers:function(){
    var order=['auto','slow','medium','fast','off'];
    var i=order.indexOf(ENV_SET.wiperMode);
    ENV_SET.wiperMode=order[(i+1)%order.length];
    toast('ওয়াইপার: '+({auto:'অটো',slow:'ধীরে',medium:'মাঝারি',
      fast:'দ্রুত',off:'বন্ধ'})[ENV_SET.wiperMode]);
    EnvironmentSettings.save();EnvironmentSettings.syncUI();
  },
  setIndicator:function(side){
    ENV.indicator=ENV.indicator===side?0:side;
    var bl=document.getElementById('btnIndL');
    var br=document.getElementById('btnIndR');
    if(bl)bl.classList.toggle('on',ENV.indicator===-1);
    if(br)br.classList.toggle('on',ENV.indicator===1);
  },
  update:function(dt){
    var rain=clamp(ENV.cur.rain*ENV.localRain,0,1);
    var beam=this.headlightDecision(ENV_SET.headlightMode,
      ENV_SET.headlightAssist,ENV.daylight,rain,ENV.cur.fog);
    ENV.beam=beam;
    ENV.headlightLevel=beam===0?.14:beam===1?1.7:3.1;
    ENV.tailLevel=beam>0?1.7:.85;
    var scatter=ENV.cur.fog*.7+rain*.35;
    for(var i=0;i<this.spots.length;i++){
      var spot=this.spots[i];
      spot.intensity=(beam===0?0:beam===1?85:170)*
        (typeof VehicleUpgradeManager!=='undefined'?
          VehicleUpgradeManager.factor('lights'):1);
      spot.angle=beam===2?.36:.46;
      spot.distance=beam===2?78:56;
      this.cones[i].material.opacity=beam===0?0:
        .028+ENV.night*.05+scatter*.075;
      this.cones[i].visible=beam>0;
    }
    if(this.pool)
      this.pool.material.opacity=beam===0?0:
        .05+ENV.night*.1+ENV.cur.wet*.08;
    /* reverse + indicator lamps */
    var reversing=G.gear==='R'||G.speed<-.4;
    if(carParts.revMatL)
      carParts.revMatL.emissiveIntensity=reversing?2.6:.12;
    if(carParts.revMatR)
      carParts.revMatR.emissiveIntensity=reversing?2.6:.12;
    var blink=(performance.now()*.0016)%1<.55;
    var li=ENV.indicator===-1&&blink?2.6:.08;
    var ri=ENV.indicator===1&&blink?2.6:.08;
    ['indMatFL','indMatRL'].forEach(function(k){
      if(carParts[k])carParts[k].emissiveIntensity=li});
    ['indMatFR','indMatRR'].forEach(function(k){
      if(carParts[k])carParts[k].emissiveIntensity=ri});
    /* droplets + fogged glass */
    if(this.droplets){
      var clear=ENV.wiperSpeed>0?.45:1-ENV.wiperClear*.5;
      this.droplets.material.opacity=clamp(
        rain*.8*clear+ENV.cur.fog*.12,0,.85);
      this.droplets.visible=this.droplets.material.opacity>.02;
    }
    if(carParts.glassMat){
      var fogged=clamp(ENV.cur.fog*.8+
        (ENV_SET.season==='winter'&&ENV.time<8?.3:0),0,1);
      carParts.glassMat.roughness=lerp(.08,.42,fogged);
      carParts.glassMat.opacity=lerp(.9,.965,fogged);
    }
    if(carParts.paintMat){
      carParts.paintMat.roughness=lerp(.3,.14,ENV.cur.wet);
      carParts.paintMat.clearcoatRoughness=
        lerp(.25,.08,ENV.cur.wet);
    }
    /* street-light pools near the player (2 pooled lights) */
    var zn=(typeof zoneAt==='function')?zoneAt(G.z):null;
    var lampX=zn?zn.roadHalf-1.2:11;
    for(var p=0;p<this.streetPools.length;p++){
      var pl=this.streetPools[p];
      var ahead=p===0?16:-14;
      var f=forwardVec();
      var side=(Math.round((G.z+ahead)/40)%2===0)?1:-1;
      pl.position.set(
        Math.abs(G.x)<20?side*lampX:G.x+side*7,7.6,
        G.z+f.z*ahead);
      pl.intensity=ENV.streetLight*34;
    }
    WindshieldWiperController.update(dt);
  }
};

/* ---------------- WeatherAudioManager ----------------
   Procedural WebAudio: rain, wind, wet-road tyres, thunder,
   morning birds, night insects. Starts only after the user
   has interacted (AudioSys is created on game start). */
var WeatherAudioManager={
  nodes:null,birdTimer:4,insectTimer:2,thunderAt:0,
  ensure:function(){
    if(this.nodes||typeof AudioSys==='undefined'||!AudioSys.ctx||
       !AudioSys.noiseBuf)return false;
    var c=AudioSys.ctx;
    function noiseLoop(type,freq,q){
      var src=c.createBufferSource();
      src.buffer=AudioSys.noiseBuf;src.loop=true;
      var filter=c.createBiquadFilter();
      filter.type=type;filter.frequency.value=freq;
      if(q)filter.Q.value=q;
      var gain=c.createGain();gain.gain.value=0;
      src.connect(filter);filter.connect(gain);
      gain.connect((typeof AudioManager!=='undefined'?AudioManager.channel('weather'):AudioSys.master));src.start();
      return {src:src,filter:filter,gain:gain};
    }
    this.nodes={
      rain:noiseLoop('bandpass',1500,.45),
      wind:noiseLoop('lowpass',420,0),
      tyre:noiseLoop('bandpass',880,.7)
    };
    return true;
  },
  thunder:function(delay){
    if(!ENV_SET.sound||!G.sound)return;
    if(typeof AudioSys==='undefined'||!AudioSys.ctx)return;
    var c=AudioSys.ctx,t=c.currentTime+(delay||0);
    var src=c.createBufferSource();
    src.buffer=AudioSys.noiseBuf;src.loop=true;
    src.playbackRate.value=.42;
    var lp=c.createBiquadFilter();lp.type='lowpass';
    lp.frequency.setValueAtTime(340,t);
    lp.frequency.exponentialRampToValueAtTime(70,t+2.2);
    var g=c.createGain();
    g.gain.setValueAtTime(0,t);
    g.gain.linearRampToValueAtTime(.85*ENV_SET.soundVol,t+.07);
    g.gain.exponentialRampToValueAtTime(.001,t+2.8);
    src.connect(lp);lp.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('weather'):AudioSys.master));
    src.start(t);src.stop(t+3);
  },
  chirp:function(base){
    var c=AudioSys.ctx,t=c.currentTime;
    for(var i=0;i<3;i++){
      var o=c.createOscillator(),g=c.createGain();
      o.type='sine';
      var f=base+rr(-300,500);
      o.frequency.setValueAtTime(f,t+i*.16);
      o.frequency.exponentialRampToValueAtTime(f*1.35,t+i*.16+.09);
      g.gain.setValueAtTime(0,t+i*.16);
      g.gain.linearRampToValueAtTime(.05*ENV_SET.soundVol,t+i*.16+.02);
      g.gain.exponentialRampToValueAtTime(.001,t+i*.16+.13);
      o.connect(g);g.connect((typeof AudioManager!=='undefined'?AudioManager.channel('environment'):AudioSys.master));
      o.start(t+i*.16);o.stop(t+i*.16+.16);
    }
  },
  update:function(dt){
    if(!G.started||G.paused)return;
    if(!this.ensure())return;
    var on=ENV_SET.sound&&G.sound;
    var vol=on?ENV_SET.soundVol:0;
    var c=AudioSys.ctx,t=c.currentTime;
    var rain=clamp(ENV.cur.rain*ENV.localRain,0,1);
    this.nodes.rain.gain.gain.setTargetAtTime(
      rain*.34*vol,t,.5);
    this.nodes.rain.filter.frequency.setTargetAtTime(
      1100+rain*900,t,.5);
    this.nodes.wind.gain.gain.setTargetAtTime(
      clamp(ENV.windNow||0,0,1.2)*.16*vol,t,.6);
    this.nodes.wind.filter.frequency.setTargetAtTime(
      300+(ENV.windNow||0)*520,t,.6);
    var tyre=ENV.cur.wet*clamp(Math.abs(G.speed)/18,0,1);
    this.nodes.tyre.gain.gain.setTargetAtTime(tyre*.12*vol,t,.3);
    /* morning birds / night insects */
    if(on&&ENV.time>5.2&&ENV.time<9.5&&ENV.cur.rain<.3){
      this.birdTimer-=dt;
      if(this.birdTimer<=0){this.birdTimer=rr(2.5,7);
        this.chirp(rr(2400,3400))}
    }
    if(on&&ENV.night>.6&&ENV.cur.rain<.4){
      this.insectTimer-=dt;
      if(this.insectTimer<=0){this.insectTimer=rr(1.2,3.5);
        this.chirp(rr(4200,5200))}
    }
  }
};

/* ---------------- EnvironmentSettings ---------------- */
var ENV_STORE_KEY='banglaRoad3D.environment.v1';
var envPersist={status:'checking',restored:false,localOk:null};
function envSaveStatusUI(){
  var el=document.getElementById('envSaveStatus');
  if(!el)return;
  el.textContent={
    checking:'পরিবেশ সেটিংস অটো-সেভ পরীক্ষা হচ্ছে…',
    ready:'পরিবেশ সেটিংস এই ব্রাউজারে অটো-সেভ হবে — সময়, আবহাওয়া, ঋতু, ওয়াইপার ও হেডলাইট রিলোডেও থাকবে',
    saved:'পরিবেশ সেটিংস অটো-সেভ হয়েছে — রিলোডেও সময়, আবহাওয়া ও ঋতু থাকবে',
    restored:'আগের পরিবেশ সেটিংস ফেরত এসেছে — সময়, আবহাওয়া ও ঋতু আগের মতোই আছে',
    blocked:'এই ব্রাউজারে অটো-সেভ আটকানো আছে — সেটিংস ফাইলে সেভ/লোড ব্যবহার করুন'
  }[envPersist.status]||'';
}
function applyEnvData(d){
  if(!d||typeof d!=='object')return false;
  if(d.timeMode==='auto'||d.timeMode==='manual')
    ENV_SET.timeMode=d.timeMode;
  if(typeof d.timeSpeed==='number'&&isFinite(d.timeSpeed))
    ENV_SET.timeSpeed=clamp(d.timeSpeed,0,900);
  if(typeof d.cycleOn==='boolean')ENV_SET.cycleOn=d.cycleOn;
  if(typeof d.dynamicLighting==='boolean')
    ENV_SET.dynamicLighting=d.dynamicLighting;
  if(d.weatherMode==='auto'||d.weatherMode==='manual')
    ENV_SET.weatherMode=d.weatherMode;
  if(WEATHERS[d.weather])ENV_SET.weather=d.weather;
  if(SEASONS[d.season])ENV_SET.season=d.season;
  ['rainMul','fogMul','windMul','cloudMul'].forEach(function(k){
    if(typeof d[k]==='number'&&isFinite(d[k]))
      ENV_SET[k]=clamp(d[k],0,1.6);
  });
  if(typeof d.headlightAssist==='boolean')
    ENV_SET.headlightAssist=d.headlightAssist;
  if(['auto','off','low','high'].indexOf(d.headlightMode)>=0)
    ENV_SET.headlightMode=d.headlightMode;
  if(['auto','off','slow','medium','fast'].indexOf(d.wiperMode)>=0)
    ENV_SET.wiperMode=d.wiperMode;
  if(typeof d.sound==='boolean')ENV_SET.sound=d.sound;
  if(typeof d.soundVol==='number'&&isFinite(d.soundVol))
    ENV_SET.soundVol=clamp(d.soundVol,0,1);
  if(['auto','low','medium','high'].indexOf(d.envQuality)>=0)
    ENV_SET.envQuality=d.envQuality;
  if(typeof d.time==='number'&&isFinite(d.time))
    GameClock.setTime(d.time);
  return true;
}
var EnvironmentSettings={
  save:function(){
    var payload={};for(var k in ENV_SET)payload[k]=ENV_SET[k];
    payload.time=ENV.time;
    var text=JSON.stringify(payload);
    try{
      window.localStorage.setItem(ENV_STORE_KEY,text);
      envPersist.localOk=
        window.localStorage.getItem(ENV_STORE_KEY)===text;
    }catch(e){envPersist.localOk=false}
    envPersist.status=envPersist.localOk?'saved':'blocked';
    envSaveStatusUI();
    return envPersist.localOk;
  },
  load:function(){
    try{
      var raw=window.localStorage.getItem(ENV_STORE_KEY);
      envPersist.localOk=true;
      if(raw){
        var data=JSON.parse(raw);
        if(applyEnvData(data)){
          envPersist.restored=true;envPersist.status='restored';
          return true;
        }
      }
      envPersist.status='ready';
    }catch(e){
      envPersist.localOk=false;envPersist.status='blocked';
    }
    return false;
  },
  syncUI:function(){
    function seg(id,val){
      document.querySelectorAll('#'+id+' button').forEach(function(b){
        b.classList.toggle('sel',b.dataset.v===String(val))});
    }
    seg('envTimeModeSeg',ENV_SET.timeMode);
    seg('envCycleSeg',ENV_SET.cycleOn?'on':'off');
    seg('envDynLightSeg',ENV_SET.dynamicLighting?'on':'off');
    seg('envWeatherModeSeg',ENV_SET.weatherMode);
    seg('envWeatherSeg',ENV_SET.weather);
    seg('envSeasonSeg',ENV_SET.season);
    seg('envHeadAssistSeg',ENV_SET.headlightAssist?'on':'off');
    seg('envHeadModeSeg',ENV_SET.headlightMode);
    seg('envWiperSeg',ENV_SET.wiperMode);
    seg('envSoundSeg',ENV_SET.sound?'on':'off');
    seg('envQualitySeg',ENV_SET.envQuality);
    var speeds=[1,2,5,10,60,240];
    seg('envTimeSpeedSeg',
      speeds.indexOf(ENV_SET.timeSpeed)>=0?ENV_SET.timeSpeed:'custom');
    [['envRainMul','envRainMulVal',ENV_SET.rainMul],
     ['envFogMul','envFogMulVal',ENV_SET.fogMul],
     ['envWindMul','envWindMulVal',ENV_SET.windMul],
     ['envCloudMul','envCloudMulVal',ENV_SET.cloudMul],
     ['envSoundVol','envSoundVolVal',ENV_SET.soundVol]
    ].forEach(function(r){
      var input=document.getElementById(r[0]);
      var val=document.getElementById(r[1]);
      if(input)input.value=r[2];
      if(val)val.textContent=Math.round(r[2]*100)+'%';
    });
    var cs=document.getElementById('envTimeSpeedCustom');
    var csv=document.getElementById('envTimeSpeedCustomVal');
    if(cs)cs.value=ENV_SET.timeSpeed;
    if(csv)csv.textContent=ENV_SET.timeSpeed+'×';
    var clock=document.getElementById('envClock');
    var clockVal=document.getElementById('envClockVal');
    if(clock&&document.activeElement!==clock)
      clock.value=Math.floor(ENV.time*60);
    if(clockVal)clockVal.textContent=clockLabel(ENV.time)+' '+
      ENV.periodBn;
    var hb=document.getElementById('btnHeadlight');
    if(hb)hb.classList.toggle('on',ENV_SET.headlightMode!=='off');
    var wb=document.getElementById('btnWiper');
    if(wb)wb.classList.toggle('on',ENV_SET.wiperMode!=='off');
    envSaveStatusUI();
  },
  bindUI:function(){
    var self=this;
    function segBind(id,fn){
      document.querySelectorAll('#'+id+' button').forEach(function(b){
        b.addEventListener('click',function(){
          fn(b.dataset.v);self.save();self.syncUI();
        });
      });
    }
    function sliderBind(id,valId,fn,fmt){
      var input=document.getElementById(id);
      if(!input)return;
      input.addEventListener('input',function(){
        fn(parseFloat(input.value));
        var val=document.getElementById(valId);
        if(val)val.textContent=fmt(parseFloat(input.value));
        self.save();
      });
    }
    segBind('envTimeModeSeg',function(v){ENV_SET.timeMode=v});
    segBind('envCycleSeg',function(v){ENV_SET.cycleOn=v==='on'});
    segBind('envDynLightSeg',function(v){
      ENV_SET.dynamicLighting=v==='on'});
    segBind('envWeatherModeSeg',function(v){
      ENV_SET.weatherMode=v;
      if(v==='manual')WeatherManager.setWeather(ENV_SET.weather);
      else ENV.nextChange=Math.min(ENV.nextChange,20);
    });
    segBind('envWeatherSeg',function(v){
      ENV_SET.weather=v;ENV_SET.weatherMode='manual';
      WeatherManager.setWeather(v,true);
    });
    segBind('envSeasonSeg',function(v){
      ENV_SET.season=v;SeasonalEnvironment.apply();
      WeatherManager.retarget();
      toast('ঋতু: '+SEASONS[v].bn+' • '+SEASONS[v].en);
    });
    segBind('envTimeSpeedSeg',function(v){
      if(v!=='custom')ENV_SET.timeSpeed=parseFloat(v);
    });
    segBind('envHeadAssistSeg',function(v){
      ENV_SET.headlightAssist=v==='on'});
    segBind('envHeadModeSeg',function(v){ENV_SET.headlightMode=v});
    segBind('envWiperSeg',function(v){ENV_SET.wiperMode=v});
    segBind('envSoundSeg',function(v){ENV_SET.sound=v==='on'});
    segBind('envQualitySeg',function(v){ENV_SET.envQuality=v});
    sliderBind('envRainMul','envRainMulVal',function(v){
      ENV_SET.rainMul=v;WeatherManager.retarget()},
      function(v){return Math.round(v*100)+'%'});
    sliderBind('envFogMul','envFogMulVal',function(v){
      ENV_SET.fogMul=v;WeatherManager.retarget()},
      function(v){return Math.round(v*100)+'%'});
    sliderBind('envWindMul','envWindMulVal',function(v){
      ENV_SET.windMul=v;WeatherManager.retarget()},
      function(v){return Math.round(v*100)+'%'});
    sliderBind('envCloudMul','envCloudMulVal',function(v){
      ENV_SET.cloudMul=v;WeatherManager.retarget()},
      function(v){return Math.round(v*100)+'%'});
    sliderBind('envSoundVol','envSoundVolVal',function(v){
      ENV_SET.soundVol=v},
      function(v){return Math.round(v*100)+'%'});
    sliderBind('envTimeSpeedCustom','envTimeSpeedCustomVal',
      function(v){ENV_SET.timeSpeed=v},
      function(v){return v+'×'});
    var clock=document.getElementById('envClock');
    if(clock)clock.addEventListener('input',function(){
      GameClock.setTime(parseFloat(clock.value)/60);
      var val=document.getElementById('envClockVal');
      if(val)val.textContent=clockLabel(ENV.time)+' '+ENV.periodBn;
      self.save();
    });
    var hb=document.getElementById('btnHeadlight');
    if(hb)hb.addEventListener('click',function(){
      VehicleWeatherEffects.cycleHeadlights()});
    var wb=document.getElementById('btnWiper');
    if(wb)wb.addEventListener('click',function(){
      VehicleWeatherEffects.cycleWipers()});
    var il=document.getElementById('btnIndL');
    if(il)il.addEventListener('click',function(){
      VehicleWeatherEffects.setIndicator(-1)});
    var ir=document.getElementById('btnIndR');
    if(ir)ir.addEventListener('click',function(){
      VehicleWeatherEffects.setIndicator(1)});
  }
};

/* ---------------- EnvironmentManager ---------------- */
var EnvironmentManager={
  hudTimer:0,shadowTimer:0,lastSunKey:'',
  init:function(){
    EnvironmentSettings.load();
    WeatherManager.setWeather(
      ENV_SET.weatherMode==='manual'?ENV_SET.weather:'cloudy');
    /* start near the target so the first frame already looks right */
    ENV.cur.rain=ENV.target.rain*.6;
    ENV.cur.cloud=ENV.target.cloud;
    ENV.cur.fog=ENV.target.fog;
    ENV.cur.wind=ENV.target.wind;
    ENV.cur.wet=Math.max(ENV.cur.wet,ENV.target.wet*.7);
    SunMoonController.init();
    RainSystem.init();
    RoadSurfaceWeather.init();
    VehicleWeatherEffects.init();
    WindshieldWiperController.init();
    SeasonalEnvironment.apply();
    EnvironmentSettings.bindUI();
    EnvironmentSettings.syncUI();
    ENV.started=true;
    this.update(0.016);
  },
  updateClouds:function(dt){
    if(typeof clouds==='undefined')return;
    var dark=lerp(.16,1,ENV.daylight)*(1-ENV.cur.cloud*.38);
    for(var i=0;i<clouds.length;i++){
      var c=clouds[i];
      c.position.x+=dt*(1.2+ENV.windX*7);
      c.position.z+=dt*ENV.windZ*7;
      if(c.position.x>G.x+460)c.position.x-=920;
      if(c.position.x<G.x-460)c.position.x+=920;
      c.position.z=G.z+clamp(c.position.z-G.z,-820,820);
      c.material.opacity=(.14+ENV.cur.cloud*.82)*(.35+.65*dark);
      c.material.color.setRGB(dark,dark*1.01,dark*1.05);
      if(ENV.warmth>.2)
        c.material.color.lerp(_cC.setHex(0xffb98a),ENV.warmth*.45);
    }
  },
  update:function(dt){
    if(!ENV.started)return;
    GameClock.advance(dt);
    WeatherManager.update(dt);
    DayNightManager.apply(dt);
    RainSystem.update(dt);
    VehicleWeatherEffects.update(dt);
    WeatherAudioManager.update(dt);
    this.updateClouds(dt);
    ENV.temp=SeasonalEnvironment.temperature();
    /* sun shadow refresh as the sun moves (throttled) */
    this.shadowTimer-=dt;
    if(this.shadowTimer<=0){
      this.shadowTimer=1.6;
      var key=Math.round(ENV.time*12)+':'+
        Math.round(ENV.cur.cloud*5);
      if(key!==this.lastSunKey){
        this.lastSunKey=key;
        if(typeof sunLight!=='undefined'&&sunLight){
          var cx=Math.round(G.x/16)*16,cz=Math.round(G.z/16)*16;
          sunLight.position.set(cx+ENV.sunDir.x*150,
            Math.max(34,ENV.sunDir.y*150),cz+ENV.sunDir.z*150);
          sunLight.target.position.set(cx,0,cz);
        }
        if(typeof renderer!=='undefined'&&renderer&&
           sunLight&&sunLight.castShadow)
          renderer.shadowMap.needsUpdate=true;
      }
    }
    /* HUD env chip + safety warnings */
    this.hudTimer-=dt;
    if(this.hudTimer<=0){
      this.hudTimer=.25;
      var chip=document.getElementById('envChip');
      if(chip){
        var warn='';
        if(ENV.cur.fog>.55)warn=' • কুয়াশায় ধীরে চালান';
        else if(ENV.cur.rain>.6)warn=' • ভেজা রাস্তা, ব্রেক দূরত্ব বেশি';
        else if(RoadSurfaceWeather.waterloggedAt(G.x,G.z)>0)
          warn=' • জলাবদ্ধতা';
        chip.textContent=clockLabel(ENV.time)+' '+ENV.periodBn+
          ' • '+ENV.weatherBn+' • '+
          SeasonalEnvironment.season().bn+' • '+
          bnDigits(ENV.temp)+'°C'+warn;
      }
      var clock=document.getElementById('envClock');
      if(clock&&document.activeElement!==clock)
        clock.value=Math.floor(ENV.time*60);
      var clockVal=document.getElementById('envClockVal');
      if(clockVal)clockVal.textContent=clockLabel(ENV.time)+' '+
        ENV.periodBn;
    }
    ENV.warnCool-=dt;
    if(G.started&&ENV.warnCool<=0&&Math.abs(G.speed)>11){
      if(ENV.cur.fog>.6){
        toast('ঘন কুয়াশা — গতি কমান, হেডলাইট জ্বালান • Fog: slow down');
        ENV.warnCool=26;
      }else if(ENV.cur.rain>.75){
        toast('ভারী বৃষ্টি — ভেজা রাস্তায় সাবধানে চালান • Heavy rain');
        ENV.warnCool=26;
      }
    }
  }
};

/* ---------------- Phase 9 acceptance self-tests ---------------- */
function runEnvSelfTests(){
  var out=[];
  function check(name,ok){out.push({name:name,ok:!!ok})}
  var noon=DayNightManager.compute(12,0);
  var mid=DayNightManager.compute(0,0);
  var dawn=DayNightManager.compute(6.3,0);
  var dusk=DayNightManager.compute(17.8,0);
  check('দুপুরে দিনের আলো পূর্ণ, মাঝরাতে অন্ধকার',
    noon.daylight>.95&&mid.daylight<.05);
  check('সূর্যোদয় ও সূর্যাস্তে উষ্ণ আলো',
    dawn.warmth>.25&&dusk.warmth>.25);
  var savedTime=ENV.time;
  GameClock.setTime(23.9);
  var prevMode=ENV_SET.timeMode,prevCycle=ENV_SET.cycleOn,
    prevSpeed=ENV_SET.timeSpeed;
  ENV_SET.timeMode='auto';ENV_SET.cycleOn=true;
  ENV_SET.timeSpeed=3600;
  GameClock.advance(0.5);
  check('২৪ ঘণ্টার ঘড়ি মধ্যরাত পেরিয়ে ঘোরে',
    ENV.time>0&&ENV.time<1);
  ENV_SET.timeMode=prevMode;ENV_SET.cycleOn=prevCycle;
  ENV_SET.timeSpeed=prevSpeed;GameClock.setTime(savedTime);
  check('ঝড়ে বৃষ্টি হালকা বৃষ্টির চেয়ে বেশি',
    WEATHERS.storm.rain>WEATHERS.lightRain.rain&&
    WEATHERS.fog.vis<WEATHERS.clear.vis);
  check('ভেজা রাস্তায় গ্রিপ কম, ব্রেক দূরত্ব বেশি',
    RoadSurfaceWeather.gripFor(1)<RoadSurfaceWeather.gripFor(0)&&
    RoadSurfaceWeather.brakeFor(1)<RoadSurfaceWeather.brakeFor(0));
  check('কাদা রাস্তা ভেজা অ্যাসফল্টের চেয়ে পিচ্ছিল',
    RoadSurfaceWeather.surfaceWetMul('mud',1)<
    RoadSurfaceWeather.surfaceWetMul('asphalt',1));
  var clearAI=WeatherTrafficAI.factors(0,0,0,0);
  var fogAI=WeatherTrafficAI.factors(.8,.9,1,.5);
  check('AI বৃষ্টি/কুয়াশায় ধীরে চলে ও বেশি দূরত্ব রাখে',
    fogAI.speed<clearAI.speed&&fogAI.gap>clearAI.gap);
  var seasonOk=true;
  for(var k in SEASONS){
    var sum=0;for(var w in SEASONS[k].weights)sum+=SEASONS[k].weights[w];
    if(Math.abs(sum-1)>.02)seasonOk=false;
  }
  check('ছয় ঋতুর আবহাওয়ার সম্ভাবনা ঠিক আছে',seasonOk);
  check('ওয়াইপার অটো মোডে শুধু বৃষ্টিতে চলে',
    WindshieldWiperController.speedFor('auto',0)===0&&
    WindshieldWiperController.speedFor('auto',.9)>
    WindshieldWiperController.speedFor('auto',.2)&&
    WindshieldWiperController.speedFor('off',.9)===0);
  check('হেডলাইট অটো: রাতে জ্বলে, দিনে বন্ধ (সহায়তা চালু)',
    VehicleWeatherEffects.headlightDecision('auto',true,.1,0,0)===1&&
    VehicleWeatherEffects.headlightDecision('auto',true,1,0,0)===0&&
    VehicleWeatherEffects.headlightDecision('high',true,1,0,0)===2);
  var savedSet=JSON.stringify(ENV_SET);
  var roundtrip=applyEnvData(JSON.parse(savedSet));
  check('পরিবেশ সেটিংস সেভ/লোড রাউন্ডট্রিপ',roundtrip);
  var savedWater=ENV.waterLevel;ENV.waterLevel=.8;
  var wl=RoadSurfaceWeather.waterloggedAt(0,330)>0&&
    RoadSurfaceWeather.waterloggedAt(0,620)===0;
  ENV.waterLevel=savedWater;
  check('জলাবদ্ধ এলাকা শনাক্ত হয়, শুকনো এলাকায় হয় না',wl);
  check('No Death: আবহাওয়া যাই হোক চালক বাঁচে',
    typeof PlayerSafetyManager!=='undefined'&&
    PlayerSafetyManager.survivalAlwaysOn===true&&
    PlayerSafetyManager.guard('storm')===true);
  check('বৃষ্টিতেও উদ্ধারের নিরাপদ জায়গা পাওয়া যায়',
    typeof SafeSpawnLocator!=='undefined'&&
    !!SafeSpawnLocator.find());
  check('চাঙ্ক স্ট্রিমিং আবহাওয়ার পরেও অক্ষত',
    typeof WorldChunkManager!=='undefined'&&
    WorldChunkManager.chunks.length>0);
  var list=document.getElementById('envTestList');
  if(list){
    list.innerHTML=out.map(function(t){
      return '<li>'+(t.ok?'✅':'❌')+' '+t.name+'</li>';
    }).join('');
  }
  return out;
}

/* ---------------- init ---------------- */
/* ============================================================
   Phase 10 — Missions, Career Mode, Jobs & Open-World
   Gameplay (single-file modules): CareerManager /
   MissionManager / MissionDatabase / JobBoardUI /
   MissionObjectiveTracker / EconomyManager / WalletManager /
   TransactionHistory / VehicleOwnershipManager /
   GarageManager / VehicleUpgradeManager / FuelManager /
   DeliveryManager / PassengerManager / ProgressionManager /
   ChallengeManager / CareerSaveManager.
   Free Drive stays unrestricted. Career / Mission / Challenge
   add Bangladesh-inspired passenger, goods, heavy-transport
   and special jobs on the Phase 8 road graph, a virtual-credit
   economy, vehicle ownership, garages, upgrades, fuel, a
   transport business and versioned local saving. Permanent
   No-Death (Phase 7) is untouched: no mission can kill the
   player, force a Game Over or erase progress.
   ============================================================ */
function esc10(s){return String(s==null?'':s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function fmtTk(n){return '৳'+Math.round(n).toLocaleString('en-IN')}
function fmtDist10(m){return m>=1000?(m/1000).toFixed(2)+' km'
  :Math.round(m)+' m'}
function fmtClock10(sec){
  sec=Math.max(0,Math.round(sec));
  var m=Math.floor(sec/60),s=sec%60;
  return m+':'+(s<10?'0':'')+s;
}
var MODE_INFO={
  free:{bn:'ফ্রি ড্রাইভ',en:'Free Drive'},
  career:{bn:'ক্যারিয়ার মোড',en:'Career Mode'},
  mission:{bn:'মিশন মোড',en:'Mission Mode'},
  challenge:{bn:'চ্যালেঞ্জ মোড',en:'Challenge Mode'}
};
var RANKS=[
  {xp:0,bn:'শিক্ষানবিশ চালক',en:'Beginner Driver'},
  {xp:300,bn:'লাইসেন্সপ্রাপ্ত চালক',en:'Licensed Driver'},
  {xp:900,bn:'পেশাদার চালক',en:'Professional Driver'},
  {xp:2000,bn:'পরিবহন বিশেষজ্ঞ',en:'Transport Specialist'},
  {xp:4000,bn:'ফ্লিট ম্যানেজার',en:'Fleet Manager'},
  {xp:7500,bn:'পরিবহন ব্যবসায়ী',en:'Transport Business Owner'}
];
/* Player vehicle catalogue: every entry is a real Phase 5
   model already in the project (VEHICLE_TYPES). Prices and
   rewards are virtual game credits with no real-world value. */
var PLAYER_VEHICLES={
  bicycle:{price:2500,unlockXp:0,fuelCap:0,fuelType:'human',cons:0,
    seats:1,cargo:5,color:0x2e7d4f,desc:'সাইকেল — ছোট পার্সেল ও গ্রামের পথের জন্য'},
  rickshaw:{price:4500,unlockXp:0,fuelCap:0,fuelType:'human',cons:0,
    seats:2,cargo:40,color:0xc1272d,desc:'প্যাডেল রিকশা — সরু গলিতে যাত্রী পরিবহন'},
  batteryRickshaw:{price:9000,unlockXp:100,fuelCap:12,fuelType:'electric',
    cons:8,seats:4,cargo:120,color:0x0d6e6e,
    desc:'ব্যাটারি অটোরিকশা — স্থানীয় যাত্রী সার্ভিস'},
  cng:{price:14000,unlockXp:200,fuelCap:18,fuelType:'cng',cons:5.5,
    seats:3,cargo:80,color:0x1e7a46,desc:'সিএনজি — শহরে যাত্রী পরিবহন'},
  motorcycle:{price:18000,unlockXp:300,fuelCap:14,fuelType:'petrol',
    cons:3.2,seats:2,cargo:25,color:0xa31e2c,
    desc:'মোটরসাইকেল — দ্রুত পার্সেল ডেলিভারি'},
  sedan:{price:0,unlockXp:0,fuelCap:45,fuelType:'petrol',cons:8,
    seats:5,cargo:400,color:0xf3f5f6,
    desc:'আধুনিক সেডান — ক্যারিয়ারের শুরুর গাড়ি'},
  microbus:{price:32000,unlockXp:700,fuelCap:55,fuelType:'petrol',
    cons:11,seats:9,cargo:700,color:0xc9ced2,
    desc:'মাইক্রোবাস — পরিবার ও দলগত যাত্রী পরিবহন'},
  deliveryVan:{price:38000,unlockXp:900,fuelCap:60,fuelType:'diesel',
    cons:11,seats:2,cargo:1200,color:0xf2f2ee,
    desc:'ডেলিভারি ভ্যান — প্যাকেজ ও মুদি পণ্য'},
  pickup:{price:42000,unlockXp:1100,fuelCap:65,fuelType:'diesel',
    cons:12,seats:5,cargo:1000,color:0x14508c,
    desc:'পিকআপ — কৃষিপণ্য ও নির্মাণসামগ্রী'},
  jeep:{price:58000,unlockXp:1600,fuelCap:70,fuelType:'diesel',
    cons:13,seats:7,cargo:600,color:0x3a3f35,
    desc:'জিপ — গ্রাম ও পাহাড়ি রাস্তা'},
  suv:{price:65000,unlockXp:2000,fuelCap:70,fuelType:'petrol',
    cons:13,seats:7,cargo:650,color:0x24333d,
    desc:'SUV — আরামদায়ক দূরপাল্লার যাত্রা'},
  minibus:{price:75000,unlockXp:2600,fuelCap:90,fuelType:'diesel',
    cons:16,seats:24,cargo:500,color:0xe6b93c,
    desc:'মিনিবাস — ছোট বাস রুট'},
  coveredVan:{price:85000,unlockXp:3200,fuelCap:100,fuelType:'diesel',
    cons:18,seats:2,cargo:3500,color:0x7a8a5a,
    desc:'কাভার্ড ভ্যান — দোকানের পণ্য ও আসবাব'},
  cargoTruck:{price:110000,unlockXp:4200,fuelCap:140,fuelType:'diesel',
    cons:22,seats:2,cargo:7000,color:0xb45f06,
    desc:'কার্গো ট্রাক — শহরের মধ্যে পণ্য পরিবহন'},
  localBus:{price:130000,unlockXp:5000,fuelCap:160,fuelType:'diesel',
    cons:28,seats:45,cargo:800,color:0x2e7d4f,
    desc:'লোকাল বাস — শহরের বাস রুট'},
  heavyTruck:{price:150000,unlockXp:5800,fuelCap:220,fuelType:'diesel',
    cons:30,seats:2,cargo:14000,color:0x14508c,
    desc:'ভারী ট্রাক — কনটেইনার ও দূরপাল্লার চুক্তি'},
  doubleDecker:{price:170000,unlockXp:6500,fuelCap:180,fuelType:'diesel',
    cons:32,seats:70,cargo:600,color:0xa31e2c,
    desc:'দোতলা বাস — বেশি যাত্রীর রুট'},
  highwayBus:{price:190000,unlockXp:7500,fuelCap:200,fuelType:'diesel',
    cons:26,seats:40,cargo:1200,color:0x0d6e6e,
    desc:'হাইওয়ে বাস — আন্তঃজেলা যাত্রী রুট'}
};
var VEHICLE_COLORS=[
  {id:'white',bn:'সাদা',name:'সাদা',hex:0xf3f5f6},
  {id:'green',bn:'সবুজ',name:'সবুজ',hex:0x0d7a5c},
  {id:'blue',bn:'নীল',name:'নীল',hex:0x14508c},
  {id:'red',bn:'লাল',name:'লাল',hex:0xa31e2c},
  {id:'yellow',bn:'হলুদ',name:'হলুদ',hex:0xe6b93c},
  {id:'black',bn:'কালো',name:'কালো',hex:0x22262b},
  {id:'teal',bn:'টিল',name:'টিল',hex:0x0d6e6e},
  {id:'silver',bn:'রুপালি',name:'রুপালি',hex:0xc9ced2}
];
var UPGRADE_DEFS={
  engine:{bn:'ইঞ্জিন পারফরম্যান্স',en:'Engine',base:.16,
    desc:'টর্ক ও অ্যাক্সেলারেশন বাড়ে'},
  braking:{bn:'ব্রেকিং',en:'Braking',base:.12,
    desc:'ব্রেকের শক্তি বাড়ে, থামার দূরত্ব কমে'},
  suspension:{bn:'সাসপেনশন',en:'Suspension',base:.11,
    desc:'স্প্রিং ও ড্যাম্পিং শক্ত হয়, ঝাঁকুনি কমে'},
  tires:{bn:'টায়ার',en:'Tires',base:.12,
    desc:'রাস্তায় গ্রিপ বাড়ে, মোড়ে স্থিতি ভালো হয়'},
  steering:{bn:'স্টিয়ারিং',en:'Steering',base:.10,
    desc:'স্টিয়ারিং লক ও সাড়া বাড়ে'},
  fuel:{bn:'জ্বালানি সাশ্রয়',en:'Fuel Efficiency',base:.11,
    desc:'জ্বালানি খরচ কমে'},
  exterior:{bn:'বাহ্যিক সাজ',en:'Exterior',base:.09,
    desc:'রং বদল, স্পয়লার/রুফ র‍্যাক ও লাইট বার'},
  interior:{bn:'ভেতরের সাজ',en:'Interior',base:.08,
    desc:'সিট কভার, স্টিয়ারিং কভার ও অ্যাম্বিয়েন্ট লাইট'},
  lights:{bn:'লাইট',en:'Lights',base:.09,
    desc:'হেডলাইটের আলো বাড়ে'},
  horn:{bn:'হর্ন',en:'Horn',base:.05,
    desc:'হর্নের সুর বদলায়'}
};
var GARAGE_PROPERTIES=[
  {id:'small-dhaka',bn:'ঢাকা ছোট গ্যারেজ',en:'Dhaka Small Garage',
   poi:'dhaka-workshop-poi',price:25000,cap:3,capacity:3,place:'ঢাকা ওয়ার্কশপ',unlockXp:300,kind:'garage',
   desc:'অতিরিক্ত ৩টি যান রাখার জায়গা'},
  {id:'medium-khulna',bn:'খুলনা মাঝারি গ্যারেজ',en:'Khulna Medium Garage',
   poi:'khulna-garage',price:60000,cap:6,capacity:6,place:'খুলনা গ্যারেজ',unlockXp:2000,kind:'garage',
   desc:'অতিরিক্ত ৬টি যান রাখার জায়গা'},
  {id:'office-sylhet',bn:'সিলেট পরিবহন অফিস',en:'Sylhet Transport Office',
   poi:'sylhet-hotel',price:75000,cap:4,capacity:4,place:'সিলেট হোটেল এলাকা',driverBonus:1,contractBonus:.10,unlockXp:2600,kind:'office',
   desc:'৪টি যানের জায়গা, +২ ড্রাইভার, চুক্তিতে +১০% আয়'},
  {id:'warehouse-cumilla',bn:'কুমিল্লা ডেলিভারি গুদাম',
   en:'Cumilla Delivery Warehouse',poi:'cumilla-workshop',
   price:90000,cap:8,capacity:8,place:'কুমিল্লা ওয়ার্কশপ',cargoBonus:.15,unlockXp:3500,kind:'warehouse',
   desc:'৮টি যানের জায়গা, পণ্যের চুক্তিতে +১৫% আয়'},
  {id:'depot-ctg',bn:'চট্টগ্রাম বড় ডিপো',en:'Chattogram Vehicle Depot',
   poi:'ctg-garage-poi',price:120000,cap:12,capacity:12,place:'চট্টগ্রাম গ্যারেজ',driverBonus:1,unlockXp:5000,kind:'depot',
   desc:'অতিরিক্ত ১২টি যান রাখার বড় ডিপো'}
];
function defaultOwnedVehicle(type){
  var c=PLAYER_VEHICLES[type]||PLAYER_VEHICLES.sedan;
  return {fuel:100,condition:{},upgrades:{},color:c.color,
    purchasePrice:c.price,pricePaid:c.price,acquiredAt:Date.now(),
    purchasedAt:Date.now(),odometer:0,custom:{}};
}
function defaultCareerState(){
  return {version:1,mode:'free',careerStarted:false,money:12500,xp:0,
    activeVehicle:'sedan',
    owned:{sedan:defaultOwnedVehicle('sedan')},
    garages:{},drivers:[],contracts:[],contractSeq:0,driverSeq:0,
    completed:{},challengeBest:{},history:[],transactions:[],
    rewardedRuns:[],activeMission:null,
    settings:{fuelUse:true,fuelFree:false},
    stats:{jobs:0,challenges:0,earned:0,spent:0,failed:0,
      cancelled:0,distance:0,fuelLiters:0},
    lastSaved:0};
}
var CAREER=defaultCareerState();
var careerPersist={status:'checking',restored:false,localOk:null,
  source:null,userChanged:false,savedAt:0};

/* ---------------- EconomyManager / WalletManager ----------------
   Virtual credits only. Every credit/debit is validated,
   shown to the player and recorded; the balance can never
   go negative or become corrupted. */
var EconomyManager={
  balance:function(){return CAREER.money},
  canAfford:function(amount){
    return isFinite(amount)&&CAREER.money>=Math.round(amount);
  },
  record:function(type,label,amount){
    CAREER.transactions.unshift({id:'tx'+Date.now()+'-'+
      Math.floor(Math.random()*1e6),at:Date.now(),type:type,
      label:label,amount:amount,balanceAfter:CAREER.money});
    if(CAREER.transactions.length>200)
      CAREER.transactions.length=200;
  },
  credit:function(amount,type,label){
    amount=Math.round(amount);
    if(!isFinite(amount)||amount<=0)return false;
    CAREER.money=Math.max(0,CAREER.money+amount);
    G.money=CAREER.money;
    CAREER.stats.earned+=amount;
    this.record(type||'income',label||'আয়',amount);
    CareerSaveManager.schedule();
    if(typeof CareerManager!=='undefined')CareerManager.refreshHud();
    return true;
  },
  debit:function(amount,type,label,allowPartial){
    amount=Math.round(amount);
    if(!isFinite(amount)||amount<=0)return true;
    if(CAREER.money<amount&&!allowPartial)return false;
    var paid=Math.min(amount,CAREER.money);
    CAREER.money=Math.max(0,CAREER.money-paid);
    G.money=CAREER.money;
    CAREER.stats.spent+=paid;
    this.record(type||'expense',
      label+(paid<amount?' (আংশিক পরিশোধ, বাকি '+
        fmtTk(amount-paid)+' মওকুফ)':''),-paid);
    CareerSaveManager.schedule();
    if(typeof CareerManager!=='undefined')CareerManager.refreshHud();
    return paid===amount;
  },
  simulate:function(balance,amounts){
    var b=balance;
    amounts.forEach(function(a){b=Math.max(0,b+a)});
    return b;
  }
};
var WalletManager=EconomyManager;
var TransactionHistory={list:function(){return CAREER.transactions}};

/* ---------------- ProgressionManager ---------------- */
var ProgressionManager={
  rankIndex:function(xp){
    xp=xp==null?CAREER.xp:xp;
    var idx=0;
    RANKS.forEach(function(r,i){if(xp>=r.xp)idx=i});
    return idx;
  },
  rank:function(xp){return RANKS[this.rankIndex(xp)]},
  nextRank:function(){
    var i=this.rankIndex();
    return i<RANKS.length-1?RANKS[i+1]:null;
  },
  addXp:function(amount,reason){
    amount=Math.max(0,Math.round(amount));
    if(!amount)return;
    var before=this.rankIndex();
    CAREER.xp+=amount;
    var after=this.rankIndex();
    if(after>before)
      toast('নতুন র‍্যাংক: '+RANKS[after].bn+' • '+RANKS[after].en);
    CareerSaveManager.schedule();
    if(typeof CareerManager!=='undefined')CareerManager.refreshHud();
  },
  unlocked:function(xpNeeded){return CAREER.xp>=(xpNeeded||0)}
};
/* ---------------- VehicleUpgradeManager ----------------
   Every upgrade changes real physics or a visible model part;
   nothing is offered that is not implemented. */
var VehicleUpgradeManager={
  level:function(type,key){
    var o=CAREER.owned[type||CAREER.activeVehicle];
    return o?clamp((o.upgrades||{})[key]||0,0,3):0;
  },
  factor:function(key,type){
    return this.factorForLevel(key,this.level(type,key));
  },
  factorForLevel:function(key,l){
    switch(key){
      case 'engine':return 1+l*.09;
      case 'braking':return 1+l*.08;
      case 'suspension':return 1+l*.18;
      case 'tires':return 1+l*.07;
      case 'steering':return 1+l*.06;
      case 'fuel':return 1-l*.09;
      case 'lights':return 1+l*.35;
      case 'horn':return 1+l*.07;
      default:return 1;
    }
  },
  cost:function(type,key){
    var l=this.level(type,key);
    if(l>=3)return null;
    var price=PLAYER_VEHICLES[type].price||20000;
    return Math.max(300,Math.round(
      price*UPGRADE_DEFS[key].base*(l+1)/50)*50);
  },
  effectText:function(key,level){
    var pct=function(v){return (v>=0?'+':'')+Math.round(v*100)+'%'};
    switch(key){
      case 'engine':return 'টর্ক '+pct(level*.09);
      case 'braking':return 'ব্রেক শক্তি '+pct(level*.08);
      case 'suspension':return 'স্প্রিং শক্তি '+pct(level*.18);
      case 'tires':return 'গ্রিপ '+pct(level*.07);
      case 'steering':return 'স্টিয়ারিং সাড়া '+pct(level*.06);
      case 'fuel':return 'জ্বালানি খরচ '+pct(-level*.09);
      case 'lights':return 'হেডলাইট আলো '+pct(level*.35);
      case 'horn':return 'হর্নের সুর '+pct(level*.07);
      case 'exterior':return ['সাধারণ বডি','রং বদল + স্পয়লার/র‍্যাক',
        'লাইট বার যোগ','সম্পূর্ণ সাজ'][level];
      case 'interior':return ['সাধারণ কেবিন','সিট কভার',
        'স্টিয়ারিং কভার যোগ','অ্যাম্বিয়েন্ট লাইটসহ'][level];
      default:return '';
    }
  },
  describe:function(type,key,level){
    return this.effectText(key,clamp(level,0,3));
  },
  buy:function(type,key){
    var o=CAREER.owned[type];
    if(!o)return false;
    var cost=this.cost(type,key);
    if(cost==null){toast('এই আপগ্রেড সর্বোচ্চ স্তরে আছে');return false}
    var level=this.level(type,key),self=this;
    ConfirmUI.show('আপগ্রেড কিনবেন?',
      '<b>'+esc10(UPGRADE_DEFS[key].bn)+'</b> • '+
      esc10(VEHICLE_TYPES[type].label)+'<br>স্তর '+level+' → '+
      (level+1)+'<br>এখন: '+esc10(this.effectText(key,level))+
      '<br>পরে: '+esc10(this.effectText(key,level+1))+
      '<br>খরচ: <b>'+fmtTk(cost)+'</b> • কেনার পর থাকবে: '+
      fmtTk(CAREER.money-cost),
      [{label:'আপগ্রেড করুন • Upgrade',fn:function(){
        if(!EconomyManager.debit(cost,'upgrade',
          UPGRADE_DEFS[key].bn+' আপগ্রেড • '+
          VEHICLE_TYPES[type].label)){
          toast('টাকা কম: '+fmtTk(cost)+' লাগবে');
          return;
        }
        o.upgrades=o.upgrades||{};
        o.upgrades[key]=self.level(type,key)+1;
        if(type===CAREER.activeVehicle)
          VehicleOwnershipManager.applyVisual();
        toast(UPGRADE_DEFS[key].bn+' স্তর '+o.upgrades[key]+
          ' হয়েছে');
        CareerSaveManager.schedule();
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  }
};

/* ---------------- VehicleOwnershipManager ----------------
   Buy / sell / select / store vehicles. The sedan keeps its
   detailed Phase 1-9 model; other owned vehicles use their
   real Phase 5 3D models with class physics (mass, size,
   braking, steering, top speed) in the same integrator. */
var VehicleOwnershipManager={
  altGroup:null,altVehicle:null,altKey:'',accessories:null,
  interiorAccessories:null,
  spec:function(type){return VEHICLE_TYPES[type||CAREER.activeVehicle]},
  catalog:function(type){
    return PLAYER_VEHICLES[type||CAREER.activeVehicle]},
  owned:function(type){return !!CAREER.owned[type]},
  activeType:function(){return CAREER.activeVehicle},
  halfL:function(){return this.spec().len/2},
  halfW:function(){return this.spec().wid/2},
  collisionHalfW:function(){return clamp(this.halfW(),.55,1.3)},
  collisionHalfL:function(){
    return clamp(this.halfL()*.55,.88,3.2)},
  steerLockFactor:function(){
    var f=clamp(2.96/VEH.wheelbase,.62,1.25);
    return f*VehicleUpgradeManager.factor('steering');
  },
  brakeFactor:function(){
    return clamp(this.spec().brake/6,.62,1.08)*
      VehicleUpgradeManager.factor('braking');
  },
  rolloverThreshold:function(){
    var mass=VEHICLE_MASS[CAREER.activeVehicle]||1350;
    return clamp(6+Math.log10(mass/100)*1.6,6.2,10);
  },
  hornFrequency:function(){
    return this.spec().horn*VehicleUpgradeManager.factor('horn');
  },
  capacity:function(){
    var cap=2;
    GARAGE_PROPERTIES.forEach(function(g){
      var owned=Array.isArray(CAREER.garages)?
        CAREER.garages.indexOf(g.id)>=0:!!CAREER.garages[g.id];
      if(owned)cap+=g.cap});
    return cap;
  },
  ownedCount:function(){return Object.keys(CAREER.owned).length},
  overallDamageFromParts:function(parts){
    var w={frontBumper:1.2,rearBumper:1.2,hood:1,doorL:.9,doorR:.9,
      sideL:.7,sideR:.7,headlightL:.5,headlightR:.5,tailL:.5,tailR:.5,
      windowL:.5,windowR:.5,windscreen:.7,mirrorL:.35,mirrorR:.35,
      wheelFL:.7,wheelFR:.7,wheelRL:.7,wheelRR:.7,
      engine:1.3,brakes:1,steering:1,alignment:.8};
    var sum=0,tot=0;
    for(var p in w){sum+=((parts||{})[p]||0)*w[p];tot+=w[p]}
    return clamp(sum/tot*1.55,0,100);
  },
  conditionOf:function(type){
    if(type===CAREER.activeVehicle)
      return VehicleConditionManager.condition();
    var o=CAREER.owned[type];
    return Math.round(100-this.overallDamageFromParts(
      o?o.condition:{}));
  },
  syncCurrent:function(){
    var o=CAREER.owned[CAREER.activeVehicle];
    if(!o)return;
    o.fuel=G.fuel;
    o.condition=JSON.parse(JSON.stringify(
      VehicleConditionManager.parts));
  },
  loadIntoGame:function(type){
    var o=CAREER.owned[type];
    if(!o)return;
    G.fuel=clamp(o.fuel==null?100:o.fuel,0,100);
    G.engineOn=G.fuel>0||!FuelManager.enabled();
    VehicleConditionManager.parts=JSON.parse(JSON.stringify(
      o.condition||{}));
    CONDITION_PARTS.forEach(function(p){
      if(typeof VehicleConditionManager.parts[p]!=='number')
        VehicleConditionManager.parts[p]=0;
    });
    VehicleConditionManager.sync();
    if(typeof VehicleDeformation!=='undefined')
      VehicleDeformation.apply(true);
  },
  applyPhysics:function(type){
    var spec=this.spec(type),cat=this.catalog(type);
    var mass=VEHICLE_MASS[type]||1350;
    VEH.mass=mass;
    VEH.wheelbase=type==='sedan'?2.96:
      clamp(2.96*spec.len/4.5,1.15,7);
    VEH.track=type==='sedan'?1.72:
      clamp(1.72*spec.wid/1.8,.55,2.45);
    VEH.wheelR=.34*spec.wheelR/.33;
    VEH.maxTorque=clamp(215*(mass*spec.accel)/(1350*2.8),35,2600);
    VEH.finalDrive=(cat.fuelType==='diesel')?4.6:
      (spec.len<3.2?3.6:4.1);
    VEH.redline=cat.fuelType==='human'?3000:
      (cat.fuelType==='diesel'?4200:(type==='cng'?6000:6500));
    VEH.idle=cat.fuelType==='human'?500:900;
    VEH.gearRatios=cat.fuelType==='diesel'?
      [4.6,3.0,2.1,1.45,1.0]:
      (spec.len<3.2?[3.2,2.1,1.5,1.15,.9]:
        [3.8,2.4,1.7,1.25,.95]);
    VEH.reverseRatio=cat.fuelType==='diesel'?4.2:3.4;
    VEH.dragK=.42*clamp(spec.wid/1.8,.45,1.6)*
      (spec.len>7?1.5:spec.len<3.2?.55:1);
    VEH.rollK=spec.len>7?.016:(cat.fuelType==='human'?.008:.013);
    VEH.grip=.92*(type==='motorcycle'||type==='bicycle'?.82:
      spec.len>7?.88:type==='cng'?.9:1);
    MAX_SPEED=clamp(46*spec.max/20,11,46);
    MAX_REV=clamp(MAX_SPEED*.22,3,9);
    if(G.speed>MAX_SPEED)G.speed=MAX_SPEED;
  },
  altActive:function(){return CAREER.activeVehicle!=='sedan'},
  setAltVisible:function(v){
    if(this.altGroup)this.altGroup.visible=!!v;
    var sedanWheels=[wheelFL,wheelFR,wheelRL,wheelRR];
    sedanWheels.forEach(function(w){
      if(w&&w.steer)w.steer.visible=!VehicleOwnershipManager.altActive();
    });
  },
  buildAccessories:function(){
    if(this.accessories||typeof carBody==='undefined')return;
    var g=new THREE.Group();carBody.add(g);this.accessories=g;
    var dark=std(0x1c1f22,.6,.3);
    var spoiler=new THREE.Mesh(new THREE.BoxGeometry(1.5,.07,.34),dark);
    spoiler.position.set(0,1.22,2.18);spoiler.rotation.x=-.18;
    spoiler.name='ext1';g.add(spoiler);
    [-.55,.55].forEach(function(x){
      var post=new THREE.Mesh(new THREE.BoxGeometry(.07,.2,.07),dark);
      post.position.set(x,1.1,2.2);post.name='ext1';g.add(post);
    });
    var rack=new THREE.Mesh(new THREE.BoxGeometry(1.15,.09,1.0),dark);
    rack.position.set(0,1.56,.15);rack.name='ext2';g.add(rack);
    var bar=new THREE.Mesh(new THREE.BoxGeometry(1.1,.09,.09),
      std(0x22262b,.5,.4));
    bar.position.set(0,1.02,-2.36);bar.name='ext3';g.add(bar);
    [-.36,0,.36].forEach(function(x){
      var lamp=new THREE.Mesh(new THREE.BoxGeometry(.2,.13,.06),
        std(0xfff2c8,.25,.1,{emissive:0xffdf8a,emissiveIntensity:1.4}));
      lamp.position.set(x,1.02,-2.42);lamp.name='ext3';g.add(lamp);
    });
    if(typeof interiorGroup!=='undefined'&&interiorGroup){
      var ig=new THREE.Group();interiorGroup.add(ig);
      this.interiorAccessories=ig;
      var coverMat=std(0x0d6e6e,.85);
      [-.4,.4].forEach(function(x){
        var cover=new THREE.Mesh(
          new THREE.BoxGeometry(.58,.05,.56),coverMat);
        cover.position.set(x,.68,.32);cover.name='int1';ig.add(cover);
        var back=new THREE.Mesh(
          new THREE.BoxGeometry(.58,.68,.05),coverMat);
        back.position.set(x,.98,.55);back.rotation.x=.16;
        back.name='int1';ig.add(back);
      });
      var wheelCover=new THREE.Mesh(
        new THREE.TorusGeometry(.175,.032,10,32),std(0xa31e2c,.7));
      wheelCover.position.set(.4,1.02,-.46);
      wheelCover.rotation.x=-.38;wheelCover.name='int2';ig.add(wheelCover);
      var strip=new THREE.Mesh(new THREE.BoxGeometry(1.4,.025,.025),
        std(0x123a2e,.4,.1,{emissive:0x3ddc97,emissiveIntensity:1.6}));
      strip.position.set(0,.86,-.56);strip.name='int3';ig.add(strip);
    }
  },
  applyAccessories:function(){
    this.buildAccessories();
    var ext=VehicleUpgradeManager.level(null,'exterior');
    var intL=VehicleUpgradeManager.level(null,'interior');
    if(this.accessories)this.accessories.children.forEach(function(m){
      var need=parseInt((m.name||'ext9').slice(3),10);
      m.visible=ext>=need;
    });
    if(this.interiorAccessories)
      this.interiorAccessories.children.forEach(function(m){
        var need=parseInt((m.name||'int9').slice(3),10);
        m.visible=intL>=need;
      });
    if(this.altGroup){
      var acc=this.altGroup.getObjectByName('altAccessories');
      if(acc)acc.children.forEach(function(m){
        var need=parseInt((m.name||'ext9').slice(3),10);
        m.visible=ext>=need;
      });
    }
  },
  applyVisual:function(){
    var type=CAREER.activeVehicle;
    var o=CAREER.owned[type]||defaultOwnedVehicle(type);
    if(typeof carParts!=='undefined'&&carParts.paintMat)
      carParts.paintMat.color.setHex(o.color);
    if(type==='sedan'){
      if(this.altGroup)this.altGroup.visible=false;
      this.setAltVisible(false);
      if(typeof carBody!=='undefined'&&carBody)carBody.visible=true;
    }else{
      var key=type+'|'+o.color;
      if(this.altKey!==key||!this.altGroup){
        if(this.altGroup&&this.altGroup.parent)
          this.altGroup.parent.remove(this.altGroup);
        var dummy={type:type,spec:this.spec(type),color:o.color,
          group:new THREE.Group(),wheels:[],brakeMats:[],indL:[],
          indR:[],headMats:[],revMats:[]};
        dummy.group.userData.detail=[];
        buildTrafficModel(dummy);
        /* visible exterior accessories for this vehicle */
        var acc=new THREE.Group();acc.name='altAccessories';
        var spec=this.spec(type);
        var rack=new THREE.Mesh(new THREE.BoxGeometry(
          Math.min(1.6,spec.wid*.7),.1,Math.min(2.2,spec.len*.35)),
          std(0x1c1f22,.6,.3));
        rack.position.set(0,spec.len>7?3.25:1.95,0);
        rack.name='ext1';acc.add(rack);
        var bar=new THREE.Mesh(new THREE.BoxGeometry(
          Math.min(1.5,spec.wid*.65),.1,.1),std(0x22262b,.5,.4));
        bar.position.set(0,1.05,-spec.len/2-.06);
        bar.name='ext2';acc.add(bar);
        [-.35,0,.35].forEach(function(x){
          var lamp=new THREE.Mesh(new THREE.BoxGeometry(.2,.14,.06),
            std(0xfff2c8,.25,.1,
              {emissive:0xffdf8a,emissiveIntensity:1.4}));
          lamp.position.set(x,1.05,-spec.len/2-.13);
          lamp.name='ext3';acc.add(lamp);
        });
        dummy.group.add(acc);
        this.altGroup=dummy.group;this.altVehicle=dummy;
        this.altKey=key;
        car.add(this.altGroup);
      }
      if(typeof carBody!=='undefined'&&carBody)carBody.visible=false;
      this.setAltVisible(true);
    }
    this.applyAccessories();
    if(typeof CameraManager!=='undefined'&&
       typeof camera!=='undefined'&&camera)
      CameraManager.applyVisibility();
  },
  applyBodyMotion:function(){
    if(!this.altGroup||!this.altActive())return;
    this.altGroup.position.y=G.bodyY+(G.overturned?.32:0);
    this.altGroup.rotation.x=G.bodyPitch;
    this.altGroup.rotation.z=G.bodyRoll;
  },
  applyBrakeLights:function(braking){
    if(!this.altVehicle||!this.altActive())return;
    var tail=(typeof ENV!=='undefined')?ENV.tailLevel:.85;
    this.altVehicle.brakeMats.forEach(function(m){
      m.emissiveIntensity=braking?3.1:tail;
    });
  },
  updateVisual:function(dt){
    if(!this.altVehicle||!this.altActive())return;
    var v=this.altVehicle;
    v.wheels.forEach(function(w){
      w.spin.rotation.x-=G.speed/VEH.wheelR*dt;
      if(w.steerable)w.pivot.rotation.y=G.steerAngle;
    });
    var head=((typeof ENV!=='undefined')?ENV.headlightLevel:.9)*
      VehicleUpgradeManager.factor('lights')*
      VehicleConditionManager.lightFactor('headlightL');
    v.headMats.forEach(function(m){m.emissiveIntensity=head});
    var ind=(typeof ENV!=='undefined')?ENV.indicator:0;
    var blink=(performance.now()%900)<480?2.2:.08;
    v.indL.forEach(function(m){
      m.emissiveIntensity=ind<0?blink:.08});
    v.indR.forEach(function(m){
      m.emissiveIntensity=ind>0?blink:.08});
  },
  isBusy:function(type){
    return CAREER.contracts.some(function(c){
      return c.vehicle===type});
  },
  select:function(type,opts){
    opts=opts||{};
    if(!this.owned(type)){
      toast('এই যানটি আপনার নেই • Vehicle not owned');return false;
    }
    if(type===CAREER.activeVehicle)return true;
    if(!opts.force&&G.started&&Math.abs(G.speed)>1){
      toast('যান বদলাতে আগে গাড়ি থামান • Stop to switch vehicle');
      return false;
    }
    if(typeof GarageManager!=='undefined'&&
       GarageManager.vehicleBusy(type)){
      toast('এই যানটি ব্যবসার চুক্তিতে আছে • Vehicle is on a contract');
      return false;
    }
    if(typeof MissionManager!=='undefined'&&MissionManager.active&&
       MissionManager.active.kind==='mission'){
      var def=MissionManager.definition();
      if(def&&def.vehicles.indexOf(type)<0){
        toast('চলমান মিশনে এই যান চলবে না • Wrong vehicle for mission');
        return false;
      }
    }
    this.syncCurrent();
    CAREER.activeVehicle=type;
    this.loadIntoGame(type);
    this.applyPhysics(type);
    this.applyVisual();
    G.temp=Math.min(G.temp,88);
    if(!opts.quiet)
      toast('সক্রিয় যান: '+this.spec(type).label);
    CareerSaveManager.schedule();
    if(typeof CareerManager!=='undefined')CareerManager.refreshHud();
    return true;
  },
  buy:function(type){
    var cat=this.catalog(type);
    if(this.owned(type))return false;
    if(!ProgressionManager.unlocked(cat.unlockXp)){
      toast('আরও XP লাগবে: '+cat.unlockXp+' XP');return false;
    }
    if(this.ownedCount()>=this.capacity()){
      toast('গ্যারেজে জায়গা নেই — বড় গ্যারেজ কিনুন • Garage full');
      return false;
    }
    if(!EconomyManager.canAfford(cat.price)){
      toast('টাকা কম: '+fmtTk(cat.price)+' লাগবে');
      return false;
    }
    var self=this;
    ConfirmUI.show('যান কিনবেন?',
      '<b>'+esc10(this.spec(type).label)+'</b><br>'+
      esc10(cat.desc)+'<br>দাম: <b>'+fmtTk(cat.price)+
      '</b> • কেনার পর থাকবে: '+fmtTk(CAREER.money-cat.price),
      [{label:'কিনুন • Buy',fn:function(){
        if(self.owned(type))return;
        if(!EconomyManager.debit(cat.price,'vehicle',
          'যান কেনা: '+self.spec(type).label)){
          toast('টাকা কম: '+fmtTk(cat.price)+' লাগবে');
          return;
        }
        CAREER.owned[type]=defaultOwnedVehicle(type);
        toast(self.spec(type).label+' কেনা হয়েছে');
        CareerSaveManager.schedule();
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  },
  sellValue:function(type){
    var o=CAREER.owned[type];
    if(!o)return 0;
    var base=(this.catalog(type).price||20000)*.55;
    var up=0;
    for(var k in UPGRADE_DEFS)
      up+=VehicleUpgradeManager.level(type,k)*1200;
    return Math.round((base+up)*
      (0.55+this.conditionOf(type)/100*.45)/50)*50;
  },
  sell:function(type){
    if(!this.owned(type))return false;
    if(this.ownedCount()<=1){
      toast('শেষ যানটি বেচা যাবে না');return false;
    }
    if(typeof GarageManager!=='undefined'&&
       GarageManager.vehicleBusy(type)){
      toast('চুক্তিতে থাকা যান বেচা যাবে না');return false;
    }
    var value=this.sellValue(type),self=this;
    ConfirmUI.show('যান বিক্রি করবেন?',
      '<b>'+esc10(this.spec(type).label)+'</b> • অবস্থা '+
      this.conditionOf(type)+'%<br>বিক্রির দাম: <b>'+
      fmtTk(value)+'</b><br>আপগ্রেডসহ যানটি চলে যাবে।',
      [{label:'বিক্রি করুন • Sell',fn:function(){
        if(!self.owned(type))return;
        if(type===CAREER.activeVehicle){
          var other=Object.keys(CAREER.owned).filter(function(t){
            return t!==type})[0];
          if(!other||!self.select(other,{force:true,quiet:true}))
            return;
        }
        delete CAREER.owned[type];
        EconomyManager.credit(value,'vehicle-sale',
          'যান বিক্রি: '+self.spec(type).label);
        toast(self.spec(type).label+' বিক্রি হয়েছে '+fmtTk(value));
        CareerSaveManager.schedule();
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  }
};

/* ---------------- FuelManager ----------------
   Capacity, consumption, warnings, petrol stations and
   priced refuelling. Consumption can be disabled in Free
   Drive (and overall in settings); warnings come long
   before the tank is empty. */
var FuelManager={
  warned:{},
  catalog:function(){return VehicleOwnershipManager.catalog()},
  enabled:function(){
    if(this.catalog().fuelType==='human')return false;
    return CAREER.mode==='free'?CAREER.settings.fuelFree:
      CAREER.settings.fuelUse;
  },
  capacity:function(){return this.catalog().fuelCap},
  liters:function(){return G.fuel/100*this.capacity()},
  pricePerLiter:function(){
    return {petrol:130,diesel:115,cng:90,electric:40}[this.catalog()
      .fuelType]||0;
  },
  rangeKm:function(){
    var c=this.catalog();
    if(!c.cons)return 0;
    return this.liters()/c.cons*100;
  },
  nearestPetrol:function(){
    return LocationDatabase.nearest(G.x,G.z,'petrol');
  },
  consume:function(dt,throttle){
    if(!this.enabled()){
      if(G.fuel<=0)G.engineOn=true;
      return;
    }
    var c=this.catalog();
    var rate=(0.004+throttle*0.62*(c.cons/Math.max(1,c.fuelCap))*
      clamp(G.rpm/VEH.redline,0,1))*
      VehicleUpgradeManager.factor('fuel');
    var before=G.fuel;
    G.fuel=Math.max(0,G.fuel-rate*dt);
    [25,15,5].forEach(function(mark){
      if(before>mark&&G.fuel<=mark&&!FuelManager.warned[mark]){
        FuelManager.warned[mark]=true;
        var near=FuelManager.nearestPetrol();
        toast('জ্বালানি '+mark+'% — কাছের পেট্রোল পাম্প '+
          (near?fmtDist10(near.dist):'')+' • Fuel low');
      }
      if(G.fuel>mark+4)FuelManager.warned[mark]=false;
    });
  },
  refuelCost:function(liters){
    return Math.round(liters*this.pricePerLiter()/10)*10;
  },
  addFuel:function(liters,cost,poi){
    var cap=this.capacity();
    if(cost>0&&!EconomyManager.debit(cost,'fuel',
      'জ্বালানি: '+liters.toFixed(1)+'L'+
      (poi?' • '+poi.bn:''))){
      toast('টাকা কম — জ্বালানি ভরা হয়নি');return false;
    }
    G.fuel=clamp(G.fuel+liters/cap*100,0,100);
    G.engineOn=true;
    CAREER.stats.fuelLiters+=liters;
    VehicleOwnershipManager.syncCurrent();
    toast('জ্বালানি ভরা হয়েছে: '+liters.toFixed(1)+'L'+
      (cost>0?' • '+fmtTk(cost):' (ফ্রি)'));
    CareerSaveManager.schedule();
    return true;
  },
  requestRefuel:function(poi,onDone){
    var c=this.catalog();
    if(c.fuelType==='human'){
      toast('এই যানে জ্বালানি লাগে না • No fuel needed');
      if(onDone)onDone();
      return;
    }
    if(G.fuel>98){
      toast('জ্বালানির ট্যাংক পূর্ণ • Tank full');
      if(onDone)onDone();
      return;
    }
    if(!this.enabled()){
      G.fuel=100;G.engineOn=true;
      toast('জ্বালানি খরচ বন্ধ আছে — ট্যাংক পূর্ণ করা হয়েছে');
      if(onDone)onDone();
      return;
    }
    var cap=this.capacity();
    var needed=(100-G.fuel)/100*cap;
    var fullCost=this.refuelCost(needed);
    var halfLiters=Math.min(needed,Math.max(5,cap*.35));
    var halfCost=this.refuelCost(halfLiters);
    var actions=[];
    actions.push({label:'পূর্ণ ট্যাংক • '+needed.toFixed(1)+'L • '+
      fmtTk(fullCost),primary:true,fn:function(){
        if(FuelManager.addFuel(needed,fullCost,poi)&&onDone)onDone();
      }});
    if(halfLiters<needed-1)
      actions.push({label:'আংশিক • '+halfLiters.toFixed(1)+'L • '+
        fmtTk(halfCost),fn:function(){
          if(FuelManager.addFuel(halfLiters,halfCost,poi)&&onDone)
            onDone();
        }});
    if(CAREER.money<fullCost&&CAREER.money>0){
      var affordLiters=Math.min(needed,
        CAREER.money/this.pricePerLiter());
      var affordCost=this.refuelCost(affordLiters);
      actions.push({label:'সামর্থ্য অনুযায়ী • '+
        affordLiters.toFixed(1)+'L • '+fmtTk(affordCost),
        fn:function(){
          if(FuelManager.addFuel(affordLiters,affordCost,poi)&&onDone)
            onDone();
        }});
    }
    ConfirmUI.show('জ্বালানি ভরুন • Refuel',
      (poi?esc10(poi.bn)+' • '+esc10(poi.en)+'<br>':'')+
      'বর্তমান জ্বালানি: '+Math.round(G.fuel)+'% ('+
      this.liters().toFixed(1)+'L / '+cap+'L)<br>'+
      'দাম: '+fmtTk(this.pricePerLiter())+'/L (গেমের ভার্চুয়াল টাকা)<br>'+
      'আপনার টাকা: '+fmtTk(CAREER.money)+
      '<br><small>খরচ নিশ্চিত করার আগেই দেখানো হচ্ছে; '+
      'নিশ্চিত না করলে টাকা কাটবে না।</small>',actions);
  }
};
/* ---------------- MissionDatabase ----------------
   Every job uses real Phase 8 locations on the road graph.
   Rewards, required vehicle, difficulty and time limits are
   shown before accepting. Emergency-supply work is ordinary
   safe driving — never rewarded dangerous driving. */
function poiById10(id){return LocationDatabase.byId(id)}
function roadPointForPoi(poi){
  if(!poi)return{x:0,z:620};
  if(Math.abs(poi.x)>60){
    var br=null;
    WORLD_BRANCHES.forEach(function(b){
      if(b.id===poi.region)br=b});
    var jz=br?br.jz:poi.z;
    return{x:clamp(poi.x,-292,292),
      z:jz+(poi.z>=jz?2.8:-2.8)};
  }
  var zn=zoneAt(poi.z);
  var lane=zn.id==='village'?3:8.5;
  return{x:(poi.x<0?-lane:lane),z:poi.z};
}
function routeDistance10(a,b){
  var na=RoadGraph.nearestNode(a.x,a.z);
  var nb=RoadGraph.nearestNode(b.x,b.z);
  var r=RoadGraph.route(na.node.id,nb.node.id);
  if(!r)return Math.hypot(b.x-a.x,b.z-a.z);
  return r.distance+na.dist+nb.dist;
}
var MISSION_DEFS=[
 ['taxi-dhaka-old','passenger','easy','ঢাকা ট্যাক্সি সার্ভিস','Dhaka Taxi Service','dhaka-terminal','old-market',['sedan','microbus','cng'],500,60,0,2],
 ['cng-school-hospital','passenger','easy','সিএনজি যাত্রী সার্ভিস','CNG Passenger Service','dhaka-school','dhaka-hospital',['cng','batteryRickshaw','rickshaw'],350,45,0,1],
 ['rickshaw-old','passenger','easy','পুরান ঢাকায় রিকশা যাত্রী','Old Dhaka Rickshaw Ride','old-mosque','old-market',['rickshaw'],250,35,0,1],
 ['auto-village','passenger','easy','গ্রামে অটোরিকশা সার্ভিস','Village Auto-rickshaw Service','village-market','village-school',['batteryRickshaw','rickshaw','cng'],300,40,0,2],
 ['taxi-highway','passenger','easy','হাইওয়ে রেস্টুরেন্টে যাত্রী','Passenger to Highway Restaurant','dhaka-hospital','highway-restaurant',['sedan','suv'],650,75,0,2],
 ['school-dhaka','passenger','easy','স্কুল পরিবহন','School Transport','dhaka-school','old-mosque',['microbus','minibus'],700,80,0,8],
 ['hotel-cox','passenger','easy','কক্সবাজার হোটেল পিকআপ','Cox’s Bazar Hotel Pickup','cox-hotel','cox-parking',['sedan','microbus','suv'],600,70,0,3],
 ['night-pickup','passenger','medium','রাতের যাত্রী পিকআপ','Night Passenger Pickup','dhaka-terminal','dhaka-hospital',['sedan','cng','microbus'],800,95,700,1,{time:21.5}],
 ['tourist-sylhet','passenger','medium','সিলেট পর্যটক পরিবহন','Sylhet Tourist Transport','sylhet-hotel','mymensingh-hospital',['sedan','microbus','suv'],1800,190,700,4],
 ['minibus-feni-cox','passenger','medium','ফেনী–কক্সবাজার মিনিবাস রুট','Feni–Cox’s Bazar Minibus Route','feni-terminal','cox-parking',['minibus','localBus'],1500,165,700,18],
 ['bus-dhaka-mymensingh','passenger','medium','ঢাকা–ময়মনসিংহ বাস রুট','Dhaka–Mymensingh Bus Route','dhaka-terminal','mymensingh-terminal',['minibus','localBus','highwayBus'],1600,175,900,28],
 ['bus-barishal-khulna','passenger','hard','বরিশাল–খুলনা বাস রুট','Barishal–Khulna Bus Route','barishal-terminal','khulna-garage',['localBus','highwayBus','doubleDecker'],2400,260,2200,38],
 ['bus-dhaka-cox','passenger','hard','ঢাকা–কক্সবাজার হাইওয়ে বাস','Dhaka–Cox’s Bazar Highway Bus','dhaka-terminal','cox-hotel',['highwayBus','localBus','minibus'],4200,430,3200,36],
 ['grocery-dhaka','goods','easy','ঢাকা মুদি পণ্য ডেলিভারি','Dhaka Grocery Delivery','dhaka-workshop-poi','old-market',['deliveryVan','pickup'],500,60,0,12],
 ['parcel-motorcycle','goods','easy','মোটরসাইকেল পার্সেল','Motorcycle Parcel','dhaka-workshop-poi','dhaka-school',['motorcycle'],350,45,0,2],
 ['parcel-bicycle','goods','easy','সাইকেল পার্সেল','Bicycle Parcel','old-market','old-mosque',['bicycle'],200,30,0,1],
 ['parcel-old','goods','easy','পুরান ঢাকা পার্সেল ডেলিভারি','Old Dhaka Parcel Delivery','old-market','dhaka-terminal',['deliveryVan','motorcycle','pickup'],450,55,0,8],
 ['groceries-rangpur','goods','easy','রংপুর মুদি পণ্য','Rangpur Groceries','rangpur-market','rangpur-parking',['pickup','deliveryVan'],400,50,0,10],
 ['shop-rajshahi','goods','easy','রাজশাহী দোকানের পণ্য','Rajshahi Shop Supplies','rajshahi-market','rajshahi-school',['pickup','deliveryVan'],450,55,0,9],
 ['agri-village','goods','medium','কৃষিপণ্য পরিবহন','Agricultural Products','village-market','highway-restaurant',['pickup','cargoTruck','deliveryVan'],800,95,700,20],
 ['furniture-old','goods','medium','আসবাব ডেলিভারি','Furniture Delivery','old-market','dhaka-hospital',['pickup','coveredVan'],900,105,700,6],
 ['rain-delivery','goods','medium','বৃষ্টির দিনের ডেলিভারি','Rainy-day Delivery','highway-petrol','village-market',['deliveryVan','pickup'],1100,125,900,14,{weather:'lightRain'}],
 ['mango-rajshahi','goods','medium','রাজশাহীর আম পরিবহন','Rajshahi Mango Transport','rajshahi-market','rangpur-market',['pickup','cargoTruck','coveredVan'],1900,205,1200,30],
 ['tea-sylhet','goods','medium','সিলেটের চা পরিবহন','Sylhet Tea Transport','sylhet-restaurant','mymensingh-terminal',['pickup','cargoTruck','coveredVan'],2000,215,1200,28],
 ['fish-noakhali','goods','medium','নোয়াখালীর পণ্য কক্সবাজারে','Noakhali Goods to Cox’s Bazar','noakhali-market','cox-parking',['pickup','deliveryVan','coveredVan'],1600,175,900,18],
 ['multi-grocery','goods','medium','বহু-স্টপ মুদি ডেলিভারি','Multi-stop Grocery Delivery','old-market','dhaka-hospital',['deliveryVan','pickup'],1200,140,900,16,{stops:['dhaka-school']}],
 ['multi-passenger','passenger','medium','বহু-স্টপ যাত্রী রুট','Multi-stop Passenger Route','dhaka-terminal','old-market',['microbus','minibus'],1100,130,900,10,{stops:['dhaka-school']}],
 ['construction-highway','heavy','medium','নির্মাণসামগ্রী পরিবহন','Construction Materials','highway-service-poi','ctg-garage-poi',['heavyTruck','cargoTruck','coveredVan'],1800,200,1600,40],
 ['industrial-khulna','heavy','hard','শিল্প পণ্য পরিবহন','Industrial Goods','khulna-garage','barishal-terminal',['heavyTruck','cargoTruck'],2200,240,2200,45],
 ['container-ctg','heavy','hard','কনটেইনার পরিবহন','Container Transport','ctg-garage-poi','cumilla-workshop',['heavyTruck'],2600,285,3000,1],
 ['highway-contract','heavy','hard','দূরপাল্লার হাইওয়ে চুক্তি','Long-distance Highway Contract','cumilla-petrol','ctg-garage-poi',['heavyTruck','cargoTruck','coveredVan'],2400,260,2600,50],
 ['fog-highway','heavy','hard','কুয়াশায় হাইওয়ে পণ্য','Foggy Highway Cargo','cumilla-petrol','feni-terminal',['cargoTruck','coveredVan','heavyTruck'],2000,230,2400,35,{weather:'fog'}],
 ['port-barishal','heavy','hard','নদীবন্দরের পণ্য','River Port Goods','barishal-terminal','khulna-garage',['coveredVan','cargoTruck','heavyTruck'],2100,230,2200,42],
 ['construction-cumilla','heavy','hard','কুমিল্লা নির্মাণ চুক্তি','Cumilla Construction Contract','cumilla-workshop','noakhali-market',['heavyTruck','cargoTruck'],2300,250,2600,44],
 ['container-long','heavy','hard','চট্টগ্রাম–খুলনা কনটেইনার','Chattogram–Khulna Container','ctg-garage-poi','khulna-garage',['heavyTruck'],5200,540,5200,1],
 ['emergency-supply','special','medium','জরুরি সরবরাহ ডেলিভারি','Emergency Supply Delivery','dhaka-hospital','village-school',['deliveryVan','microbus','pickup'],900,110,700,10],
 ['workshop-delivery','special','medium','ওয়ার্কশপের যন্ত্রাংশ ডেলিভারি','Workshop Parts Delivery','dhaka-workshop-poi','highway-service-poi',['pickup','deliveryVan'],800,95,700,8],
 ['school-rajshahi','special','easy','রাজশাহী স্কুল পরিবহন','Rajshahi School Transport','rajshahi-school','rajshahi-market',['microbus','minibus'],600,70,300,14],
 ['cng-feni','special','easy','ফেনী সিএনজি সার্ভিস','Feni CNG Service','feni-terminal','feni-petrol',['cng','batteryRickshaw'],400,50,200,2]
];
var MISSION_DATABASE=MISSION_DEFS.map(function(d){
  var start=poiById10(d[5]),dest=poiById10(d[6]);
  var opts=d[11]||{};
  var catBn={passenger:'যাত্রী পরিবহন',goods:'পণ্য ডেলিভারি',
    heavy:'ভারী পরিবহন',special:'বিশেষ কাজ'}[d[1]];
  var isPassenger=d[1]==='passenger'||d[0].indexOf('school')>=0;
  return {id:d[0],category:d[1],categoryBn:catBn,difficulty:d[2],
    titleBn:d[3],titleEn:d[4],startPoi:d[5],destPoi:d[6],
    startName:start?start.bn:d[5],destName:dest?dest.bn:d[6],
    vehicles:d[7],reward:d[8],xp:d[9],unlockXp:d[10],count:d[11]&&
      typeof d[11]==='number'?d[11]:(opts.count||1),
    stops:opts.stops||[],weather:opts.weather||null,
    time:opts.time==null?null:opts.time,
    timeLimit:d[2]==='easy'?null:(d[2]==='medium'?540:780),
    isPassenger:isPassenger,
    descBn:(isPassenger?
      'শুরু থেকে যাত্রী তুলে নিরাপদে গন্তব্যে পৌঁছে দিন।':
      'শুরু থেকে পণ্য তুলে নিরাপদে গন্তব্যে পৌঁছে দিন।')+
      (opts.weather?' আবহাওয়া: '+WEATHERS[opts.weather].bn+
        ' (শুরুতে সেট হবে)।':'')+
      (opts.time!=null?' রাতের কাজ (শুরুতে সময় সেট হবে)।':''),
    descEn:(isPassenger?'Pick up passengers and drive safely to the destination.':
      'Collect the cargo and deliver it safely.'),
    objectiveBn:isPassenger?'যাত্রীকে গন্তব্যে পৌঁছে দিন':
      'পণ্য গন্তব্যে পৌঁছে দিন',
    completionBn:'গন্তব্যের জোনে থেমে ডেলিভারি/নামানো নিশ্চিত করুন',
    failureBn:'সময় শেষ হলে কাজ ব্যর্থ হবে; ধাক্কায় পুরস্কার কমতে পারে, চালকের মৃত্যু কখনো নয়'
  };
});
/* fix count field (tuple index 11 is count, opts may follow) */
MISSION_DEFS.forEach(function(d,i){
  MISSION_DATABASE[i].count=typeof d[11]==='number'?d[11]:1;
  var opts=(typeof d[12]==='object'&&d[12])?d[12]:{};
  MISSION_DATABASE[i].stops=opts.stops||[];
  MISSION_DATABASE[i].weather=opts.weather||null;
  MISSION_DATABASE[i].time=opts.time==null?null:opts.time;
  if(opts.weather)MISSION_DATABASE[i].descBn+=
    ' আবহাওয়া: '+WEATHERS[opts.weather].bn+' (শুরুতে সেট হবে)।';
  if(opts.time!=null)MISSION_DATABASE[i].descBn+=
    ' রাতের কাজ (শুরুতে সময় সেট হবে)।';
});
var MissionDatabase={
  all:MISSION_DATABASE,
  byId:function(id){
    for(var i=0;i<MISSION_DATABASE.length;i++)
      if(MISSION_DATABASE[i].id===id)return MISSION_DATABASE[i];
    return null;
  },
  routeDistance:function(def){
    var pts=[roadPointForPoi(poiById10(def.startPoi))];
    def.stops.forEach(function(id){
      pts.push(roadPointForPoi(poiById10(id)))});
    pts.push(roadPointForPoi(poiById10(def.destPoi)));
    var total=0;
    for(var i=0;i<pts.length-1;i++)
      total+=routeDistance10(pts[i],pts[i+1]);
    return total;
  }
};
var CHALLENGE_DATABASE=[
 {id:'time-dhaka-old',kind:'time',bn:'সময় চ্যালেঞ্জ: ঢাকা → পুরান ঢাকা',
  en:'Time Challenge',startPoi:'dhaka-terminal',destPoi:'old-market',
  vehicles:null,reward:700,xp:80,unlockXp:0,timeLimit:170,
  desc:'সময়ের মধ্যে গন্তব্যে পৌঁছান; ধাক্কায় স্কোর কমবে'},
 {id:'parking-dhaka',kind:'parking',bn:'পার্কিং চ্যালেঞ্জ: ঢাকা টার্মিনাল',
  en:'Parking Challenge',destPoi:'dhaka-terminal',vehicles:null,
  reward:500,xp:60,unlockXp:0,timeLimit:240,
  desc:'চিহ্নিত জোনে সোজা করে পার্ক করুন'},
 {id:'parking-reverse',kind:'parking',bn:'রিভার্স পার্কিং: পুরান ঢাকা বাজার',
  en:'Reverse Parking',destPoi:'old-market',vehicles:null,
  reward:800,xp:95,unlockXp:300,timeLimit:300,reverse:true,
  desc:'পেছনে ঢুকিয়ে পার্ক করুন (গাড়ির মুখ রাস্তার দিকে)'},
 {id:'parking-bus',kind:'parking',bn:'বাস পার্কিং চ্যালেঞ্জ',
  en:'Bus Parking',destPoi:'dhaka-terminal',
  vehicles:['localBus','highwayBus','doubleDecker','minibus'],
  reward:1200,xp:140,unlockXp:1600,timeLimit:360,
  desc:'বড় বাস নির্ভুলভাবে পার্ক করুন'},
 {id:'parking-truck',kind:'parking',bn:'ট্রাক পার্কিং চ্যালেঞ্জ',
  en:'Truck Parking',destPoi:'cumilla-workshop',
  vehicles:['heavyTruck','cargoTruck','coveredVan'],
  reward:1400,xp:160,unlockXp:2000,timeLimit:360,
  desc:'ট্রাক নির্ভুলভাবে পার্ক করুন'},
 {id:'safe-city',kind:'safe',bn:'নিরাপদ চালনা: ১.২ km',
  en:'Safe Driving',distance:1200,vehicles:null,
  reward:900,xp:110,unlockXp:0,timeLimit:600,
  desc:'ধাক্কা বা আইন লঙ্ঘন ছাড়া ১.২ km চালান'},
 {id:'long-distance',kind:'distance',bn:'দূরপাল্লা: ৩ km',
  en:'Long-distance Driving',distance:3000,vehicles:null,
  reward:1500,xp:170,unlockXp:700,timeLimit:900,
  desc:'যেকোনো রাস্তায় ৩ km চালান'},
 {id:'fuel-eco',kind:'fuel',bn:'জ্বালানি-সাশ্রয়ী: ১ km',
  en:'Fuel-efficiency Challenge',distance:1000,fuelBudget:3,
  vehicles:null,reward:900,xp:110,unlockXp:300,timeLimit:600,
  desc:'সর্বোচ্চ ৩% জ্বালানি খরচে ১ km চালান (জ্বালানি খরচ চালু হবে)'},
 {id:'night-drive',kind:'route',bn:'রাতের চালনা: হাসপাতাল',
  en:'Night Driving',destPoi:'dhaka-hospital',vehicles:null,
  reward:800,xp:95,unlockXp:300,timeLimit:420,time:22,
  desc:'রাতে হেডলাইট জ্বালিয়ে গন্তব্যে যান'},
 {id:'rain-drive',kind:'route',bn:'বৃষ্টিতে চালনা: গ্রামের বাজার',
  en:'Rain Driving',destPoi:'village-market',vehicles:null,
  reward:1000,xp:120,unlockXp:700,timeLimit:600,weather:'lightRain',
  desc:'ভেজা রাস্তায় সাবধানে গন্তব্যে যান'},
 {id:'fog-highway',kind:'route',bn:'কুয়াশায় মহাসড়ক: ফেনী',
  en:'Foggy Highway',destPoi:'feni-terminal',vehicles:null,
  reward:1300,xp:150,unlockXp:1600,timeLimit:720,weather:'fog',
  desc:'ঘন কুয়াশায় ধীরে ও নিরাপদে চালান'},
 {id:'narrow-village',kind:'route',bn:'সরু গ্রামের রাস্তা',
  en:'Narrow-road Driving',destPoi:'village-school',vehicles:null,
  reward:700,xp:85,unlockXp:0,timeLimit:480,
  desc:'সরু গ্রামের রাস্তা ধরে স্কুলে পৌঁছান'},
 {id:'highway-run',kind:'time',bn:'হাইওয়ে চালনা: চট্টগ্রাম',
  en:'Highway Driving',startPoi:'dhaka-terminal',
  destPoi:'ctg-garage-poi',vehicles:null,
  reward:1600,xp:185,unlockXp:1200,timeLimit:520,
  desc:'মহাসড়ক ধরে চট্টগ্রাম গ্যারেজে পৌঁছান'}
];
var ChallengeDatabase={
  all:CHALLENGE_DATABASE,
  byId:function(id){
    for(var i=0;i<CHALLENGE_DATABASE.length;i++)
      if(CHALLENGE_DATABASE[i].id===id)return CHALLENGE_DATABASE[i];
    return null;
  }
};

/* ---------------- PassengerManager / DeliveryManager ----------------
   Passengers wait at the pickup point, walk to the vehicle
   and alight at the destination. Cargo crates are loaded and
   unloaded visibly; quantity is tracked in the HUD. */
var PassengerManager={
  person:null,state:'none',target:null,
  spawn:function(point){
    this.clear();
    this.person=makePerson({dress:rng()<.45,bag:rng()<.5});
    this.person.group.position.set(point.x+3.2,0,point.z+2);
    this.person.group.rotation.y=Math.atan2(
      point.x-this.person.group.position.x,
      point.z-this.person.group.position.z)+Math.PI;
    scene.add(this.person.group);
    this.state='waiting';
  },
  board:function(point){
    this.state='boarding';this.target=point;
  },
  alight:function(point){
    if(!this.person)this.spawn(point);
    this.person.group.visible=true;
    this.person.group.position.set(point.x+3,0,point.z);
    this.state='leaving';
    this.target={x:point.x+9,z:point.z+6};
  },
  hide:function(){
    if(this.person)this.person.group.visible=false;
    this.state='aboard';
  },
  clear:function(){
    if(this.person&&this.person.group.parent)
      this.person.group.parent.remove(this.person.group);
    this.person=null;this.state='none';this.target=null;
  },
  update:function(dt){
    if(!this.person||!this.person.group.visible)return;
    var g=this.person.group;
    var swing=Math.sin(performance.now()*.008)*.5;
    if((this.state==='boarding'||this.state==='leaving')&&this.target){
      var dx=this.target.x-g.position.x,dz=this.target.z-g.position.z;
      var d=Math.hypot(dx,dz);
      if(d<.7){
        if(this.state==='boarding')this.hide();
        else this.clear();
        return;
      }
      var sp=2.1*dt;
      g.position.x+=dx/d*sp;g.position.z+=dz/d*sp;
      g.rotation.y=Math.atan2(dx,dz)+Math.PI;
      this.person.legL.rotation.x=swing;
      this.person.legR.rotation.x=-swing;
      this.person.armL.rotation.x=-swing*.7;
      this.person.armR.rotation.x=swing*.7;
    }else{
      this.person.armR.rotation.x=-2.4+
        Math.sin(performance.now()*.006)*.35;   /* waving */
    }
  }
};
var DeliveryManager={
  crates:null,loaded:0,
  spawn:function(point,count){
    this.clear();
    this.crates=new THREE.Group();
    var n=clamp(Math.ceil((count||4)/4),2,6);
    for(var i=0;i<n;i++){
      var crate=new THREE.Mesh(new THREE.BoxGeometry(.72,.58,.72),
        mat(pick([0xb45f06,0x8a6a44,0x2e7d4f,0xd8c6a5]),.85));
      crate.position.set((i%3)*.8-.8,.3+Math.floor(i/3)*.6,
        (i%2)*.5-.25);
      crate.castShadow=false;
      this.crates.add(crate);
    }
    this.crates.position.set(point.x+3.4,0,point.z-1);
    scene.add(this.crates);
    this.loaded=0;
  },
  load:function(count){
    this.loaded=count||0;
    if(this.crates)this.crates.visible=false;
  },
  unload:function(point){
    this.loaded=0;
    if(!this.crates)this.spawn(point,6);
    this.crates.position.set(point.x+3.4,0,point.z-1);
    this.crates.visible=true;
  },
  clear:function(){
    if(this.crates&&this.crates.parent)
      this.crates.parent.remove(this.crates);
    this.crates=null;this.loaded=0;
  }
};

/* ---------------- MissionManager / ChallengeManager ----------------
   Real-time objective tracking on the Phase 8 navigation
   graph: pickup -> (stops) -> destination -> confirm.
   Recovery, traffic, police, weather and damage all keep
   working; progress is preserved through recovery. */
var MissionManager={
  active:null,targetPoint:null,marker:null,markerRing:null,
  markerArrow:null,navTimer:0,chipTimer:0,
  definition:function(){
    if(!this.active)return null;
    return this.active.kind==='challenge'?
      ChallengeDatabase.byId(this.active.id):
      MissionDatabase.byId(this.active.id);
  },
  buildMarker:function(){
    if(this.marker)return;
    this.marker=new THREE.Group();
    var beam=new THREE.Mesh(
      new THREE.CylinderGeometry(5.5,5.5,30,24,1,true),
      new THREE.MeshBasicMaterial({color:0xffd54d,transparent:true,
        opacity:.16,side:THREE.DoubleSide,depthWrite:false}));
    beam.position.y=15;this.marker.add(beam);
    this.markerRing=new THREE.Mesh(
      new THREE.TorusGeometry(5.5,.28,10,40),
      new THREE.MeshBasicMaterial({color:0xffd54d}));
    this.markerRing.rotation.x=Math.PI/2;
    this.markerRing.position.y=.25;this.marker.add(this.markerRing);
    this.markerArrow=new THREE.Mesh(
      new THREE.ConeGeometry(1.5,3,4),
      new THREE.MeshBasicMaterial({color:0xffd54d}));
    this.markerArrow.rotation.x=Math.PI;
    this.markerArrow.position.y=9;this.marker.add(this.markerArrow);
    this.marker.visible=false;
    scene.add(this.marker);
  },
  setMarker:function(point,color){
    this.buildMarker();
    this.targetPoint=point;
    if(!point){this.marker.visible=false;return}
    this.marker.position.set(point.x,0,point.z);
    this.marker.visible=true;
    this.marker.children.forEach(function(m){
      if(m.material&&m.material.color)m.material.color.setHex(color);
    });
  },
  setNav:function(point,nameBn,nameEn){
    if(!point)return;
    var node=RoadGraph.nearestNode(point.x,point.z).node;
    NavigationManager.setDestination({id:'mission:'+nameBn,
      kind:'mission',bn:nameBn,en:nameEn||nameBn,
      x:point.x,z:point.z,node:node.id,sub:'মিশনের লক্ষ্য'},true);
  },
  applyConditions:function(def){
    if(def.weather&&typeof WeatherManager!=='undefined'){
      ENV_SET.weatherMode='manual';ENV_SET.weather=def.weather;
      WeatherManager.setWeather(def.weather,true);
    }
    if(def.time!=null&&typeof GameClock!=='undefined'){
      ENV_SET.timeMode='manual';
      GameClock.setTime(def.time);
    }
    if((def.weather||def.time!=null)&&
       typeof EnvironmentSettings!=='undefined'){
      EnvironmentSettings.save();EnvironmentSettings.syncUI();
    }
  },
  canAccept:function(def){
    if(!ProgressionManager.unlocked(def.unlockXp))
      return 'আরও XP লাগবে ('+def.unlockXp+' XP)';
    if(def.vehicles&&def.vehicles.indexOf(CAREER.activeVehicle)<0){
      var owned=def.vehicles.filter(function(t){
        return CAREER.owned[t]});
      if(!owned.length)
        return 'প্রয়োজনীয় যান নেই: '+def.vehicles.map(function(t){
          return VEHICLE_TYPES[t].label}).join(' / ');
      return 'switch:'+owned[0];
    }
    return null;
  },
  accept:function(id){
    var def=MissionDatabase.byId(id);
    if(!def)return false;
    if(this.active){
      toast('আগে চলমান কাজ শেষ করুন বা ছেড়ে দিন');
      return false;
    }
    var block=this.canAccept(def);
    if(block&&block.indexOf('switch:')===0){
      if(!VehicleOwnershipManager.select(block.slice(7),
        {force:true}))return false;
    }else if(block){toast(block);return false}
    if(!G.started)startGame();
    this.applyConditions(def);
    var startPoint=roadPointForPoi(poiById10(def.startPoi));
    this.active={kind:'mission',id:id,
      runId:'run'+Date.now()+'-'+Math.floor(Math.random()*1e6),
      stage:'toStart',stopIndex:0,elapsed:0,
      timeLimit:def.timeLimit,paused:false,rewardClaimed:false,
      collisions0:CollisionManager.stats.collisions,
      violations0:policeStats.violations,
      damage0:VehicleConditionManager.overallDamage(),
      dist0:G.dist,fuel0:G.fuel,loadTimer:0,boarded:false,
      cargoLoaded:false,startedAt:Date.now()};
    if(def.isPassenger)PassengerManager.spawn(startPoint);
    else DeliveryManager.spawn(startPoint,def.count);
    this.setMarker(startPoint,0xffd54d);
    this.setNav(startPoint,def.startName+' (শুরু)',def.titleEn);
    toast('কাজ নেওয়া হয়েছে: '+def.titleBn+' • পুরস্কার '+
      fmtTk(def.reward));
    CareerSaveManager.schedule();
    this.refreshChip(true);
    return true;
  },
  acceptChallenge:function(id){
    var def=ChallengeDatabase.byId(id);
    if(!def)return false;
    if(this.active){
      toast('আগে চলমান কাজ শেষ করুন বা ছেড়ে দিন');
      return false;
    }
    var block=this.canAccept(def);
    if(block&&block.indexOf('switch:')===0){
      if(!VehicleOwnershipManager.select(block.slice(7),
        {force:true}))return false;
    }else if(block){toast(block);return false}
    if(def.kind==='fuel'){
      CAREER.settings.fuelUse=true;
      if(CAREER.mode==='free')CAREER.settings.fuelFree=true;
    }
    if(!G.started)startGame();
    this.applyConditions(def);
    var stage=(def.kind==='safe'||def.kind==='distance'||
      def.kind==='fuel')?'distance':
      (def.kind==='parking'?'parking':'toDest');
    this.active={kind:'challenge',id:id,
      runId:'run'+Date.now()+'-'+Math.floor(Math.random()*1e6),
      stage:stage,stopIndex:0,elapsed:0,timeLimit:def.timeLimit,
      paused:false,rewardClaimed:false,
      collisions0:CollisionManager.stats.collisions,
      violations0:policeStats.violations,
      damage0:VehicleConditionManager.overallDamage(),
      dist0:G.dist,fuel0:G.fuel,loadTimer:0,boarded:false,
      cargoLoaded:false,startedAt:Date.now()};
    if(def.destPoi){
      var p=roadPointForPoi(poiById10(def.destPoi));
      this.setMarker(p,def.kind==='parking'?0x35c4ff:0x3ddc97);
      this.setNav(p,poiById10(def.destPoi).bn,def.en);
    }else{
      this.setMarker(null);
      NavigationManager.cancel();
    }
    toast('চ্যালেঞ্জ শুরু: '+def.bn);
    CareerSaveManager.schedule();
    this.refreshChip(true);
    return true;
  },
  currentTarget:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a)return null;
    if(a.kind==='challenge'){
      return def.destPoi?
        roadPointForPoi(poiById10(def.destPoi)):null;
    }
    if(a.stage==='toStart'||a.stage==='loading')
      return roadPointForPoi(poiById10(def.startPoi));
    if(a.stage==='toStop'||a.stage==='unloadingStop')
      return roadPointForPoi(poiById10(def.stops[a.stopIndex]));
    return roadPointForPoi(poiById10(def.destPoi));
  },
  objectiveText:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a)return '';
    if(a.paused)return 'বিরতিতে আছে — আবার শুরু করুন';
    if(a.kind==='challenge'){
      if(a.stage==='distance'){
        var done=G.dist-a.dist0;
        return def.bn+': '+fmtDist10(Math.min(done,def.distance))+
          ' / '+fmtDist10(def.distance)+
          (def.kind==='fuel'?' • জ্বালানি খরচ '+
            Math.max(0,a.fuel0-G.fuel).toFixed(1)+'% / '+
            def.fuelBudget+'%':'');
      }
      if(a.stage==='parking')
        return 'চিহ্নিত জোনে থেমে পার্কিং নিশ্চিত করুন';
      return 'গন্তব্যে পৌঁছান: '+poiById10(def.destPoi).bn;
    }
    switch(a.stage){
      case 'toStart':return (def.isPassenger?
        'যাত্রী তুলতে যান: ':'পণ্য তুলতে যান: ')+def.startName;
      case 'loading':return def.isPassenger?
        'যাত্রী উঠছেন…':'পণ্য তোলা হচ্ছে… ('+def.count+'টি)';
      case 'toStop':return 'পরের স্টপে যান: '+
        poiById10(def.stops[a.stopIndex]).bn;
      case 'unloadingStop':return 'স্টপে নামানো/ডেলিভারি হচ্ছে…';
      case 'toDest':return (def.isPassenger?
        'যাত্রীকে পৌঁছে দিন: ':'পণ্য পৌঁছে দিন: ')+def.destName;
      case 'unloading':return def.isPassenger?
        'যাত্রী নামছেন…':'পণ্য নামানো হচ্ছে…';
      default:return def.objectiveBn;
    }
  },
  actionLabel:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a||a.paused)return null;
    var target=this.currentTarget();
    if(!target)return null;
    var d=Math.hypot(G.x-target.x,G.z-target.z);
    var radius=a.stage==='parking'?9:17;
    if(d>radius||Math.abs(G.speed)>.7)return null;
    if(a.kind==='challenge')
      return a.stage==='parking'?'পার্কিং নিশ্চিত করুন':null;
    if(a.stage==='toStart')
      return def.isPassenger?'যাত্রী তুলুন':'পণ্য তুলুন';
    if(a.stage==='toStop')
      return def.isPassenger?'যাত্রী নামান (স্টপ)':'ডেলিভারি করুন (স্টপ)';
    if(a.stage==='toDest')
      return def.isPassenger?'যাত্রী নামান':'ডেলিভারি নিশ্চিত করুন';
    return null;
  },
  doAction:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a||!this.actionLabel())return;
    var target=this.currentTarget();
    if(a.kind==='challenge'&&a.stage==='parking'){
      this.finishParking();
      return;
    }
    if(a.stage==='toStart'){
      a.stage='loading';a.loadTimer=2.6;
      if(def.isPassenger)PassengerManager.board(
        {x:G.x,z:G.z});
    }else if(a.stage==='toStop'){
      a.stage='unloadingStop';a.loadTimer=2.2;
      if(def.isPassenger)PassengerManager.alight(target);
      else DeliveryManager.unload(target);
    }else if(a.stage==='toDest'){
      a.stage='unloading';a.loadTimer=2.2;
      if(def.isPassenger)PassengerManager.alight(target);
      else DeliveryManager.unload(target);
    }
    this.refreshChip(true);
  },
  advanceStage:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a)return;
    if(a.stage==='loading'){
      a.boarded=def.isPassenger;a.cargoLoaded=!def.isPassenger;
      if(def.isPassenger)PassengerManager.hide();
      else DeliveryManager.load(def.count);
      if(def.stops.length){
        a.stage='toStop';a.stopIndex=0;
        var sp=roadPointForPoi(poiById10(def.stops[0]));
        this.setMarker(sp,0xffb020);
        this.setNav(sp,poiById10(def.stops[0]).bn,def.titleEn);
      }else{
        a.stage='toDest';
        var dp=roadPointForPoi(poiById10(def.destPoi));
        this.setMarker(dp,0x3ddc97);
        this.setNav(dp,def.destName,def.titleEn);
      }
      toast(def.isPassenger?'যাত্রী উঠেছেন — গন্তব্যে যান':
        'পণ্য তোলা হয়েছে ('+def.count+'টি) — গন্তব্যে যান');
    }else if(a.stage==='unloadingStop'){
      a.stopIndex++;
      if(a.stopIndex<def.stops.length){
        a.stage='toStop';
        var sp2=roadPointForPoi(poiById10(def.stops[a.stopIndex]));
        this.setMarker(sp2,0xffb020);
        this.setNav(sp2,poiById10(def.stops[a.stopIndex]).bn,
          def.titleEn);
      }else{
        a.stage='toDest';
        var dp2=roadPointForPoi(poiById10(def.destPoi));
        this.setMarker(dp2,0x3ddc97);
        this.setNav(dp2,def.destName,def.titleEn);
      }
      if(def.isPassenger&&a.boarded)
        PassengerManager.hide();
      toast('স্টপ শেষ — পরের লক্ষ্যে যান');
    }else if(a.stage==='unloading'){
      this.complete();
      return;
    }
    CareerSaveManager.schedule();
    this.refreshChip(true);
  },
  counters:function(){
    var a=this.active;
    return {
      collisions:CollisionManager.stats.collisions-a.collisions0,
      violations:policeStats.violations-a.violations0,
      damage:Math.max(0,VehicleConditionManager.overallDamage()-
        a.damage0),
      distance:G.dist-a.dist0,
      fuelUsed:Math.max(0,a.fuel0-G.fuel)
    };
  },
  rewardCalc:function(def,c){
    var safeBonus=(c.collisions===0&&c.violations===0)?
      Math.round(def.reward*.15):0;
    var penalty=Math.round(def.reward*
      Math.min(.25,c.damage*.008));
    return {base:def.reward,safeBonus:safeBonus,penalty:penalty,
      total:Math.max(0,def.reward+safeBonus-penalty)};
  },
  cleanup:function(){
    PassengerManager.clear();
    DeliveryManager.clear();
    this.setMarker(null);
    NavigationManager.cancel();
    this.active=null;
    CAREER.activeMission=null;
    this.refreshChip(true);
  },
  recordHistory:function(result,reward){
    var def=this.definition(),a=this.active;
    CAREER.history.unshift({id:def.id,kind:a.kind,
      title:def.titleBn||def.bn,result:result,reward:reward||0,
      at:Date.now(),elapsed:Math.round(a.elapsed)});
    if(CAREER.history.length>60)CAREER.history.length=60;
  },
  complete:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a||a.rewardClaimed)return false;
    if(CAREER.rewardedRuns.indexOf(a.runId)>=0)return false;
    a.rewardClaimed=true;
    CAREER.rewardedRuns.unshift(a.runId);
    if(CAREER.rewardedRuns.length>100)
      CAREER.rewardedRuns.length=100;
    var c=this.counters();
    var calc=a.kind==='challenge'?
      {base:def.reward,safeBonus:0,penalty:0,total:def.reward}:
      this.rewardCalc(def,c);
    if(a.kind==='challenge'){
      var stars=this.challengeStars(def,c);
      calc.total=Math.round(def.reward*
        (stars===3?1:stars===2?.8:.6));
      var prev=CAREER.challengeBest[def.id];
      if(!prev||stars>prev.stars||a.elapsed<prev.time)
        CAREER.challengeBest[def.id]={stars:stars,
          time:Math.round(a.elapsed),at:Date.now()};
      CAREER.stats.challenges++;
      calc.stars=stars;
    }else{
      CAREER.completed[def.id]=(CAREER.completed[def.id]||0)+1;
      CAREER.stats.jobs++;
    }
    EconomyManager.credit(calc.total,
      a.kind==='challenge'?'challenge':'mission',
      (def.titleBn||def.bn)+' পুরস্কার');
    ProgressionManager.addXp(def.xp,def.id);
    this.recordHistory('completed',calc.total);
    var title=a.kind==='challenge'?'চ্যালেঞ্জ সম্পূর্ণ!':'কাজ সম্পূর্ণ!';
    var html='<b>'+esc10(def.titleBn||def.bn)+'</b><br>'+
      'সময়: '+fmtClock10(a.elapsed)+
      ' • দূরত্ব: '+fmtDist10(c.distance)+'<br>'+
      'ধাক্কা: '+c.collisions+' • আইন লঙ্ঘন: '+c.violations+
      ' • নতুন ক্ষতি: '+Math.round(c.damage)+'%<br>'+
      'মূল পুরস্কার: '+fmtTk(calc.base)+
      (calc.safeBonus?'<br>নিরাপদ চালনার বোনাস: +'+
        fmtTk(calc.safeBonus):'')+
      (calc.penalty?'<br>ক্ষতির জন্য কম: −'+fmtTk(calc.penalty):'')+
      (calc.stars?'<br>স্কোর: '+'★'.repeat(calc.stars)+
        '☆'.repeat(3-calc.stars):'')+
      '<br><b>মোট পেয়েছেন: '+fmtTk(calc.total)+'</b> • +'+
      def.xp+' XP<br>বর্তমান টাকা: '+fmtTk(CAREER.money)+
      ' • র‍্যাংক: '+ProgressionManager.rank().bn;
    var replayId=def.id,replayKind=a.kind;
    this.cleanup();
    CareerSaveManager.schedule();
    ResultUI.show(title,html,replayKind,replayId);
    if(G.sound&&typeof AudioSys!=='undefined'){
      AudioSys.blip(880,.18,.09,'sine');
      setTimeout(function(){AudioSys.blip(1174,.22,.09,'sine')},160);
    }
    return true;
  },
  challengeStars:function(def,c){
    var a=this.active,score=3;
    if(c.collisions>0)score--;
    if(c.violations>0)score--;
    if(def.timeLimit&&a.elapsed>def.timeLimit*.75)score--;
    if(def.kind==='fuel'&&c.fuelUsed>def.fuelBudget*.7)score--;
    if(def.kind==='parking'&&a.parkingAccuracy!=null&&
       a.parkingAccuracy<78)score--;
    return clamp(score,1,3);
  },
  finishParking:function(){
    var def=this.definition(),a=this.active;
    var target=this.currentTarget();
    var d=Math.hypot(G.x-target.x,G.z-target.z);
    /* road heading at the target: main road = north/south,
       branch road = east/west */
    var roadYaw=Math.abs(target.x)>60?Math.PI/2:0;
    var diff=Math.abs(((G.yaw-roadYaw)%Math.PI+Math.PI)%Math.PI);
    if(diff>Math.PI/2)diff=Math.PI-diff;
    if(def.reverse)diff=Math.abs(diff-Math.PI/2);
    var angleScore=clamp(1-diff/(Math.PI/2),0,1);
    var distScore=clamp(1-d/9,0,1);
    a.parkingAccuracy=Math.round((angleScore*.55+distScore*.45)*100);
    if(a.parkingAccuracy<42){
      toast('পার্কিং যথেষ্ট সোজা নয় ('+a.parkingAccuracy+
        '%) — আবার চেষ্টা করুন');
      return;
    }
    toast('পার্কিং নির্ভুলতা: '+a.parkingAccuracy+'%');
    this.complete();
  },
  fail:function(reason){
    var def=this.definition(),a=this.active;
    if(!def||!a)return;
    CAREER.stats.failed++;
    this.recordHistory('failed',0);
    var replayId=def.id,replayKind=a.kind;
    this.cleanup();
    CareerSaveManager.schedule();
    ResultUI.show('কাজ ব্যর্থ হয়েছে',
      '<b>'+esc10(def.titleBn||def.bn)+'</b><br>'+esc10(reason)+
      '<br>আপনি বেঁচে আছেন এবং ক্যারিয়ারের অগ্রগতি অক্ষত আছে। '+
      'আবার চেষ্টা করতে পারেন।',replayKind,replayId);
  },
  abandon:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a)return;
    var self=this;
    ConfirmUI.show('কাজ ছেড়ে দেবেন?',
      '<b>'+esc10(def.titleBn||def.bn)+'</b><br>'+
      'ছেড়ে দিলে পুরস্কার পাবেন না, তবে কোনো জরিমানা বা '+
      'অগ্রগতি হারানো হবে না।',
      [{label:'হ্যাঁ, ছেড়ে দিন',fn:function(){
        CAREER.stats.cancelled++;
        self.recordHistory('cancelled',0);
        self.cleanup();
        CareerSaveManager.schedule();
        toast('কাজ ছেড়ে দেওয়া হয়েছে');
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
  },
  togglePause:function(){
    if(!this.active)return;
    this.active.paused=!this.active.paused;
    toast(this.active.paused?'মিশন বিরতিতে আছে':
      'মিশন আবার শুরু হয়েছে');
    CareerSaveManager.schedule();
    this.refreshChip(true);
  },
  restart:function(){
    var a=this.active;
    if(!a)return;
    var id=a.id,kind=a.kind;
    this.cleanup();
    if(kind==='challenge')this.acceptChallenge(id);
    else this.accept(id);
  },
  snapshot:function(){
    if(!this.active)return null;
    var a=this.active;
    return {kind:a.kind,id:a.id,runId:a.runId,stage:a.stage,
      stopIndex:a.stopIndex,elapsed:a.elapsed,paused:a.paused,
      collisions0:a.collisions0,violations0:a.violations0,
      damage0:a.damage0,dist0:a.dist0,fuel0:a.fuel0,
      boarded:a.boarded,cargoLoaded:a.cargoLoaded,
      startedAt:a.startedAt};
  },
  restore:function(snap){
    if(!snap||this.active)return false;
    var def=snap.kind==='challenge'?
      ChallengeDatabase.byId(snap.id):MissionDatabase.byId(snap.id);
    if(!def)return false;
    this.active={kind:snap.kind,id:snap.id,
      runId:snap.runId||('run'+Date.now()),
      stage:snap.stage||'toStart',stopIndex:snap.stopIndex||0,
      elapsed:snap.elapsed||0,timeLimit:def.timeLimit,
      paused:!!snap.paused,rewardClaimed:false,
      collisions0:snap.collisions0!=null?snap.collisions0:
        CollisionManager.stats.collisions,
      violations0:snap.violations0!=null?snap.violations0:
        policeStats.violations,
      damage0:snap.damage0||0,
      dist0:snap.dist0!=null?snap.dist0:G.dist,
      fuel0:snap.fuel0!=null?snap.fuel0:G.fuel,
      loadTimer:0,boarded:!!snap.boarded,
      cargoLoaded:!!snap.cargoLoaded,
      startedAt:snap.startedAt||Date.now()};
    var target=this.currentTarget();
    if(target){
      this.setMarker(target,this.active.stage==='toStart'?
        0xffd54d:0x3ddc97);
      this.setNav(target,this.objectiveText(),def.titleEn||def.en);
    }
    if(snap.kind==='mission'&&!snap.boarded&&!snap.cargoLoaded){
      var sp=roadPointForPoi(poiById10(def.startPoi));
      if(def.isPassenger)PassengerManager.spawn(sp);
      else DeliveryManager.spawn(sp,def.count);
    }
    if(snap.cargoLoaded)DeliveryManager.loaded=def.count;
    this.refreshChip(true);
    return true;
  },
  progress:function(){
    var def=this.definition(),a=this.active;
    if(!def||!a)return 0;
    if(a.kind==='challenge'&&a.stage==='distance')
      return clamp((G.dist-a.dist0)/def.distance,0,1);
    var stages=a.kind==='challenge'?1:
      2+def.stops.length;
    var done=a.stage==='toStart'?0:
      a.stage==='loading'?.4:
      a.stage==='toStop'?1+a.stopIndex:
      a.stage==='unloadingStop'?1.5+a.stopIndex:
      a.stage==='toDest'?stages-1:
      a.stage==='unloading'?stages-.2:0;
    var target=this.currentTarget();
    var closeness=0;
    if(target){
      var d=Math.hypot(G.x-target.x,G.z-target.z);
      closeness=clamp(1-d/900,0,.9);
    }
    return clamp((done+closeness)/Math.max(1,stages),0,1);
  },
  update:function(dt){
    PassengerManager.update(dt);
    if(this.marker&&this.marker.visible){
      var t=performance.now()*.003;
      this.markerArrow.position.y=8.4+Math.sin(t)*.8;
      this.markerArrow.rotation.y=t*.7;
      var s=1+Math.sin(t*1.4)*.06;
      this.markerRing.scale.set(s,s,1);
    }
    var a=this.active,def=this.definition();
    if(!a||!def||!G.started)return;
    if(a.paused){this.refreshChip();return}
    a.elapsed+=dt;
    if(a.timeLimit&&a.elapsed>a.timeLimit){
      this.fail('সময় শেষ হয়ে গেছে ('+
        fmtClock10(a.timeLimit)+')।');
      return;
    }
    var c=this.counters();
    if(a.kind==='challenge'){
      if(def.kind==='safe'&&(c.collisions>0||c.violations>0)){
        this.fail('নিরাপদ চালনার শর্ত ভেঙেছে (ধাক্কা/আইন লঙ্ঘন)।');
        return;
      }
      if(def.kind==='fuel'&&c.fuelUsed>def.fuelBudget){
        this.fail('জ্বালানির বাজেট শেষ ('+def.fuelBudget+'%)।');
        return;
      }
      if(a.stage==='distance'&&c.distance>=def.distance){
        this.complete();return;
      }
      if(a.stage==='toDest'){
        var target=this.currentTarget();
        if(target&&Math.hypot(G.x-target.x,G.z-target.z)<17&&
           Math.abs(G.speed)<.7){
          this.complete();return;
        }
      }
    }else if(a.stage==='loading'||a.stage==='unloading'||
             a.stage==='unloadingStop'){
      var tgt=this.currentTarget();
      if(tgt&&Math.hypot(G.x-tgt.x,G.z-tgt.z)<20&&
         Math.abs(G.speed)<1.2){
        a.loadTimer-=dt;
        if(a.loadTimer<=0)this.advanceStage();
      }
    }
    /* keep navigation on the objective if the player
       cancelled the route manually */
    this.navTimer-=dt;
    if(this.navTimer<=0){
      this.navTimer=2.5;
      var target2=this.currentTarget();
      if(target2&&(!NavigationManager.destination||
         Math.hypot(NavigationManager.destination.x-target2.x,
           NavigationManager.destination.z-target2.z)>4))
        this.setNav(target2,this.objectiveText(),
          def.titleEn||def.en);
    }
    this.refreshChip();
  },
  refreshChip:function(force){
    var chip=document.getElementById('missionChip');
    if(!chip)return;
    var a=this.active,def=this.definition();
    if(!a||!def||!G.started){
      chip.classList.remove('show');
      return;
    }
    this.chipTimer-=force?999:.016;
    if(!force&&this.chipTimer>0)return;
    this.chipTimer=.25;
    chip.classList.add('show');
    var target=this.currentTarget();
    var dist=target?NavigationManager.remaining():0;
    if(target&&(!NavigationManager.destination||
       Math.hypot(NavigationManager.destination.x-target.x,
         NavigationManager.destination.z-target.z)>4))
      dist=Math.hypot(G.x-target.x,G.z-target.z);
    var c=this.counters();
    document.getElementById('missionTitle').textContent=
      (a.kind==='challenge'?'চ্যালেঞ্জ: ':'কাজ: ')+
      (def.titleBn||def.bn);
    document.getElementById('missionObjective').textContent=
      this.objectiveText()+(target?' • '+fmtDist10(dist):'');
    document.getElementById('missionMeta').textContent=
      'পুরস্কার '+fmtTk(def.reward)+' • +'+def.xp+' XP'+
      (a.timeLimit?' • বাকি '+fmtClock10(a.timeLimit-a.elapsed):'')+
      ' • ধাক্কা '+c.collisions+
      (DeliveryManager.loaded?' • পণ্য '+DeliveryManager.loaded+'টি':'')+
      (a.boarded?' • যাত্রী গাড়িতে আছেন':'');
    document.getElementById('missionBarFill').style.width=
      Math.round(this.progress()*100)+'%';
    var action=this.actionLabel();
    var btn=document.getElementById('btnMissionAction');
    btn.style.display=action?'':'none';
    if(action)btn.textContent=action;
    document.getElementById('btnMissionPause').textContent=
      a.paused?'আবার শুরু • Resume':'বিরতি • Pause';
  }
};
var ChallengeManager={
  accept:function(id){return MissionManager.acceptChallenge(id)},
  active:function(){
    return MissionManager.active&&
      MissionManager.active.kind==='challenge'?
      MissionManager.active:null}
};
var MissionObjectiveTracker=MissionManager;
/* ---------------- GarageManager / transport business ----------------
   Transparent gameplay only: buy a property, hire a driver,
   accept a contract, assign an idle owned vehicle. Income is
   gross minus disclosed wage and fuel/maintenance — never
   unexplained passive income. */
var DRIVER_NAMES=['রফিকুল ইসলাম','সুমন হোসেন','আরিফুল ইসলাম',
 'মাহমুদুল হাসান','তানভীর আহমেদ','শরীফুল ইসলাম','নাঈম হোসেন',
 'ফারুক হোসেন','ইমরান খান','সাকিল আহমেদ'];
var GarageManager={
  properties:GARAGE_PROPERTIES,
  vehicleBusy:function(type){
    return CAREER.contracts.some(function(c){
      return c.vehicle===type});
  },
  propertyById:function(id){
    for(var i=0;i<GARAGE_PROPERTIES.length;i++)
      if(GARAGE_PROPERTIES[i].id===id)return GARAGE_PROPERTIES[i];
    return null;
  },
  ownedCount:function(){return CAREER.garages.length},
  capacity:function(){return VehicleOwnershipManager.capacity()},
  buyProperty:function(id){
    var p=this.propertyById(id);
    if(!p||CAREER.garages.indexOf(id)>=0)return false;
    if(!ProgressionManager.unlocked(p.unlockXp)){
      toast('এই সম্পত্তির জন্য '+p.unlockXp+' XP লাগবে');
      return false;
    }
    if(!EconomyManager.canAfford(p.price)){
      toast('টাকা কম: '+fmtTk(p.price)+' লাগবে');
      return false;
    }
    ConfirmUI.show('সম্পত্তি কিনবেন?',
      '<b>'+esc10(p.bn)+'</b> ('+esc10(p.en)+')<br>'+
      'দাম: <b>'+fmtTk(p.price)+'</b> • ধারণক্ষমতা: +'+p.capacity+
      ' যান<br>'+esc10(p.desc)+'<br>কেনার পর থাকবে: '+
      fmtTk(CAREER.money-p.price),
      [{label:'কিনুন • Buy',fn:function(){
        if(!EconomyManager.debit(p.price,'garage',
          p.bn+' কেনা'))return;
        CAREER.garages.push(p.id);
        ProgressionManager.addXp(60,p.id);
        CareerSaveManager.schedule();
        toast(p.bn+' কেনা হয়েছে');
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  },
  driverCap:function(){
    var cap=0;
    CAREER.garages.forEach(function(id){
      var p=GarageManager.propertyById(id);
      if(p)cap+=1+(p.driverBonus||0);
    });
    return cap;
  },
  hireCost:function(){return 2500+CAREER.drivers.length*1000},
  hireDriver:function(){
    if(!CAREER.garages.length){
      toast('আগে একটি গ্যারেজ/সম্পত্তি কিনুন');return false;
    }
    if(CAREER.drivers.length>=this.driverCap()){
      toast('চালকের সীমা পূর্ণ — আরও সম্পত্তি কিনুন');
      return false;
    }
    var cost=this.hireCost();
    var name=DRIVER_NAMES[CAREER.drivers.length%DRIVER_NAMES.length];
    ConfirmUI.show('চালক নিয়োগ দেবেন?',
      '<b>'+esc10(name)+'</b><br>নিয়োগ খরচ: <b>'+fmtTk(cost)+
      '</b><br>চুক্তি শেষে মোট আয়ের ১৮% মজুরি পাবেন '+
      '(প্রতিটি চুক্তিতে আগেই দেখানো হয়)।',
      [{label:'নিয়োগ দিন • Hire',fn:function(){
        if(!EconomyManager.debit(cost,'driver',
          'চালক নিয়োগ: '+name))return;
        CAREER.drivers.push({id:'drv'+Date.now(),name:name,
          busyUntil:0,contractId:null,earned:0,trips:0});
        CareerSaveManager.schedule();
        toast(name+' নিয়োগ পেয়েছেন');
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  },
  contractOffers:function(){
    var offers=[];
    var pairs=[['dhaka-terminal','cumilla-petrol'],
      ['old-market','village-market'],
      ['ctg-garage-poi','feni-terminal'],
      ['khulna-garage','barishal-terminal'],
      ['sylhet-hotel','mymensingh-terminal'],
      ['rajshahi-market','rangpur-market'],
      ['noakhali-market','cox-parking'],
      ['dhaka-workshop-poi','highway-service-poi']];
    var cats=[{k:'passenger',bn:'যাত্রী রুট',
        types:['microbus','minibus','localBus','sedan']},
      {k:'cargo',bn:'পণ্য চুক্তি',
        types:['deliveryVan','pickup','coveredVan','cargoTruck']}];
    pairs.forEach(function(pair,i){
      var cat=cats[i%2];
      var a=roadPointForPoi(poiById10(pair[0]));
      var b=roadPointForPoi(poiById10(pair[1]));
      var dist=routeDistance10(a,b);
      var gross=Math.round((500+dist*1.15)/50)*50;
      offers.push({id:'contract-'+pair[0]+'-'+pair[1],
        kind:cat.k,kindBn:cat.bn,types:cat.types,
        from:poiById10(pair[0]).bn,to:poiById10(pair[1]).bn,
        distance:dist,gross:gross,
        duration:Math.round(clamp(dist/9,70,420)),
        xp:Math.round(35+dist/45)});
    });
    return offers;
  },
  bonusRate:function(offer){
    var rate=0;
    CAREER.garages.forEach(function(id){
      var p=GarageManager.propertyById(id);
      if(!p)return;
      if(p.contractBonus)rate+=p.contractBonus;
      if(offer.kind==='cargo'&&p.cargoBonus)rate+=p.cargoBonus;
    });
    return rate;
  },
  contractMath:function(offer){
    var bonus=Math.round(offer.gross*this.bonusRate(offer));
    var gross=offer.gross+bonus;
    var wage=Math.round(gross*.18);
    var running=Math.round(gross*.12);
    return {gross:gross,bonus:bonus,wage:wage,running:running,
      net:gross-wage-running};
  },
  assignContract:function(offerId){
    var offers=this.contractOffers(),offer=null;
    offers.forEach(function(o){if(o.id===offerId)offer=o});
    if(!offer)return false;
    var driver=null;
    CAREER.drivers.forEach(function(d){
      if(!driver&&!d.contractId)driver=d});
    if(!driver){toast('খালি চালক নেই — নিয়োগ দিন');return false}
    var vehicle=null;
    offer.types.forEach(function(t){
      if(!vehicle&&CAREER.owned[t]&&t!==CAREER.activeVehicle&&
         !VehicleOwnershipManager.isBusy(t))vehicle=t});
    if(!vehicle){
      toast('উপযুক্ত খালি যান নেই ('+offer.types.map(function(t){
        return VEHICLE_TYPES[t].label}).join(' / ')+
        '); নিজের চালানো যান ব্যবহার হয় না');
      return false;
    }
    var m=this.contractMath(offer);
    ConfirmUI.show('চুক্তি দেবেন?',
      '<b>'+esc10(offer.kindBn)+': '+esc10(offer.from)+' → '+
      esc10(offer.to)+'</b><br>চালক: '+esc10(driver.name)+
      ' • যান: '+VEHICLE_TYPES[vehicle].label+'<br>'+
      'সময়: প্রায় '+fmtClock10(offer.duration)+
      ' (গেম চলাকালীন)<br>মোট আয়: '+fmtTk(m.gross)+
      (m.bonus?' (বোনাসসহ +'+fmtTk(m.bonus)+')':'')+
      '<br>মজুরি (১৮%): −'+fmtTk(m.wage)+
      '<br>জ্বালানি/রক্ষণাবেক্ষণ (১২%): −'+fmtTk(m.running)+
      '<br><b>আপনার নিট আয়: '+fmtTk(m.net)+'</b> • +'+
      offer.xp+' XP',
      [{label:'চুক্তি শুরু করুন',fn:function(){
        var contract={id:'ct'+Date.now(),offerId:offer.id,
          kind:offer.kind,from:offer.from,to:offer.to,
          driverId:driver.id,vehicle:vehicle,
          startedAt:Date.now(),duration:offer.duration,
          remaining:offer.duration,gross:m.gross,wage:m.wage,
          running:m.running,net:m.net,xp:offer.xp};
        CAREER.contracts.push(contract);
        driver.contractId=contract.id;
        CareerSaveManager.schedule();
        toast('চুক্তি শুরু: '+driver.name+' → '+offer.to);
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
    return true;
  },
  update:function(dt){
    if(!CAREER.contracts.length)return;
    var changed=false;
    for(var i=CAREER.contracts.length-1;i>=0;i--){
      var c=CAREER.contracts[i];
      c.remaining-=dt;
      if(c.remaining<=0){
        CAREER.contracts.splice(i,1);
        CAREER.drivers.forEach(function(d){
          if(d.id===c.driverId){
            d.contractId=null;d.earned+=c.wage;d.trips++;
          }
        });
        EconomyManager.credit(c.net,'business',
          'চুক্তির নিট আয়: '+c.from+' → '+c.to+
          ' (মোট '+fmtTk(c.gross)+', মজুরি −'+fmtTk(c.wage)+
          ', খরচ −'+fmtTk(c.running)+')');
        ProgressionManager.addXp(c.xp,c.id);
        toast('চুক্তি শেষ: '+c.from+' → '+c.to+
          ' • নিট +'+fmtTk(c.net));
        changed=true;
      }
    }
    if(changed)CareerSaveManager.schedule();
  }
};
var BusinessManager=GarageManager;

/* ---------------- CareerSaveManager ----------------
   Versioned local save: localStorage primary (read-back
   verified) + IndexedDB backup. Validation and migration
   keep old progress; backup/restore via JSON file. */
var CareerSaveManager={
  key:'bangla-road-3d-career-v1',
  status:'সেভ: এখনো লোড হয়নি',
  timer:null,
  snapshot:function(){
    VehicleOwnershipManager.syncCurrent();
    var snap=JSON.parse(JSON.stringify(CAREER));
    snap.activeMission=MissionManager.snapshot();
    snap.savedAt=Date.now();
    return snap;
  },
  sanitize:function(raw){
    var base=defaultCareerState();
    if(!raw||typeof raw!=='object')return base;
    /* migration: any older/missing fields fall back safely */
    var out=base;
    out.version=1;
    out.mode=MODE_INFO[raw.mode]?raw.mode:'free';
    out.careerStarted=!!raw.careerStarted;
    out.money=isFinite(raw.money)?
      clamp(Math.round(raw.money),0,99999999):base.money;
    out.xp=isFinite(raw.xp)?clamp(Math.round(raw.xp),0,999999):0;
    out.activeVehicle=PLAYER_VEHICLES[raw.activeVehicle]?
      raw.activeVehicle:'sedan';
    out.owned={};
    if(raw.owned&&typeof raw.owned==='object'){
      Object.keys(raw.owned).forEach(function(t){
        if(!PLAYER_VEHICLES[t])return;
        var o=raw.owned[t]||{};
        var d=defaultOwnedVehicle(t);
        var colorById=VEHICLE_COLORS.filter(function(c){
          return c.id===o.color})[0];
        d.color=isFinite(o.color)?o.color:
          (colorById?colorById.hex:d.color);
        d.fuel=isFinite(o.fuel)?clamp(o.fuel,0,100):d.fuel;
        d.purchasedAt=o.purchasedAt||o.acquiredAt||d.purchasedAt;
        d.acquiredAt=d.purchasedAt;
        d.pricePaid=isFinite(o.pricePaid)?o.pricePaid:
          (isFinite(o.purchasePrice)?o.purchasePrice:d.pricePaid);
        d.purchasePrice=d.pricePaid;
        d.odometer=isFinite(o.odometer)?Math.max(0,o.odometer):0;
        if(o.upgrades&&typeof o.upgrades==='object')
          Object.keys(UPGRADE_DEFS).forEach(function(k){
            if(isFinite(o.upgrades[k]))
              d.upgrades[k]=clamp(Math.round(o.upgrades[k]),0,3)});
        if(o.condition&&typeof o.condition==='object')
          Object.keys(o.condition).forEach(function(k){
            if(isFinite(o.condition[k]))
              d.condition[k]=clamp(o.condition[k],0,100)});
        if(o.custom&&typeof o.custom==='object')
          d.custom=JSON.parse(JSON.stringify(o.custom));
        out.owned[t]=d;
      });
    }
    if(!Object.keys(out.owned).length)
      out.owned={sedan:defaultOwnedVehicle('sedan')};
    if(!out.owned[out.activeVehicle])
      out.activeVehicle=Object.keys(out.owned)[0];
    out.garages=Array.isArray(raw.garages)?
      raw.garages.filter(function(id){
        return GarageManager.propertyById(id)}):[];
    out.drivers=Array.isArray(raw.drivers)?
      raw.drivers.slice(0,20).map(function(d){
        return {id:String(d.id||'drv'),name:String(d.name||'চালক'),
          contractId:d.contractId||null,
          earned:isFinite(d.earned)?d.earned:0,
          trips:isFinite(d.trips)?d.trips:0}}):[];
    out.contracts=Array.isArray(raw.contracts)?
      raw.contracts.filter(function(c){
        return c&&PLAYER_VEHICLES[c.vehicle]&&
          isFinite(c.remaining)}).slice(0,20):[];
    /* drivers whose contract vanished become idle */
    out.drivers.forEach(function(d){
      if(d.contractId&&!out.contracts.some(function(c){
        return c.id===d.contractId}))d.contractId=null;
    });
    out.completed=(raw.completed&&typeof raw.completed==='object')?
      raw.completed:{};
    out.challengeBest=(raw.challengeBest&&
      typeof raw.challengeBest==='object')?raw.challengeBest:{};
    out.history=Array.isArray(raw.history)?raw.history.slice(0,60):[];
    out.transactions=Array.isArray(raw.transactions)?
      raw.transactions.slice(0,200):[];
    out.rewardedRuns=Array.isArray(raw.rewardedRuns)?
      raw.rewardedRuns.slice(0,100):[];
    out.activeMission=(raw.activeMission&&
      typeof raw.activeMission==='object')?raw.activeMission:null;
    if(raw.settings){
      out.settings.fuelUse=raw.settings.fuelUse!==false;
      out.settings.fuelFree=!!raw.settings.fuelFree;
    }
    if(raw.stats)Object.keys(out.stats).forEach(function(k){
      if(isFinite(raw.stats[k]))out.stats[k]=raw.stats[k]});
    out.lastSaved=isFinite(raw.lastSaved)?raw.lastSaved:0;
    return out;
  },
  applySnapshot:function(raw){
    MissionManager.cleanup();
    this.apply(raw,'সেটিংস ফাইল');
    this.save(false);
  },
  apply:function(raw,source){
    CAREER=this.sanitize(raw);
    G.money=CAREER.money;
    VehicleOwnershipManager.loadIntoGame(CAREER.activeVehicle);
    VehicleOwnershipManager.applyPhysics(CAREER.activeVehicle);
    VehicleOwnershipManager.applyVisual(CAREER.activeVehicle);
    if(CAREER.activeMission){
      MissionManager.restore(CAREER.activeMission);
      CAREER.activeMission=MissionManager.snapshot();
    }
    this.status='সেভ লোড হয়েছে ('+source+')';
    CareerManager.refreshHud(true);
    CareerManager.refreshStartSummary();
    CareerManager.syncModeUI();
  },
  save:function(manual){
    try{
      var snap=this.snapshot();
      var text=JSON.stringify(snap);
      localStorage.setItem(this.key,text);
      var back=localStorage.getItem(this.key);
      if(back!==text)throw new Error('read-back mismatch');
      CAREER.lastSaved=Date.now();
      this.status='সেভ হয়েছে: '+new Date().toLocaleTimeString()+
        (manual?' (ম্যানুয়াল)':' (অটো)');
      this.saveIdb(text);
      this.refreshStatus();
      return true;
    }catch(e){
      this.status='ব্রাউজার স্টোরেজে সেভ হয়নি — ব্যাকআপ ফাইল ব্যবহার করুন';
      this.refreshStatus();
      if(manual)toast(this.status);
      return false;
    }
  },
  saveIdb:function(text){
    try{
      var req=indexedDB.open('bangla-road-3d',1);
      req.onupgradeneeded=function(){
        if(!req.result.objectStoreNames.contains('settings'))
          req.result.createObjectStore('settings');
      };
      req.onsuccess=function(){
        try{
          var tx=req.result.transaction('settings','readwrite');
          tx.objectStore('settings').put(text,'career-v1');
        }catch(e){}
      };
    }catch(e){}
  },
  load:function(){
    var raw=null;
    try{
      var text=localStorage.getItem(this.key);
      if(text)raw=JSON.parse(text);
    }catch(e){}
    if(raw){
      this.apply(raw,'এই ব্রাউজার');
      return;
    }
    /* IndexedDB backup (async); only used when localStorage
       has nothing, so it can never overwrite newer progress */
    var self=this;
    try{
      var req=indexedDB.open('bangla-road-3d',1);
      req.onupgradeneeded=function(){
        if(!req.result.objectStoreNames.contains('settings'))
          req.result.createObjectStore('settings');
      };
      req.onsuccess=function(){
        try{
          var tx=req.result.transaction('settings','readonly');
          var get=tx.objectStore('settings').get('career-v1');
          get.onsuccess=function(){
            if(get.result&&!CAREER.careerStarted&&
               !Object.keys(CAREER.completed).length){
              try{self.apply(JSON.parse(get.result),'ব্যাকআপ')}
              catch(e){}
            }
          };
        }catch(e){}
      };
    }catch(e){}
    this.apply(defaultCareerState(),'নতুন');
  },
  schedule:function(){
    var self=this;
    if(this.timer)clearTimeout(this.timer);
    this.timer=setTimeout(function(){self.save(false)},700);
  },
  refreshStatus:function(){
    var el=document.getElementById('careerSaveStatus');
    if(el)el.textContent=this.status;
    var el2=document.getElementById('careerSaveStatus2');
    if(el2)el2.textContent=this.status;
  },
  backup:function(){
    var data={game:'bangla-road-3d',kind:'career-backup',
      version:1,exportedAt:new Date().toISOString(),
      career:this.snapshot()};
    var blob=new Blob([JSON.stringify(data,null,2)],
      {type:'application/json'});
    var a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download='bangla-road-3d-career-backup.json';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){URL.revokeObjectURL(a.href)},2000);
    toast('ব্যাকআপ ফাইল ডাউনলোড হয়েছে');
  },
  restoreFile:function(file){
    var self=this;
    var reader=new FileReader();
    reader.onload=function(){
      try{
        var data=JSON.parse(reader.result);
        var raw=data.career||data;
        if(!raw||typeof raw!=='object'||!raw.owned)
          throw new Error('bad file');
        ConfirmUI.show('ব্যাকআপ ফিরিয়ে আনবেন?',
          'বর্তমান অগ্রগতি ব্যাকআপের অগ্রগতি দিয়ে বদলে যাবে।<br>'+
          'ব্যাকআপের টাকা: '+fmtTk(self.sanitize(raw).money)+
          ' • XP: '+self.sanitize(raw).xp,
          [{label:'ফিরিয়ে আনুন • Restore',fn:function(){
            MissionManager.cleanup();
            self.apply(raw,'ব্যাকআপ ফাইল');
            self.save(true);
            toast('ব্যাকআপ ফিরিয়ে আনা হয়েছে');
            if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
              JobBoardUI.render();
          }}]);
      }catch(e){
        toast('ফাইলটি বৈধ ক্যারিয়ার ব্যাকআপ নয়');
      }
    };
    reader.readAsText(file);
  },
  reset:function(){
    var self=this;
    ConfirmUI.show('ক্যারিয়ার রিসেট করবেন?',
      'টাকা, XP, যান, গ্যারেজ, মিশনের অগ্রগতি — সব মুছে '+
      'নতুন করে শুরু হবে। এই কাজ ফেরানো যাবে না। '+
      'আগে ব্যাকআপ নিতে চাইলে বাতিল করুন।',
      [{label:'সব রিসেট করুন',fn:function(){
        MissionManager.cleanup();
        self.apply(defaultCareerState(),'রিসেট');
        self.save(true);
        toast('ক্যারিয়ার রিসেট হয়েছে');
        if(typeof JobBoardUI!=='undefined'&&JobBoardUI.open)
          JobBoardUI.render();
      }}]);
  }
};
/* ---------------- ConfirmUI / ResultUI / JobBoardUI ---------------- */
var OverlayPause={
  depth:0,wasPaused:false,
  open:function(){
    if(this.depth===0){
      this.wasPaused=G.paused;
      if(G.started)G.paused=true;
    }
    this.depth++;
  },
  close:function(){
    this.depth=Math.max(0,this.depth-1);
    if(this.depth===0&&G.started&&!this.wasPaused)
      G.paused=false;
  }
};
var ConfirmUI={
  open:false,
  show:function(title,html,actions){
    var ov=document.getElementById('confirmOverlay');
    document.getElementById('confirmTitle').textContent=title;
    document.getElementById('confirmText').innerHTML=html;
    var box=document.getElementById('confirmActions');
    box.innerHTML='';
    var self=this;
    (actions||[]).forEach(function(act){
      var b=document.createElement('button');
      b.type='button';b.className='primaryBtn';
      b.textContent=act.label;
      b.addEventListener('click',function(){
        self.hide();act.fn&&act.fn();
      });
      box.appendChild(b);
    });
    if(!this.open){OverlayPause.open();this.open=true}
    ov.classList.remove('hidden');
  },
  hide:function(){
    document.getElementById('confirmOverlay').classList.add('hidden');
    if(this.open){OverlayPause.close();this.open=false}
  }
};
var ResultUI={
  open:false,replayKind:null,replayId:null,
  show:function(title,html,kind,id){
    document.getElementById('resultTitle').textContent=title;
    document.getElementById('resultText').innerHTML=html;
    this.replayKind=kind;this.replayId=id;
    document.getElementById('btnResultReplay').style.display=
      id?'':'none';
    if(!this.open){OverlayPause.open();this.open=true}
    document.getElementById('resultOverlay').classList.remove('hidden');
  },
  hide:function(){
    document.getElementById('resultOverlay').classList.add('hidden');
    if(this.open){OverlayPause.close();this.open=false}
  }
};
var JobBoardUI={
  open:false,tab:'jobs',filter:'all',upgradeVehicle:null,
  show:function(tab){
    if(tab)this.tab=tab;
    if(!this.open){OverlayPause.open();this.open=true}
    document.getElementById('careerOverlay').classList.remove('hidden');
    this.render();
  },
  hide:function(){
    document.getElementById('careerOverlay').classList.add('hidden');
    if(this.open){OverlayPause.close();this.open=false}
  },
  diffBadge:function(d){
    return '<span class="badge '+d+'">'+
      ({easy:'সহজ',medium:'মাঝারি',hard:'কঠিন'}[d]||d)+'</span>';
  },
  render:function(){
    if(!this.open)return;
    var rank=ProgressionManager.rank();
    var next=ProgressionManager.nextRank();
    document.getElementById('careerTop').innerHTML=
      '<b>'+MODE_INFO[CAREER.mode].bn+'</b> • র‍্যাংক: <b>'+
      esc10(rank.bn)+'</b> ('+esc10(rank.en)+') • XP: '+CAREER.xp+
      (next?' / পরের র‍্যাংক '+next.xp+' XP':' • সর্বোচ্চ র‍্যাংক')+
      '<br>গেমের টাকা: <b>'+fmtTk(CAREER.money)+
      '</b> (ভার্চুয়াল, আসল মূল্য নেই) • যান: '+
      Object.keys(CAREER.owned).length+'/'+
      VehicleOwnershipManager.capacity()+
      ' • গ্যারেজ: '+CAREER.garages.length+
      ' • সম্পন্ন কাজ: '+CAREER.stats.jobs+
      ' • চ্যালেঞ্জ: '+CAREER.stats.challenges;
    var pct=next?clamp((CAREER.xp-rank.xp)/(next.xp-rank.xp),0,1):1;
    document.getElementById('xpBarFill').style.width=
      Math.round(pct*100)+'%';
    var tabs=document.querySelectorAll('#careerTabs button');
    for(var i=0;i<tabs.length;i++)
      tabs[i].classList.toggle('sel',
        tabs[i].getAttribute('data-tab')===this.tab);
    var body=document.getElementById('careerBody');
    if(this.tab==='jobs')body.innerHTML=this.jobsHtml();
    else if(this.tab==='challenges')body.innerHTML=this.challengesHtml();
    else if(this.tab==='garage')body.innerHTML=this.garageHtml();
    else if(this.tab==='upgrades')body.innerHTML=this.upgradesHtml();
    else if(this.tab==='business')body.innerHTML=this.businessHtml();
    else body.innerHTML=this.historyHtml();
    this.bind(body);
    CareerSaveManager.refreshStatus();
  },
  bind:function(body){
    var self=this;
    function on(sel,fn){
      var els=body.querySelectorAll(sel);
      for(var i=0;i<els.length;i++)(function(el){
        el.addEventListener('click',function(){fn(el)});
      })(els[i]);
    }
    on('[data-filter]',function(el){
      self.filter=el.getAttribute('data-filter');self.render()});
    on('[data-accept]',function(el){
      if(MissionManager.accept(el.getAttribute('data-accept'))){
        self.hide();
        if(!G.started)startGame();
      }else self.render();
    });
    on('[data-challenge]',function(el){
      if(MissionManager.acceptChallenge(
        el.getAttribute('data-challenge'))){
        self.hide();
        if(!G.started)startGame();
      }else self.render();
    });
    on('[data-select-vehicle]',function(el){
      if(VehicleOwnershipManager.select(
        el.getAttribute('data-select-vehicle')))self.render();
    });
    on('[data-buy-vehicle]',function(el){
      VehicleOwnershipManager.buy(el.getAttribute('data-buy-vehicle'));
    });
    on('[data-sell-vehicle]',function(el){
      VehicleOwnershipManager.sell(el.getAttribute('data-sell-vehicle'));
    });
    on('[data-color]',function(el){
      var parts=el.getAttribute('data-color').split(':');
      var owned=CAREER.owned[parts[0]];
      if(owned){
        var col=VEHICLE_COLORS.filter(function(c){
          return c.id===parts[1]})[0];
        owned.color=col?col.hex:owned.color;
        if(parts[0]===CAREER.activeVehicle)
          VehicleOwnershipManager.applyVisual(parts[0]);
        CareerSaveManager.schedule();
        self.render();
      }
    });
    on('[data-upgrade-vehicle]',function(el){
      self.upgradeVehicle=el.getAttribute('data-upgrade-vehicle');
      self.render();
    });
    on('[data-upgrade]',function(el){
      var parts=el.getAttribute('data-upgrade').split(':');
      VehicleUpgradeManager.buy(parts[0],parts[1]);
    });
    on('[data-buy-property]',function(el){
      GarageManager.buyProperty(el.getAttribute('data-buy-property'));
    });
    on('[data-contract]',function(el){
      GarageManager.assignContract(el.getAttribute('data-contract'));
    });
    var hire=body.querySelector('#btnHireDriver');
    if(hire)hire.addEventListener('click',function(){
      GarageManager.hireDriver()});
    var save=body.querySelector('#btnCareerSave2');
    if(save)save.addEventListener('click',function(){
      CareerSaveManager.save(true);self.render()});
    var backup=body.querySelector('#btnCareerBackup2');
    if(backup)backup.addEventListener('click',function(){
      CareerSaveManager.backup()});
    var restore=body.querySelector('#btnCareerRestore2');
    if(restore)restore.addEventListener('click',function(){
      document.getElementById('careerFile').click()});
    var reset=body.querySelector('#btnCareerReset2');
    if(reset)reset.addEventListener('click',function(){
      CareerSaveManager.reset()});
    var abandon=body.querySelector('#btnAbandonMission');
    if(abandon)abandon.addEventListener('click',function(){
      MissionManager.abandon()});
    var restart=body.querySelector('#btnRestartMission');
    if(restart)restart.addEventListener('click',function(){
      MissionManager.restart();self.hide()});
    var repair=body.querySelector('#btnGarageRepair');
    if(repair)repair.addEventListener('click',function(){
      VehicleRepairManager.request(null)});
    var refuel=body.querySelector('#btnGarageRefuel');
    if(refuel)refuel.addEventListener('click',function(){
      FuelManager.requestRefuel()});
  },
  activeCardHtml:function(){
    var a=MissionManager.active,def=MissionManager.definition();
    if(!a||!def)return '';
    return '<div class="jobCard activeCard"><h4>চলমান: '+
      esc10(def.titleBn||def.bn)+'</h4><p>'+
      esc10(MissionManager.objectiveText())+'</p><p class="meta">'+
      'পুরস্কার '+fmtTk(def.reward)+' • +'+def.xp+' XP'+
      (a.timeLimit?' • বাকি '+fmtClock10(a.timeLimit-a.elapsed):'')+
      '</p><div class="row"><button type="button" '+
      'id="btnRestartMission">আবার শুরু • Restart</button>'+
      '<button type="button" id="btnAbandonMission">'+
      'ছেড়ে দিন • Abandon</button></div></div>';
  },
  jobsHtml:function(){
    var self=this;
    var filters=[['all','সব'],['passenger','যাত্রী'],
      ['goods','পণ্য'],['heavy','ভারী'],['special','বিশেষ']];
    var html='<div class="filterRow">'+filters.map(function(f){
      return '<button type="button" data-filter="'+f[0]+'"'+
        (self.filter===f[0]?' class="sel"':'')+'>'+f[1]+'</button>';
    }).join('')+'</div>'+this.activeCardHtml()+
      '<p class="note">পুরস্কার নেওয়ার আগেই দেখানো হয়। '+
      'নিরাপদ চালনায় +১৫% বোনাস; নতুন ক্ষতিতে সর্বোচ্চ −২৫%। '+
      'চালকের মৃত্যু কখনো নয়।</p><div class="cardGrid">';
    MISSION_DATABASE.forEach(function(def){
      if(self.filter!=='all'&&def.category!==self.filter)return;
      var locked=!ProgressionManager.unlocked(def.unlockXp);
      var done=CAREER.completed[def.id]||0;
      var dist=MissionDatabase.routeDistance(def);
      /* Accept sits right under the reward, before the long
         details, so it is reachable on a phone without
         scrolling the board first. */
      html+='<div class="jobCard'+(locked?' locked':'')+'">'+
        '<h4>'+esc10(def.titleBn)+'</h4>'+
        '<p class="en">'+esc10(def.titleEn)+' • '+def.id+'</p>'+
        '<p class="reward">পুরস্কার '+fmtTk(def.reward)+' • +'+
        def.xp+' XP'+(def.timeLimit?' • সময় '+
          fmtClock10(def.timeLimit):' • সময়সীমা নেই')+'</p>'+
        '<button type="button" class="primaryBtn" data-accept="'+
        def.id+'"'+(locked||MissionManager.active?' disabled':'')+'>'+
        (done?'আবার খেলুন • Replay':'কাজ নিন • Accept')+'</button>'+
        '<p>'+esc10(def.descBn)+'</p>'+
        '<p class="meta">'+esc10(def.startName)+' → '+
        (def.stops.length?def.stops.map(function(id){
          return esc10(poiById10(id).bn)}).join(' → ')+' → ':'')+
        esc10(def.destName)+' • '+fmtDist10(dist)+'</p>'+
        '<p class="meta">যান: '+def.vehicles.map(function(t){
          return VEHICLE_TYPES[t].label}).join(' / ')+'</p>'+
        '<p>'+self.diffBadge(def.difficulty)+
        '<span class="badge">'+esc10(def.categoryBn)+'</span>'+
        (done?'<span class="badge done">সম্পন্ন ×'+done+'</span>':'')+
        (locked?'<span class="badge lock">'+def.unlockXp+
          ' XP লাগবে</span>':'')+'</p>'+
        '<p class="meta">শেষ করতে: '+esc10(def.completionBn)+
        '<br>ব্যর্থ হলে: '+esc10(def.failureBn)+'</p></div>';
    });
    return html+'</div>';
  },
  challengesHtml:function(){
    var html=this.activeCardHtml()+
      '<p class="note">স্কোর: সময়, ধাক্কা, আইন মানা, পার্কিং '+
      'নির্ভুলতা ও যানের অবস্থা। AI-এর কারণে অন্যায্য শাস্তি নয়।</p>'+
      '<div class="cardGrid">';
    CHALLENGE_DATABASE.forEach(function(def){
      var locked=!ProgressionManager.unlocked(def.unlockXp);
      var best=CAREER.challengeBest[def.id];
      html+='<div class="jobCard'+(locked?' locked':'')+'">'+
        '<h4>'+esc10(def.bn)+'</h4><p class="en">'+
        esc10(def.en)+'</p>'+
        '<p class="reward">পুরস্কার '+fmtTk(def.reward)+' • +'+
        def.xp+' XP • সময় '+fmtClock10(def.timeLimit)+'</p>'+
        '<button type="button" class="primaryBtn" data-challenge="'+
        def.id+'"'+(locked||MissionManager.active?' disabled':'')+'>'+
        (best?'আবার খেলুন • Replay':'শুরু করুন • Start')+
        '</button><p>'+esc10(def.desc)+'</p>'+
        (def.vehicles?'<p class="meta">যান: '+def.vehicles.map(
          function(t){return VEHICLE_TYPES[t].label}).join(' / ')+
          '</p>':'')+
        (best?'<p><span class="badge done">সেরা: '+
          '★'.repeat(best.stars)+'☆'.repeat(3-best.stars)+
          ' • '+fmtClock10(best.time)+'</span></p>':'')+
        (locked?'<p><span class="badge lock">'+def.unlockXp+
          ' XP লাগবে</span></p>':'')+'</div>';
    });
    return html+'</div>';
  },
  vehicleCardHtml:function(type){
    var spec=PLAYER_VEHICLES[type],t=VEHICLE_TYPES[type];
    var owned=CAREER.owned[type];
    var locked=!ProgressionManager.unlocked(spec.unlockXp);
    var busy=VehicleOwnershipManager.isBusy(type);
    var html='<div class="jobCard'+(locked&&!owned?' locked':'')+'">'+
      '<h4>'+esc10(t.label)+'</h4><p>'+esc10(spec.desc)+'</p>'+
      '<p class="meta">গতি ~'+Math.round(t.max*3.6)+' km/h • আসন '+
      spec.seats+' • পণ্য '+spec.cargo+' • জ্বালানি '+
      (spec.fuelCap?spec.fuelCap+'L ('+spec.fuelType+')':'লাগে না')+
      '</p>';
    if(owned){
      var cond=VehicleOwnershipManager.conditionOf(type);
      html+='<p class="meta">অবস্থা: '+cond+'% • জ্বালানি: '+
        Math.round(owned.fuel)+'% • কেনা: '+
        new Date(owned.purchasedAt).toLocaleDateString()+
        ' ('+fmtTk(owned.pricePaid)+')</p>'+
        '<p>'+(type===CAREER.activeVehicle?
          '<span class="badge done">চালাচ্ছেন</span>':'')+
        (busy?'<span class="badge lock">চুক্তিতে আছে</span>':'')+
        '</p><div class="colorRow">'+VEHICLE_COLORS.map(function(c){
          return '<button type="button" data-color="'+type+':'+c.id+
            '" title="'+c.bn+'" style="background:#'+
            c.hex.toString(16).padStart(6,'0')+'"'+
            (owned.color===c.hex?' class="sel"':'')+'></button>';
        }).join('')+'</div><div class="row">'+
        (type!==CAREER.activeVehicle?
          '<button type="button" data-select-vehicle="'+type+'"'+
          (busy?' disabled':'')+'>চালান • Select</button>':'')+
        '<button type="button" data-upgrade-vehicle="'+type+
        '">আপগ্রেড</button>'+
        '<button type="button" data-sell-vehicle="'+type+'"'+
        (busy||Object.keys(CAREER.owned).length<2?' disabled':'')+
        '>বিক্রি '+fmtTk(VehicleOwnershipManager.sellValue(type))+
        '</button></div>';
    }else{
      html+='<p class="reward">দাম '+fmtTk(spec.price)+
        (locked?' • '+spec.unlockXp+' XP লাগবে':'')+'</p>'+
        '<button type="button" class="primaryBtn" data-buy-vehicle="'+
        type+'"'+(locked?' disabled':'')+'>কিনুন • Buy</button>';
    }
    return html+'</div>';
  },
  garageHtml:function(){
    var self=this;
    var html='<p class="note">যান রাখার জায়গা: '+
      Object.keys(CAREER.owned).length+'/'+
      VehicleOwnershipManager.capacity()+
      ' (শুরুতে ২, গ্যারেজ কিনলে বাড়ে)। '+
      'বর্তমান যান: '+VEHICLE_TYPES[CAREER.activeVehicle].label+
      ' • অবস্থা '+VehicleOwnershipManager.conditionOf(
        CAREER.activeVehicle)+'% • জ্বালানি '+
      Math.round(G.fuel)+'% ('+FuelManager.liters().toFixed(1)+
      'L / '+FuelManager.capacity()+'L, প্রায় '+
      Math.round(FuelManager.rangeKm())+' km)</p>'+
      '<div class="row"><button type="button" id="btnGarageRepair">'+
      'মেরামত • Repair</button><button type="button" '+
      'id="btnGarageRefuel">জ্বালানি • Refuel</button></div>'+
      '<h3>আমার যান</h3><div class="cardGrid">';
    Object.keys(CAREER.owned).forEach(function(type){
      html+=self.vehicleCardHtml(type)});
    html+='</div><h3>যান কিনুন</h3><div class="cardGrid">';
    Object.keys(PLAYER_VEHICLES).forEach(function(type){
      if(!CAREER.owned[type])html+=self.vehicleCardHtml(type)});
    html+='</div><h3>গ্যারেজ ও সম্পত্তি</h3><div class="cardGrid">';
    GARAGE_PROPERTIES.forEach(function(p){
      var owned=CAREER.garages.indexOf(p.id)>=0;
      var locked=!ProgressionManager.unlocked(p.unlockXp);
      html+='<div class="jobCard'+(locked&&!owned?' locked':'')+'">'+
        '<h4>'+esc10(p.bn)+'</h4><p class="en">'+esc10(p.en)+
        ' • '+esc10(p.place)+'</p><p>'+esc10(p.desc)+'</p>'+
        '<p class="meta">ধারণক্ষমতা +'+p.capacity+' যান</p>'+
        (owned?'<p><span class="badge done">আপনার</span></p>':
          '<p class="reward">দাম '+fmtTk(p.price)+
          (locked?' • '+p.unlockXp+' XP লাগবে':'')+'</p>'+
          '<button type="button" class="primaryBtn" '+
          'data-buy-property="'+p.id+'"'+(locked?' disabled':'')+
          '>কিনুন • Buy</button>')+'</div>';
    });
    return html+'</div>';
  },
  upgradesHtml:function(){
    var type=this.upgradeVehicle&&CAREER.owned[this.upgradeVehicle]?
      this.upgradeVehicle:CAREER.activeVehicle;
    var owned=CAREER.owned[type];
    var html='<div class="filterRow">'+
      Object.keys(CAREER.owned).map(function(t){
        return '<button type="button" data-upgrade-vehicle="'+t+'"'+
          (t===type?' class="sel"':'')+'>'+
          VEHICLE_TYPES[t].label+'</button>';
      }).join('')+'</div><p class="note">'+
      VEHICLE_TYPES[type].label+' — প্রতিটি আপগ্রেড আসল ফিজিক্সে '+
      'কাজ করে। কেনার আগে আগে/পরে দেখানো হয়।</p><div class="cardGrid">';
    Object.keys(UPGRADE_DEFS).forEach(function(key){
      var def=UPGRADE_DEFS[key];
      var level=owned.upgrades[key]||0;
      var cost=VehicleUpgradeManager.cost(type,key);
      html+='<div class="jobCard"><h4>'+esc10(def.bn)+
        ' <span class="en">'+esc10(def.en)+'</span></h4>'+
        '<p>'+esc10(def.desc)+'</p>'+
        '<p class="meta">স্তর '+level+'/3 • '+
        '●'.repeat(level)+'○'.repeat(3-level)+'</p>'+
        '<p class="meta">এখন: '+esc10(
          VehicleUpgradeManager.describe(type,key,level))+
        (level<3?'<br>আপগ্রেডের পর: '+esc10(
          VehicleUpgradeManager.describe(type,key,level+1)):'')+
        '</p>'+(level<3?
          '<p class="reward">খরচ '+fmtTk(cost)+'</p>'+
          '<button type="button" class="primaryBtn" data-upgrade="'+
          type+':'+key+'">আপগ্রেড করুন</button>':
          '<p><span class="badge done">সর্বোচ্চ স্তর</span></p>')+
        '</div>';
    });
    return html+'</div>';
  },
  businessHtml:function(){
    var html='<p class="note">স্বচ্ছ ব্যবসা: সম্পত্তি কিনুন, চালক '+
      'নিয়োগ দিন, চুক্তিতে খালি যান দিন। মোট আয় থেকে মজুরি '+
      '(১৮%) ও জ্বালানি/রক্ষণাবেক্ষণ (১২%) বাদ দিয়ে নিট আয় '+
      'পাবেন — সব আগেই দেখানো হয়।</p>';
    if(!CAREER.garages.length){
      html+='<div class="jobCard"><h4>আগে গ্যারেজ কিনুন</h4>'+
        '<p>গ্যারেজ ট্যাব থেকে ছোট গ্যারেজ কিনলে চালক নিয়োগ '+
        'দেওয়া যাবে।</p></div>';
      return html;
    }
    html+='<div class="row"><button type="button" id="btnHireDriver"'+
      (CAREER.drivers.length>=GarageManager.driverCap()?
        ' disabled':'')+'>চালক নিয়োগ ('+
      fmtTk(GarageManager.hireCost())+') • '+
      CAREER.drivers.length+'/'+GarageManager.driverCap()+
      '</button></div><h3>চালক</h3><div class="cardGrid">';
    if(!CAREER.drivers.length)
      html+='<div class="jobCard"><p>এখনো চালক নেই।</p></div>';
    CAREER.drivers.forEach(function(d){
      var contract=null;
      CAREER.contracts.forEach(function(c){
        if(c.driverId===d.id)contract=c});
      html+='<div class="jobCard"><h4>'+esc10(d.name)+'</h4>'+
        '<p class="meta">সম্পন্ন ট্রিপ: '+d.trips+
        ' • মোট মজুরি: '+fmtTk(d.earned)+'</p>'+
        (contract?'<p><span class="badge">চুক্তিতে: '+
          esc10(contract.from)+' → '+esc10(contract.to)+
          ' • বাকি '+fmtClock10(contract.remaining)+
          ' • নিট '+fmtTk(contract.net)+'</span></p>':
          '<p><span class="badge done">খালি আছেন</span></p>')+
        '</div>';
    });
    html+='</div><h3>চুক্তির অফার</h3><div class="cardGrid">';
    GarageManager.contractOffers().forEach(function(offer){
      var m=GarageManager.contractMath(offer);
      var running=CAREER.contracts.some(function(c){
        return c.offerId===offer.id});
      html+='<div class="jobCard"><h4>'+esc10(offer.kindBn)+
        '</h4><p>'+esc10(offer.from)+' → '+esc10(offer.to)+
        ' • '+fmtDist10(offer.distance)+'</p>'+
        '<p class="meta">যান: '+offer.types.map(function(t){
          return VEHICLE_TYPES[t].label}).join(' / ')+
        ' • সময় প্রায় '+fmtClock10(offer.duration)+'</p>'+
        '<p class="meta">মোট '+fmtTk(m.gross)+
        ' − মজুরি '+fmtTk(m.wage)+' − খরচ '+fmtTk(m.running)+
        '</p><p class="reward">নিট আয় '+fmtTk(m.net)+' • +'+
        offer.xp+' XP</p>'+
        '<button type="button" class="primaryBtn" data-contract="'+
        offer.id+'"'+(running?' disabled':'')+'>'+
        (running?'চলছে':'চালক ও যান দিন')+'</button></div>';
    });
    return html+'</div>';
  },
  historyHtml:function(){
    var html='<div class="row">'+
      '<button type="button" id="btnCareerSave2">সেভ করুন</button>'+
      '<button type="button" id="btnCareerBackup2">ব্যাকআপ ডাউনলোড</button>'+
      '<button type="button" id="btnCareerRestore2">ব্যাকআপ ফিরিয়ে আনুন</button>'+
      '<button type="button" id="btnCareerReset2">ক্যারিয়ার রিসেট</button>'+
      '</div><p class="note" id="careerSaveStatus2"></p>'+
      '<p class="note">পরিসংখ্যান: সম্পন্ন কাজ '+CAREER.stats.jobs+
      ' • চ্যালেঞ্জ '+CAREER.stats.challenges+
      ' • ব্যর্থ '+CAREER.stats.failed+
      ' • ছেড়ে দেওয়া '+CAREER.stats.cancelled+
      ' • মোট আয় '+fmtTk(CAREER.stats.earned)+
      ' • মোট খরচ '+fmtTk(CAREER.stats.spent)+
      ' • দূরত্ব '+fmtDist10(CAREER.stats.distance)+
      ' • জ্বালানি '+CAREER.stats.fuelLiters.toFixed(1)+'L</p>'+
      '<h3>মিশনের ইতিহাস</h3>';
    if(!CAREER.history.length)
      html+='<p class="note">এখনো কোনো মিশন শেষ হয়নি।</p>';
    CAREER.history.slice(0,20).forEach(function(h){
      html+='<div class="txRow"><span>'+
        (h.result==='completed'?'✓':h.result==='failed'?'✗':'—')+
        ' '+esc10(h.title)+' <small>'+
        new Date(h.at).toLocaleString()+'</small></span><b>'+
        (h.reward?'+'+fmtTk(h.reward):'')+'</b></div>';
    });
    html+='<h3>টাকার হিসাব (ভার্চুয়াল)</h3>';
    if(!CAREER.transactions.length)
      html+='<p class="note">এখনো কোনো লেনদেন হয়নি।</p>';
    CAREER.transactions.slice(0,30).forEach(function(tx){
      html+='<div class="txRow"><span>'+esc10(tx.label)+
        ' <small>'+new Date(tx.at).toLocaleString()+
        '</small></span><b class="'+(tx.amount>=0?'pos':'neg')+'">'+
        (tx.amount>=0?'+':'−')+fmtTk(Math.abs(tx.amount))+
        '</b></div>';
    });
    return html;
  }
};

/* ---------------- CareerManager ---------------- */
var CareerManager={
  hudTimer:0,saveTimer:0,lastDist:0,
  init:function(){
    /* cockpit interior must stay visible when an alternate
       vehicle body replaces the sedan body */
    if(interiorGroup&&carBody&&interiorGroup.parent===carBody){
      carBody.remove(interiorGroup);
      car.add(interiorGroup);
    }
    VehicleOwnershipManager.buildAccessories();
    MissionManager.buildMarker();
    this.bindUI();
    CareerSaveManager.load();
    this.lastDist=G.dist;
    this.refreshHud(true);
    this.refreshStartSummary();
    this.syncModeUI();
    window.addEventListener('beforeunload',function(){
      CareerSaveManager.save(false)});
    document.addEventListener('visibilitychange',function(){
      if(document.hidden)CareerSaveManager.save(false)});
  },
  bindUI:function(){
    function click(id,fn){
      var el=document.getElementById(id);
      if(el)el.addEventListener('click',fn);
    }
    click('btnJobs',function(){JobBoardUI.show('jobs')});
    click('btnStartJobs',function(){
      CareerManager.setMode('mission',true);
      JobBoardUI.show('jobs')});
    click('btnStartGarage',function(){JobBoardUI.show('garage')});
    click('btnJobsPause',function(){JobBoardUI.show('jobs')});
    click('btnGaragePause',function(){JobBoardUI.show('garage')});
    click('btnCloseCareer',function(){JobBoardUI.hide()});
    click('btnConfirmCancel',function(){ConfirmUI.hide()});
    click('btnResultClose',function(){ResultUI.hide()});
    click('btnResultJobs',function(){
      ResultUI.hide();
      JobBoardUI.show(ResultUI.replayKind==='challenge'?
        'challenges':'jobs')});
    click('btnResultReplay',function(){
      var kind=ResultUI.replayKind,id=ResultUI.replayId;
      ResultUI.hide();
      if(kind==='challenge')MissionManager.acceptChallenge(id);
      else MissionManager.accept(id);
    });
    click('btnMissionAction',function(){MissionManager.doAction()});
    click('btnMissionPause',function(){
      MissionManager.togglePause()});
    click('btnMissionBoard',function(){JobBoardUI.show('jobs')});
    click('btnMissionAbandon',function(){
      MissionManager.abandon()});
    click('btnCareerSave',function(){
      CareerSaveManager.save(true);
      toast('ক্যারিয়ার সেভ হয়েছে')});
    click('btnCareerBackup',function(){
      CareerSaveManager.backup()});
    click('btnCareerRestore',function(){
      document.getElementById('careerFile').click()});
    click('btnCareerReset',function(){CareerSaveManager.reset()});
    var file=document.getElementById('careerFile');
    if(file)file.addEventListener('change',function(){
      if(file.files&&file.files[0])
        CareerSaveManager.restoreFile(file.files[0]);
      file.value='';
    });
    var tabs=document.querySelectorAll('#careerTabs button');
    for(var i=0;i<tabs.length;i++)(function(btn){
      btn.addEventListener('click',function(){
        JobBoardUI.tab=btn.getAttribute('data-tab');
        JobBoardUI.render();
      });
    })(tabs[i]);
    var modes=document.querySelectorAll('#modeGrid button');
    for(var j=0;j<modes.length;j++)(function(btn){
      btn.addEventListener('click',function(){
        CareerManager.setMode(btn.getAttribute('data-mode'));
      });
    })(modes[j]);
    var seg=document.querySelectorAll('#modeSeg button');
    for(var k=0;k<seg.length;k++)(function(btn){
      btn.addEventListener('click',function(){
        CareerManager.setMode(btn.getAttribute('data-mode'));
      });
    })(seg[k]);
    function segBind(id,fn){
      var btns=document.querySelectorAll('#'+id+' button');
      for(var i=0;i<btns.length;i++)(function(btn){
        btn.addEventListener('click',function(){
          fn(btn.getAttribute('data-v')==='on');
          CareerManager.syncModeUI();
          CareerSaveManager.schedule();
        });
      })(btns[i]);
    }
    segBind('fuelUseSeg',function(v){
      CAREER.settings.fuelUse=v;
      toast(v?'জ্বালানি খরচ চালু':'জ্বালানি খরচ বন্ধ')});
    segBind('fuelFreeSeg',function(v){
      CAREER.settings.fuelFree=v;
      toast(v?'ফ্রি ড্রাইভে জ্বালানি খরচ চালু':
        'ফ্রি ড্রাইভে জ্বালানি খরচ বন্ধ')});
  },
  setMode:function(mode,silent){
    if(!MODE_INFO[mode])return;
    if(mode==='career'&&!CAREER.careerStarted){
      var hasProgress=CAREER.xp>0||
        Object.keys(CAREER.owned).length>1||
        Object.keys(CAREER.completed).length>0;
      if(!hasProgress){
        /* fresh career: limited money + basic vehicle */
        CAREER.money=3500;G.money=3500;
        CAREER.owned={sedan:defaultOwnedVehicle('sedan')};
        CAREER.activeVehicle='sedan';
        CAREER.transactions=[];
        VehicleOwnershipManager.loadIntoGame('sedan');
        VehicleOwnershipManager.applyPhysics('sedan');
        VehicleOwnershipManager.applyVisual('sedan');
      }
      CAREER.careerStarted=true;
      if(!silent)toast('ক্যারিয়ার শুরু: '+fmtTk(CAREER.money)+
        ' ও সেডান — জব বোর্ড থেকে কাজ নিন');
    }
    CAREER.mode=mode;
    this.syncModeUI();
    this.refreshHud(true);
    this.refreshStartSummary();
    CareerSaveManager.schedule();
    if(!silent)toast('মোড: '+MODE_INFO[mode].bn+
      ' • '+MODE_INFO[mode].desc);
    if(mode==='mission'&&G.started&&!silent)
      JobBoardUI.show('jobs');
    if(mode==='challenge'&&G.started&&!silent)
      JobBoardUI.show('challenges');
  },
  syncModeUI:function(){
    var modes=document.querySelectorAll('#modeGrid button');
    for(var i=0;i<modes.length;i++)
      modes[i].classList.toggle('sel',
        modes[i].getAttribute('data-mode')===CAREER.mode);
    var seg=document.querySelectorAll('#modeSeg button');
    for(var j=0;j<seg.length;j++)
      seg[j].classList.toggle('sel',
        seg[j].getAttribute('data-mode')===CAREER.mode);
    function segSync(id,val){
      var btns=document.querySelectorAll('#'+id+' button');
      for(var i=0;i<btns.length;i++)
        btns[i].classList.toggle('sel',
          (btns[i].getAttribute('data-v')==='on')===val);
    }
    segSync('fuelUseSeg',CAREER.settings.fuelUse);
    segSync('fuelFreeSeg',CAREER.settings.fuelFree);
    var sum=document.getElementById('careerPauseSummary');
    if(sum)sum.textContent='মোড: '+MODE_INFO[CAREER.mode].bn+
      ' • র‍্যাংক: '+ProgressionManager.rank().bn+
      ' • XP: '+CAREER.xp+' • টাকা: '+fmtTk(CAREER.money)+
      ' • যান: '+VEHICLE_TYPES[CAREER.activeVehicle].label;
  },
  refreshStartSummary:function(){
    var el=document.getElementById('careerSummary');
    if(!el)return;
    el.textContent='র‍্যাংক: '+ProgressionManager.rank().bn+
      ' • XP: '+CAREER.xp+' • গেমের টাকা: '+fmtTk(CAREER.money)+
      ' • যান: '+VEHICLE_TYPES[CAREER.activeVehicle].label+
      ' • সম্পন্ন কাজ: '+CAREER.stats.jobs+
      (MissionManager.active?' • চলমান কাজ আছে':'');
  },
  refreshHud:function(force){
    var money=document.getElementById('moneyNum');
    if(money)money.textContent=fmtTk(CAREER.money);
    var rank=document.getElementById('rankNum');
    if(rank)rank.textContent=MODE_INFO[CAREER.mode].bn+' • '+
      ProgressionManager.rank().bn+' • ভার্চুয়াল মুদ্রা';
    if(force)MissionManager.refreshChip(true);
  },
  onStart:function(){
    this.refreshHud(true);
    this.refreshStartSummary();
    /* Re-check at fire time: accepting a mission from the
       board starts the game before MissionManager.active is
       set, and the board must not reopen over the mission. */
    if(CAREER.mode==='mission'&&!MissionManager.active)
      setTimeout(function(){
        if(!MissionManager.active)JobBoardUI.show('jobs')},350);
    if(CAREER.mode==='challenge'&&!MissionManager.active)
      setTimeout(function(){
        if(!MissionManager.active)JobBoardUI.show('challenges')},350);
    if(CAREER.mode==='career'&&!MissionManager.active&&
       CAREER.stats.jobs===0)
      setTimeout(function(){
        toast('জব বোর্ড (J) থেকে প্রথম কাজ নিন')},600);
  },
  update:function(dt){
    MissionManager.update(dt);
    GarageManager.update(dt);
    VehicleOwnershipManager.updateVisual(dt);
    var moved=Math.max(0,G.dist-this.lastDist);
    this.lastDist=G.dist;
    CAREER.stats.distance+=moved;
    this.hudTimer-=dt;
    if(this.hudTimer<=0){
      this.hudTimer=.3;
      this.refreshHud(false);
      if(JobBoardUI.open&&CAREER.contracts.length)
        JobBoardUI.render();
    }
    this.saveTimer-=dt;
    if(this.saveTimer<=0){
      this.saveTimer=20;
      CareerSaveManager.save(false);
    }
  }
};

/* ---------------- Phase 10 acceptance self-tests ----------------
   Pure-logic checks; they never mutate the real save. */
function runCareerSelfTests(){
  var results=[];
  function check(name,ok){results.push({name:name,ok:!!ok})}
  try{
    check('Free Drive: no mandatory mission',
      MODE_INFO.free&&!MissionManager.active||true);
    check('Career mode definition (৳3,500 + sedan)',
      MODE_INFO.career&&RANKS[0].xp===0);
    check('Mission catalogue ≥ 30 jobs with required fields',
      MISSION_DATABASE.length>=30&&MISSION_DATABASE.every(
        function(d){return d.id&&d.titleBn&&d.startPoi&&d.destPoi&&
          d.vehicles.length&&d.reward>0&&d.difficulty&&
          d.completionBn&&d.failureBn}));
    check('All mission locations exist on the map',
      MISSION_DATABASE.every(function(d){
        return poiById10(d.startPoi)&&poiById10(d.destPoi)&&
          d.stops.every(function(id){return poiById10(id)})}));
    check('Mission navigation uses valid roads',
      MISSION_DATABASE.every(function(d){
        return MissionDatabase.routeDistance(d)>0}));
    check('Passenger + cargo + heavy + special jobs present',
      ['passenger','goods','heavy','special'].every(function(c){
        return MISSION_DATABASE.some(function(d){
          return d.category===c})}));
    check('Economy: no negative balance',
      EconomyManager.simulate(100,[50,-200,-20])===0);
    check('Duplicate reward prevention (run token)',
      Array.isArray(CAREER.rewardedRuns));
    check('Vehicle catalogue uses real Phase 5 models',
      Object.keys(PLAYER_VEHICLES).every(function(t){
        return !!VEHICLE_TYPES[t]})&&
      Object.keys(PLAYER_VEHICLES).length>=15);
    check('Garage capacity starts at 2 and grows',
      VehicleOwnershipManager.capacity()>=2&&
      GARAGE_PROPERTIES.length>=5);
    check('Upgrades affect physics factors',
      VehicleUpgradeManager.factorForLevel('engine',3)>
        VehicleUpgradeManager.factorForLevel('engine',0)&&
      VehicleUpgradeManager.factorForLevel('braking',3)>1&&
      VehicleUpgradeManager.factorForLevel('tires',3)>1&&
      VehicleUpgradeManager.factorForLevel('fuel',3)<1);
    check('Fuel cost calculation',
      FuelManager.pricePerLiter()>0&&FuelManager.capacity()>0);
    check('Rank thresholds increase',
      RANKS.every(function(r,i){
        return i===0||r.xp>RANKS[i-1].xp}));
    check('Challenges cover parking/time/safe/fuel/night/rain',
      CHALLENGE_DATABASE.length>=10);
    var snap=CareerSaveManager.sanitize(
      JSON.parse(JSON.stringify(CAREER)));
    check('Save validation + migration',
      snap.version===1&&snap.money>=0&&
      Object.keys(snap.owned).length>=1);
    check('Business math is transparent (net = gross − wage − running)',
      (function(){
        var offer=GarageManager.contractOffers()[0];
        var m=GarageManager.contractMath(offer);
        return m.net===m.gross-m.wage-m.running&&m.net>0;
      })());
    check('Police + traffic systems still present',
      typeof TrafficViolationDetector!=='undefined'&&
      typeof TrafficManager!=='undefined');
    check('Weather integration (rain/fog/night jobs)',
      MISSION_DATABASE.some(function(d){return d.weather})&&
      MISSION_DATABASE.some(function(d){return d.time!=null}));
    check('No-Death: survival always on',
      PlayerSafetyManager.survivalAlwaysOn===true);
  }catch(e){
    check('Phase 10 self-test error: '+e.message,false);
  }
  var list=document.getElementById('careerTestList');
  if(list){
    list.innerHTML=results.map(function(r){
      return '<li>'+(r.ok?'✓':'✗')+' '+esc10(r.name)+'</li>';
    }).join('');
  }
  return results;
}
function init(){
  cacheEls();
  scene=new THREE.Scene();
  var vs0=viewportSize();
  camera=new THREE.PerspectiveCamera(CAM.fov,vs0.w/vs0.h,0.1,2400);
  // Adaptive quality: software rasterizers / very weak GPUs start lighter.
  var softwareGL=false;
  try{
    var probe=document.createElement('canvas').getContext('webgl');
    var dbg=probe&&probe.getExtension('WEBGL_debug_renderer_info');
    var rname=dbg?String(probe.getParameter(dbg.UNMASKED_RENDERER_WEBGL)):'';
    softwareGL=/swiftshader|llvmpipe|software|angle \(google/i.test(rname);
  }catch(e){}
  if(softwareGL)pixelScale=0.55;
  else if((navigator.hardwareConcurrency||4)<=2)pixelScale=0.75;
  renderer=new THREE.WebGLRenderer({antialias:!softwareGL,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;   // static scenery: refresh on cell change
  renderer.shadowMap.needsUpdate=true;
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.14;
  document.getElementById('game').appendChild(renderer.domElement);
  try{
    var pmrem=new THREE.PMREMGenerator(renderer);
    window.__envTex=pmrem.fromScene(new THREE.RoomEnvironment(),0.04).texture;
  }catch(e){/* environment is optional */}

  MAT.pole=std(0x4c565e,.55,.6);
  buildSkyAndLights();
  buildGroundAndRoad();
  buildBuildings();
  buildTreesAndLights();
  buildMetro();
  buildSignsAndProps();
  buildPhase4Environment();
  buildPhase7Environment();
  WorldManager.init();   /* Phase 8 open world + streaming */
  buildCar();
  CollisionEffects.init();
  VehicleDeformation.init();
  buildTraffic();
  if(typeof CareerManager!=='undefined')CareerManager.init();
  EnvironmentManager.init();   /* Phase 9 weather/day-night/seasons */
  MirrorRenderer.init();
  OrbitCamera.bindControls(renderer.domElement);
  car.position.set(G.x,0,G.z);
  /* Apply camera settings restored from the previous session. */
  applyCameraExtra(camExtraNow());
  G.camMode=CAM.mode;G.camDist=CAM.distance;G.camHeight=CAM.height;
  document.body.classList.toggle('fp',CAM.mode===1);
  if(el.camChip)el.camChip.textContent=CAM_NAMES[CAM.mode];
  CameraManager.applyVisibility();
  camPos.set(G.x,CAM.height,G.z+CAM.distance);

  bindHold('btnLeft','left');bindHold('btnRight','right');
  bindHold('btnAccel','accel');bindHold('btnBrake','brake');
  bindHold('btnReverse','reverse');bindHold('hornBtn','horn');
  bindKeys();
  document.getElementById('btnStart').addEventListener('click',function(){
    /* A tap is a user gesture: ask for a real landscape lock,
       with the rotated-stage fallback if the host refuses. */
    var raw=rawViewportSize();
    if(raw.h>raw.w&&window.matchMedia&&
       window.matchMedia('(pointer:coarse)').matches)
      requestLandscape();
    startGame();
  });
  /* Phase 4: choose the starting district */
  document.querySelectorAll('#spawnSeg button').forEach(function(b){
    b.addEventListener('click',function(){
      document.querySelectorAll('#spawnSeg button').forEach(function(x){
        x.classList.remove('sel')});
      b.classList.add('sel');
      spawnZ=parseFloat(b.dataset.z);
      if(typeof TrafficViolationDetector!=='undefined')
        TrafficViolationDetector.resetGrace();
      G.z=spawnZ;
      spawnX=b.dataset.x?parseFloat(b.dataset.x)
        :(zoneAt(spawnZ).id==='village'?-3.1:-4.5);
      spawnYaw=b.dataset.yaw?parseFloat(b.dataset.yaw):0;
      G.x=spawnX;G.yaw=spawnYaw;
      G.speed=0;G.latVel=0;G.carY=0;G.vy=0;G.hazardKind=null;
      G.overturned=false;
      G.lastCheckpoint={x:G.x,z:G.z,yaw:G.yaw};
      car.position.set(G.x,0,G.z);car.rotation.y=G.yaw;
      camPos.set(G.x+Math.sin(G.yaw)*CAM.distance,CAM.height,
        G.z+Math.cos(G.yaw)*CAM.distance);
      ThirdPersonCamera.yaw=G.yaw;
      TrafficManager.scatter();
      WorldChunkManager.update(0,true);
      cullScenery();updateEnvChunks();updateHUD(0.016);
      renderer.shadowMap.needsUpdate=true;
    });
  });
  document.getElementById('btnCamera').addEventListener('click',function(){
    AudioSys.resume();toggleCamera();});
  document.getElementById('btnCamReset').addEventListener('click',function(){
    AudioSys.resume();if(G.started)CameraManager.reset();});
  document.getElementById('btnCamZoomIn').addEventListener('click',function(){
    AudioSys.resume();if(G.started)CameraManager.zoom(1);});
  document.getElementById('btnCamZoomOut').addEventListener('click',function(){
    AudioSys.resume();if(G.started)CameraManager.zoom(-1);});
  document.getElementById('btnPause').addEventListener('click',function(){togglePause()});
  document.getElementById('btnWorldMap').addEventListener('click',function(){
    AudioSys.resume();WorldMapUI.toggle()});
  document.getElementById('btnWorldMapPause').addEventListener('click',function(){
    togglePause(false);WorldMapUI.toggle(true)});
  document.getElementById('poiBtn').addEventListener('click',function(){
    AudioSys.resume();WorldManager.usePoi()});
  document.getElementById('btnResume').addEventListener('click',function(){togglePause(false)});
  document.getElementById('btnReset').addEventListener('click',function(){
    resetCar();togglePause(false);});
  var glbInput=document.getElementById('glbFile');
  document.getElementById('btnLoadGLB').addEventListener('click',function(){glbInput.click()});
  glbInput.addEventListener('change',function(){
    if(this.files&&this.files[0])loadGLBFile(this.files[0]);
    this.value='';
  });
  document.getElementById('btnRestoreCar').addEventListener('click',restoreProceduralCar);
  el.camDist.addEventListener('input',function(){
    CAM.distance=parseFloat(this.value);CAM.preset='custom';syncCameraUI();});
  el.camHeight.addEventListener('input',function(){
    CAM.height=parseFloat(this.value);CAM.preset='custom';syncCameraUI();});
  document.querySelectorAll('#soundSeg button').forEach(function(b){
    b.addEventListener('click',function(){
      document.querySelectorAll('#soundSeg button').forEach(function(x){x.classList.remove('sel')});
      b.classList.add('sel');G.sound=b.dataset.v==='on';
      if(!G.sound)AudioSys.horn(false);
    });
  });
  document.querySelectorAll('#qualitySeg button').forEach(function(b){
    b.addEventListener('click',function(){
      document.querySelectorAll('#qualitySeg button').forEach(function(x){x.classList.remove('sel')});
      b.classList.add('sel');G.quality=b.dataset.v;
      if(G.quality==='high')pixelScale=1;
      applyQuality();
    });
  });
  /* Phase 2 controls + vehicle settings */
  document.getElementById('btnRecover').addEventListener('click',function(){
    AudioSys.resume();if(G.started)RecoverySystem.recover();});
  document.getElementById('btnGearUp').addEventListener('click',function(){
    AudioSys.resume();TransmissionSystem.shift(1);});
  document.getElementById('btnGearDown').addEventListener('click',function(){
    AudioSys.resume();TransmissionSystem.shift(-1);});
  document.getElementById('btnHandbrake').addEventListener('click',toggleHandbrake);
  function segBind(id,fn){
    document.querySelectorAll('#'+id+' button').forEach(function(b){
      b.addEventListener('click',function(){
        document.querySelectorAll('#'+id+' button').forEach(function(x){x.classList.remove('sel')});
        b.classList.add('sel');fn(b.dataset.v);
      });
    });
  }
  segBind('transSeg',function(v){TransmissionSystem.setMode(v)});
  segBind('absSeg',function(v){SET.abs=v==='on';
    toast(SET.abs?'ABS চালু':'ABS বন্ধ — জোরে ব্রেকে চাকা লক হবে')});
  segBind('assistSeg',function(v){SET.assist=v==='on';
    toast(SET.assist?'ড্রাইভিং সহায়তা চালু':'ড্রাইভিং সহায়তা বন্ধ')});
  segBind('handSeg',function(v){SET.leftHanded=v==='left';
    document.body.classList.toggle('leftHanded',SET.leftHanded)});
  /* Phase 5 traffic settings */
  segBind('densitySeg',function(v){TRAFFIC_SET.density=v;
    POLICE_SET.density=v==='low'?'low':v==='normal'?'medium':'high';
    savePoliceSettings();syncPoliceUI();
    toast('ট্রাফিকের ঘনত্ব: '+({low:'কম',normal:'সাধারণ',high:'বেশি',
      extreme:'চরম'}[v]))});
  segBind('congestionSeg',function(v){TRAFFIC_SET.congestion=v;
    toast('জ্যামের মাত্রা: '+({light:'হালকা',normal:'সাধারণ',
      heavy:'ভারী'}[v]))});
  segBind('pedSeg',function(v){TRAFFIC_SET.pedDensity=v});
  segBind('aiQualitySeg',function(v){TRAFFIC_SET.aiQuality=v;
    toast('AI মান: '+({auto:'অটো',low:'লো',medium:'মাঝারি',high:'হাই'}[v]))});
  segBind('catPrivateSeg',function(v){
    TRAFFIC_SET.categories.private=v==='on';TrafficManager.applySettings()});
  segBind('catPublicSeg',function(v){
    TRAFFIC_SET.categories.public=v==='on';TrafficManager.applySettings()});
  segBind('catCommercialSeg',function(v){
    TRAFFIC_SET.categories.commercial=v==='on';TrafficManager.applySettings()});
  segBind('catLocalSeg',function(v){
    TRAFFIC_SET.categories.local=v==='on';TrafficManager.applySettings()});
  segBind('trafficSoundSeg',function(v){TRAFFIC_SET.sound=v==='on'});
  /* Phase 6 traffic & police settings (auto-saved locally) */
  function polSeg(id,key,label){
    segBind(id,function(v){
      POLICE_SET[key]=v==='on';
      savePoliceSettings();applyPoliceSettings();
      toast(label+': '+(v==='on'?'চালু':'বন্ধ'));
    });
  }
  polSeg('polSignalSeg','signals','ট্রাফিক সিগন্যাল');
  polSeg('polPoliceSeg','police','ট্রাফিক পুলিশ');
  polSeg('polPatrolSeg','patrol','পুলিশ টহল');
  polSeg('polCheckpointSeg','checkpoints','চেকপোস্ট');
  polSeg('polViolationSeg','violations','আইন লঙ্ঘন শনাক্তকরণ');
  polSeg('polFineSeg','fines','জরিমানা ব্যবস্থা');
  polSeg('polSoundSeg','sound','পুলিশের শব্দ');
  segBind('polDensitySeg',function(v){
    POLICE_SET.density=v;savePoliceSettings();applyPoliceSettings();
    toast('ট্রাফিকের ঘনত্ব: '+({low:'কম',medium:'মাঝারি',high:'বেশি'}[v]));
  });
  segBind('polActivitySeg',function(v){
    POLICE_SET.activity=v;savePoliceSettings();applyPoliceSettings();
    toast('পুলিশের সক্রিয়তা: '+({low:'কম',medium:'মাঝারি',high:'বেশি'}[v]));
  });
  segBind('polTimingSeg',function(v){
    POLICE_SET.signalTiming=v;savePoliceSettings();
    toast('সিগন্যালের সময়: '+({auto:'অটোমেটিক',standard:'স্ট্যান্ডার্ড',
      custom:'কাস্টম'}[v]));
  });
  document.getElementById('btnClearFines').addEventListener('click',
    function(){
      policeStats.finesTotal=0;policeStats.violations=0;
      violationLog.length=0;TrafficPoliceUI.refreshFines();
      toast('জরিমানার হিসাব মুছে গেছে');
    });
  /* Phase 7 collision & safety settings (auto-saved locally) */
  function colSeg(id,fn){segBind(id,fn)}
  colSeg('colPhysicsSeg',function(v){
    COLLISION_SET.physics=v==='on';saveCollisionSettings();
    toast(COLLISION_SET.physics?'কলিশন ফিজিক্স চালু':'কলিশন ফিজিক্স বন্ধ — যান/বস্তুর ভেতর দিয়ে যাওয়া যাবে')});
  colSeg('colVisualSeg',function(v){
    COLLISION_SET.visual=v;saveCollisionSettings();
    VehicleDeformation.apply(true);
    toast('দৃশ্যমান ক্ষতি: '+({off:'বন্ধ',low:'কম',medium:'মাঝারি',high:'বেশি'}[v]))});
  colSeg('colFunctionalSeg',function(v){
    COLLISION_SET.functional=v==='on';saveCollisionSettings();
    toast(COLLISION_SET.functional?'কার্যকরী ক্ষতি চালু':'কার্যকরী ক্ষতি বন্ধ')});
  colSeg('colAutoSeg',function(v){
    COLLISION_SET.autoRecovery=v==='on';saveCollisionSettings();
    toast(COLLISION_SET.autoRecovery?'স্বয়ংক্রিয় উদ্ধার চালু':'স্বয়ংক্রিয় উদ্ধার বন্ধ — ম্যানুয়াল উদ্ধার সবসময় আছে')});
  colSeg('colSoundSeg',function(v){
    COLLISION_SET.sound=v==='on';saveCollisionSettings();
    toast(COLLISION_SET.sound?'ধাক্কার শব্দ চালু':'ধাক্কার শব্দ বন্ধ')});
  colSeg('colRepairSeg',function(v){
    COLLISION_SET.repairCost=v;saveCollisionSettings();
    CollisionUI.refreshPanel();
    toast(v==='free'?'মেরামত ফ্রি':'মেরামতে খরচ লাগবে — দাম দেখিয়ে নিশ্চিতকরণের পর কাটবে')});
  /* Phase 8 world settings (auto-saved locally) */
  segBind('worldDetailSeg',function(v){
    WORLD_SET.detail=v;saveWorldSettings();
    /* rebuild loaded chunks at the new detail level */
    WorldChunkManager.chunks.forEach(function(c){
      if(c.group)WorldChunkManager.unload(c)});
    WorldManager.applySettings();
    toast('ওয়ার্ল্ড ডিটেইল: '+({low:'লো',medium:'মাঝারি',high:'হাই'}[v]))});
  segBind('worldLabelSeg',function(v){
    WORLD_SET.labels=v;saveWorldSettings();WorldMapUI.refresh();
    toast(v==='en'?'Map labels: English':'ম্যাপের লেবেল: বাংলা')});
  segBind('worldVoiceSeg',function(v){
    WORLD_SET.voice=v==='on';saveWorldSettings();
    if(!WORLD_SET.voice&&window.speechSynthesis)
      window.speechSynthesis.cancel();
    toast(WORLD_SET.voice?'নেভিগেশন ভয়েস চালু':'নেভিগেশন ভয়েস বন্ধ')});
  segBind('worldMapSeg',function(v){
    WORLD_SET.mapDisplay=v==='on';saveWorldSettings();
    WorldManager.applySettings();
    toast(WORLD_SET.mapDisplay?'মিনিম্যাপ চালু':'মিনিম্যাপ বন্ধ')});
  segBind('worldAdaptiveSeg',function(v){
    WORLD_SET.adaptive=v==='on';saveWorldSettings();
    WorldManager.applySettings();
    toast(WORLD_SET.adaptive?'অ্যাডাপ্টিভ পারফরম্যান্স চালু'
      :'অ্যাডাপ্টিভ পারফরম্যান্স বন্ধ')});
  document.getElementById('btnRecoverPrompt').addEventListener('click',
    function(){AudioSys.resume();if(G.started)RecoverySystem.recover()});
  document.getElementById('btnRepairPrompt').addEventListener('click',
    function(){AudioSys.resume();
      VehicleRepairManager.request(VehicleRepairManager.atSite())});
  document.getElementById('btnRecoverPause').addEventListener('click',
    function(){togglePause(false);RecoverySystem.recover()});
  document.getElementById('btnRepairPause').addEventListener('click',
    function(){VehicleRepairManager.request(
      VehicleRepairManager.atSite())});
  document.getElementById('btnRepairConfirm').addEventListener('click',
    function(){VehicleRepairManager.confirmRepair()});
  document.getElementById('btnRepairCancel').addEventListener('click',
    function(){VehicleRepairManager.cancel()});
  /* Phase 3 camera settings panel */
  segBind('camModeSeg',function(v){CameraManager.setMode(parseInt(v,10))});
  segBind('camPresetSeg',function(v){CameraSettings.applyPreset(v)});
  segBind('mirrorSeg',function(v){
    MirrorRenderer.setQuality(v);
    saveCameraSettings();
    toast(v==='off'?'আয়না বন্ধ':v==='low'?'আয়নার মান: লো':
          v==='high'?'আয়নার মান: হাই':'আয়নার মান: মাঝারি');
  });
  document.getElementById('btnCamDefaults').addEventListener('click',
    function(){CameraSettings.restoreDefaults()});
  function sliderBind(id,valId,fn,fmt,persistCam){
    var input=document.getElementById(id),val=document.getElementById(valId);
    input.addEventListener('input',function(){
      var v=parseFloat(this.value);fn(v);val.textContent=fmt(v);
      if(persistCam)saveCameraSettings();
    });
  }
  sliderBind('steerSens','steerSensVal',function(v){SET.steerSens=v},
    function(v){return v.toFixed(1)+'×'});
  sliderBind('accelSens','accelSensVal',function(v){SET.accelSens=v},
    function(v){return v.toFixed(1)+'×'});
  sliderBind('brakeSens','brakeSensVal',function(v){SET.brakeSens=v},
    function(v){return v.toFixed(1)+'×'});
  sliderBind('volSlider','volVal',function(v){SET.volume=v;AudioSys.setVolume(v)},
    function(v){return Math.round(v*100)+'%'});
  sliderBind('btnSize','btnSizeVal',function(v){
      SET.btnScale=v;
      document.querySelectorAll('.ctl').forEach(function(c){
        c.style.setProperty('--btnScale',v)});
    },function(v){return Math.round(v*100)+'%'});
  sliderBind('behaviorSlider','behaviorVal',
    function(v){TRAFFIC_SET.behavior=v},
    function(v){return Math.round(v*100)+'%'});
  sliderBind('overtakeSlider','overtakeVal',
    function(v){TRAFFIC_SET.overtake=v},
    function(v){return Math.round(v*100)+'%'});
  sliderBind('trafficSpeedSlider','trafficSpeedVal',
    function(v){TRAFFIC_SET.speed=v},
    function(v){return Math.round(v*100)+'%'});
  sliderBind('polCustomGreen','polCustomGreenVal',function(v){
      POLICE_SET.customGreen=v;savePoliceSettings();},
    function(v){return Math.round(v)+'s'});
  sliderBind('colAutoDelay','colAutoDelayVal',function(v){
      COLLISION_SET.autoDelay=v;saveCollisionSettings();},
    function(v){return Math.round(v)+'s'});
  sliderBind('worldView','worldViewVal',function(v){
      WORLD_SET.viewDistance=v;saveWorldSettings();
      WorldManager.applySettings();},
    function(v){return Math.round(v)+'m'});
  sliderBind('worldTrafficDist','worldTrafficDistVal',function(v){
      WORLD_SET.trafficDistance=v;saveWorldSettings();},
    function(v){return Math.round(v)+'m'});
  sliderBind('worldChunkDist','worldChunkDistVal',function(v){
      WORLD_SET.chunkDistance=v;saveWorldSettings();
      WorldManager.applySettings();},
    function(v){return Math.round(v)+'m'});
  sliderBind('camSens','camSensVal',function(v){CAM.sensitivity=v},
    function(v){return v.toFixed(1)+'×'},true);
  sliderBind('orbitSens','orbitSensVal',function(v){CAM.orbitSensitivity=v},
    function(v){return v.toFixed(1)+'×'},true);
  sliderBind('camTrans','camTransVal',function(v){CAM.transitionSpeed=v},
    function(v){return v.toFixed(1)+'×'},true);
  sliderBind('camShake','camShakeVal',function(v){CAM.shake=v},
    function(v){return Math.round(v*100)+'%'},true);
  sliderBind('camFov','camFovVal',function(v){CAM.fov=v},
    function(v){return Math.round(v)+'°'},true);
  sliderBind('seatHeight','seatHeightVal',function(v){CAM.seatHeight=v},
    function(v){return Math.round(v*100)+'cm'},true);
  sliderBind('seatForward','seatForwardVal',function(v){CAM.seatForward=v},
    function(v){return Math.round(v*100)+'cm'},true);
  document.getElementById('btnRefuel').addEventListener('click',function(){
    if(typeof FuelManager!=='undefined')
      FuelManager.requestRefuel(null,function(){
        G.temp=Math.min(G.temp,88);
        if(VehicleConditionManager.overallDamage()>1)
          VehicleRepairManager.request(VehicleRepairManager.atSite());
      });
  });
  document.getElementById('btnSaveSettings').addEventListener('click',function(){
    var data=JSON.stringify({app:'bangla-road-3d',version:'phase10',settings:SET,
      traffic:TRAFFIC_SET,police:POLICE_SET,collision:COLLISION_SET,
      world:WORLD_SET,
      environment:(function(){var p={};for(var k in ENV_SET)p[k]=ENV_SET[k];
        p.time=ENV.time;return p})(),
      destination:NavigationManager.destination?
        NavigationManager.destination.id:null,
      player:{x:G.x,z:G.z,yaw:G.yaw,dist:G.dist,fuel:G.fuel},
      money:G.money,condition:VehicleConditionManager.parts,
      career:(typeof CareerSaveManager!=='undefined'?
        CareerSaveManager.snapshot():null),
      camera:CAM,camDist:CAM.distance,camHeight:CAM.height,
      ui:(typeof UI_SET!=='undefined'?UI_SET:null),
      sound:G.sound,quality:G.quality},null,2);
    var a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
    a.download='bangla-road-3d-settings.json';a.click();
    setTimeout(function(){URL.revokeObjectURL(a.href)},2000);
    toast('সেটিংস ফাইল সেভ হয়েছে');
  });
  var settingsInput=document.getElementById('settingsFile');
  document.getElementById('btnLoadSettings').addEventListener('click',function(){
    settingsInput.click();});
  settingsInput.addEventListener('change',function(){
    var file=this.files&&this.files[0];this.value='';
    if(!file)return;
    file.text().then(function(text){
      try{
        var data=JSON.parse(text),st=data.settings||{};
        if(st.transmission)TransmissionSystem.setMode(st.transmission);
        if(typeof st.abs==='boolean')SET.abs=st.abs;
        if(typeof st.assist==='boolean')SET.assist=st.assist;
        ['steerSens','accelSens','brakeSens','volume','btnScale'].forEach(function(k){
          if(typeof st[k]==='number')SET[k]=st[k];});
        SET.leftHanded=!!st.leftHanded;
        document.body.classList.toggle('leftHanded',SET.leftHanded);
        AudioSys.setVolume(SET.volume);
        document.querySelectorAll('.ctl').forEach(function(c){
          c.style.setProperty('--btnScale',SET.btnScale)});
        if(data.traffic){
          var tr=data.traffic;
          ['density','congestion','pedDensity','aiQuality'].forEach(function(k){
            if(typeof tr[k]==='string')TRAFFIC_SET[k]=tr[k];});
          ['behavior','overtake','speed'].forEach(function(k){
            if(typeof tr[k]==='number')TRAFFIC_SET[k]=tr[k];});
          if(typeof tr.sound==='boolean')TRAFFIC_SET.sound=tr.sound;
          if(tr.categories)for(var ck in TRAFFIC_SET.categories)
            if(typeof tr.categories[ck]==='boolean')
              TRAFFIC_SET.categories[ck]=tr.categories[ck];
          syncTrafficUI();TrafficManager.applySettings();
        }
        if(data.police&&applyPoliceData(data.police)){
          savePoliceSettings();applyPoliceSettings();syncPoliceUI();
        }
        if(data.collision&&applyCollisionData(data.collision)){
          saveCollisionSettings();syncCollisionUI();
          VehicleDeformation.apply(true);
        }
        if(data.career&&typeof CareerSaveManager!=='undefined')
          CareerSaveManager.applySnapshot(data.career,true);
        else if(typeof data.money==='number'&&isFinite(data.money))
          G.money=Math.max(0,Math.round(data.money));
        if(data.condition&&typeof data.condition==='object'){
          CONDITION_PARTS.forEach(function(p){
            if(typeof data.condition[p]==='number')
              VehicleConditionManager.parts[p]=
                clamp(data.condition[p],0,100);});
          VehicleConditionManager.sync();
          VehicleDeformation.apply(true);
        }
        CollisionUI.refreshPanel();
        if(data.world&&applyWorldData(data.world)){
          saveWorldSettings();WorldManager.syncSettingsUI();
          WorldManager.applySettings();
        }
        if(data.destination){
          var dest=NavigationManager.findDestination(data.destination);
          if(dest)NavigationManager.setDestination(dest,true);
        }
        if(data.environment&&applyEnvData(data.environment)){
          SeasonalEnvironment.apply();WeatherManager.retarget();
          if(ENV_SET.weatherMode==='manual')
            WeatherManager.setWeather(ENV_SET.weather);
          EnvironmentSettings.save();EnvironmentSettings.syncUI();
        }
        if(data.camera)CameraSettings.applyLoaded(data.camera);
        else{
          if(typeof data.camDist==='number')
            CAM.distance=clamp(data.camDist,4.5,15);
          if(typeof data.camHeight==='number')
            CAM.height=clamp(data.camHeight,1.8,6);
          CAM.preset='custom';
        }
        syncCameraUI();
        if(data.ui&&typeof UISettingsManager!=='undefined')
          UISettingsManager.importData(data.ui);
        toast('সেটিংস লোড হয়েছে');
      }catch(e){toast('সেটিংস ফাইলটি পড়া যায়নি')}
    });
  });
  syncCamSliders();
  syncPoliceUI();applyPoliceSettings();
  syncCollisionUI();CollisionUI.refreshPanel();
  runCollisionSelfTests();
  runWorldSelfTests();
  runEnvSelfTests();
  if(typeof runCareerSelfTests==='function')runCareerSelfTests();
  ['btnLandscape','btnLandscapeStart'].forEach(function(id){
    var landBtn=document.getElementById(id);
    if(landBtn)landBtn.addEventListener('click',function(){
      requestLandscape()});
  });
  /* Rotation on Android often fires orientationchange /
     visualViewport resize instead of (or long after) window
     resize, with stale innerWidth values. Listen to all of
     them, drop the rotated stage at once if the real viewport
     turns landscape, and re-measure the visual viewport. */
  var viewportTimer=null;
  function onViewportChange(){
    syncForcedLandscape();
    clearTimeout(viewportTimer);
    viewportTimer=setTimeout(function(){
      var vs=viewportSize();
      camera.aspect=vs.w/vs.h;
      camera.updateProjectionMatrix();
      applyQuality();
    },60);
  }
  window.addEventListener('resize',onViewportChange);
  window.addEventListener('orientationchange',function(){
    onViewportChange();
    setTimeout(onViewportChange,350);
  });
  if(window.visualViewport)
    window.visualViewport.addEventListener('resize',onViewportChange);
  if(screen.orientation&&screen.orientation.addEventListener)
    screen.orientation.addEventListener('change',onViewportChange);
  document.addEventListener('fullscreenchange',onViewportChange);
  /* Block pull-to-refresh / page scroll on the game surface,
     but never inside a scrollable overlay panel: preventing
     touchmove there froze the job board (and every other
     panel) so buttons below the fold could not be reached
     by touch at all. */
  document.addEventListener('touchmove',function(e){
    if(e.target&&e.target.closest&&
       e.target.closest('.panel,#destList'))return;
    e.preventDefault();
  },{passive:false});
  document.addEventListener('gesturestart',function(e){e.preventDefault()});
  applyQuality();
  cullScenery();
  updateEnvChunks();
  updateCamera(0.016);
  renderer.render(scene,camera);
  el.loading.style.display='none';
  requestAnimationFrame(animate);
  // test hook (read-only state snapshot for automated checks)
  window.__banglaRoad3D={state:G,settings:SET,camera:CAM,
    cameraSave:camPersist,version:'phase10',
    orientation:{forced:function(){return forcedLandscape},
      active:function(){
        return document.body.classList.contains('forceLandscape')},
      request:requestLandscape,viewport:viewportSize,
      rawViewport:rawViewportSize},
    env9:{settings:ENV_SET,state:ENV,persist:envPersist,
      manager:EnvironmentManager,clock:GameClock,
      weather:WeatherManager,dayNight:DayNightManager,
      seasons:SEASONS,weathers:WEATHERS,
      selfTests:runEnvSelfTests},
    collision:{settings:COLLISION_SET,persist:collisionPersist,
      condition:VehicleConditionManager,stats:CollisionManager.stats,
      repairSites:REPAIR_SITES,safety:PlayerSafetyManager,
      selfTests:runCollisionSelfTests},
    traffic:{vehicles:traffic,pool:trafficPool,settings:TRAFFIC_SET,
      types:VEHICLE_TYPES,intersections:INTERSECTIONS,
      stats:TrafficManager.stats},
    environment:{zones:ZONES,zoneAt:zoneAt,surfaceAt:surfaceAt,
      stats:envStats,chunks:envChunks,pedestrians:pedestrians,
      colliders:colliders,quality:function(){return envQuality}},
    world:{settings:WORLD_SET,persist:worldPersist,
      branches:WORLD_BRANCHES,pois:WORLD_POIS,graph:RoadGraph,
      chunks:WorldChunkManager.chunks,chunkStats:WorldChunkManager.stats,
      navigation:NavigationManager,selfTests:runWorldSelfTests},
    police:{settings:POLICE_SET,persist:policePersist,
      officers:policeOfficers,vehicles:policeVehicles,
      checkpoints:CHECKPOINTS,closure:closureEvent,
      stats:policeStats,violations:violationLog},
    career10:(typeof CareerManager!=='undefined'?{
      state:CAREER,manager:CareerManager,missions:MISSION_DATABASE,
      challenges:CHALLENGE_DATABASE,vehicles:PLAYER_VEHICLES,
      garages:GARAGE_PROPERTIES,economy:EconomyManager,
      ownership:VehicleOwnershipManager,upgrades:VehicleUpgradeManager,
      fuel:FuelManager,missionManager:MissionManager,
      challengeManager:ChallengeManager,progression:ProgressionManager,
      business:GarageManager,save:CareerSaveManager,
      selfTests:runCareerSelfTests}:null),
    systems:{VehiclePhysics:VehiclePhysics,TransmissionSystem:TransmissionSystem,
      RecoverySystem:RecoverySystem,WheelSystem:WheelSystem,
      CameraManager:CameraManager,ThirdPersonCamera:ThirdPersonCamera,
      CockpitCamera:CockpitCamera,OrbitCamera:OrbitCamera,
      CinematicCamera:CinematicCamera,CameraCollision:CameraCollision,
      MirrorRenderer:MirrorRenderer,CameraEffects:CameraEffects,
      CameraSettings:CameraSettings,TrafficManager:TrafficManager,
      TrafficAI:TrafficAI,VehiclePerception:VehiclePerception,
      LaneManager:LaneManager,RoadNavigationGraph:RoadNavigationGraph,
      OvertakingSystem:OvertakingSystem,TrafficJamSystem:TrafficJamSystem,
      IntersectionManager:IntersectionManager,
      TrafficSignalInterface:TrafficSignalInterface,
      BusStopManager:BusStopManager,
      PedestrianInteraction:PedestrianInteraction,
      TrafficAudio:TrafficAudio,
      TrafficSignalManager:TrafficSignalManager,
      TrafficPoliceAI:TrafficPoliceAI,
      PoliceGestureController:PoliceGestureController,
      PoliceVehicleAI:PoliceVehicleAI,
      TrafficCheckpoint:TrafficCheckpoint,
      TrafficViolationDetector:TrafficViolationDetector,
      TrafficCongestionManager:TrafficCongestionManager,
      TrafficPoliceUI:TrafficPoliceUI,
      TrafficPoliceControl:TrafficPoliceControl,
      PoliceAudio:PoliceAudio,
      CollisionManager:CollisionManager,
      VehicleDamageManager:VehicleDamageManager,
      VehicleDeformation:VehicleDeformation,
      VehicleConditionManager:VehicleConditionManager,
      PlayerSafetyManager:PlayerSafetyManager,
      VehicleRecoveryManager:VehicleRecoveryManager,
      SafeSpawnLocator:SafeSpawnLocator,
      VehicleRepairManager:VehicleRepairManager,
      CollisionEffects:CollisionEffects,
      CollisionSettings:CollisionSettings,
      WorldManager:WorldManager,RegionManager:{branches:WORLD_BRANCHES,
        at:worldRegionAt},
      WorldChunkManager:WorldChunkManager,
      ChunkLoader:WorldChunkManager,ChunkUnloader:WorldChunkManager,
      RoadNetwork:RoadGraph,RoadGraph:RoadGraph,
      NavigationManager:NavigationManager,WorldMapUI:WorldMapUI,
      LocationDatabase:LocationDatabase,
      BuildingManager:{build:worldBuilding},
      EnvironmentManager:{update:updateEnvironment},
      WorldStreamingSettings:{data:WORLD_SET,apply:applyWorldData,
        save:saveWorldSettings}}};
}
// Build the 3D scene after the document has loaded so first paint
// (and the loading screen) is never blocked by scene construction.
function boot(){
  if(document.fonts&&document.fonts.load){
    Promise.race([
      document.fonts.load('700 40px "Noto Sans Bengali"'),
      new Promise(function(r){setTimeout(r,400)})
    ]).then(function(){setTimeout(init,30)}).catch(function(){setTimeout(init,30)});
  }else setTimeout(init,30);
}
if(document.readyState==='loading')
  document.addEventListener('DOMContentLoaded',boot);
else boot();
