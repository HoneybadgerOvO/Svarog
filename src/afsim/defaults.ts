import { makeAfsimBtTemplate } from "./btGenerator";
import { assetToPlatformDraft, BUILTIN_AFSIM_ASSETS } from "./catalog";
import { makeTriggerTemplate } from "./triggerGenerator";
import type { AfsimProject } from "./types";

export function createDefaultAfsimProject(): AfsimProject {
  const f16 = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[0], "blue", 24.32, 118.45, 1);
  f16.name = "Blue_F16C_Lead";
  f16.commander = "Blue_E2D_C2";
  f16.waypoints = [
    { lat: "24.380n", lon: "118.920e", alt: "8500 m", altRef: "msl", speed: "260 m/s" },
    { lat: "24.440n", lon: "119.380e", alt: "8500 m", altRef: "msl", speed: "270 m/s" },
  ];

  const sead = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[1], "blue", 24.16, 118.55, 2);
  sead.name = "Blue_F16CJ_SEAD";
  sead.commander = "Blue_E2D_C2";
  sead.waypoints = [
    { lat: "24.200n", lon: "119.050e", alt: "7500 m", altRef: "msl", speed: "255 m/s" },
    { lat: "24.320n", lon: "119.550e", alt: "7500 m", altRef: "msl", speed: "255 m/s" },
  ];

  const e2d = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[6], "blue", 24.28, 118.05, 3);
  e2d.name = "Blue_E2D_C2";
  e2d.loopRoute = true;
  e2d.waypoints = [
    { lat: "24.520n", lon: "118.120e", alt: "9000 m", altRef: "msl", speed: "180 m/s" },
    { lat: "24.280n", lon: "118.220e", alt: "9000 m", altRef: "msl", speed: "180 m/s" },
  ];

  const j16 = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[4], "red", 24.48, 120.22, 4);
  j16.name = "Red_J16_CAP";
  j16.commander = "Red_EW_North";
  j16.waypoints = [
    { lat: "24.460n", lon: "119.820e", alt: "9000 m", altRef: "msl", speed: "265 m/s" },
    { lat: "24.390n", lon: "119.520e", alt: "9000 m", altRef: "msl", speed: "265 m/s" },
  ];

  const sa10 = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[13], "red", 24.36, 120.42, 5);
  sa10.name = "Red_SA10_Battery";
  sa10.commander = "Red_EW_North";

  const ew = assetToPlatformDraft(BUILTIN_AFSIM_ASSETS[15], "red", 24.64, 120.52, 6);
  ew.name = "Red_EW_North";

  return {
    config: {
      projectName: "strait_air_defense_demo",
      exportMode: "standalone_modular",
      startDate: "jun 1 2026",
      startTime: "08:00:00.000",
      endTime: "600 sec",
      randomSeed: 42,
      enableEventPipe: true,
      eventPipeFile: "output/strait_air_defense_demo.aer",
      enableEventOutput: true,
      eventOutputFile: "output/strait_air_defense_demo.evt",
      externalFilePaths: [],
      externalIncludes: [],
    },
    platforms: [f16, sead, e2d, j16, sa10, ew],
    zones: [
      {
        name: "CAP_Zone_Blue",
        shape: "circular",
        side: "blue",
        color: "#38bdf8",
        centerLat: "24.360n",
        centerLon: "118.880e",
        radiusKm: 45,
        points: [],
        minAlt: "4000 m",
        maxAlt: "13000 m",
        altRef: "msl",
      },
      {
        name: "SAM_MEZ_Red",
        shape: "polygonal",
        side: "red",
        color: "#f87171",
        centerLat: "24.400n",
        centerLon: "120.400e",
        radiusKm: 80,
        points: [
          { lat: "24.780n", lon: "119.900e" },
          { lat: "24.780n", lon: "120.720e" },
          { lat: "23.950n", lon: "120.720e" },
          { lat: "23.950n", lon: "119.900e" },
        ],
        minAlt: "0 m",
        maxAlt: "20000 m",
        altRef: "msl",
      },
    ],
    scripts: [],
    triggerGraph: makeTriggerTemplate("ew_and_emcon"),
    behaviorTrees: [
      makeAfsimBtTemplate("bvr_crank_drag"),
      makeAfsimBtTemplate("sead_wild_weasel"),
      makeAfsimBtTemplate("iads_defend"),
    ],
    rawPassthrough: "",
  };
}

export function createBlankAfsimProject(projectName = "new_afsim_scenario"): AfsimProject {
  const safeName = projectName.trim() || "new_afsim_scenario";
  return {
    config: {
      projectName: safeName,
      exportMode: "standalone_modular",
      startDate: "jun 1 2026",
      startTime: "08:00:00.000",
      endTime: "600 sec",
      randomSeed: 42,
      enableEventPipe: true,
      eventPipeFile: `output/${safeName}.aer`,
      enableEventOutput: true,
      eventOutputFile: `output/${safeName}.evt`,
      externalFilePaths: [],
      externalIncludes: [],
    },
    platforms: [],
    zones: [],
    scripts: [],
    triggerGraph: { nodes: [] },
    behaviorTrees: [makeAfsimBtTemplate("bvr_crank_drag")],
    rawPassthrough: "",
  };
}
