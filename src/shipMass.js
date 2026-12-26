// What the ship weighs (realistic mode). Its engines always push with the same force, so a light ship leaps where a
// full one plods, and every change of speed costs propellant by the rocket equation.
//
// The propellant is a number to plan with, not a supply to worry about: it comes back by itself (at once on the
// ground, at a dock and in a jump, slowly while coasting), and an empty tank never stops the engines.

const DRY_T = 40;            // hull, reactor, everything aboard
const TANK_T = 22;           // propellant, full
const MISSILE_T = 0.35;
const EXHAUST_MS = 90000;    // m/s: a fusion drive's exhaust, some twenty times a chemical rocket's
const RESERVE_T = 0.4;
const REFILL_S = 900;        // coasting: seconds from empty to full

export class ShipMass {
  constructor(game) {
    this.game = game;
    this.prop = TANK_T;
  }

  get tons() {
    return DRY_T + this.prop + (this.game.ship.missiles || 0) * MISSILE_T;
  }

  // How much harder the same engines push it now than fully laden
  get pushFactor() {
    return (DRY_T + TANK_T + (this.game.ship.maxMissiles || 0) * MISSILE_T) / this.tons;
  }

  // The change of speed left in the tank (m/s)
  get dvLeft() {
    return EXHAUST_MS * Math.log(this.tons / (this.tons - this.prop));
  }

  // Tons of propellant a change of speed (m/s) takes from here
  cost(dvMs) {
    return this.tons * (1 - Math.exp(-Math.abs(dvMs) / EXHAUST_MS));
  }

  burn(dvMs) {
    if (dvMs > 0) this.prop = Math.max(RESERVE_T, this.prop - this.cost(dvMs));
  }

  // Once a frame. moored: on the ground, docked or in a jump
  update(dt, burning, moored) {
    if (moored) this.prop += (TANK_T - this.prop) * Math.min(1, dt * 0.8);
    else if (!burning) this.prop = Math.min(TANK_T, this.prop + (TANK_T / REFILL_S) * dt);
    const { ship } = this.game;
    ship.massK = this.pushFactor;
    ship.fuel = (this.prop / TANK_T) * ship.maxFuel;   // the cockpit's gauge
  }

  text() {
    const n = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
    return `Masse ${n(this.tons, 1)} t · Δv ${n(this.dvLeft / 1000, 1)} km/s`;
  }
}
