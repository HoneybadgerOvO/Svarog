import * as fs from "node:fs";
import * as path from "node:path";
import { generateAfsimProjectFiles } from "../../src/afsim/generator";
import { parseAfsimProjectFiles } from "../../src/afsim/parser";
import type { AfsimProject, AfsimProjectFiles } from "../../src/afsim/types";

export interface TsValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  fileCount: number;
  platformCount: number;
  zoneCount: number;
  routeCount: number;
  triggerCount: number;
}

const MANAGED_STALE_CHECK = [
  "types/signatures.txt",
  "types/sensors.txt",
  "types/weapons.txt",
  "types/platform_types.txt",
  "forces/neutral_platforms.txt",
];

const BLOCK_PAIRS: [string, string][] = [
  ["platform", "end_platform"],
  ["platform_type", "end_platform_type"],
  ["route", "end_route"],
  ["zone", "end_zone"],
  ["sensor", "end_sensor"],
  ["weapon", "end_weapon"],
  ["weapon_effects", "end_weapon_effects"],
  ["mover", "end_mover"],
  ["comm", "end_comm"],
  ["processor", "end_processor"],
  ["radar_signature", "end_radar_signature"],
  ["infrared_signature", "end_infrared_signature"],
  ["behavior", "end_behavior"],
  ["behavior_tree", "end_behavior_tree"],
  ["selector", "end_selector"],
  ["sequence", "end_sequence"],
  ["execute", "end_execute"],
  ["event_pipe", "end_event_pipe"],
  ["event_output", "end_event_output"],
  ["transmitter", "end_transmitter"],
  ["receiver", "end_receiver"],
  ["observer", "end_observer"],
  ["script", "end_script"],
  ["script_variables", "end_script_variables"],
];

export function resolveSvarogRoot(explicitRoot?: string): string {
  if (explicitRoot && explicitRoot.trim()) {
    return path.resolve(explicitRoot.trim());
  }
  if (process.env.SVAROG_ROOT && process.env.SVAROG_ROOT.trim()) {
    return path.resolve(process.env.SVAROG_ROOT.trim());
  }

  const candidates = [
    process.cwd(),
    path.resolve(__dirname, "../../.."),
    path.resolve(__dirname, "../../../.."),
  ];

  for (const c of candidates) {
    const abs = path.resolve(c);
    if (
      fs.existsSync(path.join(abs, "projects")) ||
      (fs.existsSync(path.join(abs, "package.json")) && fs.existsSync(path.join(abs, "src")))
    ) {
      return abs;
    }
  }
  return path.resolve(process.cwd());
}

export function resolveProjectDir(
  svarogRoot: string,
  projectName?: string,
  projectDir?: string
): string {
  if (projectDir && projectDir.trim()) {
    return path.resolve(projectDir.trim());
  }
  const safe = (projectName || "strait_air_defense_demo")
    .trim()
    .replace(/[\\/:\*\?"<>\|]/g, "_");
  if (!safe || safe.includes("..")) {
    throw new Error(`Invalid projectName: ${projectName}`);
  }
  return path.join(svarogRoot, "projects", safe);
}

export function listNamedProjects(svarogRoot: string): string[] {
  const pdir = path.join(svarogRoot, "projects");
  if (!fs.existsSync(pdir)) return [];
  return fs
    .readdirSync(pdir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(pdir, d.name, "main.txt")))
    .map((d) => d.name)
    .sort();
}

export function readProjectFiles(projDir: string): AfsimProjectFiles {
  if (!fs.existsSync(projDir) || !fs.statSync(projDir).isDirectory()) {
    throw new Error(`Project directory not found: ${projDir}`);
  }
  const files: AfsimProjectFiles = {};
  function walk(cur: string) {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "output" || ent.name === "experiments") continue;
        walk(full);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".txt")) {
        const rel = path.relative(projDir, full).replace(/\\/g, "/");
        files[rel] = fs.readFileSync(full, "utf8");
      }
    }
  }
  walk(projDir);
  if (Object.keys(files).length === 0) {
    throw new Error(`No .txt files found in project directory: ${projDir}`);
  }
  return files;
}

export function loadAfsimProjectFromDir(
  svarogRoot: string,
  projectName?: string,
  projectDir?: string
): { projDir: string; project: AfsimProject; files: AfsimProjectFiles } {
  const dir = resolveProjectDir(svarogRoot, projectName, projectDir);
  const files = readProjectFiles(dir);
  const fallbackName = path.basename(dir);
  const project = parseAfsimProjectFiles(files, fallbackName);
  return { projDir: dir, project, files };
}

export function writeAfsimProjectToDir(
  projDir: string,
  project: AfsimProject
): { files: AfsimProjectFiles; validation: TsValidationReport } {
  const files = generateAfsimProjectFiles(project);
  const validation = validateProjectFilesTs(files, project.config.exportMode);
  if (!validation.ok) {
    throw new Error(`WSF validation failed: ${validation.errors.join("; ")}`);
  }

  fs.mkdirSync(projDir, { recursive: true });
  for (const stale of MANAGED_STALE_CHECK) {
    if (!(stale in files)) {
      const p = path.join(projDir, stale);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
      }
    }
  }

  for (const [rel, content] of Object.entries(files)) {
    const cleanRel = rel.replace(/\\/g, "/");
    if (cleanRel.includes("..") || cleanRel.startsWith("/")) {
      throw new Error(`Unsafe relative path: ${rel}`);
    }
    const full = path.join(projDir, cleanRel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  return { files, validation };
}

export function validateProjectFilesTs(
  files: AfsimProjectFiles,
  exportMode: string
): TsValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!files["main.txt"]) {
    errors.push("Missing main.txt");
  }

  const platformNames = new Set<string>();
  const definedRoutes = new Set<string>();
  const definedTypes = new Set<string>();
  const usedRoutes: { file: string; line: number; name: string }[] = [];
  const usedTypes: { file: string; line: number; name: string }[] = [];
  let platformCount = 0;
  let zoneCount = 0;
  let routeCount = 0;
  let triggerCount = 0;

  for (const [fname, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const stack: { kw: string; line: number }[] = [];
    let inPlatform = false;
    let inPlatformType = false;
    const rawLines = content.split(/\r?\n/);

    for (let idx = 0; idx < rawLines.length; idx++) {
      const lineNo = idx + 1;
      const clean = rawLines[idx].split("//")[0].split("#")[0].trim();
      if (!clean) continue;
      const toks = clean.split(/\s+/);
      const kw = toks[0].toLowerCase();

      if ((kw === "include" || kw === "include_once") && toks.length >= 2) {
        const inc = toks.slice(1).join(" ").replace(/^["']|["']$/g, "").replace(/\\/g, "/");
        if (!files[inc] && exportMode === "standalone_modular") {
          errors.push(`${fname}:${lineNo}: include target '${inc}' not found`);
        }
        continue;
      }

      const effOpen = kw === "edit" || kw === "add" ? (toks[1] || "").toLowerCase() : kw;
      const openPair = BLOCK_PAIRS.find(([o]) => o === effOpen);
      if (openPair) {
        const isSigRef =
          (openPair[0] === "radar_signature" || openPair[0] === "infrared_signature") &&
          (inPlatform || inPlatformType);
        const isWeaponEffectsRef =
          openPair[0] === "weapon_effects" &&
          (stack.some((s) => s.kw === "weapon") || toks.length < 3);
        if (!isSigRef && !isWeaponEffectsRef) {
          if (openPair[0] === "platform") {
            inPlatform = true;
            platformCount++;
            if (toks[1]) {
              if (platformNames.has(toks[1])) {
                errors.push(`${fname}:${lineNo}: duplicate platform '${toks[1]}'`);
              }
              platformNames.add(toks[1]);
            } else {
              errors.push(`${fname}:${lineNo}: platform missing name`);
            }
            if (toks[2]) {
              usedTypes.push({ file: fname, line: lineNo, name: toks[2] });
            } else {
              errors.push(`${fname}:${lineNo}: platform missing type`);
            }
          } else if (openPair[0] === "platform_type") {
            inPlatformType = true;
            if (toks[1]) definedTypes.add(toks[1]);
          } else if (openPair[0] === "route") {
            routeCount++;
            if (toks[1]) definedRoutes.add(toks[1]);
          } else if (openPair[0] === "zone") {
            zoneCount++;
          } else if (openPair[0] === "execute" || openPair[0] === "observer") {
            triggerCount++;
          }
          stack.push({ kw: openPair[0], line: lineNo });
        }
        continue;
      }

      const closePair = BLOCK_PAIRS.find(([, c]) => c === kw);
      if (closePair) {
        const top = stack.pop();
        if (!top) {
          errors.push(`${fname}:${lineNo}: unexpected '${kw}'`);
        } else if (top.kw !== closePair[0]) {
          errors.push(`${fname}:${lineNo}: '${kw}' mismatches '${top.kw}' at line ${top.line}`);
        } else {
          if (top.kw === "platform") inPlatform = false;
          if (top.kw === "platform_type") inPlatformType = false;
        }
        continue;
      }

      if (kw === "use_route" && toks[1]) {
        usedRoutes.push({ file: fname, line: lineNo, name: toks[1] });
      }
    }

    for (const unclosed of stack) {
      errors.push(`${fname}:${unclosed.line}: unclosed '${unclosed.kw}'`);
    }
  }

  for (const r of usedRoutes) {
    if (!definedRoutes.has(r.name)) {
      errors.push(`${r.file}:${r.line}: undefined route '${r.name}'`);
    }
  }
  for (const t of usedTypes) {
    if (!definedTypes.has(t.name) && !t.name.startsWith("WSF_")) {
      if (exportMode === "standalone_modular") {
        errors.push(`${t.file}:${t.line}: undefined platform_type '${t.name}'`);
      } else {
        warnings.push(`${t.file}:${t.line}: platform_type '${t.name}' assumed external`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    fileCount: Object.keys(files).length,
    platformCount,
    zoneCount,
    routeCount,
    triggerCount,
  };
}
