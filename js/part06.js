
/* ---------------- WorldChunkManager / streaming ----------------
   Branch + ring scenery is divided into ~100m chunks. Chunks
   are built only when near the player (preloaded toward the
   direction of travel) and unloaded/disposed when distant, so
   the whole world is never in memory at once. Road-graph and
   POI data stay resident (small); game state lives outside
   chunks, so unloading never loses progress. */
var WORLD_THEMES={
  rice:{ground:0x6fae4e,accent:0x8fbf5a,build:0xd8c6a5,roof:0x9a5a44,tree:0x3f7d34},
  tea:{ground:0x4e8f46,accent:0x2f6b34,build:0xe8e4da,roof:0x0d6e6e,tree:0x2e7d4f},
  mango:{ground:0x7d9455,accent:0x4c7a38,build:0xc9a9a0,roof:0x7a3b2e,tree:0x3a6b2e},
  riverTown:{ground:0x6f8a68,accent:0x3d7ea6,build:0xb7c4c9,roof:0x14508c,tree:0x3f7d34},
  port:{ground:0x7a7f72,accent:0x2e6b8a,build:0xc4b49a,roof:0xa31e2c,tree:0x4c7a38},
  service:{ground:0x8a9478,accent:0xe6b93c,build:0xd3d8ce,roof:0x14508c,tree:0x4c7a38},
  industrial:{ground:0x777d74,accent:0x5a6b7a,build:0xa8b0b4,roof:0x6e6a63,tree:0x3f7d34},
  coastVillage:{ground:0x79a85e,accent:0x3d9db0,build:0xe0d6c2,roof:0x8a5a3b,tree:0x3f8a4a},
  town:{ground:0x7a8272,accent:0xb45f06,build:0xd8c6a5,roof:0x7a3b8f,tree:0x3f7d34},
  beach:{ground:0xd9c28f,accent:0x2e9db8,build:0xf2efe4,roof:0x0d6e6e,tree:0x3f8a4a},
  ring:{ground:0x74945e,accent:0x4c7a38,build:0xcbb79b,roof:0x9a5a44,tree:0x3f7d34}
};
var _worldGeoCache={},_worldSignCache={};
function worldGeo(w,h,d){
  var k=w.toFixed(2)+'|'+h.toFixed(2)+'|'+d.toFixed(2);
  if(!_worldGeoCache[k])_worldGeoCache[k]=new THREE.BoxGeometry(w,h,d);
  return _worldGeoCache[k];
}
function wbox(parent,w,h,d,color,x,y,z,rough){
  var m=new THREE.Mesh(worldGeo(w,h,d),mat(color,rough==null?.88:rough));
  m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;
  parent.add(m);return m;
}
function worldSign(lines,bg,fg,w,h){
  var k=lines.join('/')+'|'+bg+'|'+w+'|'+h;
  if(!_worldSignCache[k]){
    var m=signBoard(lines,bg,fg,w,h);
    _worldSignCache[k]=m.material;
  }
  var mesh=new THREE.Mesh(new THREE.PlaneGeometry(w||3,h||1.8),
    _worldSignCache[k]);
  mesh.castShadow=false;
  return mesh;
}
var WorldChunkManager={
  chunks:[],timer:0,stats:{loaded:0,built:0,unloaded:0,objects:0},
  define:function(){
    if(this.chunks.length)return;
    var self=this;
    WORLD_BRANCHES.forEach(function(b){
      for(var i=0;i<3;i++){
        var a0=i*100,a1=a0+100;
        self.chunks.push({id:b.id+'-'+i,kind:'branch',branch:b,idx:i,
          cx:b.side*(a0+50),cz:b.jz,group:null,colliders:[],
          detailGroup:null});
      }
    });
    [-1,1].forEach(function(side){
      var ends=WORLD_BRANCHES.filter(function(b){return b.side===side})
        .sort(function(a,b){return b.jz-a.jz});
      for(var i=0;i<ends.length-1;i++){
        var z0=ends[i+1].jz,z1=ends[i].jz;
        var segs=Math.max(1,Math.round((z1-z0)/110));
        for(var s=0;s<segs;s++){
          var za=z0+(z1-z0)*s/segs,zb=z0+(z1-z0)*(s+1)/segs;
          self.chunks.push({id:(side>0?'ringE':'ringW')+'-'+i+'-'+s,
            kind:'ring',side:side,z0:za,z1:zb,
            themeA:ends[i].theme,themeB:ends[i+1].theme,
            cx:side*300,cz:(za+zb)/2,group:null,colliders:[],
            detailGroup:null});
        }
      }
    });
  },
  loadDistance:function(){
    var d=WORLD_SET.chunkDistance;
    if(WORLD_SET.adaptive&&typeof pixelScale!=='undefined'&&pixelScale<.72)
      d=Math.min(d,300);
    return d;
  },
  update:function(dt,force){
    this.define();
    this.timer-=dt;
    if(!force&&this.timer>0)return;
    this.timer=0.35;
    /* preload toward travel direction + speed */
    var vx=-Math.sin(G.yaw)*G.speed,vz=-Math.cos(G.yaw)*G.speed;
    var px=G.x+clamp(vx*2.2,-70,70),pz=G.z+clamp(vz*2.2,-70,70);
    var loadD=this.loadDistance(),unloadD=loadD+90;
    var loaded=0;
    for(var i=0;i<this.chunks.length;i++){
      var c=this.chunks[i];
      var d=Math.hypot(c.cx-px,c.cz-pz);
      var dPlayer=Math.hypot(c.cx-G.x,c.cz-G.z);
      if(!c.group&&d<loadD)this.load(c);
      else if(c.group&&dPlayer>unloadD&&d>unloadD)this.unload(c);
      if(c.group){
        loaded++;
        /* LOD: small detail only near; far chunks keep the
           road + building silhouettes */
        if(c.detailGroup)
          c.detailGroup.visible=dPlayer<
            (WORLD_SET.detail==='low'?150:
             WORLD_SET.detail==='medium'?260:380);
      }
    }
    this.stats.loaded=loaded;
  },
  load:function(c){
    c.group=new THREE.Group();
    c.group.name='worldChunk:'+c.id;
    c.detailGroup=new THREE.Group();
    c.group.add(c.detailGroup);
    scene.add(c.group);
    if(c.kind==='branch')buildBranchChunk(c);
    else buildRingChunk(c);
    this.stats.built++;
    if(renderer)renderer.shadowMap.needsUpdate=true;
  },
  unload:function(c){
    if(!c.group)return;
    /* remove this chunk's colliders from the shared list */
    for(var i=0;i<c.colliders.length;i++){
      var idx=colliders.indexOf(c.colliders[i]);
      if(idx>=0)colliders.splice(idx,1);
    }
    c.colliders.length=0;
    scene.remove(c.group);
    for(var ai=animatedProps.length-1;ai>=0;ai--){
      var ao=animatedProps[ai].obj,inside=false;
      while(ao){if(ao===c.group){inside=true;break}ao=ao.parent}
      if(inside)animatedProps.splice(ai,1);
    }
    c.group.traverse(function(o){
      /* shared cached geometry/materials are kept; only
         per-chunk plane/cylinder geometry is disposed */
      if(o.geometry&&o.geometry.type!=='BoxGeometry'&&
         !o.isInstancedMesh)o.geometry.dispose();
      if(o.isInstancedMesh)o.dispose();
    });
    c.group=null;c.detailGroup=null;
    this.stats.unloaded++;
  },
  addCollider:function(c,x,z,r,label){
    var col={x:x,z:z,r:r,label:label};
    colliders.push(col);c.colliders.push(col);
    return col;
  }
};
function chunkRand(seedText){
  var h=2166136261;
  for(var i=0;i<seedText.length;i++){
    h^=seedText.charCodeAt(i);h=Math.imul(h,16777619);
  }
  return mulberry32(h>>>0);
}
function detailCount(){
  return WORLD_SET.detail==='low'?0.45:
    WORLD_SET.detail==='medium'?0.75:1;
}
/* one themed building with a Bengali sign (BuildingManager) */
function worldBuilding(c,parent,x,z,rotY,theme,rand,label){
  var g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rotY;
  var w=9+rand()*7,d=8+rand()*5,h=5+rand()*11;
  wbox(g,w,h,d,theme.build,0,h/2,0,.9);
  wbox(g,w+.6,.45,d+.6,theme.roof,0,h+.22,0,.7);
  wbox(g,w*.72,1.5,.18,0x22333d,0,1.15,d/2+.05,.3);
  var floors=Math.max(1,Math.floor(h/3.2));
  for(var f=0;f<floors;f++){
    var winStrip=wbox(g,w*.78,1.15,.1,0x2e4757,
      0,2.6+f*3.1,d/2+.04,.35);
    /* Phase 9: windows light up at night */
    winStrip.material=rand()<.45?envWindowLitMat:envWindowDarkMat;
  }
  if(label){
    var sign=worldSign([label],'#006a4e','#ffffff',
      Math.min(7,w*.8),1.15);
    sign.position.set(0,h-.75,d/2+.16);g.add(sign);
  }
  parent.add(g);
  WorldChunkManager.addCollider(c,x,z,Math.max(w,d)*.52,label||'ভবন');
  envStats.buildings++;
  return g;
}
function worldTrees(c,parent,spots,theme,rand,palm){
  if(!spots.length)return;
  var trunk=new THREE.InstancedMesh(
    new THREE.CylinderGeometry(.13,.2,2.8,7),mat(0x5a4632,.95),
    spots.length);
  var canopy=new THREE.InstancedMesh(
    new THREE.SphereGeometry(palm?1.35:1.9,8,6),mat(theme.tree,.95),
    spots.length);
  envReg(envTreeMats,canopy.material);
  var m4=new THREE.Matrix4(),q=new THREE.Quaternion(),
      e=new THREE.Euler(),v=new THREE.Vector3(),sv=new THREE.Vector3();
  spots.forEach(function(p,i){
    var s=.85+rand()*.6;
    e.set(0,rand()*3,0);q.setFromEuler(e);
    v.set(p.x,1.4*s,p.z);sv.set(s,s,s);
    m4.compose(v,q,sv);trunk.setMatrixAt(i,m4);
    v.set(p.x,(palm?3.6:4.1)*s,p.z);
    sv.set(s,palm?.42*s:.92*s,s);
    m4.compose(v,q,sv);canopy.setMatrixAt(i,m4);
    WorldChunkManager.addCollider(c,p.x,p.z,.42,'গাছ');
  });
  trunk.castShadow=true;canopy.castShadow=true;
  parent.add(trunk);parent.add(canopy);
  envStats.trees+=spots.length;
}
function roadStrip(parent,cx,cz,len,alongX,width,yOff){
  var road=new THREE.Mesh(
    new THREE.PlaneGeometry(alongX?len:width,alongX?width:len),
    mat(0x3e434a,.95));
  envReg(envRoadMats,road.material);   /* Phase 9 wet roads */
  road.rotation.x=-Math.PI/2;road.position.set(cx,.015+(yOff||0),cz);
  road.receiveShadow=true;parent.add(road);
  /* edge lines + centre dashes */
  [-1,1].forEach(function(s){
    var line=wbox(parent,alongX?len:.16,.02,alongX?.16:len,0xf2f2ec,
      alongX?cx:cx+s*(width/2-.35),.03,
      alongX?cz+s*(width/2-.35):cz,.9);
    line.castShadow=false;
  });
  for(var d=-len/2+4;d<len/2-2;d+=8){
    var dash=wbox(parent,alongX?3.4:.16,.02,alongX?.16:3.4,0xe6b93c,
      alongX?cx+d:cx,.032,alongX?cz:cz+d,.9);
    dash.castShadow=false;
  }
}
function groundStrip(parent,cx,cz,w,d,color){
  var g=new THREE.Mesh(new THREE.PlaneGeometry(w,d),mat(color,.97));
  g.rotation.x=-Math.PI/2;g.position.set(cx,-.025,cz);
  g.receiveShadow=true;parent.add(g);return g;
}
function poiBuilding(c,poi,theme,rand){
  var b=null;
  WORLD_BRANCHES.forEach(function(br){if(br.id===poi.region)b=br});
  var rotY=b?(b.side>0?-Math.PI/2:Math.PI/2):0;
  var labels={petrol:'পেট্রোল পাম্প',workshop:'ওয়ার্কশপ',garage:'গ্যারেজ',
    restaurant:'রেস্টুরেন্ট',hotel:'হোটেল',market:'বাজার',
    terminal:'বাস টার্মিনাল',police:'পুলিশ স্টেশন',
    hospital:'হাসপাতাল',school:'স্কুল',mosque:'মসজিদ',parking:'পার্কিং'};
  if(poi.type==='parking'){
    var lot=new THREE.Mesh(new THREE.PlaneGeometry(16,13),
      mat(0x4a4f55,.95));
    lot.rotation.x=-Math.PI/2;lot.position.set(poi.x,.02,poi.z);
    lot.receiveShadow=true;c.group.add(lot);
    for(var i=0;i<4;i++)
      wbox(c.detailGroup,.14,.025,5,0xf2f2ec,
        poi.x-5+i*3.4,.04,poi.z,.9).castShadow=false;
    var ps=worldSign(['পার্কিং','Parking'],'#14508c','#ffffff',3.4,1.7);
    ps.position.set(poi.x,3.1,poi.z);ps.rotation.y=rotY;c.group.add(ps);
    return;
  }
  if(poi.type==='mosque'){
    var mq=makeMosque(.85);mq.position.set(poi.x,0,poi.z);
    mq.rotation.y=rotY;c.group.add(mq);
    WorldChunkManager.addCollider(c,poi.x,poi.z,5,'মসজিদ');
    return;
  }
  var g=new THREE.Group();g.position.set(poi.x,0,poi.z);g.rotation.y=rotY;
  var accent={petrol:0xe6b93c,workshop:0x14508c,garage:0x0d6e6e,
    restaurant:0xa31e2c,hotel:0x7a3b8f,market:0xb45f06,
    terminal:0x0d6e6e,police:0x1c3a6e,hospital:0xf2efe4,
    school:0xe6b93c}[poi.type]||theme.roof;
  wbox(g,13,.16,12,0x9a948a,0,.08,2,.95).receiveShadow=true;
  wbox(g,11,5.2,8,theme.build,0,2.6,-2,.88);
  wbox(g,11.7,.5,8.7,accent,0,5.45,-2,.65);
  wbox(g,8.6,2.7,.2,0x22333d,0,1.55,2.05,.3).material=envWindowLitMat;
  if(poi.type==='petrol'){
    wbox(g,10,.35,6,0xe6b93c,0,4.6,4.5,.6);
    [-4,4].forEach(function(off){
      var pole=cyl(.12,.12,4.6,MAT.pole,off,2.3,6.8,g,8);
      pole.castShadow=true;
    });
    [-2.4,0,2.4].forEach(function(off){
      wbox(g,.85,1.35,.6,0xc1272d,off,.68,4.2,.55);
      wbox(g,.6,.5,.08,0xf2f2ec,off,1.05,4.54,.4);
    });
  }
  if(poi.type==='hospital')
    wbox(g,2.6,.8,.18,0xc1272d,0,4.35,2.1,.5);
  var sign=worldSign([poi.bn,poi.en],'#0a6b43','#ffffff',8.6,2.1);
  sign.position.set(0,6.55,1.2);g.add(sign);
  c.group.add(g);
  WorldChunkManager.addCollider(c,poi.x,poi.z,5.4,labels[poi.type]||poi.bn);
  envStats.buildings++;
}
function buildBranchChunk(c){
  var b=c.branch,theme=WORLD_THEMES[b.theme]||WORLD_THEMES.ring;
  var rand=chunkRand(c.id),frac=detailCount();
  var a0=c.idx*100+12,a1=a0+100;      /* along-road span (from main) */
  var cx=b.side*(a0+50),cz=b.jz;
  groundStrip(c.group,cx,cz,104,86,theme.ground);
  roadStrip(c.group,cx,cz,104,true,b.width);
  /* shoulders / footpaths */
  [-1,1].forEach(function(s){
    var sh=wbox(c.group,104,.07,2.2,
      b.theme==='beach'?0xe4cf9e:0x8a9a72,cx,.035,cz+s*(b.width/2+1.1),.97);
    sh.castShadow=false;
  });
  /* themed landscape bands */
  if(b.theme==='tea'||b.theme==='rice'||b.theme==='coastVillage'){
    var bushN=Math.round(90*frac);
    var bushes=new THREE.InstancedMesh(
      new THREE.SphereGeometry(.85,7,5),mat(theme.accent,.95),bushN);
    var m4=new THREE.Matrix4();
    for(var i=0;i<bushN;i++){
      var side=i%2?1:-1;
      var bx=b.side*(a0+6+rand()*92);
      var bz=cz+side*(11+rand()*24);
      var sc=.8+rand()*1.1;
      m4.makeScale(sc,sc*.62,sc);m4.setPosition(bx,.45,bz);
      bushes.setMatrixAt(i,m4);
    }
    bushes.castShadow=true;c.detailGroup.add(bushes);
  }
  if(b.theme==='beach'){
    var sea=new THREE.Mesh(new THREE.PlaneGeometry(104,34),
      new THREE.MeshStandardMaterial({color:0x1f7fa8,roughness:.22,
        metalness:.12}));
    sea.rotation.x=-Math.PI/2;
    sea.position.set(cx,.01,cz-30);c.group.add(sea);
    for(var u=0;u<Math.round(7*frac);u++){
      var ux=b.side*(a0+10+rand()*84),uz=cz-13-rand()*7;
      var umb=new THREE.Mesh(new THREE.ConeGeometry(1.7,.7,9),
        mat([0xc1272d,0xe6b93c,0x0d6e6e][u%3],.8));
      umb.position.set(ux,2.15,uz);umb.castShadow=true;
      c.detailGroup.add(umb);
      cyl(.04,.04,2.1,MAT.pole,ux,1.05,uz,c.detailGroup,6);
    }
  }
  if(b.theme==='port'||b.theme==='industrial'||b.theme==='riverTown'){
    var water=new THREE.Mesh(new THREE.PlaneGeometry(104,20),
      new THREE.MeshStandardMaterial({color:0x2e6b8a,roughness:.25,
        metalness:.1}));
    water.rotation.x=-Math.PI/2;
    water.position.set(cx,.008,cz+27);c.group.add(water);
    if(c.idx===2){
      var boat=makeBoat(0x8a5a3b);
      boat.position.set(b.side*268,.05,cz+27);
      boat.rotation.y=Math.PI/2;c.detailGroup.add(boat);
      animatedProps.push({obj:boat,kind:'boat',phase:rand()*6});
    }
    if(b.theme!=='riverTown')
      for(var ci=0;ci<Math.round(6*frac);ci++){
        var cont=wbox(c.detailGroup,6,2.6,2.5,
          [0xc1272d,0x14508c,0x0d6e6e,0xb45f06][ci%4],
          b.side*(a0+14+rand()*76),1.3,cz-15-rand()*8,.7);
        cont.rotation.y=(rand()-.5)*.24;
      }
  }
  if(b.theme==='tea'||b.theme==='beach'||b.theme==='town'){
    for(var hi=0;hi<3;hi++){
      var hill=new THREE.Mesh(
        new THREE.ConeGeometry(20+rand()*16,13+rand()*12,9),
        mat(theme.accent,.97));
      hill.position.set(b.side*(a0+16+hi*36+rand()*10),
        5,cz+(hi%2?1:-1)*(38+rand()*10));
      hill.castShadow=true;c.group.add(hill);
    }
  }
  /* buildings / houses / stalls along the road */
  var shops=['বাংলা বাজার','রহিম স্টোর','চা ও নাস্তা','মোবাইল সার্ভিস',
    'জনতা ফার্মেসি','আল-আমিন হোটেল','নিউ মার্কেট','বই ঘর'];
  var nBuild=c.idx===2?5:3;
  for(var bi=0;bi<nBuild;bi++){
    if(rand()>frac+.25)continue;
    var sideB=bi%2?1:-1;
    var bx2=b.side*(a0+14+bi*19+rand()*7);
    var bz2=cz+sideB*(15+rand()*5);
    if(b.theme==='rice'||b.theme==='coastVillage'||b.theme==='tea'){
      var house=makeVillageHouse(
        [0xe8dcc2,0xd8c6a5,0xc9d4c2][bi%3],
        [0x9a5a44,0x7a8a92,0xb45f06][bi%3]);
      house.position.set(bx2,0,bz2);
      house.rotation.y=sideB>0?Math.PI:0;
      c.group.add(house);
      WorldChunkManager.addCollider(c,bx2,bz2,4.6,'বাড়ি');
    }else{
      worldBuilding(c,c.group,bx2,bz2,sideB>0?Math.PI:0,theme,rand,
        shops[Math.floor(rand()*shops.length)]);
    }
  }
  if(c.idx===1&&frac>.5){
    var stall=makeStall('চা স্টল',0xc1272d,0xe6b93c);
    stall.position.set(b.side*(a0+48),.12,cz-9.5);
    stall.rotation.y=Math.PI;c.detailGroup.add(stall);
    WorldChunkManager.addCollider(c,b.side*(a0+48),cz-9.5,1.6,'চা স্টল');
  }
  /* trees (instanced) */
  var treeSpots=[];
  var nTrees=Math.round(16*frac);
  for(var ti=0;ti<nTrees;ti++){
    var tSide=ti%2?1:-1;
    treeSpots.push({x:b.side*(a0+5+rand()*94),
      z:cz+tSide*(9+rand()*16)});
  }
  worldTrees(c,c.detailGroup,treeSpots,theme,rand,
    b.theme==='beach'||b.theme==='coastVillage');
  /* streetlights + electric poles */
  for(var li=0;li<3;li++){
    var lx=b.side*(a0+18+li*34),lz=cz+(li%2?1:-1)*(b.width/2+1.6);
    cyl(.06,.09,7.2,MAT.pole,lx,3.6,lz,c.detailGroup,7);
    wbox(c.detailGroup,2.2,.1,.1,0x4c565e,lx,7.15,
      lz-(li%2?1:-1)*1.05,.5);
    var lampHead=new THREE.Mesh(worldGeo(.8,.13,.32),
      envReg(envLampMats,std(0xf5f2df,.4,0,
        {emissive:0xfff3c4,emissiveIntensity:.35})));
    lampHead.position.set(lx,7.08,lz-(li%2?1:-1)*2.0);
    c.detailGroup.add(lampHead);
    WorldChunkManager.addCollider(c,lx,lz,.32,'বাতির খুঁটি');
  }
  /* entrance + destination signs, roundabout at branch end */
  if(c.idx===0){
    var es=worldSign([b.bn+' →',b.en],'#0a6b43','#ffffff',5.2,2.4);
    es.position.set(b.side*22,3.6,cz+9.5);
    es.rotation.y=b.side>0?-Math.PI/2.6:Math.PI/2.6;
    c.group.add(es);
    cyl(.07,.07,3.4,MAT.pole,b.side*22,1.7,cz+9.5,c.group,7);
    WorldChunkManager.addCollider(c,b.side*22,cz+9.5,.4,b.bn+' সাইন');
  }
  if(c.idx===2){
    var ws=worldSign([b.bn,b.sub],'#0a6b43','#ffffff',6.4,2.8);
    ws.position.set(b.side*282,4.1,cz+11);
    ws.rotation.y=b.side>0?-Math.PI/2.4:Math.PI/2.4;
    c.group.add(ws);
    cyl(.08,.08,3.8,MAT.pole,b.side*282,1.9,cz+11,c.group,7);
    /* roundabout island where branch meets the ring road */
    var island=new THREE.Mesh(new THREE.CylinderGeometry(4.2,4.5,.5,20),
      mat(0x4c7a38,.95));
    island.position.set(b.side*300,.25,cz);
    island.castShadow=true;island.receiveShadow=true;c.group.add(island);
    var ring=new THREE.Mesh(new THREE.TorusGeometry(7.6,.16,6,36),
      mat(0xf2f2ec,.9));
    ring.rotation.x=Math.PI/2;ring.position.set(b.side*300,.05,cz);
    c.group.add(ring);
    WorldChunkManager.addCollider(c,b.side*300,cz,4.4,'রাউন্ডঅ্যাবাউট');
    /* destination POIs for this region */
    WORLD_POIS.forEach(function(p){
      if(p.region===b.id&&Math.abs(p.x)>200)poiBuilding(c,p,theme,rand);
    });
  }
  WorldChunkManager.stats.objects+=c.group.children.length;
}
function buildRingChunk(c){
  var theme=WORLD_THEMES.ring,rand=chunkRand(c.id),frac=detailCount();
  var len=c.z1-c.z0,cz=(c.z0+c.z1)/2,cx=c.side*300;
  groundStrip(c.group,cx,cz,86,len+6,theme.ground);
  roadStrip(c.group,cx,cz,len+8,false,12,.006);
  [-1,1].forEach(function(s){
    var sh=wbox(c.group,2.2,.07,len+6,0x8a9a72,
      cx+s*7.1,.035,cz,.97);
    sh.castShadow=false;
  });
  var shops=['রিং রোড বাজার','চা স্টল','রহিম স্টোর','মোবাইল সার্ভিস'];
  for(var bi=0;bi<3;bi++){
    if(rand()>frac+.3)continue;
    var sideB=bi%2?1:-1;
    var bx=cx+sideB*(16+rand()*6);
    var bz=c.z0+len*(.22+bi*.28)+rand()*8;
    if(rand()<.45){
      var house=makeVillageHouse(0xe8dcc2,0x9a5a44);
      house.position.set(bx,0,bz);
      house.rotation.y=sideB>0?-Math.PI/2:Math.PI/2;
      c.group.add(house);
      WorldChunkManager.addCollider(c,bx,bz,4.6,'বাড়ি');
    }else{
      worldBuilding(c,c.group,bx,bz,
        sideB>0?-Math.PI/2:Math.PI/2,theme,rand,
        shops[Math.floor(rand()*shops.length)]);
    }
  }
  var treeSpots=[];
  for(var ti=0;ti<Math.round(14*frac);ti++)
    treeSpots.push({x:cx+(ti%2?1:-1)*(10+rand()*18),
      z:c.z0+rand()*len});
  worldTrees(c,c.detailGroup,treeSpots,theme,rand,false);
  /* fields */
  for(var fi=0;fi<Math.round(5*frac);fi++){
    var field=new THREE.Mesh(new THREE.PlaneGeometry(24,16),
      mat(fi%2?0x8fbf5a:0x5d9440,.97));
    field.rotation.x=-Math.PI/2;
    field.position.set(cx+(fi%2?1:-1)*30,.005,
      c.z0+len*(fi+.5)/5);
    field.receiveShadow=true;c.detailGroup.add(field);
  }
  WorldChunkManager.stats.objects+=c.group.children.length;
}
/* Clear main-road scenery that would block branch corridors
   (buildings/props across the side streets), keeping signal
   poles, metro pillars and the road itself. */
function clearWorldCorridors(){
  scene.updateMatrixWorld(true);
  var candidates=[];
  scene.traverse(function(o){
    if(o===scene||!o.parent)return;
    if(o.parent!==scene&&
       !(o.parent.name&&o.parent.name.indexOf('envChunk')===0))return;
    if(o.isInstancedMesh||o.isLineSegments||o.isSprite)return;
    candidates.push(o);
  });
  var box3=new THREE.Box3(),size=new THREE.Vector3();
  candidates.forEach(function(o){
    try{box3.setFromObject(o)}catch(e){return}
    if(!isFinite(box3.min.x))return;
    box3.getSize(size);
    if(size.x>90||size.z>90||size.y>70)return;   /* ground/road/deck */
    if(box3.max.y<0.4)return;                    /* flat paint */
    for(var i=0;i<WORLD_BRANCHES.length;i++){
      var b=WORLD_BRANCHES[i];
      var x0=b.side>0?15:-318,x1=b.side>0?318:-15;
      if(box3.max.x>x0&&box3.min.x<x1&&
         box3.max.z>b.jz-7.2&&box3.min.z<b.jz+7.2&&
         Math.abs((box3.min.x+box3.max.x)/2)>15){
        o.visible=false;o.userData.worldCleared=true;
        return;
      }
    }
  });
  /* drop colliders inside branch corridors (keep near-main
     obstacles like metro pillars / signal poles) */
  for(var ci=colliders.length-1;ci>=0;ci--){
    var col=colliders[ci];
    if(Math.abs(col.x)<=17)continue;
    for(var bi=0;bi<WORLD_BRANCHES.length;bi++){
      var br=WORLD_BRANCHES[bi];
      if(col.x*br.side>17&&Math.abs(col.z-br.jz)<7.6){
        colliders.splice(ci,1);break;
      }
    }
  }
}
