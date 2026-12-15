import { parseAfsimBehaviorsTxt } from "./btGenerator";
import { formatAfsimLat, formatAfsimLon, parseCoordDeg, parseLengthKm } from "./coords";
import { hasSvarogTriggersMeta, parseAfsimTriggerGraph } from "./triggerGenerator";
import type {
  AfsimPlatformDraft,
  AfsimProject,
  AfsimProjectFiles,
  AfsimScriptTrigger,
  AfsimSimConfig,
  AfsimWaypoint,
  AfsimZoneDraft,
  SideType,
  SpatialDomain,
} from "./types";

const MANAGED_SUBFILES = new Set([
  "types/signatures.txt",
  "types/sensors.txt",
  "types/weapons.txt",
  "types/platform_types.txt",
  "behaviors/behaviors.txt",
  "zones/zones.txt",
  "routes/routes.txt",
  "forces/blue_platforms.txt",
  "forces/red_platforms.txt",
  "forces/neutral_platforms.txt",
  "scripts/events.txt",
  "config/simulation.txt",
]);

interface CleanLine {
  file: string;
  text: string;
}

function stripCommentsPreserveLines(file: string, raw: string): CleanLine[] {
  const out: CleanLine[] = [];
  let inBlock = false;
  for (const line of raw.split(/\r?\n/)) {
    let work = line;
    if (inBlock) {
      const end = work.indexOf("*/");
      if (end < 0) continue;
      work = work.slice(end + 2);
      inBlock = false;
    }
    while (work.includes("/*")) {
      const s = work.indexOf("/*");
      const e = work.indexOf("*/", s + 2);
      if (e >= 0) {
        work = work.slice(0, s) + " " + work.slice(e + 2);
      } else {
        work = work.slice(0, s);
        inBlock = true;
        break;
      }
    }
    const clean = work.split("//", 1)[0].split("#", 1)[0].trim();
    if (clean) out.push({ file, text: clean });
  }
  return out;
}

function parseRouteWaypoints(bodyLines: string[]): {
  waypoints: AfsimWaypoint[];
  loopRoute: boolean;
  endOfPath: "extrapolate" | "stop" | "remove";
} {
  const waypoints: AfsimWaypoint[] = [];
  let loopRoute = false;
  let endOfPath: "extrapolate" | "stop" | "remove" = "extrapolate";
  let pendingLabel: string | undefined;

  for (const line of bodyLines) {
    const toks = line.split(/\s+/);
    const kw = toks[0]?.toLowerCase() || "";
    if (kw === "label" && toks[1]) {
      if (toks[1].toUpperCase() === "START") {
        loopRoute = true;
      } else {
        pendingLabel = toks[1];
      }
    } else if (kw === "goto" && toks[1]) {
      loopRoute = true;
    } else if (kw === "end_of_path" && toks[1]) {
      const v = toks[1].toLowerCase();
      if (v === "stop" || v === "remove" || v === "extrapolate") {
        endOfPath = v;
      }
    } else if (kw === "position" && toks.length >= 3) {
      let alt = "8000 m";
      let altRef: "msl" | "agl" = "msl";
      let speed = "240 m/s";
      for (let k = 3; k < toks.length; k++) {
        const t = toks[k].toLowerCase();
        if (t === "altitude" && k + 2 < toks.length) {
          alt = `${toks[k + 1]} ${toks[k + 2]}`;
          if (k + 3 < toks.length && (toks[k + 3].toLowerCase() === "msl" || toks[k + 3].toLowerCase() === "agl")) {
            altRef = toks[k + 3].toLowerCase() as "msl" | "agl";
          }
        } else if (t === "speed" && k + 2 < toks.length) {
          speed = `${toks[k + 1]} ${toks[k + 2]}`;
        }
      }
      waypoints.push({
        lat: formatAfsimLat(parseCoordDeg(toks[1])),
        lon: formatAfsimLon(parseCoordDeg(toks[2])),
        alt,
        altRef,
        speed,
        label: pendingLabel,
      });
      pendingLabel = undefined;
    }
  }
  return { waypoints, loopRoute, endOfPath };
}

function inferKindAndDomain(platformType: string, icon: string): { kind: string; domain: SpatialDomain } {
  const t = `${platformType} ${icon}`.toLowerCase();
  if (t.includes("sub")) return { kind: "submarine", domain: "subsurface" };
  if (t.includes("carrier") || t.includes("cvn")) return { kind: "carrier", domain: "surface" };
  if (t.includes("ddg") || t.includes("ship") || t.includes("cruiser")) return { kind: "ship", domain: "surface" };
  if (t.includes("sam") || t.includes("patriot") || t.includes("sa10") || t.includes("ashm")) return { kind: "sam", domain: "land" };
  if (t.includes("ew_radar") || t.includes("long_range")) return { kind: "ew_radar", domain: "land" };
  if (t.includes("airbase")) return { kind: "airbase", domain: "land" };
  if (t.includes("aew") || t.includes("awacs") || t.includes("e2d") || t.includes("kj500")) return { kind: "aew", domain: "air" };
  if (t.includes("tanker") || t.includes("kc135")) return { kind: "tanker", domain: "air" };
  if (t.includes("ea18g") || t.includes("_ew")) return { kind: "ew_aircraft", domain: "air" };
  return { kind: "aircraft", domain: "air" };
}

export function parseAfsimProjectFiles(
  files: AfsimProjectFiles,
  fallbackProjectName = "imported_afsim_project"
): AfsimProject {
  const config: AfsimSimConfig = {
    projectName: fallbackProjectName,
    exportMode: "standalone_modular",
    startDate: "jun 1 2026",
    startTime: "08:00:00.000",
    endTime: "600 sec",
    randomSeed: 42,
    enableEventPipe: true,
    eventPipeFile: `output/${fallbackProjectName}.aer`,
    enableEventOutput: true,
    eventOutputFile: `output/${fallbackProjectName}.evt`,
    externalFilePaths: [],
    externalIncludes: [],
  };

  // Check main.txt directives
  const mainTxt = files["main.txt"] || "";
  if (mainTxt) {
    if (mainTxt.includes("Export Mode: external_library") || !files["types/platform_types.txt"]) {
      if (!files["types/platform_types.txt"] && Object.keys(files).length > 1) {
        config.exportMode = "external_library";
      }
    }
    if (mainTxt.includes("Export Mode: standalone_modular")) {
      config.exportMode = "standalone_modular";
    }
    for (const cl of stripCommentsPreserveLines("main.txt", mainTxt)) {
      const toks = cl.text.split(/\s+/);
      const kw = toks[0].toLowerCase();
      if (kw === "file_path" && toks[1] && toks[1] !== ".") {
        const fp = toks.slice(1).join(" ").trim();
        if (!config.externalFilePaths.includes(fp)) config.externalFilePaths.push(fp);
      } else if ((kw === "include" || kw === "include_once") && toks[1]) {
        const inc = toks.slice(1).join(" ").trim().replace(/^["']|["']$/g, "");
        const norm = inc.replace(/\\/g, "/");
        if (!MANAGED_SUBFILES.has(norm) && !files[norm] && !config.externalIncludes.includes(inc)) {
          config.externalIncludes.push(inc);
        }
      }
    }
  }

  // Extract raw passthrough block from scripts/events.txt if present
  let rawPassthrough = "";
  const eventsTxt = files["scripts/events.txt"] || "";
  const rawMatch = eventsTxt.match(/\/\/\s*@svarog-raw-begin\s*\r?\n([\s\S]*?)\r?\n\/\/\s*@svarog-raw-end/);
  if (rawMatch) {
    rawPassthrough = rawMatch[1].trim();
  }

  // Parse behavior trees from behaviors/behaviors.txt or any file
  const behaviorSource = files["behaviors/behaviors.txt"] || Object.values(files).join("\n");
  const behaviorTrees = parseAfsimBehaviorsTxt(behaviorSource);

  // Collect global sensor & platform_type hints
  const sensorHints = new Map<string, { power?: string; range?: string }>();
  const typeHints = new Map<
    string,
    {
      domain?: SpatialDomain;
      icon?: string;
      speed?: string;
      endOfPath?: "extrapolate" | "stop" | "remove";
      radarType?: string;
      radarEnabledDefault?: boolean;
      weaponType?: string;
      weaponQty?: number;
      commNet?: string;
      jammerErp?: string;
    }
  >();
  const globalRoutes = new Map<
    string,
    { waypoints: AfsimWaypoint[]; loopRoute: boolean; endOfPath: "extrapolate" | "stop" | "remove" }
  >();
  const platforms: AfsimPlatformDraft[] = [];
  const zones: AfsimZoneDraft[] = [];
  const scripts: AfsimScriptTrigger[] = [];
  const unknownTopBlocks: string[] = [];

  // Pre-extract @svarog-zone side/color metadata hints
  const zoneMetaHints = new Map<string, { side: SideType; color: string }>();
  const zSrc = files["zones/zones.txt"] || "";
  if (zSrc) {
    const zLines = zSrc.split(/\r?\n/);
    for (let zi = 0; zi < zLines.length; zi++) {
      const hm = zLines[zi].match(/\/\/\s*@svarog-zone\s+side=(\w+)\s+color=(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)/);
      if (hm) {
        const nextLine = (zLines[zi + 1] || "").trim();
        const zm = nextLine.match(/^zone\s+([A-Za-z0-9_]+)/i);
        if (zm) {
          const s = hm[1].toLowerCase();
          zoneMetaHints.set(zm[1], {
            side: s === "red" || s === "neutral" ? s : "blue",
            color: hm[2],
          });
        }
      }
    }
  }

  const fileEntries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  let scriptSeq = 1;

  // Pass 1: collect sensors, platform_types, global routes, simulation config, and scripts
  for (const [fname, content] of fileEntries) {
    const lines = stripCommentsPreserveLines(fname, content);
    let i = 0;
    while (i < lines.length) {
      const toks = lines[i].text.split(/\s+/);
      const kw = toks[0].toLowerCase();

      if (kw === "sensor" && toks[1]) {
        const sName = toks[1];
        const sHint: { power?: string; range?: string } = {};
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_sensor") {
          const st = lines[i].text.split(/\s+/);
          if (st[0].toLowerCase() === "maximum_range" && st.length >= 3) {
            sHint.range = `${st[1]} ${st[2]}`;
          } else if (st[0].toLowerCase() === "power" && st.length >= 3) {
            sHint.power = `${st[1]} ${st[2]}`;
          }
          i++;
        }
        sensorHints.set(sName, sHint);
      } else if (kw === "start_date" && toks.length >= 2) {
        config.startDate = toks.slice(1).join(" ");
      } else if (kw === "start_time" && toks.length >= 2) {
        config.startTime = toks.slice(1).join(" ");
      } else if (kw === "end_time" && toks.length >= 2) {
        config.endTime = toks.slice(1).join(" ");
      } else if (kw === "random_seed" && toks[1]) {
        const seedNum = parseInt(toks[1], 10);
        if (!Number.isNaN(seedNum)) config.randomSeed = seedNum;
      } else if (kw === "event_pipe") {
        config.enableEventPipe = true;
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_event_pipe") {
          const it = lines[i].text.split(/\s+/);
          if (it[0].toLowerCase() === "file" && it[1]) config.eventPipeFile = it[1];
          i++;
        }
      } else if (kw === "event_output") {
        config.enableEventOutput = true;
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_event_output") {
          const it = lines[i].text.split(/\s+/);
          if (it[0].toLowerCase() === "file" && it[1]) config.eventOutputFile = it[1];
          i++;
        }
      } else if (kw === "route" && toks[1]) {
        const rName = toks[1];
        const body: string[] = [];
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_route") {
          body.push(lines[i].text);
          i++;
        }
        globalRoutes.set(rName, parseRouteWaypoints(body));
      } else if (kw === "zone" && toks[1]) {
        const zName = toks[1];
        const meta = zoneMetaHints.get(zName);
        const side: SideType = meta?.side || (zName.toLowerCase().includes("red") ? "red" : "blue");
        const color = meta?.color || (side === "red" ? "#f87171" : side === "neutral" ? "#a3e635" : "#38bdf8");
        let shape: "circular" | "polygonal" = "circular";
        let centerLat = "24.350n";
        let centerLon = "119.350e";
        let radiusKm = 40;
        const points: { lat: string; lon: string }[] = [];
        let minAlt = "0 m";
        let maxAlt = "12000 m";
        let altRef: "msl" | "agl" = "msl";
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_zone") {
          const zt = lines[i].text.split(/\s+/);
          const zkw = zt[0].toLowerCase();
          if (zkw === "circular") shape = "circular";
          else if (zkw === "polygonal") shape = "polygonal";
          else if (zkw === "position" && zt.length >= 3) {
            centerLat = formatAfsimLat(parseCoordDeg(zt[1]));
            centerLon = formatAfsimLon(parseCoordDeg(zt[2]));
          } else if (zkw === "maximum_radius" && zt.length >= 2) {
            radiusKm = parseLengthKm(`${zt[1]} ${zt[2] || "km"}`) || 40;
          } else if (zkw === "point" && zt.length >= 3) {
            shape = "polygonal";
            points.push({
              lat: formatAfsimLat(parseCoordDeg(zt[1])),
              lon: formatAfsimLon(parseCoordDeg(zt[2])),
            });
          } else if (zkw === "minimum_altitude" && zt.length >= 3) {
            minAlt = `${zt[1]} ${zt[2]}`;
            if (zt[3]?.toLowerCase() === "agl" || zt[3]?.toLowerCase() === "msl") {
              altRef = zt[3].toLowerCase() as "msl" | "agl";
            }
          } else if (zkw === "maximum_altitude" && zt.length >= 3) {
            maxAlt = `${zt[1]} ${zt[2]}`;
          }
          i++;
        }
        zones.push({
          name: zName,
          shape,
          side,
          color,
          centerLat,
          centerLon,
          radiusKm,
          points,
          minAlt,
          maxAlt,
          altRef,
        });
      } else if (kw === "platform_type" && toks[1]) {
        const tName = toks[1];
        const hint: {
          domain?: SpatialDomain;
          icon?: string;
          speed?: string;
          endOfPath?: "extrapolate" | "stop" | "remove";
          radarType?: string;
          radarEnabledDefault?: boolean;
          weaponType?: string;
          weaponQty?: number;
          commNet?: string;
          jammerErp?: string;
        } = {};
        i++;
        let depth = 0;
        let subSection = "";
        while (i < lines.length) {
          const cur = lines[i].text;
          const clow = cur.toLowerCase();
          const ct = cur.split(/\s+/);
          if (clow === "end_platform_type" && depth === 0) break;
          const isPrefixed = ct[0].toLowerCase() === "edit" || ct[0].toLowerCase() === "add";
          const effKw = (isPrefixed ? ct[1] : ct[0])?.toLowerCase() || "";
          const offset = isPrefixed ? 1 : 0;
          if (
            effKw === "mover" ||
            effKw === "sensor" ||
            effKw === "weapon" ||
            effKw === "comm" ||
            effKw === "processor"
          ) {
            depth++;
            subSection = effKw;
            const itemType = ct[2 + offset] || "";
            if (subSection === "sensor" && itemType) {
              hint.radarType = itemType;
              if (hint.radarEnabledDefault === undefined) hint.radarEnabledDefault = true;
            }
            if (subSection === "weapon" && itemType && !itemType.toUpperCase().includes("JAMMER")) {
              hint.weaponType = itemType;
            }
            if (subSection === "weapon" && itemType.toUpperCase().includes("JAMMER")) {
              hint.jammerErp = "350 kW";
            }
          } else if (clow.startsWith("end_mover") || clow.startsWith("end_sensor") || clow.startsWith("end_weapon") || clow.startsWith("end_comm") || clow.startsWith("end_processor")) {
            depth = Math.max(0, depth - 1);
            subSection = "";
          } else if (ct[0].toLowerCase() === "spatial_domain" && ct[1]) {
            const d = ct[1].toLowerCase();
            if (d === "air" || d === "surface" || d === "subsurface" || d === "land") hint.domain = d;
          } else if (ct[0].toLowerCase() === "icon" && ct[1]) {
            hint.icon = ct[1];
          } else if (ct[0].toLowerCase() === "maximum_speed" && ct.length >= 3 && subSection === "mover") {
            hint.speed = `${ct[1]} ${ct[2]}`;
          } else if (ct[0].toLowerCase() === "at_end_of_path" && ct[1] && subSection === "mover") {
            const eop = ct[1].toLowerCase();
            if (eop === "stop" || eop === "remove" || eop === "extrapolate") hint.endOfPath = eop;
          } else if (ct[0].toLowerCase() === "off" && subSection === "sensor") {
            hint.radarEnabledDefault = false;
          } else if (ct[0].toLowerCase() === "on" && subSection === "sensor") {
            hint.radarEnabledDefault = true;
          } else if (ct[0].toLowerCase() === "network_name" && ct[1] && subSection === "comm") {
            hint.commNet = ct[1];
          } else if (ct[0].toLowerCase() === "quantity" && ct[1] && subSection === "weapon") {
            hint.weaponQty = parseInt(ct[1], 10) || 0;
          }
          i++;
        }
        typeHints.set(tName, hint);
      } else if (kw === "execute" && toks[1]?.toLowerCase() === "at_time") {
        const timeExpr = toks.slice(2, toks.length >= 4 ? toks.length - 1 : toks.length).join(" ") || "10 sec";
        const lastTok = toks[toks.length - 1]?.toLowerCase();
        const timeMode: "absolute" | "relative" = lastTok === "relative" ? "relative" : "absolute";
        const body: string[] = [];
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_execute") {
          body.push(lines[i].text);
          i++;
        }
        scripts.push({
          id: `scr_${scriptSeq++}`,
          mode: "at_time",
          timeExpr,
          timeMode,
          observerEvent: "WEAPON_FIRED",
          title: `定时脚本 #${scriptSeq - 1}`,
          body: body.join("\n"),
        });
      } else if (kw === "observer") {
        let obsEvent = "WEAPON_FIRED";
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_observer") {
          const ot = lines[i].text.split(/\s+/);
          if (ot[0].toLowerCase() === "enable" && ot[1]) obsEvent = ot[1];
          i++;
        }
        scripts.push({
          id: `scr_${scriptSeq++}`,
          mode: "observer",
          timeExpr: "0 sec",
          timeMode: "absolute",
          observerEvent: obsEvent,
          title: `事件观察器: ${obsEvent}`,
          body: "",
        });
      } else if (kw === "platform" && toks.length >= 3) {
        // Skip in Pass 1; handled in Pass 2 after global routes & typeHints are ready
        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_platform") i++;
      } else if (
        !MANAGED_SUBFILES.has(fname) &&
        fname !== "main.txt" &&
        !["sensor", "weapon", "weapon_effects", "radar_signature", "infrared_signature", "comm", "behavior", "processor", "zone", "script", "script_variables"].includes(kw)
      ) {
        unknownTopBlocks.push(lines[i].text);
      }
      i++;
    }
  }

  // Pass 2: parse platform blocks
  for (const [fname, content] of fileEntries) {
    const lines = stripCommentsPreserveLines(fname, content);
    let i = 0;
    while (i < lines.length) {
      const toks = lines[i].text.split(/\s+/);
      if (toks[0].toLowerCase() === "platform" && toks.length >= 3) {
        const pName = toks[1];
        const pType = toks[2];
        const hint = typeHints.get(pType);
        const inferred = inferKindAndDomain(pType, hint?.icon || "");
        let side: SideType = fname.includes("red") ? "red" : fname.includes("neutral") ? "neutral" : "blue";
        let icon = hint?.icon || "f-16";
        let commander = "";
        let heading = "90";
        let lat = "24.350n";
        let lon = "118.650e";
        let alt = inferred.domain === "land" ? "20 m" : inferred.domain === "surface" ? "0 m" : "8000 m";
        let altRef: "msl" | "agl" = inferred.domain === "land" ? "agl" : "msl";
        let speed = hint?.speed || (inferred.domain === "land" ? "0 m/s" : "240 m/s");
        let waypoints: AfsimWaypoint[] = [];
        let loopRoute = false;
        let endOfPath: "extrapolate" | "stop" | "remove" = hint?.endOfPath || "extrapolate";
        const sHint = hint?.radarType ? sensorHints.get(hint.radarType) : undefined;
        let radarEnabled = Boolean(hint?.radarType) && hint?.radarEnabledDefault !== false;
        let radarRange = sHint?.range || "150 km";
        const radarPower = sHint?.power || "45 kW";
        let weaponQty = hint?.weaponQty ?? 0;
        let behaviorTree = "";
        const rawLines: string[] = [];

        i++;
        while (i < lines.length && lines[i].text.toLowerCase() !== "end_platform") {
          const cur = lines[i].text;
          const pt = cur.split(/\s+/);
          const pkw = pt[0].toLowerCase();

          if (pkw === "side" && pt[1]) {
            const s = pt[1].toLowerCase();
            if (s === "blue" || s === "red" || s === "neutral") side = s;
          } else if (pkw === "icon" && pt[1]) {
            icon = pt[1];
          } else if (pkw === "commander" && pt[1]) {
            commander = pt[1];
          } else if (pkw === "heading" && pt[1]) {
            heading = pt[1];
          } else if (pkw === "position" && pt.length >= 3) {
            lat = formatAfsimLat(parseCoordDeg(pt[1]));
            lon = formatAfsimLon(parseCoordDeg(pt[2]));
          } else if (pkw === "altitude" && pt.length >= 3) {
            alt = `${pt[1]} ${pt[2]}`;
            if (pt[3]?.toLowerCase() === "agl" || pt[3]?.toLowerCase() === "msl") {
              altRef = pt[3].toLowerCase() as "msl" | "agl";
            }
          } else if (pkw === "use_route" && pt[1]) {
            const r = globalRoutes.get(pt[1]);
            if (r && r.waypoints.length > 0) {
              lat = r.waypoints[0].lat;
              lon = r.waypoints[0].lon;
              alt = r.waypoints[0].alt;
              altRef = r.waypoints[0].altRef;
              speed = r.waypoints[0].speed;
              waypoints = r.waypoints.slice(1);
              loopRoute = r.loopRoute;
              endOfPath = r.endOfPath;
            }
          } else if (pkw === "route") {
            const body: string[] = [];
            i++;
            while (i < lines.length && lines[i].text.toLowerCase() !== "end_route") {
              body.push(lines[i].text);
              i++;
            }
            const r = parseRouteWaypoints(body);
            if (r.waypoints.length > 0) {
              lat = r.waypoints[0].lat;
              lon = r.waypoints[0].lon;
              alt = r.waypoints[0].alt;
              altRef = r.waypoints[0].altRef;
              speed = r.waypoints[0].speed;
              waypoints = r.waypoints.slice(1);
              loopRoute = r.loopRoute;
              endOfPath = r.endOfPath;
            }
          } else if (pkw === "edit" && pt[1]?.toLowerCase() === "sensor") {
            i++;
            while (i < lines.length && lines[i].text.toLowerCase() !== "end_sensor") {
              const st = lines[i].text.split(/\s+/);
              if (st[0].toLowerCase() === "off") radarEnabled = false;
              else if (st[0].toLowerCase() === "on") radarEnabled = true;
              else if (st[0].toLowerCase() === "maximum_range" && st.length >= 3) {
                radarRange = `${st[1]} ${st[2]}`;
              }
              i++;
            }
          } else if (pkw === "edit" && pt[1]?.toLowerCase() === "weapon") {
            i++;
            while (i < lines.length && lines[i].text.toLowerCase() !== "end_weapon") {
              const wt = lines[i].text.split(/\s+/);
              if (wt[0].toLowerCase() === "quantity" && wt[1]) {
                weaponQty = parseInt(wt[1], 10) || 0;
              }
              i++;
            }
          } else if (pkw === "add" && pt[1]?.toLowerCase() === "processor") {
            const procType = pt[3] || "";
            if (procType.endsWith("_PROC")) {
              behaviorTree = procType.replace(/_PROC$/, "");
            } else {
              rawLines.push(cur);
            }
            i++;
            while (i < lines.length && lines[i].text.toLowerCase() !== "end_processor") {
              if (!procType.endsWith("_PROC")) rawLines.push(lines[i].text);
              i++;
            }
            if (!procType.endsWith("_PROC")) rawLines.push("end_processor");
          } else {
            rawLines.push(cur);
          }
          i++;
        }

        platforms.push({
          name: pName,
          platformType: pType,
          side,
          kind: inferred.kind,
          domain: hint?.domain || inferred.domain,
          icon,
          lat,
          lon,
          alt,
          altRef,
          speed,
          heading,
          waypoints,
          loopRoute,
          endOfPath,
          commander,
          commNet: hint?.commNet || (side === "red" ? "RED_IADS_NET" : "LINK16_NET"),
          radarEnabled,
          radarRange,
          radarPower,
          radarType: hint?.radarType || "",
          weaponType: hint?.weaponType || "",
          weaponQty,
          jammerErp: hint?.jammerErp || "",
          behaviorTree,
          rawLines: rawLines.join("\n"),
        });
      }
      i++;
    }
  }

  if (!rawPassthrough && unknownTopBlocks.length > 0) {
    rawPassthrough = unknownTopBlocks.join("\n");
  }

  const triggerGraph = parseAfsimTriggerGraph(eventsTxt, scripts);
  const effectiveScripts = hasSvarogTriggersMeta(eventsTxt) ? [] : scripts;

  return {
    config,
    platforms,
    zones,
    scripts: effectiveScripts,
    triggerGraph,
    behaviorTrees,
    rawPassthrough,
  };
}
