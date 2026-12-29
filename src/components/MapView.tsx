import type L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { Donor } from "@/lib/donors";
import { escapeHtml, formatDistance, haversineKm } from "@/lib/distance";

export type MapDonor = Donor & { distanceKm?: number };

interface Props {
  center: { lat: number; lng: number } | null;
  donors: MapDonor[];
  onSelect?: (d: MapDonor) => void;
  route?: Array<[number, number]> | null;
}

export default function MapView({ center, donors, onSelect, route }: Props) {
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const LRef = useRef<typeof L | null>(null);
  const onSelectRef = useRef(onSelect);
  const centerRef = useRef(center);
  const hasFittedDonorsRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [tileError, setTileError] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    centerRef.current = center;
  }, [center]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let errorCount = 0;

    (async () => {
      try {
        const leafletModule = await import("leaflet");
        const Leaflet = leafletModule.default ?? leafletModule;
        if (cancelled || !ref.current || mapRef.current) return;

        LRef.current = Leaflet;
        const currentCenter = centerRef.current;
        const validCenter =
          currentCenter && Number.isFinite(currentCenter.lat) && Number.isFinite(currentCenter.lng);
        const startCenter: [number, number] = validCenter
          ? [currentCenter.lat, currentCenter.lng]
          : [20, 0];

        const map = Leaflet.map(ref.current, {
          zoomControl: true,
          scrollWheelZoom: true,
        }).setView(startCenter, validCenter ? 13 : 2);

        const tiles = Leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap contributors",
          maxZoom: 19,
          crossOrigin: true,
        });

        tiles.on("tileerror", () => {
          errorCount += 1;
          if (!cancelled && errorCount >= 4) {
            setTileError(true);
          }
        });
        tiles.on("tileload", () => {
          errorCount = 0;
          if (!cancelled) setTileError(false);
        });
        tiles.addTo(map);

        layerRef.current = Leaflet.layerGroup().addTo(map);
        mapRef.current = map;
        setMapReady(true);

        // Ensure tiles render cleanly after lazy load / container layout
        requestAnimationFrame(() => {
          map.invalidateSize();
        });
        resizeTimer = setTimeout(() => {
          if (!cancelled && mapRef.current) {
            mapRef.current.invalidateSize();
          }
        }, 250);

        if (typeof ResizeObserver !== "undefined" && ref.current) {
          resizeObserver = new ResizeObserver(() => {
            mapRef.current?.invalidateSize();
          });
          resizeObserver.observe(ref.current);
        }
      } catch (err) {
        console.error("[MapView] Failed to initialize map:", err);
      }
    })();

    return () => {
      cancelled = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      routeLayerRef.current = null;
      layerRef.current = null;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      setMapReady(false);
    };
  }, []);

  const centerLat = center?.lat;
  const centerLng = center?.lng;

  useEffect(() => {
    if (
      mapReady &&
      mapRef.current &&
      centerLat != null &&
      centerLng != null &&
      Number.isFinite(centerLat) &&
      Number.isFinite(centerLng)
    ) {
      mapRef.current.setView([centerLat, centerLng], 13);
      mapRef.current.invalidateSize();
    }
  }, [mapReady, centerLat, centerLng]);

  useEffect(() => {
    const Leaflet = LRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!mapReady || !Leaflet || !map || !layer) return;

    layer.clearLayers();

    const validCenter =
      centerLat != null &&
      centerLng != null &&
      Number.isFinite(centerLat) &&
      Number.isFinite(centerLng)
        ? { lat: centerLat, lng: centerLng }
        : null;

    if (validCenter) {
      const youIcon = Leaflet.divIcon({
        className: "",
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#3b82f6;border:3px solid white;box-shadow:0 0 0 4px rgba(59,130,246,.3)"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      Leaflet.marker([validCenter.lat, validCenter.lng], { icon: youIcon })
        .addTo(layer)
        .bindPopup("You are here");
    }

    const validDonors = donors.filter(
      (d) => Number.isFinite(d.latitude) && Number.isFinite(d.longitude),
    );

    const boundsPoints: Array<[number, number]> = [];

    for (const d of validDonors) {
      boundsPoints.push([d.latitude, d.longitude]);

      const safeName = escapeHtml(d.full_name || "Donor");
      const safeGroup = escapeHtml(d.blood_group || "?");
      const safeInitials = escapeHtml((d.full_name || "DR").slice(0, 2).toUpperCase());
      const safeDays = escapeHtml(
        (d.available_days || []).map((x: string) => String(x).slice(0, 3)).join(", ") || "—",
      );
      const safeStart = escapeHtml(d.start_time || "—");
      const safeEnd = escapeHtml(d.end_time || "—");

      const dropSvg = `
        <div class="blood-marker" style="filter: drop-shadow(0 4px 6px rgba(229,57,53,0.45));">
          <svg width="34" height="42" viewBox="0 0 34 42" xmlns="http://www.w3.org/2000/svg">
            <path d="M17 1 C 17 1, 32 18, 32 28 A 15 15 0 0 1 2 28 C 2 18, 17 1, 17 1 Z" fill="#E53935" stroke="white" stroke-width="2"/>
            <text x="17" y="32" text-anchor="middle" font-family="Inter,system-ui" font-size="10" font-weight="700" fill="white">${safeGroup}</text>
          </svg>
        </div>`;

      const icon = Leaflet.divIcon({
        className: "",
        html: dropSvg,
        iconSize: [34, 42],
        iconAnchor: [17, 42],
        popupAnchor: [0, -38],
      });

      const km = validCenter
        ? haversineKm(validCenter, { lat: d.latitude, lng: d.longitude })
        : null;
      const fallbackBadge = `<div style="width:38px;height:38px;border-radius:10px;background:#fee2e2;color:#dc2626;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex-shrink:0">${safeInitials}</div>`;
      const avatarHtml = d.avatar_url
        ? `<img src="${escapeHtml(d.avatar_url)}" alt="${safeName}" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" style="width:38px;height:38px;border-radius:10px;object-fit:cover;border:1.5px solid #E53935;flex-shrink:0" /><div style="width:38px;height:38px;border-radius:10px;background:#fee2e2;color:#dc2626;display:none;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex-shrink:0">${safeInitials}</div>`
        : fallbackBadge;

      const popup = `
        <div style="min-width:200px;font-family:Inter,system-ui;color:#0f172a">
          <div style="display:flex;align-items:center;gap:10px">
            ${avatarHtml}
            <div style="min-width:0">
              <div style="font-weight:700;font-size:15px;line-height:1.2;word-break:break-word">${safeName}</div>
              <div style="display:flex;gap:6px;align-items:center;margin-top:3px;flex-wrap:wrap">
                <span style="background:#E53935;color:white;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700">${safeGroup}</span>
                ${km != null && Number.isFinite(km) ? `<span style="color:#64748b;font-size:11px">${formatDistance(km)} away</span>` : ""}
              </div>
            </div>
          </div>
          <div style="margin-top:8px;padding-top:6px;border-top:1px solid #f1f5f9;font-size:12px;color:#475569">
            <div><strong>Available:</strong> ${safeDays}</div>
            <div><strong>Hours:</strong> ${safeStart} – ${safeEnd}</div>
          </div>
        </div>`;

      const marker = Leaflet.marker([d.latitude, d.longitude], { icon }).bindPopup(popup);
      marker.on("click", () => onSelectRef.current?.(d));
      marker.addTo(layer);
    }

    // Fallback: if user denied GPS / no center yet, auto-fit to show available donors
    if (!validCenter && boundsPoints.length > 0 && !hasFittedDonorsRef.current) {
      hasFittedDonorsRef.current = true;
      try {
        if (boundsPoints.length === 1) {
          map.setView(boundsPoints[0], 13);
        } else {
          map.fitBounds(Leaflet.latLngBounds(boundsPoints), { padding: [40, 40], maxZoom: 14 });
        }
      } catch {
        // ignore fitBounds errors during unmount/layout transitions
      }
    }
  }, [mapReady, donors, centerLat, centerLng]);

  useEffect(() => {
    const Leaflet = LRef.current;
    const map = mapRef.current;
    if (!mapReady || !Leaflet || !map) return;

    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }

    const validRoute = Array.isArray(route)
      ? route.filter((pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      : [];

    if (validRoute.length > 1) {
      const poly = Leaflet.polyline(validRoute, { color: "#E53935", weight: 5, opacity: 0.85 });
      poly.addTo(map);
      routeLayerRef.current = poly;
      try {
        map.fitBounds(poly.getBounds(), { padding: [40, 40] });
      } catch {
        // ignore fitBounds errors if map is not rendered yet
      }
    }
  }, [mapReady, route]);

  return (
    <div className="relative w-full h-full min-h-[280px] z-0 isolate">
      <div ref={ref} className="w-full h-full" />
      {tileError && (
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 sm:right-auto z-20 rounded-lg bg-background/95 border px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
          Map tiles are loading slowly or unavailable offline. Donor pins remain active.
        </div>
      )}
    </div>
  );
}
