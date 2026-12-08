/**
 * AFSIM 2.9 coordinate and unit parsing utilities.
 * Supports decimal (e.g. 24.35n, 118.65e, -24.35) and DMS (e.g. 24:21:00n, 118:39:15.5e).
 */

export function parseCoordDeg(raw: string, fallback = 24.3): number {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return fallback;

  const hemiMatch = s.match(/([nsew])$/);
  const hemi = hemiMatch ? hemiMatch[1] : "";
  const body = hemi ? s.slice(0, -1).trim() : s;

  let deg = NaN;
  if (body.includes(":")) {
    const parts = body.split(":").map((p) => parseFloat(p));
    if (parts.length >= 2 && parts.every((v) => !Number.isNaN(v))) {
      const sign = parts[0] < 0 ? -1 : 1;
      const d = Math.abs(parts[0]);
      const m = Math.abs(parts[1] || 0);
      const sec = Math.abs(parts[2] || 0);
      deg = sign * (d + m / 60 + sec / 3600);
    }
  } else {
    deg = parseFloat(body);
  }

  if (Number.isNaN(deg)) return fallback;
  if (hemi === "s" || hemi === "w") return -Math.abs(deg);
  if (hemi === "n" || hemi === "e") return Math.abs(deg);
  return deg;
}

export function formatAfsimLat(deg: number): string {
  const abs = Math.abs(deg).toFixed(4).replace(/0$/, "");
  const clean = abs.endsWith(".") ? `${abs}0` : abs;
  return `${clean}${deg >= 0 ? "n" : "s"}`;
}

export function formatAfsimLon(deg: number): string {
  const abs = Math.abs(deg).toFixed(4).replace(/0$/, "");
  const clean = abs.endsWith(".") ? `${abs}0` : abs;
  return `${clean}${deg >= 0 ? "e" : "w"}`;
}

export function formatDmsLat(deg: number): string {
  return formatDms(deg, deg >= 0 ? "n" : "s");
}

export function formatDmsLon(deg: number): string {
  return formatDms(deg, deg >= 0 ? "e" : "w");
}

function formatDms(deg: number, hemi: string): string {
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const remMin = (abs - d) * 60;
  const m = Math.floor(remMin);
  const s = (remMin - m) * 60;
  const mm = String(m).padStart(2, "0");
  const ss = s.toFixed(1).padStart(4, "0");
  return `${d}:${mm}:${ss}${hemi}`;
}

export function parseLengthKm(raw: string): number {
  const s = (raw || "").trim().toLowerCase();
  const n = parseFloat(s);
  if (Number.isNaN(n) || n <= 0) return 0;
  if (s.includes("km")) return n;
  if (s.includes("nmi") || s.includes("nm")) return n * 1.852;
  if (s.includes("m")) return n / 1000.0;
  return n;
}

export function parseAltitudeMeters(raw: string): number {
  const s = (raw || "").trim().toLowerCase();
  const n = parseFloat(s);
  if (Number.isNaN(n)) return 0;
  if (s.includes("ft") || s.includes("feet")) return n * 0.3048;
  if (s.includes("km")) return n * 1000.0;
  return n;
}

export function parseSpeedMps(raw: string): number {
  const s = (raw || "").trim().toLowerCase();
  const n = parseFloat(s);
  if (Number.isNaN(n)) return 0;
  if (s.includes("kt") || s.includes("knot")) return n * 0.514444;
  if (s.includes("km/h") || s.includes("kph")) return n / 3.6;
  if (s.includes("mach")) return n * 340.29;
  return n;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371.0;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  let deg = (Math.atan2(y, x) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

export function sanitizeAfsimIdent(raw: string, fallback = "ITEM"): string {
  const clean = (raw || "").trim().replace(/[^A-Za-z0-9_]/g, "_");
  if (!clean) return fallback;
  return /^[0-9]/.test(clean) ? `_${clean}` : clean;
}

export function offsetLatLonKm(
  latDeg: number,
  lonDeg: number,
  distKm: number,
  bearingDegVal: number
): { lat: number; lon: number } {
  const r = 6371.0;
  const brg = (bearingDegVal * Math.PI) / 180;
  const d = distKm / r;
  const lat1 = (latDeg * Math.PI) / 180;
  const lon1 = (lonDeg * Math.PI) / 180;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brg)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
  return {
    lat: (lat2 * 180) / Math.PI,
    lon: (lon2 * 180) / Math.PI,
  };
}

export function formatDurationEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m${String(rem).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, "0")}m`;
}
