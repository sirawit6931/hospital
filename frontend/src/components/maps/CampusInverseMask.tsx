"use client";

import { useEffect } from "react";
import L from "leaflet";
import { useMap } from "react-leaflet";

// Tight bounding box covering the Sakon Nakhon Hospital campus polygon
// (lat 17.161057..17.165158, lng 104.155604..104.160344) so TileLayer never
// requests or renders satellite/street tiles far outside the hospital.
export const HOSPITAL_TILE_BOUNDS: [[number, number], [number, number]] = [
  [17.1609, 104.1554],
  [17.1653, 104.1605],
];

// Generous local outer ring (~13 km x 17 km around the 500m campus) so SVG
// pixel coordinates stay well within safe browser precision even at zoom 20
// when noClip is enabled.
const LOCAL_OUTSIDE_MASK_RING: [number, number][] = [
  [17.1, 104.08],
  [17.1, 104.24],
  [17.22, 104.24],
  [17.22, 104.08],
];

interface CampusInverseMaskProps {
  paneName: string;
  campusRingLatLng: [number, number][] | null;
  fillColor?: string;
  zIndex?: number;
}

/**
 * Renders a 100% opaque inverse mask polygon covering everything outside the
 * hospital campus perimeter.
 *
 * Uses a dedicated high-padding L.SVG renderer (padding: 1.5), noClip: true,
 * and a live `move` guard so dragging or zooming the Leaflet map never exposes
 * the edge of the SVG viewport or underlying satellite/street tiles.
 */
export default function CampusInverseMask({
  paneName,
  campusRingLatLng,
  fillColor = "#E8EEF3",
  zIndex = 350,
}: CampusInverseMaskProps) {
  const map = useMap();

  useEffect(() => {
    if (!campusRingLatLng || campusRingLatLng.length < 3) return;

    let pane = map.getPane(paneName);
    if (!pane) {
      pane = map.createPane(paneName);
    }
    pane.style.zIndex = String(zIndex);
    pane.style.pointerEvents = "none";

    // High padding (150% viewport margin on all 4 sides) prevents the SVG box
    // edge from ever entering the viewport during drag or zoom animations.
    const renderer = L.svg({ pane: paneName, padding: 1.5 });
    renderer.addTo(map);

    const svgContainer = (renderer as unknown as { _container?: SVGSVGElement })
      ._container;
    if (svgContainer) {
      svgContainer.style.overflow = "visible";
      svgContainer.style.pointerEvents = "none";
    }

    const polygon = L.polygon([LOCAL_OUTSIDE_MASK_RING, campusRingLatLng], {
      pane: paneName,
      renderer,
      interactive: false,
      noClip: true,
      stroke: false,
      fillColor,
      fillOpacity: 1,
      fillRule: "evenodd",
    } as L.PolylineOptions);

    polygon.addTo(map);

    // Safeguard during continuous aggressive drags: if the live viewport ever
    // approaches within 160px of the SVG renderer's cached layer-point bounds,
    // immediately re-center the SVG container.
    const ensureCoverage = () => {
      const internal = renderer as unknown as {
        _bounds?: L.Bounds;
        _update?: () => void;
      };
      const rBounds = internal._bounds;
      if (!rBounds || !internal._update || !rBounds.min || !rBounds.max) return;
      const size = map.getSize();
      const viewMin = map.containerPointToLayerPoint([0, 0]);
      const viewMax = map.containerPointToLayerPoint([size.x, size.y]);
      const margin = 160;
      if (
        viewMin.x < rBounds.min.x + margin ||
        viewMin.y < rBounds.min.y + margin ||
        viewMax.x > rBounds.max.x - margin ||
        viewMax.y > rBounds.max.y - margin
      ) {
        internal._update();
      }
    };

    map.on("move", ensureCoverage);
    map.on("resize", ensureCoverage);

    return () => {
      map.off("move", ensureCoverage);
      map.off("resize", ensureCoverage);
      polygon.remove();
      renderer.remove();
    };
  }, [map, paneName, campusRingLatLng, fillColor, zIndex]);

  return null;
}
