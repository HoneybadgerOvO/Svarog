import { generateAfsimBehaviorsTxt } from "./btGenerator";
import { parseLengthKm, sanitizeAfsimIdent } from "./coords";
import { generateAfsimTriggerEventsTxt } from "./triggerGenerator";
import type {
  AfsimPlatformDraft,
  AfsimProject,
  AfsimProjectFiles,
  AfsimZoneDraft,
} from "./types";

function renderSignaturesFile(platforms: AfsimPlatformDraft[]): string {
  const seenTypes = new Set<string>();
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Signatures (types/signatures.txt)`,
    `// ============================================================================`,
    ``,
  ];

  for (const p of platforms) {
    const t = sanitizeAfsimIdent(p.platformType, "GENERIC_TYPE");
    if (seenTypes.has(t)) continue;
    seenTypes.add(t);

    const rcs =
      p.domain === "surface"
        ? "150.0 m2"
        : p.domain === "subsurface"
          ? "1.0 m2"
          : p.domain === "land"
            ? "20.0 m2"
            : p.kind === "aew" || p.kind === "tanker"
              ? "35.0 m2"
              : "3.0 m2";
    const ir = p.domain === "air" ? "220.0 w/sr" : p.domain === "surface" ? "450.0 w/sr" : "40.0 w/sr";

    blocks.push(
      `radar_signature ${t}_RADAR_SIG`,
      `   constant ${rcs}`,
      `end_radar_signature`,
      ``,
      `infrared_signature ${t}_IR_SIG`,
      `   constant ${ir}`,
      `end_infrared_signature`,
      ``
    );
  }
  return blocks.join("\n");
}

function renderSensorsFile(platforms: AfsimPlatformDraft[]): string {
  const seen = new Set<string>();
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Sensors (types/sensors.txt)`,
    `// ============================================================================`,
    ``,
  ];

  for (const p of platforms) {
    if (!p.radarEnabled && !p.radarType) continue;
    const sName = sanitizeAfsimIdent(p.radarType || `${p.platformType}_RADAR`, "GENERIC_RADAR");
    if (seen.has(sName)) continue;
    seen.add(sName);

    const rng = p.radarRange || "150 km";
    const pwr = p.radarPower || "45 kW";
    const rngKm = parseLengthKm(rng) || 150;

    if (p.domain === "subsurface" || sName.toUpperCase().includes("SONAR")) {
      blocks.push(
        `sensor ${sName} WSF_PASSIVE_SENSOR`,
        `   frame_time 5.0 sec`,
        `   maximum_range ${rngKm.toFixed(0)} km`,
        `   reports_location`,
        `   reports_bearing`,
        `end_sensor`,
        ``
      );
    } else {
      blocks.push(
        `sensor ${sName} WSF_RADAR_SENSOR`,
        `   frame_time 2.0 sec`,
        `   maximum_range ${rng}`,
        `   one_m2_detect_range ${Math.max(20, Math.round(rngKm * 0.75))} km`,
        `   transmitter`,
        `      power ${pwr}`,
        `      frequency 9.5 ghz`,
        `      antenna_gain 34 db`,
        `   end_transmitter`,
        `   receiver`,
        `      bandwidth 2.0 mhz`,
        `      noise_figure 3.0 db`,
        `   end_receiver`,
        `   swerling_case 1`,
        `   probability_of_false_alarm 1.0e-6`,
        `   reports_location`,
        `   reports_velocity`,
        `   reports_side`,
        `end_sensor`,
        ``
      );
    }
  }
  return blocks.join("\n");
}

function renderWeaponsFile(platforms: AfsimPlatformDraft[]): string {
  const seenWeapons = new Set<string>();
  const seenJammers = new Set<string>();
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Weapons & Jammers (types/weapons.txt)`,
    `// ============================================================================`,
    ``,
    `weapon_effects SVAROG_DEFAULT_LETHALITY WSF_SPHERICAL_LETHALITY`,
    `   allow_incidental_damage false`,
    `   minimum_radius 0 m`,
    `   maximum_radius 60 m`,
    `   threshold_damage 0.5`,
    `end_weapon_effects`,
    ``,
  ];

  for (const p of platforms) {
    if (p.weaponType && p.weaponQty > 0) {
      const wName = sanitizeAfsimIdent(p.weaponType, "GENERIC_MISSILE");
      if (!seenWeapons.has(wName)) {
        seenWeapons.add(wName);
        const mslType = `${wName}_MSL_TYPE`;
        const isTorp = wName.toUpperCase().includes("TORP") || wName.toUpperCase().includes("MK48");
        const isAscm = wName.toUpperCase().includes("ASCM") || wName.toUpperCase().includes("YJ") || wName.toUpperCase().includes("JASSM");
        const mslDomain = isTorp ? "subsurface" : "air";
        const mslSpeed = isTorp ? "28 m/s" : isAscm ? "310 m/s" : "1100 m/s";
        const mslRange = isTorp ? "45 km" : isAscm ? "220 km" : "120 km";

        blocks.push(
          `platform_type ${mslType} WSF_PLATFORM`,
          `   spatial_domain ${mslDomain}`,
          `   icon missile`,
          `   mover WSF_STRAIGHT_LINE_MOVER`,
          `      maximum_speed ${mslSpeed}`,
          `      maximum_lateral_acceleration 25.0 g`,
          `      guidance_mode lead_pursuit`,
          `   end_mover`,
          `   processor fuse WSF_AIR_TARGET_FUSE`,
          `      max_time_of_flight_to_detonate 180 sec`,
          `   end_processor`,
          `end_platform_type`,
          ``,
          `weapon ${wName} WSF_EXPLICIT_WEAPON`,
          `   launched_platform_type ${mslType}`,
          `   weapon_effects SVAROG_DEFAULT_LETHALITY`,
          `   quantity ${Math.max(1, p.weaponQty)}`,
          `   maximum_range ${mslRange}`,
          `   firing_delay 2.0 sec`,
          `end_weapon`,
          ``
        );
      }
    }

    if (p.jammerErp) {
      const jName = `${sanitizeAfsimIdent(p.platformType, "EW")}_JAMMER`;
      if (!seenJammers.has(jName)) {
        seenJammers.add(jName);
        blocks.push(
          `weapon ${jName} WSF_RF_JAMMER`,
          `   transmitter`,
          `      power ${p.jammerErp}`,
          `      frequency 9.5 ghz`,
          `      bandwidth 40 mhz`,
          `   end_transmitter`,
          `end_weapon`,
          ``
        );
      }
    }
  }
  return blocks.join("\n");
}

function renderPlatformTypesFile(platforms: AfsimPlatformDraft[]): string {
  const seen = new Set<string>();
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Platform Types (types/platform_types.txt)`,
    `// ============================================================================`,
    ``,
    `comm SVAROG_TACTICAL_COMM WSF_COMM_TRANSCEIVER`,
    `   network_name LINK16_NET`,
    `   transfer_rate 256 kbits/sec`,
    `end_comm`,
    ``,
  ];

  for (const p of platforms) {
    const tName = sanitizeAfsimIdent(p.platformType, "GENERIC_TYPE");
    if (seen.has(tName)) continue;
    seen.add(tName);

    const lines: string[] = [
      `platform_type ${tName} WSF_PLATFORM`,
      `   spatial_domain ${p.domain}`,
      `   icon ${p.icon || "f-16"}`,
      `   radar_signature ${tName}_RADAR_SIG`,
      `   infrared_signature ${tName}_IR_SIG`,
    ];

    if (p.domain === "air") {
      lines.push(
        `   mover WSF_AIR_MOVER`,
        `      default_radial_acceleration 5.0 g`,
        `      default_linear_acceleration 1.5 g`,
        `      maximum_speed ${p.speed || "260 m/s"}`,
        `   end_mover`
      );
    } else if (p.domain === "surface") {
      lines.push(
        `   mover WSF_SURFACE_MOVER`,
        `      maximum_speed ${p.speed || "15 m/s"}`,
        `   end_mover`
      );
    } else if (p.domain === "subsurface") {
      lines.push(
        `   mover WSF_SUBSURFACE_MOVER`,
        `      maximum_speed ${p.speed || "10 m/s"}`,
        `   end_mover`
      );
    }

    lines.push(
      `   comm tactical_comm SVAROG_TACTICAL_COMM`,
      `      network_name ${sanitizeAfsimIdent(p.commNet || "LINK16_NET", "LINK16_NET")}`,
      `   end_comm`
    );

    if (p.radarEnabled && p.radarType) {
      const sName = sanitizeAfsimIdent(p.radarType, "GENERIC_RADAR");
      lines.push(`   sensor primary_radar ${sName}`, `      on`, `   end_sensor`);
    }

    if (p.weaponType && p.weaponQty > 0) {
      const wName = sanitizeAfsimIdent(p.weaponType, "GENERIC_MISSILE");
      lines.push(`   weapon primary_wpn ${wName}`, `      quantity ${p.weaponQty}`, `   end_weapon`);
    }

    if (p.jammerErp) {
      lines.push(`   weapon ecm_jammer ${tName}_JAMMER`, `      on`, `   end_weapon`);
    }

    lines.push(
      `   processor track_mgr WSF_TRACK_PROCESSOR`,
      `      purge_interval 60 sec`,
      `   end_processor`,
      `end_platform_type`,
      ``
    );

    blocks.push(...lines);
  }
  return blocks.join("\n");
}

function renderRoutesFile(platforms: AfsimPlatformDraft[]): string {
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Routes (routes/routes.txt)`,
    `// ============================================================================`,
    ``,
  ];

  let count = 0;
  for (const p of platforms) {
    if (p.waypoints.length === 0) continue;
    count++;
    const pName = sanitizeAfsimIdent(p.name, "UNIT");
    const routeName = `RT_${pName}`;
    blocks.push(`route ${routeName}`);
    if (p.loopRoute) {
      blocks.push(`   label START`);
    }
    blocks.push(
      `   position ${p.lat} ${p.lon} altitude ${p.alt} ${p.altRef} speed ${p.speed || "240 m/s"}`
    );
    p.waypoints.forEach((wp, idx) => {
      if (wp.label) {
        blocks.push(`   label ${sanitizeAfsimIdent(wp.label, `WP_${idx + 1}`)}`);
      }
      blocks.push(
        `   position ${wp.lat} ${wp.lon} altitude ${wp.alt || p.alt} ${wp.altRef || p.altRef} speed ${wp.speed || p.speed || "240 m/s"}`
      );
    });
    if (p.loopRoute) {
      blocks.push(`   goto START`);
    } else {
      blocks.push(`   end_of_path ${p.endOfPath || "extrapolate"}`);
    }
    blocks.push(`end_route`, ``);
  }

  if (count === 0) {
    blocks.push(`// (当前场景暂无多航路点平台)`, ``);
  }
  return blocks.join("\n");
}

function renderPlatformBlock(p: AfsimPlatformDraft, btNames: Set<string>): string[] {
  const pName = sanitizeAfsimIdent(p.name, "UNIT");
  const pType = sanitizeAfsimIdent(p.platformType, "GENERIC_TYPE");
  const lines: string[] = [
    `platform ${pName} ${pType}`,
    `   side ${p.side}`,
  ];
  if (p.icon) {
    lines.push(`   icon ${p.icon}`);
  }
  if (p.commander) {
    lines.push(`   commander ${sanitizeAfsimIdent(p.commander, p.commander)}`);
  }
  if (p.heading) {
    lines.push(`   heading ${p.heading} deg`);
  }

  if (p.waypoints.length > 0) {
    lines.push(`   use_route RT_${pName}`);
  } else {
    lines.push(`   position ${p.lat} ${p.lon}`);
    lines.push(`   altitude ${p.alt || "0 m"} ${p.altRef || "msl"}`);
  }

  if (!p.radarEnabled && p.radarType) {
    lines.push(`   edit sensor primary_radar`, `      off`, `   end_sensor`);
  } else if (p.radarEnabled && p.radarRange) {
    lines.push(`   edit sensor primary_radar`, `      maximum_range ${p.radarRange}`, `   end_sensor`);
  }

  if (p.weaponType && p.weaponQty >= 0) {
    lines.push(`   edit weapon primary_wpn`, `      quantity ${p.weaponQty}`, `   end_weapon`);
  }

  if (p.behaviorTree) {
    const btSafe = sanitizeAfsimIdent(p.behaviorTree, p.behaviorTree);
    if (btNames.has(btSafe)) {
      lines.push(`   add processor bt_${btSafe} ${btSafe}_PROC`, `   end_processor`);
    } else {
      lines.push(`   // External behavior_tree reference: ${p.behaviorTree}`);
    }
  }

  if (p.rawLines && p.rawLines.trim()) {
    for (const rl of p.rawLines.split(/\r?\n/)) {
      if (rl.trim()) lines.push(`   ${rl.trim()}`);
    }
  }

  lines.push(`end_platform`, ``);
  return lines;
}

function renderForcesFile(
  title: string,
  platforms: AfsimPlatformDraft[],
  btNames: Set<string>
): string {
  const lines: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Forces: ${title}`,
    `// ============================================================================`,
    ``,
  ];
  if (platforms.length === 0) {
    lines.push(`// (本阵营暂无兵力)`, ``);
    return lines.join("\n");
  }
  for (const p of platforms) {
    lines.push(...renderPlatformBlock(p, btNames));
  }
  return lines.join("\n");
}

function renderSimulationConfigFile(project: AfsimProject): string {
  const c = project.config;
  const lines: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Simulation Control (config/simulation.txt)`,
    `// ============================================================================`,
    ``,
    `start_date ${c.startDate || "jun 1 2026"}`,
    `start_time ${c.startTime || "08:00:00.000"}`,
    `end_time ${c.endTime || "600 sec"}`,
    `random_seed ${Number.isFinite(c.randomSeed) ? c.randomSeed : 42}`,
    ``,
  ];

  if (c.enableEventPipe) {
    lines.push(
      `event_pipe`,
      `   file ${c.eventPipeFile || `output/${sanitizeAfsimIdent(c.projectName, "scenario")}.aer`}`,
      `end_event_pipe`,
      ``
    );
  }

  if (c.enableEventOutput) {
    lines.push(
      `event_output`,
      `   file ${c.eventOutputFile || `output/${sanitizeAfsimIdent(c.projectName, "scenario")}.evt`}`,
      `   enable PLATFORM_ADDED`,
      `   enable PLATFORM_DELETED`,
      `   enable SENSOR_TRACK_INITIATED`,
      `   enable WEAPON_FIRED`,
      `   enable WEAPON_HIT`,
      `   enable WEAPON_MISSED`,
      `end_event_output`,
      ``
    );
  }

  return lines.join("\n");
}

function renderZonesFile(zones: AfsimZoneDraft[]): string {
  const blocks: string[] = [
    `// ============================================================================`,
    `// Svarog Generated AFSIM 2.9 Tactical Zones (zones/zones.txt)`,
    `// ============================================================================`,
    ``,
  ];
  if (zones.length === 0) {
    blocks.push(`// (当前场景暂无自定义战术区域 Zone)`, ``);
    return blocks.join("\n");
  }

  for (const z of zones) {
    const zName = sanitizeAfsimIdent(z.name, "ZONE_1");
    blocks.push(`// @svarog-zone side=${z.side} color=${z.color}`);
    blocks.push(`zone ${zName}`);
    if (z.shape === "circular") {
      blocks.push(`   circular`);
      blocks.push(`   position ${z.centerLat} ${z.centerLon}`);
      blocks.push(`   maximum_radius ${Math.max(1, z.radiusKm)} km`);
    } else {
      blocks.push(`   polygonal`);
      blocks.push(`   lat_lon`);
      for (const pt of z.points) {
        blocks.push(`   point ${pt.lat} ${pt.lon}`);
      }
    }
    if (z.minAlt) {
      blocks.push(`   minimum_altitude ${z.minAlt} ${z.altRef || "msl"}`);
    }
    if (z.maxAlt) {
      blocks.push(`   maximum_altitude ${z.maxAlt} ${z.altRef || "msl"}`);
    }
    blocks.push(`end_zone`, ``);
  }
  return blocks.join("\n");
}

export function generateAfsimProjectFiles(project: AfsimProject): AfsimProjectFiles {
  const c = project.config;
  const isStandalone = c.exportMode === "standalone_modular";
  const btNames = new Set(project.behaviorTrees.map((t) => sanitizeAfsimIdent(t.name, t.name)));

  const bluePlatforms = project.platforms.filter((p) => p.side === "blue");
  const redPlatforms = project.platforms.filter((p) => p.side === "red");
  const neutralPlatforms = project.platforms.filter((p) => p.side === "neutral");

  const files: AfsimProjectFiles = {};

  if (isStandalone) {
    files["types/signatures.txt"] = renderSignaturesFile(project.platforms);
    files["types/sensors.txt"] = renderSensorsFile(project.platforms);
    files["types/weapons.txt"] = renderWeaponsFile(project.platforms);
    files["types/platform_types.txt"] = renderPlatformTypesFile(project.platforms);
  }

  files["behaviors/behaviors.txt"] = generateAfsimBehaviorsTxt(project.behaviorTrees);
  files["zones/zones.txt"] = renderZonesFile(project.zones || []);
  files["routes/routes.txt"] = renderRoutesFile(project.platforms);
  files["forces/blue_platforms.txt"] = renderForcesFile("BLUFOR (蓝方)", bluePlatforms, btNames);
  files["forces/red_platforms.txt"] = renderForcesFile("OPFOR (红方)", redPlatforms, btNames);
  if (neutralPlatforms.length > 0) {
    files["forces/neutral_platforms.txt"] = renderForcesFile("NEUTRAL (中立方)", neutralPlatforms, btNames);
  }
  files["scripts/events.txt"] = generateAfsimTriggerEventsTxt(
    project.triggerGraph || { nodes: [] },
    project.scripts,
    project.rawPassthrough
  );
  files["config/simulation.txt"] = renderSimulationConfigFile(project);

  const mainLines: string[] = [
    `// ============================================================================`,
    `// Svarog AFSIM 2.9 Modular Scenario Entry: ${c.projectName}`,
    `// Export Mode: ${c.exportMode}`,
    `// ============================================================================`,
    ``,
    `file_path .`,
    ...c.externalFilePaths.filter((p) => p.trim()).map((p) => `file_path ${p.trim()}`),
    ``,
  ];

  if (c.externalIncludes.length > 0) {
    mainLines.push(`// External library includes`);
    for (const inc of c.externalIncludes.filter((x) => x.trim())) {
      mainLines.push(`include_once ${inc.trim()}`);
    }
    mainLines.push(``);
  }

  mainLines.push(`// Modular scenario includes (ordered by AFSIM dependency)`);
  if (isStandalone) {
    mainLines.push(
      `include_once types/signatures.txt`,
      `include_once types/sensors.txt`,
      `include_once types/weapons.txt`
    );
  }
  mainLines.push(`include_once behaviors/behaviors.txt`);
  if (isStandalone) {
    mainLines.push(`include_once types/platform_types.txt`);
  }
  mainLines.push(
    `include_once zones/zones.txt`,
    `include_once routes/routes.txt`,
    `include_once forces/blue_platforms.txt`,
    `include_once forces/red_platforms.txt`
  );
  if (neutralPlatforms.length > 0) {
    mainLines.push(`include_once forces/neutral_platforms.txt`);
  }
  mainLines.push(
    `include_once scripts/events.txt`,
    `include_once config/simulation.txt`,
    ``
  );

  files["main.txt"] = mainLines.join("\n");
  return files;
}
