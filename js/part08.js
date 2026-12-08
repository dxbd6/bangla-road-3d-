
/* ---------------- Vehicle (modern sedan, built from geometry) ---------------- */
var car,carBody,wheelFL,wheelFR,wheelRL,wheelRR,steerWheelMesh,steerWheelSpinner;
var interiorGroup=null,cabinMesh=null,roofMesh=null;
var mirrorMeshes={left:null,right:null,rear:null};   // Phase 3 live mirrors
var pillarMeshes=[];
var tailLightMats=[],damageDecals=[],clusterCanvas=null,clusterTex=null;
/* Phase 7 damageable part registry (filled by buildCar) */
var carParts={frontBumper:null,rearBumper:null,hood:null,doorL:null,
  doorR:null,mirrorL:null,mirrorR:null,headMatL:null,headMatR:null,
  crackDecals:[]};
function profileMesh(pts,width,mat,bevel){
  var sh=new THREE.Shape();
  sh.moveTo(pts[0][0],pts[0][1]);
  for(var i=1;i<pts.length;i++){
    var p=pts[i];
    if(p.length===4)sh.quadraticCurveTo(p[0],p[1],p[2],p[3]);
    else sh.lineTo(p[0],p[1]);
  }
  sh.closePath();
  var geo=new THREE.ExtrudeGeometry(sh,{
    depth:width-bevel*2,bevelEnabled:true,bevelThickness:bevel,
    bevelSize:bevel,bevelSegments:3,curveSegments:10});
  geo.translate(0,0,-(width-bevel*2)/2);
  geo.rotateY(Math.PI/2);   // profile +x (front) -> -z ; width -> x
  var m=new THREE.Mesh(geo,mat);
  m.castShadow=true;m.receiveShadow=true;
  return m;
}
function rbox(w,h,d,r,mat,x,y,z,parent){
  var geo=THREE.RoundedBoxGeometry?new THREE.RoundedBoxGeometry(w,h,d,3,r)
                                 :new THREE.BoxGeometry(w,h,d);
  var m=new THREE.Mesh(geo,mat);
  m.position.set(x||0,y||0,z||0);m.castShadow=true;m.receiveShadow=true;
  (parent||window.__rboxParent||carBody).add(m);return m;
}
function buildWheel(){
  var g=new THREE.Group();
  var tire=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,.24,26),
    std(0x17191b,.92));
  tire.rotation.z=Math.PI/2;tire.castShadow=true;g.add(tire);
  var rim=new THREE.Mesh(new THREE.CylinderGeometry(.205,.205,.25,20),
    std(0xc8ced2,.32,.85));
  rim.rotation.z=Math.PI/2;g.add(rim);
  for(var i=0;i<5;i++){
    var sp=new THREE.Mesh(new THREE.BoxGeometry(.26,.07,.3),std(0x9aa2a8,.4,.8));
    sp.rotation.x=i/5*Math.PI*2;
    sp.position.set(0,Math.sin(i/5*Math.PI*2)*0,0);
    var holder=new THREE.Group();holder.rotation.x=i/5*Math.PI*2;
    sp.position.set(0,.1,0);sp.rotation.x=0;
    holder.add(sp);g.add(holder);
  }
  var hub=new THREE.Mesh(new THREE.CylinderGeometry(.07,.07,.27,14),
    std(0x6d757c,.4,.8));
  hub.rotation.z=Math.PI/2;g.add(hub);
  return g;
}
function buildCar(){
  car=new THREE.Group();scene.add(car);
  carBody=new THREE.Group();car.add(carBody);
  var paint=new THREE.MeshPhysicalMaterial({color:0xf3f5f6,roughness:.3,metalness:.12,
    clearcoat:.65,clearcoatRoughness:.25});
  var glass=new THREE.MeshPhysicalMaterial({color:0x14242f,roughness:.08,metalness:.1,
    transparent:true,opacity:.9,side:THREE.FrontSide});
  var darkTrim=std(0x1c1f22,.7,.2), chrome=std(0xd6dde1,.22,.9);
  carParts.paintMat=paint;carParts.glassMat=glass;
  if(window.__envTex){paint.envMap=window.__envTex;glass.envMap=window.__envTex;
    chrome.envMap=window.__envTex;paint.envMapIntensity=.7;glass.envMapIntensity=.9}

  // lower body silhouette (profile x: -2.3 rear .. +2.3 front)
  var lower=profileMesh([
    [-2.26,0.34],[-2.32,0.72],[-2.30,0.94],[-1.72,1.0],[-0.6,0.99],
    [0.85,0.96],[1.7,0.86,2.24,0.72],[2.34,0.52],[2.3,0.32],
    [1.2,0.26],[-1.2,0.26]
  ],1.78,paint,0.055);
  carBody.add(lower);
  // cabin / greenhouse
  var cabin=profileMesh([
    [-1.5,0.94],[-1.18,1.24,-0.72,1.43],[0.34,1.46],[0.86,1.2,1.22,0.95],
    [0.4,0.92],[-0.8,0.92]
  ],1.6,glass,0.05);
  cabinMesh=cabin;
  carBody.add(cabin);
  // roof panel
  roofMesh=rbox(1.34,0.075,1.18,0.035,paint,0,1.465,0.18);
  rbox(1.52,0.05,0.22,0.02,paint,0,1.02,2.26);          // trunk lip
  // pillars
  [-1,1].forEach(function(s){
    var a=rbox(0.07,0.92,0.1,0.03,paint,s*0.775,1.2,-0.83);
    a.rotation.x=0.83;pillarMeshes.push(a);
    var c=rbox(0.08,0.85,0.3,0.03,paint,s*0.775,1.2,1.06);
    c.rotation.x=-0.72;
    rbox(0.05,0.5,0.07,0.02,darkTrim,s*0.8,1.2,0.16);       // B pillar
    rbox(0.03,0.035,2.15,0.015,chrome,s*0.86,0.97,0.05);   // window chrome
    // side mirrors: housing + live mirror face (Phase 3 MirrorRenderer
    // swaps the chrome fallback for a real-time render-target texture)
    rbox(0.16,0.05,0.05,0.02,paint,s*0.92,1.04,-0.85);
    var mirrorHousing=rbox(0.26,0.16,0.07,0.03,paint,s*1.04,1.07,-0.85);
    carParts[s<0?'mirrorL':'mirrorR']=mirrorHousing;
    var mir=new THREE.Mesh(new THREE.PlaneGeometry(0.22,0.125),
      std(0xd6dde1,.12,.9));
    mir.position.set(s*1.04,1.07,-0.795);
    mir.rotation.y=s*-0.22;                 // angled toward the driver
    mir.castShadow=false;
    carBody.add(mir);
    mirrorMeshes[s<0?'left':'right']=mir;
    // door seams + handles
    [-0.28,0.78].forEach(function(z){
      var seam=rbox(0.015,0.52,0.02,0.005,std(0xb9bfc3,.6),s*0.9,0.68,z);
      seam.castShadow=false;
    });
    [-0.05,0.98].forEach(function(z){
      rbox(0.03,0.035,0.2,0.015,chrome,s*0.9,0.88,z);
    });
    rbox(0.04,0.16,3.4,0.02,darkTrim,s*0.87,0.3,0);        // side skirt
  });
  // front face
  rbox(1.06,0.2,0.07,0.03,darkTrim,0,0.56,-2.33);
  rbox(1.0,0.045,0.03,0.015,chrome,0,0.62,-2.37);
  var logo=new THREE.Mesh(new THREE.CylinderGeometry(.085,.085,.03,20),chrome);
  logo.rotation.x=Math.PI/2;logo.position.set(0,0.63,-2.38);carBody.add(logo);
  [-1,1].forEach(function(s){
    var hlMat=std(0xeaf4ff,.15,.3,{emissive:0xcfe6ff,emissiveIntensity:.9});
    var hl=rbox(0.52,0.16,0.1,0.04,hlMat,s*0.6,0.72,-2.32);
    hl.rotation.y=s*-0.16;
    carParts[s<0?'headMatL':'headMatR']=hlMat;
    rbox(0.34,0.1,0.06,0.03,darkTrim,s*0.66,0.36,-2.32);  // fog lamp housing
    var tlMat=std(0xd21f33,.25,.2,{emissive:0xc01428,emissiveIntensity:0.85});
    tailLightMats.push(tlMat);
    var tl=rbox(0.58,0.17,0.1,0.04,tlMat,s*0.57,0.82,2.33);
    tl.rotation.y=s*0.14;
    /* Phase 9 reverse + indicator lamps */
    var revMat=std(0xf4f8ff,.25,.1,{emissive:0xe8f2ff,emissiveIntensity:.12});
    rbox(0.2,0.1,0.06,0.02,revMat,s*0.28,0.66,2.35);
    carParts[s<0?'revMatL':'revMatR']=revMat;
    var indF=std(0xe8860c,.3,.1,{emissive:0xe8860c,emissiveIntensity:.08});
    rbox(0.16,0.11,0.06,0.02,indF,s*0.83,0.7,-2.3);
    carParts[s<0?'indMatFL':'indMatFR']=indF;
    var indR=std(0xe8860c,.3,.1,{emissive:0xe8860c,emissiveIntensity:.08});
    rbox(0.16,0.11,0.06,0.02,indR,s*0.84,0.8,2.32);
    carParts[s<0?'indMatRL':'indMatRR']=indR;
  });
  carParts.frontBumper=rbox(1.7,0.14,0.1,0.04,darkTrim,0,0.3,-2.3);
  carParts.rearBumper=rbox(1.7,0.13,0.1,0.04,darkTrim,0,0.32,2.3);
  /* Phase 7 deformable panels: hood + doors (own materials so
     dents can darken them without touching the body shell) */
  carParts.hood=rbox(1.44,0.045,1.24,0.02,paint.clone(),0,0.985,-1.62);
  carParts.hood.rotation.x=0.055;
  [-1,1].forEach(function(s){
    var door=rbox(0.035,0.56,1.95,0.015,paint.clone(),s*0.905,0.66,0.12);
    door.castShadow=false;
    carParts[s<0?'doorL':'doorR']=door;
  });
  // number plates
  var plateT=plateTexture();
  var plateM=new THREE.MeshStandardMaterial({map:plateT,roughness:.5});
  var pr=new THREE.Mesh(new THREE.PlaneGeometry(.56,.16),plateM);
  pr.position.set(0,0.58,2.37);carBody.add(pr);
  var pf=new THREE.Mesh(new THREE.PlaneGeometry(.56,.16),plateM);
  pf.position.set(0,0.42,-2.38);pf.rotation.y=Math.PI;carBody.add(pf);
  // exhaust + fin antenna
  var ex=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,.16,12),chrome);
  ex.rotation.x=Math.PI/2;ex.position.set(0.58,0.24,2.34);carBody.add(ex);
  var fin=rbox(0.035,0.11,0.24,0.015,paint,0,1.55,0.72);
  fin.rotation.x=0.25;
  // Phase 2 visible damage: scratch / dent decals, opacity follows damage %
  var scratchTex=canvasTex(256,128,function(g,w,h){
    g.clearRect(0,0,w,h);
    for(var i=0;i<34;i++){
      g.strokeStyle=i%3?'rgba(40,42,46,.85)':'rgba(120,124,128,.9)';
      g.lineWidth=rr(1,3.4);g.beginPath();
      var x=rr(10,w-60),y=rr(14,h-14);
      g.moveTo(x,y);g.lineTo(x+rr(18,64),y+rr(-16,16));g.stroke();
    }
    for(var j=0;j<9;j++){
      g.fillStyle='rgba(52,54,58,.5)';
      g.beginPath();g.ellipse(rr(20,w-20),rr(16,h-16),rr(7,22),rr(4,10),rng()*3,0,7);g.fill();
    }
  });
  [[0.905,0.62,0,Math.PI/2],[-0.905,0.62,0,-Math.PI/2]].forEach(function(d){
    var decal=new THREE.Mesh(new THREE.PlaneGeometry(3.4,0.62),
      new THREE.MeshBasicMaterial({map:scratchTex,transparent:true,opacity:0,
        depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
    decal.position.set(d[0],d[1],d[2]);decal.rotation.y=d[3];
    decal.renderOrder=3;carBody.add(decal);damageDecals.push(decal);
  });
  var frontDecal=new THREE.Mesh(new THREE.PlaneGeometry(1.6,0.5),
    new THREE.MeshBasicMaterial({map:scratchTex,transparent:true,opacity:0,
      depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
  frontDecal.position.set(0,0.52,-2.4);frontDecal.rotation.y=Math.PI;
  frontDecal.renderOrder=3;carBody.add(frontDecal);damageDecals.push(frontDecal);
  /* Phase 7 glass-crack decals (windscreen + side windows) */
  var crackTex=canvasTex(256,256,function(g,w,h){
    g.clearRect(0,0,w,h);
    var cx=w*.5,cy=h*.5;
    for(var i=0;i<16;i++){
      var a=i/16*Math.PI*2+rr(-.15,.15),len=rr(55,118);
      g.strokeStyle='rgba(235,245,250,.9)';g.lineWidth=rr(1,2.2);
      g.beginPath();g.moveTo(cx,cy);
      g.lineTo(cx+Math.cos(a)*len*.55,cy+Math.sin(a)*len*.55);
      g.lineTo(cx+Math.cos(a+.22)*len,cy+Math.sin(a+.22)*len);
      g.stroke();
    }
    [26,48,74,102].forEach(function(r){
      g.strokeStyle='rgba(220,238,246,.65)';g.lineWidth=1.4;
      g.beginPath();g.arc(cx,cy,r,rr(0,2),rr(3.4,6));g.stroke();
    });
  });
  function crackPlane(part,w2,h2,x,y,z,ry,rx){
    var cd=new THREE.Mesh(new THREE.PlaneGeometry(w2,h2),
      new THREE.MeshBasicMaterial({map:crackTex,transparent:true,
        opacity:0,depthWrite:false,polygonOffset:true,
        polygonOffsetFactor:-3}));
    cd.position.set(x,y,z);cd.rotation.y=ry;cd.rotation.x=rx||0;
    cd.renderOrder=4;cd.userData.part=part;
    carBody.add(cd);carParts.crackDecals.push(cd);
  }
  crackPlane('windscreen',1.25,.55,0.18,1.2,-0.94,Math.PI,0.62);
  crackPlane('windowL',1.5,.44,-0.83,1.2,0.12,-Math.PI/2,0);
  crackPlane('windowR',1.5,.44,0.83,1.2,0.12,Math.PI/2,0);

  // wheel arches + wheels
  var archMat=std(0x101214,.95);
  function placeWheel(x,z){
    var arch=new THREE.Mesh(new THREE.CircleGeometry(.44,24),archMat);
    arch.position.set(x>0?0.9:-0.9,0.38,z);
    arch.rotation.y=x>0?Math.PI/2:-Math.PI/2;
    carBody.add(arch);
    var steer=new THREE.Group();steer.position.set(x,0.34,z);car.add(steer);
    var spin=buildWheel();steer.add(spin);
    return {steer:steer,spin:spin};
  }
  var fl=placeWheel(-0.86,-1.48),fr=placeWheel(0.86,-1.48);
  var rl=placeWheel(-0.86,1.48),rri=placeWheel(0.86,1.48);
  wheelFL=fl;wheelFR=fr;wheelRL=rl;wheelRR=rri;

  buildInterior(paint,darkTrim,chrome);
  // soft contact shadow under the car (cheaper than shadow-map casting)
  car.traverse(function(o){o.castShadow=false});
  var blobTex=canvasTex(128,256,function(g,w,h){
    var gr=g.createRadialGradient(w/2,h/2,8,w/2,h/2,h/2);
    gr.addColorStop(0,'rgba(0,0,0,.5)');gr.addColorStop(.65,'rgba(0,0,0,.32)');
    gr.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=gr;g.save();g.translate(w/2,h/2);g.scale(.52,1);
    g.translate(-w/2,-h/2);g.fillRect(-w,0,w*3,h);g.restore();
  });
  var blob=new THREE.Mesh(new THREE.PlaneGeometry(2.6,5.4),
    new THREE.MeshBasicMaterial({map:blobTex,transparent:true,depthWrite:false}));
  blob.rotation.x=-Math.PI/2;blob.position.y=0.02;blob.renderOrder=1;
  car.add(blob);
}
function buildInterior(paint,darkTrim,chrome){
  /* Phase 3 cockpit interior lives in its own group so MirrorRenderer
     can hide it while rendering the rear-view mirror, and so cockpit
     visibility can be managed separately from the body shell. */
  interiorGroup=new THREE.Group();carBody.add(interiorGroup);
  window.__rboxParent=interiorGroup;
  var dashMat=std(0x23272c,.75,.05), seatMat=std(0x3a3f47,.9);
  // dark interior floor over the solid body shell (above its top face)
  rbox(1.52,0.05,1.3,0.02,std(0x262b31,.92),0,1.055,-0.42);
  // dashboard
  var dash=rbox(1.56,0.3,0.52,0.09,dashMat,0,0.94,-0.78);
  dash.rotation.x=0.1;
  rbox(1.56,0.08,0.3,0.04,std(0x2e333a,.8),0,1.04,-0.72);
  // instrument cluster (right-hand drive)
  clusterCanvas=document.createElement('canvas');
  clusterCanvas.width=384;clusterCanvas.height=192;
  clusterTex=new THREE.CanvasTexture(clusterCanvas);
  clusterTex.colorSpace=THREE.SRGBColorSpace;
  var cluster=new THREE.Mesh(new THREE.PlaneGeometry(.42,.21),
    new THREE.MeshStandardMaterial({map:clusterTex,emissive:0xffffff,emissiveMap:clusterTex,emissiveIntensity:.8,roughness:.4}));
  cluster.position.set(0.4,1.13,-0.58);cluster.rotation.x=-0.22;interiorGroup.add(cluster);
  // centre screen
  var screenT=canvasTex(256,160,function(g,w,h){
    g.fillStyle='#0d2b22';g.fillRect(0,0,w,h);
    g.strokeStyle='#1f7a55';g.lineWidth=7;
    g.beginPath();g.moveTo(20,h);g.quadraticCurveTo(110,60,150,52);g.lineTo(240,20);g.stroke();
    g.strokeStyle='#3ddc97';g.lineWidth=4;
    g.beginPath();g.moveTo(20,h);g.quadraticCurveTo(110,60,150,52);g.lineTo(240,20);g.stroke();
    g.fillStyle='#ffd54d';g.beginPath();g.arc(150,52,9,0,7);g.fill();
    g.fillStyle='#fff';g.font='700 25px '+BN_FONT;g.textAlign='center';
    g.fillText('মতিঝিল → ফার্মগেট',128,34);
  });
  var screen=new THREE.Mesh(new THREE.PlaneGeometry(.34,.21),
    new THREE.MeshStandardMaterial({map:screenT,emissive:0xffffff,emissiveMap:screenT,emissiveIntensity:.85,roughness:.35}));
  screen.position.set(-0.08,1.02,-0.57);screen.rotation.x=-0.18;screen.rotation.y=0.1;
  interiorGroup.add(screen);
  rbox(0.2,0.34,0.7,0.05,dashMat,0,0.92,-0.25);           // console
  // steering wheel (right side): tilted mount + spinner group so the
  // Phase 3 animation rotates cleanly around the column axis
  steerWheelMesh=new THREE.Group();
  steerWheelMesh.position.set(0.4,1.02,-0.46);
  steerWheelMesh.rotation.x=-0.38;
  steerWheelSpinner=new THREE.Group();
  steerWheelMesh.add(steerWheelSpinner);
  var rimT=new THREE.Mesh(new THREE.TorusGeometry(.17,.024,12,36),std(0x1a1d20,.65));
  rimT.castShadow=true;steerWheelSpinner.add(rimT);
  var spokeH=new THREE.Mesh(new THREE.BoxGeometry(.37,.045,.03),darkTrim);
  steerWheelSpinner.add(spokeH);
  var spokeV=new THREE.Mesh(new THREE.BoxGeometry(.045,.19,.03),darkTrim);
  spokeV.position.y=-0.09;steerWheelSpinner.add(spokeV);
  var hubC=new THREE.Mesh(new THREE.CylinderGeometry(.062,.062,.05,18),std(0x2b3036,.6));
  hubC.rotation.x=Math.PI/2;steerWheelSpinner.add(hubC);
  var hubBadge=new THREE.Mesh(new THREE.CylinderGeometry(.03,.03,.056,16),chrome);
  hubBadge.rotation.x=Math.PI/2;steerWheelSpinner.add(hubBadge);
  interiorGroup.add(steerWheelMesh);
  var column=rbox(0.07,0.07,0.34,0.02,darkTrim,0.4,0.96,-0.58);
  column.rotation.x=0.42;
  // seats
  [-0.4,0.4].forEach(function(x){
    rbox(0.56,0.16,0.55,0.06,seatMat,x,0.58,0.32);
    var back=rbox(0.56,0.72,0.16,0.07,seatMat,x,0.95,0.62);
    back.rotation.x=0.16;
    rbox(0.3,0.18,0.12,0.05,seatMat,x,1.36,0.72);
  });
  rbox(1.4,0.16,0.5,0.06,seatMat,0,0.6,1.25);
  var bench=rbox(1.4,0.62,0.15,0.06,seatMat,0,0.94,1.52);
  bench.rotation.x=0.14;
  // rear-view mirror: housing + live mirror face (MirrorRenderer)
  rbox(0.3,0.1,0.03,0.015,darkTrim,0,1.36,-0.66);
  rbox(0.04,0.09,0.03,0.01,darkTrim,0,1.44,-0.66);
  var rearFace=new THREE.Mesh(new THREE.PlaneGeometry(0.27,0.078),
    std(0xd6dde1,.12,.9));
  rearFace.position.set(0,1.36,-0.642);
  rearFace.castShadow=false;
  interiorGroup.add(rearFace);
  mirrorMeshes.rear=rearFace;

  /* Phase 3 cockpit detail: windshield frame, visors, door cards,
     vents, console controls and pedals (real 3D, not an image) */
  var trimMat=std(0x2b3036,.8), softMat=std(0x454b54,.92);
  var header=rbox(1.5,0.06,0.12,0.03,softMat,0,1.45,-0.5);
  header.rotation.x=0.25;
  [-1,1].forEach(function(s){
    var pillar=rbox(0.06,0.85,0.08,0.03,softMat,s*0.8,1.16,-0.8);
    pillar.rotation.x=0.72;
    var visor=rbox(0.5,0.02,0.15,0.01,softMat,s*0.38,1.42,-0.47);
    visor.rotation.x=0.35;
    // door card with armrest + handle + speaker
    rbox(0.05,0.4,1.5,0.02,trimMat,s*0.79,0.95,-0.05);
    rbox(0.09,0.07,0.72,0.03,softMat,s*0.76,1.02,-0.05);
    rbox(0.03,0.035,0.24,0.015,chrome,s*0.76,1.1,-0.42);
    var speaker=new THREE.Mesh(new THREE.CylinderGeometry(.09,.09,.02,18),
      std(0x17191c,.9));
    speaker.rotation.z=Math.PI/2;speaker.position.set(s*0.76,0.9,-0.55);
    interiorGroup.add(speaker);
    // dashboard air vents
    rbox(0.2,0.07,0.04,0.015,std(0x14171a,.7),s*0.62,1.0,-0.55);
    rbox(0.16,0.06,0.04,0.015,std(0x14171a,.7),s*0.18,0.92,-0.53);
  });
  rbox(0.5,0.05,0.3,0.02,trimMat,-0.42,0.82,-0.62);        // glovebox lid
  // centre console: gear lever, handbrake lever, cup holders
  var lever=cyl(0.016,0.02,0.16,chrome,0,1.06,-0.34,interiorGroup,10);
  lever.rotation.x=0.22;
  var knob=new THREE.Mesh(new THREE.SphereGeometry(0.042,14,10),trimMat);
  knob.position.set(0,1.15,-0.36);interiorGroup.add(knob);
  var hbLever=rbox(0.045,0.04,0.3,0.015,trimMat,0.14,1.08,-0.02);
  hbLever.rotation.x=-0.28;
  [-0.07,0.07].forEach(function(x){
    var cup=new THREE.Mesh(new THREE.CylinderGeometry(.045,.04,.03,16),
      std(0x14171a,.85));
    cup.position.set(x,1.1,0.18);interiorGroup.add(cup);
  });
  // pedals in the driver footwell
  [[0.3,0.16],[0.44,0.12],[0.58,0.2]].forEach(function(p){
    var pedal=rbox(p[1],0.16,0.025,0.01,std(0x1c1f22,.6,.3),p[0],0.98,-0.72);
    pedal.rotation.x=-0.5;
  });
  // subtle windshield glass (visible tint from the driver seat)
  var shield=new THREE.Mesh(new THREE.PlaneGeometry(1.46,0.72),
    new THREE.MeshPhysicalMaterial({color:0xbfe0ee,roughness:.05,metalness:0,
      transparent:true,opacity:0.1,side:THREE.DoubleSide,depthWrite:false}));
  shield.position.set(0,1.16,-0.88);shield.rotation.x=0.62;
  shield.renderOrder=2;
  interiorGroup.add(shield);
  window.__rboxParent=null;
}
