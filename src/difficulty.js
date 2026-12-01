import { STARTING_DEBT } from './world';

// Three ways to play. Everything the game scales is read from here.
//  freeWarp     jumps cost no fuel
//  damageTaken  multiplier on every hit the player's ship takes
//  eventRate    how often encounters (pirates, scans, raids) happen
//  rewardMult   mission pay
//  pilotFee     credits the station's pilot charges for docking you (by hand it is free)
//  infiniteMissiles  the missile rack never runs dry
//  maxAttackers how many hostiles press an attack on the player at once; the rest circle at a distance
//  wingMax      most ships in a random pirate wing; wingBudget scales how strong it is
//  enemyHull    pirates' (and turncoats') shields and hull; enemySkill their aim and flying
export const DIFFICULTIES = {
  easy: {
    label: 'Leicht',
    tagline: 'Entdecken und handeln, ohne Druck',
    perks: ['Unbegrenzte Warpsprünge, kein Treibstoff nötig', '75.000 Cr Startkapital, nur 10.000 Cr Schulden', 'Ausgebautes Schiff (Stufe 2), unbegrenzte Raketen', 'Schwächere Gegner, höchstens zwei greifen gleichzeitig an', 'Halber Schaden, seltener Ärger, +50 % Auftragslohn'],
    credits: 75000, debt: 10000, upgradeTier: 2, fullAmmo: true,
    freeWarp: true, damageTaken: 0.5, eventRate: 0.6, rewardMult: 1.5, pilotFee: 0,
    infiniteMissiles: true, maxAttackers: 2, wingMax: 3, wingBudget: 0.7, enemyHull: 0.6, enemySkill: 0.7,
  },
  normal: {
    label: 'Normal',
    tagline: 'Die Karriere, wie sie gedacht ist',
    perks: ['Sprünge kosten Treibstoff', '1.000 Cr Startkapital, 40.000 Cr Schulden', 'Serienschiff, 2 Raketen', 'Normaler Schaden und Lohn'],
    credits: 1000, debt: STARTING_DEBT, upgradeTier: 1, fullAmmo: false,
    freeWarp: false, damageTaken: 1, eventRate: 1, rewardMult: 1, pilotFee: 40,
  },
  hard: {
    label: 'Schwer',
    tagline: 'Für alte Hasen',
    perks: ['Sprünge kosten 50 % mehr Treibstoff', '300 Cr Startkapital, 60.000 Cr Schulden', 'Serienschiff, keine Raketen', '40 % mehr Schaden, häufiger Ärger, weniger Lohn'],
    credits: 300, debt: 60000, upgradeTier: 1, fullAmmo: false, noMissiles: true,
    freeWarp: false, warpCostMult: 1.5, damageTaken: 1.4, eventRate: 1.35, rewardMult: 0.85, pilotFee: 80,
  },
};

export const DIFFICULTY_KEYS = ['easy', 'normal', 'hard'];

export function difficultyOf(game) {
  return DIFFICULTIES[game.difficulty] || DIFFICULTIES.normal;
}
