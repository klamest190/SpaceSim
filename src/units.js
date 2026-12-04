// How many kilometres one world unit stands for in the distance readouts. The career's solar system is drawn at
// 1 unit = 100.000 km; in the realistic mode the ship's own world is measured in ship units (1 unit = 10 m).
export const units = { kmPerUnit: 100000 };

// Speeds: the career reads 1 unit/s as 1000 km/s; in the realistic mode a unit is 10 m, so 1 unit/s is 10 m/s
units.kmsPerUnit = 1000;
// The realistic mode's cruise drive: how much the ship's own speed counts for out there
units.speedMult = 1;

// scaled: the ship's own speed (the cruise drive counts on top); false for a speed that is already true
export function formatSpeed(v, scaled = true) {
  const kms = v * units.kmsPerUnit * (scaled ? units.speedMult : 1);
  if (units.kmsPerUnit >= 1) return `${Math.round(kms).toLocaleString('de-DE')} km/s`;
  if (kms >= 299792.458) return `${(kms / 299792.458).toLocaleString('de-DE', { maximumFractionDigits: 1 })}-fache Lichtgeschw.`;
  if (kms < 1) return `${Math.round(kms * 1000).toLocaleString('de-DE')} m/s`;
  if (kms < 10) return `${kms.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km/s`;
  return `${kms.toLocaleString('de-DE', { maximumFractionDigits: 1 })} km/s`;
}
