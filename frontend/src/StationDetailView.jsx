import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, useMap } from "react-leaflet";
import L from "leaflet";

const BGY_URL = "/geo/batangas-barangays.geojson";
const WORLD = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
const STATE = ["Base", "Normal", "Warning", "Critical"];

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
          map.fitBounds(bounds, { padding: map.getSize().x < 500 ? [10, 10] : [24, 24], animate: false });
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

function agoText(ts) {
  if (!ts) return "";
  const t = new Date(String(ts).replace(" ", "T").replace(/Z?$/, "Z")).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function fmtDay(ts) {
  return new Date(String(ts).replace(" ", "T").replace(/Z?$/, "Z"))
    .toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
}

function fmtDur(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

// Fixed wording rules built from the station's own data. Not AI.
function buildText({ row, station, info, thresholds, fmt, lastSync, today, stats, days, sirenOn, barangay }) {
  const where = [station.location, barangay && `Barangay ${barangay}`].filter(Boolean).join(", ");
  const installed = info.installed ? `Installed ${info.installed}.` : "The installed date is not recorded.";
  const hw = info.hw ? `Hardware technician: ${info.hw}.` : "No hardware technician is recorded.";
  const analysis = [];

  // ── Manual station ──
  if (!row.live) {
    const ok = row.label === "SERVICEABLE";
    analysis.push(["Status", ok
      ? `${station.name} is marked serviceable. It has no water level sensor, so flood levels can't be assessed here and it relies on on-site checks.`
      : `${station.name} is marked unserviceable, so its siren and equipment should not be relied on.`]);
    if (info.description) analysis.push(["Description", `The description on file says: ${info.description.replace(/\s+/g, " ").replace(/[.\s]*$/, ".")}`]);
    analysis.push(["Station", `${where}. ${installed} ${hw}`]);
    return ok
      ? { analysis,
          intro: "The station is working, so routine upkeep is enough. Suggested steps:",
          steps: ["Keep regular inspection and siren checks.",
                  "Check the equipment and its surroundings before the rainy season and after heavy rain.",
                  "Monitor conditions on site during heavy rain."] }
      : { analysis,
          intro: "The station is out of service, so this area has no working warning from it. Suggested steps:",
          steps: [`Schedule the repair and assign the hardware technician${info.hw ? ` (${info.hw})` : ""}.`,
                  "Until it is fixed, arrange another way to warn this area, such as responders or barangay officials on site.",
                  "Update the station status once it is repaired and tested."] };
  }

  // ── Live station ──
  const warn = thresholds.warning, crit = thresholds.danger;
  const lvl = station.waterLevel;
  const ago = agoText(row.updatedTs);
  if (row.level == null) {
    analysis.push(["Reading", `${station.name} has no current reading and is shown as offline.${ago ? ` Its last data arrived ${ago}.` : ""}`]);
  } else {
    let t = `Water level is ${fmt(lvl)}, at ${STATE[row.level]}.`;
    if (lvl < warn) t += ` That is ${Math.round((lvl / warn) * 100)}% of the Warning level (${fmt(warn)}), ${fmt(warn - lvl)} under it.`;
    else if (lvl <= crit) t += ` It is above the Warning level (${fmt(warn)}). Critical starts at ${fmt(crit)}.`;
    else t += ` It is above the Critical level (${fmt(crit)}).`;
    if (today?.high != null && today?.low != null) {
      t += today.high === today.low
        ? ` Today's highest and lowest are both ${fmt(today.high)}, so the level has been steady.`
        : ` Today it ranged from ${fmt(today.low)} to ${fmt(today.high)}.`;
    }
    t += ` The last sync was ${ago || "just now"}${lastSync ? ` (${lastSync})` : ""}. The siren is ${sirenOn ? "on" : "off"}.`;
    analysis.push(["Reading", t]);
  }
  if (row.cutoffs) analysis.push(["Alert levels", `Normal from ${row.cutoffs[0]}, Warning at ${row.cutoffs[1]}, Critical at ${row.cutoffs[2]}.`]);

  let unstable = false;
  if (stats.wl && stats.up) {
    const series = stats.wl.series || [];
    const highs = series.map(s => s.high).filter(v => v != null);
    const avgs = series.map(s => s.avg).filter(v => v != null);
    if (highs.length) {
      const peak = Math.max(...highs);
      const avg = avgs.length ? avgs.reduce((a, v) => a + v, 0) / avgs.length : null;
      const reach = peak > crit ? "reached Critical" : peak > warn ? "reached Warning" : "stayed below Warning";
      analysis.push([`Last ${days} days`, `The peak reading was ${fmt(peak)}${avg != null ? ` and the average was ${fmt(avg)}` : ""}. The level ${reach}.`]);
    } else {
      analysis.push([`Last ${days} days`, "No readings were recorded in this period."]);
    }
    const inc = stats.up.worst_incidents || [];
    const longest = inc.reduce((m, i) => Math.max(m, i.duration_sec), 0);
    const up = stats.up.uptime_pct;
    unstable = inc.length >= 3 || (up != null && up < 98);
    let c = `${station.name} was online ${up}% of the time.`;
    c += inc.length
      ? ` It dropped offline ${inc.length} time${inc.length === 1 ? "" : "s"} for 5 minutes or more (longest ${fmtDur(longest)}).`
      : " It had no offline gaps of 5 minutes or more.";
    if (inc.length >= 3) c += " The signal keeps going on and off.";
    if (inc.some(i => i.ongoing)) c += " It is offline now.";
    analysis.push(["Connection", c]);
  } else if (stats.error) {
    analysis.push(["History", "Past readings and connection history could not be loaded."]);
  } else {
    analysis.push(["History", "Loading past readings and connection history…"]);
  }
  let intro, steps;
  if (row.level == null) {
    intro = "There is no current reading, so the river level is unknown. Suggested steps:";
    steps = ["Check the station's power supply and cellular signal.", "Monitor the river on site until the station is back online."];
  } else if (row.level === 0) {
    intro = "The river is at a safe level right now, so no flood action is needed. Suggested steps:";
    steps = ["Continue routine monitoring.", `Watch for a rise toward ${fmt(warn)} (Warning), especially during heavy rain.`];
  } else if (row.level === 1) {
    intro = "The river is above Base but still below Warning. Suggested steps:";
    steps = ["Continue monitoring and check the reading more often.", `Prepare for a rise toward ${fmt(warn)} (Warning).`];
  } else if (row.level === 2) {
    intro = "The station is at Warning, so flooding is possible. Suggested steps:";
    steps = ["Monitor closely and alert the response teams.", "Prepare nearby residents and confirm that the siren and alert channels work."];
  } else {
    intro = "The station is at Critical, so flooding is likely. Suggested steps:";
    steps = ["Follow the CDRRMO response procedure now.", "Confirm the siren, alert responders and coordinate the evacuation of exposed areas."];
  }
  if (unstable && row.level != null) steps.push("Inspect the station's power supply and cellular signal, and check the MQTT broker and server connection, because the signal is unstable.");
  return { analysis, intro, steps };
}

const Row = ({ k, v }) => <div className="sd-kv"><span>{k}</span><strong>{v || "—"}</strong></div>;

export default function StationDetailView({
  row, station, info, thresholds, fmt, lastSync, today, coords, isLight, tiles,
  TrendChart, unitPref, thresholdsLoaded, sirenOn, fetchJson, onBack, onClose,
}) {
  const [geoFailed, setGeoFailed] = useState(false);
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState({ loading: true, error: false, wl: null, up: null });
  const fetchRef = useRef(fetchJson);
  fetchRef.current = fetchJson;
  const barangay = station.barangay ? station.barangay.replace(/^Barangay\s+/i, "") : "";

  // Manual station: date of the latest logged status change (stays hidden if there is none)
  const [changedAt, setChangedAt] = useState(null);
  useEffect(() => {
    if (row.live) return;
    let cancelled = false;
    setChangedAt(null);
    fetchRef.current(`/manual-units/${station.id}/last-status-change`)
      .then(d => { if (!cancelled) setChangedAt(d?.changed_at || null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [row.live, row.label, station.id]);

  // Live station: past readings and connection history for the chosen range (loaded once, not live)
  useEffect(() => {
    if (!row.live) return;
    let cancelled = false;
    setStats(s => ({ ...s, loading: true, error: false }));
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - days);
    const qs = `?date_from=${iso(from)}&date_to=${iso(to)}`;
    Promise.all([fetchRef.current(`/stats/water-level${qs}`), fetchRef.current(`/stats/uptime${qs}`)])
      .then(([wl, up]) => {
        if (cancelled) return;
        if (!wl?.series || up?.uptime_pct == null) throw new Error("bad data");
        setStats({ loading: false, error: false, wl, up });
      })
      .catch((e) => {
        if (!cancelled && e?.message !== "Unauthorized") setStats({ loading: false, error: true, wl: null, up: null });
      });
    return () => { cancelled = true; };
  }, [row.live, days]);

  const pulse = row.live ? row.level != null : row.label === "SERVICEABLE";
  const icon = useMemo(() => L.divIcon({
    className: "",
    html: `<div class="sd-mk">${pulse ? `<div class="sd-pulse" style="background:${row.color}"></div>` : ""}<div class="sd-dot" style="background:${row.color};border-color:${isLight ? "#1e293b" : "#ffffff"}"></div></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  }), [row.color, pulse, isLight]);

  const { analysis, intro, steps } = buildText({ row, station, info, thresholds, fmt, lastSync, today, stats, days, sirenOn, barangay });

  const analysisCard = (
    <div className="sd-card sd-ana">
      <div className="sd-label">Analysis</div>
      <p>{analysis.map(([, v]) => v).join(" ")}</p>
      <div className="sd-label" style={{ marginTop: 12 }}>Recommendation</div>
      <p>{intro}</p>
      <ol className="sd-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </div>
  );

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
            <MapContainer center={[station.lat, station.lng]} zoom={15} zoomControl={false} zoomSnap={window.innerWidth <= 900 ? 0.1 : 1} style={{ height: "100%", width: "100%" }}>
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

            {analysisCard}

            {row.live ? (
              <>
                <div className="sd-card sd-chart-card">
                  <div className="sd-chart-head">
                    <div className="sd-label" style={{ margin: 0 }}>Water level trend</div>
                    <div className="sd-chips">
                      {[7, 30, 90].map(d => (
                        <button key={d} type="button" className={`sd-chip ${days === d ? "sd-chip-on" : ""}`} onClick={() => setDays(d)}>{d} days</button>
                      ))}
                    </div>
                  </div>
                  <div className="wl-legend-row" style={{ margin: "2px 0 6px" }}>
                    <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#a78bfa" }} />High</span>
                    <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#2dd4bf" }} />Average</span>
                    <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#94a3b8" }} />Low</span>
                  </div>
                  <div className="sd-chart-box">
                    {stats.loading && !stats.wl
                      ? <div className="sd-chart-msg">Loading…</div>
                      : stats.error
                        ? <div className="sd-chart-msg">Could not load the trend. Close and open this view to try again.</div>
                        : stats.wl?.series?.length
                          ? <TrendChart waterLevel={stats.wl} unitPref={unitPref} thresholds={thresholds} thresholdsLoaded={thresholdsLoaded} />
                          : <div className="sd-chart-msg">No water level data for this range.</div>}
                  </div>
                  <div className="sd-cap">Daily high, average and low. Loaded when opened, not live.</div>
                </div>

                <div className="sd-card sd-two">
                  <div>
                    <Row k="Last sync" v={lastSync} />
                    <Row k="Today's highest" v={today?.high != null ? fmt(today.high) : ""} />
                    <Row k="Today's lowest" v={today?.low != null ? fmt(today.low) : ""} />
                    <Row k="Normal from" v={row.cutoffs?.[0]} />
                    <Row k="Warning at" v={row.cutoffs?.[1]} />
                    <Row k="Critical at" v={row.cutoffs?.[2]} />
                  </div>
                  <div>
                    <Row k="Installed" v={info.installed} />
                    <Row k="Hardware" v={info.hw} />
                    <Row k="Software" v={info.sw} />
                    <Row k="Barangay" v={barangay} />
                    <Row k="Coordinates" v={coords} />
                  </div>
                </div>

                {info.description && (
                  <div className="sd-card">
                    <div className="sd-label">Description</div>
                    <p style={{ whiteSpace: "pre-line" }}>{info.description}</p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="sd-card sd-chart-card sd-nosensor">
                  <div className="sd-label">Water level trend</div>
                  <div className="sd-nosensor-box">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" />
                    </svg>
                    <strong>No water level sensor</strong>
                    <span>This station is checked on site.</span>
                    {changedAt && (
                      <span className="sd-nosensor-date" style={{ "--c": row.color }}>
                        <i />Marked {row.label === "SERVICEABLE" ? "serviceable" : "unserviceable"} on {fmtDay(changedAt)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="sd-card">
                  <div className="sd-label">Details</div>
                  <Row k="Installed" v={info.installed} />
                  <Row k="Hardware technician" v={info.hw} />
                  <Row k="Barangay" v={barangay} />
                  <Row k="Coordinates" v={coords} />
                </div>
                {info.description && (
                  <div className="sd-card">
                    <div className="sd-label">Description</div>
                    <p style={{ whiteSpace: "pre-line" }}>{info.description}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}