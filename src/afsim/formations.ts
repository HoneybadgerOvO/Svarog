import {
  formatAfsimLat,
  formatAfsimLon,
  offsetLatLonKm,
  parseCoordDeg,
  sanitizeAfsimIdent,
} from "./coords";
import type { AfsimPlatformDraft } from "./types";

export type FormationPattern = "pair" | "wedge" | "echelon_right" | "line_abreast";

/**
 * Computes relative (bearingOffsetDeg, distMultiplier) for each wingman index (1..N)
 * relative to lead's heading.
 */
function getFormationOffsets(
  pattern: FormationPattern,
  count: number,
  spacingKm: number
): { relBearingDeg: number; distKm: number }[] {
  const out: { relBearingDeg: number; distKm: number }[] = [];
  for (let i = 1; i <= count; i++) {
    if (pattern === "pair") {
      // Single wingman 135° right-aft (or alternating for count > 1)
      const sideSign = i % 2 === 1 ? 1 : -1;
      const tier = Math.ceil(i / 2);
      out.push({ relBearingDeg: sideSign * 135, distKm: tier * spacingKm });
    } else if (pattern === "wedge") {
      // Classic fingertip / wedge: alternating right-aft (+135°) and left-aft (-135°)
      const sideSign = i % 2 === 1 ? 1 : -1;
      const tier = Math.ceil(i / 2);
      out.push({ relBearingDeg: sideSign * 135, distKm: tier * spacingKm });
    } else if (pattern === "echelon_right") {
      out.push({ relBearingDeg: 135, distKm: i * spacingKm });
    } else {
      // line_abreast: 90° right / -90° left
      const sideSign = i % 2 === 1 ? 1 : -1;
      const tier = Math.ceil(i / 2);
      out.push({ relBearingDeg: sideSign * 90, distKm: tier * spacingKm });
    }
  }
  return out;
}

function makeUniqueName(base: string, existingNames: Set<string>): string {
  const safe = sanitizeAfsimIdent(base, "WING");
  if (!existingNames.has(safe)) {
    existingNames.add(safe);
    return safe;
  }
  let k = 2;
  while (existingNames.has(`${safe}_${k}`)) k++;
  const chosen = `${safe}_${k}`;
  existingNames.add(chosen);
  return chosen;
}

export function generateFormationWingmen(
  lead: AfsimPlatformDraft,
  pattern: FormationPattern,
  count: number,
  spacingKm: number,
  existingNames: Set<string>
): AfsimPlatformDraft[] {
  const leadHdg = parseFloat(lead.heading) || 0;
  const leadLat = parseCoordDeg(lead.lat);
  const leadLon = parseCoordDeg(lead.lon);
  const offsets = getFormationOffsets(pattern, Math.max(1, count), Math.max(0.5, spacingKm));

  return offsets.map((off, idx) => {
    const absBearing = (leadHdg + off.relBearingDeg + 360) % 360;
    const pos = offsetLatLonKm(leadLat, leadLon, off.distKm, absBearing);
    const wName = makeUniqueName(`${lead.name}_W${idx + 2}`, existingNames);
    const wps = lead.waypoints.map((w) => {
      const wpPos = offsetLatLonKm(
        parseCoordDeg(w.lat),
        parseCoordDeg(w.lon),
        off.distKm,
        absBearing
      );
      return {
        ...w,
        lat: formatAfsimLat(wpPos.lat),
        lon: formatAfsimLon(wpPos.lon),
      };
    });

    return {
      ...lead,
      name: wName,
      lat: formatAfsimLat(pos.lat),
      lon: formatAfsimLon(pos.lon),
      commander: lead.name,
      waypoints: wps,
    };
  });
}
