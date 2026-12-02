import { STARTING_DEBT } from './world';

// Two ways to play (an old save on the former 'Schwer' level continues as Herausfordernd). Everything the game scales is read from here.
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
    label: 'Herausfordernd',
    tagline: 'Die Karriere, wie sie gedacht ist: jede Entscheidung zählt',
    perks: ['Sprünge kosten Treibstoff', '1.000 Cr Startkapital, 40.000 Cr Schulden', 'Serienschiff, 2 Raketen', 'Normaler Schaden und Lohn'],
    credits: 1000, debt: STARTING_DEBT, upgradeTier: 1, fullAmmo: false,
    freeWarp: false, damageTaken: 1, eventRate: 1, rewardMult: 1, pilotFee: 40,
  },
};

export const DIFFICULTY_KEYS = ['easy', 'normal'];

export function difficultyOf(game) {
  return DIFFICULTIES[game.difficulty] || DIFFICULTIES.normal;
}
