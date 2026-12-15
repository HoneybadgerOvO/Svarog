import assert from "node:assert/strict";
import test from "node:test";
import { generateAfsimBehaviorsTxt, makeAfsimBtTemplate, parseAfsimBehaviorsTxt } from "../src/afsim/btGenerator";
import {
  OFFLINE_BORDERS_GEOJSON,
  OFFLINE_COASTLINES_GEOJSON,
  OFFLINE_GRATICULE_GEOJSON,
} from "../src/afsim/coastlines";
import { formatAfsimLat, formatAfsimLon, parseCoordDeg } from "../src/afsim/coords";
import { createDefaultAfsimProject } from "../src/afsim/defaults";
import { generateFormationWingmen } from "../src/afsim/formations";
import { generateAfsimProjectFiles } from "../src/afsim/generator";
import { parseAfsimProjectFiles } from "../src/afsim/parser";
import {
  applyDoeCaseToProject,
  buildDesignMatrixCsv,
  buildResultsSummaryCsv,
  type DoeCaseResult,
  estimateDoeRunCount,
  generateDoeCases,
  makeDoePreset,
} from "../src/afsim/doe";
import { generateAfsimTriggerEventsTxt, makeTriggerTemplate } from "../src/afsim/triggerGenerator";

test("parses decimal and DMS AFSIM coordinates accurately", () => {
  assert.ok(Math.abs(parseCoordDeg("24.35n") - 24.35) < 1e-6);
  assert.ok(Math.abs(parseCoordDeg("118.65w") - -118.65) < 1e-6);
  assert.ok(Math.abs(parseCoordDeg("24:21:00n") - 24.35) < 1e-4);
  assert.ok(Math.abs(parseCoordDeg("118:39:00e") - 118.65) < 1e-4);
  assert.equal(formatAfsimLat(24.35), "24.350n");
  assert.equal(formatAfsimLon(-118.65), "118.650w");
});

test("generates modular main.txt connecting ordered subfiles", () => {
  const project = createDefaultAfsimProject();
  const files = generateAfsimProjectFiles(project);

  const expectedFiles = [
    "main.txt",
    "types/signatures.txt",
    "types/sensors.txt",
    "types/weapons.txt",
    "types/platform_types.txt",
    "behaviors/behaviors.txt",
    "zones/zones.txt",
    "routes/routes.txt",
    "forces/blue_platforms.txt",
    "forces/red_platforms.txt",
    "scripts/events.txt",
    "config/simulation.txt",
  ];
  for (const f of expectedFiles) {
    assert.ok(f in files, `Missing generated file ${f}`);
  }

  const main = files["main.txt"];
  assert.ok(main.includes("file_path ."));
  assert.ok(main.includes("include_once types/signatures.txt"));
  assert.ok(main.includes("include_once types/platform_types.txt"));
  assert.ok(main.includes("include_once routes/routes.txt"));
  assert.ok(main.includes("include_once forces/blue_platforms.txt"));
  assert.ok(main.includes("include_once config/simulation.txt"));

  const sigIdx = main.indexOf("types/signatures.txt");
  const ptIdx = main.indexOf("types/platform_types.txt");
  const rtIdx = main.indexOf("routes/routes.txt");
  const blueIdx = main.indexOf("forces/blue_platforms.txt");
  assert.ok(sigIdx < ptIdx && ptIdx < rtIdx && rtIdx < blueIdx, "Include ordering must satisfy AFSIM dependencies");
});

test("generates multi-waypoint routes with loop patrol and mover at_end_of_path", () => {
  const project = createDefaultAfsimProject();
  const files = generateAfsimProjectFiles(project);
  const routes = files["routes/routes.txt"];
  const ptypes = files["types/platform_types.txt"];

  assert.ok(routes.includes("route RT_Blue_F16C_Lead"));
  assert.ok(!routes.includes("end_of_path extrapolate"));
  assert.ok(ptypes.includes("at_end_of_path extrapolate"));
  assert.ok(routes.includes("route RT_Blue_E2D_C2"));
  assert.ok(routes.includes("label START"));
  assert.ok(routes.includes("goto START"));
});

test("round-trips modular AFSIM project files without losing platforms, routes, or raw passthrough", () => {
  const original = createDefaultAfsimProject();
  original.rawPassthrough = "// custom user WSF block\naux_data\n   string theatre = \"Strait\"\nend_aux_data";
  original.config.externalFilePaths = ["../shared_lib"];
  original.config.externalIncludes = ["common/radar_defs.txt"];

  const files = generateAfsimProjectFiles(original);
  const parsed = parseAfsimProjectFiles(files, original.config.projectName);

  assert.equal(parsed.platforms.length, original.platforms.length);
  assert.equal(parsed.config.endTime, original.config.endTime);
  assert.equal(parsed.config.randomSeed, original.config.randomSeed);
  assert.deepEqual(parsed.config.externalFilePaths, ["../shared_lib"]);
  assert.deepEqual(parsed.config.externalIncludes, ["common/radar_defs.txt"]);
  assert.ok(parsed.rawPassthrough.includes("theatre = \"Strait\""));

  const lead = parsed.platforms.find((p) => p.name === "Blue_F16C_Lead");
  assert.ok(lead, "Blue_F16C_Lead should exist after round-trip");
  assert.equal(lead?.waypoints.length, 2);
  assert.equal(lead?.commander, "Blue_E2D_C2");

  const e2d = parsed.platforms.find((p) => p.name === "Blue_E2D_C2");
  assert.ok(e2d, "Blue_E2D_C2 should exist");
  assert.equal(e2d?.loopRoute, true);
  assert.equal(parsed.scripts.length, original.scripts.length);
});

test("losslessly round-trips behavior trees via AFSIM behaviors.txt", () => {
  const t1 = makeAfsimBtTemplate("bvr_crank_drag");
  const t2 = makeAfsimBtTemplate("sead_wild_weasel");
  const txt = generateAfsimBehaviorsTxt([t1, t2]);

  assert.ok(txt.includes("behavior bvr_crank_drag__b_rwr"));
  assert.ok(txt.includes("processor bvr_crank_drag_PROC WSF_SCRIPT_PROCESSOR"));
  assert.ok(txt.includes("behavior_tree"));
  assert.ok(!txt.includes("return Success()"), "AFSIM 2.9 execute blocks must not call non-existent Success()");

  const parsed = parseAfsimBehaviorsTxt(txt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "bvr_crank_drag");
  assert.equal(parsed[0].nodes.length, t1.nodes.length);
  assert.equal(parsed[1].name, "sead_wild_weasel");
});

test("generates tactical formation wingmen with offset positions and routes", () => {
  const proj = createDefaultAfsimProject();
  const lead = proj.platforms[0];
  const existing = new Set(proj.platforms.map((p) => p.name));
  const wingmen = generateFormationWingmen(lead, "wedge", 3, 5, existing);

  assert.equal(wingmen.length, 3);
  for (const w of wingmen) {
    assert.equal(w.commander, lead.name);
    assert.equal(w.waypoints.length, lead.waypoints.length);
    assert.ok(`${w.lat},${w.lon}` !== `${lead.lat},${lead.lon}`);
  }
});

test("round-trips circular and polygonal AFSIM zones losslessly", () => {
  const proj = createDefaultAfsimProject();
  const files = generateAfsimProjectFiles(proj);
  assert.ok(files["main.txt"].includes("include_once zones/zones.txt"));
  assert.ok(files["zones/zones.txt"].includes("zone CAP_Zone_Blue"));
  assert.ok(files["zones/zones.txt"].includes("zone SAM_MEZ_Red"));

  const parsed = parseAfsimProjectFiles(files, proj.config.projectName);
  assert.equal(parsed.zones.length, 2);
  const cap = parsed.zones.find((z) => z.name === "CAP_Zone_Blue");
  const mez = parsed.zones.find((z) => z.name === "SAM_MEZ_Red");
  assert.ok(cap && cap.shape === "circular" && cap.radiusKm === 45);
  assert.ok(mez && mez.shape === "polygonal" && mez.points.length === 4);
});

test("compiles and round-trips visual trigger graphs into scripts/events.txt", () => {
  const proj = createDefaultAfsimProject();
  const zoneAmbush = makeTriggerTemplate("zone_ambush", proj.platforms, proj.zones);
  const merged = {
    nodes: [...proj.triggerGraph.nodes, ...zoneAmbush.nodes.map((n) => ({ ...n, id: `za_${n.id}`, next: n.next.map((c) => `za_${c}`) }))],
  };
  const txt = generateAfsimTriggerEventsTxt(merged, [], "");

  assert.ok(txt.includes("script_variables"));
  assert.ok(txt.includes("execute at_time 15 sec absolute"));
  assert.ok(txt.includes("execute at_interval_of 5 sec"));
  assert.ok(txt.includes("WithinZone(\"SAM_MEZ_Red\")"));
  assert.ok(txt.includes("WsfSimulation.ExecuteAtTime("));
  assert.ok(txt.includes("observer"));
  assert.ok(txt.includes("script void svarog_on_WEAPON_FIRED_tr_obs(WsfWeaponEngagement aWeaponEngagement, WsfTrack aTargetTrack)"));
  assert.ok(txt.includes("@svarog-triggers-meta"));

  const files = generateAfsimProjectFiles(proj);
  assert.ok(!files["types/sensors.txt"].includes("antenna_gain "));
  assert.ok(files["types/sensors.txt"].includes("antenna_pattern SVAROG_RADAR_ANTENNA"));
  assert.ok(files["types/weapons.txt"].includes("incidental_damage_allowed false"));
  assert.ok(files["types/weapons.txt"].includes("average_speed "));
  assert.ok(!files["zones/zones.txt"].includes("minimum_altitude 0 m msl"));

  const parsed = parseAfsimProjectFiles(files, proj.config.projectName);
  assert.equal(parsed.triggerGraph.nodes.length, proj.triggerGraph.nodes.length);
  assert.equal(parsed.scripts.length, 0);

  // Verify EMCON platform keeps radarType on round-trip
  proj.platforms[5].radarEnabled = false;
  const emconFiles = generateAfsimProjectFiles(proj);
  const parsedEmcon = parseAfsimProjectFiles(emconFiles, proj.config.projectName);
  const redEw = parsedEmcon.platforms.find((p) => p.name === "Red_EW_North");
  assert.ok(redEw && redEw.radarEnabled === false && redEw.radarType !== "");

  // Verify offline global Warlock map assets
  assert.ok(OFFLINE_COASTLINES_GEOJSON.features.length > 500);
  assert.ok(OFFLINE_BORDERS_GEOJSON.features.length === 1);
  assert.ok(OFFLINE_GRATICULE_GEOJSON.features.length >= 30);
});

test("generates DOE matrices across all 5 sampling methods and injects parameters cleanly", () => {
  const proj = createDefaultAfsimProject();

  const bvr = makeDoePreset("bvr_sweep", proj);
  const bvrCases = generateDoeCases(bvr);
  assert.equal(bvrCases.length, estimateDoeRunCount(bvr));
  assert.equal(bvrCases.length, 18); // 3 radar x 3 ammo x 2 replicates

  const sead = makeDoePreset("sead_emcon", proj);
  const seadCases = generateDoeCases(sead);
  assert.equal(seadCases.length, estimateDoeRunCount(sead));
  assert.equal(seadCases.length, 14); // (4 + 3) * 2 replicates

  const lhs = makeDoePreset("aew_radar_trade", proj);
  const lhsCases = generateDoeCases(lhs);
  assert.equal(lhsCases.length, 12);

  const mc = makeDoePreset("mc_baseline", proj);
  const mcCases = generateDoeCases(mc);
  assert.equal(mcCases.length, 16);

  const taguchiCfg = { ...bvr, method: "taguchi" as const, replicates: 1 };
  const taguchiCases = generateDoeCases(taguchiCfg);
  assert.equal(taguchiCases.length, estimateDoeRunCount(taguchiCfg));
  assert.equal(taguchiCases.length, 9);

  // Unique seeds and non-mutating case injection
  const seeds = new Set(bvrCases.map((c) => c.seed));
  assert.equal(seeds.size, bvrCases.length);

  const baseRadar = proj.platforms[0].radarRange;
  const patched = applyDoeCaseToProject(proj, bvrCases[0], bvr.factors);
  assert.equal(proj.platforms[0].radarRange, baseRadar);
  assert.equal(patched.config.randomSeed, bvrCases[0].seed);
  assert.equal(patched.config.eventOutputFile, "output/case_001.evt");
  assert.equal(patched.config.enableEventOutput, true);

  const matrixCsv = buildDesignMatrixCsv(bvr.factors, bvrCases);
  assert.ok(matrixCsv.startsWith("case_id,case_index,seed,f_radar_rng,f_wpn_qty"));
  assert.equal(matrixCsv.split("\n").length, 19);

  const dummyRes: DoeCaseResult[] = [
    {
      case_id: "case_001",
      case_index: 1,
      seed: bvrCases[0].seed,
      ok: true,
      exit_code: 0,
      duration_ms: 120,
      kpis: {
        blue_losses: 0,
        red_losses: 1,
        weapon_fired: 2,
        weapon_hits: 1,
        weapon_missed: 1,
        pk_rate: 0.5,
        first_detect_sec: 42.5,
        total_events: 15,
      },
    },
  ];
  const resCsv = buildResultsSummaryCsv(bvr.factors, bvrCases.slice(0, 1), dummyRes);
  assert.ok(resCsv.includes("pk_rate"));
  assert.ok(resCsv.includes("0.5000"));
  assert.ok(resCsv.includes("42.50"));
});
