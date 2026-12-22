// Low-precision solar / lunar ephemeris (Meeus, truncated). Good to ~0.02° (sun) and ~0.3° (moon).
export const LAT = 23.5187352, LON = 120.807946, TZ = 8;
const R = Math.PI / 180, rev = (d: number) => ((d % 360) + 360) % 360;
export interface Dir { x: number; y: number; z: number }
export const jd = (ms: number) => ms / 86400000 + 2440587.5;

function horizontal(ra: number, dec: number, d: number): Dir {
  const lst = rev(280.46061837 + 360.98564736629 * d + LON), H = (lst - ra) * R, la = LAT * R, de = dec * R;
  const e = -Math.cos(de) * Math.sin(H), n = Math.sin(de) * Math.cos(la) - Math.cos(de) * Math.cos(H) * Math.sin(la);
  const u = Math.sin(de) * Math.sin(la) + Math.cos(de) * Math.cos(H) * Math.cos(la);
  return { x: e, y: u, z: -n }; // world: +x east, +y up, +z south
}
const eq = (lon: number, lat: number, eps: number): [number, number] => {
  const l = lon * R, b = lat * R, e = eps * R;
  return [Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)) / R,
    Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)) / R];
};
export function sunLon(d: number) { const g = (357.529 + 0.98560028 * d) * R; return 280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g); }
export function sun(ms: number): Dir { const d = jd(ms) - 2451545; const [ra, de] = eq(sunLon(d), 0, 23.439 - 3.6e-7 * d); return horizontal(ra, de, d); }
export function moon(ms: number): { dir: Dir; phase: number; lit: number } {
  const d = jd(ms) - 2451545, L = 218.316 + 13.176396 * d, M = (134.963 + 13.064993 * d) * R, F = (93.272 + 13.22935 * d) * R;
  const D = (297.85 + 12.190749 * d) * R, Ms = (357.529 + 0.98560028 * d) * R;
  const lon = L + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * D - M) + 0.658 * Math.sin(2 * D) - 0.186 * Math.sin(Ms) + 0.214 * Math.sin(2 * M);
  const lat = 5.128 * Math.sin(F) + 0.28 * Math.sin(M + F) + 0.277 * Math.sin(M - F) + 0.173 * Math.sin(2 * D - F);
  const [ra, de] = eq(lon, lat, 23.439); const phase = rev(lon - sunLon(d));
  return { dir: horizontal(ra, de, d), phase, lit: (1 - Math.cos(phase * R)) / 2 };
}
/** Row-major 3x3 that rotates equatorial J2000 unit vectors into world space. */
export function starMatrix(ms: number): number[] {
  const d = jd(ms) - 2451545, a = horizontal(0, 0, d), b = horizontal(90, 0, d), c = horizontal(0, 90, d);
  return [a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z];
}
/** Local Alishan wall-clock <-> epoch. hours may be fractional. */
export function fromLocal(year: number, dayOfYear: number, hours: number) { return Date.UTC(year, 0, 1) + (dayOfYear - 1) * 86400000 + (hours - TZ) * 3600000; }
export function toLocal(ms: number) {
  const t = new Date(ms + TZ * 3600000);
  const doy = Math.floor((Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), doy, hours: t.getUTCHours() + t.getUTCMinutes() / 60 + t.getUTCSeconds() / 3600 };
}
