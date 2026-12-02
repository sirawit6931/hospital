"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import * as maplibregl from "maplibre-gl";
import {
  Box,
  Building2,
  Compass,
  Eye,
  Globe,
  Info,
  Layers,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Navigation,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";
import type { Category, MapNode, RouteResponse } from "@/lib/api";
import {
  buildDirectionalUserMarkerHTML,
  createGeoJsonCircle,
} from "@/lib/hospital";
import {
  apply3DOverrides,
  bindMapNodesTo3DBuildings,
  buildCameraOcclusionRay,
  pointInRing,
  routeNearRing,
  type Building3DProps,
  type Map3DOverridesPayload,
  type MapViewMode,
  type SakonHospital3DDataset,
} from "@/lib/hospital3d";
import type { ActiveNavigationProgress } from "@/lib/navigation";
import ActiveNavigationOverlay from "@/components/ActiveNavigationOverlay";
import LanguageToggle from "@/components/LanguageToggle";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatDistance,
  formatFloorCount,
  getBuildingName,
  getCategoryName,
  translateMultiline,
  translatePlaceName,
} from "@/lib/hospitalTranslations";

export interface Public3DMapLiveController {
  updateLivePose: (
    coords: [number, number],
    headingDeg: number,
    options?: { followCamera?: boolean; useJumpTo?: boolean }
  ) => void;
}

interface Public3DMapProps {
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  buildings: MapNode[];
  categories?: Category[];
  previewVersionId?: number | null;
  liveControllerRef?: MutableRefObject<Public3DMapLiveController | null>;
  displayOriginCoords: [number, number];
  rawOriginCoords: [number, number];
  userHeadingDeg: number;
  gpsStatus: "idle" | "locating" | "ready" | "fallback";
  gpsAccuracyMeters: number | null;
  followUser: boolean;
  headingUpMode: boolean;
  locateTrigger: number;
  isSnappedToPath: boolean;
  closestPointOnPath?: [number, number] | null;
  offPathDistanceM?: number;
  isAutoRerouting: boolean;
  distanceToTargetMeters: number | null;
  focusedNode: MapNode | null;
  highlightedBuildingIds?: number[] | null;
  targetBuilding: MapNode | null;
  routeData: RouteResponse | null;
  isNavigating: boolean;
  navProgress: ActiveNavigationProgress | null;
  voiceEnabled: boolean;
  isSimulatingWalk: boolean;
  recenterTrigger: number;
  mockGpsEnabled: boolean;
  isMockWalking: boolean;
  mockWalkProgress: number;
  hasLeftPanelOpen?: boolean;
  onSelectBuilding: (building: MapNode) => void;
  onLocateMe: () => void;
  onChangeFollowUser: (follow: boolean) => void;
  onToggleHeadingUp: () => void;
  onToggleVoice: () => void;
  onToggleSimulateWalk: () => void;
  onEndNavigation: () => void;
  onRecenterNavigation: () => void;
  onToggleMockGps: () => void;
  onMockMapClick: (lat: number, lng: number) => void;
  onToggleMockWalk: () => void;
  onChangeMockProgress: (progressPercent: number) => void;
  onResetMockWalk: () => void;
}

const DEFAULT_3D_CENTER: [number, number] = [104.1581, 17.1633]; // [lng, lat]
const DEFAULT_3D_ZOOM = 15.5;
const DEFAULT_3D_PITCH = 50;
const DEFAULT_NAV_PITCH = 46;
const DEFAULT_NAV_ZOOM = 18.7;
const CUBIC_EASE_OUT = (t: number) => 1 - Math.pow(1 - t, 3);
const DEFAULT_3D_BEARING = -18;

const WORLD_OUTER_RING: [number, number][] = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];

const VECTOR_3D_ONLY_LAYERS = [
  "campus-ground",
  "greens-fill",
  "greens-outline",
  "water-fill",
  "water-outline",
  "parking-fill",
  "parking-outline",
  "roads-external-casing",
  "roads-external-fill",
  "roads-internal-casing",
  "roads-internal-fill",
  "buildings-shadow",
  "trees-3d",
  "walkways-3d",
  "buildings-3d",
  "buildings-3d-translucent",
];

// Verified free CORS-enabled Thai PBF glyphs (Noto Sans Regular / Bold with Thai 0E00-0E7F)
const MAPLIBRE_THAI_GLYPHS_URL =
  "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const CATEGORY_LABEL_TH: Record<string, string> = {
  er: "อุบัติเหตุฉุกเฉิน / ผู้ป่วยนอก",
  opd: "ผู้ป่วยนอก (OPD)",
  specialty: "ศูนย์เฉพาะทาง / หอผู้ป่วยใน",
  diagnostic: "ตรวจวินิจฉัย / รังสี / MRI / กายภาพ",
  maternal_child: "ตึกร่มเย็น / เด็ก / สูติ-นรีเวช",
  support: "อาคารบริการและสนับสนุน",
};

const CATEGORY_LABEL_EN: Record<string, string> = {
  er: "Emergency / Outpatient",
  opd: "Outpatient (OPD)",
  specialty: "Specialty Center / Inpatient Wards",
  diagnostic: "Diagnostics / Radiology / MRI / Rehab",
  maternal_child: "Romyen Building / Pediatrics / OB-GYN",
  support: "Service & Support Building",
};

const INDOOR_NODE_TYPE_LABEL: Record<string, string> = {
  building_entrance: "ทางเข้าอาคาร",
  indoor_walkway: "ทางเดิน",
  elevator: "ลิฟต์",
  stairs: "บันได",
  building: "จุดหมาย",
};

const BUILDING_INTERACTIVE_LAYERS = [
  "buildings-3d",
  "buildings-3d-translucent",
  "buildings-2d-fill",
];

let cachedDataset: SakonHospital3DDataset | null = null;
let cachedDatasetPromise: Promise<SakonHospital3DDataset> | null = null;

function loadSakonHospital3DDataset(): Promise<SakonHospital3DDataset> {
  if (cachedDataset) return Promise.resolve(cachedDataset);
  if (!cachedDatasetPromise) {
    cachedDatasetPromise = fetch("/data/sakon-hospital-3d.json")
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Map data request failed: ${res.status}`);
        }
        return res.json() as Promise<SakonHospital3DDataset>;
      })
      .then((data) => {
        cachedDataset = data;
        return data;
      })
      .catch((error: unknown) => {
        cachedDatasetPromise = null;
        throw error;
      });
  }
  return cachedDatasetPromise;
}

function Public3DMap({
  mapViewMode,
  onChangeMapViewMode,
  buildings,
  categories = [],
  previewVersionId = null,
  liveControllerRef,
  displayOriginCoords,
  rawOriginCoords,
  userHeadingDeg,
  gpsStatus,
  gpsAccuracyMeters,
  followUser,
  headingUpMode,
  locateTrigger,
  isSnappedToPath,
  closestPointOnPath = null,
  offPathDistanceM = 0,
  isAutoRerouting,
  distanceToTargetMeters,
  focusedNode,
  highlightedBuildingIds = null,
  targetBuilding,
  routeData,
  isNavigating,
  navProgress,
  voiceEnabled,
  isSimulatingWalk,
  recenterTrigger,
  mockGpsEnabled,
  isMockWalking,
  mockWalkProgress,
  hasLeftPanelOpen = false,
  onSelectBuilding,
  onLocateMe,
  onChangeFollowUser,
  onToggleHeadingUp,
  onToggleVoice,
  onToggleSimulateWalk,
  onEndNavigation,
  onRecenterNavigation,
  onToggleMockGps,
  onMockMapClick,
  onToggleMockWalk,
  onChangeMockProgress,
  onResetMockWalk,
}: Public3DMapProps) {
  const { lang, t, translationVersion } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const rawGhostMarkerRef = useRef<maplibregl.Marker | null>(null);
  const targetMarkerRef = useRef<maplibregl.Marker | null>(null);
  const focusedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const highlightedMarkersRef = useRef<maplibregl.Marker[]>([]);
  const userInsideFeatureIdsRef = useRef<Set<string | number>>(new Set());
  const userInsideBaseBuildingsRef = useRef<
    ReturnType<typeof bindMapNodesTo3DBuildings> | null
  >(null);

  const [dataset, setDataset] = useState<SakonHospital3DDataset | null>(
    cachedDataset
  );
  const [datasetError, setDatasetError] = useState(false);
  const [overrides3D, setOverrides3D] = useState<Map3DOverridesPayload | null>(
    null
  );
  const [mapReady, setMapReady] = useState(false);
  const [orbitMode, setOrbitMode] = useState(false);
  const [bearingDeg, setBearingDeg] = useState(0);
  const [forceTranslucent, setForceTranslucent] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [indoorBuildingId, setIndoorBuildingId] = useState<number | null>(null);
  const [indoorFloor, setIndoorFloor] = useState<string | null>(null);
  const [selectedCampusInfo, setSelectedCampusInfo] =
    useState<Building3DProps | null>(null);

  const indoorBuildingRoutes = useMemo(() => {
    const groups = new Map<number, NonNullable<RouteResponse["route_nodes"]>>();
    for (const node of routeData?.route_nodes ?? []) {
      if (!node.building_node_id) continue;
      const group = groups.get(node.building_node_id) ?? [];
      group.push(node);
      groups.set(node.building_node_id, group);
    }
    return Array.from(groups.entries()).map(([buildingId, nodes]) => ({
      buildingId,
      nodes,
      building: buildings.find((building) => building.id === buildingId),
      floors: Array.from(new Set(nodes.map((node) => node.floor.trim()))),
    }));
  }, [routeData?.route_nodes, buildings]);

  const selectedIndoorBuildingId = indoorBuildingRoutes.some(
    (route) => route.buildingId === indoorBuildingId
  )
    ? indoorBuildingId
    : null;
  const activeIndoorRoute = indoorBuildingRoutes.find(
    (route) => route.buildingId === selectedIndoorBuildingId
  );
  const activeIndoorFloor =
    activeIndoorRoute?.floors.find((floor) => floor === indoorFloor) ??
    activeIndoorRoute?.floors[0] ??
    null;
  const activeIndoorPath = useMemo(
    () =>
      activeIndoorRoute?.nodes
        .filter((node) => node.floor.trim() === activeIndoorFloor)
        .map((node) => [node.lat, node.lng] as [number, number]) ?? [],
    [activeIndoorRoute, activeIndoorFloor]
  );

  const controlsPopoverRef = useRef<HTMLDivElement | null>(null);
  const legendPopoverRef = useRef<HTMLDivElement | null>(null);

  // Close floating popovers when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        controlsPopoverRef.current &&
        !controlsPopoverRef.current.contains(target)
      ) {
        setControlsOpen(false);
      }
      if (
        legendPopoverRef.current &&
        !legendPopoverRef.current.contains(target)
      ) {
        setLegendOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, []);

  // Refs for stable event callbacks without recreating WebGL context
  const mockGpsRef = useRef(mockGpsEnabled);
  const onMockMapClickRef = useRef(onMockMapClick);
  const onSelectBuildingRef = useRef(onSelectBuilding);
  const onChangeFollowUserRef = useRef(onChangeFollowUser);
  const isNavigatingRef = useRef(isNavigating);
  const hoveredIdRef = useRef<string | number | null>(null);
  const lastHoverMoveAtRef = useRef<number>(0);
  const lastNavCameraAtRef = useRef<number>(0);
  const lastRotateStateAtRef = useRef<number>(0);
  const compassIconRef = useRef<SVGSVGElement | null>(null);
  const nodeByFeatureIdRef = useRef<Map<string, MapNode>>(new Map());

  useEffect(() => {
    isNavigatingRef.current = isNavigating;
    // Clear any lingering hover highlight immediately when entering Active Navigation
    if (isNavigating && hoveredIdRef.current !== null && mapRef.current) {
      mapRef.current.setFeatureState(
        { source: "buildings", id: hoveredIdRef.current },
        { hover: false }
      );
      hoveredIdRef.current = null;
      mapRef.current.getCanvas().style.cursor = "";
    }
    if (mapRef.current && mapRef.current.getLayer("buildings-3d")) {
      try {
        mapRef.current.setPaintProperty(
          "buildings-3d",
          "fill-extrusion-opacity",
          isNavigating ? 0.72 : 0.94
        );
      } catch {
        // ignore if style not yet ready
      }
    }
  }, [isNavigating]);

  // Imperative 60fps pose & camera controller (bypasses React state completely during Active Navigation / Simulation)
  useEffect(() => {
    if (!liveControllerRef) return;
    liveControllerRef.current = {
      updateLivePose: (coords, headingDeg, options) => {
        const map = mapRef.current;
        if (!map) return;

        if (!userMarkerRef.current) {
          const el = document.createElement("div");
          el.className = "pointer-events-none";
          el.dataset.mode = mockGpsRef.current ? "mock" : "live";
          el.innerHTML = buildDirectionalUserMarkerHTML(0, mockGpsRef.current, false);
          userMarkerRef.current = new maplibregl.Marker({
            element: el,
            anchor: "center",
            rotationAlignment: "map",
            pitchAlignment: "map",
          })
            .setLngLat([coords[1], coords[0]])
            .setRotation(headingDeg)
            .addTo(map);
        } else {
          userMarkerRef.current.setLngLat([coords[1], coords[0]]);
          userMarkerRef.current.setRotation(headingDeg);
        }

        if (options?.followCamera) {
          if (options.useJumpTo) {
            // Smooth angular damping inside requestAnimationFrame — zero overlapping easeTo animations
            const curBearing = map.getBearing();
            const diff = ((headingDeg - curBearing + 540) % 360) - 180;
            const smoothBearing = curBearing + diff * 0.16;
            map.jumpTo({
              center: [coords[1], coords[0]],
              bearing: smoothBearing,
              pitch: DEFAULT_NAV_PITCH,
              zoom: Math.max(map.getZoom(), DEFAULT_NAV_ZOOM),
              padding: { top: 145, bottom: 135, left: 20, right: 20 },
            });
          } else {
            const now = performance.now();
            if (now - lastNavCameraAtRef.current >= 280) {
              lastNavCameraAtRef.current = now;
              map.easeTo({
                center: [coords[1], coords[0]],
                bearing: headingDeg,
                pitch: DEFAULT_NAV_PITCH,
                zoom: Math.max(map.getZoom(), DEFAULT_NAV_ZOOM),
                padding: { top: 145, bottom: 135, left: 20, right: 20 },
                duration: 280,
                essential: true,
              });
            }
          }
        }
      },
    };
    return () => {
      liveControllerRef.current = null;
    };
  }, [liveControllerRef]);

  useEffect(() => {
    mockGpsRef.current = mockGpsEnabled;
  }, [mockGpsEnabled]);

  useEffect(() => {
    onMockMapClickRef.current = onMockMapClick;
  }, [onMockMapClick]);

  useEffect(() => {
    onSelectBuildingRef.current = onSelectBuilding;
  }, [onSelectBuilding]);

  useEffect(() => {
    onChangeFollowUserRef.current = onChangeFollowUser;
  }, [onChangeFollowUser]);

  // Load curated Sakon Nakhon Hospital 3D GeoJSON + any saved Admin 3D overrides
  useEffect(() => {
    let cancelled = false;

    loadSakonHospital3DDataset()
      .then((data) => {
        if (!cancelled) {
          setDatasetError(false);
          setDataset(data);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("Failed to load the hospital 3D map data.", error);
          setDatasetError(true);
        }
      });

    const overridesUrl = previewVersionId
      ? `/api/map-3d-overrides?preview_version_id=${previewVersionId}`
      : "/api/map-3d-overrides";

    fetch(overridesUrl, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((ov: Map3DOverridesPayload | null) => {
        if (!cancelled && ov) setOverrides3D(ov);
      })
      .catch(() => {
        // Optional overrides
      });

    return () => {
      cancelled = true;
    };
  }, [previewVersionId]);

  // Apply Admin 3D model overrides (buildings + custom campus elements)
  const effectiveDataset = useMemo(() => {
    if (!dataset) return null;
    return apply3DOverrides(dataset, overrides3D);
  }, [dataset, overrides3D]);

  // Bind PostgreSQL map_nodes, and make buildings translucent along route corridor during Active Navigation
  const boundBuildings = useMemo(() => {
    if (!effectiveDataset) return null;
    return bindMapNodesTo3DBuildings(
      effectiveDataset,
      buildings,
      targetBuilding?.id ?? null,
      routeData?.path ?? null,
      forceTranslucent,
      null,
      null,
      { isNavigating, corridorBufferM: 13 }
    );
  }, [
    effectiveDataset,
    buildings,
    targetBuilding?.id,
    routeData?.path,
    forceTranslucent,
    isNavigating,
  ]);

  useEffect(() => {
    if (boundBuildings) {
      nodeByFeatureIdRef.current = boundBuildings.nodeByFeatureId;
    }
  }, [boundBuildings]);

  // Initialize MapLibre GL JS WebGL 3D Map once dataset is loaded
  useEffect(() => {
    if (!containerRef.current || !dataset || mapRef.current) return;

    // Point MapLibre GL JS worker to /public/maplibre-gl-csp-worker.js for Next.js Turbopack compatibility
    maplibregl.setWorkerUrl("/maplibre-gl-csp-worker.js");

    // Build inverse campus mask polygon (world outer ring with Sakon Nakhon Hospital campus hole)
    const campusRing = dataset.campus?.features?.[0]?.geometry?.coordinates?.[0];
    const campusInverseMaskFC: GeoJSON.FeatureCollection =
      campusRing && campusRing.length >= 4
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: {
                  type: "Polygon",
                  coordinates: [WORLD_OUTER_RING, campusRing],
                },
              },
            ],
          }
        : EMPTY_FC;

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: dataset.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
      bearing: 0,
      minZoom: 15.5,
      maxZoom: 19,
      maxPitch: 75,
      dragRotate: true,
      pitchWithRotate: true,
      touchPitch: true,
      maxBounds: [
        [104.1490, 17.1555],
        [104.1670, 17.1710],
      ],
      attributionControl: false,
      style: {
        version: 8,
        glyphs: MAPLIBRE_THAI_GLYPHS_URL,
        light: {
          anchor: "viewport",
          color: "#FFFFFF",
          intensity: 0.45,
          position: [1.5, 200, 42],
        },
        sources: {
          satelliteTiles: {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 17,
          },
          streetTiles: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            maxzoom: 18,
          },
          campusMask: {
            type: "geojson",
            data: campusInverseMaskFC,
          },
          campus: {
            type: "geojson",
            data: dataset.campus as unknown as GeoJSON.FeatureCollection,
          },
          water: {
            type: "geojson",
            data: dataset.water as unknown as GeoJSON.FeatureCollection,
          },
          greens: {
            type: "geojson",
            data: dataset.greens as unknown as GeoJSON.FeatureCollection,
          },
          parking: {
            type: "geojson",
            data: dataset.parking as unknown as GeoJSON.FeatureCollection,
          },
          roads: {
            type: "geojson",
            data: dataset.roads as unknown as GeoJSON.FeatureCollection,
          },
          walkways: {
            type: "geojson",
            data: dataset.walkways as unknown as GeoJSON.FeatureCollection,
          },
          coveredWalkwayLines: {
            type: "geojson",
            data: (dataset.covered_walkway_lines ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          trees: {
            type: "geojson",
            data: (dataset.trees ||
              EMPTY_FC) as unknown as GeoJSON.FeatureCollection,
          },
          buildings: {
            type: "geojson",
            data: dataset.buildings as unknown as GeoJSON.FeatureCollection,
          },
          buildingLabels: {
            type: "geojson",
            data: dataset.labels as unknown as GeoJSON.FeatureCollection,
          },
          entrances: {
            type: "geojson",
            data: dataset.entrances as unknown as GeoJSON.FeatureCollection,
          },
          route: { type: "geojson", data: EMPTY_FC },
          routePassed: { type: "geojson", data: EMPTY_FC },
          connector: { type: "geojson", data: EMPTY_FC },
          tether: { type: "geojson", data: EMPTY_FC },
          userAccuracy: { type: "geojson", data: EMPTY_FC },
        },
        layers: [
          // Soft Apple-Maps-style background canvas
          {
            id: "bg-canvas",
            type: "background",
            paint: { "background-color": "#E6EDF4" },
          },
          // High-Res Satellite Raster Layer (Esri World Imagery with smooth MapLibre overzoom past z17)
          {
            id: "raster-satellite",
            type: "raster",
            source: "satelliteTiles",
            layout: { visibility: "none" },
            paint: { "raster-fade-duration": 200 },
          },
          // 2D Road Raster Layer (OSM Standard Street Map with smooth MapLibre overzoom past z18)
          {
            id: "raster-street",
            type: "raster",
            source: "streetTiles",
            layout: { visibility: "none" },
            paint: { "raster-fade-duration": 200 },
          },
          // Inverse Campus Mask for Satellite & 2D Road modes (hides external tiles outside hospital perimeter)
          {
            id: "campus-inverse-mask",
            type: "fill",
            source: "campusMask",
            layout: { visibility: "none" },
            paint: {
              "fill-color": "#E6EDF4",
              "fill-opacity": 1,
            },
          },
          // Hospital Campus Ground (OSM way/494975554)
          {
            id: "campus-ground",
            type: "fill",
            source: "campus",
            paint: {
              "fill-color": "#F8FAFC",
              "fill-opacity": 1,
            },
          },
          {
            id: "campus-outline",
            type: "line",
            source: "campus",
            paint: {
              "line-color": "#94A3B8",
              "line-width": 2.2,
              "line-dasharray": [3, 1.5],
            },
          },
          // Manicured hospital lawns & green zones
          {
            id: "greens-fill",
            type: "fill",
            source: "greens",
            paint: {
              "fill-color": "#C6F6D5",
              "fill-opacity": 0.85,
            },
          },
          {
            id: "greens-outline",
            type: "line",
            source: "greens",
            paint: {
              "line-color": "#86EFAC",
              "line-width": 1.2,
            },
          },
          // Hospital Pond (OSM way/494975546)
          {
            id: "water-fill",
            type: "fill",
            source: "water",
            paint: {
              "fill-color": "#BAE6FD",
              "fill-opacity": 0.95,
            },
          },
          {
            id: "water-outline",
            type: "line",
            source: "water",
            paint: {
              "line-color": "#38BDF8",
              "line-width": 1.8,
            },
          },
          // Parking Zones
          {
            id: "parking-fill",
            type: "fill",
            source: "parking",
            paint: {
              "fill-color": "#DCE5EF",
              "fill-opacity": 0.95,
            },
          },
          {
            id: "parking-outline",
            type: "line",
            source: "parking",
            paint: {
              "line-color": "#94A3B8",
              "line-width": 1.3,
              "line-dasharray": [2, 2],
            },
          },
          // External major & neighborhood roads
          {
            id: "roads-external-casing",
            type: "line",
            source: "roads",
            filter: ["!=", ["get", "scope"], "internal"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#CBD5E1",
              "line-width": [
                "case",
                ["==", ["get", "scope"], "major"],
                12,
                7,
              ],
            },
          },
          {
            id: "roads-external-fill",
            type: "line",
            source: "roads",
            filter: ["!=", ["get", "scope"], "internal"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": [
                "case",
                ["==", ["get", "scope"], "major"],
                9,
                5,
              ],
            },
          },
          // Internal Hospital Roads
          {
            id: "roads-internal-casing",
            type: "line",
            source: "roads",
            filter: ["==", ["get", "scope"], "internal"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#CBD5E1",
              "line-width": 8.5,
            },
          },
          {
            id: "roads-internal-fill",
            type: "line",
            source: "roads",
            filter: ["==", ["get", "scope"], "internal"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 6,
            },
          },
          // Covered Walkway Network (ทางเชื่อมอาคารมีหลังคา — warm amber-orange & sky glow)
          {
            id: "covered-walkway-casing",
            type: "line",
            source: "coveredWalkwayLines",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 9,
              "line-opacity": 0.9,
            },
          },
          {
            id: "covered-walkway-line",
            type: "line",
            source: "coveredWalkwayLines",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FB923C",
              "line-width": 5,
              "line-opacity": 0.85,
              "line-dasharray": [2.2, 1.2],
            },
          },
          // Subtle ground shadows underneath 3D buildings
          {
            id: "buildings-shadow",
            type: "fill",
            source: "buildings",
            paint: {
              "fill-color": "#0F172A",
              "fill-opacity": 0.14,
              "fill-translate": [5, 6],
            },
          },
          // 2D Building Footprint Fill (shown in Satellite & 2D Road modes so buildings remain clickable & readable)
          {
            id: "buildings-2d-fill",
            type: "fill",
            source: "buildings",
            layout: { visibility: "none" },
            paint: {
              "fill-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-opacity": 0.65,
            },
          },
          // Crisp architectural footprint outline (isometric wall-map style)
          {
            id: "buildings-outline",
            type: "line",
            source: "buildings",
            paint: {
              "line-color": "#475569",
              "line-width": 1.1,
              "line-opacity": 0.55,
            },
          },
          // Stylized 3D Trees (matching isometric wall map greenery)
          {
            id: "trees-3d",
            type: "fill-extrusion",
            source: "trees",
            paint: {
              "fill-extrusion-color": ["coalesce", ["get", "color"], "#4D9A3D"],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 6],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 2],
              "fill-extrusion-opacity": 0.9,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Real-Time GPS Accuracy Halo Ring
          {
            id: "user-accuracy-fill",
            type: "fill",
            source: "userAccuracy",
            paint: {
              "fill-color": "#14B8A6",
              "fill-opacity": 0.14,
            },
          },
          {
            id: "user-accuracy-outline",
            type: "line",
            source: "userAccuracy",
            paint: {
              "line-color": "#0F766E",
              "line-width": 1.4,
              "line-opacity": 0.45,
            },
          },
          // Already-walked Navigation Segment (Faded Slate Gray during Active Navigation)
          {
            id: "route-passed-casing",
            type: "line",
            source: "routePassed",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 9.5,
              "line-opacity": 0.78,
            },
          },
          {
            id: "route-passed-line",
            type: "line",
            source: "routePassed",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#94A3B8",
              "line-width": 5.5,
              "line-opacity": 0.85,
            },
          },
          // Active Navigation Walking Route (White casing + Sky-blue glowing path — visible even under translucent buildings!)
          {
            id: "route-casing",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 11.5,
              "line-opacity": 0.96,
            },
          },
          {
            id: "route-line",
            type: "line",
            source: "route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0EA5E9",
              "line-width": 6.5,
              "line-opacity": 1,
            },
          },
          {
            id: "route-indoor-point",
            type: "circle",
            source: "route",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 8,
              "circle-color": "#0EA5E9",
              "circle-stroke-width": 3,
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // Mock GPS Snap-to-Path Tether Line
          {
            id: "mock-tether",
            type: "line",
            source: "tether",
            paint: {
              "line-color": "#F59E0B",
              "line-width": 2.5,
              "line-dasharray": [2, 2],
            },
          },
          // Covered 3D Walkways Canopy (soft light translucent sky/amber tint)
          {
            id: "walkways-3d",
            type: "fill-extrusion",
            source: "walkways",
            paint: {
              "fill-extrusion-color": "#FDBA74",
              "fill-extrusion-height": ["coalesce", ["get", "height"], 4.0],
              "fill-extrusion-base": 2.6,
              "fill-extrusion-opacity": 0.48,
            },
          },
          // Solid 3D Buildings (Normal opacity 0.92)
          {
            id: "buildings-3d",
            type: "fill-extrusion",
            source: "buildings",
            filter: ["!=", ["get", "route_through"], true],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.94,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // Translucent 3D Buildings (opacity 0.35 when active route passes through ground floor or X-Ray mode ON)
          {
            id: "buildings-3d-translucent",
            type: "fill-extrusion",
            source: "buildings",
            filter: ["==", ["get", "route_through"], true],
            paint: {
              "fill-extrusion-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["boolean", ["feature-state", "hover"], false],
                "#14B8A6",
                ["coalesce", ["get", "color"], "#94A3B8"],
              ],
              "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "base_height"], 0],
              "fill-extrusion-opacity": 0.24,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          // X-Ray Route Overlay (renders above 3D buildings so walking path stays readable even behind building corners)
          {
            id: "route-xray-line",
            type: "line",
            source: "route",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#38BDF8",
              "line-width": 3.5,
              "line-opacity": 0.72,
              "line-dasharray": [2.2, 1.8],
            },
          },
          // Off-Path Dashed Connector (guides user from actual GPS position to the closest snapped point on custom walkway)
          {
            id: "offpath-connector-casing",
            type: "line",
            source: "connector",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#FFFFFF",
              "line-width": 7.5,
              "line-opacity": 0.9,
            },
          },
          {
            id: "offpath-connector-line",
            type: "line",
            source: "connector",
            filter: ["==", ["geometry-type"], "LineString"],
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "#0F766E",
              "line-width": 4,
              "line-opacity": 0.95,
              "line-dasharray": [1.8, 1.8],
            },
          },
          {
            id: "offpath-connector-entry",
            type: "circle",
            source: "connector",
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 6,
              "circle-color": "#0EA5E9",
              "circle-stroke-width": 2.5,
              "circle-stroke-color": "#FFFFFF",
            },
          },
          // === MAPLIBRE SYMBOL LAYERS (Collision-avoided Thai Labels with white halo & minzoom tiers) ===
          // Tier 1: Primary Hospital Buildings (Always shown cleanly at overview zoom)
          {
            id: "labels-buildings-primary",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 15,
            filter: ["==", ["get", "priority"], 1],
            layout: {
              "text-field": ["get", "short_name"],
              "text-font": ["Noto Sans Bold"],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15.5,
                11.5,
                17.5,
                14,
              ],
              "text-max-width": 10,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-ignore-placement": false,
              "text-padding": 6,
              "symbol-sort-key": ["coalesce", ["get", "sort_key"], 10],
            },
            paint: {
              "text-color": [
                "case",
                ["boolean", ["get", "is_target"], false],
                "#BE123C",
                ["==", ["get", "category"], "er"],
                "#BE123C",
                "#0F172A",
              ],
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.4,
              "text-halo-blur": 0.4,
            },
          },
          // Tier 2: Secondary Clinics & Wards (Shown smoothly on zoom >= 16.8 without overlapping)
          {
            id: "labels-buildings-secondary",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 16.8,
            filter: ["==", ["get", "priority"], 2],
            layout: {
              "text-field": ["get", "short_name"],
              "text-font": ["Noto Sans Regular"],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                16.8,
                10.5,
                18.5,
                12.5,
              ],
              "text-max-width": 9,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-ignore-placement": false,
              "text-padding": 5,
              "symbol-sort-key": ["coalesce", ["get", "sort_key"], 25],
            },
            paint: {
              "text-color": "#1E293B",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
              "text-halo-blur": 0.3,
            },
          },
          // Tier 3: Support Buildings / Staff Quarters / Service Facilities (Shown cleanly on zoom >= 17.3)
          {
            id: "labels-buildings-detail",
            type: "symbol",
            source: "buildingLabels",
            minzoom: 17.3,
            filter: ["==", ["get", "priority"], 3],
            layout: {
              "text-field": ["get", "short_name"],
              "text-font": ["Noto Sans Regular"],
              "text-size": 10.5,
              "text-max-width": 9,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-padding": 5,
              "symbol-sort-key": 40,
            },
            paint: {
              "text-color": "#475569",
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2,
            },
          },
          // Tier 3: Water & Parking Labels matching official hospital wall maps (zoom >= 16.9)
          {
            id: "labels-entrances-parking",
            type: "symbol",
            source: "entrances",
            minzoom: 16.9,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Noto Sans Bold"],
              "text-size": 11,
              "text-max-width": 10,
              "text-anchor": "center",
              "text-allow-overlap": false,
              "text-padding": 5,
              "symbol-sort-key": 50,
            },
            paint: {
              "text-color": [
                "match",
                ["get", "kind"],
                "parking",
                "#1D4ED8",
                "water",
                "#0369A1",
                "#0F766E",
              ],
              "text-halo-color": "#FFFFFF",
              "text-halo-width": 2.2,
            },
          },
        ],
      },
    });

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right"
    );

    map.on("load", () => {
      setMapReady(true);
    });

    map.on("rotate", () => {
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      if (compassIconRef.current) {
        compassIconRef.current.style.transform = `rotate(${-b}deg)`;
      }
      // Avoid 60fps React re-renders during Active Navigation rotation
      if (isNavigatingRef.current) return;
      const now = performance.now();
      if (now - lastRotateStateAtRef.current >= 120) {
        lastRotateStateAtRef.current = now;
        setBearingDeg(b);
      }
    });

    map.on("rotateend", () => {
      if (isNavigatingRef.current) return;
      const b = ((Math.round(map.getBearing()) % 360) + 360) % 360;
      setBearingDeg(b);
    });

    // Disengage auto-follow when user manually pans/drags or rotates the map
    map.on("dragstart", (e) => {
      if (e.originalEvent) {
        onChangeFollowUserRef.current(false);
      }
    });
    map.on("rotatestart", (e) => {
      if (e.originalEvent) {
        onChangeFollowUserRef.current(false);
      }
    });

    // Hover & Click handlers across solid, translucent 3D, and 2D building layers
    for (const layerId of BUILDING_INTERACTIVE_LAYERS) {
      map.on("mousemove", layerId, (e) => {
        // Completely disable hover feature-state churn during Active Navigation to prevent 3D building flicker & GPU overhead
        if (isNavigatingRef.current) return;
        const now = performance.now();
        if (now - lastHoverMoveAtRef.current < 60) return;
        lastHoverMoveAtRef.current = now;

        map.getCanvas().style.cursor = mockGpsRef.current
          ? "crosshair"
          : "pointer";
        const feat = e.features?.[0];
        if (!feat || feat.id === undefined) return;
        if (hoveredIdRef.current === feat.id) return;
        if (hoveredIdRef.current !== null) {
          map.setFeatureState(
            { source: "buildings", id: hoveredIdRef.current },
            { hover: false }
          );
        }
        hoveredIdRef.current = feat.id;
        map.setFeatureState(
          { source: "buildings", id: hoveredIdRef.current },
          { hover: true }
        );
      });

      map.on("mouseleave", layerId, () => {
        if (isNavigatingRef.current) return;
        map.getCanvas().style.cursor = mockGpsRef.current ? "crosshair" : "";
        if (hoveredIdRef.current !== null) {
          map.setFeatureState(
            { source: "buildings", id: hoveredIdRef.current },
            { hover: false }
          );
          hoveredIdRef.current = null;
        }
      });

      map.on("click", layerId, (e) => {
        if (mockGpsRef.current) {
          onMockMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
          return;
        }
        const feat = e.features?.[0];
        if (!feat) return;
        const props = feat.properties as unknown as Building3DProps;
        const linkedNode =
          nodeByFeatureIdRef.current.get(props.id) ||
          (props.parent_id
            ? nodeByFeatureIdRef.current.get(props.parent_id)
            : undefined);
        if (linkedNode) {
          setSelectedCampusInfo(null);
          onSelectBuildingRef.current(linkedNode);
        } else {
          setSelectedCampusInfo(props);
        }
      });
    }

    // Click on open ground (for Mock GPS positioning or dismissing info card)
    map.on("click", (e) => {
      const hits = map.queryRenderedFeatures(e.point, {
        layers: BUILDING_INTERACTIVE_LAYERS,
      });
      if (hits.length > 0) return;

      if (mockGpsRef.current) {
        onMockMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      } else {
        setSelectedCampusInfo(null);
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
      userMarkerRef.current?.remove();
      rawGhostMarkerRef.current?.remove();
      targetMarkerRef.current?.remove();
      focusedMarkerRef.current?.remove();
      highlightedMarkersRef.current.forEach((m) => m.remove());
      highlightedMarkersRef.current = [];
      userInsideFeatureIdsRef.current.clear();
      userInsideBaseBuildingsRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [dataset]);

  // Update cursor dynamically when Mock GPS toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getCanvas().style.cursor = mockGpsEnabled ? "crosshair" : "";
  }, [mockGpsEnabled, mapReady]);

  // Instant Layer & Pitch Switch across 3D / Satellite / 2D Road on the SAME MapLibre instance
  // Preserves center, zoom, bearing, route, GPS marker, focused building, and campus bounds!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const is3D = mapViewMode === "3d";
    const isSat = mapViewMode === "satellite";
    const isStreet = mapViewMode === "street";

    const setVis = (layerId: string, visible: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(
          layerId,
          "visibility",
          visible ? "visible" : "none"
        );
      }
    };

    // 1. Toggle raster base layers & inverse campus mask
    setVis("raster-satellite", isSat);
    setVis("raster-street", isStreet);
    setVis("campus-inverse-mask", isSat || isStreet);

    // 2. Toggle 3D vector ground / extrusions vs 2D footprints
    for (const id of VECTOR_3D_ONLY_LAYERS) {
      setVis(id, is3D);
    }
    setVis("buildings-2d-fill", !is3D);

    // 3. Tune 2D footprint & outline styling per mode
    if (map.getLayer("buildings-2d-fill")) {
      map.setPaintProperty("buildings-2d-fill", "fill-opacity", isSat ? 0.22 : 0.65);
    }
    if (map.getLayer("buildings-outline")) {
      map.setPaintProperty(
        "buildings-outline",
        "line-color",
        isSat ? "#FFFFFF" : isStreet ? "#334155" : "#475569"
      );
      map.setPaintProperty(
        "buildings-outline",
        "line-width",
        isSat ? 1.8 : isStreet ? 1.5 : 1.1
      );
      map.setPaintProperty(
        "buildings-outline",
        "line-opacity",
        isSat ? 0.92 : isStreet ? 0.85 : 0.55
      );
    }
    if (map.getLayer("campus-outline")) {
      map.setPaintProperty(
        "campus-outline",
        "line-color",
        isSat ? "#14B8A6" : isStreet ? "#0F766E" : "#94A3B8"
      );
      map.setPaintProperty(
        "campus-outline",
        "line-width",
        is3D ? 2.2 : 2.6
      );
    }

    // 4. Smoothly animate pitch ONLY (preserving current center, zoom, and bearing)
    if (!isNavigating) {
      const targetPitch = is3D ? DEFAULT_3D_PITCH : 0;
      if (Math.abs(map.getPitch() - targetPitch) > 0.5) {
        map.easeTo({
          pitch: targetPitch,
          duration: 500,
          easing: CUBIC_EASE_OUT,
          essential: true,
        });
      }
    }
  }, [mapViewMode, mapReady, isNavigating]);

  const buildingById = useMemo(() => {
    const map = new Map<number, MapNode>();
    for (const b of buildings) {
      map.set(b.id, b);
    }
    return map;
  }, [buildings]);

  // Sync bound 3D buildings & MapLibre Symbol Layer labels whenever DB buildings / route / target / lang changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !boundBuildings) return;

    const bldgSrc = map.getSource("buildings") as
      | maplibregl.GeoJSONSource
      | undefined;
    bldgSrc?.setData({
      type: "FeatureCollection",
      features: boundBuildings.features,
    } as unknown as GeoJSON.FeatureCollection);

    const labelSrc = map.getSource("buildingLabels") as
      | maplibregl.GeoJSONSource
      | undefined;
    const localizedLabelFeatures = boundBuildings.labelFeatures.map((feat) => {
      const p = feat.properties;
      if (lang === "en") {
        const linkedNode =
          boundBuildings.nodeByFeatureId.get(p.id) ||
          (p.linked_node_id ? buildingById.get(p.linked_node_id) : undefined);
        const rawNameEn = linkedNode
          ? (linkedNode as unknown as Record<string, unknown>).name_en
          : null;
        const nodeNameEn =
          typeof rawNameEn === "string" && rawNameEn.trim().length > 0
            ? rawNameEn.trim()
            : null;
        return {
          ...feat,
          properties: {
            ...p,
            short_name:
              nodeNameEn || translatePlaceName(p.short_name || p.name, "en"),
            name:
              nodeNameEn || translatePlaceName(p.name || p.short_name, "en"),
          },
        };
      }
      // Thai mode: keeps existing Thai labels untouched, translates pure-English admin-added labels to Thai
      return {
        ...feat,
        properties: {
          ...p,
          short_name: translatePlaceName(p.short_name || p.name, "th"),
          name: translatePlaceName(p.name || p.short_name, "th"),
        },
      };
    });

    labelSrc?.setData({
      type: "FeatureCollection",
      features: localizedLabelFeatures,
    } as unknown as GeoJSON.FeatureCollection);
  }, [boundBuildings, buildingById, lang, mapReady, translationVersion]);

  // Rebuild building translucency ONLY when the user enters/leaves a building OR when a foreground building crosses the chase-camera sightline.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !boundBuildings || !effectiveDataset) return;

    const cameraRay = isNavigating
      ? buildCameraOcclusionRay(displayOriginCoords, userHeadingDeg, 38)
      : null;

    const insideIds = new Set<string>();
    const insideLinkedNodeIds = new Set<number>();
    for (const feature of boundBuildings.features) {
      const ring = feature.geometry.coordinates[0];
      if (!ring || ring.length < 4) continue;
      const userInside = pointInRing(
        displayOriginCoords[1],
        displayOriginCoords[0],
        ring
      );
      const blocksCamera = Boolean(
        cameraRay && routeNearRing(cameraRay, ring, 7)
      );
      if (userInside || blocksCamera) {
        insideIds.add(feature.properties.id);
        if (feature.properties.parent_id) {
          insideIds.add(feature.properties.parent_id);
        }
        if (feature.properties.linked_node_id != null) {
          insideLinkedNodeIds.add(feature.properties.linked_node_id);
        }
      }
    }

    const nextFeatureIds = new Set<string | number>();
    for (const feature of boundBuildings.features) {
      const { id, parent_id, linked_node_id } = feature.properties;
      const isOccluding =
        insideIds.has(id) ||
        Boolean(parent_id && insideIds.has(parent_id)) ||
        (linked_node_id != null && insideLinkedNodeIds.has(linked_node_id));
      if (isOccluding && feature.id !== undefined) {
        nextFeatureIds.add(feature.id);
      }
    }

    const previousFeatureIds = userInsideFeatureIdsRef.current;
    const sameInsideBuildings =
      previousFeatureIds.size === nextFeatureIds.size &&
      Array.from(previousFeatureIds).every((id) => nextFeatureIds.has(id));
    const baseBuildingsChanged =
      userInsideBaseBuildingsRef.current !== boundBuildings;

    if (
      !sameInsideBuildings ||
      (baseBuildingsChanged && nextFeatureIds.size > 0)
    ) {
      const source = map.getSource("buildings") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (source) {
        const data =
          nextFeatureIds.size > 0
            ? bindMapNodesTo3DBuildings(
                effectiveDataset,
                buildings,
                targetBuilding?.id ?? null,
                routeData?.path ?? null,
                forceTranslucent,
                null,
                displayOriginCoords,
                {
                  isNavigating,
                  cameraRay,
                  corridorBufferM: 13,
                }
              )
            : boundBuildings;
        source.setData({
          type: "FeatureCollection",
          features: data.features,
        } as unknown as GeoJSON.FeatureCollection);
      }
    }

    userInsideFeatureIdsRef.current = nextFeatureIds;
    userInsideBaseBuildingsRef.current = boundBuildings;
  }, [
    boundBuildings,
    buildings,
    displayOriginCoords,
    effectiveDataset,
    forceTranslucent,
    isNavigating,
    mapReady,
    routeData?.path,
    targetBuilding?.id,
    userHeadingDeg,
  ]);

  // Sync static campus environment layers ONLY when dataset overrides or language changes (never on route/GPS moves)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !effectiveDataset) return;

    const syncSource = (id: string, data: unknown) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src && data) src.setData(data as GeoJSON.FeatureCollection);
    };
    syncSource("parking", effectiveDataset.parking);
    syncSource("greens", effectiveDataset.greens);
    syncSource("water", effectiveDataset.water);
    syncSource("walkways", effectiveDataset.walkways);
    syncSource("coveredWalkwayLines", effectiveDataset.covered_walkway_lines || EMPTY_FC);
    syncSource("trees", effectiveDataset.trees || EMPTY_FC);

    const localizedEntrances = effectiveDataset.entrances?.features
      ? {
          ...effectiveDataset.entrances,
          features: effectiveDataset.entrances.features.map((feat) => ({
            ...feat,
            properties: {
              ...feat.properties,
              name: translatePlaceName(feat.properties?.name, lang),
            },
          })),
        }
      : effectiveDataset.entrances;
    syncSource("entrances", localizedEntrances);
  }, [effectiveDataset, lang, mapReady, translationVersion]);

  // 1. Sync Active Route Polyline Data (throttled during Active Navigation so route setData doesn't spam GPU)
  const lastRouteSyncRef = useRef<{
    routeRef: RouteResponse | null;
    isNav: boolean;
    traveledM: number;
    hasArrived: boolean;
  }>({ routeRef: null, isNav: false, traveledM: -999, hasArrived: false });
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const routeSrc = map.getSource("route") as
      | maplibregl.GeoJSONSource
      | undefined;
    const passedSrc = map.getSource("routePassed") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!routeSrc) return;

    const path = routeData?.path ?? null;
    if (path && path.length >= 2) {
      if (selectedIndoorBuildingId !== null) {
        const coords = activeIndoorPath.map(([lat, lng]) => [lng, lat]);
        routeSrc.setData(
          coords.length >= 2
            ? {
                type: "FeatureCollection",
                features: [
                  {
                    type: "Feature",
                    properties: { floor: activeIndoorFloor ?? "" },
                    geometry: { type: "LineString", coordinates: coords },
                  },
                ],
              }
            : coords.length === 1
              ? {
                  type: "FeatureCollection",
                  features: [
                    {
                      type: "Feature",
                      properties: { floor: activeIndoorFloor ?? "" },
                      geometry: { type: "Point", coordinates: coords[0] },
                    },
                  ],
                }
              : EMPTY_FC
        );
        passedSrc?.setData(EMPTY_FC);
      } else if (isNavigating && navProgress) {
        const prev = lastRouteSyncRef.current;
        const sameRoute = prev.routeRef === routeData && prev.isNav === true;
        if (
          sameRoute &&
          prev.hasArrived === navProgress.hasArrived &&
          Math.abs(navProgress.traveledDistanceM - prev.traveledM) < 2
        ) {
          return;
        }
        lastRouteSyncRef.current = {
          routeRef: routeData,
          isNav: true,
          traveledM: navProgress.traveledDistanceM,
          hasArrived: navProgress.hasArrived,
        };
        const remCoords = navProgress.remainingPath.map(([lat, lng]) => [
          lng,
          lat,
        ]);
        const passCoords = navProgress.passedPath.map(([lat, lng]) => [
          lng,
          lat,
        ]);
        routeSrc.setData(
          remCoords.length >= 2
            ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: remCoords },
                },
              ],
            }
            : EMPTY_FC
        );
        passedSrc?.setData(
          passCoords.length >= 2
            ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: passCoords },
                },
              ],
            }
            : EMPTY_FC
        );
      } else {
        lastRouteSyncRef.current = {
          routeRef: routeData,
          isNav: false,
          traveledM: -999,
          hasArrived: false,
        };
        passedSrc?.setData(EMPTY_FC);
        const lngLatCoords = path.map(([lat, lng]) => [lng, lat]);
        routeSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: lngLatCoords,
              },
            },
          ],
        });
      }
    } else {
      lastRouteSyncRef.current = {
        routeRef: null,
        isNav: false,
        traveledM: -999,
        hasArrived: false,
      };
      routeSrc.setData(EMPTY_FC);
      passedSrc?.setData(EMPTY_FC);
    }
  }, [
    routeData,
    isNavigating,
    navProgress,
    mapReady,
    selectedIndoorBuildingId,
    activeIndoorPath,
    activeIndoorFloor,
  ]);

  // 2. Single-Shot Smooth Camera Fit when a new Route arrives (never re-runs on GPS jitter or tilt changes)
  const prevFittedRouteKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || isNavigating || mockGpsEnabled || selectedIndoorBuildingId !== null) return;

    const path = routeData?.path ?? null;
    if (!path || path.length < 2) {
      prevFittedRouteKeyRef.current = null;
      return;
    }

    const routeKey = `${routeData?.target_building?.id ?? "none"}-${routeData?.start_node?.id ?? "gps"
      }-${Math.round(routeData?.total_distance_m ?? 0)}-${selectedIndoorBuildingId ?? "campus"}`;
    if (prevFittedRouteKeyRef.current === routeKey) return;
    prevFittedRouteKeyRef.current = routeKey;

    if (activeIndoorPath.length === 1) {
      const [lat, lng] = activeIndoorPath[0];
      map.stop();
      map.easeTo({
        center: [lng, lat],
        zoom: 18.5,
        pitch: Math.min(map.getPitch(), 35),
        duration: 550,
        essential: true,
      });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lng] of path) {
      bounds.extend([lng, lat]);
    }

    const isWide = typeof window !== "undefined" && window.innerWidth >= 768;
    const dynamicPadding = {
      top: isWide ? 84 : 124,
      bottom: isWide ? 72 : 240,
      left: isWide && hasLeftPanelOpen ? 420 : 48,
      right: isWide ? 84 : 56,
    };

    map.stop();
    map.fitBounds(bounds, {
      padding: dynamicPadding,
      maxZoom: 18.5,
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [routeData, mapReady, isNavigating, mockGpsEnabled, hasLeftPanelOpen, selectedIndoorBuildingId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || selectedIndoorBuildingId === null || activeIndoorPath.length === 0) {
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lng] of activeIndoorPath) {
      bounds.extend([lng, lat]);
    }
    map.stop();
    map.fitBounds(bounds, {
      padding: { top: 170, bottom: 100, left: 80, right: 80 },
      maxZoom: 19,
      pitch: Math.min(map.getPitch(), 35),
      bearing: map.getBearing(),
      duration: 550,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [selectedIndoorBuildingId, activeIndoorFloor, activeIndoorPath, mapReady]);

  // Sync Target Destination Pulsing Pin (reuse existing Marker instance to prevent flicker)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!targetBuilding) {
      targetMarkerRef.current?.remove();
      targetMarkerRef.current = null;
      return;
    }

    if (targetMarkerRef.current) {
      targetMarkerRef.current.setLngLat([
        targetBuilding.lng,
        targetBuilding.lat,
      ]);
      return;
    }

    const el = document.createElement("div");
    el.className = "pointer-events-none";
    el.innerHTML = `
      <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:-7px;border-radius:9999px;background:#BE123C;opacity:0.28;"></span>
        <span style="width:24px;height:24px;border-radius:9999px;background:#BE123C;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;">
          <span style="width:8px;height:8px;border-radius:9999px;background:#FFFFFF;"></span>
        </span>
      </div>
    `;

    targetMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "center",
    })
      .setLngLat([targetBuilding.lng, targetBuilding.lat])
      .addTo(map);
  }, [targetBuilding, mapReady]);

  // Sync Focused / Inspected Building Dimensional Marker with Subtle Ripple Waves
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!focusedNode || targetBuilding?.id === focusedNode.id) {
      focusedMarkerRef.current?.remove();
      focusedMarkerRef.current = null;
      return;
    }

    if (focusedMarkerRef.current) {
      focusedMarkerRef.current.setLngLat([focusedNode.lng, focusedNode.lat]);
      return;
    }

    const el = document.createElement("div");
    el.className = "pointer-events-none";
    el.innerHTML = `
      <div style="position:relative;width:44px;height:44px;display:flex;align-items:center;justify-content:center;">
        <span class="focus-ripple-ring" style="position:absolute;width:28px;height:28px;border-radius:9999px;border:2px solid #0F766E;background:rgba(15,118,110,0.16);pointer-events:none;"></span>
        <span class="focus-ripple-ring-delayed" style="position:absolute;width:28px;height:28px;border-radius:9999px;border:1.5px solid #14B8A6;background:rgba(20,184,166,0.10);pointer-events:none;"></span>
        <span style="position:absolute;bottom:11px;width:16px;height:6px;border-radius:9999px;background:rgba(15,23,42,0.28);filter:blur(2px);"></span>
        <div class="focus-pin-bob" style="position:relative;width:22px;height:22px;border-radius:9999px;background:linear-gradient(145deg,#14B8A6 0%,#0F766E 100%);border:3px solid #FFFFFF;box-shadow:0 4px 12px rgba(15,118,110,0.45),0 2px 4px rgba(15,23,42,0.25);display:flex;align-items:center;justify-content:center;">
          <span style="width:7px;height:7px;border-radius:9999px;background:#FFFFFF;box-shadow:0 0 4px rgba(255,255,255,0.9);"></span>
        </div>
      </div>
    `;

    focusedMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "center",
    })
      .setLngLat([focusedNode.lng, focusedNode.lat])
      .addTo(map);

    return () => {
      // Keep marker alive during lng/lat updates; only remove when unmounting map
    };
  }, [focusedNode, targetBuilding?.id, mapReady]);

  // Sync User GPS Directional Triangle Marker (Snapped to Path & aligned to 3D map ground/rotation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "pointer-events-none";
      userMarkerRef.current = new maplibregl.Marker({
        element: el,
        anchor: "center",
        rotationAlignment: "map",
        pitchAlignment: "map",
      })
        .setLngLat([displayOriginCoords[1], displayOriginCoords[0]])
        .setRotation(userHeadingDeg)
        .addTo(map);
    }

    const modeTag = mockGpsEnabled ? "mock" : "live";
    const markerEl = userMarkerRef.current.getElement();
    if (markerEl.dataset.mode !== modeTag) {
      markerEl.dataset.mode = modeTag;
      markerEl.innerHTML = buildDirectionalUserMarkerHTML(0, mockGpsEnabled, false);
    }

    userMarkerRef.current.setLngLat([
      displayOriginCoords[1],
      displayOriginCoords[0],
    ]);
    userMarkerRef.current.setRotation(userHeadingDeg);

    // Update real-time GPS accuracy circle around user
    const accSrc = map.getSource("userAccuracy") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (accSrc) {
      if (!mockGpsEnabled && gpsStatus === "ready" && gpsAccuracyMeters !== null) {
        const clampedRadius = Math.max(3, Math.min(45, gpsAccuracyMeters));
        accSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Polygon",
                coordinates: [
                  createGeoJsonCircle(
                    displayOriginCoords[0],
                    displayOriginCoords[1],
                    clampedRadius
                  ),
                ],
              },
            },
          ],
        });
      } else {
        accSrc.setData(EMPTY_FC);
      }
    }

    const tetherSrc = map.getSource("tether") as
      | maplibregl.GeoJSONSource
      | undefined;
    const connectorSrc = map.getSource("connector") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (mockGpsEnabled && isSnappedToPath) {
      if (!rawGhostMarkerRef.current) {
        const ghostEl = document.createElement("div");
        ghostEl.className = "pointer-events-none";
        ghostEl.innerHTML = `<span style="display:block;width:12px;height:12px;border-radius:9999px;background:rgba(245,158,11,0.58);border:2px solid #FFFFFF;"></span>`;
        rawGhostMarkerRef.current = new maplibregl.Marker({
          element: ghostEl,
          anchor: "center",
        })
          .setLngLat([rawOriginCoords[1], rawOriginCoords[0]])
          .addTo(map);
      } else {
        rawGhostMarkerRef.current.setLngLat([
          rawOriginCoords[1],
          rawOriginCoords[0],
        ]);
      }

      tetherSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                [rawOriginCoords[1], rawOriginCoords[0]],
                [displayOriginCoords[1], displayOriginCoords[0]],
              ],
            },
          },
        ],
      });
    } else {
      rawGhostMarkerRef.current?.remove();
      rawGhostMarkerRef.current = null;
      tetherSrc?.setData(EMPTY_FC);
    }

    // Off-Path Dashed Connector: when user stands away from the admin-drawn walkway (>= 6m),
    // draw a crisp dashed line from actual user GPS -> closest snapped entry point on the custom route.
    if (
      connectorSrc &&
      routeData &&
      !isSimulatingWalk &&
      !isMockWalking &&
      selectedIndoorBuildingId === null
    ) {
      const liveTargetPoint =
        offPathDistanceM >= 6 && closestPointOnPath
          ? closestPointOnPath
          : routeData.connector_path && routeData.connector_path.length >= 2 && offPathDistanceM >= 6
          ? routeData.connector_path[1]
          : null;

      if (liveTargetPoint) {
        connectorSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  [rawOriginCoords[1], rawOriginCoords[0]],
                  [liveTargetPoint[1], liveTargetPoint[0]],
                ],
              },
            },
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Point",
                coordinates: [liveTargetPoint[1], liveTargetPoint[0]],
              },
            },
          ],
        });
      } else {
        connectorSrc.setData(EMPTY_FC);
      }
    } else {
      connectorSrc?.setData(EMPTY_FC);
    }
  }, [
    displayOriginCoords,
    rawOriginCoords,
    userHeadingDeg,
    gpsStatus,
    gpsAccuracyMeters,
    isSnappedToPath,
    closestPointOnPath,
    offPathDistanceM,
    routeData,
    isSimulatingWalk,
    isMockWalking,
    selectedIndoorBuildingId,
    mockGpsEnabled,
    mapReady,
  ]);

  // Immediately pan to user's live GPS location when "ตำแหน่งฉัน" is tapped
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || locateTrigger <= 0) return;
    map.stop();
    map.easeTo({
      center: [displayOriginCoords[1], displayOriginCoords[0]],
      zoom: Math.min(Math.max(map.getZoom(), 18.0), 18.5),
      pitch: map.getPitch(),
      bearing: headingUpMode ? userHeadingDeg : map.getBearing(),
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
    // Only trigger on explicit locate button taps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateTrigger, mapReady]);

  // Active Navigation 3D Camera Transitions (Enter = zoom 19.2, pitch 60, heading-up; Exit = overview)
  const prevIsNavigatingRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (isNavigating && !prevIsNavigatingRef.current) {
      const navBearing = isSimulatingWalk
        ? navProgress?.currentSegmentBearingDeg ?? userHeadingDeg
        : userHeadingDeg;
      map.easeTo({
        center: [displayOriginCoords[1], displayOriginCoords[0]],
        zoom: DEFAULT_NAV_ZOOM,
        pitch: DEFAULT_NAV_PITCH,
        bearing: navBearing,
        padding: { top: 145, bottom: 135, left: 20, right: 20 },
        duration: 750,
        essential: true,
      });
    } else if (!isNavigating && prevIsNavigatingRef.current) {
      map.easeTo({
        zoom: 17.5,
        pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
        bearing: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 650,
        essential: true,
      });
    }
    prevIsNavigatingRef.current = isNavigating;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNavigating, mapReady]);

  // Recenter button tap during Active Navigation
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isNavigating || recenterTrigger <= 0) return;
    const navBearing = isSimulatingWalk
      ? navProgress?.currentSegmentBearingDeg ?? userHeadingDeg
      : userHeadingDeg;
    map.easeTo({
      center: [displayOriginCoords[1], displayOriginCoords[0]],
      zoom: DEFAULT_NAV_ZOOM,
      pitch: DEFAULT_NAV_PITCH,
      bearing: navBearing,
      padding: { top: 145, bottom: 135, left: 20, right: 20 },
      duration: 550,
      essential: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterTrigger, mapReady]);

  // Smooth real-time camera follow while walking (simulation uses rAF jumpTo via liveControllerRef to avoid overlapping easeTo)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !followUser) return;
    if (isNavigating) {
      // During walk simulation, 60fps requestAnimationFrame drives the camera via jumpTo without collision
      if (isSimulatingWalk) return;
      const now = performance.now();
      if (now - lastNavCameraAtRef.current < 280) return;
      lastNavCameraAtRef.current = now;
      map.easeTo({
        center: [displayOriginCoords[1], displayOriginCoords[0]],
        bearing: userHeadingDeg,
        pitch: DEFAULT_NAV_PITCH,
        zoom: Math.max(map.getZoom(), DEFAULT_NAV_ZOOM),
        padding: { top: 145, bottom: 135, left: 20, right: 20 },
        duration: 280,
        essential: true,
      });
      return;
    }
    map.jumpTo({
      center: [displayOriginCoords[1], displayOriginCoords[0]],
    });
  }, [
    displayOriginCoords,
    followUser,
    isNavigating,
    isSimulatingWalk,
    userHeadingDeg,
    mapReady,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !followUser || !headingUpMode || isNavigating) return;
    map.jumpTo({
      bearing: userHeadingDeg,
    });
  }, [userHeadingDeg, followUser, headingUpMode, isNavigating, mapReady]);

  // Smooth single-move camera focus when inspecting a building (centers cleanly above mobile Bottom Sheet & right of desktop card)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusedNode) return;
    if (targetBuilding?.id === focusedNode.id) return;
    map.stop();
    const isDesktop =
      typeof window !== "undefined" && window.innerWidth >= 768;
    const padding = isDesktop
      ? { top: 72, bottom: 48, left: 400, right: 64 }
      : {
        top: 124,
        bottom: Math.round((typeof window !== "undefined" ? window.innerHeight : 800) * 0.48),
        left: 24,
        right: 24,
      };
    map.easeTo({
      center: [focusedNode.lng, focusedNode.lat],
      zoom: Math.min(Math.max(map.getZoom(), 17.8), 18.4),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      padding,
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [focusedNode, targetBuilding?.id, mapReady]);

  // Highlight & zoom to buildings bound to an active Quick Menu chip
  const highlightedIdsKey =
    highlightedBuildingIds && highlightedBuildingIds.length > 0
      ? highlightedBuildingIds.join(",")
      : "";

  useEffect(() => {
    const map = mapRef.current;
    highlightedMarkersRef.current.forEach((m) => m.remove());
    highlightedMarkersRef.current = [];

    if (!map || !mapReady || !highlightedIdsKey || isNavigating) return;

    const idSet = new Set(
      highlightedIdsKey
        .split(",")
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0)
    );
    const matched = buildings.filter((b) => idSet.has(b.id));
    if (matched.length === 0) return;

    // Render pulsing teal pin markers on each highlighted building
    for (const b of matched) {
      if (targetBuilding?.id === b.id || focusedNode?.id === b.id) continue;
      const el = document.createElement("button");
      el.type = "button";
      el.title = getBuildingName(b, lang);
      el.setAttribute("aria-label", getBuildingName(b, lang));
      el.style.cssText =
        "position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center;cursor:pointer;background:transparent;border:0;padding:0;";
      const pulse = document.createElement("span");
      pulse.style.cssText =
        "position:absolute;inset:0;border-radius:9999px;background:rgba(15,118,110,0.34);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;";
      const core = document.createElement("span");
      core.style.cssText =
        "position:relative;width:16px;height:16px;border-radius:9999px;background:#0F766E;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.35);";
      el.appendChild(pulse);
      el.appendChild(core);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectBuildingRef.current(b);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: "center",
      })
        .setLngLat([b.lng, b.lat])
        .addTo(map);
      highlightedMarkersRef.current.push(marker);
    }

    // Frame camera cleanly around 1 or multiple highlighted buildings
    map.stop();
    const isDesktop =
      typeof window !== "undefined" && window.innerWidth >= 768;
    const padding = isDesktop
      ? { top: 88, bottom: 56, left: 410, right: 72 }
      : {
          top: 132,
          bottom: Math.round(
            (typeof window !== "undefined" ? window.innerHeight : 800) * 0.48
          ),
          left: 36,
          right: 36,
        };

    if (matched.length === 1) {
      const only = matched[0];
      map.easeTo({
        center: [only.lng, only.lat],
        zoom: Math.min(Math.max(map.getZoom(), 17.6), 18.2),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
        padding,
        duration: 700,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      for (const b of matched) {
        bounds.extend([b.lng, b.lat]);
      }
      map.fitBounds(bounds, {
        padding,
        maxZoom: 17.6,
        duration: 750,
        essential: true,
      });
    }

    return () => {
      highlightedMarkersRef.current.forEach((m) => m.remove());
      highlightedMarkersRef.current = [];
    };
  }, [
    highlightedIdsKey,
    buildings,
    focusedNode?.id,
    targetBuilding?.id,
    isNavigating,
    mapReady,
    lang,
  ]);

  // Desktop 360° Orbit Mode (Left-click drag when orbitMode is ON, or Middle-click / Shift+Left drag anytime) + Q/E keys
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || isNavigating) return;
    const canvas = map.getCanvas();

    if (orbitMode) {
      map.dragPan.disable();
      canvas.style.cursor = "grab";
    } else {
      map.dragPan.enable();
      canvas.style.cursor = mockGpsEnabled ? "crosshair" : "";
    }

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const isLeftOrbit = orbitMode && e.button === 0;
      const isMiddleOrShift = e.button === 1 || (e.button === 0 && e.shiftKey);
      if (!isLeftOrbit && !isMiddleOrShift) return;

      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      map.stop();
      map.dragPan.disable();
      canvas.style.cursor = "grabbing";
      e.preventDefault();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const nextBearing = map.getBearing() + dx * 0.45;
      const nextPitch = Math.max(0, Math.min(75, map.getPitch() - dy * 0.35));
      map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      if (!orbitMode) {
        map.dragPan.enable();
        canvas.style.cursor = mockGpsEnabled ? "crosshair" : "";
      } else {
        canvas.style.cursor = "grab";
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "q" || e.key === "Q") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() - 30, duration: 280, essential: true });
      } else if (e.key === "e" || e.key === "E") {
        map.stop();
        map.easeTo({ bearing: map.getBearing() + 30, duration: 280, essential: true });
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      map.dragPan.enable();
    };
  }, [orbitMode, isNavigating, mockGpsEnabled, mapReady]);

  const handleStepRotate = useCallback((deltaDeg: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.easeTo({
      bearing: map.getBearing() + deltaDeg,
      duration: 320,
      essential: true,
    });
  }, []);

  const handleToggleQuick3D = useCallback(() => {
    onChangeMapViewMode(mapViewMode === "3d" ? "street" : "3d");
  }, [mapViewMode, onChangeMapViewMode]);

  const handleCompassAction = useCallback(() => {
    const map = mapRef.current;
    // If map is manually rotated away from North and not in heading-up mode, reset bearing to 0° first
    if (map && !headingUpMode && Math.abs(map.getBearing()) > 2) {
      map.easeTo({
        bearing: 0,
        duration: 420,
        easing: CUBIC_EASE_OUT,
        essential: true,
      });
      return;
    }
    // Otherwise toggle Heading-Up mode cleanly in ANY mapViewMode (3D / Satellite / 2D Road)
    onToggleHeadingUp?.();
  }, [headingUpMode, onToggleHeadingUp]);

  const handleResetCampusView = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    map.easeTo({
      center: dataset?.meta.center || DEFAULT_3D_CENTER,
      zoom: DEFAULT_3D_ZOOM,
      pitch: mapViewMode === "3d" ? DEFAULT_3D_PITCH : 0,
      bearing: 0,
      duration: 650,
      easing: CUBIC_EASE_OUT,
      essential: true,
    });
  }, [dataset, mapViewMode]);

  const hasRoutePath = Boolean(routeData?.path && routeData.path.length >= 2);

  return (
    <div className="relative w-full h-full bg-[#E6EDF4]">
      <div ref={containerRef} className="w-full h-full" />

      {!mapReady && (
        <div className="absolute inset-0 z-10 bg-[#E6EDF4] flex flex-col items-center justify-center gap-2 text-slate-600">
          {datasetError ? (
            <>
              <span className="text-sm font-semibold">
                {t(
                  "โหลดข้อมูลแผนที่ 3D ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่",
                  "Failed to load 3D map data. Please check your connection and try again."
                )}
              </span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-[#0F766E] shadow-sm"
              >
                {t("ลองใหม่", "Retry")}
              </button>
            </>
          ) : (
            <>
              <Loader2 className="w-7 h-7 animate-spin text-[#0F766E]" />
              <span className="text-sm font-semibold">
                {t(
                  "กำลังสร้างแผนที่ 3D โรงพยาบาลสกลนคร...",
                  "Loading Sakon Nakhon Hospital 3D Map..."
                )}
              </span>
            </>
          )}
        </div>
      )}

      {indoorBuildingRoutes.length > 0 && (
        <div className="absolute top-3 left-3 z-[420] max-w-[min(360px,calc(100%-5.5rem))]">
          {activeIndoorRoute ? (
            <div className="rounded-2xl bg-white/95 backdrop-blur border border-violet-200 shadow-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wide font-bold text-violet-700">
                    เส้นทางย่อยภายในอาคาร
                  </p>
                  <p className="text-xs font-bold text-slate-800 truncate">
                    {activeIndoorRoute.building?.name || `อาคาร #${activeIndoorRoute.buildingId}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIndoorBuildingId(null);
                    setIndoorFloor(null);
                  }}
                  className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center"
                  aria-label="ออกจากมุมมองภายในอาคาร"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeIndoorRoute.floors.map((floor) => (
                  <button
                    key={floor || "unknown"}
                    type="button"
                    onClick={() => setIndoorFloor(floor)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      floor === activeIndoorFloor
                        ? "bg-violet-700 border-violet-700 text-white"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-violet-50"
                    }`}
                  >
                    {floor || "ชั้นไม่ระบุ"}
                  </button>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-slate-600">
                {activeIndoorRoute.nodes
                  .filter((node) => node.floor.trim() === activeIndoorFloor)
                  .map((node) =>
                    node.name ||
                    INDOOR_NODE_TYPE_LABEL[node.node_type] ||
                    "จุดนำทาง"
                  )
                  .join(" → ")}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-white/95 backdrop-blur border border-slate-200 shadow-lg p-2 space-y-1.5">
              {indoorBuildingRoutes.map((route) => (
                <button
                  key={route.buildingId}
                  type="button"
                  onClick={() => {
                    setIndoorFloor(route.floors[0] ?? "");
                    setIndoorBuildingId(route.buildingId);
                  }}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-900 text-xs font-bold flex items-center gap-2 text-left"
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    เข้าอาคาร {route.building?.name || `#${route.buildingId}`}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Google-Maps-Style Active Turn-by-Turn Navigation HUD */}
      {isNavigating && navProgress && targetBuilding && (
        <ActiveNavigationOverlay
          targetName={getBuildingName(
            routeData?.target_building || targetBuilding,
            lang
          )}
          navProgress={navProgress}
          offPathDistanceM={offPathDistanceM}
          isAutoRerouting={isAutoRerouting}
          followUser={followUser}
          voiceEnabled={voiceEnabled}
          isSimulatingWalk={isSimulatingWalk}
          onRecenter={onRecenterNavigation}
          onToggleVoice={onToggleVoice}
          onToggleSimulateWalk={onToggleSimulateWalk}
          onEndNavigation={onEndNavigation}
        />
      )}

      {/* Auto-Rerouting Status Pill (only shown when actively recalculating outside navigation HUD) */}
      {!isNavigating && isAutoRerouting && (
        <div className="absolute top-[116px] md:top-16 left-1/2 -translate-x-1/2 z-[400] pointer-events-none">
          <div className="pointer-events-auto rounded-full bg-[#0F172A]/90 backdrop-blur text-white px-3.5 py-1.5 shadow-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            <span>
              {t("กำลังคำนวณเส้นทางใหม่...", "Recalculating route...")}
            </span>
          </div>
        </div>
      )}

      {/* Top-Right Language Toggle + Apple Maps Style Frosted Glass Control Stack */}
      <div
        ref={controlsPopoverRef}
        className={`pointer-events-none absolute right-3 md:right-3.5 z-[410] flex flex-col items-end gap-2.5 ${
          isNavigating ? "top-40 sm:top-36" : "top-[120px] md:top-3.5"
        }`}
      >
        {!isNavigating && <LanguageToggle />}

        <div
          className={`pointer-events-auto relative rounded-2xl border border-black/[0.08] shadow-[0_4px_18px_rgba(15,23,42,0.12)] divide-y divide-slate-200/70 ${
            isNavigating ? "bg-white/95" : "bg-white/92 backdrop-blur-xl"
          }`}
        >
          {/* 1) One-tap 3D / 2D Quick Mode Toggle (instant layer switch, zero reload) */}
          <button
            type="button"
            onClick={handleToggleQuick3D}
            title={
              mapViewMode === "3d"
                ? t("สลับเป็นแผนที่ 2D", "Switch to 2D Map")
                : t("สลับเป็นแผนที่ 3D", "Switch to 3D Map")
            }
            aria-label={
              mapViewMode === "3d"
                ? t("สลับเป็นแผนที่ 2D", "Switch to 2D Map")
                : t("สลับเป็นแผนที่ 3D", "Switch to 3D Map")
            }
            className={`w-10 h-10 rounded-t-2xl text-[12px] font-bold tracking-tight flex items-center justify-center transition-colors cursor-pointer ${
              mapViewMode === "3d"
                ? "bg-[#0F766E] text-white"
                : "text-slate-700 hover:bg-slate-100/80"
            }`}
          >
            {mapViewMode === "3d" ? "2D" : "3D"}
          </button>

          {/* 2) Layers & Display Settings Popover Trigger */}
          <button
            type="button"
            onClick={() => setControlsOpen((prev) => !prev)}
            title={t("ชั้นข้อมูลและการแสดงผล", "Layers & Display Settings")}
            aria-label={t(
              "ชั้นข้อมูลและการแสดงผล",
              "Layers & Display Settings"
            )}
            aria-expanded={controlsOpen}
            className={`w-10 h-10 flex items-center justify-center transition-colors cursor-pointer ${
              controlsOpen || mockGpsEnabled
                ? "bg-teal-50 text-[#0F766E]"
                : "text-slate-700 hover:bg-slate-100/80"
            }`}
          >
            <Layers className="w-[18px] h-[18px]" />
          </button>

          {/* 3) Locate Me */}
          <button
            type="button"
            onClick={onLocateMe}
            title={
              followUser && gpsAccuracyMeters !== null && gpsStatus === "ready"
                ? `${t("ตำแหน่งฉัน", "My Location")} (±${formatDistance(
                    gpsAccuracyMeters,
                    lang
                  )})`
                : t("ตำแหน่งฉัน", "My Location")
            }
            aria-label={t("ตำแหน่งฉัน", "My Location")}
            className={`w-10 h-10 flex items-center justify-center transition-colors cursor-pointer ${
              followUser
                ? "bg-teal-50 text-[#0F766E]"
                : "text-slate-700 hover:bg-slate-100/80"
            }`}
          >
            <LocateFixed className="w-[18px] h-[18px]" />
          </button>

          {/* 4) Unified Compass / Heading-Up Control (works in 3D, Satellite, and 2D without switching mode) */}
          <button
            type="button"
            onClick={handleCompassAction}
            title={
              headingUpMode && followUser
                ? t("ปิดโหมดหมุนตามทิศ", "Disable Heading-Up Mode")
                : Math.abs(bearingDeg) > 2 && Math.abs(bearingDeg - 360) > 2
                ? t("รีเซ็ตทิศเหนือ", "Reset North")
                : t("หมุนแผนที่ตามทิศ", "Enable Heading-Up Mode")
            }
            aria-label={t(
              "เข็มทิศ / หมุนแผนที่ตามทิศ",
              "Compass / Heading-Up Mode"
            )}
            className={`w-10 h-10 rounded-b-2xl flex items-center justify-center transition-colors cursor-pointer ${
              headingUpMode && followUser
                ? "bg-teal-50 text-[#0F766E]"
                : "text-slate-700 hover:bg-slate-100/80"
            }`}
          >
            <Compass
              ref={compassIconRef}
              className="w-[18px] h-[18px] transition-transform duration-150"
              style={{ transform: `rotate(${-bearingDeg}deg)` }}
            />
          </button>

          {controlsOpen && (
            <div
              className={`absolute top-0 md:top-[56px] right-12 z-20 w-[276px] rounded-2xl border border-black/[0.08] shadow-[0_12px_32px_rgba(15,23,42,0.16)] p-3 space-y-3 ${
                isNavigating ? "bg-white/95" : "bg-white/96 backdrop-blur-xl"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0F172A] truncate">
                  {t("รูปแบบแผนที่", "Map Style")}
                </span>
                <button
                  type="button"
                  onClick={() => setControlsOpen(false)}
                  aria-label={t("ปิดแผงควบคุม", "Close controls")}
                  className="w-6 h-6 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Map Mode Switcher */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/90">
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("3d");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                    mapViewMode === "3d"
                      ? "bg-[#0F766E] text-white shadow-xs"
                      : "text-slate-600 hover:bg-white"
                  }`}
                >
                  <Box className="w-3.5 h-3.5 shrink-0" />
                  <span>3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("satellite");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                    mapViewMode === "satellite"
                      ? "bg-[#0F766E] text-white shadow-xs"
                      : "text-slate-600 hover:bg-white"
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("ดาวเทียม", "Satellite")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeMapViewMode("street");
                    setControlsOpen(false);
                  }}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                    mapViewMode === "street"
                      ? "bg-[#0F766E] text-white shadow-xs"
                      : "text-slate-600 hover:bg-white"
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("แผนที่ 2D", "2D Map")}</span>
                </button>
              </div>

              {/* 3D Display Controls */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setForceTranslucent((prev) => !prev)}
                  className={`min-h-[36px] min-w-0 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    forceTranslucent
                      ? "bg-[#0F766E] border-[#0F766E] text-white"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("โปร่งแสง", "Translucent")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleResetCampusView();
                    setControlsOpen(false);
                  }}
                  className="min-h-[36px] min-w-0 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("รีเซ็ตมุม", "Reset View")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLegendOpen((prev) => !prev);
                    setControlsOpen(false);
                  }}
                  className="min-h-[36px] min-w-0 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {t("คำอธิบายสี", "Color Legend")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onToggleMockGps();
                    setControlsOpen(false);
                  }}
                  className={`min-h-[36px] min-w-0 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    mockGpsEnabled
                      ? "bg-amber-500 border-amber-600 text-white"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-amber-50"
                  }`}
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {mockGpsEnabled
                      ? t("ปิดจำลอง", "Stop Mock")
                      : t("จำลอง GPS", "Mock GPS")}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Campus Building Info Card (when clicking a 3D building not yet linked in DB) */}
      {selectedCampusInfo && !mockGpsEnabled && (
        <div className="absolute bottom-28 md:bottom-16 left-4 z-[430] max-w-sm w-full rounded-2xl bg-white/96 backdrop-blur border border-slate-200 shadow-xl p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 shadow-xs"
                style={{ backgroundColor: selectedCampusInfo.color }}
              >
                <Building2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-heading text-sm font-bold text-[#0F172A] leading-snug">
                  {translatePlaceName(selectedCampusInfo.name, lang)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {(lang === "en"
                    ? CATEGORY_LABEL_EN[selectedCampusInfo.category]
                    : CATEGORY_LABEL_TH[selectedCampusInfo.category]) ||
                    t(
                      "อาคารภายใน รพ.สกลนคร",
                      "Sakon Nakhon Hospital Building"
                    )}{" "}
                  • {formatFloorCount(selectedCampusInfo.levels, lang)} (~
                  {formatDistance(selectedCampusInfo.height, lang)})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCampusInfo(null)}
              aria-label={t("ปิดข้อมูลอาคาร", "Close building info")}
              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {selectedCampusInfo.indoor_guide ? (
            <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto bg-slate-50 rounded-xl p-2.5 border border-slate-100">
              {translateMultiline(selectedCampusInfo.indoor_guide, lang)}
            </p>
          ) : (
            <p className="text-xs text-slate-600 leading-relaxed flex items-start gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
              <span>
                {t(
                  "สามารถเชื่อมจุดอาคารนี้เข้ากับระบบนำทางได้ที่หน้า Admin Map Editor",
                  "This building can be linked to the navigation system in the Admin Map Editor."
                )}
              </span>
            </p>
          )}
        </div>
      )}

      {/* Floating Mock GPS Simulator Bar */}
      {mockGpsEnabled && (
        <div className="absolute bottom-28 md:bottom-16 left-3 right-3 md:left-4 md:right-4 z-[420] flex justify-center pointer-events-none">
          <div className="pointer-events-auto max-w-lg w-full rounded-2xl bg-white/96 backdrop-blur border border-amber-300 shadow-xl px-4 py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-800 min-w-0">
                <Compass className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {t(
                    "โหมดจำลองพิกัด 3D (คลิกบนพื้นที่แผนที่เพื่อวางจุดยืน หรือจำลองการเดิน)",
                    "3D Mock GPS Mode (click the map to set position or simulate walking)"
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onToggleMockGps}
                aria-label={t("ปิดโหมดจำลองพิกัด", "Close Mock GPS mode")}
                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {hasRoutePath ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleMockWalk}
                  className="min-h-[40px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  {isMockWalking ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>{t("หยุดเดิน", "Pause")}</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>{t("เดินตามเส้นทาง", "Walk Route")}</span>
                    </>
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(mockWalkProgress)}
                  onChange={(e) => onChangeMockProgress(Number(e.target.value))}
                  aria-label={t(
                    "เลื่อนตำแหน่งจำลองตามเส้นทาง",
                    "Scrub mock walk position along route"
                  )}
                  className="flex-1 accent-[#0F766E] cursor-pointer"
                />

                <span className="text-xs font-bold text-slate-700 w-9 text-right tabular-nums">
                  {Math.round(mockWalkProgress)}%
                </span>

                <button
                  type="button"
                  onClick={onResetMockWalk}
                  title={t("รีเซ็ตไปจุดเริ่มต้นเส้นทาง", "Reset to route start")}
                  aria-label={t(
                    "รีเซ็ตไปจุดเริ่มต้นเส้นทาง",
                    "Reset to route start"
                  )}
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                {t(
                  "เลือกอาคารปลายทางก่อน เพื่อใช้งานปุ่มจำลองเดินตามเส้นทาง (หรือคลิกบนแผนที่ 3D เพื่อกำหนดจุดยืนจำลองได้เลย)",
                  "Select a destination building first to simulate walking along the route (or click the 3D map to set a mock position)."
                )}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Right Collapsible Legend & Desktop 360° Orbit Bar (neatly clears left floating card & mobile bottom sheet) */}
      {!isNavigating && (
        <div
          ref={legendPopoverRef}
          className="absolute bottom-32 md:bottom-4 right-3 md:right-16 z-[400] flex flex-col items-end"
        >
          {legendOpen && (
            <div className="mb-2 w-64 rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.08] shadow-[0_12px_32px_rgba(15,23,42,0.16)] p-3 space-y-2 text-xs font-semibold text-slate-700">
              <div className="flex items-center justify-between pb-1 border-b border-slate-100 gap-2">
                <span className="text-[#0F172A] font-bold truncate">
                  {t("คำอธิบายสีแผนที่", "Map Color Legend")}
                </span>
                <button
                  type="button"
                  onClick={() => setLegendOpen(false)}
                  aria-label={t("ปิดคำอธิบายสี", "Close color legend")}
                  className="w-6 h-6 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {categories.filter((c) => c.show_in_legend).length > 0 ? (
                  categories
                    .filter((c) => c.show_in_legend)
                    .map((cat) => (
                      <span
                        key={`legend-3d-${cat.id}`}
                        className="flex items-center gap-2 min-w-0"
                      >
                        <span
                          className="w-3 h-3 rounded-xs inline-block shrink-0 border border-black/10"
                          style={{ backgroundColor: cat.color_hex }}
                        />
                        <span className="truncate">
                          {getCategoryName(cat, lang)}
                        </span>
                      </span>
                    ))
                ) : (
                  <>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-xs bg-[#A61B29] inline-block shrink-0" />
                      <span className="truncate">
                        {t("อาคารอุบัติเหตุฉุกเฉินฯ", "Emergency & OPD Building")}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-xs bg-[#881337] inline-block shrink-0" />
                      <span className="truncate">
                        {t("ตึกร่มเย็น", "Romyen Building")}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-xs bg-[#EAB308] inline-block shrink-0" />
                      <span className="truncate">
                        {t("ตึกร่มธรรม", "Romtham Building")}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-xs bg-[#4A83B4] inline-block shrink-0" />
                      <span className="truncate">
                        {t("อาคารหัวใจเพื่อแผ่นดิน", "Heart Center Building")}
                      </span>
                    </span>
                  </>
                )}
                <span className="flex items-center gap-2 pt-1 border-t border-slate-100 min-w-0">
                  <span className="w-4 border-t-2 border-dashed border-[#FB923C] inline-block shrink-0" />
                  <span className="truncate">
                    {t("ทางเชื่อมมีหลังคา", "Covered Walkway")}
                  </span>
                </span>
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-4 h-1.5 rounded-full bg-[#0EA5E9] inline-block shrink-0" />
                  <span className="truncate">
                    {t("เส้นทางนำทาง", "Navigation Route")}
                  </span>
                </span>
              </div>
            </div>
          )}

          <div className="hidden md:flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLegendOpen((prev) => !prev)}
              title={t("คำอธิบายสี", "Color Legend")}
              aria-expanded={legendOpen}
              className={`h-9 px-3 rounded-xl border shadow-[0_4px_14px_rgba(15,23,42,0.10)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                legendOpen
                  ? "bg-[#0F766E] border-[#0F766E] text-white"
                  : "bg-white/92 backdrop-blur-xl border-black/[0.08] text-slate-700 hover:bg-white"
              }`}
            >
              <Info className="w-3.5 h-3.5 shrink-0" />
              <span>{t("คำอธิบายสี", "Color Legend")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(Public3DMap);
