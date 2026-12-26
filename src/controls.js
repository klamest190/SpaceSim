// Spaceship keyboard and mouse controller (Starfield & NMS Pointer Lock Edition)
class Controls {
  constructor() {
    this.keys = {
      throttleUp: false,   // W
      throttleDown: false, // S
      rollLeft: false,     // A
      rollRight: false,    // D
      strafeLeft: false,   // Q
      strafeRight: false,  // E
      shoot: false,        // Space or Left Mouse Click
      lift: false,         // Space alone: up, where the ship hovers (lowFlight.js)
      freeLook: false,     // Middle Mouse Button (hold)
      tractorBeam: false,  // B
      boost: false         // Shift or Y: afterburner
    };
    this.onLockChange = null;

    // On foot inside the ship the same keys walk instead of fly: the ship sees no input at all
    this.walkMode = false;
    this.seatPrompt = false; // set by the game while "[E] Aufstehen" is offered
    this.walk = { fwd: false, back: false, left: false, right: false, run: false, jump: false, down: false, rollL: false, rollR: false, brake: false };
    // Outside the ship with the jetpack (eva.js): the walking keys plus up, down, roll and brake
    this.evaMode = false;
    this.look = { x: 0, y: 0 };

    // Direct mouse movement deltas for 1:1 steering or free-look
    this.mouseDelta = {
      x: 0,
      y: 0
    };

    // Scroll wheel delta zoom
    this.zoomDelta = 0;

    this.listeners = {};
    
    // Bind event handlers
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleMouseDown = this.handleMouseDown.bind(this);
    this.handleMouseUp = this.handleMouseUp.bind(this);
    this.handleWheel = this.handleWheel.bind(this);
    this.handleContextMenu = this.handleContextMenu.bind(this);
    this.handleLockChange = this.handleLockChange.bind(this);
    
    this.isActive = false;
    this.pointerLocked = false;
  }

  start(canvas) {
    if (this.isActive) return;
    
    this.canvas = canvas;
    
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('contextmenu', this.handleContextMenu);
    document.addEventListener('pointerlockchange', this.handleLockChange);
    
    // Bind click on canvas to request pointer lock
    this.canvas.addEventListener('click', this.requestLock.bind(this));
    this.requestLock();

    this.isActive = true;
  }

  stop() {
    if (!this.isActive) return;
    
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    document.removeEventListener('pointerlockchange', this.handleLockChange);
    
    if (this.canvas) {
      this.canvas.removeEventListener('click', this.requestLock);
      document.exitPointerLock();
    }
    
    // Reset inputs
    Object.keys(this.keys).forEach(k => this.keys[k] = false);
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    this.zoomDelta = 0;
    this.pointerLocked = false;
    
    this.isActive = false;
  }

  requestLock() {
    if (this.canvas && !this.pointerLocked) {
      this.canvas.requestPointerLock();
    }
  }

  handleLockChange() {
    if (document.pointerLockElement === this.canvas) {
      this.pointerLocked = true;
    } else {
      this.pointerLocked = false;
      // Reset keyboard inputs when focus lost
      Object.keys(this.keys).forEach(k => this.keys[k] = false);
      Object.keys(this.walk).forEach(k => this.walk[k] = false);
    }
    if (this.onLockChange) this.onLockChange(this.pointerLocked);
  }

  // Register single-press events (e.g. toggles)
  onPress(key, callback) {
    if (!this.listeners[key]) {
      this.listeners[key] = [];
    }
    this.listeners[key].push(callback);
  }

  // Afterburner keys held right now: Shift or Y. Y is matched by the letter it types, not by its position,
  // so it is the key labelled Y on a German keyboard too.
  holdBoost(e, down) {
    const name = e.code.startsWith('Shift') ? e.code : (e.key || '').toLowerCase() === 'y' ? 'y' : null;
    if (!name) return;
    this.boostKeys = this.boostKeys || new Set();
    if (down) this.boostKeys.add(name);
    else this.boostKeys.delete(name);
    this.keys.boost = this.boostKeys.size > 0;
  }

  setWalkMode(on) {
    if (this.walkMode === on) return;
    this.walkMode = on;
    Object.keys(this.keys).forEach((k) => { this.keys[k] = false; });
    Object.keys(this.walk).forEach((k) => { this.walk[k] = false; });
    if (this.boostKeys) this.boostKeys.clear();
    this.mouseDelta.x = this.mouseDelta.y = 0;
    this.look.x = this.look.y = 0;
    this.zoomDelta = 0;
  }

  // Jetpack keys outside the ship: Space up held (not a jump), Ctrl / C down, Q / E roll, X brake, F climbs in
  evaKey(e, down) {
    const w = this.walk;
    switch (e.code) {
      case 'Space': w.jump = down; return null;
      case 'ControlLeft': case 'ControlRight': case 'KeyC': w.down = down; return null;
      case 'KeyQ': w.rollL = down; return null;
      case 'KeyE': w.rollR = down; return null;
      case 'KeyX': w.brake = down; return null;
      case 'KeyF': return down ? 'use' : null;
      case 'KeyH': return down ? 'evahome' : null;
      case 'KeyV': return down ? 'evacam' : null;
      case 'KeyU': return null;
    }
    return this.walkKey(e, down);
  }

  // Walking keys; returns the press event to fire, if any. Only keys that make sense on foot fire.
  walkKey(e, down) {
    const w = this.walk;
    switch (e.code) {
      case 'KeyW': case 'ArrowUp': w.fwd = down; return null;
      case 'KeyS': case 'ArrowDown': w.back = down; return null;
      case 'KeyA': case 'ArrowLeft': w.left = down; return null;
      case 'KeyD': case 'ArrowRight': w.right = down; return null;
      case 'ShiftLeft': case 'ShiftRight': w.run = down; return null;
      case 'Space': if (down && !e.repeat) w.jump = true; return null;
      case 'KeyE': case 'KeyF': return down ? 'use' : null;
      case 'KeyU': return down ? 'u' : null;
      case 'KeyM': return down ? 'm' : null;
      case 'KeyO': return down ? 'o' : null;
      case 'KeyI': return down ? 'i' : null;
      case 'KeyJ': return down ? 'j' : null;
      case 'KeyH': return down ? 'h' : null;
      case 'Escape': return down ? 'escape' : null;
      case 'Digit1': case 'Numpad1': return down ? '1' : null;
      case 'Digit2': case 'Numpad2': return down ? '2' : null;
      case 'Digit3': case 'Numpad3': return down ? '3' : null;
      case 'Digit4': case 'Numpad4': return down ? '4' : null;
    }
    return null;
  }

  fire(keyTriggered, e) {
    if (!keyTriggered) return;
    if (e.repeat) return;
    if (e.target && e.target.tagName === 'INPUT') return;
    if (this.listeners[keyTriggered]) this.listeners[keyTriggered].forEach((cb) => cb());
  }

  handleKeyDown(e) {
    if (this.walkMode) {
      if (this.evaMode && (e.code === 'Space' || e.code.startsWith('Control'))) e.preventDefault();
      this.fire(this.evaMode ? this.evaKey(e, true) : this.walkKey(e, true), e);
      return;
    }
    let keyTriggered = null;
    this.holdBoost(e, true);

    switch (e.code) {
      // Throttle W / S
      case 'KeyW':
        this.keys.throttleUp = true;
        break;
      case 'KeyS':
        this.keys.throttleDown = true;
        break;
      
      // Roll A / D
      case 'KeyA':
        this.keys.rollLeft = true;
        break;
      case 'KeyD':
        this.keys.rollRight = true;
        break;

      // Dock / undock
      case 'KeyG':
        keyTriggered = 'g';
        break;

      // Strafe Q / E
      case 'KeyQ':
        this.keys.strafeLeft = true;
        break;
      case 'KeyE':
        // In the seat with the ship at rest, E gets you up (the prompt beside the sight says so); otherwise it strafes
        if (this.seatPrompt && !e.repeat && !this.keys.strafeRight) keyTriggered = 'stand';
        else this.keys.strafeRight = true;
        break;

      // Shooting Space
      case 'Space':
        this.keys.shoot = true;
        this.keys.lift = true;
        if (!e.repeat) this.liftTaps = (this.liftTaps || 0) + 1;   // counted: a short tap may fall between two frames
        break;
      
      // Tractor beam B
      case 'KeyB':
        this.keys.tractorBeam = true;
        break;
      case 'KeyK':
        keyTriggered = 'k';
        break;
      case 'KeyI':
        keyTriggered = 'i';
        break;
      case 'KeyO':
        keyTriggered = 'o';
        break;
      case 'Digit1':
      case 'Numpad1':
        keyTriggered = '1';
        break;
      case 'Digit2':
      case 'Numpad2':
        keyTriggered = '2';
        break;
      case 'Digit3':
      case 'Numpad3':
        keyTriggered = '3';
        break;
      case 'Digit4':
      case 'Numpad4':
        keyTriggered = '4';
        break;
      
      // System Triggers
      case 'KeyX':
        keyTriggered = 'x';
        break;
      case 'KeyH':
        keyTriggered = 'h';
        break;
      case 'KeyF':
        keyTriggered = 'f';
        break;
      case 'KeyV':
        keyTriggered = 'v';
        break;
      case 'KeyT':
        keyTriggered = 't';
        break;
      case 'KeyR':
        keyTriggered = 'r';
        break;
      case 'KeyC':
        keyTriggered = 'c';
        break;
      case 'KeyM':
        keyTriggered = 'm';
        break;
      case 'KeyN':
        keyTriggered = 'n';
        break;
      case 'KeyJ':
        keyTriggered = 'j';
        break;
      case 'KeyL':
        keyTriggered = 'l';
        break;
      case 'KeyP':
        keyTriggered = 'p';
        break;
      case 'KeyU':
        keyTriggered = 'u';
        break;
      // Pos1 / Home: lock Earth, the way home
      case 'Home':
        keyTriggered = 'home';
        break;

      // Menu navigation (nav computer)
      case 'ArrowUp':
        keyTriggered = 'up';
        break;
      case 'ArrowDown':
        keyTriggered = 'down';
        break;
      case 'ArrowLeft':
        keyTriggered = 'left';
        break;
      case 'ArrowRight':
        keyTriggered = 'right';
        break;
      case 'Enter':
      case 'NumpadEnter':
        keyTriggered = 'enter';
        break;
      case 'Escape':
        keyTriggered = 'escape';
        break;
    }
    // Z (by the letter it types, like Y): hail the targeted ship
    if (!keyTriggered && (e.key || '').toLowerCase() === 'z') keyTriggered = 'z';

    if (e.repeat && keyTriggered && !['up', 'down'].includes(keyTriggered)) return;

    if (keyTriggered && e.target && e.target.tagName === 'INPUT') return;
    if (keyTriggered && this.listeners[keyTriggered]) {
      this.listeners[keyTriggered].forEach(cb => cb());
    }
  }

  handleKeyUp(e) {
    if (this.walkMode) {
      if (this.evaMode) this.evaKey(e, false);
      else this.walkKey(e, false);
      return;
    }
    switch (e.code) {
      case 'KeyW':
        this.keys.throttleUp = false;
        break;
      case 'KeyS':
        this.keys.throttleDown = false;
        break;
      case 'KeyA':
        this.keys.rollLeft = false;
        break;
      case 'KeyD':
        this.keys.rollRight = false;
        break;
      case 'KeyQ':
        this.keys.strafeLeft = false;
        break;
      case 'KeyE':
        this.keys.strafeRight = false;
        break;
      case 'Space':
        this.keys.shoot = false;
        this.keys.lift = false;
        break;
      case 'KeyB':
        this.keys.tractorBeam = false;
        break;
    }
    this.holdBoost(e, false);
  }

  handleMouseMove(e) {
    if (!this.pointerLocked) return;

    if (this.walkMode) {
      this.look.x += e.movementX;
      this.look.y += e.movementY;
      return;
    }
    // Track delta movement directly
    this.mouseDelta.x += e.movementX;
    this.mouseDelta.y += e.movementY;
  }

  handleMouseDown(e) {
    if (!this.pointerLocked) return;
    if (this.walkMode) {
      if (e.button === 0 && this.listeners.use) this.listeners.use.forEach((cb) => cb());
      return;
    }

    if (e.button === 0) {
      this.keys.shoot = true; // Left click shoots
    } else if (e.button === 1) {
      e.preventDefault();
      this.keys.freeLook = true; // Middle button: look around
    } else if (e.button === 2 && this.listeners.rmb) {
      this.listeners.rmb.forEach((cb) => cb()); // Right button: missile
    }
  }

  handleMouseUp(e) {
    if (e.button === 0) {
      this.keys.shoot = false;
    } else if (e.button === 1) {
      this.keys.freeLook = false;
    }
  }

  handleWheel(e) {
    if (!this.pointerLocked || this.walkMode) return;
    this.zoomDelta += e.deltaY;
  }

  handleContextMenu(e) {
    e.preventDefault(); // Stop right-click menu popping up
  }

  // Clear deltas at end of frame
  clearDeltas() {
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    this.zoomDelta = 0;
    this.look.x = 0;
    this.look.y = 0;
  }
}

export const controls = new Controls();
