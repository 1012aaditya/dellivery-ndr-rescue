/**
 * DIGIPIN, India Post's open location code: ten characters for a square of about 4 m by 4 m.
 * Same method as the official code (https://github.com/INDIAPOST-gov/digipin, Apache 2.0). The tests compare with its results.
 */
const GRID = ['FC98', 'J327', 'K456', 'LMPT'];
const BOX = { lat: 2.5, lon: 63.5, size: 36 };

export function encode(lat: number, lon: number): string | null {
  if (!(lat >= BOX.lat && lat <= BOX.lat + BOX.size && lon >= BOX.lon && lon <= BOX.lon + BOX.size)) return null;
  let { lat: y, lon: x, size } = BOX, out = '';
  for (let i = 0; i < 10; i++) {
    size /= 4;
    const up = Math.min(3, Math.floor((lat - y) / size)), right = Math.min(3, Math.floor((lon - x) / size));
    out += GRID[3 - up]![right];
    y += up * size; x += right * size;
  }
  return out;
}
export function decode(code: string): { lat: number; lon: number } | null {
  if (!/^[2-9CFJKLMPT]{10}$/.test(code)) return null;
  let { lat: y, lon: x, size } = BOX;
  for (const ch of code) {
    size /= 4;
    const row = GRID.findIndex((r) => r.includes(ch));
    y += (3 - row) * size; x += GRID[row]!.indexOf(ch) * size;
  }
  return { lat: y + size / 2, lon: x + size / 2 };
}

/** The TMS address has no field for a code, so it travels at the end of the landmark, where the courier reads it. */
const TAIL = /,?\s*DIGIPIN ([2-9CFJKLMPT]{10})$/;
export const withCode = (landmark: string, code?: string) => [landmark, code && `DIGIPIN ${code}`].filter(Boolean).join(', ');
export const codeIn = (landmark?: string | null) => TAIL.exec(landmark ?? '')?.[1];
export const withoutCode = (landmark?: string | null) => (landmark ?? '').replace(TAIL, '');

/** A code the customer typed. Without the word DIGIPIN it only counts in the printed form 39J-49L-L8T4. */
export function findCode(text: string): { code: string; rest: string } | null {
  const m = /digi\s?pin(?:\s+(?:is|hai))?[\s:.-]*([2-9cfjklmpt]{3}[\s-]?[2-9cfjklmpt]{3}[\s-]?[2-9cfjklmpt]{4})(?![a-z0-9])/i.exec(text)
    ?? /(?<![A-Za-z0-9-])([2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4})(?![A-Za-z0-9-])/.exec(text);
  return m && { code: m[1]!.replace(/[\s-]/g, '').toUpperCase(), rest: text.replace(m[0], ' ') };
}

const CENTRE: Record<string, [number, number]> = {
  Delhi: [28.61, 77.21], Lucknow: [26.85, 80.95], Jaipur: [26.91, 75.79], Mumbai: [19.08, 72.88], Pune: [18.52, 73.86], Hyderabad: [17.39, 78.49], Bengaluru: [12.97, 77.59], Chennai: [13.08, 80.27], Coimbatore: [11.02, 76.96], Patna: [25.59, 85.14],
};
/** True when the position cannot be in this city, for example when the customer taps the button on a trip. */
export function farFrom(city: string, lat: number, lon: number): boolean {
  const c = CENTRE[city];
  return !!c && Math.hypot((lat - c[0]) * 111, (lon - c[1]) * 111 * Math.cos((lat * Math.PI) / 180)) > 60;
}
