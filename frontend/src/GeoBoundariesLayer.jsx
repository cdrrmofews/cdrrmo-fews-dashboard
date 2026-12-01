import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";

const CITY_URL = "/geo/batangas-city.geojson";
const BGY_URL  = "/geo/batangas-barangays.geojson";

// Shared by the dashboard and fullscreen maps. A failed load is forgotten so it can be retried.
const cache = {};
function loadGeo(url) {
  if (!cache[url]) {
    cache[url] = fetch(url)
      .then(r => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); })
      .catch(e => { delete cache[url]; throw e; });
  }
  return cache[url];
}

// Blue on light maps, teal on dark maps (white while the teal Storm surge overlay is on)
const lineColor = (isLight, surge) => (isLight ? "#2563eb" : surge ? "#f8fafc" : "#2dd4bf");

const clamp = (v, min, max) => (min > max ? (min + max) / 2 : Math.min(Math.max(v, min), max));

// Boundaries sit above the tiles and below the markers. The pad* values are the px of the map
// covered by other things (drawer, sheet, buttons), so the label stays out from under them.
export default function GeoBoundariesLayer({
  selected, selectionKey = null, onPick, showAll = false, isLight = false, surge = false, padTop = 8, padRight = 8, padBottom = 8, padLeft = 8,
}) {
  const map = useMap();
  const [clicked, setClicked] = useState(null);
  const [hovered, setHovered] = useState(null);
  // the click handler lives inside an effect, so it reads these through refs to avoid stale values
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  // Choosing a station drops the barangay tapped before. Going to "no station" does not clear it,
  // because that is exactly what tapping a barangay does.
  useEffect(() => { if (selectionKey != null) setClicked(null); }, [selectionKey]);

  // Dashed city outline
  useEffect(() => {
    let cancelled = false;
    let layer = null;
    loadGeo(CITY_URL)
      .then(data => {
        if (cancelled) return;
        layer = L.geoJSON(data, {
          interactive: false,
          style: { color: lineColor(isLight, surge), weight: 3, opacity: 1, dashArray: "8 7", fill: false },
        }).addTo(map);
      })
      .catch(e => console.warn("[GEO] City outline failed:", e));
    return () => { cancelled = true; layer?.remove(); };
  }, [map, isLight, surge]);

  // ON mode: all barangay borders, hover (mouse only) and click
  useEffect(() => {
    if (!showAll) { setClicked(null); setHovered(null); return; }
    let cancelled = false;
    let layer = null;
    const canHover = window.matchMedia("(hover: hover)").matches;
    // A click that didn't land on a barangay clears the clicked one
    const onMapClick = (e) => { if (!e.originalEvent?.geoHit) setClicked(null); };

    loadGeo(BGY_URL)
      .then(data => {
        if (cancelled) return;
        const color = lineColor(isLight, surge);
        layer = L.geoJSON(data, {
          style: { color, weight: 1.6, opacity: 0.7, fillColor: color, fillOpacity: 0 },
          onEachFeature: (feature, l) => {
            const { name } = feature.properties;
            l.on("click", (e) => {
              e.originalEvent.geoHit = true; // the click still reaches the map, so popups close as before
              if (name === selectedRef.current) return; // the selected station's own barangay: nothing changes
              setClicked(c => (c === name ? null : name));
              if (onPickRef.current) onPickRef.current(name); // a different barangay deselects the station
            });
            if (canHover) {
              l.on("mouseover", () => setHovered(name));
              l.on("mouseout",  () => setHovered(h => (h === name ? null : h)));
            }
          },
        }).addTo(map);
        map.on("click", onMapClick);
      })
      .catch(e => console.warn("[GEO] Barangay borders failed:", e));

    return () => {
      cancelled = true;
      map.off("click", onMapClick);
      layer?.remove();
    };
  }, [map, showAll, isLight, surge]);

  // Highlights + one name label. Priority: clicked, then hovered, then the selected station's barangay
  useEffect(() => {
    const shown = clicked || hovered || selected;
    if (!shown) return;
    let cancelled = false;
    const shapes = {};
    let label = null;
    let place = null;

    loadGeo(BGY_URL)
      .then(data => {
        if (cancelled) return;
        const color = lineColor(isLight);
        const find = (name) => data.features.find(f => f.properties.name === name);
        const draw = (name, weight, fillOpacity) => {
          const feature = name && find(name);
          if (!feature) return;
          shapes[name]?.remove();
          shapes[name] = L.geoJSON(feature, {
            interactive: false,
            style: { color, weight, opacity: 1, fillColor: color, fillOpacity },
          }).addTo(map);
        };

        draw(selected, 3.5, isLight ? 0.18 : 0.2);
        if (hovered !== selected) draw(hovered, 2.5, isLight ? 0.1 : 0.12);
        draw(clicked, 3.5, isLight ? 0.2 : 0.22);

        const feature = find(shown);
        const shape = shapes[shown];
        if (!feature || !shape) return;

        if (!map.getPane("geo-labels")) {
          const pane = map.createPane("geo-labels");
          pane.style.zIndex = 590; // markers are 600 and up
          pane.style.pointerEvents = "none";
        }

        const [lng, lat] = feature.properties.lp;
        const home = L.latLng(lat, lng);
        const text = document.createElement("span");
        text.className = "geo-lb";
        text.textContent = shown;
        label = L.marker(home, {
          pane: "geo-labels",
          interactive: false,
          keyboard: false,
          icon: L.divIcon({ className: "", html: text, iconSize: [0, 0], iconAnchor: [0, 0] }),
        }).addTo(map);

        // At the label point when possible, otherwise pushed into the visible part of the map
        place = () => {
          if (!map.getBounds().intersects(shape.getBounds())) { label.setLatLng(home); return; }
          const size = map.getSize();
          const pt = map.latLngToContainerPoint(home);
          const hw = text.offsetWidth / 2;
          const hh = text.offsetHeight / 2;
          const x = clamp(pt.x, padLeft + hw, size.x - padRight - hw);
          const y = clamp(pt.y, padTop + hh, size.y - padBottom - hh);
          label.setLatLng(x === pt.x && y === pt.y ? home : map.containerPointToLatLng([x, y]));
        };
        map.on("moveend resize", place);
        place();
      })
      .catch(e => console.warn("[GEO] Barangay highlight failed:", e));

    return () => {
      cancelled = true;
      if (place) map.off("moveend resize", place);
      label?.remove();
      Object.values(shapes).forEach(s => s.remove());
    };
  }, [map, selected, clicked, hovered, isLight, surge, padTop, padRight, padBottom, padLeft]);

  return null;
}