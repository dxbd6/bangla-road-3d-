
/* ---------------- World ---------------- */
var scene,camera,renderer,sunLight,hemiLight;
var cullList=[];      // {obj,z} distance-culled scenery
var clouds=[],train=null,trainZ=760;
/* Phase 4 environment systems: 100m scenery chunks shown/hidden
   by distance (chunk loading), animated props, pedestrians and
   quality-tagged detail groups (LOW/MEDIUM/HIGH). */
var envChunks=[];           // {group,z0,z1}
var envStats={buildings:0,shops:0,houses:0,trees:0,props:0,pedestrians:0,stalls:0};
var pedestrians=[];         // animated people (safe, off carriageway)
var animatedProps=[];       // {obj,kind,phase,base} flags/clothes/boats/crane
var waterMats=[];           // scrolling water surfaces
var detailGroups={medium:[],high:[]};
var envQuality='auto';
/* Phase 2 world data for CollisionSystem / SuspensionSystem */
var colliders=[];     // static circles {x,z,r,label}
var speedBumps=[560,300,-255,-690];           // z positions, both carriageways
var potholes=[{x:-6.2,z:505,r:0.85},{x:5.4,z:265,r:0.8},{x:-3.4,z:-320,r:0.9},
              {x:7.6,z:-560,r:0.85},{x:-8.1,z:700,r:0.8},{x:3.8,z:-120,r:0.75}];
var traffic=[];       // simple AI / parked vehicles {group,x,z,yaw,speed,lane,dir,parked,wheels}
var MAT={};
function std(color,rough,metal,extra){
  var m=new THREE.MeshStandardMaterial({color:color,roughness:rough==null?.85:rough,metalness:metal||0});
  if(extra)for(var k in extra){
    if(k==='emissive')m.emissive=new THREE.Color(extra[k]);
    else m[k]=extra[k];
  }
  return m;
}
function box(w,h,d,mat,x,y,z,parent,shadow){
  var m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
  m.position.set(x||0,y||0,z||0);
  if(shadow!==false){m.castShadow=true;m.receiveShadow=true}
  (parent||scene).add(m);
  return m;
}
function cyl(rt,rb,h,mat,x,y,z,parent,seg){
  var m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||10),mat);
  m.position.set(x||0,y||0,z||0);m.castShadow=true;m.receiveShadow=true;
  (parent||scene).add(m);return m;
}

/* Shared-material cache + chunk helpers (Phase 4). Reusing
   geometries/materials keeps draw calls and memory low. */
var _matCache={},_geoCache={};
function mat(color,rough,metal){
  var k=color+'|'+(rough==null?.85:rough)+'|'+(metal||0);
  if(!_matCache[k])_matCache[k]=std(color,rough,metal);
  return _matCache[k];
}
function chunkGroup(z){
  var idx=clamp(Math.floor((z+ROAD_LEN/2)/100),0,15);
  if(!envChunks[idx]){
    var g=new THREE.Group();g.name='envChunk'+idx;scene.add(g);
    envChunks[idx]={group:g,z0:-ROAD_LEN/2+idx*100,z1:-ROAD_LEN/2+(idx+1)*100};
  }
  return envChunks[idx].group;
}
function envAdd(obj,z,detail){
  chunkGroup(z).add(obj);
  if(detail==='medium')detailGroups.medium.push(obj);
  if(detail==='high')detailGroups.high.push(obj);
  return obj;
}
function addCollider(x,z,r,label){colliders.push({x:x,z:z,r:r,label:label})}
function signBoard(lines,bg,fg,w,h){
  var tex=boardTexture(lines,bg,fg);
  var m=new THREE.Mesh(new THREE.PlaneGeometry(w||3,h||1.8),
    new THREE.MeshStandardMaterial({map:tex,
      roughness:.6,side:THREE.DoubleSide,
      emissive:0xffffff,emissiveMap:tex,emissiveIntensity:.04}));
  if(typeof envSignMats!=='undefined')envReg(envSignMats,m.material);
  return m;
}

function buildSkyAndLights(){
  scene.fog=new THREE.Fog(0xcfe4ef,150,520);
  var skyGeo=new THREE.SphereGeometry(820,24,14);
  var skyMat=new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,fog:false,
    uniforms:{top:{value:new THREE.Color(0x2e7cc4)},
      mid:{value:new THREE.Color(0x8ec8ea)},
      bot:{value:new THREE.Color(0xe6f2f5)}},
    vertexShader:'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:'uniform vec3 top;uniform vec3 mid;uniform vec3 bot;varying vec3 vP;'+
      'void main(){float t=clamp(normalize(vP).y,0.0,1.0);'+
      'vec3 c=t<0.22?mix(bot,mid,t/0.22):mix(mid,top,pow((t-0.22)/0.78,0.75));'+
      'gl_FragColor=vec4(c,1.0);}'
  });
  var sky=new THREE.Mesh(skyGeo,skyMat);sky.frustumCulled=false;scene.add(sky);
  skyUniforms=skyMat.uniforms;skyMesh=sky;   /* Phase 9 day-night */

  hemiLight=new THREE.HemisphereLight(0xcfe8ff,0x6a7a5e,1.05);scene.add(hemiLight);
  ambientLightRef=new THREE.AmbientLight(0xffffff,0.28);
  scene.add(ambientLightRef);
  sunLight=new THREE.DirectionalLight(0xfff2d8,2.5);
  sunLight.castShadow=true;
  sunLight.shadow.mapSize.set(1024,1024);
  var sc=sunLight.shadow.camera;
  sc.left=-75;sc.right=75;sc.top=75;sc.bottom=-75;sc.near=10;sc.far=340;
  sunLight.shadow.bias=-0.0006;
  scene.add(sunLight);scene.add(sunLight.target);

  var ct=cloudTexture();
  for(var i=0;i<14;i++){
    var sp=new THREE.Sprite(new THREE.SpriteMaterial({map:ct,transparent:true,opacity:rr(.55,.95),depthWrite:false,fog:false}));
    sp.position.set(rr(-420,420),rr(95,190),rr(-780,780));
    var s=rr(90,220);sp.scale.set(s,s*.42,1);
    scene.add(sp);clouds.push(sp);
  }
}

function buildGroundAndRoad(){
  var ground=new THREE.Mesh(new THREE.PlaneGeometry(760,ROAD_LEN+520),
    std(0x77806e,.95));
  ground.rotation.x=-Math.PI/2;ground.position.y=-0.06;
  ground.receiveShadow=true;scene.add(ground);

  /* Zone ground tint: city grey-green, highway dry grass,
     village paddy green, Chattogram lush green. */
  var zoneGround={
    dhaka:std(0x6f7a68,.95),old:std(0x776f60,.95),
    highway:new THREE.MeshStandardMaterial({map:fieldTex,roughness:.95,color:0xcbb98a}),
    village:new THREE.MeshStandardMaterial({map:paddyTex,roughness:.95}),
    chattogram:new THREE.MeshStandardMaterial({map:fieldTex,roughness:.95,color:0x9fc48a})
  };
  ZONES.forEach(function(zn,i){
    var len=zn.z1-zn.z0;
    var gp=new THREE.Mesh(new THREE.PlaneGeometry(560,len),
      zoneGround[zn.id]);
    gp.rotation.x=-Math.PI/2;
    gp.position.set(0,-0.045+i*0.004,(zn.z0+zn.z1)/2);
    gp.receiveShadow=true;scene.add(gp);
  });

  /* Base asphalt underlay (Dhaka surface) + per-zone overlays */
  var road=new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF*2,ROAD_LEN),
    new THREE.MeshStandardMaterial({map:asphaltTex,roughness:.94,metalness:0}));
  envReg(envRoadMats,road.material);   /* Phase 9 wet asphalt */
  road.rotation.x=-Math.PI/2;road.receiveShadow=true;scene.add(road);
  var overlays=[
    {zone:'old',kind:'old',half:10.2},
    {zone:'highway',kind:'highway',half:13},
    {zone:'village',kind:'village',half:8.6},
    {zone:'chattogram',kind:'chattogram',half:11.2}
  ];
  overlays.forEach(function(o,i){
    var zn=ZONES.filter(function(z){return z.id===o.zone})[0];
    var len=zn.z1-zn.z0;
    var m=new THREE.Mesh(new THREE.PlaneGeometry(o.half*2,len),
      new THREE.MeshStandardMaterial({
        map:surfaceTexture(o.kind,o.half,len),roughness:.95,
        polygonOffset:true,polygonOffsetFactor:-1}));
    envReg(envRoadMats,m.material);
    m.rotation.x=-Math.PI/2;
    m.position.set(0,0.006+i*0.002,(zn.z0+zn.z1)/2);
    m.receiveShadow=true;scene.add(m);
  });

  function seg(w,h,len,material,x,y,zc,shadow){
    var m=box(w,h,len,material,x,y,zc,scene,shadow);
    if(shadow===false){m.castShadow=false}
    return m;
  }
  var fpMat=new THREE.MeshStandardMaterial({map:footpathTex,roughness:.95});
  /* Footpaths + curbs in urban zones; shoulders/service roads on
     the highway; dirt verges in the village. */
  ZONES.forEach(function(zn){
    var len=zn.z1-zn.z0,zc=(zn.z0+zn.z1)/2;
    [-1,1].forEach(function(s){
      if(zn.id==='dhaka'||zn.id==='old'||zn.id==='chattogram'){
        var fpX=zn.roadHalf+1.85;
        seg(3.7,0.2,len,fpMat,s*fpX,0.1,zc,false);
        seg(0.34,0.24,len,new THREE.MeshStandardMaterial({map:curbTex,roughness:.9}),
          s*(zn.roadHalf+0.12),0.12,zc,false);
        seg(9,0.06,len,std(zn.id==='chattogram'?0x4f7d42:0x5d7d4a,.95),
          s*(zn.roadHalf+8.2),0.03,zc,false);
      }else if(zn.id==='highway'){
        seg(2.4,0.08,len,std(0x8a7f68,.95),s*14.4,0.04,zc,false);      // shoulder
        seg(4.6,0.05,len,std(0x4a4f55,.95),s*18.6,0.025,zc,false);     // service road
        seg(10,0.06,len,std(0x7d9455,.95),s*26,0.03,zc,false);
      }else{ /* village */
        seg(4.4,0.07,len,std(0x8a7350,.98),s*10.9,0.035,zc,false);      // dirt verge
        seg(16,0.05,len,std(0x5d9440,.95),s*21,0.025,zc,false);
      }
    });
  });

  /* Centre dividers per zone (none in the village): striped
     concrete + hedge in Dhaka/highway, low planter in Old
     Dhaka, plain barrier in Chattogram. */
  var sideMat=new THREE.MeshStandardMaterial({map:curbTex,roughness:.9});
  var topMat=std(0x4c6b3e,.95);
  var hedgeSpots=[];
  var dividerGaps=[700,520,250,-330,-540];   /* Phase 5/8 junctions */
  ZONES.forEach(function(zn){
    if(!zn.divider)return;
    var hgt=zn.id==='old'?0.34:0.55;
    /* divider in segments, with a gap at each crossroads so
       cross traffic (and the player) can pass through */
    var cuts=[zn.z0];
    dividerGaps.forEach(function(gz){
      if(gz>zn.z0+8&&gz<zn.z1-8){cuts.push(gz-7.5);cuts.push(gz+7.5)}
    });
    cuts.push(zn.z1);
    for(var ci=0;ci<cuts.length;ci+=2){
      var segLen=cuts[ci+1]-cuts[ci];
      if(segLen<1)continue;
      var divider=new THREE.Mesh(new THREE.BoxGeometry(2,hgt,segLen),
        [sideMat,sideMat,topMat,topMat,sideMat,sideMat]);
      divider.position.set(0,hgt/2,(cuts[ci]+cuts[ci+1])/2);
      divider.castShadow=true;divider.receiveShadow=true;scene.add(divider);
    }
    if(zn.id==='dhaka'||zn.id==='highway')
      for(var z=zn.z0+2;z<zn.z1-2;z+=3.4){
        var inGap=false;
        dividerGaps.forEach(function(gz){if(Math.abs(z-gz)<9)inGap=true});
        if(!inGap)hedgeSpots.push(z);
      }
  });
  var hedge=new THREE.InstancedMesh(new THREE.SphereGeometry(0.85,7,5),
    std(0x2f6b34,.95),hedgeSpots.length);
  var m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),
      v=new THREE.Vector3(),sv=new THREE.Vector3(),col=new THREE.Color();
  hedgeSpots.forEach(function(z,i){
    e.set(0,rng()*3,0);q.setFromEuler(e);
    v.set(rr(-.25,.25),0.78,z);
    sv.set(rr(.9,1.25),rr(.62,.85),rr(1.5,2.1));
    m4.compose(v,q,sv);hedge.setMatrixAt(i,m4);
    hedge.setColorAt(i,col.setHSL(.33+rng()*.04,.5,.2+rng()*.1));
  });
  hedge.castShadow=true;hedge.receiveShadow=true;scene.add(hedge);

  /* Highway guardrails (instanced posts + continuous rail) */
  var hw=ZONES[2],railLen=hw.z1-hw.z0;
  [-1,1].forEach(function(s){
    seg(0.14,0.34,railLen,mat(0xb9c2c7,.35,.7),s*12.85,0.62,(hw.z0+hw.z1)/2,false);
    seg(0.1,0.2,railLen,mat(0x9aa5ab,.4,.7),s*12.85,0.34,(hw.z0+hw.z1)/2,false);
  });
  var postN=Math.floor(railLen/6)*2;
  var posts=new THREE.InstancedMesh(new THREE.BoxGeometry(.16,.66,.16),
    mat(0x7d868d,.5,.6),postN);
  var pi=0;
  for(var pz=hw.z0+3;pz<hw.z1;pz+=6){
    [-12.85,12.85].forEach(function(x){
      m4.makeTranslation(x,0.33,pz);posts.setMatrixAt(pi++,m4);
    });
  }
  posts.count=pi;scene.add(posts);

  /* Zebra crossings + stop lines in urban zones */
  var zMat=new THREE.MeshStandardMaterial({map:zebraTex,transparent:true,roughness:.9,
    polygonOffset:true,polygonOffsetFactor:-2});
  [690,520,360,250,-540,-720].forEach(function(z){
    var zn=zoneAt(z),half=zn.roadHalf-1.4;
    [-1,1].forEach(function(s){
      var zp=new THREE.Mesh(new THREE.PlaneGeometry(half,3.4),zMat);
      zp.rotation.x=-Math.PI/2;
      zp.position.set(s*(1.2+half/2),0.02,z);
      zp.receiveShadow=true;scene.add(zp);
      var stop=box(half,0.012,0.42,mat(0xf2f2ec,.9),
        s*(1.2+half/2),0.018,z+(s<0?2.6:-2.6),scene,false);
      stop.castShadow=false;
    });
  });

  /* Speed bumps (width follows the zone) + potholes */
  var bumpTex=canvasTex(256,64,function(g,w,h){
    for(var i=0;i<8;i++){g.fillStyle=i%2?'#e6b93c':'#1c1e20';g.fillRect(i*32,0,32,h)}
    speckle(g,w,h,160,['#555','#999'],1,2.4);
  },6,1);
  var bumpMat=new THREE.MeshStandardMaterial({map:bumpTex,roughness:.85});
  speedBumps.forEach(function(z){
    var zn=zoneAt(z),bw=zn.id==='village'?5.0:zn.roadHalf-2.6;
    [-1,1].forEach(function(s){
      var bump=new THREE.Mesh(
        new THREE.CylinderGeometry(0.55,0.55,bw,14,1,false,0,Math.PI),bumpMat);
      bump.rotation.z=Math.PI/2;
      bump.scale.set(0.18,1,1);
      bump.position.set(s*(1.15+bw/2),0.01,z);
      bump.castShadow=true;bump.receiveShadow=true;scene.add(bump);
    });
  });
  var potMat=std(0x24272b,.98);
  potholes.forEach(function(p){
    var disc=new THREE.Mesh(new THREE.CircleGeometry(p.r,20),potMat);
    disc.rotation.x=-Math.PI/2;disc.position.set(p.x,0.02,p.z);
    disc.receiveShadow=true;scene.add(disc);
    var rim=new THREE.Mesh(new THREE.TorusGeometry(p.r,0.045,6,22),
      std(0x555b61,.95));
    rim.rotation.x=Math.PI/2;rim.position.set(p.x,0.022,p.z);
    rim.scale.z=0.4;scene.add(rim);
  });

  /* Drainage grates along urban curbs (instanced) */
  var grateSpots=[];
  ZONES.forEach(function(zn){
    if(zn.id==='village'||zn.id==='highway')return;
    for(var z=zn.z0+9;z<zn.z1-6;z+=18)grateSpots.push({x:zn.roadHalf-0.55,z:z});
  });
  var grates=new THREE.InstancedMesh(new THREE.BoxGeometry(.7,.03,1.1),
    mat(0x2c3136,.7,.4),grateSpots.length*2);
  var gi=0;
  grateSpots.forEach(function(sp){
    [-sp.x,sp.x].forEach(function(x){
      m4.makeTranslation(x,0.016,sp.z);grates.setMatrixAt(gi++,m4);
    });
  });
  grates.count=gi;scene.add(grates);

  /* Highway river bridge: water either side, rails, culverts */
  var bridgeZ=-40;
  [-1,1].forEach(function(s){
    var wm=new THREE.MeshStandardMaterial({map:waterTex.clone(),roughness:.25,metalness:.1});
    wm.map.needsUpdate=true;wm.map.repeat.set(10,3);wm.map.wrapS=wm.map.wrapT=THREE.RepeatWrapping;
    waterMats.push(wm);
    var wp=new THREE.Mesh(new THREE.PlaneGeometry(150,30),wm);
    wp.rotation.x=-Math.PI/2;wp.position.set(s*88,0.0,bridgeZ);
    scene.add(wp);
    seg(0.22,0.5,30,mat(0xb9c2c7,.4,.6),s*12.7,0.85,bridgeZ,false);
    var cul=cyl(0.85,0.85,5,mat(0x9aa39f,.9),s*15.5,0.4,bridgeZ+19,scene,14);
    cul.rotation.x=Math.PI/2;
  });
  var bSign=signBoard(['সেতু','সাবধানে চালান'],'#14508c','#ffffff',3.4,2);
  bSign.position.set(-13.6,2.6,bridgeZ+22);bSign.rotation.y=Math.PI/2.6;
  scene.add(bSign);cullList.push({obj:bSign,z:bridgeZ+22});

  /* Construction gravel patch (Chattogram) */
  var gravel=new THREE.Mesh(new THREE.PlaneGeometry(8.4,50),
    std(0x8d8272,.98));
  gravel.rotation.x=-Math.PI/2;gravel.position.set(6.6,0.014,-600);
  gravel.receiveShadow=true;scene.add(gravel);

  // end barricades
  var barMat=new THREE.MeshStandardMaterial({map:curbTex,roughness:.85});
  [-1,1].forEach(function(s){
    var b=box(ROAD_HALF*2,1.05,0.6,barMat,0,0.55,s*(ROAD_LEN/2-6));
    b.castShadow=true;
    var sign=new THREE.Mesh(new THREE.PlaneGeometry(9,2.4),
      new THREE.MeshStandardMaterial({map:boardTexture(
        s<0?['মূল রাস্তা শেষ','মোড় থেকে শাখা পথে যান']:['মূল রাস্তা শেষ','মোড় থেকে শাখা পথে যান'],
        '#a31e2c','#ffffff'),roughness:.7}));
    sign.position.set(0,2.6,s*(ROAD_LEN/2-6.4));
    if(s>0)sign.rotation.y=Math.PI;
    scene.add(sign);
    cyl(.07,.07,2.6,MAT.pole,-4,1.3,s*(ROAD_LEN/2-6.2));
    cyl(.07,.07,2.6,MAT.pole,4,1.3,s*(ROAD_LEN/2-6.2));
  });
}


function buildBuildings(){
  var roofMat=std(0x6e6a63,.95);
  var palettes={
    dhaka:['#cbb79b','#b7c4c9','#d8c6a5','#a9b8a4','#c9a9a0','#b9b3c9','#d3d8ce'],
    old:['#d9a05b','#c97b5a','#a8b87a','#7fa3a8','#d8c6a5','#b5654d','#e0b48a'],
    chattogram:['#b8c9c2','#cbb79b','#9fb4c0','#d3d8ce','#c2a878','#a9b8a4']
  };
  var facadeSets={};
  ['dhaka','old','chattogram'].forEach(function(id){
    facadeSets[id]={front:[],side:[]};
    for(var i=0;i<6;i++){
      var ft=facadeTexture(true,palettes[id]);
      var st2=facadeTexture(false,palettes[id]);
      facadeSets[id].front.push(envReg(envFacadeMats,
        new THREE.MeshStandardMaterial({map:ft,roughness:.88,
          emissive:0xffffff,emissiveMap:ft.userData.emissiveMap,
          emissiveIntensity:0})));
      facadeSets[id].side.push(envReg(envFacadeMats,
        new THREE.MeshStandardMaterial({map:st2,roughness:.9,
          emissive:0xffffff,emissiveMap:st2.userData.emissiveMap,
          emissiveIntensity:0})));
    }
  });
  var glassMat=new THREE.MeshStandardMaterial({color:0x3d6076,roughness:.16,metalness:.55});

  ZONES.forEach(function(zn){
    if(zn.id==='village')return;               // houses built in Phase 4 module
    [-1,1].forEach(function(s){
      if(zn.id==='highway'){
        /* Sparse warehouses / factories set well back */
        for(var hz=zn.z0+26;hz<zn.z1-20;hz+=rr(58,92)){
          if(rng()<.3)continue;
          var ww=rr(24,36),dd=rr(16,24),hh=rr(7,12);
          var wh=box(ww,hh,dd,mat(pick([0xb9b3a4,0xa8b0b4,0xc4b49a,0x9aa88e]),.9),
            s*(27+dd/2),hh/2,hz);
          var roof=box(ww+1.2,0.5,dd+1.2,mat(0x7a6a58,.9),s*(27+dd/2),hh+0.25,hz);
          roof.rotation.z=s*0.05;
          var ws=signBoard([pick(['গুদাম','কারখানা','ডিপো','লজিস্টিকস'])],
            pick(['#14508c','#006a4e','#7a3b1e']),'#ffffff',7,2.2);
          ws.position.set(s*26.6,hh-1.4,hz);ws.rotation.y=s<0?Math.PI/2:-Math.PI/2;
          scene.add(ws);
          cullList.push({obj:wh,z:hz},{obj:roof,z:hz},{obj:ws,z:hz});
          envStats.buildings++;
        }
        return;
      }
      var set=facadeSets[zn.id];
      var frontBase=zn.id==='old'?14.1:zn.id==='chattogram'?15.2:17.4;
      var z=zn.z0+12;
      while(z<zn.z1-12){
        var w=zn.id==='old'?rr(11,19):rr(17,29);
        var d=rr(14,23);
        var hgt=zn.id==='dhaka'?rr(15,42)*(rng()<.14?1.45:1)
              :zn.id==='old'?rr(8,19)
              :rr(12,30)*(rng()<.12?1.4:1);
        var fi=Math.floor(rng()*set.front.length);
        var glass=zn.id==='dhaka'&&rng()<.22;
        var mats=glass?[glassMat,glassMat,roofMat,roofMat,set.front[fi],glassMat]
                      :[set.side[fi],set.side[fi],roofMat,roofMat,set.front[fi],set.side[fi]];
        var b=new THREE.Mesh(new THREE.BoxGeometry(w,hgt,d),mats);
        var frontX=s*(frontBase+rr(0,2.2));
        b.position.set(frontX+s*d/2,hgt/2,z+w/2);
        b.rotation.y=s<0?Math.PI/2:-Math.PI/2;
        b.castShadow=true;b.receiveShadow=true;
        scene.add(b);cullList.push({obj:b,z:z+w/2});
        envStats.buildings++;envStats.shops++;
        if(rng()<.32){
          var tank=cyl(1.1,1.1,1.6,std(0x2b2b2e,.8),
            b.position.x+rr(-3,3),hgt+0.8,z+w/2+rr(-4,4));
          cullList.push({obj:tank,z:z+w/2});
        }
        if(rng()<.15){
          var bb=signBoard(
            [pick(['সাবধানে চালান','গাছ লাগান','ট্রাফিক আইন মানুন','পরিষ্কার রাখুন']),
             pick(['Drive Safe','Plant Trees','Follow Traffic Rules','Keep Clean'])],
            pick(['#006a4e','#14508c','#a31e2c']),'#ffffff',11,4.4);
          bb.material.side=THREE.DoubleSide;
          bb.position.set(frontX-s*0.4,hgt+2.6,z+w/2);
          bb.rotation.y=s<0?Math.PI/2:-Math.PI/2;
          scene.add(bb);cullList.push({obj:bb,z:z+w/2});
        }
        /* Balconies on some residential blocks (detail) */
        if(rng()<.4&&hgt>11){
          var balc=new THREE.Group();
          for(var fl=0;fl<3;fl++){
            var slab=box(0.9,0.14,3.4,mat(0xcfc8ba,.9),
              frontX-s*0.45,4.6+fl*3.1,z+w/2+rr(-3,3),balc,false);
            slab.castShadow=false;
            box(0.06,0.8,3.4,mat(0x5a646c,.5,.5),
              frontX-s*0.88,5.05+fl*3.1,slab.position.z,balc,false);
          }
          envAdd(balc,z+w/2,'high');
        }
        z+=w+rr(zn.id==='old'?0.6:1.5,zn.id==='old'?3:7);
      }
    });
  });
  /* Distant hazy skyline behind the two cities */
  var skyMat=std(0x8fa9ba,1);
  for(var i=0;i<64;i++){
    var s=i%2?1:-1,hgt=rr(28,85);
    var zz=i<38?rr(520,800):rr(-800,-560);
    var b2=box(rr(18,34),hgt,rr(18,30),skyMat,s*rr(95,180),hgt/2,zz,scene,false);
    b2.castShadow=false;b2.receiveShadow=false;
    cullList.push({obj:b2,z:zz,r:210});
  }
}


function buildTreesAndLights(){
  var positions=[];
  ZONES.forEach(function(zn){
    var step=zn.id==='village'?rr(16,22):zn.id==='highway'?rr(20,28):rr(11,17);
    for(var z=zn.z0+8;z<zn.z1-4;z+=step){
      if(zn.id==='village'){
        if(rng()<.75)positions.push({x:-12.6+rr(-1,1),z:z,s:rr(.9,1.35)});
        if(rng()<.75)positions.push({x:12.6+rr(-1,1),z:z+rr(-5,5),s:rr(.9,1.35)});
      }else if(zn.id==='highway'){
        if(rng()<.7)positions.push({x:-22+rr(-2,2),z:z,s:rr(.95,1.4)});
        if(rng()<.7)positions.push({x:22+rr(-2,2),z:z+rr(-6,6),s:rr(.95,1.4)});
      }else{
        var tx=zn.roadHalf+2.1;
        positions.push({x:-tx+rr(-.4,.4),z:z,s:rr(.85,1.3)});
        if(rng()<.8)positions.push({x:tx+rr(-.4,.4),z:z+rr(-4,4),s:rr(.85,1.3)});
      }
    }
    if(zn.id==='dhaka')
      for(var dz=zn.z0+30;dz<zn.z1;dz+=64)
        positions.push({x:0,z:dz,s:rr(.7,.95),divider:true});
  });
  envStats.trees+=positions.length;

  var trunk=new THREE.InstancedMesh(new THREE.CylinderGeometry(.13,.2,2.6,7),
    std(0x5a4632,.95),positions.length);
  var canopy=new THREE.InstancedMesh(new THREE.SphereGeometry(1.9,8,6),
    std(0xffffff,.95),positions.length*2);
  envReg(envTreeMats,canopy.material);   /* Phase 9 seasonal tint */
  var m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),
      v=new THREE.Vector3(),sv=new THREE.Vector3(),col=new THREE.Color();
  positions.forEach(function(p,i){
    addCollider(p.x,p.z,0.42,'গাছ');
    var baseY=p.divider?0.5:0.2;
    e.set(rr(-.04,.04),rng()*3,rr(-.04,.04));q.setFromEuler(e);
    v.set(p.x,baseY+1.3*p.s,p.z);sv.set(p.s,p.s,p.s);
    m4.compose(v,q,sv);trunk.setMatrixAt(i,m4);
    v.set(p.x,baseY+(2.6+1.5)*p.s,p.z);sv.set(p.s,p.s*.92,p.s);
    m4.compose(v,q,sv);canopy.setMatrixAt(i*2,m4);
    canopy.setColorAt(i*2,col.setHSL(.31+rng()*.05,.52,.24+rng()*.1));
    v.set(p.x+rr(-.9,.9)*p.s,baseY+(2.6+2.4)*p.s,p.z+rr(-.9,.9)*p.s);
    sv.set(p.s*.66,p.s*.6,p.s*.66);
    m4.compose(v,q,sv);canopy.setMatrixAt(i*2+1,m4);
    canopy.setColorAt(i*2+1,col.setHSL(.3+rng()*.06,.55,.28+rng()*.1));
  });
  trunk.castShadow=true;canopy.castShadow=true;canopy.receiveShadow=true;
  scene.add(trunk);scene.add(canopy);

  /* Streetlights: divider double-arm in divided zones, footpath
     singles in cities, sparse lamps in the village. */
  var poleSpots=[],armSpots=[];
  ZONES.forEach(function(zn){
    var step=zn.id==='village'?92:40;
    for(var z=zn.z0+20;z<zn.z1-6;z+=step){
      if(zn.divider&&zn.id!=='old'){
        poleSpots.push({x:0,y:0.5,z:z});
        armSpots.push({x:-1.3,y:8.15,z:z,hx:-2.55});
        armSpots.push({x:1.3,y:8.15,z:z,hx:2.55});
      }
      if(zn.id==='village'){
        var s=(Math.floor(z/step)%2)?1:-1;
        poleSpots.push({x:s*9.6,y:0,z:z+18});
        armSpots.push({x:s*8.5,y:7.7,z:z+18,hx:s*7.4});
        addCollider(s*9.6,z+18,0.3,'বাতির খুঁটি');
      }else if(zn.id==='highway'){
        [-1,1].forEach(function(s2){
          poleSpots.push({x:s2*13.9,y:0,z:z+20});
          armSpots.push({x:s2*12.8,y:8.15,z:z+20,hx:s2*11.7});
        });
      }else{
        [-1,1].forEach(function(s3){
          var lx=s3*(zn.roadHalf+1.6);
          poleSpots.push({x:lx,y:0.2,z:z+20});
          armSpots.push({x:lx-s3*1.2,y:8.15,z:z+20,hx:lx-s3*2.4});
          addCollider(lx,z+20,0.3,'বাতির খুঁটি');
        });
      }
    }
  });
  var poles=new THREE.InstancedMesh(new THREE.CylinderGeometry(.07,.1,7.6,8),
    MAT.pole,poleSpots.length);
  var arms=new THREE.InstancedMesh(new THREE.BoxGeometry(2.6,.09,.09),
    MAT.pole,armSpots.length);
  var heads=new THREE.InstancedMesh(new THREE.BoxGeometry(.85,.14,.34),
    std(0xf5f2df,.4,0,{emissive:0xfff3c4,emissiveIntensity:.35}),armSpots.length);
  envReg(envLampMats,heads.material);   /* Phase 9 street lights */
  e.set(0,0,0);q.setFromEuler(e);sv.set(1,1,1);
  poleSpots.forEach(function(p,i){
    v.set(p.x,p.y+3.8,p.z);m4.compose(v,q,sv);poles.setMatrixAt(i,m4);
  });
  armSpots.forEach(function(a,i){
    v.set(a.x,a.y,a.z);m4.compose(v,q,sv);arms.setMatrixAt(i,m4);
    v.set(a.hx,a.y-0.07,a.z);m4.compose(v,q,sv);heads.setMatrixAt(i,m4);
  });
  poles.castShadow=true;
  scene.add(poles);scene.add(arms);scene.add(heads);
}


function buildMetro(){
  var g=new THREE.Group();scene.add(g);
  var conc=std(0xb9bcb8,.92), concD=std(0x9ea39f,.92);
  var deckX=15.6;
  var metroLen=370,metroC=615;   /* Dhaka segment only */
  var deck=box(7.4,0.9,metroLen,conc,deckX,10.6,metroC,g);
  deck.castShadow=true;
  box(0.35,0.85,metroLen,concD,deckX-3.55,11.45,metroC,g);
  box(0.35,0.85,metroLen,concD,deckX+3.55,11.45,metroC,g);
  [-1.75,1.75].forEach(function(off){
    box(2.2,0.22,metroLen,std(0x6d6a63,.95),deckX+off,11.16,metroC,g,false);
    [-0.72,0.72].forEach(function(r){
      box(0.09,0.12,metroLen,std(0x8f979c,.35,.85),deckX+off+r,11.32,metroC,g,false);
    });
  });
  var pillarGeo=new THREE.CylinderGeometry(0.85,1.0,10.2,12);
  var nP=Math.floor(metroLen/34);
  var pillars=new THREE.InstancedMesh(pillarGeo,conc,nP);
  var m4=new THREE.Matrix4();
  for(var i=0;i<nP;i++){
    m4.makeTranslation(deckX,5.1,metroC-metroLen/2+17+i*34);
    pillars.setMatrixAt(i,m4);
    addCollider(deckX,metroC-metroLen/2+17+i*34,1.05,'মেট্রোরেলের পিলার');
  }
  pillars.castShadow=true;pillars.receiveShadow=true;g.add(pillars);
  var capGeo=new THREE.BoxGeometry(6.4,0.8,1.6);
  var caps=new THREE.InstancedMesh(capGeo,concD,nP);
  for(var j=0;j<nP;j++){
    m4.makeTranslation(deckX,9.9,metroC-metroLen/2+17+j*34);
    caps.setMatrixAt(j,m4);
  }
  caps.castShadow=true;g.add(caps);

  // metro train (scenery) on the near track
  train=new THREE.Group();
  var sideT=trainSideTexture();
  var sideM=new THREE.MeshStandardMaterial({map:sideT,roughness:.45,metalness:.25});
  var endM=std(0xc9d2d6,.5,.3), roofM=std(0xaab3b8,.6,.3);
  for(var c=0;c<4;c++){
    var car=new THREE.Mesh(new THREE.BoxGeometry(2.9,3.1,17.4),
      [sideM,sideM,roofM,roofM,endM,endM]);
    car.position.set(0,0,c*18.1);car.castShadow=true;
    train.add(car);
    box(2.2,0.35,3.2,roofM,0,1.72,c*18.1,train);
  }
  var nose=box(2.7,2.5,1.4,std(0x006a4e,.4,.3),0,-0.15,-9.3,train);
  nose.rotation.x=0.18;
  train.position.set(deckX-1.75,12.95,trainZ);
  train.traverse(function(o){o.castShadow=false});
  scene.add(train);
}

function buildSignsAndProps(){
  /* Overhead gantries: Dhaka direction board, highway distance
     board, Chattogram direction board. */
  var gantries=[
    {z:545,tex:gantryTexture()},
    {z:745,tex:gantryTexture()},
    {z:120,tex:boardTexture(['চট্টগ্রাম ২৪০ কিমি','কুমিল্লা ৯৫ কিমি'],'#0a6b43','#ffffff')},
    {z:-95,tex:boardTexture(['ঢাকা ১৬০ কিমি','চট্টগ্রাম ৮০ কিমি'],'#0a6b43','#ffffff')},
    {z:-520,tex:boardTexture(['জিইসি মোড়','আগ্রাবাদ • পতেঙ্গা'],'#0a6b43','#ffffff')}
  ];
  gantries.forEach(function(gn){
    var zn=zoneAt(gn.z),px=zn.roadHalf-0.4;
    var g=new THREE.Group();g.position.z=gn.z;scene.add(g);
    cyl(.14,.16,7.4,MAT.pole,-px,3.7,0,g);
    cyl(.14,.16,7.4,MAT.pole,px,3.7,0,g);
    box(px*2+0.4,.32,.32,MAT.pole,0,7.35,0,g);
    var board=new THREE.Mesh(new THREE.BoxGeometry(15,3.3,0.18),
      [MAT.pole,MAT.pole,MAT.pole,MAT.pole,
       new THREE.MeshStandardMaterial({map:gn.tex,roughness:.55}),
       new THREE.MeshStandardMaterial({map:gn.tex,roughness:.55})]);
    board.position.set(-2.5,5.55,0);board.castShadow=true;g.add(board);
    addCollider(-px,gn.z,0.35,'সাইনবোর্ডের খুঁটি');
    addCollider(px,gn.z,0.35,'সাইনবোর্ডের খুঁটি');
    cullList.push({obj:g,z:gn.z});
    envStats.props++;
  });

  /* Zone welcome boards at each boundary */
  var welcomes=[
    {z:428,lines:['পুরান ঢাকা','Old Dhaka']},
    {z:178,lines:['মহাসড়ক শুরু','ঢাকা–চট্টগ্রাম']},
    {z:-172,lines:['গ্রামবাংলা','সাবধানে চালান']},
    {z:-472,lines:['চট্টগ্রাম','Chattogram']}
  ];
  welcomes.forEach(function(wb){
    var zn=zoneAt(wb.z-4);
    var g=new THREE.Group();
    g.position.set(-(zn.roadHalf+2.2),0,wb.z);scene.add(g);
    cyl(.08,.08,3.6,MAT.pole,-1.6,1.8,0,g);
    cyl(.08,.08,3.6,MAT.pole,1.6,1.8,0,g);
    var p=signBoard(wb.lines,'#0a6b43','#ffffff',4.6,2.4);
    p.position.y=4.1;p.rotation.y=Math.PI/2.7;g.add(p);
    addCollider(g.position.x,wb.z,0.5,'স্বাগত সাইনবোর্ড');
    cullList.push({obj:g,z:wb.z});
  });

  var boards=[
    {t:boardTexture(['হর্ন বাজাবেন না','No Horn'],'#ffffff','#a31e2c'),z:660},
    {t:boardTexture(['ঢাকা মহানগর','Dhaka City'],'#0a6b43','#ffffff'),z:480},
    {t:boardTexture(['সামনে স্কুল','School Ahead'],'#e6b93c','#14181b'),z:330},
    {t:boardTexture(['বাজার এলাকা','ধীরে চালান'],'#e6b93c','#14181b'),z:225},
    {t:boardTexture(['সামনে টোল প্লাজা','Toll Plaza'],'#14508c','#ffffff'),z:155},
    {t:boardTexture(['গ্রামের রাস্তা','পথচারী সাবধান'],'#e6b93c','#14181b'),z:-215},
    {t:boardTexture(['সামনে রেলক্রসিং','Rail Crossing'],'#ffffff','#a31e2c'),z:-615},
    {t:boardTexture(['পতেঙ্গা','Patenga'],'#14508c','#ffffff'),z:-745}
  ];
  boards.forEach(function(b){
    var zn=zoneAt(b.z),bx=-(zn.roadHalf+1.5);
    var g=new THREE.Group();g.position.set(bx,0,b.z);scene.add(g);
    cyl(.06,.06,3.1,MAT.pole,0,1.55,0,g);
    var p=new THREE.Mesh(new THREE.PlaneGeometry(2.5,1.56),
      new THREE.MeshStandardMaterial({map:b.t,roughness:.6,side:THREE.DoubleSide}));
    p.position.y=3.4;p.rotation.y=Math.PI/2.6;p.castShadow=true;g.add(p);
    addCollider(bx,b.z,0.3,'সাইনবোর্ড');
    cullList.push({obj:g,z:b.z});
    envStats.props++;
  });
  var speedTex40=speedSignTexture(40),speedTex80=speedSignTexture(80),
      speedTex30=speedSignTexture(30);
  [700,470,300,-520,-700].forEach(function(z){
    var zn=zoneAt(z),bx=-(zn.roadHalf+1.5);
    var g2=new THREE.Group();g2.position.set(bx,0,z);scene.add(g2);
    cyl(.06,.06,2.9,MAT.pole,0,1.45,0,g2);
    var disc=new THREE.Mesh(new THREE.CircleGeometry(0.62,28),
      new THREE.MeshStandardMaterial({map:speedTex40,roughness:.55,side:THREE.DoubleSide}));
    disc.position.y=3.25;disc.rotation.y=Math.PI/2.6;g2.add(disc);
    addCollider(bx,z,0.3,'গতির সাইন');
    cullList.push({obj:g2,z:z});
  });
  [90,-60,-140].forEach(function(z){
    var g3=new THREE.Group();g3.position.set(-13.8,0,z);scene.add(g3);
    cyl(.06,.06,2.9,MAT.pole,0,1.45,0,g3);
    var disc=new THREE.Mesh(new THREE.CircleGeometry(0.66,28),
      new THREE.MeshStandardMaterial({map:speedTex80,roughness:.55,side:THREE.DoubleSide}));
    disc.position.y=3.3;disc.rotation.y=Math.PI/2.6;g3.add(disc);
    cullList.push({obj:g3,z:z});
  });
  [-240,-390].forEach(function(z){
    var g4=new THREE.Group();g4.position.set(-8.2,0,z);scene.add(g4);
    cyl(.06,.06,2.7,MAT.pole,0,1.35,0,g4);
    var disc=new THREE.Mesh(new THREE.CircleGeometry(0.58,28),
      new THREE.MeshStandardMaterial({map:speedTex30,roughness:.55,side:THREE.DoubleSide}));
    disc.position.y=3.05;disc.rotation.y=Math.PI/2.6;g4.add(disc);
    addCollider(-8.2,z,0.3,'গতির সাইন');
    cullList.push({obj:g4,z:z});
  });

  /* Bus-stop shelters in city / highway / Chattogram */
  [{z:600},{z:380},{z:60},{z:-560}].forEach(function(bs){
    var zn=zoneAt(bs.z),bx=-(zn.roadHalf+2.2);
    var g=new THREE.Group();g.position.set(bx,0.2,bs.z);scene.add(g);
    [-2.2,2.2].forEach(function(off){cyl(.06,.06,2.5,MAT.pole,0,1.25,off,g)});
    var roof=box(1.9,.1,5.6,std(0x0d6e6e,.6,.2),0,2.55,0,g);
    roof.rotation.z=0.06;
    box(.5,.09,4.6,std(0x7a5a38,.9),-0.3,0.62,0,g);
    var ad=signBoard(['বাস স্টপ','Bus Stop'],'#14508c','#ffffff',2.6,1.5);
    ad.position.set(-0.75,1.5,0);ad.rotation.y=Math.PI/2;g.add(ad);
    addCollider(bx,bs.z,1.6,'বাস স্টপ');
    cullList.push({obj:g,z:bs.z});
    envStats.props++;
  });
  /* Tea stalls: Old Dhaka, highway rest edge, village, Chattogram */
  [{z:285},{z:-285},{z:-655}].forEach(function(ts){
    var zn=zoneAt(ts.z),bx=-(zn.roadHalf+2.4);
    var g=new THREE.Group();g.position.set(bx,0.2,ts.z);scene.add(g);
    box(1.7,1.15,3.1,std(0x8a6a44,.9),0,0.58,0,g);
    var awn=box(2.3,.07,3.7,std(pick([0xc1272d,0xe6b93c,0x0d6e6e]),.85),0.25,2.25,0,g);
    awn.rotation.z=-0.16;
    [-1.5,1.5].forEach(function(off){cyl(.045,.045,2.2,MAT.pole,1.15,1.1,off,g)});
    var sign=signBoard(['চা স্টল'],'#a31e2c','#ffffff',2.9,0.85);
    sign.position.set(0.9,1.78,0);sign.rotation.y=Math.PI/2;g.add(sign);
    for(var i=0;i<4;i++)
      box(.42,.42,.42,std(pick([0xb45f06,0x2e7d4f,0x14508c]),.9),rr(-.4,.7),1.36,rr(-1.2,1.2),g);
    addCollider(bx,ts.z,1.5,'চা স্টল');
    cullList.push({obj:g,z:ts.z});
    envStats.stalls++;envStats.props++;
  });

  /* Electric poles + sagging wires (not on the highway) */
  var wirePts=[];
  ZONES.forEach(function(zn){
    if(zn.id==='highway')return;
    var px=-(zn.roadHalf+3.4),tops=[];
    for(var z=zn.z0+25;z<zn.z1-8;z+=63){
      var g=new THREE.Group();g.position.set(px,0,z);scene.add(g);
      cyl(.09,.13,9.4,std(0x6b5a48,.95),0,4.7,0,g);
      box(2.3,.12,.12,std(0x6b5a48,.95),0,8.9,0,g);
      box(1.7,.12,.12,std(0x6b5a48,.95),0,8.25,0,g);
      addCollider(px,z,0.35,'বিদ্যুতের খুঁটি');
      cullList.push({obj:g,z:z});
      tops.push(z);
      envStats.props++;
    }
    [[px-1.05,8.9],[px+1.05,8.9],[px,8.25]].forEach(function(w){
      for(var i=0;i<tops.length-1;i++){
        var zA=tops[i],zB=tops[i+1];
        for(var s2=0;s2<8;s2++){
          var t0=s2/8,t1=(s2+1)/8;
          wirePts.push(w[0],w[1]-Math.sin(t0*Math.PI)*0.85,lerp(zA,zB,t0));
          wirePts.push(w[0],w[1]-Math.sin(t1*Math.PI)*0.85,lerp(zA,zB,t1));
        }
      }
    });
  });
  var wireGeo=new THREE.BufferGeometry();
  wireGeo.setAttribute('position',new THREE.Float32BufferAttribute(wirePts,3));
  scene.add(new THREE.LineSegments(wireGeo,
    new THREE.LineBasicMaterial({color:0x22282c,transparent:true,opacity:.75})));
}

