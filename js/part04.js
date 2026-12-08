
/* ============================================================
   Phase 4 environment module (single-file modules):
   EnvironmentManager / CityEnvironment / VillageEnvironment /
   HighwayEnvironment / BuildingManager / RoadManager /
   VegetationManager / WaterSystem / StreetObjectManager /
   PedestrianEnvironment. All scenery is real 3D geometry with
   shared materials; objects live in 100m chunks that load /
   unload by distance, and detail groups follow the graphics
   quality setting. Colliders feed the Phase 2 collision and
   Phase 3 camera-collision systems.
   ============================================================ */
function gbox(parent,w,h,d,color,x,y,z,rough,shadow){
  var m=box(w,h,d,mat(color,rough==null?.85:rough),x,y,z,parent,shadow);
  if(shadow===false)m.castShadow=false;
  return m;
}
function gableRoof(parent,w,d,h,color,y){
  var slabLen=Math.sqrt((w/2)*(w/2)+h*h)+0.35;
  var ang=Math.atan2(h,w/2);
  [-1,1].forEach(function(s){
    var slab=gbox(parent,slabLen,0.09,d+0.5,color,s*w/4,y+h/2,0,.55);
    slab.rotation.z=-s*ang;
  });
  gbox(parent,0.16,0.14,d+0.5,color,0,y+h+0.02,0,.55,false);
}
function makeStall(label,awningColor,goodsColor){
  var g=new THREE.Group();
  gbox(g,1.7,1.05,3.0,0x8a6a44,0,0.53,0,.9);
  gbox(g,1.85,0.08,3.15,0x6e5233,0,1.09,0,.9,false);
  [-1.35,1.35].forEach(function(off){
    cyl(.04,.04,2.25,MAT.pole,0.78,1.12,off,g);
    cyl(.04,.04,2.25,MAT.pole,-0.78,1.12,off,g);
  });
  var awn=gbox(g,2.25,0.07,3.6,awningColor,0,2.32,0,.85);
  awn.rotation.z=-0.13;
  var sign=signBoard([label],'#ffffff','#a31e2c',2.9,0.8);
  sign.position.set(0.86,1.86,0);sign.rotation.y=Math.PI/2;g.add(sign);
  for(var i=0;i<7;i++){
    var s=new THREE.Mesh(new THREE.SphereGeometry(0.17,7,6),mat(goodsColor,.7));
    s.position.set(rr(-.55,.55),1.28,rr(-1.25,1.25));g.add(s);
  }
  gbox(g,.45,.45,.45,0xb45f06,-0.4,0.23,1.85,.9,false);
  gbox(g,.45,.45,.45,0x2e7d4f,0.35,0.23,-1.85,.9,false);
  envStats.stalls++;envStats.props++;
  return g;
}
function placeStall(x,z,rotY,label,awning,goods,detail){
  var st=makeStall(label,awning,goods);
  st.position.set(x,0.15,z);st.rotation.y=rotY;
  envAdd(st,z,detail);
  addCollider(x,z,1.55,label);
  return st;
}
function makeRickshaw(color){
  var g=new THREE.Group();
  gbox(g,1.15,0.14,1.5,color,0,0.72,0.25,.6);
  gbox(g,1.15,0.62,0.14,color,0,1.05,0.95,.6);
  var canopy=new THREE.Mesh(
    new THREE.CylinderGeometry(0.78,0.78,1.2,12,1,true,0,Math.PI),
    new THREE.MeshStandardMaterial({color:color,roughness:.7,side:THREE.DoubleSide}));
  canopy.rotation.z=Math.PI/2;canopy.rotation.y=Math.PI/2;
  canopy.position.set(0,1.28,0.62);canopy.castShadow=true;g.add(canopy);
  gbox(g,0.5,0.1,0.5,0x333333,0,0.78,-0.85,.8,false);
  var bar=cyl(.03,.03,0.85,MAT.pole,0,1.05,-1.15,g,6);
  bar.rotation.z=Math.PI/2;
  [[-0.62,0.55],[0.62,0.55],[0,-1.05]].forEach(function(wp){
    var w=new THREE.Mesh(new THREE.TorusGeometry(0.34,0.035,6,18),mat(0x222222,.8));
    w.position.set(wp[0],0.34,wp[1]);w.castShadow=true;g.add(w);
    var hub=cyl(.04,.04,.06,MAT.pole,wp[0],0.34,wp[1],g,6);
    hub.rotation.z=Math.PI/2;
  });
  envStats.props++;
  return g;
}
function makeMosque(scale){
  var g=new THREE.Group(),s=scale||1;
  gbox(g,9*s,5.2*s,11*s,0xf2efe4,0,2.6*s,0,.8);
  gbox(g,9.6*s,0.5*s,11.6*s,0x0d6e6e,0,5.45*s,0,.7);
  var dome=new THREE.Mesh(new THREE.SphereGeometry(2.7*s,16,10,0,Math.PI*2,0,Math.PI/2),
    mat(0x0d7a5c,.45,.25));
  dome.position.y=5.7*s;dome.castShadow=true;g.add(dome);
  cyl(.07*s,.07*s,1.3*s,mat(0xe6b93c,.35,.7),0,8.9*s,0,g,6);
  var min=cyl(.55*s,.75*s,11*s,0xf2efe4,5.6*s,5.5*s,-4*s,g,10);
  var cone=new THREE.Mesh(new THREE.ConeGeometry(.95*s,2.2*s,10),mat(0x0d7a5c,.5,.2));
  cone.position.set(5.6*s,12.1*s,-4*s);cone.castShadow=true;g.add(cone);
  for(var i=0;i<3;i++)
    gbox(g,0.1,2.4*s,1.3*s,0x2e4757,-4.55*s,2.4*s,(-3.2+i*3.2)*s,.3,false);
  var sign=signBoard(['মসজিদ'],'#0d6e6e','#ffffff',3.4*s,1.1*s);
  sign.position.set(-4.7*s,4.6*s,0);sign.rotation.y=-Math.PI/2;g.add(sign);
  envStats.buildings++;
  return g;
}
function landmarkSign(x,z,lines,bg){
  var g=new THREE.Group();g.position.set(x,0,z);
  cyl(.07,.07,3.4,MAT.pole,0,1.7,0,g);
  var p=signBoard(lines,bg||'#14508c','#ffffff',3.6,2.1);
  p.position.y=4.15;p.rotation.y=x<0?Math.PI/2.7:-Math.PI/2.7;g.add(p);
  envAdd(g,z);addCollider(x,z,0.4,lines[0]);
  envStats.props++;
  return g;
}
function makePalm(h,lean){
  var g=new THREE.Group();
  var segs=5,px=0;
  for(var i=0;i<segs;i++){
    var t=cyl(.11,.15,h/segs,mat(0x7a6248,.95),px,(i+0.5)*h/segs,0,g,7);
    t.rotation.z=lean*0.22;px+=lean*h/segs*0.55;
  }
  var topY=h,topX=px;
  for(var f=0;f<8;f++){
    var pivot=new THREE.Group();
    pivot.position.set(topX,topY+0.15,0);
    pivot.rotation.y=f/8*Math.PI*2;
    var frond=gbox(pivot,2.7,0.05,0.44,0x3f7d34,1.25,0.32,0,.9,false);
    frond.rotation.z=-0.42;
    g.add(pivot);
  }
  for(var c=0;c<4;c++){
    var nut=new THREE.Mesh(new THREE.SphereGeometry(0.16,7,6),mat(0x6b7a3a,.8));
    nut.position.set(topX+rr(-.3,.3),topY-0.12,rr(-.3,.3));g.add(nut);
  }
  envStats.trees++;
  return g;
}
function makeBanana(){
  var g=new THREE.Group();
  cyl(.13,.19,2.4,mat(0x6f9a4e,.9),0,1.2,0,g,7);
  for(var i=0;i<6;i++){
    var pivot=new THREE.Group();
    pivot.position.set(0,2.45,0);
    pivot.rotation.y=i/6*Math.PI*2+rr(-.2,.2);
    var leaf=gbox(pivot,2.4,0.04,0.64,0x4c9440,1.1,0.42,0,.9,false);
    leaf.rotation.z=-rr(.3,.55);
    g.add(pivot);
  }
  envStats.trees++;
  return g;
}
function makeBambooGrove(){
  var g=new THREE.Group();
  for(var i=0;i<9;i++){
    var x=rr(-1.4,1.4),z=rr(-1.4,1.4),h=rr(5.5,8);
    cyl(.05,.07,h,mat(0x7aa64e,.85),x,h/2,z,g,6);
    var tuft=new THREE.Mesh(new THREE.SphereGeometry(rr(.7,1.05),7,5),mat(0x4c9440,.95));
    tuft.position.set(x,h+0.3,z);tuft.scale.y=1.5;tuft.castShadow=true;g.add(tuft);
  }
  envStats.trees++;
  return g;
}
function makeVillageHouse(wallColor,roofColor){
  var g=new THREE.Group();
  var w=rr(5.5,7.5),d=rr(6.5,9),h=rr(2.7,3.4);
  gbox(g,w+2.4,0.14,d+2.6,0xb8a888,0,0.07,0,.98,false);      // courtyard
  gbox(g,w,h,d,wallColor,0,h/2+0.1,0,.9);
  gableRoof(g,w+0.7,d,h*0.52,roofColor,h+0.1);
  gbox(g,0.1,1.95,1.0,0x5a3d26,-w/2-0.03,1.08,rr(-1.5,1.5),.85,false);
  [-d/4,d/4].forEach(function(off){
    gbox(g,0.1,0.95,1.15,0x2e4757,-w/2-0.03,1.75,off,.3,false);
    gbox(g,0.12,0.08,1.3,0xf2efe4,-w/2-0.05,2.28,off,.8,false);
  });
  gbox(g,1.6,0.12,2.6,0x9a8a72,-w/2-0.85,0.16,0,.95,false);  // porch slab
  envStats.houses++;envStats.buildings++;
  return g;
}
function makeBoat(color){
  var g=new THREE.Group();
  var hull=gbox(g,1.5,0.55,4.6,color,0,0.28,0,.75);
  hull.scale.x=1;
  var bow=gbox(g,1.1,0.5,1.1,color,0,0.42,-2.7,.75);
  bow.rotation.x=-0.35;bow.rotation.y=Math.PI/4;
  gbox(g,1.3,0.09,3.9,0x8a6a44,0,0.58,0,.9,false);
  gbox(g,1.15,0.75,1.7,0xd8c6a5,0,0.95,0.8,.85,false);
  gableRoof(g,1.35,1.9,0.4,0x9a5a44,1.32);
  envStats.props++;
  return g;
}
function makeCow(color){
  var g=new THREE.Group();
  gbox(g,0.72,0.78,1.65,color,0,0.95,0,.9);
  gbox(g,0.5,0.55,0.62,color,0,1.12,-1.05,.9);
  gbox(g,0.42,0.3,0.3,0xd8b8a8,0,0.92,-1.42,.9,false);
  [[-0.26,-0.62],[0.26,-0.62],[-0.26,0.62],[0.26,0.62]].forEach(function(lp){
    cyl(.07,.06,0.62,mat(color,.9),lp[0],0.31,lp[1],g,6);
  });
  var tail=cyl(.03,.02,0.85,mat(0x4a3a2c,.95),0,0.85,0.92,g,5);
  tail.rotation.x=0.25;
  envStats.props++;
  return g;
}
function makeTruck(color){
  var g=new THREE.Group();
  gbox(g,2.35,2.5,6.4,color,0,1.85,0.7,.7);
  gbox(g,2.3,1.7,1.9,0xe8e4da,0,1.35,-3.4,.5);
  gbox(g,2.1,0.8,0.12,0x22333d,0,1.75,-4.38,.25,false);
  [[-1.0,-3.3],[1.0,-3.3],[-1.0,2.4],[1.0,2.4]].forEach(function(wp){
    var w=new THREE.Mesh(new THREE.CylinderGeometry(.48,.48,.3,14),mat(0x17191b,.92));
    w.rotation.z=Math.PI/2;w.position.set(wp[0],0.48,wp[1]);g.add(w);
  });
  envStats.props++;
  return g;
}
function makeBus(color,label){
  var g=new THREE.Group();
  gbox(g,2.5,2.7,9.5,color,0,1.75,0,.55);
  gbox(g,2.54,0.95,8.6,0x22333d,0,2.45,0,.2,false);
  gbox(g,2.54,0.4,9.54,0xf2f2ee,0,0.75,0,.6,false);
  var sign=signBoard([label],'#ffffff','#a31e2c',3.6,0.9);
  sign.position.set(0,3.35,0);sign.rotation.y=Math.PI/2;g.add(sign);
  [[-1.05,-3.4],[1.05,-3.4],[-1.05,3.4],[1.05,3.4]].forEach(function(wp){
    var w=new THREE.Mesh(new THREE.CylinderGeometry(.5,.5,.3,14),mat(0x17191b,.92));
    w.rotation.z=Math.PI/2;w.position.set(wp[0],0.5,wp[1]);g.add(w);
  });
  envStats.props++;
  return g;
}

/* PedestrianEnvironment: respectful low-poly people with basic
   standing / walking / talking / waiting / crossing animation.
   They stay off the carriageway; the zebra-crossing group waits
   or steps back when the player approaches — no dangerous
   pedestrian collision behaviour. */
var SKIN=[0x8a5a3b,0x9a6a44,0x7a4e32,0xa87952];
var CLOTH=[0x2e6b8a,0xb45f06,0x2e7d4f,0xa31e2c,0xe0d6c2,0x3a5a8c,0x7a3b8f,0xd8d3c3];
function makePerson(opts){
  opts=opts||{};
  var g=new THREE.Group();
  var s=opts.child?0.62:rr(.92,1.04);
  var cloth=opts.color||pick(CLOTH),skin=pick(SKIN);
  var legL=new THREE.Group(),legR=new THREE.Group();
  legL.position.set(-0.11*s,0.86*s,0);legR.position.set(0.11*s,0.86*s,0);
  var legMat=mat(opts.dress?cloth:pick([0x333a44,0x5a4632,0x2e4757,0xe0d6c2]),.9);
  [legL,legR].forEach(function(leg){
    var m=new THREE.Mesh(new THREE.CylinderGeometry(.075*s,.06*s,.86*s,7),legMat);
    m.position.y=-0.43*s;m.castShadow=true;leg.add(m);g.add(leg);
  });
  if(opts.dress){
    var skirt=new THREE.Mesh(new THREE.CylinderGeometry(.21*s,.34*s,.95*s,10),mat(cloth,.9));
    skirt.position.y=0.82*s;skirt.castShadow=true;g.add(skirt);
  }
  var torso=new THREE.Mesh(new THREE.CylinderGeometry(.19*s,.23*s,.68*s,9),mat(cloth,.88));
  torso.position.y=1.2*s;torso.castShadow=true;g.add(torso);
  if(opts.vest)gbox(g,0.44*s,0.4*s,0.4*s,0xe6b93c,0,1.26*s,0,.7,false);
  var armL=new THREE.Group(),armR=new THREE.Group();
  armL.position.set(-0.27*s,1.46*s,0);armR.position.set(0.27*s,1.46*s,0);
  [armL,armR].forEach(function(arm){
    var m=new THREE.Mesh(new THREE.CylinderGeometry(.055*s,.045*s,.66*s,7),mat(cloth,.9));
    m.position.y=-0.3*s;m.castShadow=true;arm.add(m);
    var hand=new THREE.Mesh(new THREE.SphereGeometry(.06*s,7,6),mat(skin,.75));
    hand.position.y=-0.64*s;arm.add(hand);
    arm.rotation.z=(arm===armL?1:-1)*0.12;
    g.add(arm);
  });
  var head=new THREE.Mesh(new THREE.SphereGeometry(.155*s,11,9),mat(skin,.7));
  head.position.y=1.72*s;head.castShadow=true;g.add(head);
  if(opts.dress){
    var scarf=new THREE.Mesh(new THREE.SphereGeometry(.175*s,11,8,0,Math.PI*2,0,Math.PI*0.62),
      mat(pick(CLOTH),.9));
    scarf.position.y=1.76*s;g.add(scarf);
  }else if(opts.helmet){
    var helm=new THREE.Mesh(new THREE.SphereGeometry(.18*s,11,7,0,Math.PI*2,0,Math.PI/2),
      mat(0xe6b93c,.5));
    helm.position.y=1.78*s;g.add(helm);
  }else if(opts.cap||rng()<.4){
    var cap=new THREE.Mesh(new THREE.SphereGeometry(.165*s,11,7,0,Math.PI*2,0,Math.PI/2),
      mat(opts.capColor||pick(CLOTH),.85));
    cap.position.y=1.77*s;g.add(cap);
  }
  if(opts.bag)gbox(g,0.3*s,0.38*s,0.14*s,pick(CLOTH),0,1.24*s,0.27*s,.85,false);
  envStats.pedestrians++;
  return {group:g,legL:legL,legR:legR,armL:armL,armR:armR,head:head,scale:s};
}
function addPedestrian(x,z,rotY,behavior,opts){
  var p=makePerson(opts||{});
  p.group.position.set(x,behavior==='cross'?0:0.18,z);
  p.group.rotation.y=rotY;
  envAdd(p.group,z,'medium');
  p.behavior=behavior;p.homeX=x;p.homeZ=z;p.phase=rng()*6.28;
  p.dir=rotY>1.4&&rotY<4.8?1:-1;
  p.range=(opts&&opts.range)||26;
  p.speed=(opts&&opts.speed)||rr(.9,1.5);
  p.state='wait';p.timer=rr(0,4);
  pedestrians.push(p);
  return p;
}
function updatePedestrians(dt,t){
  var pedFrac=(typeof TRAFFIC_SET!=='undefined')
    ?(TRAFFIC_SET.pedDensity==='low'?0.45:TRAFFIC_SET.pedDensity==='high'?1:0.75):1;
  for(var i=0;i<pedestrians.length;i++){
    var p=pedestrians[i],g=p.group;
    if((i%20)/20>=pedFrac){g.visible=false;continue}
    if(Math.abs(g.position.z-G.z)>300||envQuality==='low'){g.visible=false;continue}
    g.visible=true;
    p.phase+=dt*(p.behavior==='walk'||p.behavior==='cross'?p.speed*3.4:1.6);
    var swing=0;
    if(p.behavior==='walk'){
      g.position.z+=p.dir*p.speed*dt;
      if(g.position.z>p.homeZ+p.range)p.dir=-1;
      if(g.position.z<p.homeZ-p.range)p.dir=1;
      g.rotation.y=p.dir>0?Math.PI:0;
      swing=Math.sin(p.phase)*0.55;
    }else if(p.behavior==='cross'){
      /* Safe crossing: wait at the kerb while the player is near
         and moving; hurry across only when the road is clear. */
      var playerNear=Math.abs(G.z-g.position.z)<34&&Math.abs(G.speed)>2.5;
      /* Phase 5: also wait for AI traffic; at a signalized
         crossing, cross while the main road has red */
      var trafficNear=false,signalRed=false;
      if(typeof IntersectionManager!=='undefined'){
        var ix=IntersectionManager.nearest(g.position.z);
        if(ix&&Math.abs(ix.z-g.position.z)<6)
          signalRed=IntersectionManager.mainPhase(ix)==='red';
      }
      if(!signalRed&&typeof traffic!=='undefined'){
        for(var ti=0;ti<traffic.length;ti++){
          var tv=traffic[ti];
          if(!tv.active||tv.parked||tv.mode!=='drive')continue;
          var tdz=(g.position.z-tv.z)*tv.dir;
          if(tdz>0&&tdz<30&&tv.speed>2.5&&
             Math.abs(tv.x-g.position.x)<9){trafficNear=true;break}
        }
      }
      if(p.state==='wait'){
        p.timer-=dt;
        if(p.timer<=0&&!playerNear&&!trafficNear)p.state='crossing';
        g.position.x=p.homeX;
      }else{
        var targetX=p.homeX<0?12.4:-12.4;
        var step=Math.sign(targetX-g.position.x)*p.speed*1.35*dt;
        if(playerNear&&Math.abs(G.x-g.position.x)<4.5)
          g.position.z+= (g.position.z<G.z?-1:1)*dt*2.2;   // step aside
        else g.position.x+=step;
        g.rotation.y=targetX>g.position.x?-Math.PI/2:Math.PI/2;
        swing=Math.sin(p.phase)*0.6;
        if(Math.abs(g.position.x-targetX)<0.3){
          p.homeX=targetX;p.state='wait';p.timer=rr(3,8);
          g.position.z=p.homeZ;
        }
      }
    }else if(p.behavior==='talk'){
      p.armR.rotation.x=-0.7+Math.sin(t*2.2+p.phase)*0.35;
      p.head.rotation.y=Math.sin(t*0.9+p.phase)*0.3;
    }else if(p.behavior==='vendor'){
      p.armR.rotation.x=-0.9+Math.sin(t*1.7+p.phase)*0.3;
      p.armL.rotation.x=-0.4+Math.cos(t*1.3+p.phase)*0.2;
    }else if(p.behavior==='helper'){
      p.armR.rotation.z=-2.5+Math.sin(t*3.2)*0.45;         // directing traffic
      p.armL.rotation.x=-0.5;
    }else if(p.behavior==='worker'){
      p.armR.rotation.x=-1.1+Math.sin(t*2.6+p.phase)*0.55;
      g.rotation.x=0.12+Math.sin(t*2.6+p.phase)*0.06;
    }else{ /* stand / wait */
      p.armL.rotation.x=Math.sin(t*0.8+p.phase)*0.08;
      p.armR.rotation.x=-Math.sin(t*0.8+p.phase)*0.08;
    }
    p.legL.rotation.x=swing;p.legR.rotation.x=-swing;
    if(p.behavior==='walk'||p.behavior==='cross'){
      p.armL.rotation.x=-swing*0.7;p.armR.rotation.x=swing*0.7;
      g.position.y=(p.behavior==='cross'?0:0.18)+Math.abs(Math.sin(p.phase))*0.035;
    }
  }
}

/* Street furniture shared by all zones (StreetObjectManager) */
function buildStreetFurniture(){
  var spots=[
    {x:-14.9,z:640},{x:14.9,z:505},{x:-12.6,z:350},{x:12.6,z:255},
    {x:-9.8,z:-300},{x:9.8,z:-395},{x:-12.8,z:-585},{x:12.8,z:-700}
  ];
  spots.forEach(function(sp){
    var g=new THREE.Group();g.position.set(sp.x,0.18,sp.z);
    var bin=cyl(.32,.27,.78,mat(0x2e7d4f,.7),0,0.39,0,g,10);
    cyl(.35,.35,.08,mat(0x1e5636,.7),0,0.82,0,g,10);
    gbox(g,0.5,0.09,2.0,0x7a5a38,sp.x<0?-0.85:0.85,0.55,0,.9,false);
    gbox(g,0.5,0.5,0.09,0x5a4632,sp.x<0?-0.85:0.85,0.28,-0.85,.9,false);
    gbox(g,0.5,0.5,0.09,0x5a4632,sp.x<0?-0.85:0.85,0.28,0.85,.9,false);
    /* flower bed */
    gbox(g,0.9,0.32,2.2,0x8a6a44,sp.x<0?0.95:-0.95,0.16,0,.95,false);
    for(var i=0;i<6;i++){
      var fl=new THREE.Mesh(new THREE.SphereGeometry(0.13,7,6),
        mat(pick([0xd84a6b,0xe6b93c,0xf2f2ee,0xb45f06]),.7));
      fl.position.set((sp.x<0?0.95:-0.95)+rr(-.25,.25),0.42,rr(-.9,.9));
      g.add(fl);
    }
    envAdd(g,sp.z,'high');
    envStats.props+=3;
  });
  /* Roadside banners on poles (animated cloth) */
  [[-15.2,585],[15.2,455],[-12.9,315],[12.9,205],[-13.1,-545],[13.1,-675]]
  .forEach(function(bp){
    var g=new THREE.Group();g.position.set(bp[0],0,bp[1]);
    cyl(.05,.05,4.6,MAT.pole,0,2.3,0,g);
    var cloth=signBoard([pick(['ঢাকা শহর','গাছ লাগান','সাবধানে চালান','পরিষ্কার রাখুন'])],
      pick(['#006a4e','#14508c','#a31e2c']),'#ffffff',2.2,1.5);
    cloth.position.set(bp[0]<0?0.75:-0.75,3.7,0);
    cloth.rotation.y=Math.PI/2;g.add(cloth);
    animatedProps.push({obj:cloth,kind:'flag',phase:rng()*6.28});
    envAdd(g,bp[1],'medium');
    envStats.props++;
  });
}

function buildDhakaEnvironment(){
  /* Flyover crossing overhead (elevated road) */
  var fly=new THREE.Group();fly.position.z=500;
  gbox(fly,76,1.1,9.5,0xb9bcb8,0,8.6,0,.92);
  gbox(fly,76,0.8,0.4,0x9ea39f,0,9.5,-4.55,.92,false);
  gbox(fly,76,0.8,0.4,0x9ea39f,0,9.5,4.55,.92,false);
  gbox(fly,76,0.16,0.3,0xe6b93c,0,9.2,0,.8,false);
  [-15.9,15.9,-30,30].forEach(function(x){
    cyl(.95,1.1,8.1,mat(0xb0b4ae,.92),x,4.05,0,fly,12);
    if(Math.abs(x)<20)addCollider(x,500,1.15,'ফ্লাইওভারের পিলার');
  });
  var flySign=signBoard(['ফ্লাইওভার','উত্তরা • মিরপুর'],'#0a6b43','#ffffff',7,2.4);
  flySign.position.set(-6,6.9,4.9);fly.add(flySign);
  envAdd(fly,500);envStats.buildings++;
  /* Underpass portal the road passes through */
  var up=new THREE.Group();up.position.z=452;
  [-1,1].forEach(function(s){
    gbox(up,1.2,5.4,26,0xa8aca6,s*13.7,2.7,0,.92);
    [441,452,463].forEach(function(wz){
      addCollider(s*13.7,wz,1.4,'আন্ডারপাসের দেয়াল');
    });
  });
  gbox(up,28.6,1.0,26,0xb9bcb8,0,5.9,0,.92);
  var upSign=signBoard(['আন্ডারপাস','Underpass'],'#14508c','#ffffff',6,1.8);
  upSign.position.set(0,4.6,13.2);up.add(upSign);
  envAdd(up,452);envStats.buildings++;
  /* Landmarks: hospital, school, mall, office, mosque */
  landmarkSign(-15.1,648,['হাসপাতাল','Hospital'],'#a31e2c');
  landmarkSign(-15.1,732,['স্কুল','School'],'#b45f06');
  landmarkSign(-15.1,682,['শপিং মল','Shopping Mall'],'#7a3b8f');
  landmarkSign(15.1,768,['অফিস ভবন','Office'],'#14508c');
  var mosque=makeMosque(1.05);
  mosque.position.set(26,0,472);mosque.rotation.y=Math.PI;
  envAdd(mosque,472);addCollider(24,472,4.5,'মসজিদ');
  /* Bus terminal (left) with parked buses */
  var term=new THREE.Group();term.position.set(-23,0,700);
  gbox(term,13,0.25,34,0x9a948a,0,0.12,0,.95,false);
  gbox(term,11,0.35,30,0x0d6e6e,-1,5.6,0,.65);
  [-13,-4.5,4.5,13].forEach(function(off){
    cyl(.14,.14,5.6,MAT.pole,3.6,2.8,off,term);
    cyl(.14,.14,5.6,MAT.pole,-5.6,2.8,off,term);
  });
  var tSign=signBoard(['বাস টার্মিনাল','Bus Terminal'],'#14508c','#ffffff',8,2.2);
  tSign.position.set(4.8,4.4,0);tSign.rotation.y=Math.PI/2;term.add(tSign);
  envAdd(term,700);addCollider(-19,700,2.2,'বাস টার্মিনাল');
  envStats.buildings++;
  [[-21,690,0x2e7d4f,'ঢাকা পরিবহন'],[-21,708,0xb45f06,'জনতা বাস']].forEach(function(bd){
    var bus=makeBus(bd[2],bd[3]);
    bus.position.set(bd[0],0.1,bd[1]);envAdd(bus,bd[1]);
    addCollider(bd[0],bd[1],2.4,'বাস');
  });
  /* Rickshaw stand + street market row */
  for(var i=0;i<4;i++){
    var rk=makeRickshaw(pick([0xc1272d,0x2e7d4f,0xe6b93c,0x14508c]));
    rk.position.set(-15.0,0.18,568+i*3.4);rk.rotation.y=rr(-.2,.2);
    envAdd(rk,568+i*3.4,'medium');
  }
  addCollider(-15,573,2.6,'রিকশা স্ট্যান্ড');
  landmarkSign(-15.1,562,['রিকশা স্ট্যান্ড'],'#006a4e');
  placeStall(-15.2,612,0,'ফলের দোকান',0xc1272d,0xe6a33c);
  placeStall(-15.2,618.5,0,'সবজি বাজার',0x2e7d4f,0x5da24c);
  placeStall(15.2,530,Math.PI,'ফাস্টফুড',0xb45f06,0xd8a05a);
  /* Pedestrians */
  addPedestrian(-15.0,640,0,'walk',{range:34});
  addPedestrian(-15.0,700,Math.PI,'walk',{range:30,dress:true});
  addPedestrian(15.0,600,0,'walk',{range:36});
  addPedestrian(-15.0,612,Math.PI/2,'vendor',{});
  addPedestrian(-14.6,618.5,-Math.PI/2,'talk',{});
  addPedestrian(-13.9,618.5,Math.PI/2,'talk',{dress:true});
  addPedestrian(-14.8,604,0,'stand',{bag:true});
  addPedestrian(-12.6,520,Math.PI/2,'cross',{speed:1.25});
  addPedestrian(-12.6,521.6,Math.PI/2,'cross',{speed:1.1,dress:true});
  addPedestrian(-14.7,516,Math.PI/2,'helper',{cap:true,color:0x2e6b8a});
}

function buildOldDhakaEnvironment(){
  /* Dense market streets: stalls both sides */
  var labels=[['কাঁচাবাজার',0x2e7d4f,0x5da24c],['মাছের বাজার',0x14508c,0x9fc4d8],
    ['ফলের দোকান',0xc1272d,0xe6a33c],['কাপড়ের দোকান',0x7a3b8f,0xd88ab0],
    ['মোবাইল দোকান',0x0d6e6e,0x333333],['মুদি দোকান',0xb45f06,0xd8c6a5],
    ['ফার্মেসি',0x2e7d4f,0xf2f2ee],['হার্ডওয়্যার',0x5a646c,0xb9c2c7]];
  var zi=0;
  for(var z=212;z<=408;z+=24.5){
    var L=labels[zi%labels.length];zi++;
    placeStall(-12.35,z,0,L[0],L[1],L[2],zi%2?'medium':null);
    if(zi%3!==0){
      var L2=labels[(zi+3)%labels.length];
      placeStall(12.35,z+9,Math.PI,L2[0],L2[1],L2[2],zi%2?null:'medium');
    }
  }
  /* Rickshaw stand + parked rickshaws */
  for(var i=0;i<5;i++){
    var rk=makeRickshaw(pick([0xc1272d,0x2e7d4f,0xe6b93c,0x7a3b8f]));
    rk.position.set(12.3,0.18,308+i*3.3);rk.rotation.y=Math.PI+rr(-.25,.25);
    envAdd(rk,308+i*3.3,'medium');
  }
  addCollider(12.3,315,3,'রিকশা স্ট্যান্ড');
  landmarkSign(12.5,302,['রিকশা স্ট্যান্ড'],'#006a4e');
  landmarkSign(-12.5,262,['হোটেল','রেস্টুরেন্ট'],'#a31e2c');
  landmarkSign(-12.5,392,['স্কুল'],'#b45f06');
  var mosque=makeMosque(0.85);
  mosque.position.set(-21,0,338);mosque.rotation.y=0;
  envAdd(mosque,338);addCollider(-19,338,4,'মসজিদ');
  /* Banners strung across the narrow street */
  [238,292,356,402].forEach(function(z){
    var g=new THREE.Group();g.position.z=z;
    var wire=cyl(.02,.02,24,mat(0x333333,.8),0,6.4,0,g,5);
    wire.rotation.z=Math.PI/2;
    for(var f=0;f<9;f++){
      var flag=gbox(g,0.85,1.05,0.04,pick([0x006a4e,0xc1272d,0xe6b93c,0x14508c]),
        -10+f*2.5,5.85,0,.85,false);
      animatedProps.push({obj:flag,kind:'flag',phase:f*0.7+z});
    }
    envAdd(g,z,'medium');envStats.props++;
  });
  /* Market crowd */
  addPedestrian(-12.4,240,0,'walk',{range:42});
  addPedestrian(12.4,300,Math.PI,'walk',{range:44,dress:true});
  addPedestrian(-12.4,360,Math.PI,'walk',{range:38,bag:true});
  addPedestrian(12.4,390,0,'walk',{range:30});
  addPedestrian(-11.6,261,Math.PI/2,'vendor',{});
  addPedestrian(-11.6,334,-Math.PI/2,'talk',{});
  addPedestrian(-10.9,334,Math.PI/2,'talk',{dress:true});
  addPedestrian(11.6,383,Math.PI/2,'stand',{bag:true});
  addPedestrian(-11.8,250,Math.PI/2,'cross',{speed:1.2});
}

function buildHighwayEnvironment(){
  /* Toll plaza: gantry + booths on divider and shoulders
     (driving lanes stay open) */
  var toll=new THREE.Group();toll.position.z=140;
  [-12.4,12.4].forEach(function(x){
    cyl(.16,.18,7.8,MAT.pole,x,3.9,0,toll);
    addCollider(x,140,0.4,'টোল প্লাজার খুঁটি');
  });
  gbox(toll,25.6,0.4,0.4,0x4c565e,0,7.7,0,.55,.6);
  var tSign=signBoard(['টোল প্লাজা','Toll Plaza'],'#14508c','#ffffff',8,2.3);
  tSign.position.set(0,6.2,0.25);toll.add(tSign);
  [0,-12.1,12.1].forEach(function(x){
    var booth=new THREE.Group();booth.position.set(x,0,0);
    gbox(booth,1.7,2.6,2.6,0xe8e4da,0,1.3,0,.7);
    gbox(booth,1.9,0.18,2.9,0x14508c,0,2.72,0,.6,false);
    gbox(booth,1.5,0.9,0.1,0x22333d,0,1.7,1.32,.25,false);
    toll.add(booth);
    addCollider(x,140,1.25,'টোল বুথ');
  });
  envAdd(toll,140);envStats.buildings++;envStats.props++;
  /* Fuel station (right) */
  var fuel=new THREE.Group();fuel.position.set(21.5,0,18);
  gbox(fuel,15,0.22,26,0x9a948a,0,0.11,0,.95,false);
  gbox(fuel,11,0.4,17,0x0d7a5c,-1,5.4,0,.55);
  gbox(fuel,11.4,0.5,17.4,0xf2f2ee,-1,5.05,0,.6,false);
  [[-5,-7],[3,-7],[-5,7],[3,7]].forEach(function(cp){
    cyl(.16,.16,5.2,MAT.pole,cp[0],2.6,cp[1],fuel);
  });
  [-4.5,0.5].forEach(function(off){
    gbox(fuel,0.85,1.45,0.6,0xc1272d,-1,0.85,off,.55);
    gbox(fuel,0.6,0.5,0.1,0x22333d,-1.45,1.15,off,.3,false);
    addCollider(20.5,18+off,0.8,'জ্বালানি পাম্প');
  });
  gbox(fuel,7,3.6,9,0xf2efe4,4.5,1.8,0,.8);
  var fSign=signBoard(['জ্বালানি স্টেশন','Fuel Station'],'#0d7a5c','#ffffff',7,2.1);
  fSign.position.set(-6.2,4.2,0);fSign.rotation.y=-Math.PI/2;fuel.add(fSign);
  envAdd(fuel,18);addCollider(19,18,2.4,'জ্বালানি স্টেশন');
  envStats.buildings++;
  /* Rest stop + highway restaurant (left) */
  var rest=new THREE.Group();rest.position.set(-22,0,-82);
  gbox(rest,14,0.22,30,0x9a948a,0,0.11,0,.95,false);
  gbox(rest,9,4.2,16,0xd8c6a5,2,2.1,0,.85);
  gableRoof(rest,9.8,17,1.8,0xa31e2c,4.2);
  var rSign=signBoard(['হাইওয়ে রেস্টুরেন্ট','বিশ্রামাগার'],'#a31e2c','#ffffff',8,2.3);
  rSign.position.set(6.8,3.6,0);rSign.rotation.y=Math.PI/2;rest.add(rSign);
  envAdd(rest,-82);addCollider(-19,-82,2.6,'রেস্ট স্টপ');
  envStats.buildings++;
  [[-20,-68,0xb45f06],[-20,-96,0x14508c]].forEach(function(td){
    var tr=makeTruck(td[2]);
    tr.position.set(td[0],0.1,td[1]);envAdd(tr,td[1]);
    addCollider(td[0],td[1],2.6,'ট্রাক');
  });
  /* Truck parking (right) */
  gbox(scene,13,0.18,34,0x8f8a80,21,0.09,-128,.95,false);
  [[20,-118,0x2e7d4f],[20,-132,0x7a3b8f],[20,-146,0xc1272d]].forEach(function(td){
    var tr=makeTruck(td[2]);
    tr.position.set(td[0],0.12,td[1]);envAdd(tr,td[1],'medium');
  });
  landmarkSign(14.6,-108,['ট্রাক পার্কিং'],'#14508c');
  landmarkSign(-14.6,96,['বাস স্টপ','Bus Stop'],'#14508c');
  /* Village glimpse + fields beside the highway */
  [-1,1].forEach(function(s){
    var house=makeVillageHouse(0xd8c6a5,0x9aa5ab);
    house.position.set(s*36,0,-152);house.rotation.y=s<0?0:Math.PI;
    envAdd(house,-152,'medium');
    var palm=makePalm(7.5,s*0.5);
    palm.position.set(s*30,0,-142);envAdd(palm,-142,'medium');
  });
  addPedestrian(-14.2,60,0,'stand',{bag:true});
  addPedestrian(-14.2,62.2,0,'talk',{});
  addPedestrian(-13.6,62.2,Math.PI,'talk',{dress:true});
  addPedestrian(19.5,24,Math.PI/2,'vendor',{});
}

function buildVillageEnvironment(){
  var wallCols=[0xd8c6a5,0xc9a9a0,0xa9b8a4,0xe0d6c2,0xb7c4c9];
  var roofCols=[0x9aa5ab,0xb45f06,0x8a4a3a,0x6e7a80];
  /* Tin-roof houses with courtyards, both sides */
  var hi=0;
  for(var z=-196;z>=-452;z-=27){
    hi++;
    var s=hi%2?1:-1;
    var house=makeVillageHouse(pick(wallCols),pick(roofCols));
    var hx=s*rr(19,24);
    house.position.set(hx,0,z+rr(-4,4));
    house.rotation.y=s<0?0:Math.PI;
    envAdd(house,z);
    addCollider(hx,z,4.2,'গ্রামের ঘর');
    if(hi%2===0){
      var house2=makeVillageHouse(pick(wallCols),pick(roofCols));
      var hx2=-s*rr(20,25);
      house2.position.set(hx2,0,z-12);
      house2.rotation.y=s<0?Math.PI:0;
      envAdd(house2,z-12,'medium');
      addCollider(hx2,z-12,4.2,'গ্রামের ঘর');
    }
    /* Clothes drying on a line by the house */
    if(hi%2===1){
      var line=new THREE.Group();
      line.position.set(s*15.5,0,z+6);
      cyl(.04,.04,2.1,mat(0x6b5a48,.95),0,1.05,-2.2,line,6);
      cyl(.04,.04,2.1,mat(0x6b5a48,.95),0,1.05,2.2,line,6);
      for(var c=0;c<4;c++){
        var cloth=gbox(line,0.05,0.95,0.8,
          pick([0xd84a6b,0x2e6b8a,0xe6b93c,0xf2f2ee,0x2e7d4f]),
          0,1.55,-1.6+c*1.05,.9,false);
        animatedProps.push({obj:cloth,kind:'clothes',phase:c*1.3+z});
      }
      envAdd(line,z+6,'high');envStats.props++;
    }
    /* Fence along the verge */
    if(hi%3===0){
      var fence=new THREE.Group();fence.position.set(s*13.4,0,z);
      for(var f=0;f<7;f++)
        cyl(.045,.045,1.05,mat(0x8a6a44,.95),0,0.52,-6+f*2,fence,6);
      var rail=gbox(fence,0.06,0.08,12.4,0x8a6a44,0,0.88,0,.95,false);
      envAdd(fence,z,'high');envStats.props++;
    }
  }
  /* Paddy field patches with bunds */
  [[-40,-250],[42,-300],[-42,-380],[40,-440]].forEach(function(fp){
    var field=new THREE.Mesh(new THREE.PlaneGeometry(38,52),
      new THREE.MeshStandardMaterial({map:paddyTex,roughness:.95,
        color:pick([0xffffff,0xd8e8b8,0xb8d898])}));
    field.rotation.x=-Math.PI/2;field.position.set(fp[0],0.02,fp[1]);
    field.receiveShadow=true;envAdd(field,fp[1]);
    gbox(scene,38,0.22,0.5,0x7a6a4e,fp[0],0.11,fp[1]-26,.98,false);
    gbox(scene,38,0.22,0.5,0x7a6a4e,fp[0],0.11,fp[1]+26,.98,false);
  });
  /* Vegetable gardens: rows of green mounds */
  [[-17,-262],[17.5,-418]].forEach(function(gp){
    var garden=new THREE.Group();garden.position.set(gp[0],0,gp[1]);
    gbox(garden,9,0.16,13,0x6b5236,0,0.08,0,.98,false);
    for(var r=0;r<4;r++)for(var c2=0;c2<6;c2++){
      var mound=new THREE.Mesh(new THREE.SphereGeometry(0.42,7,5),mat(0x4c9440,.95));
      mound.position.set(-3.3+r*2.2,0.34,-5+c2*2);mound.scale.y=0.65;
      garden.add(mound);
    }
    envAdd(garden,gp[1],'medium');envStats.props++;
  });
  /* Ponds with fishing boats */
  [[-27,-312],[28,-402]].forEach(function(pp){
    var wm=new THREE.MeshStandardMaterial({map:waterTex.clone(),roughness:.22,metalness:.12});
    wm.map.needsUpdate=true;wm.map.repeat.set(4,4);wm.map.wrapS=wm.map.wrapT=THREE.RepeatWrapping;
    waterMats.push(wm);
    var pond=new THREE.Mesh(new THREE.CircleGeometry(11,26),wm);
    pond.rotation.x=-Math.PI/2;pond.scale.set(1,1.45,1);
    pond.position.set(pp[0],0.03,pp[1]);envAdd(pond,pp[1]);
    var boat=makeBoat(pick([0x2e7d4f,0xb45f06]));
    boat.position.set(pp[0]+2,0.05,pp[1]+3);boat.rotation.y=rr(-.6,.6);
    envAdd(boat,pp[1],'medium');
    animatedProps.push({obj:boat,kind:'boat',phase:pp[1]});
  });
  /* Canal parallel to the road + bamboo bridge */
  var canalMat=new THREE.MeshStandardMaterial({map:waterTex.clone(),roughness:.22,metalness:.12});
  canalMat.map.needsUpdate=true;canalMat.map.repeat.set(2,26);canalMat.map.wrapS=canalMat.map.wrapT=THREE.RepeatWrapping;
  waterMats.push(canalMat);
  var canal=new THREE.Mesh(new THREE.PlaneGeometry(7,290),canalMat);
  canal.rotation.x=-Math.PI/2;canal.position.set(31,0.025,-320);
  scene.add(canal);
  var bridge=new THREE.Group();bridge.position.set(31,0,-352);
  for(var b=0;b<9;b++){
    var plank=gbox(bridge,0.95,0.09,2.0,0xa8895c,-4+b*1.0,
      0.55+Math.sin(b/8*Math.PI)*0.75,0,.9,false);
    plank.rotation.z=Math.cos(b/8*Math.PI)*0.42;
  }
  [-0.9,0.9].forEach(function(off){
    var rail2=cyl(.04,.04,9.4,mat(0x7aa64e,.85),0,1.65,off,bridge,6);
    rail2.rotation.z=Math.PI/2;
  });
  envAdd(bridge,-352,'medium');envStats.props++;
  var cboat=makeBoat(0x14508c);
  cboat.position.set(31,0.05,-298);envAdd(cboat,-298,'medium');
  animatedProps.push({obj:cboat,kind:'boat',phase:7});
  /* Cattle shed + cows, agricultural cart */
  var shed=new THREE.Group();shed.position.set(-18.5,0,-372);
  gbox(shed,6.5,0.14,8,0xb8a888,0,0.07,0,.98,false);
  [[-2.8,-3.6],[2.8,-3.6],[-2.8,3.6],[2.8,3.6]].forEach(function(cp){
    cyl(.07,.07,2.5,mat(0x6b5a48,.95),cp[0],1.25,cp[1],shed,6);
  });
  gableRoof(shed,7.2,8.6,1.5,0x9a7a4e,2.5);
  envAdd(shed,-372);addCollider(-18.5,-372,3.4,'গোয়ালঘর');
  envStats.buildings++;
  [[-18,-370,0xe8e0d0],[-19.5,-374.5,0x8a6a4e]].forEach(function(cd){
    var cow=makeCow(cd[2]);
    cow.position.set(cd[0],0.1,cd[1]);cow.rotation.y=rr(-.8,.8);
    envAdd(cow,cd[1],'medium');
  });
  var cart=new THREE.Group();cart.position.set(12.8,0,-232);cart.rotation.y=0.4;
  gbox(cart,1.7,0.16,2.7,0x8a6a44,0,0.95,0,.9);
  gbox(cart,1.7,0.55,0.12,0x8a6a44,0,1.25,1.3,.9,false);
  gbox(cart,1.4,0.7,2.2,0xd8c678,0,1.35,0,.95,false);   // hay load
  [-0.95,0.95].forEach(function(off){
    var w=new THREE.Mesh(new THREE.TorusGeometry(0.55,0.06,6,16),mat(0x5a4632,.9));
    w.position.set(off,0.55,0.4);w.rotation.y=Math.PI/2;cart.add(w);
  });
  envAdd(cart,-232,'medium');addCollider(12.8,-232,1.5,'গরুর গাড়ি');
  envStats.props++;
  /* Village market, school, mosque */
  placeStall(-11.8,-328,0,'সবজি বাজার',0x2e7d4f,0x5da24c);
  placeStall(-11.8,-334.5,0,'মাছের বাজার',0x14508c,0x9fc4d8);
  placeStall(11.8,-331,Math.PI,'মুদি দোকান',0xb45f06,0xd8c6a5,'medium');
  placeStall(11.8,-337.5,Math.PI,'ফলের দোকান',0xc1272d,0xe6a33c,'medium');
  var school=new THREE.Group();school.position.set(-21,0,-248);
  gbox(school,8,3.6,15,0xf2efe4,0,1.8,0,.85);
  gableRoof(school,8.8,15.8,1.7,0xa31e2c,3.6);
  var sSign=signBoard(['প্রাথমিক বিদ্যালয়','School'],'#b45f06','#ffffff',6.5,1.9);
  sSign.position.set(4.2,2.9,0);sSign.rotation.y=Math.PI/2;school.add(sSign);
  envAdd(school,-248);addCollider(-19,-248,3.6,'বিদ্যালয়');
  envStats.buildings++;
  var mosque=makeMosque(0.8);
  mosque.position.set(20,0,-428);mosque.rotation.y=Math.PI;
  envAdd(mosque,-428);addCollider(18.5,-428,3.8,'মসজিদ');
  /* Coconut / palm / banana / bamboo clusters */
  [[-13.5,-208,1],[13.8,-224,-1],[-14,-292,1],[14.2,-366,-1],[-13.6,-442,1]]
  .forEach(function(cp){
    var palm=makePalm(rr(6.5,8.5),cp[2]*0.55);
    palm.position.set(cp[0],0,cp[1]);envAdd(palm,cp[1]);
    addCollider(cp[0],cp[1],0.4,'নারকেল গাছ');
  });
  [[-15,-238],[15.5,-318],[-15.5,-408],[16,-458]].forEach(function(bp){
    var banana=makeBanana();
    banana.position.set(bp[0],0,bp[1]);envAdd(banana,bp[1],'medium');
  });
  [[-16.5,-276],[17,-388],[-17,-432]].forEach(function(bp){
    var grove=makeBambooGrove();
    grove.position.set(bp[0],0,bp[1]);envAdd(grove,bp[1],'medium');
    addCollider(bp[0],bp[1],1.3,'বাঁশঝাড়');
  });
  /* Villagers */
  addPedestrian(-9.6,-260,0,'walk',{range:36});
  addPedestrian(9.6,-340,Math.PI,'walk',{range:40,dress:true});
  addPedestrian(-9.6,-420,Math.PI,'walk',{range:30,bag:true});
  addPedestrian(-10.8,-331,Math.PI/2,'vendor',{});
  addPedestrian(-10.2,-244,0,'stand',{child:true,color:0x2e6b8a});
  addPedestrian(-9.4,-246.5,Math.PI,'talk',{child:true,color:0xf2f2ee});
  addPedestrian(10.8,-334,-Math.PI/2,'talk',{});
}

function buildChattogramEnvironment(){
  /* Green hills both sides (terrain distinct from Dhaka) */
  var hillMat=mat(0x4f7d42,.98),hillMat2=mat(0x5d8a4c,.98);
  [[-58,-520,34,20],[62,-560,40,24],[-66,-640,44,27],[58,-700,36,21],
   [-54,-750,32,18],[72,-500,30,16]].forEach(function(hd,i){
    var hill=new THREE.Mesh(new THREE.SphereGeometry(hd[2],14,10),
      i%2?hillMat:hillMat2);
    hill.scale.y=hd[3]/hd[2];
    hill.position.set(hd[0],-2,hd[1]);
    hill.receiveShadow=true;envAdd(hill,hd[1]);
    for(var t=0;t<5;t++){
      var tuft=new THREE.Mesh(new THREE.SphereGeometry(rr(2.2,3.6),7,5),mat(0x3f6e34,.98));
      tuft.position.set(hd[0]+rr(-hd[2]*.55,hd[2]*.55),
        hd[3]*rr(.45,.8),hd[1]+rr(-hd[2]*.5,hd[2]*.5));
      envAdd(tuft,hd[1],'high');
    }
    envStats.props++;
  });
  /* Retaining walls along the hill road */
  [-520,-600,-690].forEach(function(z){
    [-1,1].forEach(function(s){
      var wall=gbox(scene,1.1,2.6,44,0x9a948a,s*16.9,1.3,z,.95);
      wall.castShadow=false;cullList.push({obj:wall,z:z});
    });
  });
  /* Port-inspired industrial area: containers + crane */
  var port=new THREE.Group();port.position.set(-31,0,-648);
  gbox(port,26,0.22,52,0x8f8a80,0,0.11,0,.95,false);
  var contCols=[0xc1272d,0x14508c,0x2e7d4f,0xb45f06,0x7a3b8f];
  for(var ci=0;ci<9;ci++){
    var cx=-8+(ci%3)*7.5,cz=-18+Math.floor(ci/3)*15;
    gbox(port,6.8,2.6,12,pick(contCols),cx,1.5,cz,.65);
    if(ci%3===0)gbox(port,6.8,2.6,12,pick(contCols),cx,4.1,cz,.65);
  }
  var pSign=signBoard(['বন্দর এলাকা','Port Area'],'#14508c','#ffffff',8,2.3);
  pSign.position.set(13.4,4.6,0);pSign.rotation.y=Math.PI/2;port.add(pSign);
  envAdd(port,-648);addCollider(-24,-648,3,'বন্দরের কনটেইনার');
  envStats.buildings++;
  var crane=new THREE.Group();crane.position.set(-27,0,-622);
  [-3.4,3.4].forEach(function(off){
    gbox(crane,0.55,15,0.55,0xb45f06,off,7.5,-3,.6,.4);
    gbox(crane,0.55,15,0.55,0xb45f06,off,7.5,3,.6,.4);
  });
  var craneArm=new THREE.Group();craneArm.position.y=15;
  gbox(craneArm,17,0.7,0.7,0xb45f06,3.5,0.4,0,.6,.4);
  gbox(craneArm,0.09,7.5,0.09,0x333333,10.5,-3.4,0,.7,false);
  gbox(craneArm,6.2,2.4,2.4,0x14508c,10.5,-8.4,0,.65);
  crane.add(craneArm);
  envAdd(crane,-622);
  animatedProps.push({obj:craneArm,kind:'crane',phase:0});
  envStats.props++;
  /* Railway crossing: tracks across the road, barriers, sign */
  var rail=new THREE.Group();rail.position.z=-650;
  gbox(rail,64,0.1,3.4,0x6e6258,0,0.05,0,.98,false);
  [-0.75,0.75].forEach(function(off){
    gbox(rail,64,0.14,0.12,0x9aa5ab,0,0.14,off,.35,.8);
  });
  for(var sx=-30;sx<=30;sx+=2.2)
    gbox(rail,0.5,0.08,2.5,0x5a4632,sx,0.09,0,.95,false);
  [-1,1].forEach(function(s){
    var post=cyl(.07,.07,3.1,MAT.pole,s*12.3,1.55,s*3.4,rail);
    var arm=gbox(rail,0.16,0.3,5.6,0xc1272d,s*12.3,2.75,s*1.2,.6,false);
    arm.rotation.x=s*0.5;
    var lamp=new THREE.Mesh(new THREE.SphereGeometry(0.17,9,7),
      std(0xff3b30,.35,0,{emissive:0xff2a20,emissiveIntensity:1.6}));
    lamp.position.set(s*12.3,3.25,s*3.4);rail.add(lamp);
    addCollider(s*12.3,-650+s*3.4,0.35,'রেলক্রসিংয়ের খুঁটি');
  });
  var railSign=signBoard(['রেলক্রসিং','থামুন, দেখুন, চলুন'],'#ffffff','#a31e2c',3.8,2.1);
  railSign.position.set(-12.6,3.6,5.6);railSign.rotation.y=Math.PI/2.7;rail.add(railSign);
  envAdd(rail,-650);envStats.props++;
  /* Construction zone on the gravel patch */
  for(var coneI=0;coneI<8;coneI++){
    var cone=new THREE.Mesh(new THREE.ConeGeometry(0.3,0.78,10),mat(0xe66a1e,.7));
    cone.position.set(2.7,0,-624+coneI*6.5);
    cone.position.y=0.39;cone.castShadow=true;
    envAdd(cone,-624+coneI*6.5,'medium');
    var stripe=cyl(.21,.24,.16,mat(0xf2f2ee,.7),2.7,0.42,-624+coneI*6.5,scene,10);
    cullList.push({obj:stripe,z:-624+coneI*6.5});
  }
  var excavator=new THREE.Group();excavator.position.set(10.6,0,-596);
  excavator.rotation.y=-0.7;
  gbox(excavator,2.0,0.7,3.2,0x333333,0,0.35,0,.85);
  gbox(excavator,1.9,1.5,2.2,0xe6a33c,0,1.45,0.2,.6);
  gbox(excavator,1.2,1.1,1.1,0x22333d,-0.3,2.5,-0.4,.3,false);
  var exArm=new THREE.Group();exArm.position.set(0.5,2.1,-1.1);
  var boom=gbox(exArm,0.42,3.6,0.42,0xe6a33c,0,1.5,-0.7,.6);
  boom.rotation.x=0.5;
  gbox(exArm,0.85,0.7,0.9,0x5a646c,0,0.4,-2.6,.7);
  excavator.add(exArm);
  envAdd(excavator,-596);addCollider(10.6,-596,2,'খননযন্ত্র');
  animatedProps.push({obj:exArm,kind:'excavator',phase:1});
  envStats.props++;
  var cSign=signBoard(['নির্মাণ কাজ চলছে','ধীরে চালান'],'#e6b93c','#14181b',3.8,2.1);
  cSign.position.set(12.6,2.8,-572);cSign.rotation.y=-Math.PI/2.7;
  scene.add(cSign);cullList.push({obj:cSign,z:-572});
  /* Markets, bus terminal, landmarks */
  placeStall(-12.9,-548,0,'কাঁচাবাজার',0x2e7d4f,0x5da24c);
  placeStall(-12.9,-554.5,0,'মাছের বাজার',0x14508c,0x9fc4d8,'medium');
  placeStall(12.9,-551,Math.PI,'ফলের দোকান',0xc1272d,0xe6a33c);
  placeStall(12.9,-706,Math.PI,'চা ও নাস্তা',0xb45f06,0xd8a05a,'medium');
  landmarkSign(-13.2,-505,['জিইসি মোড়'],'#0a6b43');
  landmarkSign(13.2,-575,['আগ্রাবাদ'],'#14508c');
  landmarkSign(-13.2,-685,['বহদ্দারহাট'],'#006a4e');
  landmarkSign(13.2,-762,['পতেঙ্গা সমুদ্র সৈকত'],'#14508c');
  var term=new THREE.Group();term.position.set(22,0,-728);
  gbox(term,12,0.25,30,0x9a948a,0,0.12,0,.95,false);
  gbox(term,10,0.35,27,0x14508c,1,5.4,0,.65);
  [-11,-3.7,3.7,11].forEach(function(off){
    cyl(.14,.14,5.4,MAT.pole,-3.4,2.7,off,term);
    cyl(.14,.14,5.4,MAT.pole,5.4,2.7,off,term);
  });
  var tSign=signBoard(['বাস টার্মিনাল','Chattogram'],'#14508c','#ffffff',7.5,2.2);
  tSign.position.set(-4.6,4.2,0);tSign.rotation.y=-Math.PI/2;term.add(tSign);
  envAdd(term,-728);addCollider(18,-728,2.2,'বাস টার্মিনাল');
  envStats.buildings++;
  var bus=makeBus(0x0d6e6e,'চট্টগ্রাম পরিবহন');
  bus.position.set(21,0.1,-722);envAdd(bus,-722);
  addCollider(21,-722,2.4,'বাস');
  var mosque=makeMosque(0.95);
  mosque.position.set(-23,0,-762);envAdd(mosque,-762);
  addCollider(-21,-762,4.2,'মসজিদ');
  /* Patenga water + beach + boats */
  var seaMat=new THREE.MeshStandardMaterial({map:waterTex.clone(),roughness:.2,metalness:.12});
  seaMat.map.needsUpdate=true;seaMat.map.repeat.set(9,5);seaMat.map.wrapS=seaMat.map.wrapT=THREE.RepeatWrapping;
  waterMats.push(seaMat);
  var sea=new THREE.Mesh(new THREE.PlaneGeometry(150,90),seaMat);
  sea.rotation.x=-Math.PI/2;sea.position.set(105,0.0,-755);scene.add(sea);
  var sand=new THREE.Mesh(new THREE.PlaneGeometry(26,90),std(0xd8c49a,.98));
  sand.rotation.x=-Math.PI/2;sand.position.set(24,0.015,-755);
  sand.receiveShadow=true;scene.add(sand);
  [[38,-742],[46,-766]].forEach(function(bp,i){
    var boat=makeBoat(i?0xc1272d:0x2e7d4f);
    boat.position.set(bp[0],0.05,bp[1]);boat.rotation.y=rr(-1,1);
    envAdd(boat,bp[1],'medium');
    animatedProps.push({obj:boat,kind:'boat',phase:bp[1]});
  });
  /* People */
  addPedestrian(-12.8,-530,0,'walk',{range:34});
  addPedestrian(12.8,-690,Math.PI,'walk',{range:36,dress:true});
  addPedestrian(-12.0,-551,Math.PI/2,'vendor',{});
  addPedestrian(12.0,-706,-Math.PI/2,'vendor',{});
  addPedestrian(9.2,-604,Math.PI/2,'worker',{helmet:true,vest:true,color:0xe66a1e});
  addPedestrian(8.4,-612,-Math.PI/2,'worker',{helmet:true,vest:true});
  addPedestrian(-12.8,-716,0,'stand',{bag:true});
  addPedestrian(-12.8,-718.2,Math.PI,'talk',{});
}

/* EnvironmentManager: build all zones, then per-frame updates */
function buildPhase4Environment(){
  buildStreetFurniture();
  buildDhakaEnvironment();
  buildOldDhakaEnvironment();
  buildHighwayEnvironment();
  buildVillageEnvironment();
  buildChattogramEnvironment();
}
var envTime=0;
function updateEnvironment(dt){
  envTime+=dt;
  updatePedestrians(dt,envTime);
  for(var i=0;i<animatedProps.length;i++){
    var a=animatedProps[i];
    if(a.obj.parent&&a.obj.parent.visible===false)continue;
    if(a.kind==='flag')a.obj.rotation.y=Math.sin(envTime*(1.4+(typeof ENV!=='undefined'?(ENV.windNow||0)*2.4:0))+a.phase)*(0.14+(typeof ENV!=='undefined'?(ENV.windNow||0)*.5:.18));
    else if(a.kind==='clothes')a.obj.rotation.x=Math.sin(envTime*1.8+a.phase)*(0.1+(typeof ENV!=='undefined'?(ENV.windNow||0)*.35:.12));
    else if(a.kind==='boat'){
      a.obj.position.y=0.05+Math.sin(envTime*1.15+a.phase)*0.07;
      a.obj.rotation.z=Math.sin(envTime*0.9+a.phase)*0.035;
    }
    else if(a.kind==='crane')a.obj.rotation.y=Math.sin(envTime*0.11)*0.55;
    else if(a.kind==='excavator')a.obj.rotation.x=Math.sin(envTime*0.55+a.phase)*0.14;
  }
  for(var w=0;w<waterMats.length;w++){
    if(waterMats[w].map)waterMats[w].map.offset.x=(envTime*0.014)%1;
  }
}
/* Chunk loading: show chunks within range, unload the rest.
   Detail groups follow LOW / MEDIUM / HIGH quality. */
function updateEnvChunks(){
  for(var i=0;i<envChunks.length;i++){
    var c=envChunks[i];
    if(!c)continue;
    var mid=(c.z0+c.z1)/2;
    var view=(typeof WORLD_SET!=='undefined')?WORLD_SET.viewDistance:540;
    c.group.visible=Math.hypot(G.x,mid-G.z)<view;
  }
}
function applyEnvQuality(){
  var q=envQuality;
  var showMedium=q!=='low';
  var showHigh=q==='high'||q==='auto';
  detailGroups.medium.forEach(function(o){o.visible=showMedium});
  detailGroups.high.forEach(function(o){o.visible=showHigh});
}
