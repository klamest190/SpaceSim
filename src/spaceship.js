import * as THREE from 'three';
import { controls } from './controls';
import { spaceAudio } from './audio';
import { atmosphereTop } from './solarSystem';
import { difficultyOf } from './difficulty';
import { ShipModel, GUN_MUZZLES } from './shipModel';
import { interceptPoint, BOLT_COLORS } from './combat';
import { emptyCargo, STARTING_DEBT, SUBSYSTEMS } from './world';
import { sfx } from './sfx';
import { approachStation, corridorVelocity, DOCK_SPEED } from './docking';

const STANDOFF_GLIDE_SPEED = 2.5; // units/s the pilot closes or opens the gap to a held station with W / S
const DEPARTURE_SPEED = 10.0;  // units/s outward push when the autopilot lets go of a station
const DEPARTURE_TIME = 2.0;   // seconds of push before gravity and the stabilizer take over again
const HOLD_RELEASE_MOUSE = 10; // pixels of mouse movement in one frame that count as steering away from a hold
const BOLT_SPEED = 300;
const GUN_RANGE = 420;
const AIM_ASSIST = THREE.MathUtils.degToRad(2.6); // the guns gimbal this far onto the lead point
const SHIELD_DELAY = 3.0;      // seconds after a hit before shields recharge
const STICK_RESPONSE = 13;     // how quickly the nose follows the mouse
const STICK_LIMIT = 0.5;       // radians of steering the mouse can queue up
const BOOST_DRAIN = 12.5 / 3; // a full tank burns for 24 seconds
const BOOST_RECHARGE = 13;
// Normal top speed and thrust in open space, times the engine tier's base values (doubled on 2026-11-28)
const SPACE_SPEED = 2;
// Afterburner top speed, times the normal one: halved with the doubled normal speed, so the afterburner itself
// is as fast as before
const BOOST_SPEED = 3.75;

// The thrusters, as shares of the main engine's push. The stabilizer flies with these too: it can only correct a
// drift as fast as the thrusters on that axis allow, so the ship slides through hard turns and has weight.
const RETRO_SHARE = 0.6;   // braking and reverse: the nose thrusters
const RCS_SHARE = 0.5;     // sideways and up / down: the manoeuvring jets
const BOOST_THRUST = 4;    // the afterburner pushes this many times harder than the main engine
// In the realistic mode the ship's speed is multiplied by the cruise drive (a fifth of the height per second): the
// full afterburner on top of that was a leap of most of the way to the next body within a second. There it builds up
// gently to a bit less than twice the cruising speed.
const REAL_BOOST_SPEED = 1.8;
const REAL_BOOST_THRUST = 0.6;
// Free fall with true gravity: the afterburner nearly doubles the main engine's push (about 9 g, as much as a pilot
// lying back in the seat can take)
const ORBIT_BOOST = 1.8;
const ROLL_RATE = 1.8;     // radians per second
const ROLL_ACCEL = 7;      // radians per second², what the roll jets can do
const LIMITER_MARGIN = 1.05; // with the stabilizer off the speed limiter only brakes above this share of the limit
const RCS_PUFF_EVERY = 0.07; // seconds between puffs of one thruster group
// Turning in the realistic mode: the nose has a turning speed of its own, which only the jets change.
const TURN_ACCEL = 9;        // rad/s²: stabilizer on, the computer starts and stops a turn with this
const SPIN_ACCEL = 2.2;      // rad/s²: stabilizer off, what the jets give the pilot; nothing stops the turn by itself
const SPIN_GAIN = 1.4;       // rad/s of turn a radian of queued-up steering is worth
const DOCK_THRUST = 0.2;       // precision mode with the stabilizer off: the engines on a fine setting

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _e = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();

// Stations differ in size, so the distances around them follow: waiting point, docking range, closest approach
export const stationHoldStandoff = (st) => st.size + 24;
export const stationDockRange = (st) => st.size + 13;
const stationMinStandoff = (st) => st.size + 8;
const stationClearance = (st) => st.size + 7;
const departureRange = (st) => st.size + 26;

// Where the pilot's mouse settings live; the pause menu writes them
export const pilotSettings = { sensitivity: 1, invertY: false };

// Radius of a body's gravity field, its sphere of influence (also the range in which it is the stabilizer's
// reference frame). Inside it the body alone steers a free-falling ship: patched conics, as real flight planning does.
export const GRAVITY_REACH = 5.0;
export function gravityRadius(p) {
  return p.radius * (p.name === 'Sun' ? 1.8 : GRAVITY_REACH);
}

// Gravitational parameter (GM) of a body in game units: surface pull times radius squared
export function gravityMu(p) {
  return p.data.gravity * p.radius * p.radius;
}

// Speed of a circular orbit at distance r from the body's centre
export function circularSpeed(p, r) {
  return Math.sqrt(gravityMu(p) / r);
}

// The autopilot parks this far from a planet's centre: the planet fills much of the view, the atmosphere is a short flight away
export function planetHoldDistance(p) {
  return p.radius * 1.7 + 2.0;
}

// Closer than this to an object, flying there would get you nowhere: you have already arrived
export function arrivalRadius(obj) {
  if (obj.kind === 'station') return stationHoldStandoff(obj) + 1;
  const radius = obj.mesh ? obj.mesh.scale.x : 1;
  return obj.group ? Math.max(radius + 12, planetHoldDistance(obj) + 2) : radius + 12;
}

export class Spaceship {
  constructor(scene, renderer = null) {
    this.renderer = renderer;
    this.scene = scene;
    this.game = null; // set by the game right after construction
    this.isPlayer = true;
    this.faction = 'player';
    this.name = 'SOL 4471';
    this.radius = 1.8;

    // Warp state flag for cinematic autopilot bypass
    this.isWarping = false;
    
    // Destroyed state flag
    this.isDestroyed = false;
    
    // Campaign State & Upgrades
    this.credits = 1000;
    this.debt = STARTING_DEBT;
    this.cargo = emptyCargo();
    this.missionCargoWeight = 0;

    this.upgrades = {
      engine: 1,  // Max Speed, Acceleration & Turn Rate
      shield: 1,  // Max Shield & Shield Recharge Rate
      weapon: 1,  // Damage, Cooldown & Weapon Energy Cost
      cargo: 1,   // Max Cargo Capacity
      armor: 1,   // Max Hull, resistance of the subsystems
      sensor: 1   // Radar range, lock speed
    };

    // Shield quadrants (read and written as one total through the shield property), hull and subsystems
    this.shields = { f: 0, b: 0, l: 0, r: 0 };
    this.shieldDelay = 0;
    this.hull = 100;
    this.systems = { engine: 1, weapons: 1, sensors: 1, warp: 1 };
    this.fuel = 100;
    this.maxFuel = 100;
    this.missiles = 2;
    this.maxMissiles = 6;
    this.flares = 4;
    this.maxFlares = 10;
    this.boost = 100;
    this.boosting = false;
    this.lockProgress = 0;
    this.lockTick = 0;
    this.locked = false;
    this.incomingMissiles = 0;
    this.missileAlarm = 0;
    this.shake = 0;
    this.lastHullHit = 0;
    this.dockedAt = null;
    this.stick = { x: 0, y: 0 };
    
    // Physical state
    this.position = new THREE.Vector3(0, 0, 80); // Start near Earth (Z=80)
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)); // Face Sun
    
    // Rotational velocities
    this.rotationSpeed = {
      pitch: 0,
      yaw: 0,
      roll: 0
    };
    
    this.mouseSensitivity = 0.0018; 
    this.throttle = 0;            // Throttle: 0.0 to 1.0
    this.flightAssist = true;
    this.cameraMode = 'cockpit';   // 'cockpit' or 'chase'
    
    // Scroll Zoom parameters
    this.cameraDistance = 6.0;
    this.minCameraDistance = 3.5;
    this.maxCameraDistance = 30.0;
    
    // Head Look angles
    this.headLook = {
      yaw: 0,
      pitch: 0
    };
    
    // Autopilot Cruise
    this.autopilotActive = false;
    this.autopilotCruiseSpeed = 12000; // units/s
    // Parked at the destination: stationHold rides along with a station, planetHold is the offset from a planet
    this.stationHold = null;
    this.planetHold = null;
    this.orbitBody = null;
    this.holdTarget = null;
    this.holdStandoff = null;

    // Docking State
    this.isDocked = false;
    
    // Weapons State
    this.weaponEnergy = 100;
    this.fireCooldown = 0;
    
    // Targets
    this.targetObject = null;
    
    // Local reference frame (orbital velocity of the nearby planet) and station departure push
    this.frameVelocity = new THREE.Vector3();
    this.departureVelocity = new THREE.Vector3();
    this.departureTime = 0;

    // Gravity physics status
    this.gravityFieldActive = false;
    this.atmosphereContact = 0; // seconds left on the warning after touching an atmosphere floor
    this.gravityPullDir = new THREE.Vector3();
    this.gravityAccel = new THREE.Vector3(); // this frame's pull, felt by nobody aboard: free fall

    // Parking orbit around a planet (autopilot hold): axis and angular rate of the circle
    this.orbitAxis = new THREE.Vector3(0, 1, 0);
    this.orbitRate = 0;

    // What the thrusters did this frame, per ship axis as a share of what they can (x right, y up, z forward),
    // and how hard the rotation jets worked; drives the puffs
    this.thrustUse = new THREE.Vector3();
    this.rotJets = 0;
    this.lastTurn = { yaw: 0, pitch: 0 };
    // The realistic mode: turning speeds (rad/s, about up and right), kept from frame to frame; flying low
    // (lowFlight.js) moves the ship itself (airMode), and with the stabilizer off the air turns its nose too (airflow)
    this.spin = { yaw: 0, pitch: 0 };
    this.airMode = false;
    this.airflow = null;
    this.airUse = new THREE.Vector3();
    this.massK = 1;              // how much harder the engines push it as the tank empties (shipMass.js)
    this.feel = null;            // the pilot under acceleration (pilotFeel.js)
    this.rcsTimers = { x: 0, y: 0, z: 0, rot: 0 };
    this.limiterActive = false;
    // Near a station: the one the stabilizer flies relative to, and precision mode (set by docking.js)
    this.frameStation = null;
    this.dockingMode = false;
    // The realistic mode's true gravity (realSim.js): falling freely, the engines push only while held, at this share
    // of their power (0 = off), and the true velocity over the body below (ship units/s) for the speed readouts
    this.orbitalThrust = 0;
    this.orbitVelocity = null;
    // Next to a real spacecraft (realCraft.js): the velocity the stabilizer holds instead (its velocity relative to
    // the ship's falling world), and the top speed in precision mode before its docking port
    this.frameOverride = null;
    this.dockSpeed = 0;

    // Apply stats from current upgrades
    this.applyUpgrades();

    // Start with full shield and hull
    this.shield = this.maxShield;
    this.hull = this.maxHull;
    
    // Ship model setup
    this.mesh = this.createSpaceshipMesh();
    this.scene.add(this.mesh);
    
    // Thrusters particles
    this.particles = [];
    this.particleGroup = new THREE.Group();
    this.scene.add(this.particleGroup);
    
    // Flash HUD triggers
    this.shootFlashActive = false;
    this.shootFlashTimer = 0;
    
    this.lastThrottle = 0;
    this.lastAutopilotState = false;
  }

  // Set spaceship stats based on upgrade tier levels
  applyUpgrades() {
    // 1. Engine
    const engineTier = this.upgrades.engine;
    if (engineTier === 1) {
      this.maxSpeed = 32;
      this.acceleration = 36;
      this.turnRate = 1.5;
    } else if (engineTier === 2) {
      this.maxSpeed = 40;
      this.acceleration = 48;
      this.turnRate = 1.8;
    } else if (engineTier === 3) {
      this.maxSpeed = 50;
      this.acceleration = 62;
      this.turnRate = 2.1;
    } else {
      this.maxSpeed = 62;
      this.acceleration = 80;
      this.turnRate = 2.5;
    }

    this.maxSpeed *= SPACE_SPEED;
    this.acceleration *= SPACE_SPEED;

    // 2. Shield
    const shieldTier = this.upgrades.shield;
    if (shieldTier === 1) {
      this.maxShield = 100;
      this.shieldRecharge = 5; // units/s
    } else if (shieldTier === 2) {
      this.maxShield = 150;
      this.shieldRecharge = 7.5;
    } else if (shieldTier === 3) {
      this.maxShield = 220;
      this.shieldRecharge = 11;
    } else {
      this.maxShield = 320;
      this.shieldRecharge = 16;
    }

    // 3. Weapon (Fire cooldown rate, energy cost)
    const weaponTier = this.upgrades.weapon;
    if (weaponTier === 1) {
      this.fireRate = 0.18;
      this.laserEnergyCost = 10;
      this.laserDamage = 6;
    } else if (weaponTier === 2) {
      this.fireRate = 0.15;
      this.laserEnergyCost = 8.5;
      this.laserDamage = 7.5;
    } else if (weaponTier === 3) {
      this.fireRate = 0.12;
      this.laserEnergyCost = 7;
      this.laserDamage = 9;
    } else {
      this.fireRate = 0.09; // rapid fire!
      this.laserEnergyCost = 5.5;
      this.laserDamage = 11;
    }

    // 4. Cargo
    const cargoTier = this.upgrades.cargo;
    if (cargoTier === 1) {
      this.maxCargo = 20;
    } else if (cargoTier === 2) {
      this.maxCargo = 40;
    } else if (cargoTier === 3) {
      this.maxCargo = 70;
    } else {
      this.maxCargo = 120;
    }

    // 5. Armor and sensors
    this.maxHull = [100, 150, 215, 300][this.upgrades.armor - 1];
    this.hull = Math.min(this.hull, this.maxHull);
    this.sensorRange = [2200, 3000, 4000, 5500][this.upgrades.sensor - 1];
    this.lockTime = [1.9, 1.55, 1.25, 0.95][this.upgrades.sensor - 1];

    // The pilot's flying skill: a practised hand gets more out of the same engine
    const story = this.game && this.game.story;
    if (story) {
      const k = story.flightMult();
      this.maxSpeed *= k;
      this.acceleration *= k;
      this.turnRate *= k;
    }

    // Clamp shield to new max
    if (this.shield > this.maxShield) this.shield = this.maxShield;
  }

  get shield() {
    const s = this.shields;
    return s.f + s.b + s.l + s.r;
  }

  set shield(value) {
    const s = this.shields;
    const q = Math.max(0, value) / 4;
    const before = this.shield;
    if (value < before && before > 0) {
      // Taken off all sides in proportion
      const k = Math.max(0, value) / before;
      s.f *= k; s.b *= k; s.l *= k; s.r *= k;
    } else {
      s.f = s.b = s.l = s.r = q;
    }
  }

  // Common entity interface, shared with AI ships: the combat code doesn't care who is who
  get pos() { return this.position; }
  get vel() { return this.velocity; }
  get alive() { return !this.isDestroyed && !this.isDocked && !this.isWarping; }

  // Down in a planet's atmosphere (see surface.js): the guns and the autopilot stay safed
  get inAtmosphere() { return !!(this.game && this.game.surface && this.game.surface.active); }

  getCurrentCargoWeight() {
    return Object.values(this.cargo).reduce((a, b) => a + b, 0) + this.missionCargoWeight;
  }

  // 0 for a stock ship, 1 for a fully upgraded one: the world's dangers scale with this
  powerLevel() {
    const u = this.upgrades;
    return (u.engine + u.shield + u.weapon + u.armor - 4) / 12;
  }

  // Top speed with a damaged engine and any afterburner
  speedLimit() {
    const ps = this.game && this.game.shipSystems;
    const limit = this.maxSpeed * (0.45 + 0.55 * this.systems.engine) * (this.speedScale || 1) * (ps ? ps.speedMult() : 1);
    return this.dockingMode ? Math.min(limit, this.dockSpeed || DOCK_SPEED) : limit;
  }

  // Share of reactor power in a system (shipSystems.js): 0.5 starved, 1 even split, 1.5 full
  powerMult(k) {
    const ps = this.game && this.game.shipSystems;
    return ps ? ps.mult(k) : 1;
  }

  // A hit, from whoever. Shields first, on the side that was struck; what gets through hits the hull and maybe a subsystem.
  applyHit(damage, point, attacker, boltVel, kind) {
    if (!this.alive) return;
    const { fx, hud } = this.game;
    damage *= difficultyOf(this.game).damageTaken;
    const local = point.clone().sub(this.position).applyQuaternion(this.quaternion.clone().invert());
    const absX = Math.abs(local.x), absZ = Math.abs(local.z);
    const quad = absZ >= absX ? (local.z < 0 ? 'f' : 'b') : (local.x < 0 ? 'l' : 'r');
    const pan = THREE.MathUtils.clamp(local.x / Math.max(local.length(), 0.01), -0.8, 0.8);

    let rest = damage;
    const absorbed = Math.min(this.shields[quad], rest);
    this.shields[quad] -= absorbed;
    rest -= absorbed;
    this.shieldDelay = SHIELD_DELAY;
    hud.damageFrom(local, rest > 0);

    if (absorbed > 0) {
      fx.shieldFlash(this, this.radius * 1.6, point, 0x70c0ff);
      this.shake = Math.max(this.shake, 0.18);
      sfx.shieldHit(pan);
    }
    if (rest > 0) {
      this.hull -= rest;
      this.lastHullHit = performance.now();
      fx.hullHit(point, this.velocity);
      this.shake = Math.max(this.shake, Math.min(1, 0.4 + rest * 0.03));
      sfx.hullHit(pan);
      this.damageSystems(rest);
      if (this.game.shipSystems) this.game.shipSystems.onHullHit(local, rest);
    }
    if (kind === 'missile') this.shake = 1;
    if (this.hull <= 0) this.game.triggerShipExplosion(attacker && attacker.name ? attacker.name : 'Feindfeuer');
  }

  damageSystems(amount) {
    const resist = 1.15 - this.upgrades.armor * 0.15;
    if (Math.random() > Math.min(0.7, amount * 0.03) * resist) return;
    const keys = Object.keys(this.systems);
    const key = keys[Math.floor(Math.random() * keys.length)];
    const before = this.systems[key];
    this.systems[key] = Math.max(0, before - (0.12 + Math.random() * 0.22));
    if (before >= 0.35 && this.systems[key] < 0.35) this.game.hud.toast(`${SUBSYSTEMS[key]} schwer beschädigt!`, 'bad');
  }

  // Everything in working order again
  fullRepair() {
    if (this.game && this.game.shipSystems) this.game.shipSystems.clearAll();
    this.hull = this.maxHull;
    Object.keys(this.systems).forEach((k) => { this.systems[k] = 1; });
    this.shield = this.maxShield;
  }

  createSpaceshipMesh() {
    this.model = new ShipModel(this.renderer);
    // Where the manoeuvring jets sit: just inside the hull's bounding box, at nose and tail
    const box = new THREE.Box3().setFromObject(this.model.group);
    this.jetBox = box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.8, -0.35, -1.6), new THREE.Vector3(0.8, 0.35, 1.3)) : box;
    return this.model.group;
  }

  update(delta, solarSystem) {
    if (delta <= 0) return;
    if (delta > 0.1) delta = 0.1;
    this.lastDelta = delta;

    // 0. If destroyed, freeze physics and sounds
    if (this.isDestroyed) {
      this.velocity.set(0, 0, 0);
      this.rotationSpeed.pitch = 0;
      this.rotationSpeed.yaw = 0;
      this.rotationSpeed.roll = 0;
      this.throttle = 0.0;
      // Stop engine sounds
      spaceAudio.setThrottle(0);
      this.lastThrottle = 0;
      return;
    }

    // 1. If docked, freeze physics entirely and ride along with the station
    if (this.isDocked) {
      this.velocity.set(0, 0, 0);
      this.rotationSpeed.pitch = 0;
      this.rotationSpeed.yaw = 0;
      this.rotationSpeed.roll = 0;
      if (this.dockedAt) {
        this.position.copy(this.stationDockPoint(this.dockedAt, stationHoldStandoff(this.dockedAt), solarSystem));
        this.mesh.position.copy(this.position);
      }
      this.updateWeapons(delta);
      return;
    }

    // 2. Shield recharge: each quadrant fills on its own, after a short pause since the last hit
    if (this.shieldDelay > 0) {
      this.shieldDelay -= delta;
    } else {
      const quarter = this.maxShield / 4;
      const fill = (delta * this.shieldRecharge * this.powerMult('s')) / 4;
      Object.keys(this.shields).forEach((q) => { this.shields[q] = Math.min(quarter, this.shields[q] + fill); });
    }
    this.shake = Math.max(0, this.shake - delta * 2.2);
    this.updateBoost(delta);
    this.updateLock(delta);
    this.updateMissileAlarm(delta);

    // 3. Update weapons
    this.updateWeapons(delta);

    // 4. Handle zoom camera
    this.handleScrollZoom();

    // 5. Update steering/autopilot
    this.solarSystem = solarSystem;
    this.updateReferenceFrame(solarSystem);
    if (this.departureTime > 0) this.departureTime = Math.max(0, this.departureTime - delta);

    // Manual throttle while parked or close to a station: the pilot takes over, the autopilot lets go safely.
    // Parked at a station, W / S instead glide the ship in and out, so docking stays a deliberate pilot move;
    // backing out past the waiting point with S lets go, so the hold is never a trap.
    const throttleInput = controls.keys.throttleUp || controls.keys.throttleDown;
    if (this.autopilotActive && throttleInput && this.holdTarget === this.targetObject) {
      const station = this.targetObject;
      if (this.stationHold && controls.keys.throttleDown && this.holdStandoff >= stationHoldStandoff(station)) {
        this.toggleAutopilot();
      } else if (this.stationHold) {
        const glide = (controls.keys.throttleDown ? 1 : -1) * STANDOFF_GLIDE_SPEED * delta;
        this.holdStandoff = THREE.MathUtils.clamp(this.holdStandoff + glide, stationMinStandoff(station), stationHoldStandoff(station));
      } else if (this.planetHold || this.isStationApproach()) {
        this.toggleAutopilot();
      }
    }

    // Steering with the mouse means the pilot wants the stick back: any hold lets go
    const steering = Math.abs(controls.mouseDelta.x) + Math.abs(controls.mouseDelta.y) > HOLD_RELEASE_MOUSE;
    if (this.autopilotActive && steering && !controls.keys.freeLook && this.isHolding()) {
      this.toggleAutopilot();
    }

    if (!this.autopilotActive) {
      this.clearHold();
    }
    if (this.isWarping) {
      // Warp handles steering and physics manually
    } else if (this.autopilotActive) {
      this.handleAutopilot(delta, solarSystem);
    } else {
      this.handleControls(delta);
    }

    // 6. Apply gravity slingshot pulls
    if (solarSystem) {
      this.applyGravityPull(delta, solarSystem);
    }

    // 7. Apply translation and particles
    this.applyPhysics(delta);
    this.emitRcs(delta);
    this.emitParticles();
    this.updateParticles(delta);
    this.updateSound();
  }

  updateWeapons(delta) {
    if (this.fireCooldown > 0) {
      this.fireCooldown -= delta;
    }
    
    this.weaponEnergy = Math.min(100, this.weaponEnergy + delta * 22 * (0.4 + 0.6 * this.systems.weapons) * this.powerMult('w'));

    // Cannot shoot if docked, warping, or destroyed
    // In precision mode near a station Space works the up thrusters: the guns stay safed
    if (controls.keys.shoot && !this.dockingMode && this.fireCooldown <= 0 && this.weaponEnergy >= this.laserEnergyCost && !this.autopilotActive && !this.isDocked && !this.isWarping && !this.isDestroyed) {
      if (this.inAtmosphere) this.weaponsSafed();
      else if (this.game.heat.overheated) this.weaponsHot();
      else this.fireLasers();
    }

    if (this.shootFlashActive) {
      this.shootFlashTimer -= delta;
      if (this.shootFlashTimer <= 0) {
        this.shootFlashActive = false;
        document.getElementById('laser-flash-l').style.opacity = 0;
        document.getElementById('laser-flash-r').style.opacity = 0;
      }
    }
  }

  weaponsSafed() {
    const now = performance.now();
    if (now - (this.lastSafedNote || 0) < 2500) return;
    this.lastSafedNote = now;
    sfx.denied();
    this.game.hud.toast('Waffen gesichert: kein Feuer in der Atmosphäre', 'warn');
  }

  weaponsHot() {
    const now = performance.now();
    if (now - (this.lastSafedNote || 0) < 2500) return;
    this.lastSafedNote = now;
    sfx.denied();
    this.game.hud.toast('Laser überhitzt: abkühlen lassen oder L für Notkühlung', 'warn');
  }

  fireLasers() {
    this.fireCooldown = this.fireRate / (0.4 + 0.6 * this.systems.weapons); // scales with upgrades, slows when damaged
    this.weaponEnergy -= this.laserEnergyCost;
    this.game.heat.laserFired(this.laserEnergyCost);
    spaceAudio.playLaserFire();

    this.shootFlashActive = true;
    this.shootFlashTimer = 0.06;
    document.getElementById('laser-flash-l').style.opacity = 0.95;
    document.getElementById('laser-flash-r').style.opacity = 0.95;

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    // Guns converge on the lead point when it is close enough to the crosshair, otherwise far ahead
    const lead = this.leadPoint();
    const assisted = lead && forward.angleTo(lead.clone().sub(this.position)) < AIM_ASSIST;
    const aim = assisted ? lead : this.position.clone().addScaledVector(forward, GUN_RANGE * 0.6);
    GUN_MUZZLES.forEach((m) => {
      const pos = m.clone().applyQuaternion(this.quaternion).add(this.position);
      const dir = aim.clone().sub(pos).normalize();
      this.game.combat.fireBolt(this, pos, dir, { speed: BOLT_SPEED, damage: this.laserDamage, life: GUN_RANGE / BOLT_SPEED, color: BOLT_COLORS.player, width: 0.06, length: 5 });
    });
  }

  // Where to shoot to hit the current target, for the gunsight's lead pip; null without a ship targeted
  leadPoint() {
    const t = this.targetObject;
    if (!t || t.kind !== 'npc' || !t.alive) return null;
    const rel = new THREE.Vector3().subVectors(t.vel, this.velocity);
    return interceptPoint(this.position, t.pos, rel, BOLT_SPEED, new THREE.Vector3());
  }

  updateBoost(delta) {
    const wants = controls.keys.boost && !this.dockingMode && !this.autopilotActive && !this.isWarping && this.boost > 1;
    this.boosting = wants && (this.boost > 12 || this.boosting);
    if (this.boosting) this.boost = Math.max(0, this.boost - BOOST_DRAIN * delta);
    else this.boost = Math.min(100, this.boost + BOOST_RECHARGE * delta * this.powerMult('a'));
  }

  // Keep the target inside the seeker's cone and the missile locks on
  updateLock(delta) {
    const t = this.targetObject;
    let tracking = false;
    if (t && t.kind === 'npc' && t.alive && this.hasMissile() && !this.autopilotActive && !this.inAtmosphere) {
      const to = t.pos.clone().sub(this.position);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
      tracking = to.length() < this.sensorRange * 0.45 && forward.angleTo(to) < 0.45;
    }
    if (tracking) {
      const before = this.lockProgress;
      this.lockProgress = Math.min(1, this.lockProgress + (delta / this.lockTime) * (0.4 + 0.6 * this.systems.sensors));
      this.lockTick -= delta;
      if (this.lockProgress < 1 && this.lockTick <= 0) {
        this.lockTick = 0.28 - this.lockProgress * 0.2;
        sfx.lockTick();
      }
      if (before < 1 && this.lockProgress >= 1) {
        this.locked = true;
        sfx.lockOn();
      }
    } else {
      if (this.locked) sfx.lockLost();
      this.locked = false;
      this.lockProgress = Math.max(0, this.lockProgress - delta * 1.5);
    }
  }

  updateMissileAlarm(delta) {
    if (this.incomingMissiles > 0) {
      this.missileAlarm -= delta;
      if (this.missileAlarm <= 0) {
        this.missileAlarm = 0.55;
        sfx.missileAlarmTick();
      }
    } else {
      this.missileAlarm = 0;
    }
  }

  // A missile on the rack? On the easy setting there always is
  hasMissile() {
    return this.missiles > 0 || !!(this.game && difficultyOf(this.game).infiniteMissiles);
  }

  // Right mouse button (or V): a missile drops off the next wing pylon. Locked on, it goes for the target;
  // without a lock its seeker picks up whatever hostile is ahead once the motor lights.
  launchMissile() {
    if (this.inAtmosphere) return this.weaponsSafed();
    const now = performance.now();
    if (!this.hasMissile() || this.autopilotActive || this.isWarping || !this.alive || now - (this.lastLaunch || 0) < 450) {
      sfx.denied();
      return;
    }
    this.lastLaunch = now;
    if (!difficultyOf(this.game).infiniteMissiles) this.missiles--;
    this.pylon = this.pylon === 1 ? -1 : 1;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(this.quaternion);
    const side = new THREE.Vector3(this.pylon, 0, 0).applyQuaternion(this.quaternion);
    const from = this.position.clone().addScaledVector(side, 0.95).addScaledVector(down, 0.45).addScaledVector(forward, 0.1);
    const eject = down.clone().multiplyScalar(0.9).addScaledVector(side, 0.25).normalize();
    const target = this.locked ? this.targetObject : null;
    const missile = this.game.combat.fireMissile(this, from, forward, target, { damage: 75, profile: 'player', eject });
    this.game.missileCam.follow(missile);
    sfx.missileRelease(this.pylon * 0.5);
    this.lockProgress = 0;
    this.locked = false;
    this.shake = Math.max(this.shake, 0.12);
  }

  dropFlare() {
    if (this.inAtmosphere) return this.weaponsSafed();
    if (this.flares <= 0 || !this.alive) {
      sfx.denied();
      return;
    }
    this.flares--;
    this.game.combat.dropFlare(this);
  }

  handleScrollZoom() {
    if (controls.zoomDelta === 0) return;

    if (this.cameraMode === 'cockpit') {
      if (controls.zoomDelta > 0) {
        this.cameraMode = 'chase';
        this.cameraDistance = this.minCameraDistance;
      }
    } else if (this.cameraMode === 'chase') {
      const zoomStep = controls.zoomDelta * 0.008;
      this.cameraDistance += zoomStep;

      if (this.cameraDistance < this.minCameraDistance) {
        this.cameraMode = 'cockpit';
        this.cameraDistance = this.minCameraDistance;
      } else if (this.cameraDistance > this.maxCameraDistance) {
        this.cameraDistance = this.maxCameraDistance;
      }
    }
  }

  toggleAutopilot() {
    if (this.isDocked || this.isWarping || this.isDestroyed) return;
    if (this.inAtmosphere) {
      spaceAudio.playAutopilotAlert(false);
      this.game.hud.toast('Autopilot nur im Orbit: steig aus der Atmosphäre', 'warn');
      return;
    }
    if (!this.autopilotActive && !this.targetObject) {
      spaceAudio.playAutopilotAlert(false);
      return;
    }
    const wasStationApproach = this.autopilotActive && this.isStationApproach();
    const wasStationHold = this.autopilotActive && !!this.stationHold;
    const wasPlanetHold = this.autopilotActive && !!this.planetHold;
    this.autopilotActive = !this.autopilotActive;
    this.clearHold();
    // Let go at the waiting point: the ship stays there in the corridor, at rest relative to it, to dock by hand
    if (wasStationHold) {
      corridorVelocity(this.targetObject, this.solarSystem, this.position, this.velocity);
      this.throttle = 0;
    } else if (wasStationApproach) this.departFromStation();
    // Leaving a parking orbit: the ship keeps its orbital speed. With the stabilizer off it stays in orbit;
    // with it on the thrusters bring it to rest relative to the planet.
    if (wasPlanetHold) this.throttle = 0;
    spaceAudio.playAutopilotAlert(this.autopilotActive);
  }

  isHolding() {
    return !!(this.stationHold || this.planetHold);
  }

  clearHold() {
    this.stationHold = null;
    this.planetHold = null;
    this.holdTarget = null;
    this.holdStandoff = null;
    this.lastDockPoint = null; // stale samples would turn into a huge dock-point velocity
  }

  isStationApproach() {
    if (!this.targetObject || this.targetObject.kind !== 'station') return false;
    return !!this.stationHold || this.position.distanceTo(this.targetObject.mesh.position) < departureRange(this.targetObject);
  }

  // Unit vector from the station's planet out through the station: the safe side to wait on
  stationOutward(station, solarSystem = this.solarSystem) {
    const planet = solarSystem.planets[station.planetIndex];
    return station.mesh.position.clone().sub(planet.group.position).normalize();
  }

  // Docking point sits on the far side of the station from its planet, so it can never swing into the planet
  stationDockPoint(station, standoff = stationHoldStandoff(station), solarSystem = this.solarSystem) {
    return station.mesh.position.clone().add(this.stationOutward(station, solarSystem).multiplyScalar(standoff));
  }

  // Letting go of a station: keep moving with the planet and drift clear before gravity and the stabilizer take over
  departFromStation() {
    const out = this.position.clone().sub(this.solarSystem.planets[this.targetObject.planetIndex].group.position).normalize();
    this.departureVelocity.copy(out).multiplyScalar(DEPARTURE_SPEED);
    this.departureTime = DEPARTURE_TIME;
    // Moving with the station along its orbit, plus the push away from it
    this.velocity.copy(this.targetObject.velocity || this.frameVelocity).add(this.departureVelocity);
    this.throttle = 0;
  }

  // The planet whose gravity field we are in; the stabilizer holds speed relative to it, not to the Sun
  updateReferenceFrame(solarSystem) {
    this.frameVelocity.set(0, 0, 0);
    this.frameStation = null;
    if (this.frameOverride) {
      this.frameVelocity.copy(this.frameOverride);
      return;
    }
    if (!solarSystem) return;
    // Close to a station the stabilizer flies relative to it, turning with its orbit like the docking corridor
    const station = approachStation(this, solarSystem);
    if (station) {
      this.frameStation = station;
      corridorVelocity(station, solarSystem, this.position, this.frameVelocity);
      return;
    }
    let best = Infinity;
    solarSystem.planets.forEach(p => {
      const dist = this.position.distanceTo(p.group.position);
      if (p.velocity && dist < gravityRadius(p) && dist < best) {
        best = dist;
        this.frameVelocity.copy(p.velocity);
      }
    });
    // Beside a comet the stabilizer rides along with it
    if (best === Infinity) {
      const comet = solarSystem.cometNear(this.position);
      if (comet) this.frameVelocity.copy(comet.velocity);
    }
  }

  handleAutopilot(delta, solarSystem) {
    // In a parking orbit a new target (or none) only changes what X jumps to: the orbit goes on until the pilot
    // leaves it
    if (this.isInParkingOrbit() && this.targetObject !== this.orbitBody) {
      this.flyParkingOrbit(this.orbitBody, delta);
      return;
    }

    if (!this.targetObject) {
      this.autopilotActive = false;
      spaceAudio.playAutopilotAlert(false);
      return;
    }

    // A new destination (T, R or the nav computer) starts a fresh approach
    if (this.holdTarget !== this.targetObject) {
      this.clearHold();
      this.holdTarget = this.targetObject;
    }

    // Stations orbit fast: close in on the waiting point outside docking range, then ride along with the station
    if (this.targetObject.kind === 'station') {
      if (this.holdStandoff === null) this.holdStandoff = stationHoldStandoff(this.targetObject);
      const dockPoint = this.stationDockPoint(this.targetObject, this.holdStandoff, solarSystem);
      const dockDist = dockPoint.distanceTo(this.position);
      // The dock point circles with the station; match its motion, then close the remaining gap
      const dockVelocity = new THREE.Vector3();
      if (this.lastDockPoint && this.lastDockStation === this.targetObject) {
        dockVelocity.subVectors(dockPoint, this.lastDockPoint).divideScalar(delta);
      } else if (this.targetObject.velocity) {
        dockVelocity.copy(this.targetObject.velocity);
      }
      this.lastDockPoint = dockPoint.clone();
      this.lastDockStation = this.targetObject;

      if (this.stationHold || dockDist <= 0.3) {
        // Holding station: flying in formation with it along its orbit
        this.stationHold = true;
        this.position.copy(dockPoint);
        this.alignTowards(this.stationOutward(this.targetObject, solarSystem).negate(), delta);
        this.velocity.copy(dockVelocity);
        this.throttle = 0;
        return;
      }

      const approachDir = this.avoidPlanets(dockPoint, solarSystem);
      if (dockDist < 3.0) {
        this.velocity.copy(dockVelocity).addScaledVector(approachDir, Math.min(6.0, 1.0 + dockDist * 4.0));
      } else {
        const approachSpeed = Math.min(this.autopilotCruiseSpeed, 4.0 + dockDist * 3.0);
        this.velocity.copy(approachDir).multiplyScalar(approachSpeed);
      }
      this.alignTowards(approachDir, delta);
      return;
    }

    // Planets and the Sun: brake in on the near side and swing into a circular parking orbit at a safe height
    if (solarSystem && solarSystem.planets.includes(this.targetObject)) {
      const planet = this.targetObject;
      const center = planet.group.position;
      if (this.planetHold) {
        this.flyParkingOrbit(planet, delta);
        return;
      }

      const outward = this.position.clone().sub(center);
      if (outward.lengthSq() < 1e-6) outward.set(0, 0, 1);
      const holdPoint = center.clone().add(outward.normalize().multiplyScalar(planetHoldDistance(planet)));
      const gap = holdPoint.distanceTo(this.position);
      if (gap <= 0.5) {
        this.enterParkingOrbit(planet, holdPoint.sub(center));
        this.flyParkingOrbit(planet, 0);
        return;
      }

      // Brake smoothly into the parking point; the planet's own orbital motion is matched on top
      const approachDir = this.avoidPlanets(holdPoint, solarSystem);
      this.alignTowards(approachDir, delta);
      this.velocity.copy(approachDir).multiplyScalar(Math.min(this.autopilotCruiseSpeed, 2.0 + gap * 3.0));
      if (planet.velocity) this.velocity.add(planet.velocity);
      return;
    }

    const targetPos = (this.targetObject.group ? this.targetObject.group.position : this.targetObject.mesh.position).clone();
    const targetDir = this.avoidPlanets(targetPos, solarSystem);
    const distance = targetPos.distanceTo(this.position);

    const targetScale = this.targetObject.mesh ? this.targetObject.mesh.scale.x : 1.0;
    const arrivalThreshold = targetScale + 6.0;

    // Freighters and asteroids: stop in front of them and hand back the stick at rest
    if (distance <= arrivalThreshold) {
      this.autopilotActive = false;
      this.clearHold();
      this.velocity.copy(this.frameVelocity);
      this.throttle = 0;
      spaceAudio.playAutopilotAlert(false);
      return;
    }

    this.alignTowards(targetDir, delta);

    const cruiseMaxSpeed = Math.min(this.autopilotCruiseSpeed, distance * 8.0);
    this.velocity.copy(targetDir.multiplyScalar(cruiseMaxSpeed));
  }

  // A circular orbit through `rel` (offset from the planet's centre), tipped as little as possible out of the
  // ecliptic so it runs prograde, west to east, like the planets themselves
  enterParkingOrbit(planet, rel) {
    this.planetHold = rel.clone();
    this.orbitBody = planet;
    const d = _e.copy(rel).normalize();
    const axis = this.orbitAxis.set(0, 1, 0).addScaledVector(d, -d.y);
    if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0).addScaledVector(d, -d.x);
    axis.normalize();
    this.orbitRate = Math.sqrt(gravityMu(planet) / rel.lengthSq() / rel.length());
  }

  // One step along the parking orbit: the true orbital velocity, the nose on the planet below
  flyParkingOrbit(planet, delta) {
    if (delta > 0) this.planetHold.applyAxisAngle(this.orbitAxis, this.orbitRate * delta);
    this.position.copy(planet.group.position).add(this.planetHold);
    this.velocity.crossVectors(this.orbitAxis, this.planetHold).multiplyScalar(this.orbitRate);
    if (planet.velocity) this.velocity.add(planet.velocity);
    this.alignTowards(_e.copy(this.planetHold).negate().normalize(), delta);
    this.throttle = 0;
  }

  isInParkingOrbit() {
    return !!(this.autopilotActive && this.planetHold && this.orbitBody);
  }

  // Seconds per lap of the current parking orbit
  orbitPeriod() {
    return this.planetHold && this.orbitRate > 0 ? (2 * Math.PI) / this.orbitRate : 0;
  }

  // Direction towards targetPos, detouring around any planet that blocks the straight line
  avoidPlanets(targetPos, solarSystem) {
    const toTarget = targetPos.clone().sub(this.position);
    const direct = toTarget.clone().normalize();
    if (!solarSystem) return direct;

    // Obstacles: every other planet, and a target station itself, so the approach swings around it to the waiting point
    const obstacles = solarSystem.planets
      .filter(p => p !== this.targetObject)
      .map(p => ({ center: p.group.position, safeRadius: atmosphereTop(p) + 1.8 }));
    if (this.targetObject && this.targetObject.kind === 'station') {
      obstacles.push({ center: this.targetObject.mesh.position, safeRadius: stationClearance(this.targetObject) });
    }

    const lenSq = toTarget.lengthSq();
    for (const { center, safeRadius } of obstacles) {
      const t =THREE.MathUtils.clamp(center.clone().sub(this.position).dot(toTarget) / lenSq, 0, 1);
      const closest = this.position.clone().add(toTarget.clone().multiplyScalar(t));
      const miss = closest.clone().sub(center);
      if (t > 0 && t < 1 && miss.length() < safeRadius) {
        // Push the waypoint out sideways; pick 'up' if the line runs straight through the centre
        if (miss.lengthSq() < 1e-6) miss.set(0, 1, 0).cross(direct);
        if (miss.lengthSq() < 1e-6) miss.set(1, 0, 0);
        const waypoint = center.clone().add(miss.normalize().multiplyScalar(safeRadius + 1.5));
        return waypoint.sub(this.position).normalize();
      }
    }
    return direct;
  }

  alignTowards(targetDir, delta) {
    const shipForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    if (shipForward.dot(targetDir) < 0.9999) {
      const qRotate = new THREE.Quaternion().setFromUnitVectors(shipForward, targetDir);
      const alignSpeed = 3.0;
      // qRotate turns in world space, so it applies after the current orientation
      this.quaternion.slerp(qRotate.multiply(this.quaternion), delta * alignSpeed);
      this.mesh.quaternion.copy(this.quaternion);
    }
  }

  handleControls(delta) {
    if (controls.keys.throttleUp) {
      this.throttle = Math.min(1.0, this.throttle + delta * 0.9);
    }
    if (controls.keys.throttleDown) {
      // Allow reverse flight down to -0.35
      this.throttle = Math.max(-0.35, this.throttle - delta * 0.9);
    }

    if (!controls.keys.freeLook) {
      // The mouse queues up steering, the ship works it off at the rate its thrusters allow, so the nose has
      // weight: quick flicks feel immediate, big sweeps take the time they take
      const sens = this.mouseSensitivity * pilotSettings.sensitivity;
      const stick = this.stick;
      stick.x = THREE.MathUtils.clamp(stick.x + controls.mouseDelta.x * sens, -STICK_LIMIT, STICK_LIMIT);
      stick.y = THREE.MathUtils.clamp(stick.y + controls.mouseDelta.y * sens * (pilotSettings.invertY ? -1 : 1), -STICK_LIMIT, STICK_LIMIT);
    }
    if (this.game && this.game.realMode) {
      this.turnNose(delta);
    } else if (!controls.keys.freeLook) {
      const { stick } = this;
      const rate = this.turnRate * (0.5 + 0.5 * this.systems.engine);
      const yaw = THREE.MathUtils.clamp(stick.x * STICK_RESPONSE, -rate, rate) * delta;
      const pitch = THREE.MathUtils.clamp(stick.y * STICK_RESPONSE, -rate, rate) * delta;
      stick.x -= yaw;
      stick.y -= pitch;
      this.rotationSpeed.yaw = -yaw;
      this.rotationSpeed.pitch = -pitch;
    } else {
      this.rotationSpeed.yaw = 0;
      this.rotationSpeed.pitch = 0;
    }

    if (controls.keys.freeLook) {
      this.headLook.yaw += controls.mouseDelta.x * 0.0035;
      this.headLook.pitch += controls.mouseDelta.y * 0.0035;
      
      this.headLook.yaw = Math.max(-2.0, Math.min(2.0, this.headLook.yaw));
      this.headLook.pitch = Math.max(-0.8, Math.min(0.8, this.headLook.pitch));
    }

    if (!controls.keys.freeLook) {
      this.headLook.yaw += (0 - this.headLook.yaw) * 12.0 * delta;
      this.headLook.pitch += (0 - this.headLook.pitch) * 12.0 * delta;
    }

    // Roll: the roll jets spin the ship up and down again at the rate they can, they don't snap
    let rollWant = controls.keys.rollLeft ? ROLL_RATE : controls.keys.rollRight ? -ROLL_RATE : 0;
    let rollAccel = ROLL_ACCEL;
    if (this.freeSpin()) {
      // Stabilizer off: the roll goes on when the key is let go (in the air it dies away)
      const damp = this.airflow ? Math.min(1, this.airflow.q / 3000) : 0;
      if (rollWant === 0) rollWant = this.rotationSpeed.roll * Math.exp(-delta * 2.5 * damp);
      rollAccel = SPIN_ACCEL * (1 + 2 * damp);
    }
    const rollStep = rollAccel * (0.5 + 0.5 * this.systems.engine) * delta;
    const rollErr = rollWant - this.rotationSpeed.roll;
    this.rotationSpeed.roll += THREE.MathUtils.clamp(rollErr, -rollStep, rollStep);

    // How hard the rotation jets worked: changes in turn rate, not the turn itself
    if (delta > 0) {
      const yawAcc = Math.abs(this.rotationSpeed.yaw / delta - this.lastTurn.yaw);
      const pitchAcc = Math.abs(this.rotationSpeed.pitch / delta - this.lastTurn.pitch);
      this.lastTurn.yaw = this.rotationSpeed.yaw / delta;
      this.lastTurn.pitch = this.rotationSpeed.pitch / delta;
      const rollUse = Math.abs(rollErr) > 0.05 ? 0.6 : 0;
      this.rotJets = Math.min(1, Math.max(rollUse, (yawAcc + pitchAcc) / (this.turnRate * 6)));
    }
  }

  // Stabilizer off in the realistic mode, someone in the seat: turns go on until the pilot stops them
  freeSpin() {
    return !!(this.game && this.game.realMode) && !this.flightAssist && !this.game.onFoot.active;
  }

  // The realistic mode: yaw and pitch as turning speeds. Stabilizer on: the computer swings the nose where the mouse
  // asked and stops it there, starting and stopping no harder than the jets can. Stabilizer off: the mouse gives
  // pushes, the turn stays; in the air the nose is a weather vane that the stick holds out of the wind.
  turnNose(delta) {
    const { stick, spin } = this;
    const engine = 0.5 + 0.5 * this.systems.engine;
    const rate = this.turnRate * engine;
    const clamp = THREE.MathUtils.clamp;
    if (!this.freeSpin()) {
      const accel = TURN_ACCEL * engine;
      const steer = (axis, left) => {
        // as fast as it may still be to stop in time
        const want = Math.sign(left) * Math.min(Math.abs(left) * STICK_RESPONSE, Math.sqrt(1.6 * accel * Math.abs(left)), rate);
        spin[axis] += clamp(-want - spin[axis], -accel * delta, accel * delta);
      };
      steer('yaw', controls.keys.freeLook ? 0 : stick.x);
      steer('pitch', controls.keys.freeLook ? 0 : stick.y);
      stick.x += spin.yaw * delta;
      stick.y += spin.pitch * delta;
      if (Math.abs(stick.x) < 1e-5) stick.x = 0;
      if (Math.abs(stick.y) < 1e-5) stick.y = 0;
    } else if (this.airflow && this.airflow.q > 40) {
      // Wind on the tail: towards the way the ship goes, held off it by the stick (a few degrees of lift hands off)
      const { alpha, beta, q } = this.airflow;
      const w2 = Math.min(9, q / 700);
      const grip = Math.min(1, q / 2500);
      const trimP = 0.06 - stick.y * 0.62, trimY = stick.x * 0.4;
      spin.pitch += clamp(-w2 * (alpha - trimP) - 1.7 * Math.sqrt(w2) * spin.pitch, -8, 8) * delta;
      spin.yaw += clamp(-w2 * (beta + trimY) - 1.7 * Math.sqrt(w2) * spin.yaw, -8, 8) * delta;
      stick.x *= Math.exp(-delta * (0.6 + grip));
      stick.y *= Math.exp(-delta * 0.35);
    } else {
      const jets = SPIN_ACCEL * engine * delta;
      const push = (axis, left) => {
        const d = clamp(-left * SPIN_GAIN, -jets, jets);
        spin[axis] = clamp(spin[axis] + d, -rate * 1.2, rate * 1.2);
        return left + d / SPIN_GAIN;
      };
      stick.x = push('yaw', stick.x);
      stick.y = push('pitch', stick.y);
    }
    this.rotationSpeed.yaw = spin.yaw * delta;
    this.rotationSpeed.pitch = spin.pitch * delta;
  }

  // Something else turns the ship (autopilot, docking port, ground): no turn of its own is left
  stopTurning() {
    this.spin.yaw = this.spin.pitch = 0;
    this.rotationSpeed.yaw = this.rotationSpeed.pitch = this.rotationSpeed.roll = 0;
    this.stick.x = this.stick.y = 0;
  }

  // Newtonian Gravity fields math
  applyGravityPull(delta, solarSystem) {
    this.gravityFieldActive = false;
    this.gravityAccel.set(0, 0, 0);
    if (this.isWarping) return;

    // The pull is always worked out: in a parking orbit or holding with a station the ship falls freely too,
    // and the crew must not feel the curve. The autopilot flies its own course and departure thrusters outpull it.
    const free = !this.autopilotActive && this.departureTime <= 0;
    solarSystem.planets.forEach(p => {
      const dist = this.position.distanceTo(p.group.position);
      if (dist < gravityRadius(p) && dist > p.radius * 0.5) {
        const pullDir = _w.copy(p.group.position).sub(this.position).normalize();
        // Surface gravity, falling off with the square of the distance
        const forceMag = p.data.gravity * (p.radius / dist) ** 2;
        this.gravityAccel.addScaledVector(pullDir, forceMag);
        if (free) {
          this.gravityFieldActive = true;
          this.gravityPullDir.copy(pullDir);
          this.velocity.addScaledVector(pullDir, forceMag * delta);
        }
      }
    });
  }

  applyPhysics(delta) {
    if (this.isWarping) {
      // Apply translation during warp
      this.position.add(this.velocity.clone().multiplyScalar(delta));
      this.mesh.position.copy(this.position);
      this.mesh.quaternion.copy(this.quaternion);
      return;
    }

    const localPitch = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quaternion);
    const localYaw = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion);
    const localRoll = new THREE.Vector3(0, 0, 1).applyQuaternion(this.quaternion);

    const qPitch = new THREE.Quaternion().setFromAxisAngle(localPitch, this.rotationSpeed.pitch);
    const qYaw = new THREE.Quaternion().setFromAxisAngle(localYaw, this.rotationSpeed.yaw);
    const qRoll = new THREE.Quaternion().setFromAxisAngle(localRoll, this.rotationSpeed.roll * delta);

    this.quaternion.premultiply(qPitch).premultiply(qYaw).premultiply(qRoll);
    this.mesh.quaternion.copy(this.quaternion);

    // Near a station the stabilizer holds attitude in the station's turning frame, as real ships do on approach:
    // the nose stays on the docking collar instead of drifting off it as the station swings round its planet
    const frameSt = this.frameStation;
    if (this.flightAssist && !this.autopilotActive && frameSt && frameSt.omega && delta > 0) {
      const w = frameSt.omega.length();
      if (w > 1e-6) {
        _q.setFromAxisAngle(_w.copy(frameSt.omega).divideScalar(w), w * delta);
        this.quaternion.premultiply(_q);
        this.mesh.quaternion.copy(this.quaternion);
      }
    }

    this.thrustUse.set(0, 0, 0);
    this.limiterActive = false;
    if (!this.autopilotActive) this.fireThrusters(delta);

    this.position.add(this.velocity.clone().multiplyScalar(delta));
    this.mesh.position.copy(this.position);
  }

  // The realistic mode flies on its cruise drive (not in free fall, where the engines push at orbital strength)
  onCruiseDrive() {
    return this.game.realMode && !this.orbitalThrust;
  }

  boostSpeed() {
    return this.onCruiseDrive() ? REAL_BOOST_SPEED : BOOST_SPEED;
  }

  // What each thruster group can push, in units/s²
  thrusterPower() {
    const ps = this.game && this.game.shipSystems;
    const engine = this.acceleration * (0.45 + 0.55 * this.systems.engine) * (ps ? ps.thrustMult() : 1) * (this.orbitalThrust || 1) * this.massK;
    return {
      main: engine * (this.boosting ? (this.onCruiseDrive() ? REAL_BOOST_THRUST : this.orbitalThrust ? ORBIT_BOOST : BOOST_THRUST) : 1),
      retro: engine * RETRO_SHARE,
      rcs: engine * RCS_SHARE,
    };
  }

  // The stabilizer's speed limiter (stabilizer off): above this the computer brakes on its own
  limiterSpeed() {
    return this.speedLimit() * (this.boosting ? this.boostSpeed() : 1) * LIMITER_MARGIN;
  }

  // Thrust for this frame. Every change of velocity goes through an engine with a limit; nothing glides into place.
  // Stabilizer on: the computer wants a velocity (throttle along the nose, Q / E sideways, relative to the local
  // planet) and fires main engine, nose thrusters and manoeuvring jets, each within what it can, to get there.
  // Stabilizer off: the pilot's throttle is raw thrust, the ship keeps whatever velocity it has, gravity included.
  fireThrusters(delta) {
    const q = this.quaternion;
    const fwd = _f.set(0, 0, -1).applyQuaternion(q);
    const right = _r.set(1, 0, 0).applyQuaternion(q);
    const up = _u.set(0, 1, 0).applyQuaternion(q);
    const power = this.thrusterPower();
    const limit = this.speedLimit();
    const strafe = (controls.keys.strafeRight ? 1 : 0) - (controls.keys.strafeLeft ? 1 : 0);
    // Precision mode: Space up, Shift down
    const lift = this.dockingMode ? (controls.keys.shoot ? 1 : 0) - (controls.keys.boost ? 1 : 0) : 0;
    const use = this.thrustUse;
    // Low over the ground or in the air the ship is moved by lowFlight.js, engines and all
    if (this.airMode) {
      use.copy(this.airUse);
      return;
    }

    // In free fall (realistic mode, true gravity) the stabilizer holds no speed: the orbit is the ship's rest
    if (this.flightAssist && (!this.orbitalThrust || this.frameOverride)) {
      const targetSpeed = this.boosting ? limit * this.boostSpeed() : this.throttle * limit;
      // Wanted velocity relative to the local planet, plus the fading push of a station departure
      const want = _e.copy(fwd).multiplyScalar(targetSpeed).addScaledVector(right, strafe * limit * 0.4).addScaledVector(up, lift * limit * 0.4);
      if (this.departureTime > 0) want.addScaledVector(this.departureVelocity, this.departureTime / DEPARTURE_TIME);
      want.add(this.frameVelocity).sub(this.velocity);
      // Per axis no more than that axis' thrusters give in this frame; a small error is closed exactly
      const ef = want.dot(fwd), er = want.dot(right), eu = want.dot(up);
      const df = THREE.MathUtils.clamp(ef, -power.retro * delta, power.main * delta);
      const dr = THREE.MathUtils.clamp(er, -power.rcs * delta, power.rcs * delta);
      const du = THREE.MathUtils.clamp(eu, -power.rcs * delta, power.rcs * delta);
      this.velocity.addScaledVector(fwd, df).addScaledVector(right, dr).addScaledVector(up, du);
      const step = Math.max(delta, 1e-4);
      use.set(dr / (power.rcs * step), du / (power.rcs * step), df >= 0 ? df / (power.main * step) : df / (power.retro * step));
      return;
    }

    // Stabilizer off: raw thrust, on a fine setting in precision mode
    if (this.dockingMode) {
      power.main *= DOCK_THRUST;
      power.retro *= DOCK_THRUST;
      power.rcs *= DOCK_THRUST;
    }
    if (lift !== 0) {
      this.velocity.addScaledVector(up, lift * power.rcs * delta);
      use.y = lift;
    }
    const push = this.boosting ? 1 : this.throttle;
    if (push > 0.01) {
      this.velocity.addScaledVector(fwd, power.main * push * delta);
      use.z = push;
    } else if (push < -0.01) {
      // Reverse runs the nose thrusters, full power at the bottom of the throttle (-35 %)
      const back = Math.min(1, -push / 0.35);
      this.velocity.addScaledVector(fwd, -power.retro * back * delta);
      use.z = -back;
    }
    if (strafe !== 0) {
      this.velocity.addScaledVector(right, strafe * power.rcs * delta);
      use.x = strafe;
    }

    // The speed limiter: above the limit the computer brakes against the drift with the nose thrusters' strength,
    // so a burst of afterburner fades back instead of snapping off
    const rel = _w.copy(this.velocity).sub(this.frameVelocity);
    const excess = rel.length() - this.limiterSpeed();
    if (excess > 0) {
      const brake = Math.min(excess, power.retro * delta);
      this.velocity.addScaledVector(rel.normalize(), -brake);
      this.limiterActive = true;
    }
  }

  // Manoeuvring jets made visible: short cold-gas puffs from the hull where they fire. Silent: a hiss every few
  // tenths of a second while steering added up to a constant crackle. Only for the jets, not the main engine.
  emitRcs(delta) {
    const fx = this.game && this.game.fx;
    if (!fx || this.isWarping || this.isDocked || this.inAtmosphere) return;
    const use = this.thrustUse;
    const box = this.jetBox;
    const t = this.rcsTimers;

    // Seen from the pilot's seat the nose jets fire right in front of the glass: there they stay small and faint
    const near = this.cameraMode === 'cockpit' ? 0.45 : 1;
    const puff = (lx, ly, lz, dx, dy, dz, strength) => {
      const pos = _e.set(lx, ly, lz).applyQuaternion(this.quaternion).add(this.position);
      const vel = _w.set(dx, dy, dz).applyQuaternion(this.quaternion).multiplyScalar(3 + strength * 3).add(this.velocity);
      fx.puff(pos, { color: 0xdfe7f2, hdr: (0.2 + strength * 0.2) * near, from: 0.03, to: (0.12 + strength * 0.14) * (0.6 + 0.4 * near), life: 0.15 + strength * 0.08, vel });
    };
    const nose = box.min.z * 0.82, tail = box.max.z * 0.82;
    const side = Math.max(box.max.x, -box.min.x) * 0.85;
    const top = box.max.y * 0.8, bottom = box.min.y * 0.8;

    // Sideways: the jets on the opposite flank fire, at nose and tail together
    const ax = Math.abs(use.x);
    t.x -= delta;
    if (ax > 0.12 && t.x <= 0) {
      t.x = RCS_PUFF_EVERY;
      const s = -Math.sign(use.x);
      puff(s * side, 0, nose, s, 0, 0, ax);
      puff(s * side, 0, tail, s, 0, 0, ax);
    }
    // Up / down
    const ay = Math.abs(use.y);
    t.y -= delta;
    if (ay > 0.12 && t.y <= 0) {
      t.y = RCS_PUFF_EVERY;
      const s = -Math.sign(use.y);
      const h = s > 0 ? top : bottom;
      puff(0, h, nose, 0, s, 0, ay);
      puff(0, h, tail, 0, s, 0, ay);
    }
    // Braking: the nose thrusters blow forward
    t.z -= delta;
    if (use.z < -0.12 && t.z <= 0) {
      t.z = RCS_PUFF_EVERY;
      const az = -use.z;
      puff(side * 0.55, 0, nose, 0.25, 0, -1, az);
      puff(-side * 0.55, 0, nose, -0.25, 0, -1, az);
    }
    // Turning: pairs at nose and tail fire against each other
    t.rot -= delta;
    if (this.rotJets > 0.15 && t.rot <= 0) {
      t.rot = RCS_PUFF_EVERY * 1.4;
      const yawSide = Math.sign(this.lastTurn.yaw) || 1;
      puff(yawSide * side, 0, nose, yawSide, 0, 0, this.rotJets * 0.7);
      puff(-yawSide * side, 0, tail, -yawSide, 0, 0, this.rotJets * 0.7);
    }

  }

  emitParticles() {
    // Disable exhaust particle stream as requested to avoid cluttering the screen
    return;

    const leftLocal = new THREE.Vector3(-0.2, 0, 1.3).applyQuaternion(this.quaternion).add(this.position);
    const rightLocal = new THREE.Vector3(0.2, 0, 1.3).applyQuaternion(this.quaternion).add(this.position);
    const enginePositions = [leftLocal, rightLocal];

    const particleCount = this.autopilotActive ? 5 : Math.ceil(Math.abs(this.throttle) * 3);
    for (let i = 0; i < particleCount; i++) {
      enginePositions.forEach(pos => {
        const drift = new THREE.Vector3(
          (Math.random() - 0.5) * 0.25,
          (Math.random() - 0.5) * 0.25,
          Math.random() * 0.5 + 1.0
        ).applyQuaternion(this.quaternion);

        const pSize = 0.04 + Math.random() * 0.12;
        const pGeom = new THREE.SphereGeometry(pSize, 4, 4);
        
        const pColor = this.autopilotActive ? 0xff6a00 : 0x00f0ff;
        const pMat = new THREE.MeshBasicMaterial({
          color: pColor,
          transparent: true,
          opacity: 0.9
        });
        
        const mesh = new THREE.Mesh(pGeom, pMat);
        mesh.position.copy(pos);
        
        this.particleGroup.add(mesh);
        
        this.particles.push({
          mesh: mesh,
          velocity: drift.multiplyScalar(-1.8 * (Math.abs(this.throttle) + 0.5)),
          life: 0.3 + Math.random() * 0.3,
          maxLife: 0.6
        });
      });
    }
  }

  updateParticles(delta) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= delta;
      
      if (p.life <= 0) {
        this.particleGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
      } else {
        p.mesh.position.add(p.velocity.clone().multiplyScalar(delta));
        p.mesh.material.opacity = p.life / p.maxLife;
        p.mesh.scale.setScalar(p.life / p.maxLife);
      }
    }
  }

  updateSound() {
    const soundThrottle = this.autopilotActive || this.boosting ? 0.95 : Math.abs(this.throttle);
    
    if (soundThrottle !== this.lastThrottle) {
      spaceAudio.setThrottle(soundThrottle);
      this.lastThrottle = soundThrottle;
    }

    if (this.autopilotActive !== this.lastAutopilotState) {
      spaceAudio.setWarp(this.autopilotActive);
      this.lastAutopilotState = this.autopilotActive;
    }

    // Plumes, nozzle glow and nav lights
    this.model.update(this.lastDelta || 0.016, soundThrottle, (this.autopilotActive && !this.isHolding()) || !!this.realCruise, this.boosting);
  }

  updateCamera(camera, delta) {
    this.placeCamera(camera, delta);
    if (this.feel) this.feel.apply(camera, this);
    // Hits shake the view
    if (this.shake > 0.001) {
      const s = this.shake * this.shake * 0.5;
      camera.position.x += (Math.random() - 0.5) * s * 0.3;
      camera.position.y += (Math.random() - 0.5) * s * 0.3;
      camera.rotateX((Math.random() - 0.5) * s * 0.07);
      camera.rotateY((Math.random() - 0.5) * s * 0.07);
      camera.rotateZ((Math.random() - 0.5) * s * 0.1);
    }
  }

  placeCamera(camera, delta) {
    this.placeCameraFor(camera, delta);
    this.lastCameraMode = this.cameraMode;
  }

  placeCameraFor(camera, delta) {
    if (this.cameraMode === 'cockpit') {
      const cockpitOffset = new THREE.Vector3(0, 0.05, -0.4);
      cockpitOffset.applyQuaternion(this.quaternion);
      
      const targetCamPos = this.position.clone().add(cockpitOffset);
      camera.position.copy(targetCamPos);

      const targetForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
      const targetUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion);
      
      const lookAheadDistance = 50;
      
      if (Math.abs(this.headLook.yaw) > 0.001 || Math.abs(this.headLook.pitch) > 0.001) {
        const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quaternion);
        const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion);
        
        const headQ = new THREE.Quaternion()
          .setFromAxisAngle(localRight, -this.headLook.pitch)
          .premultiply(new THREE.Quaternion().setFromAxisAngle(localUp, -this.headLook.yaw));
          
        targetForward.applyQuaternion(headQ);
        targetUp.applyQuaternion(headQ);
      }
      
      const lookTarget = this.position.clone().add(targetForward.multiplyScalar(lookAheadDistance));
      camera.lookAt(lookTarget);
      camera.up.copy(targetUp);
      
      this.mesh.visible = false;
    } else {
      const cameraOffset = new THREE.Vector3(0, 1.2 * (this.cameraDistance / 6.0), this.cameraDistance);
      cameraOffset.applyQuaternion(this.quaternion);
      
      // The follow is smoothed relative to the ship, not in space: turns still swing the view round softly, but
      // speed (the afterburner, a jump) never makes the camera fall back behind the ship
      if (!this.chaseOffset || this.lastCameraMode !== 'chase') {
        this.chaseOffset = camera.position.clone().sub(this.position);
        if (this.chaseOffset.lengthSq() > cameraOffset.lengthSq() * 16) this.chaseOffset.copy(cameraOffset);
      }
      // Frame-rate independent; a plain delta * k factor overshoots on a frame hitch
      this.chaseOffset.lerp(cameraOffset, 1 - Math.exp(-8.5 * delta));
      camera.position.copy(this.position).add(this.chaseOffset);
      
      const targetForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
      const lookTarget = this.position.clone().add(targetForward.multiplyScalar(10));
      camera.lookAt(lookTarget);
      
      const targetUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion);
      camera.up.copy(targetUp);
      
      this.mesh.visible = !this.isDestroyed; // Hide ship when destroyed
    }
  }
}
