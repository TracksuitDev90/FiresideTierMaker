/* ========== Quadrant Chart Mode ========== */
/* Separate file from the tier maker — linked together via shared globals */

(function(){
  'use strict';

  /* ---------- Shared refs (from script.js) ---------- */
  // These globals are defined in script.js and available here:
  // $, $$, uid, on, isSmall, vib, live, cssVar, darken, lighten, hexToRgb, rgbToHex,
  // mixHex, relativeLuminance, colorPickDotColor, measureText,
  // buildNameToken, buildImageToken, pickTextColor, fitLiveLabel,
  // scheduleSave, tray, flipZones, ensureId, recordPlacement, recordDeletion,
  // historyStack, _supportsPassive, debounce

  var QUADRANT_STORAGE_KEY = 'tm_quadrant';

  /* ---------- State ---------- */
  var currentMode = 'tier'; // 'tier' or 'quadrant'
  var qBoard = null;        // #quadrantBoard element
  var qZones = [];          // the four .q-zone elements [tl, tr, bl, br]
  var qAxisLabels = {};     // {top, bottom, left, right} contenteditable elements

  /* Stable content key linking a quadrant pin to its source tray token.
     DOM ids are regenerated on every page load, so persistence must key on
     content: the name for text tokens, the IndexedDB image key (or URL) for
     image tokens. */
  function trayTokenKey(tok){
    if(!tok || !tok.querySelector) return '';
    var lbl = tok.querySelector('.label');
    if(lbl) return 'n:' + lbl.textContent;
    var img = tok.querySelector('img');
    if(img) return 'i:' + (tok.dataset.imgKey || img.src || img.alt || tok.id);
    return tok.id || '';
  }

  /* Default quadrant accent colors — hues match the control-button palette.
     (Zone background tints live in quadrant.css.) */
  var Q_DEFAULTS = {
    tl: { solid: '#e74640' },
    tr: { solid: '#37be64' },
    bl: { solid: '#f6b723' },
    br: { solid: '#755ee8' }
  };

  var Q_POSITIONS = ['tl','tr','bl','br'];

  /* ---------- Z-index stacking counter ---------- */
  var _qZCounter = 10; // start above the CSS baseline
  function nextQZ(){
    // Reset when counter gets too high (prevents unbounded growth)
    if(_qZCounter > 90000){
      _qZCounter = 10;
      // Re-normalize all pins to sequential z-indices
      var allPins = document.querySelectorAll('.q-pin');
      for(var i=0;i<allPins.length;i++) allPins[i].style.zIndex = 10+i;
      _qZCounter = 10 + allPins.length;
    }
    return ++_qZCounter;
  }
  function bringToFront(tok){ tok.style.zIndex = nextQZ(); }

  /* Default axis labels */
  var DEFAULT_LABELS = {
    top: 'HIGH',
    bottom: 'LOW',
    left: 'LOW',
    right: 'HIGH'
  };

  /* ---------- Dot+name pin dimensions ---------- */
  var Q_DOT_SIZE = 16; // diameter of the color dot (15% larger than original 14)
  var Q_PIN_HEIGHT = 26; // total pin height (15% larger than original 23)

  /* ---------- Token size for quadrant (matches CSS) ---------- */
  function qTokenSize(){
    // Returns the hit-area height for a dot-name pin
    return Q_PIN_HEIGHT;
  }

  /* ---------- Clamp token position allowing overflow toward center axes ---------- */
  function clampQPosition(x, y, w, h, sz, zone, pinEl){
    var pos = zone && zone.id ? zone.id.replace('qzone-','') : '';
    var pinH = Q_PIN_HEIGHT;
    // Use actual pin width if available, otherwise estimate
    var pinW = (pinEl && pinEl.offsetWidth) ? pinEl.offsetWidth : 90;
    var minX = 0, maxX = w - pinW;
    var minY = 0, maxY = h - pinH;
    // Allow pins to extend past the axis-side edges slightly
    if(pos === 'tl' || pos === 'bl') maxX = w - 10;
    if(pos === 'tr' || pos === 'br') minX = -10;
    if(pos === 'tl' || pos === 'tr') maxY = h - 6;
    if(pos === 'bl' || pos === 'br') minY = -6;
    return { x: Math.max(minX, Math.min(x, maxX)), y: Math.max(minY, Math.min(y, maxY)) };
  }

  /* ---------- Nudge a placement off any pin already occupying that spot ---------- */
  /* Vertical stagger keeps both labels readable (labels run horizontally, so a
     pin-height offset fully clears the neighbor) while the dot stays close to
     where the user aimed. Coordinates are px within the zone. */
  function resolveQOverlap(zone, x, y, w, h, pinEl){
    var all = $$('.q-pin', zone), pins = [];
    for(var i=0;i<all.length;i++){ if(all[i] !== pinEl) pins.push(all[i]); }
    if(!pins.length) return {x:x, y:y};
    var stepY = Q_PIN_HEIGHT + 2;
    function collides(cy){
      for(var k=0;k<pins.length;k++){
        var px = (parseFloat(pins[k].style.left)||0)/100*w;
        var py = (parseFloat(pins[k].style.top)||0)/100*h;
        if(Math.abs(px-x) < 40 && Math.abs(py-cy) < Q_PIN_HEIGHT-6) return true;
      }
      return false;
    }
    if(!collides(y)) return {x:x, y:y};
    for(var t=1;t<=4;t++){
      if(y+t*stepY <= h-Q_PIN_HEIGHT && !collides(y+t*stepY)) return {x:x, y:y+t*stepY};
      if(y-t*stepY >= 0 && !collides(y-t*stepY)) return {x:x, y:y-t*stepY};
    }
    return {x:x, y:y};
  }

  /* Place a pin so its dot sits at a viewport point within a zone:
     dot-anchor (the zone cursor is a crosshair) → clamp using the pin's true
     width → step off any pin already occupying that spot. */
  function placePinAtPoint(zone, pinEl, clientX, clientY){
    var rect = zone.getBoundingClientRect();
    var x = clientX - rect.left - (3 + Q_DOT_SIZE/2);
    var y = clientY - rect.top - Q_PIN_HEIGHT/2;
    var c = clampQPosition(x, y, rect.width, rect.height, Q_PIN_HEIGHT, zone, pinEl);
    var s = resolveQOverlap(zone, c.x, c.y, rect.width, rect.height, pinEl);
    pinEl.style.position = 'absolute';
    pinEl.style.left = (s.x/rect.width*100)+'%';
    pinEl.style.top = (s.y/rect.height*100)+'%';
    bringToFront(pinEl);
  }

  /* ---------- Build quadrant DOM ---------- */
  function buildQuadrantBoard(){
    var outer = document.createElement('div');
    outer.className = 'q-outer';

    // Top axis label
    var topLabel = document.createElement('div');
    topLabel.className = 'q-axis-label q-top-label';
    topLabel.setAttribute('contenteditable','true');
    topLabel.setAttribute('spellcheck','false');
    topLabel.setAttribute('data-placeholder','Label...');
    topLabel.textContent = DEFAULT_LABELS.top;
    outer.appendChild(topLabel);
    qAxisLabels.top = topLabel;

    // Left axis label
    var leftWrap = document.createElement('div');
    leftWrap.className = 'q-labels-col';
    var leftLabel = document.createElement('div');
    leftLabel.className = 'q-axis-label';
    leftLabel.setAttribute('contenteditable','true');
    leftLabel.setAttribute('spellcheck','false');
    leftLabel.setAttribute('data-placeholder','Label...');
    leftLabel.textContent = DEFAULT_LABELS.left;
    leftWrap.appendChild(leftLabel);
    leftWrap.style.gridColumn = '1';
    leftWrap.style.gridRow = '2';
    leftWrap.style.alignSelf = 'center';
    leftWrap.style.paddingRight = '6px';
    outer.appendChild(leftWrap);
    qAxisLabels.left = leftLabel;

    // Grid wrap (the 2x2 chart)
    var gridWrap = document.createElement('div');
    gridWrap.className = 'q-grid-wrap';

    var positions = Q_POSITIONS;
    qZones = [];

    for(var i=0;i<4;i++){
      var zone = document.createElement('div');
      zone.className = 'q-zone q-zone--'+positions[i]+' dropzone';
      zone.id = 'qzone-'+positions[i];
      zone.setAttribute('role','list');
      zone.setAttribute('tabindex','0');

      gridWrap.appendChild(zone);
      qZones.push(zone);

      // Enable drop on this zone
      enableQuadrantDrop(zone);
    }

    outer.appendChild(gridWrap);

    // Right axis label
    var rightWrap = document.createElement('div');
    rightWrap.className = 'q-labels-col-right';
    var rightLabel = document.createElement('div');
    rightLabel.className = 'q-axis-label';
    rightLabel.setAttribute('contenteditable','true');
    rightLabel.setAttribute('spellcheck','false');
    rightLabel.setAttribute('data-placeholder','Label...');
    rightLabel.textContent = DEFAULT_LABELS.right;
    rightWrap.appendChild(rightLabel);
    rightWrap.style.gridColumn = '3';
    rightWrap.style.gridRow = '2';
    rightWrap.style.alignSelf = 'center';
    rightWrap.style.paddingLeft = '6px';
    outer.appendChild(rightWrap);
    qAxisLabels.right = rightLabel;

    // Bottom axis label
    var bottomLabel = document.createElement('div');
    bottomLabel.className = 'q-axis-label q-bottom-label';
    bottomLabel.setAttribute('contenteditable','true');
    bottomLabel.setAttribute('spellcheck','false');
    bottomLabel.setAttribute('data-placeholder','Label...');
    bottomLabel.textContent = DEFAULT_LABELS.bottom;
    outer.appendChild(bottomLabel);
    qAxisLabels.bottom = bottomLabel;

    // Wire axis label saves
    ['top','bottom','left','right'].forEach(function(dir){
      on(qAxisLabels[dir],'input', scheduleQuadrantSave);
      on(qAxisLabels[dir],'keydown',function(e){
        if(e.key==='Enter'){e.preventDefault();qAxisLabels[dir].blur();}
      });
      on(qAxisLabels[dir],'paste',function(e){
        if(typeof pastePlainText === 'function'){ pastePlainText(e); scheduleQuadrantSave(); }
      });
    });

    return outer;
  }

  /* Apply custom color to a quadrant zone */
  function applyQZoneColor(zone, hexColor, pos){
    var dark = document.documentElement.getAttribute('data-theme')!=='light';
    var alpha = dark ? 0.14 : 0.09;
    var rgb = hexToRgb(hexColor);
    zone.style.background = 'rgba('+rgb.r+','+rgb.g+','+rgb.b+','+alpha+')';
    zone.dataset.customColor = hexColor;
  }

  /* Quoted + escaped, so brackets or quotes in an address can't break the CSS */
  function cssUrl(src){
    return 'url("' + String(src).replace(/["\\\n\r]/g, function(c){ return '\\' + c.charCodeAt(0).toString(16) + ' '; }) + '")';
  }

  /* ---------- Build a compact dot+name pin for quadrant use ---------- */
  function buildQuadrantPin(name, bgColor, isImage, imgSrc, imgAlt){
    var pin = document.createElement('div');
    pin.className = 'q-pin';
    pin.id = uid();
    pin.setAttribute('tabindex','0');
    pin.setAttribute('role','button');
    pin.setAttribute('aria-label', (name || imgAlt || 'item') + ' — quadrant pin');
    pin.style.touchAction = 'none';

    var dot = document.createElement('span');
    dot.className = 'q-pin-dot';
    if(isImage && imgSrc){
      dot.style.backgroundImage = cssUrl(imgSrc);
      dot.style.backgroundSize = 'cover';
      dot.style.backgroundPosition = 'center';
    } else {
      dot.style.background = bgColor || '#7da7ff';
    }
    pin.appendChild(dot);

    var label = document.createElement('span');
    label.className = 'q-pin-label';
    label.textContent = name || imgAlt || '';
    pin.appendChild(label);

    // Store source data for persistence
    if(isImage){
      pin.dataset.pinType = 'image';
      pin.dataset.pinSrc = imgSrc || '';
      pin.dataset.pinAlt = imgAlt || '';
    } else {
      pin.dataset.pinType = 'name';
      pin.dataset.pinColor = bgColor || '#7da7ff';
    }
    pin.dataset.pinName = name || imgAlt || '';

    // Click to select/deselect (suppress if drag just ended)
    on(pin,'click',function(e){
      if(pin._justDragged){ pin._justDragged = false; return; }
      if(e.target.closest('.q-pin-del')) return;
      e.stopPropagation(); // prevent zone click handler from also firing
      var already = pin.classList.contains('selected');
      // Deselect all tokens and pins
      $$('.token.selected').forEach(function(t){ t.classList.remove('selected'); });
      $$('.q-pin.selected').forEach(function(p){ p.classList.remove('selected'); });
      if(!already){ pin.classList.add('selected'); bringToFront(pin); }
    });

    // A buried pin becomes readable the moment it's focused (tab or tap)
    on(pin,'focus',function(){ bringToFront(pin); });

    // Delete button
    var del = document.createElement('button');
    del.className = 'q-pin-del';
    del.type = 'button';
    del.innerHTML = '&times;';
    del.setAttribute('aria-label','Remove');
    on(del,'click',function(e){
      e.stopPropagation();
      removeQPin(pin);
    });
    pin.appendChild(del);

    enableQuadrantTokenDrag(pin);
    return pin;
  }

  /* ---------- Remove a pin (delete button, keyboard, drag-to-tray) ---------- */
  function removeQPin(pin){
    var zone = pin.closest('.q-zone');
    // Record before detaching so Undo can re-insert it (tray visibility resyncs
    // automatically via the zone MutationObserver on re-insert).
    if(zone && typeof recordDeletion === 'function') recordDeletion(pin, zone, pin.nextElementSibling);
    pin.remove();
    syncTrayVisibility();
    scheduleQuadrantSave();
  }

  /* Remove a pin without recording history — used by Undo itself when it
     rolls back a tray → quadrant placement. */
  function removeQPinSilent(pin){
    pin.remove();
    syncTrayVisibility();
    scheduleQuadrantSave();
  }

  /* ---------- Clone a tray token as a compact pin for quadrant ---------- */
  function cloneTokenForQuadrant(original){
    var lbl = original.querySelector('.label');
    var img = original.querySelector('img');
    var pin;
    if(lbl){
      pin = buildQuadrantPin(lbl.textContent, original.style.background || '#7da7ff', false);
    } else if(img){
      // Mint/reuse the token's IndexedDB image key so the pin can persist as
      // a tiny reference instead of inlining base64 into localStorage.
      if(typeof window.ensureImageKey === 'function') window.ensureImageKey(original);
      pin = buildQuadrantPin(img.alt, null, true, img.src, img.alt);
      if(original.dataset.imgKey) pin.dataset.imgKey = original.dataset.imgKey;
    } else {
      return null;
    }
    // Content key survives reloads (DOM ids don't); id kept for same-session use
    pin.dataset.sourceKey = trayTokenKey(original);
    pin.dataset.sourceTokenId = original.id || '';
    return pin;
  }

  /* ---------- Tray token hiding/showing ----------
     One source of truth: count pins per source key, hide that many matching
     tray tokens. Runs after any pin add/remove (also via MutationObserver),
     so callers never juggle ids. Count-based so two same-named tokens only
     hide as many copies as are actually placed. */
  function syncTrayVisibility(){
    var counts = {};
    qZones.forEach(function(z){
      $$('.q-pin',z).forEach(function(pin){
        var k = pin.dataset.sourceKey;
        if(k) counts[k] = (counts[k]||0) + 1;
      });
    });
    if(tray){
      $$('.token',tray).forEach(function(tok){
        var k = trayTokenKey(tok);
        if(counts[k] > 0){
          counts[k]--;
          tok.classList.add('q-placed-hidden');
        } else {
          tok.classList.remove('q-placed-hidden');
        }
      });
    }
    if(typeof updateTrayCount === 'function') updateTrayCount();
  }

  function clearAllTrayHiding(){
    if(tray){
      $$('.token.q-placed-hidden',tray).forEach(function(tok){
        tok.classList.remove('q-placed-hidden');
      });
    }
    if(typeof updateTrayCount === 'function') updateTrayCount();
  }

  /* ---------- Free-placement drag within quadrant zones ---------- */
  // After a handled tap on a pin, the browser can retarget the tap's click to
  // the zone underneath — guard so it doesn't instantly re-place the pin.
  var _qTapClickGuard = 0;

  function enableQuadrantDrop(zone){
    // Click-to-place: if a token/pin is selected, place it at click position
    on(zone,'click',function(e){
      if(Date.now() < _qTapClickGuard) return;
      if(e.target.closest('.q-pin') || e.target.closest('.token')) return;
      // Check for selected pin first, then selected token
      var selected = $('.q-pin.selected') || $('.token.selected');
      if(!selected) return;

      var isPin = selected.classList.contains('q-pin');

      // If pin is already in this zone, update its position
      if(isPin && selected.closest('.q-zone') === zone){
        recordPlacement(selected.id, zone.id, zone.id, '', {
          isQuadrant: true,
          prevLeft: selected.style.left,
          prevTop: selected.style.top
        });
        placePinAtPoint(zone, selected, e.clientX, e.clientY);
        selected.classList.remove('selected');
        scheduleQuadrantSave();
        return;
      }

      var origin = selected.parentElement;
      var fromTray = (origin.id === 'tray');

      var placed;
      if(fromTray){
        placed = cloneTokenForQuadrant(selected);
        if(!placed) return;
        selected.classList.remove('selected');
        zone.appendChild(placed);
        syncTrayVisibility();
        if(typeof pushHistory === 'function') pushHistory({type:'qplace', pinId: placed.id});
      } else if(isPin){
        // Moving pin between quadrant zones — undoable like a drag move
        var fromZone = selected.closest('.q-zone');
        if(fromZone){
          recordPlacement(selected.id, ensureId(fromZone,'zone'), zone.id, '', {
            isQuadrant: true,
            prevLeft: selected.style.left,
            prevTop: selected.style.top
          });
        }
        placed = selected;
        zone.appendChild(placed);
      } else {
        placed = selected;
        zone.appendChild(placed);
      }
      placePinAtPoint(zone, placed, e.clientX, e.clientY);
      placed.classList.remove('selected');

      live('Placed "'+(placed.dataset.pinName||'item')+'" on quadrant chart');
      vib(6);
      scheduleQuadrantSave();
    });
  }

  /* ---------- Pointer drag for pins within quadrant ---------- */
  function enableQuadrantTokenDrag(pin){
    // Guard: only attach one handler per pin
    if(pin._qDragAttached) return;
    pin._qDragAttached = true;

    on(pin,'pointerdown',function(e){
      if(currentMode !== 'quadrant') return;
      if(e.button !== 0) return;
      if(!pin.closest('.q-zone')) return;
      // Ignore clicks on the delete button
      if(e.target.closest('.q-pin-del')) return;

      e.preventDefault();
      e.stopPropagation();
      pin.setPointerCapture(e.pointerId);
      bringToFront(pin);
      vib(4); // pickup feels physical on touch

      // Lock viewport — prevent scroll/zoom on mobile
      document.body.classList.add('dragging-item','q-dragging');
      document.documentElement.classList.add('q-dragging-lock');

      var zone = pin.closest('.q-zone');
      var originZone = zone;
      var originLeft = pin.style.left;
      var originTop = pin.style.top;
      var savedZIndex = pin.style.zIndex || '';

      // Snapshot zone rect once at start (recomputed on drop for accuracy)
      var zoneRect = zone.getBoundingClientRect();
      var startPxX = (parseFloat(originLeft) || 0) / 100 * zoneRect.width;
      var startPxY = (parseFloat(originTop) || 0) / 100 * zoneRect.height;

      // Grab offset: distance from pin top-left to pointer
      var grabOffX = (e.clientX - zoneRect.left) - startPxX;
      var grabOffY = (e.clientY - zoneRect.top) - startPxY;

      // Visual feedback
      pin.classList.add('q-dragging-token');
      pin.style.transition = 'none';
      pin.style.zIndex = '9999';
      pin.style.willChange = 'transform';

      var lastDZ = null;
      var _tapHandled = false;
      // Track last pointer position for direct 1:1 movement
      var _lastClientX = e.clientX;
      var _lastClientY = e.clientY;
      // Accumulated offset from start position (px)
      var _offsetX = 0;
      var _offsetY = 0;
      // Flag to batch RAF updates
      var _needsUpdate = false;
      var _rafId = 0;
      var _dragging = true;

      // Block touchmove on document to prevent iOS rubber-band / Chrome pull-to-refresh
      function blockTouch(ev){ if(_dragging) ev.preventDefault(); }
      document.addEventListener('touchmove', blockTouch, {passive:false});

      // Single RAF loop: apply accumulated offset directly (no lerp = zero lag)
      function rafLoop(){
        if(!_dragging) return;
        if(_needsUpdate){
          pin.style.transform = 'translate3d('+_offsetX+'px,'+_offsetY+'px,0) scale(1.06)';
          _needsUpdate = false;
        }
        _rafId = requestAnimationFrame(rafLoop);
      }
      _rafId = requestAnimationFrame(rafLoop);

      function move(ev){
        if(ev.pointerId !== e.pointerId) return; // a second finger isn't this drag
        ev.preventDefault();
        // Delta from last move — immune to zone rect drift, zoom, scroll
        var dx = ev.clientX - _lastClientX;
        var dy = ev.clientY - _lastClientY;
        _lastClientX = ev.clientX;
        _lastClientY = ev.clientY;
        _offsetX += dx;
        _offsetY += dy;
        _needsUpdate = true;

        // Hit-test under finger for cross-zone detection (throttled to RAF)
        pin.style.pointerEvents = 'none';
        var el = document.elementFromPoint(ev.clientX, ev.clientY);
        pin.style.pointerEvents = 'auto';
        var dz = el ? (el.closest('.q-zone') || el.closest('#tray')) : null;

        if(lastDZ && lastDZ !== dz) lastDZ.classList.remove('drag-over');
        if(dz && dz !== lastDZ){ dz.classList.add('drag-over'); vib(4); }
        lastDZ = dz || null;
      }

      function detachDragListeners(){
        _dragging = false;
        cancelAnimationFrame(_rafId);
        document.removeEventListener('touchmove', blockTouch);
        try{ pin.releasePointerCapture(e.pointerId); }catch(_){}
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', cancel);
      }

      function restoreOrigin(){
        pin.style.position = 'absolute';
        pin.style.left = originLeft;
        pin.style.top = originTop;
        pin.style.zIndex = savedZIndex;
      }

      function releaseDragChrome(){
        document.body.classList.remove('dragging-item','q-dragging');
        document.documentElement.classList.remove('q-dragging-lock');
        qZones.forEach(function(z){ z.classList.remove('drag-over'); });
        if(tray) tray.classList.remove('drag-over');
        pin.classList.remove('q-dragging-token');
        pin.style.transform = '';
        pin.style.transition = '';
        pin.style.willChange = '';
        pin.style.pointerEvents = '';
        // Suppress the click that follows a real drag or an already-handled
        // tap (mouse fires it; touch doesn't) so selection isn't re-toggled.
        pin._justDragged = _tapHandled || Math.abs(_offsetX) > 3 || Math.abs(_offsetY) > 3;
      }

      // A cancelled drag (incoming call, browser gesture takeover) must never
      // commit a move — snap back to where the pin started.
      function cancel(ev){
        if(ev.pointerId !== e.pointerId) return;
        detachDragListeners();
        try{ restoreOrigin(); } finally { releaseDragChrome(); }
      }

      function up(ev){
        if(ev.pointerId !== e.pointerId) return;
        detachDragListeners();

        // Critical cleanup in finally block to prevent stuck state
        try{
          // Determine drop target
          pin.style.pointerEvents = 'none';
          var dropX = ev.clientX, dropY = ev.clientY;
          var el = document.elementFromPoint(dropX, dropY);
          pin.style.pointerEvents = '';
          var dropZone = el ? el.closest('.q-zone') : null;
          var dropTray = el ? el.closest('#tray') : null;

          var moved = Math.abs(_offsetX) > 3 || Math.abs(_offsetY) > 3;
          if(!moved){
            // Plain tap — never a move, even when the release point hovers a
            // neighboring zone (pins can straddle the axes). Chrome never
            // fires the tap 'click' when pointerdown was preventDefaulted on
            // touch, so selection happens right here (and the mouse click
            // that DOES follow gets suppressed below).
            pin.style.zIndex = '';
            bringToFront(pin);
            var already = pin.classList.contains('selected');
            $$('.token.selected').forEach(function(t){ t.classList.remove('selected'); });
            $$('.q-pin.selected').forEach(function(p){ p.classList.remove('selected'); });
            if(!already) pin.classList.add('selected');
            _tapHandled = true;
            // Touch retargets the tap's click to the zone under the pin —
            // guard it. Mouse clicks target the pin itself, so no guard.
            if(ev.pointerType !== 'mouse') _qTapClickGuard = Date.now() + 350;
          } else if(dropTray){
            live('Removed from quadrant chart');
            vib(6);
            removeQPin(pin);
          } else if(dropZone){
            var dRect = dropZone.getBoundingClientRect();
            var pinH = Q_PIN_HEIGHT;
            var nx = dropX - dRect.left - grabOffX;
            var ny = dropY - dRect.top - grabOffY;
            var clampedDrop = clampQPosition(nx, ny, dRect.width, dRect.height, pinH, dropZone, pin);
            var spreadDrop = resolveQOverlap(dropZone, clampedDrop.x, clampedDrop.y, dRect.width, dRect.height, pin);
            nx = spreadDrop.x; ny = spreadDrop.y;

            if(dropZone !== originZone){
              var fromId2 = ensureId(originZone,'zone');
              // Record the pin's pre-move position so undo can restore it
              // exactly (pins are absolutely positioned within their zone).
              recordPlacement(pin.id, fromId2, dropZone.id, '', {
                isQuadrant: true,
                prevLeft: originLeft,
                prevTop: originTop
              });
              dropZone.appendChild(pin);
            } else if(Math.abs(_offsetX) > 2 || Math.abs(_offsetY) > 2){
              // In-zone repositions are undoable too (skip no-move taps)
              recordPlacement(pin.id, dropZone.id, dropZone.id, '', {
                isQuadrant: true,
                prevLeft: originLeft,
                prevTop: originTop
              });
            }
            pin.style.position = 'absolute';
            pin.style.left = (nx/dRect.width*100)+'%';
            pin.style.top = (ny/dRect.height*100)+'%';
            pin.style.zIndex = '';
            bringToFront(pin);
            vib(6);
            scheduleQuadrantSave();
          } else {
            // Snap back to original position
            restoreOrigin();
          }
        } finally {
          releaseDragChrome();
        }
      }

      // Non-passive so preventDefault blocks scroll/zoom
      document.addEventListener('pointermove', move, {passive:false});
      document.addEventListener('pointerup', up, false);
      document.addEventListener('pointercancel', cancel, false);
    }, {passive:false,capture:false});
  }

  /* ---------- Drop from tray to quadrant (pointer drag) ---------- */
  // Override zone detection for quadrant mode so tray drags land on quadrant zones
  var _origGetDropZone = null;

  function patchDropZoneDetection(){
    if(typeof getDropZoneFromElement !== 'function') return;
    if(_origGetDropZone) return; // already patched
    _origGetDropZone = getDropZoneFromElement;

    // Replace the global function
    window.getDropZoneFromElement = function(el){
      if(currentMode === 'quadrant'){
        if(!el) return null;
        var qz = el.closest('.q-zone');
        if(qz) return qz;
        var tr = el.closest('#tray');
        if(tr) return tr;
        return null;
      }
      return _origGetDropZone(el);
    };
  }

  /* ---------- Mode switching ---------- */
  function setMode(mode){
    var prevMode = currentMode;
    // Persist the chart exactly once while its pins are still on the page —
    // BEFORE flipping modes, because quadrant saves are ignored outside
    // quadrant mode (the zones are emptied on the way out, and saving that
    // empty state is what used to wipe every placement).
    if(prevMode === 'quadrant' && mode !== 'quadrant' && qBoard){
      clearTimeout(_qSaveTimeout); _qSaveTimeout = null;
      saveQuadrantData();
    }
    // A pick made in one mode doesn't carry over into the next
    $$('.token.selected').forEach(function(t){ t.classList.remove('selected'); });
    currentMode = mode;
    var tierBoard = $('#tierBoard');
    if(!qBoard) return;

    // Pause the tier-board autosave observer outside tier mode; resume in it.
    if(mode === 'tier'){
      if(typeof window.startAutoSave === 'function') window.startAutoSave();
    } else {
      if(typeof window.stopAutoSave === 'function') window.stopAutoSave();
    }

    // Always hide battles when switching away
    if(typeof hideBattleMode === 'function') hideBattleMode();

    if(mode === 'quadrant'){
      document.body.classList.add('quadrant-mode');
      if(tierBoard) tierBoard.classList.add('hidden-mode');
      qBoard.classList.add('active');
      if(typeof hidePromptStack === 'function') hidePromptStack();
      loadQuadrantData();
    } else if(mode === 'battles'){
      document.body.classList.remove('quadrant-mode');
      if(tierBoard) tierBoard.classList.add('hidden-mode');
      qBoard.classList.remove('active');
      // Destroy pins (already saved above when leaving quadrant mode)
      qZones.forEach(function(z){
        $$('.q-pin',z).forEach(function(pin){ pin.remove(); });
        $$('.token',z).forEach(function(tok){ tok.remove(); });
      });
      clearAllTrayHiding();
      if(typeof hidePromptStack === 'function') hidePromptStack();
      if(typeof showBattleMode === 'function') showBattleMode();
    } else {
      document.body.classList.remove('quadrant-mode');
      if(tierBoard) tierBoard.classList.remove('hidden-mode');
      qBoard.classList.remove('active');
      if(typeof syncPromptStack === 'function') syncPromptStack();
      // Tier labels fitted while the board was hidden had no real size to
      // measure — refit now that it's visible again.
      if(typeof window.refitAllLabels === 'function') requestAnimationFrame(window.refitAllLabels);
      qZones.forEach(function(z){
        $$('.q-pin',z).forEach(function(pin){ pin.remove(); });
        $$('.token',z).forEach(function(tok){ tok.remove(); });
      });
      clearAllTrayHiding();
    }
    // Update toggle buttons
    $$('.mode-toggle-btn').forEach(function(btn){
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    // Update control button labels for the active mode
    var isQ = (mode === 'quadrant');
    var isB = (mode === 'battles');
    if(typeof window.setSaveLabel === 'function') window.setSaveLabel(isQ ? 'Save Chart' : isB ? 'Save Bracket' : 'Save Tierlist');
    var clearBtn = $('#trashClear');
    if(clearBtn){
      var clearTxt = clearBtn.querySelector('span:last-child');
      if(clearTxt) clearTxt.textContent = isQ ? 'Clear Chart' : isB ? 'Clear Bracket' : 'Clear Board';
    }
    // Update undo button behavior text for battles
    var undoBtn = $('#undoBtn');
    if(undoBtn){
      var undoTxt = undoBtn.querySelector('span:last-child');
      if(undoTxt) undoTxt.textContent = 'Undo';
      // Battles manages its own undo state; tier/quadrant undo reflects the
      // shared history stack — resync so a battle session's state doesn't stick.
      if(!isB) undoBtn.disabled = !(window.historyStack && window.historyStack.length);
    }
    try{localStorage.setItem('tm_mode', mode);}catch(e){}
    if(typeof updateTrayCount === 'function') updateTrayCount();
  }

  /* ---------- Persistence (quadrant-specific data) ---------- */
  function saveQuadrantData(){
    var data = {
      labels: {
        top: qAxisLabels.top ? qAxisLabels.top.textContent : '',
        bottom: qAxisLabels.bottom ? qAxisLabels.bottom.textContent : '',
        left: qAxisLabels.left ? qAxisLabels.left.textContent : '',
        right: qAxisLabels.right ? qAxisLabels.right.textContent : ''
      },
      zones: {},
      colors: {}
    };
    Q_POSITIONS.forEach(function(pos,i){
      var z = qZones[i];
      if(!z) return;
      var pins = [];
      $$('.q-pin',z).forEach(function(pin){
        var entry = {
          left: pin.style.left || '10%',
          top: pin.style.top || '10%',
          name: pin.dataset.pinName || '',
          sourceKey: pin.dataset.sourceKey || ''
        };
        if(pin.dataset.pinType === 'image'){
          entry.type = 'image';
          // Persist a tiny IndexedDB reference when we have one — inlining
          // base64 here can blow the localStorage quota and lose the save.
          // (Browsers that refuse IndexedDB get the picture itself instead.)
          var inline = pin.dataset.pinSrc && typeof window.idbUsable === 'function' && !window.idbUsable();
          entry.src = (pin.dataset.imgKey && !inline) ? ('idb:' + pin.dataset.imgKey) : (pin.dataset.pinSrc || '');
          entry.alt = pin.dataset.pinAlt || '';
        } else {
          entry.type = 'name';
          entry.color = pin.dataset.pinColor || '#7da7ff';
        }
        pins.push(entry);
      });
      data.zones[pos] = pins;
      if(z.dataset.customColor) data.colors[pos] = z.dataset.customColor;
    });
    if(typeof window.safeSetItem === 'function'){ window.safeSetItem(QUADRANT_STORAGE_KEY, JSON.stringify(data)); }
    else { try{localStorage.setItem(QUADRANT_STORAGE_KEY, JSON.stringify(data));}catch(e){} }
  }

  function loadQuadrantData(){
    try{
      var json = localStorage.getItem(QUADRANT_STORAGE_KEY);
      if(!json) return;
      var data = JSON.parse(json);
      if(!data) return;

      // Start from an empty chart so a reload (e.g. the clear → Undo lifeline)
      // can never duplicate pins that are already on the page.
      qZones.forEach(function(z){ $$('.q-pin',z).forEach(function(p){ p.remove(); }); });

      // Restore axis labels
      if(data.labels){
        ['top','bottom','left','right'].forEach(function(dir){
          if(qAxisLabels[dir] && data.labels[dir] !== undefined){
            qAxisLabels[dir].textContent = data.labels[dir];
          }
        });
      }

      // Restore quadrant colors
      if(data.colors){
        Q_POSITIONS.forEach(function(pos,i){
          if(data.colors[pos] && qZones[i]){
            applyQZoneColor(qZones[i], data.colors[pos], pos);
          }
        });
      }

      // Restore pins in zones
      if(data.zones){
        Q_POSITIONS.forEach(function(pos,i){
          var zonePins = data.zones[pos];
          if(!Array.isArray(zonePins) || !qZones[i]) return;
          zonePins.forEach(function(td){
            if(!td || typeof td !== 'object') return;
            var pin = null;
            if(td.type === 'image'){
              var src = td.src || '';
              if(src.indexOf('idb:') === 0){
                // Image bytes live in IndexedDB — build the pin now, fill the
                // dot in asynchronously, keep the key for the next save.
                var key = src.slice(4);
                pin = buildQuadrantPin(td.alt || td.name, null, true, '', td.alt);
                pin.dataset.imgKey = key;
                (function(p){
                  if(typeof window.idbGetImage === 'function'){
                    window.idbGetImage(key, function(dataUrl){
                      if(!dataUrl) return;
                      var dot = p.querySelector('.q-pin-dot');
                      if(dot){
                        dot.style.backgroundImage = cssUrl(dataUrl);
                        dot.style.backgroundSize = 'cover';
                        dot.style.backgroundPosition = 'center';
                      }
                      p.dataset.pinSrc = dataUrl;
                    });
                  }
                })(pin);
              } else {
                pin = buildQuadrantPin(td.alt || td.name, null, true, src, td.alt);
              }
            } else {
              pin = buildQuadrantPin(td.name, td.color || '#7da7ff', false);
            }
            if(pin){
              pin.style.position = 'absolute';
              pin.style.left = td.left || '10%';
              pin.style.top = td.top || '10%';
              // Content key links pin ↔ tray token across reloads. Derive it
              // for saves from before sourceKey existed (name pins only —
              // legacy image pins can't be matched reliably).
              if(td.sourceKey) pin.dataset.sourceKey = td.sourceKey;
              else if(td.type !== 'image' && td.name) pin.dataset.sourceKey = 'n:' + td.name;
              else if(td.type === 'image' && pin.dataset.imgKey) pin.dataset.sourceKey = 'i:' + pin.dataset.imgKey;
              qZones[i].appendChild(pin);
              bringToFront(pin);
            }
          });
        });
      }

      // Sync tray visibility based on loaded pins
      syncTrayVisibility();
    }catch(e){}
  }

  /* ---------- Clear quadrant zones in-place (no reload) ---------- */
  function clearQuadrants(){
    // Snapshot the saved state so the toast can offer an Undo lifeline
    var backup = null;
    flushQuadrantSave(); // include edits made just now
    try{ backup = localStorage.getItem(QUADRANT_STORAGE_KEY); }catch(e){}
    // Remove all quadrant pins
    qZones.forEach(function(z){
      $$('.q-pin',z).forEach(function(pin){ pin.remove(); });
      // Also remove any legacy tokens
      $$('.token',z).forEach(function(tok){ tok.remove(); });
    });
    // Unhide all tray tokens
    clearAllTrayHiding();
    // Reset axis labels to defaults
    ['top','bottom','left','right'].forEach(function(dir){
      if(qAxisLabels[dir]) qAxisLabels[dir].textContent = DEFAULT_LABELS[dir];
    });
    // Reset zone colors to defaults (clear inline styles)
    qZones.forEach(function(z){
      z.style.background = '';
      delete z.dataset.customColor;
    });
    // Clear saved data
    try{ localStorage.removeItem(QUADRANT_STORAGE_KEY); }catch(e){}
    if(typeof showSaveToast === 'function'){
      if(backup){
        if(typeof _gcProtectedJson !== 'undefined') _gcProtectedJson.push(backup); // keep its images while Undo is possible
        showSaveToast('Quadrants cleared', false, {label:'Undo', onClick:function(){
          try{ localStorage.setItem(QUADRANT_STORAGE_KEY, backup); }catch(e){}
          // Elsewhere the chart isn't on the page — it loads when it's opened
          if(currentMode === 'quadrant') loadQuadrantData();
        }});
      } else {
        showSaveToast('Quadrants cleared');
      }
    }
  }

  /* refitQToken is a no-op now — pins auto-size via CSS */
  function refitQToken(tok){ /* no-op for pins */ }

  var _qSaveTimeout = null;
  function scheduleQuadrantSave(){
    // Outside quadrant mode the zones are intentionally empty — saving then
    // would overwrite the real chart with nothing.
    if(currentMode !== 'quadrant') return;
    clearTimeout(_qSaveTimeout);
    _qSaveTimeout = setTimeout(function(){
      flushQuadrantSave();
      if(typeof updateTrayCount === 'function') updateTrayCount();
    }, 800);
  }
  // Write any pending change right now
  function flushQuadrantSave(){
    if(!_qSaveTimeout) return;
    clearTimeout(_qSaveTimeout); _qSaveTimeout = null;
    if(currentMode !== 'quadrant') return;
    if(typeof _saveFrozen !== 'undefined' && _saveFrozen) return;
    saveQuadrantData();
  }

  /* A web image that was already pinned has just been saved on this device and
     changed identity: move its pins over, or they'd lose their tray token. */
  function relinkInlinedImage(tok, oldSrc){
    var oldKey = 'i:' + oldSrc, newKey = trayTokenKey(tok);
    var img = tok.querySelector('img'), imgKey = tok.dataset.imgKey || '';
    if(!img || newKey === oldKey) return;
    if(currentMode === 'quadrant'){
      $$('.q-pin', qBoard).forEach(function(pin){
        if(pin.dataset.sourceKey !== oldKey) return;
        pin.dataset.sourceKey = newKey;
        pin.dataset.pinSrc = img.src;
        if(imgKey) pin.dataset.imgKey = imgKey;
        $('.q-pin-dot', pin).style.backgroundImage = cssUrl(img.src);
      });
      syncTrayVisibility();
      scheduleQuadrantSave();
      return;
    }
    // The chart isn't on the page — update its saved copy
    if(!imgKey) return;
    try{
      var data = JSON.parse(localStorage.getItem(QUADRANT_STORAGE_KEY)), changed = false;
      Q_POSITIONS.forEach(function(pos){
        ((data && data.zones && data.zones[pos]) || []).forEach(function(p){
          if(!p || p.sourceKey !== oldKey) return;
          p.sourceKey = newKey; p.src = 'idb:' + imgKey; changed = true;
        });
      });
      if(changed && typeof window.safeSetItem === 'function') window.safeSetItem(QUADRANT_STORAGE_KEY, JSON.stringify(data));
    }catch(_){}
  }

  /* ---------- Observe quadrant zone mutations for auto-save ---------- */
  function startQuadrantAutoSave(){
    var onMutate = function(){ scheduleQuadrantSave(); syncTrayVisibility(); };
    qZones.forEach(function(z){
      var obs = new MutationObserver(onMutate);
      obs.observe(z, {childList:true, subtree:true});
    });
    // Also save when axis labels change
    ['top','bottom','left','right'].forEach(function(dir){
      if(qAxisLabels[dir]) on(qAxisLabels[dir],'input',scheduleQuadrantSave);
    });
  }

  /* ---------- Export quadrant as PNG ---------- */
  function setupQuadrantExport(){
    var origSaveBtn = $('#saveBtn');
    if(!origSaveBtn) return;

    // script.js handler returns early in quadrant mode, so this handler runs after
    on(origSaveBtn, 'click', function(){
      if(currentMode !== 'quadrant') return;
      exportQuadrantPng();
    });
  }

  function exportQuadrantPng(){
    if(typeof window.runExport !== 'function') return;
    $$('.q-pin.selected').forEach(function(p){ p.classList.remove('selected'); });
    window.runExport(function(){
      var panel = $('#boardPanel');
      var cloneWrap = document.createElement('div');
      cloneWrap.style.position='fixed';cloneWrap.style.left='-99999px';cloneWrap.style.top='0';

      var clone = panel.cloneNode(true);
      clone.removeAttribute('id');
      clone.classList.add('export-root');
      clone.style.width = '1200px';
      clone.style.maxWidth = '1200px';
      clone.style.boxShadow = 'none';
      clone.style.border = 'none';
      clone.style.borderRadius = '0';

      // Hide tier board in clone, show quadrant
      var tierClone = clone.querySelector('#tierBoard');
      if(tierClone) tierClone.style.display = 'none';
      var qClone = clone.querySelector('#quadrantBoard');
      if(qClone){ qClone.style.display = 'block'; qClone.classList.add('q-export-mode'); }

      // Clean up pins in clone: strip drag/selection state and inline shadows
      var clonePins = clone.querySelectorAll('.q-pin');
      for(var ci=0;ci<clonePins.length;ci++){
        var cp = clonePins[ci];
        cp.classList.remove('q-dragging-token','selected');
        cp.style.boxShadow = 'none';
        cp.style.transform = 'none';
        cp.style.willChange = 'auto';
        cp.style.opacity = '1';
        cp.style.transition = 'none';
      }

      // Hide prompt stack and edit chrome
      var style = document.createElement('style');
      style.textContent = window.scopeExportCss([
        '.prompt-stack-wrap, .prompt-browse, .title-pen, .token-del, .q-pin-del, .mode-toggle-wrap, #battleBoard, .empty-hint{display:none !important}',
        '.board-title-wrap{display:block !important;text-align:center !important;margin-bottom:20px !important}',
        '.board-title{display:block !important;text-align:center !important;font-size:28px !important;white-space:normal !important;word-wrap:break-word !important;overflow-wrap:break-word !important}',
        // Pin styling for export — reset all drag/hover shadows
        '.q-pin{position:absolute !important;box-shadow:none !important;transform:none !important;will-change:auto !important;opacity:1 !important}',
        ".q-pin-label{font-family:'Montserrat',ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif !important;font-weight:900 !important;font-size:14px !important;max-width:110px !important}",
        '.q-pin-dot{width:16px !important;height:16px !important;border-radius:50% !important;flex-shrink:0 !important}',
        // Ensure quadrant grid renders properly at export width
        '.q-grid-wrap{min-height:500px !important}',
        '.q-zone{min-height:240px !important;overflow:visible !important}',
        '.q-axis-label{font-size:16px !important}'
      ].join('\n'));
      // Inject font @font-face CSS directly into the clone so the SVG renderer can resolve them
      if (typeof _bowlbyFontFaceCSS === 'string' && _bowlbyFontFaceCSS) style.textContent = _bowlbyFontFaceCSS + '\n' + style.textContent;
      if (typeof _montserratFontFaceCSS === 'string' && _montserratFontFaceCSS) style.textContent = _montserratFontFaceCSS + '\n' + style.textContent;
      clone.appendChild(style);

      // Handle title
      var title = clone.querySelector('.board-title');
      var titleText = title ? title.textContent.replace(/\s+/g,'') : '';
      if(!titleText){
        var wrap = title ? title.parentElement : null;
        if(wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
      }

      cloneWrap.appendChild(clone);
      document.body.appendChild(cloneWrap);
      return { node: clone, wrap: cloneWrap, width: 1200, filename: window.exportFilename('quadrant-chart') };
    });
  }

  /* ---------- Keyboard control: nudge, cross-quadrant move, select, delete ---------- */
  function isEditingTarget(t){
    return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
  }
  var Q_ZONE_NAMES = {tl:'top left', tr:'top right', bl:'bottom left', br:'bottom right'};
  var _lastNudge = {pin:null, at:0};

  on(document,'keydown',function(e){
    if(currentMode !== 'quadrant') return;
    if(isEditingTarget(e.target)) return;
    if(typeof modalOpen === 'function' && modalOpen()) return; // keys belong to the dialog

    var focused = document.activeElement;
    var focusPin = (focused && focused.classList && focused.classList.contains('q-pin') &&
                    focused.closest('.q-zone')) ? focused : null;
    var selPin = $('.q-pin.selected');
    if(selPin && !selPin.closest('.q-zone')) selPin = null;
    var pin = focusPin || selPin;
    if(!pin) return;

    // Enter/Space act as the pin's button behavior (focused pin only)
    if((e.key === 'Enter' || e.key === ' ') && focusPin){
      if(e.target.closest && e.target.closest('.q-pin-del')) return; // native button click
      e.preventDefault();
      var already = focusPin.classList.contains('selected');
      $$('.q-pin.selected').forEach(function(p){ p.classList.remove('selected'); });
      if(!already){ focusPin.classList.add('selected'); bringToFront(focusPin); }
      return;
    }
    if(e.key === 'Delete' || e.key === 'Backspace'){
      e.preventDefault();
      live('Removed "'+(pin.dataset.pinName||'item')+'" from quadrant chart');
      removeQPin(pin);
      return;
    }
    if(e.key === 'Escape'){
      $$('.q-pin.selected').forEach(function(p){ p.classList.remove('selected'); });
      return;
    }

    var arrows = {ArrowUp:1,ArrowDown:1,ArrowLeft:1,ArrowRight:1};
    if(!arrows[e.key]) return;
    e.preventDefault();

    var zone = pin.closest('.q-zone');
    var rect = zone.getBoundingClientRect();
    // Shift = 1px micro-nudge, normal = 5px
    var step = e.shiftKey ? 1 : 5;

    var curX = (parseFloat(pin.style.left) || 0) / 100 * rect.width;
    var curY = (parseFloat(pin.style.top) || 0) / 100 * rect.height;

    if(e.key === 'ArrowLeft')  curX -= step;
    if(e.key === 'ArrowRight') curX += step;
    if(e.key === 'ArrowUp')    curY -= step;
    if(e.key === 'ArrowDown')  curY += step;

    // One undo entry per burst of nudges (a fresh burst = new pin or >1s pause)
    var now = Date.now();
    if(_lastNudge.pin !== pin || now - _lastNudge.at > 1000){
      recordPlacement(pin.id, zone.id, zone.id, '', {
        isQuadrant: true,
        prevLeft: pin.style.left,
        prevTop: pin.style.top
      });
    }
    _lastNudge.pin = pin; _lastNudge.at = now;

    // Nudging past a center axis carries the pin into the adjacent quadrant
    var pos = zone.id.replace('qzone-',''), targetPos = pos;
    if(curX > rect.width - 10 && (pos === 'tl' || pos === 'bl')){ targetPos = (pos === 'tl' ? 'tr' : 'br'); curX -= rect.width; }
    else if(curX < -10 && (pos === 'tr' || pos === 'br')){ targetPos = (pos === 'tr' ? 'tl' : 'bl'); curX += rect.width; }
    else if(curY > rect.height - 6 && (pos === 'tl' || pos === 'tr')){ targetPos = (pos === 'tl' ? 'bl' : 'br'); curY -= rect.height; }
    else if(curY < -6 && (pos === 'bl' || pos === 'br')){ targetPos = (pos === 'bl' ? 'tl' : 'tr'); curY += rect.height; }

    var destZone = zone;
    if(targetPos !== pos){
      var t = document.getElementById('qzone-'+targetPos);
      if(t){
        destZone = t;
        destZone.appendChild(pin);
        // Moving a focused element in the DOM drops focus — restore it
        if(focusPin){ try{ pin.focus({preventScroll:true}); }catch(_){} }
        live('Moved "'+(pin.dataset.pinName||'item')+'" to '+Q_ZONE_NAMES[targetPos]+' quadrant');
      }
    }

    var dRect = destZone === zone ? rect : destZone.getBoundingClientRect();
    var clamped = clampQPosition(curX, curY, dRect.width, dRect.height, Q_PIN_HEIGHT, destZone, pin);
    pin.style.left = (clamped.x / dRect.width * 100) + '%';
    pin.style.top = (clamped.y / dRect.height * 100) + '%';
    scheduleQuadrantSave();
  });

  /* ---------- Hook into existing token creation ---------- */
  // Whenever a token is built, also attach quadrant drag handler
  var _origBuildTokenBase = window.buildTokenBase;
  if(_origBuildTokenBase){
    window.buildTokenBase = function(isCustom){
      var el = _origBuildTokenBase(isCustom);
      enableQuadrantTokenDrag(el);
      return el;
    };
  }

  /* ---------- Radial picker override for quadrant mode ---------- */
  // On mobile in quadrant mode, tapping a tray token should show quadrant zone options
  function openQuadrantRadial(token){
    var radial = $('#radialPicker');
    if(!radial || !isSmall()) return;

    // Remove existing backdrop handler
    if(radial._backdropHandler){
      radial.removeEventListener('pointerdown', radial._backdropHandler);
      delete radial._backdropHandler;
    }

    // Remember the trigger so focus can return when the picker closes
    if(typeof _radialLastFocus !== 'undefined' && !_radialLastFocus) _radialLastFocus = document.activeElement;

    var radialOpts = $('.radial-options', radial);
    if(!radialOpts) return;

    var labels = ['Top Left','Top Right','Center','Bottom Left','Bottom Right'];
    var colors = [Q_DEFAULTS.tl.solid, Q_DEFAULTS.tr.solid, '#8b7dff', Q_DEFAULTS.bl.solid, Q_DEFAULTS.br.solid];

    // Check for custom colors
    qZones.forEach(function(z,i){
      // Map zone index (0-3) to colors array (0,1,3,4 — skipping 2 which is Center)
      var ci = i < 2 ? i : i + 1;
      if(z.dataset.customColor) colors[ci] = z.dataset.customColor;
    });

    var N = 5;

    // Options render into the shared centered, scrollable column (.radial-list)
    radialOpts.innerHTML = '';
    if(typeof window.buildRadialHead === 'function') radialOpts.appendChild(window.buildRadialHead(token, 'Place'));
    for(var j=0;j<N;j++){
      (function(j){
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'radial-option radial-btn';
        btn.style.transitionDelay = (j*20)+'ms';

        var dot = document.createElement('span');
        dot.className = 'dot';
        dot.textContent = labels[j];
        if(typeof paintTierChip === 'function') paintTierChip(dot, colors[j]);
        else { dot.style.background = colors[j]; dot.style.color = '#ffffff'; }
        btn.appendChild(dot);

        on(btn,'click',function(){
          // Map radial index to zone: 0=tl,1=tr,2=center(tl),3=bl,4=br
          var zoneIdx = j < 2 ? j : (j === 2 ? 0 : j - 1);
          var zone = qZones[zoneIdx];
          if(!zone || !token) return;
          var origin = token.parentElement;
          var fromTray = (origin.id === 'tray');

          var rect = zone.getBoundingClientRect();
          var pinH = Q_PIN_HEIGHT;
          var dotOff = 3 + Q_DOT_SIZE/2;
          var cx2, cy2;
          if(j === 2){
            // True chart center: the TL zone's corner shared by all four zones
            cx2 = rect.width - dotOff;
            cy2 = rect.height - pinH/2;
          } else {
            cx2 = (rect.width/2 - dotOff) + (Math.random()-0.5)*40;
            cy2 = (rect.height/2 - pinH/2) + (Math.random()-0.5)*40;
          }

          var placed;
          if(fromTray){
            placed = cloneTokenForQuadrant(token);
            if(!placed) return;
            token.classList.remove('selected');
            zone.appendChild(placed);
            syncTrayVisibility();
            if(typeof pushHistory === 'function') pushHistory({type:'qplace', pinId: placed.id});
          } else {
            placed = token;
            zone.appendChild(placed);
          }
          // Clamp with the real pin measured in the DOM, then step off any
          // pin already sitting at that spot so both labels stay readable.
          var clampedR = clampQPosition(cx2, cy2, rect.width, rect.height, pinH, zone, placed);
          var spreadR = resolveQOverlap(zone, clampedR.x, clampedR.y, rect.width, rect.height, placed);
          placed.style.position = 'absolute';
          placed.style.left = (spreadR.x/rect.width*100)+'%';
          placed.style.top = (spreadR.y/rect.height*100)+'%';
          placed.classList.remove('selected');

          refitQToken(placed);
          bringToFront(placed);
          vib(7);
          if(typeof closeRadial === 'function') closeRadial();
          scheduleQuadrantSave();
        });

        radialOpts.appendChild(btn);
      })(j);
    }

    // Custom tokens get an explicit Delete action, matching the tier radial
    if(token && token.dataset && token.dataset.custom === 'true'){
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'radial-option radial-btn radial-delete';
      delBtn.style.transitionDelay = (N*20)+'ms';
      var ddot = document.createElement('span');
      ddot.className = 'dot';
      ddot.textContent = 'Delete';
      delBtn.appendChild(ddot);
      on(delBtn,'click',function(){
        if(typeof closeRadial === 'function') closeRadial();
        if(!token || !token.parentElement) return;
        if(typeof recordDeletion === 'function') recordDeletion(token, token.parentElement, token.nextElementSibling);
        token.remove();
        if(typeof scheduleSave === 'function') scheduleSave();
        vib(10);
        live('Deleted token');
      });
      radialOpts.appendChild(delBtn);
    }

    // Backdrop handler
    function backdrop(ev){
      if(ev.target.closest('.radial-option') || ev.target.closest('.radial-close') || ev.target.closest('.radial-options')) return;
      if(typeof swallowNextClick === 'function') swallowNextClick();
      if(typeof closeRadial === 'function') closeRadial();
    }
    radial.addEventListener('pointerdown', backdrop, {passive:false});
    radial._backdropHandler = backdrop;

    // Show radial. Use the scroll offset saved on first open — while the body
    // is locked (position:fixed) pageYOffset reads 0, and re-opening (e.g. on
    // a viewport resize) would otherwise jump the page to the top.
    if(typeof _savedScrollY !== 'undefined' && _savedScrollY === null){
      _savedScrollY = window.pageYOffset;
    }
    var lockY = (typeof _savedScrollY !== 'undefined' && _savedScrollY !== null) ? _savedScrollY : window.pageYOffset;
    document.body.style.top = '-'+(lockY||0)+'px';
    document.body.classList.add('radial-open');
    radial.classList.remove('hidden');
    radial.classList.add('visible','show');
    radial.setAttribute('aria-hidden','false');
    setTimeout(function(){radial.classList.remove('show');}, 160+N*20);
    // Keyboard / screen-reader users land on the first option
    var firstOpt = radialOpts.querySelector('.radial-option');
    if(firstOpt){ try{ firstOpt.focus({preventScroll:true}); }catch(_){} }
  }

  // Patch the token click handler to use quadrant radial in quadrant mode
  var _origOpenRadial = window.openRadial;
  if(_origOpenRadial){
    window.openRadial = function(token){
      if(currentMode === 'quadrant'){
        openQuadrantRadial(token);
      } else {
        _origOpenRadial(token);
      }
    };
  }

  /* ---------- Theme change hook ---------- */
  // When theme changes, refresh quadrant zone colors
  function refreshQZoneColors(){
    if(!qBoard) return;
    qZones.forEach(function(z,i){
      if(z.dataset.customColor){
        applyQZoneColor(z, z.dataset.customColor, Q_POSITIONS[i]);
      }
      // Default colors are handled by CSS, so no JS needed for non-custom
    });
  }

  // Watch for theme changes via attribute mutation
  var _themeObs = new MutationObserver(function(){
    refreshQZoneColors();
  });
  _themeObs.observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});

  /* ---------- Init ---------- */
  document.addEventListener('DOMContentLoaded', function(){
    // Wait a tick so script.js init runs first
    setTimeout(function(){
      // Build quadrant board DOM
      var boardPanel = $('#boardPanel');
      var tierBoard = $('#tierBoard');
      if(!boardPanel || !tierBoard) return;

      var qContainer = document.createElement('div');
      qContainer.id = 'quadrantBoard';
      var qContent = buildQuadrantBoard();
      qContainer.appendChild(qContent);
      tierBoard.parentNode.insertBefore(qContainer, tierBoard.nextSibling);
      qBoard = qContainer;

      // Patch drop zone detection for quadrant mode
      patchDropZoneDetection();

      // Setup export
      setupQuadrantExport();

      // Setup mode toggle buttons
      var toggleWrap = document.createElement('div');
      toggleWrap.className = 'mode-toggle-wrap';
      toggleWrap.innerHTML = [
        '<button class="mode-toggle-btn active" data-mode="tier" type="button">',
        '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
        '  <span>Tier List</span>',
        '</button>',
        '<button class="mode-toggle-btn" data-mode="quadrant" type="button">',
        '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.55078 4.5C2.61472 3.84994 2.75923 3.41238 3.08582 3.08579C3.67161 2.5 4.61442 2.5 6.50004 2.5C8.38565 2.5 9.32846 2.5 9.91425 3.08579C10.5 3.67157 10.5 4.61438 10.5 6.5C10.5 8.38562 10.5 9.32843 9.91425 9.91421C9.32846 10.5 8.38565 10.5 6.50004 10.5C4.61442 10.5 3.67161 10.5 3.08582 9.91421C2.77645 9.60484 2.63047 9.19589 2.56158 8.60106"/><path d="M21.4493 15.5C21.3853 14.8499 21.2408 14.4124 20.9142 14.0858C20.3284 13.5 19.3856 13.5 17.5 13.5C15.6144 13.5 14.6716 13.5 14.0858 14.0858C13.5 14.6716 13.5 15.6144 13.5 17.5C13.5 19.3856 13.5 20.3284 14.0858 20.9142C14.6716 21.5 15.6144 21.5 17.5 21.5C19.3856 21.5 20.3284 21.5 20.9142 20.9142C21.2408 20.5876 21.3853 20.1501 21.4493 19.5"/><path d="M2.5 17.5C2.5 15.6144 2.5 14.6716 3.08579 14.0858C3.67157 13.5 4.61438 13.5 6.5 13.5C8.38562 13.5 9.32843 13.5 9.91421 14.0858C10.5 14.6716 10.5 15.6144 10.5 17.5C10.5 19.3856 10.5 20.3284 9.91421 20.9142C9.32843 21.5 8.38562 21.5 6.5 21.5C4.61438 21.5 3.67157 21.5 3.08579 20.9142C2.5 20.3284 2.5 19.3856 2.5 17.5Z"/><path d="M13.5 6.5C13.5 4.61438 13.5 3.67157 14.0858 3.08579C14.6716 2.5 15.6144 2.5 17.5 2.5C19.3856 2.5 20.3284 2.5 20.9142 3.08579C21.5 3.67157 21.5 4.61438 21.5 6.5C21.5 8.38562 21.5 9.32843 20.9142 9.91421C20.3284 10.5 19.3856 10.5 17.5 10.5C15.6144 10.5 14.6716 10.5 14.0858 9.91421C13.5 9.32843 13.5 8.38562 13.5 6.5Z"/></svg>',
        '  <span>Quadrant</span>',
        '</button>',
        '<button class="mode-toggle-btn" data-mode="battles" type="button">',
        '  <svg viewBox="0 0 76 76" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M 17.4167,58.5833L 17.4167,53.8333L 22.1667,53.8333L 22.1667,45.9167L 17.4167,45.9167L 17.4167,41.1667L 26.9167,41.1667L 26.9167,47.5L 30.0833,47.5L 30.0833,28.5L 26.9167,28.5L 26.9167,34.8333L 17.4167,34.8334L 17.4167,30.0833L 22.1667,30.0833L 22.1667,22.1667L 17.4167,22.1667L 17.4167,17.4167L 26.9167,17.4167L 26.9167,23.75L 34.8333,23.75L 34.8333,34.8333L 41.1667,34.8333L 41.1667,23.75L 49.0833,23.75L 49.0833,17.4167L 58.5833,17.4167L 58.5833,22.1667L 53.8333,22.1667L 53.8333,30.0833L 58.5833,30.0833L 58.5833,34.8333L 49.0833,34.8333L 49.0833,28.5L 45.9167,28.5L 45.9167,47.5L 49.0833,47.5L 49.0833,41.1667L 58.5833,41.1666L 58.5833,45.9167L 53.8333,45.9167L 53.8333,53.8333L 58.5833,53.8333L 58.5833,58.5833L 49.0833,58.5833L 49.0833,52.25L 41.1667,52.25L 41.1667,41.1667L 34.8333,41.1667L 34.8333,52.25L 26.9167,52.25L 26.9167,58.5833L 17.4167,58.5833 Z"/></svg>',
        '  <span>Versus</span>',
        '</button>'
      ].join('');

      // Insert toggle before the prompt stack (top of board)
      var promptStack = boardPanel.querySelector('.prompt-stack-wrap');
      if(promptStack){
        boardPanel.insertBefore(toggleWrap, promptStack);
      } else {
        boardPanel.insertBefore(toggleWrap, boardPanel.firstChild);
      }

      // Wire toggle clicks
      $$('.mode-toggle-btn').forEach(function(btn){
        on(btn,'click',function(){
          var mode = btn.dataset.mode;
          if(mode === currentMode) return;
          setMode(mode);
        });
      });

      // Initialize battles mode
      if(typeof initBattles === 'function') initBattles();

      // Start auto-save for quadrant data
      startQuadrantAutoSave();

      // Restore mode from localStorage (but always default to tier)
      var savedMode = null;
      try{ savedMode = localStorage.getItem('tm_mode'); }catch(e){}
      if(savedMode === 'quadrant'){
        setMode('quadrant');
      } else if(savedMode === 'battles'){
        setMode('battles');
      }

      // Enable click-to-place on tray for quadrant mode
      // (Already handled by the shared enableClickToPlace)

      // Expose for other scripts
      window.currentChartMode = function(){ return currentMode; };
      window.setChartMode = setMode;
    }, 50);
  });

  /* Expose globals so script.js keyboard handler can call them */
  window.scheduleQuadrantSave = function(){ scheduleQuadrantSave(); };
  window.flushQuadrantSave = flushQuadrantSave;
  window.qImageInlined = relinkInlinedImage;
  window.refitQToken = function(tok){ refitQToken(tok); };
  window.bringQTokenToFront = function(tok){ bringToFront(tok); };
  window.clampQPosition = function(x,y,w,h,sz,zone,pinEl){ return clampQPosition(x,y,w,h,sz,zone,pinEl); };
  window.qPlacePinAt = function(zone,pinEl,clientX,clientY){ placePinAtPoint(zone,pinEl,clientX,clientY); };
  window.clearQuadrants = function(){ clearQuadrants(); };
  window.cloneTokenForQuadrant = function(tok){ return cloneTokenForQuadrant(tok); };
  window.qRemovePinSilent = function(pin){ removeQPinSilent(pin); };

})();
