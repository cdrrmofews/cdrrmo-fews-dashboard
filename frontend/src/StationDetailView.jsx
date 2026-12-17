import { useEffect, useState } from "react";
import { MapContainer, Marker, useMap } from "react-leaflet";
import L from "leaflet";

const BGY_URL = "/geo/batangas-barangays.geojson";
const WORLD = [[-85, -180], [-85, 180], [85, 180], [85, -180]];

// Blacks out everything outside the station's barangay and fits the map to it
function BarangayMask({ name, onFail }) {
  const map = useMap();
  useEffect(() => {
    let cancelled = false;
    let observer = null;
    const layers = [];
    fetch(BGY_URL)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(data => {
        if (cancelled) return;
        const feature = data.features.find(f => f.properties.name === name);
        if (!feature) { onFail(); return; }
        const g = feature.geometry;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
        const rings = polys.flat().map(ring => ring.map(([lng, lat]) => [lat, lng]));
        const renderer = L.svg({ padding: 1 });
        layers.push(
          L.polygon([WORLD, ...rings], { renderer, stroke: false, fillColor: "#050506", fillOpacity: 1, interactive: false }).addTo(map),
          L.polygon(rings, { renderer, color: "#2dd4bf", weight: 3, fill: false, interactive: false }).addTo(map)
        );
        const bounds = L.latLngBounds(rings.flat());
        const fit = () => {
          map.invalidateSize({ animate: false });
          map.setMinZoom(0);
          map.fitBounds(bounds, { padding: [24, 24], animate: false });
          map.setMinZoom(map.getZoom());
          map.setMaxBounds(bounds.pad(0.5));
        };
        fit();
        observer = new ResizeObserver(fit);
        observer.observe(map.getContainer());
      })
      .catch(() => { if (!cancelled) onFail(); });
    return () => {
      cancelled = true;
      observer?.disconnect();
      layers.forEach(l => l.remove());
    };
  }, [map, name]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// Fixed wording rules built from the station's own numbers. Not AI.
function analyze(row, waterLevel, thresholds, fmt) {
  if (!row.live) {
    return row.label === "SERVICEABLE"
      ? ["This station is marked serviceable. It has no water level sensor, so no flood level can be assessed here.",
         "Keep regular inspection and siren checks. Monitor conditions on site during heavy rain."]
      : ["This station is marked unserviceable, so its siren should not be relied on.",
         "Schedule repair. Until it is fixed, arrange another way to warn this area, such as responders or barangay officials on site."];
  }
  if (row.level == null) {
    return ["There is no current reading from this station, so conditions can't be assessed.",
            "Check the station's power and signal, and monitor the river on site."];
  }
  const now = fmt(waterLevel);
  const gap = thresholds.warning - waterLevel;
  const under = gap > 0 ? ` It is ${fmt(gap)} under the Warning level of ${fmt(thresholds.warning)}.` : "";
  if (row.level === 0) return [`Water level is ${now}, at Base.${under}`, "No flood action is indicated. Continue routine monitoring."];
  if (row.level === 1) return [`Water level is ${now}, at Normal.${under}`, "Continue monitoring, especially during heavy rain."];
  if (row.level === 2) return [`Water level is ${now}. The station reports Warning. Critical starts at ${fmt(thresholds.danger)}.`,
                               "Monitor closely, alert response teams and prepare nearby residents."];
  return [`Water level is ${now}. The station reports Critical.`,
          "Follow the CDRRMO response procedure now: confirm the siren, alert responders and coordinate evacuation of exposed areas."];
}

const Row = ({ k, v }) => <div className="sd-kv"><span>{k}</span><strong>{v || "—"}</strong></div>;

export default function StationDetailView({ row, station, info, thresholds, fmt, lastSync, today, coords, isLight, tiles, onBack, onClose }) {
  const [geoFailed, setGeoFailed] = useState(false);
  const barangay = station.barangay ? station.barangay.replace(/^Barangay\s+/i, "") : "";
  const [analysis, advice] = analyze(row, station.waterLevel, thresholds, fmt);
  const icon = L.divIcon({
    className: "",
    html: `<div class="sd-dot" style="background:${row.color}"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });

  return (
    <div className="ss-overlay" role="dialog" aria-modal="true" aria-label={`${station.name} details`}>
      <div className="ss-shell">
        <div className="sd-head">
          <button type="button" className="sd-btn" onClick={onBack} aria-label="Back to all stations">‹</button>
          <div className="sd-title">
            <div className="ss-title">{station.name} <span className={`ss-kind ${row.live ? "ss-kind-live" : ""}`}>{row.live ? "LIVE" : "MANUAL"}</span></div>
            <div className="ss-sub">{station.location}{barangay ? ` · Barangay ${barangay}` : ""}</div>
          </div>
          <button type="button" className="sd-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="sd-body">
          <div className={`sd-map ${isLight ? "map-is-light" : ""}`}>
            <MapContainer center={[station.lat, station.lng]} zoom={15} zoomControl={false} style={{ height: "100%", width: "100%" }}>
              {tiles}
              {station.barangay && <BarangayMask name={station.barangay} onFail={() => setGeoFailed(true)} />}
              <Marker position={[station.lat, station.lng]} icon={icon} interactive={false} />
            </MapContainer>
            {(!station.barangay || geoFailed) && (
              <div className="sd-note">Barangay boundary not available. Showing the area around the station.</div>
            )}
          </div>

          <div className="sd-side">
            <div className="sd-card sd-top">
              <div className="sd-reading">{row.live ? row.reading : "MANUAL"}</div>
              <span className={`ss-badge ${row.blink ? `ss-p${row.blink}` : ""}`} style={{ "--c": row.color }}><i />{row.label}</span>
            </div>
            <div className="sd-card">
              <div className="sd-label">Analysis</div>
              <p>{analysis}</p>
              <div className="sd-label">Recommendation</div>
              <p>{advice}</p>
            </div>
            {row.live && (
              <div className="sd-card">
                <div className="sd-label">Readings</div>
                <Row k="Last sync" v={lastSync} />
                <Row k="Today's highest" v={today?.high != null ? fmt(today.high) : ""} />
                <Row k="Today's lowest" v={today?.low != null ? fmt(today.low) : ""} />
                <Row k="Normal from" v={row.cutoffs?.[0]} />
                <Row k="Warning at" v={row.cutoffs?.[1]} />
                <Row k="Critical at" v={row.cutoffs?.[2]} />
              </div>
            )}
            <div className="sd-card">
              <div className="sd-label">Details</div>
              <Row k="Installed" v={info.installed} />
              <Row k="Hardware technician" v={info.hw} />
              {row.live && <Row k="Software technician" v={info.sw} />}
              <Row k="Coordinates" v={coords} />
            </div>
            {info.description && (
              <div className="sd-card">
                <div className="sd-label">Description</div>
                <p style={{ whiteSpace: "pre-line" }}>{info.description}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}