export type SideType = "blue" | "red" | "neutral";
export type AssetCategory = "air" | "support" | "sea" | "sub" | "land";
export type ExportMode = "standalone_modular" | "external_library";
export type SpatialDomain = "air" | "surface" | "subsurface" | "land";
export type AfsimZoneShape = "circular" | "polygonal";

export interface AfsimZoneDraft {
  name: string;
  shape: AfsimZoneShape;
  side: SideType;
  color: string;
  centerLat: string;
  centerLon: string;
  radiusKm: number;
  points: { lat: string; lon: string }[];
  minAlt: string;
  maxAlt: string;
  altRef: "msl" | "agl";
}

export interface AfsimWaypoint {
  lat: string;
  lon: string;
  alt: string;
  altRef: "msl" | "agl";
  speed: string;
  label?: string;
}

export interface AfsimPlatformDraft {
  name: string;
  platformType: string;
  side: SideType;
  kind: string;
  domain: SpatialDomain;
  icon: string;
  lat: string;
  lon: string;
  alt: string;
  altRef: "msl" | "agl";
  speed: string;
  heading: string;
  waypoints: AfsimWaypoint[];
  loopRoute: boolean;
  endOfPath: "extrapolate" | "stop" | "remove";
  commander: string;
  commNet: string;
  radarEnabled: boolean;
  radarRange: string;
  radarPower: string;
  radarType: string;
  weaponType: string;
  weaponQty: number;
  jammerErp: string;
  behaviorTree: string;
  rawLines: string;
}

export interface AfsimScriptTrigger {
  id: string;
  mode: "at_time" | "observer" | "raw";
  timeExpr: string;
  timeMode: "absolute" | "relative";
  observerEvent: string;
  title: string;
  body: string;
}

export interface AfsimSimConfig {
  projectName: string;
  exportMode: ExportMode;
  startDate: string;
  startTime: string;
  endTime: string;
  randomSeed: number;
  enableEventPipe: boolean;
  eventPipeFile: string;
  enableEventOutput: boolean;
  eventOutputFile: string;
  externalFilePaths: string[];
  externalIncludes: string[];
}

export type BtNodeType = "selector" | "sequence" | "inverter" | "condition" | "action";
export type TriggerNodeCategory = "trigger" | "condition" | "logic" | "action";

export interface AfsimTriggerNode {
  id: string;
  category: TriggerNodeCategory;
  kind: string;
  label: string;
  x: number;
  y: number;
  next: string[];
  params: Record<string, string>;
}

export interface AfsimTriggerGraph {
  nodes: AfsimTriggerNode[];
}

export interface AfsimBtNode {
  id: string;
  type: BtNodeType;
  label: string;
  key?: string;
  x: number;
  y: number;
  children: string[];
  customConditionScript?: string;
  customActionScript?: string;
}

export interface AfsimBtGraph {
  name: string;
  rootId: string;
  nodes: AfsimBtNode[];
}

export interface AfsimProject {
  config: AfsimSimConfig;
  platforms: AfsimPlatformDraft[];
  zones: AfsimZoneDraft[];
  scripts: AfsimScriptTrigger[];
  triggerGraph: AfsimTriggerGraph;
  behaviorTrees: AfsimBtGraph[];
  rawPassthrough: string;
}

export type AfsimProjectFiles = Record<string, string>;

export interface PlaceableAfsimAsset {
  asset_id: string;
  source: string;
  category: AssetCategory;
  side_hint: SideType | "both";
  display_name: string;
  role_tag: string;
  platform_type: string;
  kind: string;
  domain: SpatialDomain;
  icon: string;
  default_alt: string;
  default_alt_ref: "msl" | "agl";
  default_speed: string;
  radar_enabled: boolean;
  radar_type: string;
  radar_power: string;
  radar_range: string;
  weapon_type: string;
  weapon_qty: number;
  jammer_erp: string;
  comm_net: string;
  default_behavior: string;
}

export interface AfsimLibraryItem {
  name: string;
  kind: "platform_type" | "sensor" | "weapon" | "signature";
  base_type: string;
  domain: string;
  icon: string;
  mover_type: string;
  source_file: string;
  line_no: number;
  snippet: string;
}

export interface AfsimValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  file_count: number;
  platform_count: number;
  route_count: number;
  zone_count?: number;
  behavior_count: number;
  script_count: number;
  include_edges: [string, string][];
}

export interface SvarogConfig {
  mission_exe_path: string;
  warlock_exe_path?: string;
  library_paths: string[];
  last_output_dir: string;
  recent_projects?: string[];
}

export interface AfsimRunResult {
  ok: boolean;
  exit_code: number;
  command: string;
  stdout: string;
  stderr: string;
  output_files: string[];
}
