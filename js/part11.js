
'use strict';
/* ============================================================
   BANGLA ROAD 3D — Phase 12
   Final Optimization, Security, Testing, PWA & Release v1.0.0
   Single-file modules (same pattern as Phases 1-11):
   ReleaseManager / GraphicsProfiles / AdaptivePerformance /
   PerformanceMonitor / CompatibilityManager / PWAManager /
   OfflineManager / SaveSecurityManager / SecurityManager /
   ErrorManager / AcceptanceTests / ReleaseUI.
   Everything extends the existing systems; nothing from
   Phase 1-11 is removed. Permanent No-Death rule preserved:
   no release, graphics, cache or error action here can kill
   the player, force a Game Over, or erase saved progress.
   Cache cleanup never touches localStorage/IndexedDB saves.
   No accounts, analytics, advertising or tracking are added.
   ============================================================ */
var RELEASE_VERSION='1.0.0';
var RELEASE_CHANNEL='Phase 12 • Final Release';

/* ---------------- Release settings (versioned) ---------------- */
function p12Defaults(){
  return {version:1,
    profile:(typeof UI_SET!=='undefined'&&UI_SET.visual)?
      UI_SET.visual.graphics:'auto',
    resolutionScale:1,
    shadow:(typeof UI_SET!=='undefined'&&UI_SET.visual)?
      UI_SET.visual.shadow:'medium',
    textureQuality:'medium',
    viewDistance:(typeof WORLD_SET!=='undefined')?
      WORLD_SET.viewDistance:540,
    trafficDensity:(typeof TRAFFIC_SET!=='undefined')?
      TRAFFIC_SET.density:'normal',
    weatherQuality:(typeof ENV_SET!=='undefined')?
      ENV_SET.envQuality:'auto',
    particleDensity:1,
    reflectionQuality:'medium',
    adaptive:true,perfHud:false};
}
var P12_SET=p12Defaults();
var P12_SAVED=false;
var ReleaseSettings={
  key:'bangla-road-3d.release.v1',status:'',timer:null,
  sanitize:function(raw){
    var d=p12Defaults();
    if(!raw||typeof raw!=='object')return d;
    function num(v,a,b,fb){return isFinite(v)?clamp(v,a,b):fb}
    function oneOf(v,list,fb){return list.indexOf(v)>=0?v:fb}
    d.profile=oneOf(raw.profile,['auto','low','medium','high'],d.profile);
    d.resolutionScale=num(raw.resolutionScale,.5,1.25,1);
    d.shadow=oneOf(raw.shadow,['off','low','medium','high'],d.shadow);
    d.textureQuality=oneOf(raw.textureQuality,
      ['low','medium','high'],d.textureQuality);
    d.viewDistance=num(raw.viewDistance,300,760,d.viewDistance);
    d.trafficDensity=oneOf(raw.trafficDensity,
      ['low','normal','high','extreme'],d.trafficDensity);
    d.weatherQuality=oneOf(raw.weatherQuality,
      ['auto','low','medium','high'],d.weatherQuality);
    d.particleDensity=num(raw.particleDensity,0,1.5,1);
    d.reflectionQuality=oneOf(raw.reflectionQuality,
      ['off','low','medium','high'],d.reflectionQuality);
    d.adaptive=raw.adaptive!==false;
    d.perfHud=!!raw.perfHud;
    return d;
  },
  load:function(){
    try{
      var text=window.localStorage.getItem(this.key);
      if(text){P12_SET=this.sanitize(JSON.parse(text));P12_SAVED=true;}
    }catch(e){this.status='blocked'}
    return P12_SET;
  },
  save:function(){
    var self=this;
    clearTimeout(this.timer);
    this.timer=setTimeout(function(){
      try{
        var text=JSON.stringify(P12_SET);
        window.localStorage.setItem(self.key,text);
        self.status=window.localStorage.getItem(self.key)===text?
          'saved':'blocked';
      }catch(e){self.status='blocked'}
    },200);
  }
};
ReleaseSettings.load();

/* ---------------- GraphicsProfiles ----------------
   Low / Medium / High presets plus manual adjustment of
   resolution scale, shadow, texture (anisotropy), view
   distance, traffic density, weather quality, particle
   density and reflection intensity. Every control writes
   through to the real Phase 4/5/8/9/11 systems. */
var GraphicsProfiles={
  presets:{
    low:{resolutionScale:.7,shadow:'off',textureQuality:'low',
      viewDistance:360,trafficDensity:'low',weatherQuality:'low',
      particleDensity:.45,reflectionQuality:'off'},
    medium:{resolutionScale:.85,shadow:'medium',
      textureQuality:'medium',viewDistance:540,
      trafficDensity:'normal',weatherQuality:'auto',
      particleDensity:.8,reflectionQuality:'medium'},
    high:{resolutionScale:1,shadow:'high',textureQuality:'high',
      viewDistance:700,trafficDensity:'high',weatherQuality:'high',
      particleDensity:1,reflectionQuality:'high'}},
  textureApplied:'',reflectionApplied:'',
  setProfile:function(profile){
    P12_SET.profile=profile;
    var preset=this.presets[profile];
    if(preset){
      for(var k in preset)P12_SET[k]=preset[k];
    }
    this.apply('profile');
  },
  apply:function(reason){
    var s=P12_SET;
    if(typeof G!=='undefined')G.quality=s.profile;
    if(typeof UI_SET!=='undefined'&&UI_SET.visual){
      UI_SET.visual.graphics=s.profile;
      UI_SET.visual.shadow=s.shadow;
      UI_SET.visual.drawDistance=s.viewDistance;
    }
    if(typeof WORLD_SET!=='undefined')
      WORLD_SET.viewDistance=s.viewDistance;
    if(typeof TRAFFIC_SET!=='undefined'){
      TRAFFIC_SET.density=s.trafficDensity;
      if(typeof POLICE_SET!=='undefined')
        POLICE_SET.density=s.trafficDensity==='low'?'low':
          s.trafficDensity==='normal'?'medium':'high';
      if(typeof TrafficManager!=='undefined')
        TrafficManager.applySettings();
    }
    if(typeof ENV_SET!=='undefined')
      ENV_SET.envQuality=s.weatherQuality;
    if(typeof Phase11!=='undefined')Phase11.applyVisual();
    else if(typeof applyQuality==='function')applyQuality();
    this.afterQuality();
    this.applyTextureReflection();
    /* keep every older settings panel in sync */
    document.querySelectorAll('#qualitySeg button').forEach(function(b){
      b.classList.toggle('sel',b.dataset.v===s.profile);});
    if(typeof syncTrafficUI==='function')syncTrafficUI();
    if(typeof syncPoliceUI==='function')syncPoliceUI();
    if(typeof savePoliceSettings==='function')savePoliceSettings();
    if(typeof EnvironmentSettings!=='undefined'&&
       EnvironmentSettings.syncUI)EnvironmentSettings.syncUI();
    if(typeof WorldManager!=='undefined'&&WorldManager.syncSettingsUI)
      WorldManager.syncSettingsUI();
    if(typeof saveWorldSettings==='function')saveWorldSettings();
    if(typeof cullScenery==='function')cullScenery();
    if(typeof updateEnvChunks==='function')updateEnvChunks();
    if(typeof UISettingsManager!=='undefined')UISettingsManager.save();
    ReleaseSettings.save();
    return reason||'manual';
  },
  /* runs after the original applyQuality(): manual resolution
     scale + adaptive step-down + shadow/detail overrides */
  afterQuality:function(){
    if(typeof renderer==='undefined'||!renderer)return;
    var dpr=Math.min(window.devicePixelRatio||1,1.75);
    var base=(typeof pixelScale!=='undefined')?pixelScale:1;
    var scale=base*P12_SET.resolutionScale*
      AdaptivePerformance.resolutionFactor();
    renderer.setPixelRatio(clamp(dpr*scale,.45,2));
    if(typeof viewportSize==='function'){
      var vs=viewportSize();
      renderer.setSize(vs.w,vs.h);
    }
    if(typeof sunLight!=='undefined'&&sunLight){
      if(P12_SET.shadow==='off'||AdaptivePerformance.level>=2)
        sunLight.castShadow=false;
    }
    this.applyDetailVisibility();
    renderer.shadowMap.needsUpdate=true;
  },
  applyDetailVisibility:function(){
    if(typeof detailGroups==='undefined')return;
    var level=AdaptivePerformance.level;
    if(level>=3)detailGroups.high.forEach(function(o){
      o.visible=false;});
    if(level>=4)detailGroups.medium.forEach(function(o){
      o.visible=false;});
  },
  applyTextureReflection:function(){
    if(typeof scene==='undefined'||!scene||!scene.traverse)return;
    var texKey=P12_SET.textureQuality;
    var refKey=P12_SET.reflectionQuality;
    if(texKey===this.textureApplied&&
       refKey===this.reflectionApplied)return;
    this.textureApplied=texKey;this.reflectionApplied=refKey;
    var aniso={low:1,medium:4,high:8}[texKey]||4;
    if(typeof renderer!=='undefined'&&renderer&&
       renderer.capabilities)
      aniso=Math.min(aniso,
        renderer.capabilities.getMaxAnisotropy()||aniso);
    var refl={off:0,low:.35,medium:.75,high:1.15}[refKey];
    if(refl==null)refl=.75;
    var seen=[];
    scene.traverse(function(obj){
      var mats=obj.material?(Array.isArray(obj.material)?
        obj.material:[obj.material]):[];
      mats.forEach(function(m){
        if(!m||seen.indexOf(m)>=0)return;
        seen.push(m);
        ['map','normalMap','roughnessMap','metalnessMap',
         'emissiveMap'].forEach(function(slot){
          if(m[slot]&&m[slot].anisotropy!==aniso){
            m[slot].anisotropy=aniso;
            m[slot].needsUpdate=true;
          }
        });
        if(m.envMap&&m.envMapIntensity!==refl)
          m.envMapIntensity=refl;
      });
    });
  }
};

/* ---------------- AdaptivePerformance ----------------
   Monitors frame time/FPS and steps quality down in order:
   particles -> distant traffic cap -> shadows -> distant
   detail groups -> resolution scale. Restores gradually.
   Gameplay physics is never changed. FPS values shown are
   measured on this device only; no FPS is promised. */
var AdaptivePerformance={
  level:0,maxLevel:4,emaMs:16.7,fps:60,longFrames:0,frames:0,
  evalTimer:0,stableTimer:0,lastChangeAt:0,history:[],
  particleFactor:function(){
    return [1,.7,.45,.3,.2][this.level];},
  trafficCap:function(){
    return [60,44,34,26,20][this.level];},
  resolutionFactor:function(){
    return [1,.92,.85,.75,.65][this.level];},
  sample:function(dtMs,now){
    if(!isFinite(dtMs)||dtMs<=0)return;
    if(dtMs>250){this.emaMs=16.7;return;} /* tab switch / hitch */
    this.frames++;
    if(dtMs>50)this.longFrames++;
    this.emaMs=this.emaMs*.92+dtMs*.08;
    this.fps=this.emaMs>0?1000/this.emaMs:0;
    if(!P12_SET.adaptive){
      if(this.level!==0)this.setLevel(0,'adaptive off');
      return;
    }
    if(typeof G==='undefined'||!G.started||G.paused||
       document.hidden)return;
    this.evalTimer+=dtMs/1000;
    if(this.evalTimer<2)return;
    this.evalTimer=0;
    if(this.fps<27&&this.level<this.maxLevel){
      this.stableTimer=0;
      this.setLevel(this.level+1,'fps '+Math.round(this.fps));
    }else if(this.fps>50&&this.level>0){
      this.stableTimer+=2;
      if(this.stableTimer>=6){
        this.stableTimer=0;
        this.setLevel(this.level-1,'recovered');
      }
    }else this.stableTimer=0;
  },
  setLevel:function(level,why){
    level=clamp(Math.round(level),0,this.maxLevel);
    if(level===this.level)return;
    this.level=level;
    this.lastChangeAt=Date.now();
    this.history.push({level:level,why:why||'',at:this.lastChangeAt});
    if(this.history.length>12)this.history.shift();
    if(typeof applyQuality==='function')applyQuality();
    else GraphicsProfiles.afterQuality();
  },
  snapshot:function(){
    var info={calls:0,triangles:0,geometries:0,textures:0};
    if(typeof renderer!=='undefined'&&renderer&&renderer.info){
      info.calls=renderer.info.render.calls;
      info.triangles=renderer.info.render.triangles;
      info.geometries=renderer.info.memory.geometries;
      info.textures=renderer.info.memory.textures;
    }
    var vehicles=0;
    if(typeof traffic!=='undefined')
      vehicles=traffic.filter(function(v){return v.active}).length;
    var chunks=0,envVisible=0;
    if(typeof WorldChunkManager!=='undefined'&&
       WorldChunkManager.stats)
      chunks=WorldChunkManager.stats.loaded||0;
    if(typeof envChunks!=='undefined')
      envVisible=envChunks.filter(function(c){
        return c&&c.group&&c.group.visible}).length;
    var heap=null;
    if(window.performance&&performance.memory&&
       performance.memory.usedJSHeapSize)
      heap=Math.round(performance.memory.usedJSHeapSize/1048576);
    return {fps:Math.round(this.fps*10)/10,
      frameMs:Math.round(this.emaMs*10)/10,
      level:this.level,longFrames:this.longFrames,
      calls:info.calls,triangles:info.triangles,
      geometries:info.geometries,textures:info.textures,
      vehicles:vehicles,chunks:chunks,envChunks:envVisible,
      heapMB:heap,
      pixelRatio:(typeof renderer!=='undefined'&&renderer)?
        Math.round(renderer.getPixelRatio()*100)/100:null};
  }
};

/* wrap the real quality/traffic/rain entry points once */
(function wrapPhase12Systems(){
  if(typeof applyQuality==='function'){
    var origApplyQuality=applyQuality;
    applyQuality=function(){
      origApplyQuality();
      GraphicsProfiles.afterQuality();
    };
  }
  if(typeof applyEnvQuality==='function'){
    var origApplyEnvQuality=applyEnvQuality;
    applyEnvQuality=function(){
      origApplyEnvQuality();
      GraphicsProfiles.applyDetailVisibility();
    };
  }
  if(typeof RainSystem!=='undefined'&&RainSystem.qualityCount){
    var origRainCount=RainSystem.qualityCount;
    RainSystem.qualityCount=function(){
      return Math.max(0,Math.floor(origRainCount.call(RainSystem)*
        P12_SET.particleDensity*
        AdaptivePerformance.particleFactor()));
    };
  }
  if(typeof TrafficManager!=='undefined'&&
     TrafficManager.qualityCap){
    var origTrafficCap=TrafficManager.qualityCap;
    TrafficManager.qualityCap=function(){
      return Math.min(origTrafficCap.call(TrafficManager),
        AdaptivePerformance.trafficCap());
    };
  }
})();
