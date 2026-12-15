import React, { useEffect, useRef, useState } from "react";
import maplibregl, { type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  OFFLINE_BORDERS_GEOJSON,
  OFFLINE_COASTLINES_GEOJSON,
  OFFLINE_GRATICULE_GEOJSON,
} from "../afsim/coastlines";
import {
  bearingDeg,
  formatAfsimLat,
  formatAfsimLon,
  formatDmsLat,
  formatDmsLon,
  formatDurationEta,
  haversineKm,
  parseCoordDeg,
  parseLengthKm,
  parseSpeedMps,
} from "../afsim/coords";
import type { FormationPattern } from "../afsim/formations";
import type {
  AfsimPlatformDraft,
  AfsimZoneDraft,
  PlaceableAfsimAsset,
  SideType,
} from "../afsim/types";

export type EditorTool =
  | "select"
  | "place"
  | "waypoint"
  | "zone_circle"
  | "zone_poly"
  | "measure";

export type BasemapMode =
  | "warlock_tactical"
  | "warlock_globe"
  | "offline_coast"
  | "grid_only"
  | "online_dark";

interface Props {
  platforms: AfsimPlatformDraft[];
  zones: AfsimZoneDraft[];
  selectedIdx: number;
  selectedZoneIdx: number;
  tool: EditorTool;
  basemap: BasemapMode;
  activeAsset: PlaceableAfsimAsset | null;
  placeSide: SideType;
  showRadar: boolean;
  showWeaponRange: boolean;
  showCommandChain: boolean;
  showZones: boolean;
  focusTarget: { lat: number; lon: number; seq: number } | null;
  onSelectPlatform: (idx: number) => void;
  onSelectZone: (idx: number) => void;
  onDragStartCheckpoint: () => void;
  onMovePlatform: (idx: number, lat: number, lon: number) => void;
  onMoveWaypoint: (platIdx: number, wpIdx: number, lat: number, lon: number) => void;
  onPlaceAsset: (lat: number, lon: number) => void;
  onAppendWaypoint: (idx: number, lat: number, lon: number) => void;
  onInsertWaypointMidpoint: (platIdx: number, wpIdx: number) => void;
  onDeleteWaypoint: (platIdx: number, wpIdx: number) => void;
  onReverseRoute: (platIdx: number) => void;
  onToggleLoopRoute: (platIdx: number) => void;
  onClearRoute: (platIdx: number) => void;
  onDuplicatePlatform: (platIdx: number) => void;
  onDeletePlatform: (platIdx: number) => void;
  onCreateFormation: (platIdx: number, pattern: FormationPattern, count: number) => void;
  onCreateCircularZone: (lat: number, lon: number, radiusKm: number) => void;
  onCreatePolygonZone: (points: { lat: string; lon: string }[]) => void;
  onChangeTool: (tool: EditorTool) => void;
  onChangeBasemap: (bm: BasemapMode) => void;
}

type ContextMenuState =
  | { kind: "platform"; x: number; y: number; platIdx: number }
  | { kind: "waypoint"; x: number; y: number; platIdx: number; wpIdx: number }
  | { kind: "empty"; x: number; y: number; lat: number; lon: number }
  | null;

function sideColor(side: SideType): string {
  if (side === "blue") return "#38bdf8";
  if (side === "red") return "#f87171";
  return "#a3e635";
}

function estimateWeaponRangeKm(weaponType: string, qty: number): number {
  if (!weaponType || qty <= 0) return 0;
  const w = weaponType.toUpperCase();
  if (w.includes("TORP") || w.includes("MK48")) return 45;
  if (w.includes("SM6") || w.includes("HHQ9") || w.includes("SA10") || w.includes("PAC3")) return 180;
  if (w.includes("JASSM") || w.includes("YJ") || w.includes("ASCM")) return 220;
  if (w.includes("HARM") || w.includes("AGM88")) return 130;
  if (w.includes("PL15") || w.includes("AIM120D")) return 150;
  if (w.includes("AIM120") || w.includes("AAM")) return 110;
  return 90;
}

function buildBasemapStyle(mode: BasemapMode): StyleSpecification {
  const coastSource = {
    type: "geojson" as const,
    data: OFFLINE_COASTLINES_GEOJSON as unknown as maplibregl.GeoJSONSourceSpecification["data"],
  };
  const borderSource = {
    type: "geojson" as const,
    data: OFFLINE_BORDERS_GEOJSON as unknown as maplibregl.GeoJSONSourceSpecification["data"],
  };
  const graticuleSource = {
    type: "geojson" as const,
    data: OFFLINE_GRATICULE_GEOJSON as unknown as maplibregl.GeoJSONSourceSpecification["data"],
  };

  if (mode === "online_dark") {
    return {
      version: 8,
      sources: {
        coastlines: coastSource,
        borders: borderSource,
        carto: {
          type: "raster",
          tiles: ["https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png"],
          tileSize: 256,
        },
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#091017" } },
        {
          id: "land-fill",
          type: "fill",
          source: "coastlines",
          filter: ["==", ["geometry-type"], "Polygon"],
          paint: { "fill-color": "#13212f", "fill-opacity": 0.9 },
        },
        {
          id: "land-outline",
          type: "line",
          source: "coastlines",
          paint: { "line-color": "#2f4e6d", "line-width": 1.0 },
        },
        {
          id: "borders-line",
          type: "line",
          source: "borders",
          paint: { "line-color": "#274052", "line-width": 0.7 },
        },
        { id: "carto-layer", type: "raster", source: "carto", paint: { "raster-opacity": 0.78 } },
      ],
    };
  }

  if (mode === "warlock_tactical" || mode === "warlock_globe") {
    return {
      version: 8,
      sources: {
        graticule: graticuleSource,
        coastlines: coastSource,
        borders: borderSource,
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#061524" } },
        {
          id: "graticule-minor",
          type: "line",
          source: "graticule",
          filter: ["!=", ["get", "role"], "major"],
          paint: { "line-color": "#12304b", "line-width": 0.7, "line-opacity": 0.65 },
        },
        {
          id: "graticule-major",
          type: "line",
          source: "graticule",
          filter: ["==", ["get", "role"], "major"],
          paint: { "line-color": "#1d4d73", "line-width": 1.1, "line-opacity": 0.85 },
        },
        {
          id: "land-fill",
          type: "fill",
          source: "coastlines",
          filter: ["==", ["geometry-type"], "Polygon"],
          paint: { "fill-color": "#172a24", "fill-opacity": 0.94 },
        },
        {
          id: "borders-line",
          type: "line",
          source: "borders",
          paint: { "line-color": "#2d4c5c", "line-width": 0.85, "line-dasharray": [3, 2], "line-opacity": 0.8 },
        },
        {
          id: "land-outline",
          type: "line",
          source: "coastlines",
          paint: { "line-color": "#4a90b8", "line-width": 1.15 },
        },
      ],
    };
  }

  if (mode === "offline_coast") {
    return {
      version: 8,
      sources: {
        graticule: graticuleSource,
        coastlines: coastSource,
        borders: borderSource,
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#09121b" } },
        {
          id: "graticule-minor",
          type: "line",
          source: "graticule",
          paint: { "line-color": "#122133", "line-width": 0.6, "line-opacity": 0.55 },
        },
        {
          id: "land-fill",
          type: "fill",
          source: "coastlines",
          filter: ["==", ["geometry-type"], "Polygon"],
          paint: { "fill-color": "#13212f", "fill-opacity": 0.92 },
        },
        {
          id: "borders-line",
          type: "line",
          source: "borders",
          paint: { "line-color": "#263f54", "line-width": 0.75 },
        },
        {
          id: "land-outline",
          type: "line",
          source: "coastlines",
          paint: { "line-color": "#2f4e6d", "line-width": 1.2 },
        },
      ],
    };
  }

  return {
    version: 8,
    sources: {
      graticule: graticuleSource,
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#091017" } },
      {
        id: "graticule-minor",
        type: "line",
        source: "graticule",
        paint: { "line-color": "#14263b", "line-width": 0.8, "line-opacity": 0.6 },
      },
    ],
  };
}

export const SvarogMap2D: React.FC<Props> = ({
  platforms,
  zones,
  selectedIdx,
  selectedZoneIdx,
  tool,
  basemap,
  activeAsset,
  placeSide,
  showRadar,
  showWeaponRange,
  showCommandChain,
  showZones,
  focusTarget,
  onSelectPlatform,
  onSelectZone,
  onDragStartCheckpoint,
  onMovePlatform,
  onMoveWaypoint,
  onPlaceAsset,
  onAppendWaypoint,
  onInsertWaypointMidpoint,
  onDeleteWaypoint,
  onReverseRoute,
  onToggleLoopRoute,
  onClearRoute,
  onDuplicatePlatform,
  onDeletePlatform,
  onCreateFormation,
  onCreateCircularZone,
  onCreatePolygonZone,
  onChangeTool,
  onChangeBasemap,
}) => {
  const mapWrapRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleInitRef = useRef<BasemapMode>(basemap);

  const dragTargetRef = useRef<
    { kind: "platform"; idx: number } | { kind: "waypoint"; platIdx: number; wpIdx: number } | null
  >(null);

  const measureStateRef = useRef<{
    start: { lat: number; lon: number } | null;
    end: { lat: number; lon: number } | null;
    locked: boolean;
  }>({ start: null, end: null, locked: false });

  const circleZoneRef = useRef<{
    center: { lat: number; lon: number } | null;
    radiusKm: number;
  }>({ center: null, radiusKm: 40 });

  const polyPointsRef = useRef<{ lat: number; lon: number }[]>([]);
  const [polyCount, setPolyCount] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);

  const [cursorLatLon, setCursorLatLon] = useState<{ lat: number; lon: number }>({
    lat: 24.35,
    lon: 119.35,
  });

  const latestRef = useRef({
    platforms,
    zones,
    selectedIdx,
    selectedZoneIdx,
    tool,
    activeAsset,
    showRadar,
    showWeaponRange,
    showCommandChain,
    showZones,
    onSelectPlatform,
    onSelectZone,
    onDragStartCheckpoint,
    onMovePlatform,
    onMoveWaypoint,
    onPlaceAsset,
    onAppendWaypoint,
    onCreateCircularZone,
    onCreatePolygonZone,
    onChangeTool,
  });
  latestRef.current = {
    platforms,
    zones,
    selectedIdx,
    selectedZoneIdx,
    tool,
    activeAsset,
    showRadar,
    showWeaponRange,
    showCommandChain,
    showZones,
    onSelectPlatform,
    onSelectZone,
    onDragStartCheckpoint,
    onMovePlatform,
    onMoveWaypoint,
    onPlaceAsset,
    onAppendWaypoint,
    onCreateCircularZone,
    onCreatePolygonZone,
    onChangeTool,
  };

  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const map = mapRef.current;
    const canvas = canvasRef.current;
    if (!map || !canvas) return;
    const rect = canvas.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const dpr = window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.floor(rect.width * dpr) ||
      canvas.height !== Math.floor(rect.height * dpr)
    ) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    // 1. Adaptive tactical lat/lon grid
    const bounds = map.getBounds();
    const spanLon = Math.max(0.2, Math.abs(bounds.getEast() - bounds.getWest()));
    const gridStep = spanLon > 120 ? 30 : spanLon > 45 ? 10 : spanLon > 15 ? 2 : 0.5;
    const minLon = Math.max(-180, Math.floor(bounds.getWest() / gridStep) * gridStep);
    const maxLon = Math.min(180, bounds.getEast() + gridStep);
    const minLat = Math.max(-85, Math.floor(bounds.getSouth() / gridStep) * gridStep);
    const maxLat = Math.min(85, bounds.getNorth() + gridStep);
    const dec = gridStep < 1 ? 1 : 0;
    ctx.strokeStyle = "rgba(36, 52, 71, 0.42)";
    ctx.lineWidth = 1;
    ctx.font = "10px Consolas, monospace";
    ctx.fillStyle = "#526b84";
    if (gridStep < 30) {
      for (let lon = minLon; lon <= maxLon; lon += gridStep) {
        const p = map.project([lon, bounds.getCenter().lat]);
        ctx.beginPath();
        ctx.moveTo(p.x, 0);
        ctx.lineTo(p.x, rect.height);
        ctx.stroke();
        ctx.fillText(`${Math.abs(lon).toFixed(dec)}${lon >= 0 ? "e" : "w"}`, p.x + 3, rect.height - 6);
      }
      for (let lat = minLat; lat <= maxLat; lat += gridStep) {
        const p = map.project([bounds.getCenter().lng, lat]);
        ctx.beginPath();
        ctx.moveTo(0, p.y);
        ctx.lineTo(rect.width, p.y);
        ctx.stroke();
        ctx.fillText(`${Math.abs(lat).toFixed(dec)}${lat >= 0 ? "n" : "s"}`, 6, p.y - 4);
      }
    }

    const centerPt = map.project([bounds.getCenter().lng, bounds.getCenter().lat]);
    const refDegPt = map.project([bounds.getCenter().lng, bounds.getCenter().lat + 1.0]);
    const pxPerDegLat = Math.abs(centerPt.y - refDegPt.y);
    const kmToPx = (km: number) => (km / 111.32) * pxPerDegLat;

    const {
      platforms: curPlats,
      zones: curZones,
      selectedIdx: curSel,
      selectedZoneIdx: curZoneSel,
      showRadar: radarOn,
      showWeaponRange: wpnOn,
      showCommandChain: c2On,
      showZones: zonesOn,
    } = latestRef.current;

    // 2. Tactical Zones
    if (zonesOn) {
      curZones.forEach((z, zIdx) => {
        const col = z.color || sideColor(z.side);
        const isSel = zIdx === curZoneSel;
        ctx.save();
        ctx.strokeStyle = isSel ? "#facc15" : col;
        ctx.lineWidth = isSel ? 2.2 : 1.5;
        ctx.setLineDash([7, 4]);
        ctx.fillStyle = `${col}1e`;

        if (z.shape === "circular") {
          const p = map.project([parseCoordDeg(z.centerLon), parseCoordDeg(z.centerLat)]);
          const rPx = kmToPx(Math.max(1, z.radiusKm));
          ctx.beginPath();
          ctx.arc(p.x, p.y, rPx, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = isSel ? "#facc15" : col;
          ctx.font = "11px Consolas, monospace";
          ctx.fillText(`${z.name} (${z.radiusKm}km)`, p.x - 42, p.y - rPx - 5);
        } else if (z.points.length >= 2) {
          const pts = z.points.map((pt) => map.project([parseCoordDeg(pt.lon), parseCoordDeg(pt.lat)]));
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          const cx = pts.reduce((s, a) => s + a.x, 0) / pts.length;
          const cy = pts.reduce((s, a) => s + a.y, 0) / pts.length;
          ctx.fillStyle = isSel ? "#facc15" : col;
          ctx.font = "11px Consolas, monospace";
          ctx.fillText(z.name, cx - 35, cy);
        }
        ctx.restore();
      });
    }

    // Active circular/polygon zone preview while drawing
    if (circleZoneRef.current.center) {
      const cz = circleZoneRef.current;
      const p = map.project([cz.center!.lon, cz.center!.lat]);
      ctx.save();
      ctx.strokeStyle = "#facc15";
      ctx.fillStyle = "rgba(250, 204, 21, 0.14)";
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, kmToPx(cz.radiusKm), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#facc15";
      ctx.fillText(`R = ${cz.radiusKm.toFixed(1)} km`, p.x + 8, p.y - 8);
      ctx.restore();
    }

    if (polyPointsRef.current.length > 0) {
      const pts = polyPointsRef.current.map((pt) => map.project([pt.lon, pt.lat]));
      ctx.save();
      ctx.strokeStyle = "#facc15";
      ctx.fillStyle = "rgba(250, 204, 21, 0.12)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();
      for (const pt of pts) {
        ctx.fillStyle = "#facc15";
        ctx.fillRect(pt.x - 3, pt.y - 3, 6, 6);
      }
      ctx.restore();
    }

    const byName = new Map(curPlats.map((p) => [p.name, p]));

    // 3. Radar & Weapon range envelopes
    for (const p of curPlats) {
      const lat = parseCoordDeg(p.lat);
      const lon = parseCoordDeg(p.lon);
      const pt = map.project([lon, lat]);

      if (radarOn && p.radarEnabled && p.radarRange) {
        const rKm = parseLengthKm(p.radarRange);
        if (rKm > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, kmToPx(rKm), 0, Math.PI * 2);
          ctx.strokeStyle =
            p.side === "blue"
              ? "rgba(56, 189, 248, 0.22)"
              : p.side === "red"
                ? "rgba(248, 113, 113, 0.22)"
                : "rgba(163, 230, 53, 0.22)";
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      }

      if (wpnOn) {
        const wKm = estimateWeaponRangeKm(p.weaponType, p.weaponQty);
        if (wKm > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, kmToPx(wKm), 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(250, 204, 21, 0.28)";
          ctx.setLineDash([2, 4]);
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 4. Command chain C2 links
    if (c2On) {
      for (const p of curPlats) {
        if (!p.commander) continue;
        const cmd = byName.get(p.commander);
        if (!cmd) continue;
        const p1 = map.project([parseCoordDeg(p.lon), parseCoordDeg(p.lat)]);
        const p2 = map.project([parseCoordDeg(cmd.lon), parseCoordDeg(cmd.lat)]);
        ctx.save();
        ctx.strokeStyle = "rgba(192, 132, 252, 0.55)";
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.fillStyle = "#c084fc";
        ctx.fillText("C2", (p1.x + p2.x) / 2 + 4, (p1.y + p2.y) / 2 - 4);
        ctx.restore();
      }
    }

    // 5. Multi-waypoint routes, leg ETA & platform icons
    curPlats.forEach((u, idx) => {
      const lat = parseCoordDeg(u.lat);
      const lon = parseCoordDeg(u.lon);
      const p = map.project([lon, lat]);
      const col = sideColor(u.side);
      const hdgDeg = parseFloat(u.heading) || 0;

      if (u.waypoints.length > 0) {
        const geoPts = [
          { lat, lon, spd: parseSpeedMps(u.speed) || 240 },
          ...u.waypoints.map((w) => ({
            lat: parseCoordDeg(w.lat),
            lon: parseCoordDeg(w.lon),
            spd: parseSpeedMps(w.speed || u.speed) || 240,
          })),
        ];
        const pts = geoPts.map((g) => map.project([g.lon, g.lat]));

        ctx.save();
        ctx.strokeStyle =
          u.side === "blue"
            ? "rgba(56, 189, 248, 0.78)"
            : u.side === "red"
              ? "rgba(248, 113, 113, 0.78)"
              : "rgba(163, 230, 53, 0.78)";
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = idx === curSel ? 2.1 : 1.3;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) {
          ctx.lineTo(pts[k].x, pts[k].y);
        }
        if (u.loopRoute && pts.length > 1) {
          ctx.lineTo(pts[0].x, pts[0].y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Show leg distance & ETA on selected platform
        if (idx === curSel) {
          ctx.font = "10px Consolas, monospace";
          for (let k = 1; k < pts.length; k++) {
            const distKm = haversineKm(geoPts[k - 1].lat, geoPts[k - 1].lon, geoPts[k].lat, geoPts[k].lon);
            const spd = Math.max(1, geoPts[k].spd);
            const eta = formatDurationEta((distKm * 1000) / spd);
            const legTxt = `${distKm.toFixed(1)}km · ${eta}`;
            const mx = (pts[k - 1].x + pts[k].x) / 2;
            const my = (pts[k - 1].y + pts[k].y) / 2;
            const tw = ctx.measureText(legTxt).width;
            ctx.fillStyle = "rgba(12, 18, 24, 0.85)";
            ctx.fillRect(mx - tw / 2 - 4, my - 13, tw + 8, 15);
            ctx.fillStyle = "#fde047";
            ctx.fillText(legTxt, mx - tw / 2, my - 2);
          }
        }

        for (let k = 1; k < pts.length; k++) {
          const wp = pts[k];
          ctx.fillStyle = idx === curSel ? "#facc15" : col;
          ctx.beginPath();
          ctx.moveTo(wp.x, wp.y - 5);
          ctx.lineTo(wp.x + 5, wp.y);
          ctx.lineTo(wp.x, wp.y + 5);
          ctx.lineTo(wp.x - 5, wp.y);
          ctx.closePath();
          ctx.fill();
          ctx.fillText(`WP${k}`, wp.x + 7, wp.y + 3);
        }
        ctx.restore();
      }

      if ((parseFloat(u.speed) || 0) > 0) {
        const rad = ((hdgDeg - 90) * Math.PI) / 180;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + Math.cos(rad) * 18, p.y + Math.sin(rad) * 18);
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 1.7;

      if (u.kind === "airbase") {
        ctx.strokeRect(-10, -5, 20, 10);
        ctx.beginPath();
        ctx.moveTo(-7, 0);
        ctx.lineTo(7, 0);
        ctx.stroke();
      } else if (u.kind === "sam") {
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(7, 6);
        ctx.lineTo(-7, 6);
        ctx.closePath();
        ctx.stroke();
      } else if (u.kind === "ew_radar") {
        ctx.beginPath();
        ctx.arc(0, 0, 7, Math.PI, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-7, 4);
        ctx.lineTo(7, 4);
        ctx.stroke();
      } else if (u.kind === "ship" || u.kind === "carrier") {
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(9, 0);
        ctx.lineTo(0, 8);
        ctx.lineTo(-9, 0);
        ctx.closePath();
        ctx.stroke();
        if (u.kind === "carrier") ctx.fillRect(-4, -2, 8, 4);
      } else if (u.kind === "submarine") {
        ctx.beginPath();
        ctx.arc(0, 2, 7, 0, Math.PI, false);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-7, 2);
        ctx.lineTo(7, 2);
        ctx.stroke();
      } else {
        ctx.rotate(((hdgDeg - 90) * Math.PI) / 180);
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-6, -5);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-6, 5);
        ctx.closePath();
        ctx.stroke();
        if (u.kind === "aew") {
          ctx.beginPath();
          ctx.arc(-1, 0, 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();

      if (idx === curSel) {
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 1.8;
        ctx.strokeRect(p.x - 14, p.y - 14, 28, 28);
      }

      ctx.fillStyle = col;
      ctx.font = "11px Consolas, monospace";
      ctx.fillText(u.name, p.x + 12, p.y + 4);
    });

    // 6. Measure ruler overlay
    const ms = measureStateRef.current;
    if (ms.start && ms.end) {
      const p1 = map.project([ms.start.lon, ms.start.lat]);
      const p2 = map.project([ms.end.lon, ms.end.lat]);
      const km = haversineKm(ms.start.lat, ms.start.lon, ms.end.lat, ms.end.lon);
      const nmi = km / 1.852;
      const brg = bearingDeg(ms.start.lat, ms.start.lon, ms.end.lat, ms.end.lon);
      ctx.save();
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = `${km.toFixed(1)} km (${nmi.toFixed(1)} nmi) · ${brg.toFixed(0)}°`;
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      ctx.fillStyle = "rgba(15, 23, 32, 0.9)";
      ctx.fillRect(mx - 4, my - 16, ctx.measureText(label).width + 12, 18);
      ctx.fillStyle = "#facc15";
      ctx.fillText(label, mx + 2, my - 3);
      ctx.restore();
    }
  };

  useEffect(() => {
    if (!mapContainerRef.current) return;
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildBasemapStyle(styleInitRef.current),
      center: [119.35, 24.35],
      zoom: 7.3,
      minZoom: 0.8,
      attributionControl: false,
    });
    mapRef.current = map;

    const redraw = () => drawRef.current();
    map.on("style.load", () => {
      map.setProjection({ type: styleInitRef.current === "warlock_globe" ? "globe" : "mercator" });
      redraw();
    });
    map.on("load", redraw);
    map.on("styledata", redraw);
    map.on("move", redraw);
    map.on("zoom", redraw);
    map.on("resize", redraw);

    const ro = new ResizeObserver(() => {
      map.resize();
      drawRef.current();
    });
    if (mapWrapRef.current) {
      ro.observe(mapWrapRef.current);
    }

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleInitRef.current === basemap) return;
    styleInitRef.current = basemap;
    map.setStyle(buildBasemapStyle(basemap));
    map.once("style.load", () => {
      map.setProjection({ type: basemap === "warlock_globe" ? "globe" : "mercator" });
      drawRef.current();
    });
  }, [basemap]);

  useEffect(() => {
    drawRef.current();
  }, [platforms, zones, selectedIdx, selectedZoneIdx, showRadar, showWeaponRange, showCommandChain, showZones]);

  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [focusTarget.lon, focusTarget.lat],
      zoom: Math.max(mapRef.current.getZoom(), 7.8),
      duration: 380,
    });
  }, [focusTarget]);

  function fitAllPlatforms() {
    const map = mapRef.current;
    if (!map || (platforms.length === 0 && zones.length === 0)) return;
    let minLon = 180;
    let maxLon = -180;
    let minLat = 90;
    let maxLat = -90;
    for (const u of platforms) {
      const lat = parseCoordDeg(u.lat);
      const lon = parseCoordDeg(u.lon);
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      for (const w of u.waypoints) {
        const wlat = parseCoordDeg(w.lat);
        const wlon = parseCoordDeg(w.lon);
        minLon = Math.min(minLon, wlon);
        maxLon = Math.max(maxLon, wlon);
        minLat = Math.min(minLat, wlat);
        maxLat = Math.max(maxLat, wlat);
      }
    }
    for (const z of zones) {
      if (z.shape === "circular") {
        const lat = parseCoordDeg(z.centerLat);
        const lon = parseCoordDeg(z.centerLon);
        minLon = Math.min(minLon, lon);
        maxLon = Math.max(maxLon, lon);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      } else {
        for (const p of z.points) {
          const lat = parseCoordDeg(p.lat);
          const lon = parseCoordDeg(p.lon);
          minLon = Math.min(minLon, lon);
          maxLon = Math.max(maxLon, lon);
          minLat = Math.min(minLat, lat);
          maxLat = Math.max(maxLat, lat);
        }
      }
    }
    if (maxLon - minLon < 0.05 && maxLat - minLat < 0.05) {
      map.flyTo({ center: [minLon, minLat], zoom: 7.5, duration: 250 });
    } else {
      map.fitBounds(
        [
          [minLon - 0.35, minLat - 0.25],
          [maxLon + 0.35, maxLat + 0.25],
        ],
        { padding: 50, duration: 250 }
      );
    }
  }

  function finishPolygonZone() {
    if (polyPointsRef.current.length >= 3) {
      latestRef.current.onCreatePolygonZone(
        polyPointsRef.current.map((pt) => ({
          lat: formatAfsimLat(pt.lat),
          lon: formatAfsimLon(pt.lon),
        }))
      );
    }
    polyPointsRef.current = [];
    setPolyCount(0);
    latestRef.current.onChangeTool("select");
    drawRef.current();
  }

  function hitTestPlatformOrWaypoint(px: number, py: number): { platIdx: number; wpIdx: number } {
    const map = mapRef.current;
    const st = latestRef.current;
    if (!map) return { platIdx: -1, wpIdx: -1 };

    if (st.selectedIdx >= 0 && st.platforms[st.selectedIdx]) {
      const selPlat = st.platforms[st.selectedIdx];
      let bestWp = -1;
      let bestWpDist = 14;
      selPlat.waypoints.forEach((w, wpIdx) => {
        const wpPt = map.project([parseCoordDeg(w.lon), parseCoordDeg(w.lat)]);
        const d = Math.hypot(wpPt.x - px, wpPt.y - py);
        if (d < bestWpDist) {
          bestWpDist = d;
          bestWp = wpIdx;
        }
      });
      if (bestWp >= 0) return { platIdx: st.selectedIdx, wpIdx: bestWp };
    }

    let bestIdx = -1;
    let bestDist = 18;
    st.platforms.forEach((u, idx) => {
      const up = map.project([parseCoordDeg(u.lon), parseCoordDeg(u.lat)]);
      const d = Math.hypot(up.x - px, up.y - py);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    return { platIdx: bestIdx, wpIdx: -1 };
  }

  function handleMouseDown(ev: React.MouseEvent<HTMLDivElement>) {
    const map = mapRef.current;
    const wrap = mapWrapRef.current;
    if (!map || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const ll = map.unproject([px, py]);
    const st = latestRef.current;

    if (ev.button === 2) {
      if (st.tool !== "select") {
        measureStateRef.current = { start: null, end: null, locked: false };
        circleZoneRef.current = { center: null, radiusKm: 40 };
        polyPointsRef.current = [];
        setPolyCount(0);
        st.onChangeTool("select");
        drawRef.current();
        return;
      }
      const hit = hitTestPlatformOrWaypoint(px, py);
      if (hit.wpIdx >= 0) {
        setContextMenu({ kind: "waypoint", x: px, y: py, platIdx: hit.platIdx, wpIdx: hit.wpIdx });
      } else if (hit.platIdx >= 0) {
        st.onSelectPlatform(hit.platIdx);
        setContextMenu({ kind: "platform", x: px, y: py, platIdx: hit.platIdx });
      } else {
        setContextMenu({ kind: "empty", x: px, y: py, lat: ll.lat, lon: ll.lng });
      }
      return;
    }

    if (ev.button !== 0) return;
    if (contextMenu) setContextMenu(null);

    if (st.tool === "place" && st.activeAsset) {
      st.onPlaceAsset(ll.lat, ll.lng);
      return;
    }

    if (st.tool === "zone_circle") {
      if (!circleZoneRef.current.center) {
        circleZoneRef.current = { center: { lat: ll.lat, lon: ll.lng }, radiusKm: 25 };
        drawRef.current();
      } else {
        const c = circleZoneRef.current.center;
        const rKm = Math.max(5, Math.round(haversineKm(c.lat, c.lon, ll.lat, ll.lng)));
        circleZoneRef.current = { center: null, radiusKm: 40 };
        st.onCreateCircularZone(c.lat, c.lon, rKm);
        st.onChangeTool("select");
        drawRef.current();
      }
      return;
    }

    if (st.tool === "zone_poly") {
      polyPointsRef.current = [...polyPointsRef.current, { lat: ll.lat, lon: ll.lng }];
      setPolyCount(polyPointsRef.current.length);
      drawRef.current();
      return;
    }

    if (st.tool === "measure") {
      const ms = measureStateRef.current;
      if (!ms.start || ms.locked) {
        measureStateRef.current = {
          start: { lat: ll.lat, lon: ll.lng },
          end: { lat: ll.lat, lon: ll.lng },
          locked: false,
        };
      } else {
        ms.end = { lat: ll.lat, lon: ll.lng };
        ms.locked = true;
      }
      drawRef.current();
      return;
    }

    if ((st.tool === "waypoint" || ev.shiftKey) && st.selectedIdx >= 0 && st.platforms[st.selectedIdx]) {
      st.onAppendWaypoint(st.selectedIdx, ll.lat, ll.lng);
      return;
    }

    const hit = hitTestPlatformOrWaypoint(px, py);
    if (hit.wpIdx >= 0) {
      st.onDragStartCheckpoint();
      dragTargetRef.current = { kind: "waypoint", platIdx: hit.platIdx, wpIdx: hit.wpIdx };
      map.dragPan.disable();
      return;
    }
    if (hit.platIdx >= 0) {
      st.onSelectPlatform(hit.platIdx);
      st.onDragStartCheckpoint();
      dragTargetRef.current = { kind: "platform", idx: hit.platIdx };
      map.dragPan.disable();
      return;
    }

    // Hit-test circular zone center label for selection
    let hitZone = -1;
    st.zones.forEach((z, zi) => {
      if (z.shape === "circular") {
        const zp = map.project([parseCoordDeg(z.centerLon), parseCoordDeg(z.centerLat)]);
        if (Math.hypot(zp.x - px, zp.y - py) < 22) hitZone = zi;
      }
    });
    if (hitZone >= 0) st.onSelectZone(hitZone);
  }

  function handleMouseMove(ev: React.MouseEvent<HTMLDivElement>) {
    const map = mapRef.current;
    const wrap = mapWrapRef.current;
    if (!map || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const ll = map.unproject([px, py]);
    setCursorLatLon({ lat: ll.lat, lon: ll.lng });

    const dt = dragTargetRef.current;
    if (dt) {
      if (dt.kind === "platform") {
        latestRef.current.onMovePlatform(dt.idx, ll.lat, ll.lng);
      } else {
        latestRef.current.onMoveWaypoint(dt.platIdx, dt.wpIdx, ll.lat, ll.lng);
      }
    } else if (latestRef.current.tool === "zone_circle" && circleZoneRef.current.center) {
      const c = circleZoneRef.current.center;
      circleZoneRef.current.radiusKm = Math.max(5, haversineKm(c.lat, c.lon, ll.lat, ll.lng));
      drawRef.current();
    } else if (
      latestRef.current.tool === "measure" &&
      measureStateRef.current.start &&
      !measureStateRef.current.locked
    ) {
      measureStateRef.current.end = { lat: ll.lat, lon: ll.lng };
      drawRef.current();
    }
  }

  function handleMouseUp() {
    if (dragTargetRef.current) {
      dragTargetRef.current = null;
      mapRef.current?.dragPan.enable();
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div className="map-toolbar">
        <div className="editor-row">
          <button
            className={tool === "select" ? "tool-active" : ""}
            onClick={() => onChangeTool("select")}
            title="快捷键 1"
          >
            选择/拖拽 (1)
          </button>
          <button
            className={tool === "place" ? "tool-active" : ""}
            disabled={!activeAsset}
            onClick={() => onChangeTool("place")}
            title="快捷键 2"
          >
            放置 (2)
          </button>
          <button
            className={tool === "waypoint" ? "tool-active" : ""}
            disabled={selectedIdx < 0 || !platforms[selectedIdx]}
            onClick={() => onChangeTool("waypoint")}
            title="快捷键 3"
          >
            航路点 (3)
          </button>
          <button
            className={tool === "zone_circle" ? "tool-active" : ""}
            onClick={() => {
              circleZoneRef.current = { center: null, radiusKm: 40 };
              onChangeTool("zone_circle");
            }}
            title="快捷键 4：先点圆心，再点半径"
          >
            圆形区 (4)
          </button>
          <button
            className={tool === "zone_poly" ? "tool-active" : ""}
            onClick={() => {
              polyPointsRef.current = [];
              setPolyCount(0);
              onChangeTool("zone_poly");
            }}
          >
            多边形区
          </button>
          {tool === "zone_poly" && polyCount >= 3 && (
            <button className="btn-primary" onClick={finishPolygonZone}>
              完成多边形 ({polyCount}点)
            </button>
          )}
          <button
            className={tool === "measure" ? "tool-active" : ""}
            onClick={() => {
              measureStateRef.current = { start: null, end: null, locked: false };
              onChangeTool("measure");
            }}
            title="快捷键 5"
          >
            测距 (5)
          </button>
          <button onClick={fitAllPlatforms} title="快捷键 F">居中适配 (F)</button>
        </div>

        <div className="editor-row">
          <button
            onClick={() => mapRef.current?.flyTo({ center: [105, 25], zoom: 1.5, duration: 550 })}
            title="缩放到全球视角查看离线世界地图"
          >
            全球视图
          </button>
          <select
            value={basemap}
            onChange={(e) => onChangeBasemap(e.target.value as BasemapMode)}
            title="切换底图图层"
          >
            <option value="warlock_tactical">Warlock 全球战术图 (离线)</option>
            <option value="warlock_globe">Warlock 3D 地球 (离线)</option>
            <option value="offline_coast">暗色矢量全球图 (离线)</option>
            <option value="grid_only">纯经纬网格</option>
            <option value="online_dark">在线暗色矢量图 (Carto)</option>
          </select>
        </div>
      </div>

      <div
        ref={mapWrapRef}
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          cursor: tool !== "select" ? "crosshair" : "default",
        }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onDoubleClick={() => {
          if (tool === "zone_poly" && polyPointsRef.current.length >= 3) {
            finishPolygonZone();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />
        <canvas
          ref={canvasRef}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
        />
        <div className="map-hud-coord mono">
          {tool === "zone_circle"
            ? "[圆形区] 点击圆心 → 移动确定半径再点击（右键取消） | "
            : tool === "zone_poly"
              ? `[多边形区] 点击添加顶点(${polyCount})，双击或点「完成多边形」闭合 | `
              : ""}
          光标: {Math.abs(cursorLatLon.lat).toFixed(4)}°{cursorLatLon.lat >= 0 ? "n" : "s"},{" "}
          {Math.abs(cursorLatLon.lon).toFixed(4)}°{cursorLatLon.lon >= 0 ? "e" : "w"} | DMS:{" "}
          {formatDmsLat(cursorLatLon.lat)} {formatDmsLon(cursorLatLon.lon)} | 平台:{" "}
          {platforms.length} · 区域: {zones.length}
        </div>

        {contextMenu && (
          <div
            className="map-context-menu"
            style={{ left: Math.min(contextMenu.x, 800), top: Math.min(contextMenu.y, 520) }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {contextMenu.kind === "platform" && (
              <>
                <div className="muted-txt" style={{ padding: "3px 8px" }}>
                  {platforms[contextMenu.platIdx]?.name}
                </div>
                <button
                  className="menu-action"
                  onClick={() => {
                    onSelectPlatform(contextMenu.platIdx);
                    onChangeTool("waypoint");
                    setContextMenu(null);
                  }}
                >
                  <span>追加航路点</span>
                </button>
                <button
                  className="menu-action"
                  onClick={() => {
                    onCreateFormation(contextMenu.platIdx, "pair", 1);
                    setContextMenu(null);
                  }}
                >
                  <span>生成双机编队 (+1 僚机)</span>
                </button>
                <button
                  className="menu-action"
                  onClick={() => {
                    onCreateFormation(contextMenu.platIdx, "wedge", 3);
                    setContextMenu(null);
                  }}
                >
                  <span>生成四机楔形编队 (+3 僚机)</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-action"
                  onClick={() => {
                    onReverseRoute(contextMenu.platIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>反转航线顺序</span>
                </button>
                <button
                  className="menu-action"
                  onClick={() => {
                    onToggleLoopRoute(contextMenu.platIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>切换闭环巡逻 (goto START)</span>
                </button>
                <button
                  className="menu-action"
                  onClick={() => {
                    onClearRoute(contextMenu.platIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>清空航线</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-action"
                  onClick={() => {
                    onDuplicatePlatform(contextMenu.platIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>复制平台</span>
                </button>
                <button
                  className="menu-action"
                  style={{ color: "var(--red)" }}
                  onClick={() => {
                    onDeletePlatform(contextMenu.platIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>删除平台</span>
                </button>
              </>
            )}

            {contextMenu.kind === "waypoint" && (
              <>
                <div className="muted-txt" style={{ padding: "3px 8px" }}>
                  WP{contextMenu.wpIdx + 1}
                </div>
                <button
                  className="menu-action"
                  onClick={() => {
                    onInsertWaypointMidpoint(contextMenu.platIdx, contextMenu.wpIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>在此之前插入中点</span>
                </button>
                <button
                  className="menu-action"
                  style={{ color: "var(--red)" }}
                  onClick={() => {
                    onDeleteWaypoint(contextMenu.platIdx, contextMenu.wpIdx);
                    setContextMenu(null);
                  }}
                >
                  <span>删除此航路点</span>
                </button>
              </>
            )}

            {contextMenu.kind === "empty" && (
              <>
                {activeAsset && (
                  <button
                    className="menu-action"
                    onClick={() => {
                      onPlaceAsset(contextMenu.lat, contextMenu.lon);
                      setContextMenu(null);
                    }}
                  >
                    <span>在此放置 [{placeSide}] {activeAsset.display_name}</span>
                  </button>
                )}
                <button
                  className="menu-action"
                  onClick={() => {
                    onCreateCircularZone(contextMenu.lat, contextMenu.lon, 45);
                    setContextMenu(null);
                  }}
                >
                  <span>在此创建 45km 圆形巡逻区</span>
                </button>
                <button
                  className="menu-action"
                  onClick={() => {
                    fitAllPlatforms();
                    setContextMenu(null);
                  }}
                >
                  <span>居中适配全部兵力</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
