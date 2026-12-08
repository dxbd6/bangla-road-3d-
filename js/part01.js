
'use strict';
/* ============================================================
   BANGLA ROAD 3D — Phase 7 collision/damage/recovery (single-file build of the
   modular design: Game / World / Vehicle / CameraController /
   InputController / CollisionSystem / HUD / MobileControls).
   Real Three.js WebGL 3D. No pseudo-3D.
   ============================================================ */
window.addEventListener('error', function(e){
  var b=document.getElementById('errBox');
  b.style.display='block';
  b.textContent='সমস্যা হয়েছে: '+(e.message||'unknown error');
});
