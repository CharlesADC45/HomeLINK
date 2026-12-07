"use client";

import "leaflet/dist/leaflet.css";
import type {
  DivIcon,
  LatLngBounds,
  Map as LeafletMapInstance,
  Marker as LeafletMarker,
  TileLayer,
} from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import { FiLayers } from "react-icons/fi";
import { useT } from "@/lib/i18n";
import type { Property } from "@/lib/properties";
import { formatPrice } from "@/lib/format";

type Props = {
  properties: Property[];
  selectedId?: string | null;
  onSelect?: (property: Property) => void;
  locateSignal?: number;
  fitBoundsSignal?: number;
  zoomSignal?: number;
  zoomDelta?: 1 | -1;
  onFitBounds?: () => void;
  className?: string;
  showLayerToggle?: boolean;
  /** Space (px) the property popup must keep free on each side, e.g. for overlaid search bar or buttons. */
  popupPadding?: { top: number; right: number; bottom: number; left: number };
};

const DEFAULT_POPUP_PADDING = { top: 16, right: 16, bottom: 16, left: 16 };

const DEFAULT_CENTER: [number, number] = [5.34, -3.99]; // Abidjan
const CLUSTER_GRID_SIZE = 60;
const CLUSTER_BREAK_ZOOM = 15;

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function buildUserLocationIcon() {
  return `
    <div class="imc-user-location">
      <span class="imc-user-location__halo"></span>
      <span class="imc-user-location__pin">
        <span class="imc-user-location__dot"></span>
      </span>
      <span class="imc-user-location__stem"></span>
    </div>
  `;
}

type MarkerPreviewLabels = {
  verified: string;
  beds: string;
  baths: string;
  sqm: string;
};

// Line icons (Lucide shapes) inlined because the popup is plain HTML, not React.
const CARD_ICONS = {
  bed: '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
  bath: '<path d="M10 4 8 6"/><path d="M17 19v2"/><path d="M2 12h20"/><path d="M7 19v2"/><path d="M9 5 7.6 3.6A2.1 2.1 0 0 0 4 5v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  area: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
} as const;

function cardIcon(name: keyof typeof CARD_ICONS) {
  return `<svg class="yeloo-map-card__icon" viewBox="0 0 24 24" aria-hidden="true">${CARD_ICONS[name]}</svg>`;
}

function buildMarkerPreview(property: Property, labels: MarkerPreviewLabels) {
  const title = escapeHtml(property.title || "Logement");
  const detailsUrl = escapeHtml(`/logements/${encodeURIComponent(property.id)}`);
  const price = escapeHtml(formatPrice(property.price));
  const period = escapeHtml(property.pricePeriod || "mois");
  const location = escapeHtml(property.neighborhood || property.city || "Abidjan");
  const facts = [
    typeof property.rooms === "number" ? `${cardIcon("bed")}<strong>${property.rooms}</strong> ${escapeHtml(labels.beds)}` : "",
    typeof property.bathrooms === "number" ? `${cardIcon("bath")}<strong>${property.bathrooms}</strong> ${escapeHtml(labels.baths)}` : "",
    typeof property.surfaceM2 === "number" ? `${cardIcon("area")}<strong>${property.surfaceM2}</strong> ${escapeHtml(labels.sqm)}` : "",
  ].filter(Boolean);
  const verifiedBadge = property.ownerIsVerified || property.isVerified
    ? `<span class="yeloo-map-card__badge">${cardIcon("check")}${escapeHtml(labels.verified)}</span>`
    : "";

  return `
    <a class="yeloo-map-card" href="${detailsUrl}" aria-label="${title}">
      <div class="yeloo-map-card__media">
        <img src="${escapeHtml(property.imageUrl)}" alt="" loading="lazy" />
        ${verifiedBadge}
      </div>
      <div class="yeloo-map-card__body">
        <p class="yeloo-map-card__price">${price}&nbsp;FCFA <span>/ ${period}</span></p>
        <h3 class="yeloo-map-card__title">${title}</h3>
        <p class="yeloo-map-card__location">${cardIcon("pin")}${location}</p>
        ${facts.length ? `<div class="yeloo-map-card__facts">${facts.map((fact) => `<span>${fact}</span>`).join("")}</div>` : ""}
      </div>
    </a>
  `;
}

export function LeafletMap({
  properties,
  selectedId,
  onSelect,
  locateSignal,
  fitBoundsSignal,
  zoomSignal = 0,
  zoomDelta = 1,
  onFitBounds,
  className,
  showLayerToggle = true,
  popupPadding = DEFAULT_POPUP_PADDING,
}: Props) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMapInstance | null>(null);
  const markersRef = useRef<LeafletMarker[]>([]);
  const markerByPropertyIdRef = useRef<Map<string, LeafletMarker>>(new Map());
  const userMarkerRef = useRef<LeafletMarker | null>(null);
  const streetLayerRef = useRef<TileLayer | null>(null);
  const satelliteLayerRef = useRef<TileLayer | null>(null);
  const boundsRef = useRef<LatLngBounds | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const renderMarkersRef = useRef<(() => void) | null>(null);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);
  const [isSatellite, setIsSatellite] = useState(false);
  // Flips once Leaflet has loaded, so the marker effect runs again with a map to draw on.
  const [isMapReady, setIsMapReady] = useState(false);
  // `t` is a new function on every render, so memoise on the label strings themselves:
  // a new labels object makes every marker (and the open card) get rebuilt.
  const verifiedLabel = t("verified");
  const bedsLabel = t("beds");
  const bathsLabel = t("baths");
  const sqmLabel = t("sqm");
  const previewLabels = useMemo<MarkerPreviewLabels>(
    () => ({ verified: verifiedLabel, beds: bedsLabel, baths: bathsLabel, sqm: sqmLabel }),
    [verifiedLabel, bedsLabel, bathsLabel, sqmLabel]
  );

  // Read through refs so a parent re-render (new callback or padding object) does not rebuild every
  // marker, which would close the open property card.
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const popupPaddingRef = useRef(popupPadding);
  popupPaddingRef.current = popupPadding;

  // Keeps the card clear of the overlays: autoPan moves the map until the card fits inside the padding.
  const popupOptions = (leaflet: typeof import("leaflet")) => ({
    offset: leaflet.point(0, -16),
    className: "imc-hover-tooltip yeloo-map-popup",
    closeButton: false,
    autoPan: true,
    autoPanPaddingTopLeft: leaflet.point(popupPaddingRef.current.left, popupPaddingRef.current.top),
    autoPanPaddingBottomRight: leaflet.point(popupPaddingRef.current.right, popupPaddingRef.current.bottom),
  });

  const openMarkerPopup = (marker: LeafletMarker) => {
    const map = mapRef.current;
    if (!map || !marker.getPopup()) return;
    if (!(marker as LeafletMarker & { _map?: LeafletMapInstance | null })._map) return;

    const safeOpen = () => {
      try {
        marker.openPopup();
      } catch {
        // Ignore transient Leaflet popup timing issues during map updates.
      }
    };

    requestAnimationFrame(safeOpen);
    window.setTimeout(safeOpen, 80);
  };

  useEffect(() => {
    let isMounted = true;

    const initMap = async () => {
      if (!containerRef.current || mapRef.current) return;
      const leaflet = await import("leaflet");
      if (!isMounted) return;
      leafletRef.current = leaflet;

      const map = leaflet.map(containerRef.current, { zoomControl: false }).setView(DEFAULT_CENTER, 12);
      mapRef.current = map;
      setIsMapReady(true);

      streetLayerRef.current = leaflet
        .tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap contributors",
          maxZoom: 19,
        })
        .addTo(map);
      satelliteLayerRef.current = leaflet.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          attribution: "Tiles &copy; Esri",
          maxZoom: 19,
        }
      );

      const handleViewportChange = () => {
        renderMarkersRef.current?.();
      };

      const handleResize = () => {
        map.invalidateSize();
      };

      const resizeObserver =
        typeof ResizeObserver !== "undefined" && containerRef.current
          ? new ResizeObserver(() => {
              map.invalidateSize();
            })
          : null;

      map.on("zoomend", handleViewportChange);
      window.addEventListener("resize", handleResize);
      resizeObserver?.observe(containerRef.current);
      const refreshMapSize = () => {
        map.invalidateSize();
        renderMarkersRef.current?.();
      };

      requestAnimationFrame(refreshMapSize);
      window.setTimeout(refreshMapSize, 80);
      window.setTimeout(refreshMapSize, 220);

      return () => {
        map.off("zoomend", handleViewportChange);
        window.removeEventListener("resize", handleResize);
        resizeObserver?.disconnect();
      };
    };

    let cleanup: (() => void) | undefined;
    void initMap().then((teardown) => {
      cleanup = teardown;
    });

    return () => {
      isMounted = false;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation([position.coords.latitude, position.coords.longitude]);
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, [locateSignal]);

  useEffect(() => {
    const map = mapRef.current;
    const streetLayer = streetLayerRef.current;
    const satelliteLayer = satelliteLayerRef.current;
    if (!map || !streetLayer || !satelliteLayer) return;

    if (isSatellite) {
      if (map.hasLayer(streetLayer)) map.removeLayer(streetLayer);
      if (!map.hasLayer(satelliteLayer)) satelliteLayer.addTo(map);
      return;
    }

    if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
    if (!map.hasLayer(streetLayer)) streetLayer.addTo(map);
  }, [isSatellite]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!map || !leaflet || !userLocation) return;

    const [lat, lng] = userLocation;
    map.setView([lat, lng], Math.min(map.getZoom(), 12));

    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
    }

    userMarkerRef.current = leaflet
      .marker([lat, lng], {
        icon: leaflet.divIcon({
          className: "imc-marker",
          html: buildUserLocationIcon(),
          iconSize: [44, 56],
          iconAnchor: [22, 46],
        }),
        interactive: false,
      })
      .addTo(map);
  }, [userLocation]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!map || !leaflet) return;

    renderMarkersRef.current = () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      markerByPropertyIdRef.current = new Map();

      const valid = properties.filter(
        (p) => typeof p.latitude === "number" && typeof p.longitude === "number"
      );

      if (valid.length === 0) {
        boundsRef.current = null;
        return;
      }

      const bounds = leaflet.latLngBounds([]);

      const zoom = map.getZoom();
      const shouldCluster = zoom < CLUSTER_BREAK_ZOOM;

      if (!shouldCluster) {
        valid.forEach((p) => {
          const lat = p.latitude as number;
          const lng = p.longitude as number;
          const isSelected = selectedId && p.id === selectedId;

          const marker = leaflet.marker([lat, lng], {
            icon: leaflet.divIcon({
              className: "imc-marker",
              html: `<div class="imc-price-marker ${
                isSelected ? "is-selected" : ""
              }">
              <span class="imc-price-value">${formatPrice(p.price)}</span>
              <span class="imc-price-suffix">F</span>
            </div>`,
            }),
          }).addTo(map);

          marker.on("click", () => {
            openMarkerPopup(marker);
            onSelectRef.current?.(p);
          });

          marker.bindPopup(buildMarkerPreview(p, previewLabels), popupOptions(leaflet));

          markersRef.current.push(marker);
          markerByPropertyIdRef.current.set(p.id, marker);
          bounds.extend([lat, lng]);
        });
      } else {
        type ClusterBucket = {
          key: string;
          properties: Property[];
          lat: number;
          lng: number;
        };

        const buckets = new Map<string, ClusterBucket>();

        valid.forEach((property) => {
          const lat = property.latitude as number;
          const lng = property.longitude as number;
          const point = map.project([lat, lng], zoom);
          const x = Math.floor(point.x / CLUSTER_GRID_SIZE);
          const y = Math.floor(point.y / CLUSTER_GRID_SIZE);
          const key = `${x}:${y}`;
          const bucket = buckets.get(key);

          if (bucket) {
            bucket.properties.push(property);
            bucket.lat =
              (bucket.lat * (bucket.properties.length - 1) + lat) / bucket.properties.length;
            bucket.lng =
              (bucket.lng * (bucket.properties.length - 1) + lng) / bucket.properties.length;
            return;
          }

          buckets.set(key, {
            key,
            properties: [property],
            lat,
            lng,
          });
        });

        buckets.forEach((bucket) => {
          const [first] = bucket.properties;
          const isSingle = bucket.properties.length === 1;
          const isSelected =
            isSingle && selectedId ? first.id === selectedId : false;

          let icon: DivIcon;

          if (isSingle) {
            icon = leaflet.divIcon({
              className: "imc-marker",
              html: `<div class="imc-price-marker ${
                isSelected ? "is-selected" : ""
              }">
              <span class="imc-price-value">${formatPrice(first.price)}</span>
              <span class="imc-price-suffix">F</span>
            </div>`,
            });
          } else {
            const clusterTone =
              bucket.properties.length >= 6 ? "is-strong" : "is-soft";
            icon = leaflet.divIcon({
              className: "imc-marker",
              html: `<div class="imc-cluster-marker ${clusterTone}">
              <span class="imc-cluster-count">${bucket.properties.length}</span>
            </div>`,
            });
          }

          const marker = leaflet
            .marker([bucket.lat, bucket.lng], { icon })
            .addTo(map);

          if (isSingle) {
            marker.on("click", () => {
              openMarkerPopup(marker);
              onSelectRef.current?.(first);
            });

            marker.bindPopup(buildMarkerPreview(first, previewLabels), popupOptions(leaflet));

            markerByPropertyIdRef.current.set(first.id, marker);
          } else {
            const clusterBounds = leaflet.latLngBounds(
              bucket.properties.map((property) => [
                property.latitude as number,
                property.longitude as number,
              ])
            );

            marker.on("click", () => {
              map.fitBounds(clusterBounds.pad(0.35), {
                maxZoom: Math.min(zoom + 2, 16),
              });
            });
          }

          markersRef.current.push(marker);
          bucket.properties.forEach((property) => {
            bounds.extend([property.latitude as number, property.longitude as number]);
          });
        });
      }

      boundsRef.current = bounds.isValid() ? bounds : null;

      // Markers are recreated on zoom and data changes; keep the selected property's card open.
      const selectedMarker = selectedIdRef.current
        ? markerByPropertyIdRef.current.get(selectedIdRef.current)
        : undefined;
      if (selectedMarker) openMarkerPopup(selectedMarker);
    };

    renderMarkersRef.current();

    return () => {
      renderMarkersRef.current = null;
    };
  }, [properties, selectedId, userLocation, previewLabels, isMapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selectedId) {
      markerByPropertyIdRef.current.forEach((marker) => marker.closePopup());
      return;
    }

    const marker = markerByPropertyIdRef.current.get(selectedId);
    if (!marker) return;

    const openSelectedPopup = () => {
      if (mapRef.current !== map) return;
      // Look the marker up again: it may have been recreated since this effect ran.
      const current = markerByPropertyIdRef.current.get(selectedId);
      if (current) openMarkerPopup(current);
    };

    map.panTo(marker.getLatLng(), { animate: true, duration: 0.35 });
    map.once("moveend", openSelectedPopup);

    const fallbackTimer = window.setTimeout(openSelectedPopup, 120);

    return () => {
      window.clearTimeout(fallbackTimer);
      map.off("moveend", openSelectedPopup);
    };
  }, [selectedId]);

  useEffect(() => {
    const map = mapRef.current;
    const bounds = boundsRef.current;
    if (!map || userLocation || !bounds || !bounds.isValid()) return;
    map.fitBounds(bounds.pad(0.2));
  }, [properties, userLocation, isMapReady]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    const bounds = boundsRef.current;
    if (!map || !leaflet || !bounds || !bounds.isValid()) return;
    map.fitBounds(bounds.pad(0.2));
    onFitBounds?.();
  }, [fitBoundsSignal, onFitBounds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomSignal) return;

    if (zoomDelta > 0) {
      map.zoomIn(1);
      return;
    }

    map.zoomOut(1);
  }, [zoomDelta, zoomSignal]);

  return (
    <div
      style={{ width: "100%", minWidth: 0, maxWidth: "100%" }}
      className={`relative z-0 block w-full min-w-0 max-w-full overflow-hidden bg-neutral-100 ${
        className ?? "h-[62vh] min-h-[420px]"
      }`}
    >
      <div ref={containerRef} className="absolute inset-0" />
      {showLayerToggle && (
        <button
          type="button"
          onClick={() => setIsSatellite((value) => !value)}
          className="absolute right-4 top-4 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white text-neutral-700 shadow-[0_10px_24px_rgba(15,23,42,0.14)] ring-1 ring-black/5 transition hover:scale-105"
          aria-label={isSatellite ? "Afficher le plan" : "Afficher en mode satellite"}
          title={isSatellite ? "Plan" : "Satellite"}
        >
          <FiLayers className="text-lg" />
        </button>
      )}
    </div>
  );
}
