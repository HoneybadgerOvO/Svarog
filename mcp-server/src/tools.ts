import * as fs from "node:fs";
import * as path from "node:path";
import { makeAfsimBtTemplate } from "../../src/afsim/btGenerator";
import { assetToPlatformDraft, BUILTIN_AFSIM_ASSETS } from "../../src/afsim/catalog";
import { formatAfsimLat, formatAfsimLon, parseCoordDeg, sanitizeAfsimIdent } from "../../src/afsim/coords";
import { createBlankAfsimProject, createDefaultAfsimProject } from "../../src/afsim/defaults";
import {
  applyDoeCaseToProject,
  buildDesignMatrixCsv,
  generateDoeCases,
  makeDoePreset,
  type DoeExperimentConfig,
  type DoeMethod,
} from "../../src/afsim/doe";
import { generateFormationWingmen, type FormationPattern } from "../../src/afsim/formations";
import { generateAfsimProjectFiles } from "../../src/afsim/generator";
import { autoLayoutTriggerNodes, makeTriggerTemplate } from "../../src/afsim/triggerGenerator";
import type { AfsimPlatformDraft, AfsimTriggerNode, AfsimWaypoint, AfsimZoneDraft, SideType } from "../../src/afsim/types";
import {
  listNamedProjects,
  loadAfsimProjectFromDir,
  readProjectFiles,
  resolveProjectDir,
  validateProjectFilesTs,
  writeAfsimProjectToDir,
} from "./projectStore";

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TARGET_PROPS = {
  projectName: { type: "string", description: "Named project folder under Svarog/projects/ (e.g. strait_air_defense_demo)" },
  projectDir: { type: "string", description: "Optional absolute path to an external AFSIM project folder (overrides projectName)" },
};

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: "svarog_list_projects",
    description: "List all named AFSIM modular projects in Svarog/projects/ and built-in platform asset templates.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "svarog_inspect_project",
    description: "Read and parse an AFSIM modular project (main.txt + subfiles) into a structured semantic summary of config, platforms, routes, zones, triggers, and behavior trees.",
    inputSchema: { type: "object", properties: { ...TARGET_PROPS } },
  },
  {
    name: "svarog_create_project",
    description: "Create a new modular AFSIM 2.9 project on disk (blank or seeded with the Strait Air Defense demo).",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        template: { type: "string", enum: ["blank", "demo"], description: "Template to initialize (default: blank)" },
        endTime: { type: "string", description: "Simulation end_time, e.g. '600 sec'" },
        randomSeed: { type: "number", description: "Random seed (default 42)" },
      },
      required: ["projectName"],
    },
  },
  {
    name: "svarog_upsert_platform",
    description: "Add or update an AFSIM platform instance in the project. Supports looking up defaults from built-in assetType (e.g. F16C_CAP_TYPE, SA10_SAM_TYPE, E2D_AEW_TYPE, BURKE_DDG_TYPE) or setting position, altitude, speed, heading, radar, weapon, commander, and behaviorTree.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        name: { type: "string", description: "Unique platform name (AFSIM identifier)" },
        side: { type: "string", enum: ["blue", "red", "neutral"] },
        assetType: { type: "string", description: "Optional built-in platform_type or asset_id prefix to initialize defaults" },
        platformType: { type: "string", description: "AFSIM platform_type name" },
        lat: { type: "string", description: "Latitude, e.g. '24.35n' or '24.35'" },
        lon: { type: "string", description: "Longitude, e.g. '118.65e' or '118.65'" },
        alt: { type: "string", description: "Altitude with unit, e.g. '8500 m'" },
        speed: { type: "string", description: "Speed with unit, e.g. '260 m/s'" },
        heading: { type: "string", description: "Heading in degrees, e.g. '90'" },
        commander: { type: "string", description: "Commander platform name (empty string for SELF)" },
        radarEnabled: { type: "boolean" },
        radarRange: { type: "string", description: "e.g. '150 km'" },
        weaponType: { type: "string" },
        weaponQty: { type: "number" },
        behaviorTree: { type: "string", description: "Behavior tree name (e.g. bvr_crank_drag, sead_wild_weasel, iads_defend)" },
      },
      required: ["name"],
    },
  },
  {
    name: "svarog_delete_platform",
    description: "Delete a platform from the AFSIM project by name.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        name: { type: "string", description: "Platform name to remove" },
      },
      required: ["name"],
    },
  },
  {
    name: "svarog_set_route",
    description: "Assign a multi-waypoint AFSIM route (routes/routes.txt) to an existing platform.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        platformName: { type: "string" },
        loopRoute: { type: "boolean", description: "Emit label START / goto START patrol loop" },
        endOfPath: { type: "string", enum: ["extrapolate", "stop", "remove"] },
        waypoints: {
          type: "array",
          items: {
            type: "object",
            properties: {
              lat: { type: "string" },
              lon: { type: "string" },
              alt: { type: "string" },
              speed: { type: "string" },
            },
            required: ["lat", "lon"],
          },
        },
      },
      required: ["platformName", "waypoints"],
    },
  },
  {
    name: "svarog_generate_formation",
    description: "Generate offset wingmen platforms with matching parallel routes and commander=leadName from an existing lead platform.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        leadName: { type: "string" },
        pattern: { type: "string", enum: ["pair", "wedge", "echelon_right", "line_abreast"] },
        wingmanCount: { type: "number", description: "Number of wingmen to add (e.g. 1 for pair, 3 for 4-ship)" },
        spacingKm: { type: "number", description: "Spacing in km (default 4)" },
      },
      required: ["leadName", "pattern"],
    },
  },
  {
    name: "svarog_upsert_zone",
    description: "Create or update a circular or polygonal AFSIM tactical zone in zones/zones.txt.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        name: { type: "string" },
        shape: { type: "string", enum: ["circular", "polygonal"] },
        side: { type: "string", enum: ["blue", "red", "neutral"] },
        centerLat: { type: "string" },
        centerLon: { type: "string" },
        radiusKm: { type: "number" },
        points: {
          type: "array",
          items: {
            type: "object",
            properties: { lat: { type: "string" }, lon: { type: "string" } },
            required: ["lat", "lon"],
          },
        },
        minAlt: { type: "string" },
        maxAlt: { type: "string" },
      },
      required: ["name", "shape"],
    },
  },
  {
    name: "svarog_delete_zone",
    description: "Delete a tactical zone by name.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        name: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "svarog_upsert_trigger_flow",
    description: "Apply a built-in trigger template or replace/append visual trigger graph nodes compiled into scripts/events.txt.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        preset: { type: "string", enum: ["ew_and_emcon", "zone_ambush", "bvr_reposition", "low_ammo_rtb"] },
        nodes: { type: "array", items: { type: "object" }, description: "Optional explicit AfsimTriggerNode array" },
        mode: { type: "string", enum: ["replace", "append"], description: "Whether to replace or append nodes (default replace)" },
      },
    },
  },
  {
    name: "svarog_assign_behavior_tree",
    description: "Ensure a built-in behavior tree template is present in behaviors/behaviors.txt and assign it to a platform.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        platformName: { type: "string" },
        templateName: {
          type: "string",
          enum: ["bvr_crank_drag", "sead_wild_weasel", "iads_defend", "aaw_cec_escort", "asw_hunter_killer"],
        },
      },
      required: ["platformName", "templateName"],
    },
  },
  {
    name: "svarog_validate_project",
    description: "Run static WSF syntax, include-graph, block-balance, and route-reference validation on a modular AFSIM project.",
    inputSchema: { type: "object", properties: { ...TARGET_PROPS } },
  },
  {
    name: "svarog_generate_doe_matrix",
    description: "Generate a Design of Experiments (DOE) matrix (design_matrix.csv, run_all.bat, and per-case AFSIM .txt directories) under <project>/experiments/<expName>/.",
    inputSchema: {
      type: "object",
      properties: {
        ...TARGET_PROPS,
        experimentName: { type: "string", description: "Experiment folder name, e.g. 'doe_bvr_study'" },
        preset: { type: "string", enum: ["bvr_sweep", "sead_emcon", "aew_radar_trade", "mc_baseline"] },
        method: { type: "string", enum: ["monte_carlo", "ofat", "full_factorial", "lhs", "taguchi"] },
        replicates: { type: "number" },
        baseSeed: { type: "number" },
        lhsSamples: { type: "number" },
        factors: { type: "array", items: { type: "object" } },
      },
    },
  },
];

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function handleToolCall(
  toolName: string,
  args: Record<string, unknown>,
  svarogRoot: string
): Record<string, unknown> {
  const projectName = typeof args.projectName === "string" ? args.projectName : undefined;
  const projectDir = typeof args.projectDir === "string" ? args.projectDir : undefined;

  switch (toolName) {
    case "svarog_list_projects": {
      return {
        svarogRoot,
        projects: listNamedProjects(svarogRoot),
        builtinAssets: BUILTIN_AFSIM_ASSETS.map((a) => ({
          platform_type: a.platform_type,
          display_name: a.display_name,
          domain: a.domain,
          category: a.category,
          side_hint: a.side_hint,
        })),
      };
    }

    case "svarog_inspect_project": {
      const { projDir, project, files } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      return {
        projectDir: projDir,
        fileCount: Object.keys(files).length,
        files: Object.keys(files).sort(),
        config: project.config,
        platforms: project.platforms.map((p) => ({
          name: p.name,
          platformType: p.platformType,
          side: p.side,
          domain: p.domain,
          lat: p.lat,
          lon: p.lon,
          alt: p.alt,
          speed: p.speed,
          heading: p.heading,
          commander: p.commander,
          waypointCount: p.waypoints.length,
          loopRoute: p.loopRoute,
          radarEnabled: p.radarEnabled,
          radarRange: p.radarRange,
          weaponType: p.weaponType,
          weaponQty: p.weaponQty,
          behaviorTree: p.behaviorTree,
        })),
        zones: project.zones,
        triggerCount: project.triggerGraph.nodes.filter((n) => n.category === "trigger").length,
        triggerNodes: project.triggerGraph.nodes.length,
        behaviorTrees: project.behaviorTrees.map((b) => b.name),
      };
    }

    case "svarog_create_project": {
      const name = sanitizeAfsimIdent(str(args.projectName, "new_afsim_scenario"), "new_afsim_scenario");
      const tpl = str(args.template, "blank");
      const project = tpl === "demo" ? createDefaultAfsimProject() : createBlankAfsimProject(name);
      project.config.projectName = name;
      if (typeof args.endTime === "string" && args.endTime.trim()) project.config.endTime = args.endTime.trim();
      if (typeof args.randomSeed === "number") project.config.randomSeed = Math.round(args.randomSeed);

      const dir = resolveProjectDir(svarogRoot, name, projectDir);
      const { files, validation } = writeAfsimProjectToDir(dir, project);
      return {
        ok: true,
        projectDir: dir,
        files: Object.keys(files).sort(),
        validation,
      };
    }

    case "svarog_upsert_platform": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const pName = sanitizeAfsimIdent(str(args.name, "Unit_1"), "Unit_1");
      const existingIdx = project.platforms.findIndex((p) => p.name === pName);

      const assetKey = str(args.assetType || args.platformType, "");
      const matchedAsset =
        BUILTIN_AFSIM_ASSETS.find(
          (a) =>
            a.platform_type.toLowerCase() === assetKey.toLowerCase() ||
            a.asset_id.toLowerCase().includes(assetKey.toLowerCase())
        ) || BUILTIN_AFSIM_ASSETS[0];

      const sideRaw = str(args.side, existingIdx >= 0 ? project.platforms[existingIdx].side : matchedAsset.side_hint === "red" ? "red" : "blue");
      const side: SideType = sideRaw === "red" || sideRaw === "neutral" ? sideRaw : "blue";

      const base: AfsimPlatformDraft =
        existingIdx >= 0
          ? { ...project.platforms[existingIdx] }
          : {
              ...assetToPlatformDraft(matchedAsset, side, 24.35, 119.35, project.platforms.length + 1),
              name: pName,
            };

      base.name = pName;
      base.side = side;
      if (typeof args.platformType === "string" && args.platformType.trim()) {
        base.platformType = sanitizeAfsimIdent(args.platformType, base.platformType);
      }
      if (typeof args.lat === "string") base.lat = formatAfsimLat(parseCoordDeg(args.lat));
      if (typeof args.lon === "string") base.lon = formatAfsimLon(parseCoordDeg(args.lon));
      if (typeof args.alt === "string" && args.alt.trim()) base.alt = args.alt.trim();
      if (typeof args.speed === "string" && args.speed.trim()) base.speed = args.speed.trim();
      if (typeof args.heading === "string" && args.heading.trim()) base.heading = args.heading.trim();
      if (typeof args.commander === "string") base.commander = args.commander.trim();
      if (typeof args.radarEnabled === "boolean") base.radarEnabled = args.radarEnabled;
      if (typeof args.radarRange === "string" && args.radarRange.trim()) base.radarRange = args.radarRange.trim();
      if (typeof args.weaponType === "string") base.weaponType = args.weaponType.trim();
      if (typeof args.weaponQty === "number") base.weaponQty = Math.max(0, Math.round(args.weaponQty));
      if (typeof args.behaviorTree === "string") {
        const btName = args.behaviorTree.trim();
        base.behaviorTree = btName;
        if (btName && !project.behaviorTrees.some((b) => b.name === btName)) {
          project.behaviorTrees.push(makeAfsimBtTemplate(btName));
        }
      }

      if (existingIdx >= 0) project.platforms[existingIdx] = base;
      else project.platforms.push(base);

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return {
        ok: true,
        action: existingIdx >= 0 ? "updated" : "created",
        platform: base,
        validation,
      };
    }

    case "svarog_delete_platform": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const name = str(args.name);
      const before = project.platforms.length;
      project.platforms = project.platforms.filter((p) => p.name !== name);
      if (project.platforms.length === before) {
        throw new Error(`Platform not found: ${name}`);
      }
      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, deleted: name, remainingPlatforms: project.platforms.length, validation };
    }

    case "svarog_set_route": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const pName = str(args.platformName);
      const plat = project.platforms.find((p) => p.name === pName);
      if (!plat) throw new Error(`Platform not found: ${pName}`);

      const rawWps = Array.isArray(args.waypoints) ? (args.waypoints as Record<string, unknown>[]) : [];
      const wps: AfsimWaypoint[] = rawWps.map((w) => ({
        lat: formatAfsimLat(parseCoordDeg(str(w.lat, plat.lat))),
        lon: formatAfsimLon(parseCoordDeg(str(w.lon, plat.lon))),
        alt: str(w.alt, plat.alt),
        altRef: plat.altRef,
        speed: str(w.speed, plat.speed),
      }));
      plat.waypoints = wps;
      if (typeof args.loopRoute === "boolean") plat.loopRoute = args.loopRoute;
      const eop = str(args.endOfPath);
      if (eop === "extrapolate" || eop === "stop" || eop === "remove") plat.endOfPath = eop;

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, platform: plat.name, waypointCount: plat.waypoints.length, validation };
    }

    case "svarog_generate_formation": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const leadName = str(args.leadName);
      const lead = project.platforms.find((p) => p.name === leadName);
      if (!lead) throw new Error(`Lead platform not found: ${leadName}`);

      const patRaw = str(args.pattern, "pair");
      const pattern: FormationPattern =
        patRaw === "wedge" || patRaw === "echelon_right" || patRaw === "line_abreast" ? patRaw : "pair";
      const count = num(args.wingmanCount, pattern === "pair" ? 1 : 3);
      const spacing = num(args.spacingKm, 4);
      const names = new Set(project.platforms.map((p) => p.name));
      const wingmen = generateFormationWingmen(lead, pattern, count, spacing, names);
      project.platforms.push(...wingmen);

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return {
        ok: true,
        lead: lead.name,
        addedWingmen: wingmen.map((w) => w.name),
        validation,
      };
    }

    case "svarog_upsert_zone": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const zName = sanitizeAfsimIdent(str(args.name, "Zone_1"), "Zone_1");
      const shape = str(args.shape) === "polygonal" ? "polygonal" : "circular";
      const sideRaw = str(args.side, "blue");
      const side: SideType = sideRaw === "red" || sideRaw === "neutral" ? sideRaw : "blue";
      const color = side === "red" ? "#f87171" : side === "neutral" ? "#a3e635" : "#38bdf8";

      const rawPts = Array.isArray(args.points) ? (args.points as Record<string, unknown>[]) : [];
      const points = rawPts.map((pt) => ({
        lat: formatAfsimLat(parseCoordDeg(str(pt.lat, "24.35n"))),
        lon: formatAfsimLon(parseCoordDeg(str(pt.lon, "119.35e"))),
      }));

      const zone: AfsimZoneDraft = {
        name: zName,
        shape,
        side,
        color,
        centerLat: formatAfsimLat(parseCoordDeg(str(args.centerLat, "24.35n"))),
        centerLon: formatAfsimLon(parseCoordDeg(str(args.centerLon, "119.35e"))),
        radiusKm: Math.max(1, num(args.radiusKm, 45)),
        points,
        minAlt: str(args.minAlt, "0 m"),
        maxAlt: str(args.maxAlt, "15000 m"),
        altRef: "msl",
      };

      const idx = project.zones.findIndex((z) => z.name === zName);
      if (idx >= 0) project.zones[idx] = zone;
      else project.zones.push(zone);

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, zone, validation };
    }

    case "svarog_delete_zone": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const name = str(args.name);
      const before = project.zones.length;
      project.zones = project.zones.filter((z) => z.name !== name);
      if (project.zones.length === before) throw new Error(`Zone not found: ${name}`);
      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, deleted: name, remainingZones: project.zones.length, validation };
    }

    case "svarog_upsert_trigger_flow": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const mode = str(args.mode, "replace");
      let incoming: AfsimTriggerNode[] = [];
      if (typeof args.preset === "string" && args.preset.trim()) {
        incoming = makeTriggerTemplate(args.preset.trim(), project.platforms, project.zones).nodes;
      } else if (Array.isArray(args.nodes)) {
        incoming = autoLayoutTriggerNodes(args.nodes as AfsimTriggerNode[]);
      } else {
        throw new Error("Provide either 'preset' or 'nodes'");
      }

      if (mode === "append") {
        const prefix = `mcp_${Date.now().toString(36)}_`;
        const remapped = incoming.map((n) => ({
          ...n,
          id: `${prefix}${n.id}`,
          next: (n.next || []).map((c) => `${prefix}${c}`),
        }));
        project.triggerGraph = {
          nodes: autoLayoutTriggerNodes([...project.triggerGraph.nodes, ...remapped]),
        };
      } else {
        project.triggerGraph = { nodes: incoming };
      }
      project.scripts = [];

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, totalTriggerNodes: project.triggerGraph.nodes.length, validation };
    }

    case "svarog_assign_behavior_tree": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const pName = str(args.platformName);
      const tpl = str(args.templateName, "bvr_crank_drag");
      const plat = project.platforms.find((p) => p.name === pName);
      if (!plat) throw new Error(`Platform not found: ${pName}`);

      if (!project.behaviorTrees.some((b) => b.name === tpl)) {
        project.behaviorTrees.push(makeAfsimBtTemplate(tpl));
      }
      plat.behaviorTree = tpl;

      const { validation } = writeAfsimProjectToDir(projDir, project);
      return { ok: true, platform: plat.name, behaviorTree: tpl, validation };
    }

    case "svarog_validate_project": {
      const dir = resolveProjectDir(svarogRoot, projectName, projectDir);
      const files = readProjectFiles(dir);
      const { project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const validation = validateProjectFilesTs(files, project.config.exportMode);
      return { projectDir: dir, validation };
    }

    case "svarog_generate_doe_matrix": {
      const { projDir, project } = loadAfsimProjectFromDir(svarogRoot, projectName, projectDir);
      const preset = str(args.preset, "bvr_sweep");
      const baseCfg: DoeExperimentConfig = makeDoePreset(preset, project);

      if (typeof args.experimentName === "string" && args.experimentName.trim()) {
        baseCfg.experimentName = sanitizeAfsimIdent(args.experimentName.trim(), "doe_exp");
      }
      if (typeof args.method === "string") {
        baseCfg.method = args.method as DoeMethod;
      }
      if (typeof args.replicates === "number") baseCfg.replicates = Math.max(1, Math.round(args.replicates));
      if (typeof args.baseSeed === "number") baseCfg.baseSeed = Math.round(args.baseSeed);
      if (typeof args.lhsSamples === "number") baseCfg.lhsSamples = Math.max(2, Math.round(args.lhsSamples));
      if (Array.isArray(args.factors)) {
        baseCfg.factors = args.factors as DoeExperimentConfig["factors"];
      }

      const cases = generateDoeCases(baseCfg);
      const designCsv = buildDesignMatrixCsv(baseCfg.factors, cases);
      const expDir = path.join(projDir, "experiments", baseCfg.experimentName);
      const casesRoot = path.join(expDir, "cases");
      fs.mkdirSync(casesRoot, { recursive: true });
      fs.writeFileSync(path.join(expDir, "design_matrix.csv"), designCsv, "utf8");

      const batLines = [
        "@echo off",
        "if \"%1\"==\"\" (echo Usage: run_all.bat path\\to\\mission.exe & exit /b 1)",
        `echo Running ${cases.length} DOE cases for ${baseCfg.experimentName}...`,
      ];

      for (const c of cases) {
        const caseProj = applyDoeCaseToProject(project, c, baseCfg.factors);
        const caseFiles = generateAfsimProjectFiles(caseProj);
        const caseDir = path.join(casesRoot, c.caseId);
        fs.mkdirSync(path.join(caseDir, "output"), { recursive: true });
        for (const [rel, txt] of Object.entries(caseFiles)) {
          const full = path.join(caseDir, rel);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, txt, "utf8");
        }
        batLines.push(`pushd "cases\\${c.caseId}" && "%~1" main.txt && popd`);
      }
      fs.writeFileSync(path.join(expDir, "run_all.bat"), batLines.join("\r\n"), "utf8");

      return {
        ok: true,
        experimentDir: expDir,
        method: baseCfg.method,
        totalCases: cases.length,
        designMatrixCsv: path.join(expDir, "design_matrix.csv"),
        batchScript: path.join(expDir, "run_all.bat"),
      };
    }

    default:
      throw new Error(`Unknown MCP tool: ${toolName}`);
  }
}
