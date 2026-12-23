import "./App.css";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Line } from "react-chartjs-2";
import { createPortal } from "react-dom";
import { MapContainer, TileLayer, WMSTileLayer, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
} from "chart.js";
import annotationPlugin from "chartjs-plugin-annotation";
import Login from "./Login";
import GeoBoundariesLayer from "./GeoBoundariesLayer";
import StationDetailView from "./StationDetailView";

ChartJS.register(
  CategoryScale, LinearScale, PointElement,
  LineElement, Title, Tooltip,
  annotationPlugin
);

try { delete L.Icon.Default.prototype._getIconUrl; } catch (e) {}
L.Icon.Default.mergeOptions({
    iconRetinaUrl: "/leaflet/marker-icon-2x.png",
    iconUrl:       "/leaflet/marker-icon.png",
    shadowUrl:     "/leaflet/marker-shadow.png",
});

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";

const CARTO_KEY = import.meta.env.VITE_CARTO_KEY || "";

// ─── BASE MAPS ────────────────────────────────────────────────────────────────
// One entry per base map. To add another later (e.g. Satellite), add one entry
// here and its id to BASE_MAP_ORDER; nothing else needs to change.
//   isLight -> markers / attribution / container switch to light-map styling
//   layers  -> drawn bottom to top; `className` is where CSS filters attach
//   swatch  -> 3 colors for the mini thumbnail in the switcher panel
const CARTO_ATTR  = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
const STADIA_ATTR = '&copy; <a href="https://stadiamaps.com/" target="_blank" rel="noopener noreferrer">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const STAMEN_ATTR = '&copy; <a href="https://stadiamaps.com/" target="_blank" rel="noopener noreferrer">Stadia Maps</a> &copy; <a href="https://stamen.com/" target="_blank" rel="noopener noreferrer">Stamen Design</a> &copy; <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const OSM_ATTR    = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const BASE_MAPS = {
  light: {
    label: "Light", sub: "Detailed, white streets", isLight: true, maxZoom: 20,
    swatch: ["#f2efe9", "#aad3df", "#ffffff"],
    attribution: CARTO_ATTR,
    layers: [
      { url: `https://basemaps.cartocdn.com/rastertiles/voyager_labels_under/{z}/{x}/{y}@2x.png?key=${CARTO_KEY}` },
    ],
  },
  dark: {
    label: "Dark", sub: "Default · low glare", isLight: false, maxZoom: 20,
    swatch: ["#1b1d21", "#14253a", "#34383f"],
    attribution: CARTO_ATTR,
    layers: [
      { url: `https://basemaps.cartocdn.com/rastertiles/dark_nolabels/{z}/{x}/{y}@2x.png?key=${CARTO_KEY}`, className: "fews-tiles" },
      { url: `https://basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}@2x.png?key=${CARTO_KEY}`, className: "fews-labels", zIndex: 2 },
    ],
  },
  bright: {
    label: "OSM Bright", sub: "Colorful street map", isLight: true, maxZoom: 20,
    swatch: ["#f8f4f0", "#9fd1ee", "#ffd27a"],
    attribution: STADIA_ATTR,
    layers: [{ url: "https://tiles.stadiamaps.com/tiles/osm_bright/{z}/{x}/{y}@2x.png" }],
  },
  terrain: {
    label: "Terrain", sub: "Hills and land cover", isLight: true, maxZoom: 20,
    swatch: ["#d9e4bd", "#a8cde0", "#c8a97a"],
    attribution: STAMEN_ATTR,
    layers: [{ url: "https://tiles.stadiamaps.com/tiles/stamen_terrain/{z}/{x}/{y}@2x.png" }],
  },
  positron: {
    label: "Positron", sub: "Pale grey, quiet", isLight: true, maxZoom: 20,
    swatch: ["#e9ebec", "#cfd6da", "#ffffff"],
    attribution: CARTO_ATTR,
    layers: [
      { url: `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}@2x.png?key=${CARTO_KEY}` },
    ],
  },
  // Only used when there is no CARTO key (keeps the old plain-OSM fallback)
  osm: {
    label: "OpenStreetMap", sub: "Standard", isLight: true, maxZoom: 19,
    swatch: ["#f2efe9", "#aad3df", "#ffffff"],
    attribution: OSM_ATTR,
    layers: [{ url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" }],
  },
};

const BASE_MAP_ORDER = CARTO_KEY
  ? ["light", "dark", "bright", "terrain", "positron"]
  : ["osm", "bright", "terrain"];
const DEFAULT_BASE_MAP = CARTO_KEY ? "dark" : "osm";

// A saved id that isn't available here (e.g. "dark" without a CARTO key) falls back to the default
function resolveBaseMap(id) {
  return BASE_MAP_ORDER.includes(id) ? id : DEFAULT_BASE_MAP;
}

// ─── HAZARD OVERLAYS ─────────────────────────────────────────────────────────
// Government susceptibility maps drawn over the base map, one at a time.
// These are NOT live flooding. The legend colors in `classes` are estimates of what
// the CSS filters produce (see App.css), so compare them against the live map.
const MGB_FLOOD_ATTR = 'Flood susceptibility: <a href="https://mgb.gov.ph/" target="_blank" rel="noopener noreferrer">MGB-DENR</a> via <a href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">GeoRisk PH</a>';

const HAZARD_OVERLAYS = {
  flood: {
    label: "Flood", sub: "MGB · susceptibility, not live",
    url: "https://ulap-hazards.georisk.gov.ph/arcgis/services/MGBPublic/Flood/MapServer/WMSServer",
    layers: "0",
    opacity: 0.6,
    attribution: MGB_FLOOD_ATTR,
    source: "Source: MGB-DENR via GeoRisk PH. Static map, not live.",
    legendTitle: "Susceptibility, not live flooding",
    note: "Each class combines how deep the flood gets and how long it lasts. Example: High = 1 to 2 m and/or more than 3 days. Other classes are on HazardHunterPH.",
    shortNote: "Each class combines how deep the flood gets and how long it lasts. High = 1 to 2 m and/or more than 3 days.",
    dot: "#a855f7",
    phoneNote: "Depth and duration combined. High = 1 to 2 m and/or over 3 days.",
    phoneSource: "Source: MGB-DENR via GeoRisk PH",
    // Swatch colors are estimated from the server legend; compare against the live map
    classes: [
      { label: "Low",       range: "", color: "#E0D0FF" },
      { label: "Moderate",  range: "", color: "#AA44FF" },
      { label: "High",      range: "", color: "#5200FF" },
      { label: "Very High", range: "", color: "#002673" },
    ],
  },
  surge: {
    label: "Storm surge", sub: "PAGASA · 3 m scenario, not live",
    url: "https://ulap-hazards.georisk.gov.ph/arcgis/services/PAGASAPublic/StormSurge/MapServer/WMSServer",
    layers: "0",
    opacity: 0.7,
    className: "fews-surge", // CSS recolors the server's yellow/orange/red to teal
    attribution: 'Storm surge: <a href="https://www.pagasa.dost.gov.ph/" target="_blank" rel="noopener noreferrer">PAGASA</a> via <a href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">GeoRisk PH</a>',
    source: "Source: PAGASA via GeoRisk PH. Static scenario, not live.",
    legendTitle: "3 m surge scenario, not live",
    note: "Shown in teal here so it is not mistaken for the status colors. Darker means higher surge.",
    noteDark: "Shown in teal here so it is not mistaken for the status colors. Brighter means higher surge.",
    shortNote: "Shown in teal so it is not mistaken for the status colors. Darker means higher surge.",
    shortNoteDark: "Shown in teal so it is not mistaken for the status colors. Brighter means higher surge.",
    dot: "#f472b6",
    phoneNote: "Shown in teal, not the status colors. Darker means higher surge.",
    phoneNoteDark: "Shown in teal, not the status colors. Brighter means higher surge.",
    phoneSource: "Source: PAGASA via GeoRisk PH",
    // color = light base maps, darkColor = dark base maps. First estimates of what the
    // CSS filters produce; compare against the live map
    classes: [
      { label: "Prone",         range: "0.1 to 1 m", color: "#5eead4", darkColor: "#1f6f69" },
      { label: "Highly prone",  range: "1 to 2 m",   color: "#14b8a6", darkColor: "#3fb5a8" },
      { label: "Very prone",    range: "over 2 m",   color: "#0f766e", darkColor: "#99f6e4" },
    ],
  },
  landslide: {
    label: "Landslide", sub: "MGB · 2012 data, not live",
    url: "https://ulap-hazards.georisk.gov.ph/arcgis/services/MGBPublic/RainInducedLandslide/MapServer/WMSServer",
    layers: "0",
    opacity: 0.6,
    className: "fews-landslide", // CSS shifts the server's brown/red/green/yellow away from the status colors
    attribution: 'Landslide susceptibility: <a href="https://mgb.gov.ph/" target="_blank" rel="noopener noreferrer">MGB-DENR</a> via <a href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">GeoRisk PH</a>',
    source: "Source: MGB-DENR via GeoRisk PH. 2012 data, not live.",
    legendTitle: "Rain-induced landslide susceptibility, 2012 data, not live",
    note: "Colors are shifted here so they are not mistaken for the status colors, so they differ from HazardHunterPH. Debris flow zone = Debris Flow / Possible Accumulation Zone.",
    shortNote: "Colors are shifted, so they differ from HazardHunterPH.",
    phoneNote: "Colors are shifted, so they differ from HazardHunterPH.",
    phoneSource: "Source: MGB-DENR via GeoRisk PH",
    dot: "#f472b6",
    // color = light base maps, darkColor = dark base maps. First estimates of what the
    // CSS filters produce; compare against the live map. Debris flow is a hatched swatch.
    classes: [
      { label: "Low",               range: "", color: "#FFC3FF", darkColor: "#37FFFF" },
      { label: "Moderate",          range: "", color: "#F958E6", darkColor: "#64A6FF" },
      { label: "High",              range: "", color: "#00549D", darkColor: "#008400" },
      { label: "Very High",         range: "", color: "#2E539E", darkColor: "#00855E" },
      { label: "Debris flow zone",  range: "", color: "repeating-linear-gradient(45deg, #64748b 0 2px, transparent 2px 4px)" },
    ],
  },
  fault: {
    label: "Active fault", sub: "PHIVOLCS · mapped faults, not live",
    url: "https://ulap-hazards.georisk.gov.ph/arcgis/services/PHIVOLCSPublic/ActiveFault/MapServer/WMSServer",
    layers: "0",
    opacity: 1,
    className: "fews-fault", // CSS moves the server's red / black lines away from Critical and off the dark base
    attribution: 'Active faults: <a href="https://www.phivolcs.dost.gov.ph/" target="_blank" rel="noopener noreferrer">PHIVOLCS</a> via <a href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">GeoRisk PH</a>',
    source: "Source: PHIVOLCS via GeoRisk PH. Static map, not live.",
    legendTitle: "Mapped fault lines, not live",
    note: "Mapped faults only, not a full earthquake risk map. Line colors are shifted here so they are not mistaken for the status colors. Line symbols are on HazardHunterPH.",
    shortNote: "Mapped faults only, not a full earthquake risk map. Line colors are shifted so they are not mistaken for the status colors.",
    dot: "#a3e635",
    phoneNote: "Mapped faults only, not full earthquake risk. Line colors are shifted.",
    phoneSource: "Source: PHIVOLCS via GeoRisk PH",
    // Swatches are short lines. color = light base maps, darkColor = dark base maps.
    // First estimates of what the CSS filters produce; compare against the live map
    classes: [
      { label: "Active fault",         range: "", color: "linear-gradient(transparent 4px, #a21caf 4px, #a21caf 6px, transparent 6px)", darkColor: "linear-gradient(transparent 4px, #ff4df0 4px, #ff4df0 6px, transparent 6px)" },
      { label: "Potentially active",   range: "", color: "linear-gradient(transparent 4px, #0f172a 4px, #0f172a 6px, transparent 6px)", darkColor: "linear-gradient(transparent 4px, #ffffff 4px, #ffffff 6px, transparent 6px)" },
    ],
  },
  liquefaction: {
    label: "Liquefaction", sub: "PHIVOLCS · 2018 data, not live",
    kind: "arcgis", // no WMS on this service: tiles come from the ArcGIS export endpoint (see ArcGisExportLayer)
    url: "https://ulap-hazards.georisk.gov.ph/arcgis/rest/services/PHIVOLCSPublic/Liquefaction/MapServer/export",
    opacity: 0.6,
    className: "fews-liq", // CSS moves the server's red / purple / yellow / orange off the status colors
    attribution: 'Liquefaction: <a href="https://www.phivolcs.dost.gov.ph/" target="_blank" rel="noopener noreferrer">PHIVOLCS</a> via <a href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">GeoRisk PH</a>',
    source: "Source: PHIVOLCS via GeoRisk PH. 2018 data, not live.",
    legendTitle: "Liquefaction susceptibility, 2018 data, not live",
    note: "The server uses two naming scales that share these colors, so a color can carry either name. Colors are shifted here so they are not mistaken for the status colors, so they differ from HazardHunterPH.",
    dot: "#818cf8",
    phoneNote: "Two naming scales share these colors, so a color can carry either name.",
    phoneSource: "Source: PHIVOLCS via GeoRisk PH",
    // One row per server color (the two naming scales reuse the same colors).
    // color = light base maps, darkColor = dark base maps. First estimates of what the
    // CSS filters produce; compare against the live map
    classes: [
      { label: "High potential",       range: "Highly susceptible",     color: "#005daf", darkColor: "#006fd1" },
      { label: "Moderate potential",   range: "Moderately susceptible", color: "#007400", darkColor: "#008b00" },
      { label: "Low potential",        range: "Least susceptible",      color: "#ffc2ff", darkColor: "#ffe8ff" },
      { label: "Generally susceptible", range: "",                      color: "#a1a1ff", darkColor: "#c2c2ff" },
    ],
  },
};
const HAZARD_OVERLAY_ORDER = ["flood", "surge", "landslide", "fault", "liquefaction"];
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ height:"100vh", width:"100vw", background:"#0a0a0b", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:16, fontFamily:"sans-serif" }}>
          <div style={{ fontSize:36 }}>⚠️</div>
          <div style={{ color:"#e2e8f0", fontSize:18, fontWeight:700 }}>Something went wrong</div>
          <div style={{ color:"#9aa0a8", fontSize:12, maxWidth:400, textAlign:"center" }}>{this.state.error?.message || "An unexpected error occurred."}</div>
          <button onClick={() => window.location.reload()} style={{ marginTop:8, padding:"10px 24px", background:"#38bdf8", color:"#000", border:"none", borderRadius:10, fontWeight:700, fontSize:14, cursor:"pointer" }}>
            Reload Dashboard
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- PULL TO REFRESH ---
// Defined once at module level, so React never swaps the spinner element while the app re-renders.
function PullIndicator() {
  return (
    <div className="ptr-indicator">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="23 4 23 10 17 10"/>
        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
      </svg>
    </div>
  );
}

function usePullToRefresh(onRefresh) {
  const startYRef  = useRef(0);
  const pullingRef = useRef(false);

  useEffect(() => {
    // Looked up on every touch: the spinner and the scroller only exist after login.
    const getEls = () => ({
      indicator: document.querySelector(".ptr-indicator"),
      scroller:  document.querySelector(".main"),
    });
    const hide = (indicator) => {
      indicator.classList.remove("ptr-visible");
      indicator.querySelector("svg").style.transform = "";
    };

    const onTouchStart = (e) => {
      pullingRef.current = false;
      if (!isMobileViewport()) return; // phone only
      // not on the map, the drawer, a panel or a popup: those drag or scroll on their own
      if (e.target?.closest?.(".map-fullscreen-overlay, .ss-overlay, .msw-panel, .map-wrap, .sidebar, .sidebar-backdrop, .modal-overlay")) return;
      const { indicator, scroller } = getEls();
      if (!indicator || !scroller || scroller.scrollTop > 0) return; // only from the very top of the page
      startYRef.current = e.touches[0].clientY;
      pullingRef.current = true;
    };

    const onTouchMove = (e) => {
      if (!pullingRef.current) return;
      const { indicator, scroller } = getEls();
      if (!indicator || !scroller) return;
      // the page started scrolling, so this is a normal scroll and not a pull
      if (scroller.scrollTop > 0) { pullingRef.current = false; hide(indicator); return; }
      const dy = e.touches[0].clientY - startYRef.current;
      if (dy > 10) {
        indicator.classList.add("ptr-visible");
        const deg = Math.min(dy * 2, 360);
        indicator.querySelector("svg").style.transform = `rotate(${deg}deg)`;
      } else {
        indicator.classList.remove("ptr-visible");
      }
    };

    const onTouchEnd = (e) => {
      if (!pullingRef.current) return;
      pullingRef.current = false;
      const { indicator } = getEls();
      if (!indicator) return;
      const dy = e.changedTouches[0].clientY - startYRef.current;

      if (dy > 60) {
        indicator.classList.add("ptr-spinning");
        setTimeout(() => {
          indicator.classList.remove("ptr-spinning");
          hide(indicator);
          onRefresh();
        }, 400);
      } else {
        hide(indicator);
      }
    };

    const onTouchCancel = () => {
      pullingRef.current = false;
      const { indicator } = getEls();
      if (indicator) hide(indicator);
    };

    document.addEventListener("touchstart",  onTouchStart,  { passive: true });
    document.addEventListener("touchmove",   onTouchMove,   { passive: true });
    document.addEventListener("touchend",    onTouchEnd,    { passive: true });
    document.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      document.removeEventListener("touchstart",  onTouchStart);
      document.removeEventListener("touchmove",   onTouchMove);
      document.removeEventListener("touchend",    onTouchEnd);
      document.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [onRefresh]);

  return { PullIndicator };
}

// --- STORAGE HELPERS ---
function isTokenExpired(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1]));
    return payload.exp * 1000 < Date.now();
  } catch { return true; }
}

function getStorage() {
  return localStorage.getItem("rememberMe") === "true" ? localStorage : sessionStorage;
}
function getStoredToken() {
  return localStorage.getItem("token") || sessionStorage.getItem("token") || "";
}
function getStoredUser() {
  return localStorage.getItem("user") || sessionStorage.getItem("user") || null;
}
function clearStoredSession() {
  ["token", "user", "rememberMe"].forEach(k => {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  });
}

// Central fetch wrapper — auto-logs out on 401 (expired JWT)
let _onUnauthorized = null;
function setUnauthorizedHandler(fn) { _onUnauthorized = fn; }
async function authFetch(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401 && _onUnauthorized) {
    _onUnauthorized();
    throw new Error("Unauthorized");
  }
  return res;
}

// Locks page scroll behind a modal while it's mounted, restores on close.
function useLockBodyScroll() {
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = original; };
  }, []);
}

// autoFocus on open is fine on desktop, but on mobile it forces the
// keyboard up mid-animation before the modal has settled — this lets
// each modal skip autoFocus below the 768px breakpoint.
function isMobileViewport() {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

// Philippine mobile numbers only. Accepts 09XXXXXXXXX, 9XXXXXXXXX, 639XXXXXXXXX
// and +639XXXXXXXXX (spaces and dashes allowed). Returns the stored form
// +639XXXXXXXXX, or null if invalid. Keep in sync with normalize_ph_mobile()
// in the backend main.py.
const PH_PHONE_ERROR = "Enter a Philippine mobile number, like 09171234567.";
function normalizePhMobile(raw) {
  const m = String(raw || "").replace(/[\s-]/g, "").match(/^(?:\+?63|0)?(9\d{9})$/);
  return m ? `+63${m[1]}` : null;
}

// ─── RBAC HELPERS ────────────────────────────────────────────────────────────
const ROLE_ACCESS = {
  Admin:    ["Dashboard", "Statistics", "UnitControl", "Logs", "Settings"],
  Operator: ["Dashboard", "Statistics", "UnitControl", "Logs", "Settings"],
};

function can(role, feature) {
  if (role === "Admin") return true;
  if (role === "Operator") {
    if (feature === "unitControl")  return false;
    if (feature === "manageUsers")  return false;
    if (feature === "sirenControl") return true;
    return true;
  }
  return false;
}

// ─── User normalization helper ────────────────────────────────────────────────
function normalizeUser(parsed) {
  if (!parsed || typeof parsed !== "object") {
    return {
      name: "", role: "Operator", department: "", email: "", phone: "", photo: null,
      sms_enabled: false,
      push_enabled: true, audio_enabled: true, banner_enabled: true, ticker_enabled: true,
      unit_preference: "cm",
      map_preference: "dark",
      initials: "?",
    };
  }
  const name = parsed.name || "";
  const initials =
    name.split(" ").filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase() ||
    "?";
  return {
    name,
    role:             parsed.role             || "Operator",
    department:       parsed.department       || "",
    email:            parsed.email            || "",
    phone:            parsed.phone            || "",
    photo:            parsed.photo            || null,
    sms_enabled:      parsed.sms_enabled      ?? false,
    push_enabled:     parsed.push_enabled     ?? true,
    audio_enabled:    parsed.audio_enabled    ?? true,
    banner_enabled:   parsed.banner_enabled   ?? true,
    ticker_enabled:   parsed.ticker_enabled   ?? true,
    unit_preference:  parsed.unit_preference  || "cm",
    map_preference:   parsed.map_preference   || "dark",
    initials,
  };
}

// ─── FEWS BASE DATA ───────────────────────────────────────────────────────────
const FEWS1_BASE = {
  id: 1, name: "FEWS 1", location: "Bridge of Progress",
  lat: 13.762466, lng: 121.068331,
  status: "safe", waterLevel: 0,
  description: "",
  installedDate: "—",
  hw_technician: "Engr. Andrew Van Ryan / Engr. Katrina Rivera",
  sw_technician: "Zhenrel Ocampo",
  isLive: true,
};

const STATUS_CONFIG = {
  base:     { color: "#e2e8f0", bg: "rgba(226,232,240,0.12)", label: "BASE"     },
  safe:     { color: "#fde047", bg: "rgba(253,224,71,0.12)",  label: "NORMAL"   },
  warning:  { color: "#f97316", bg: "rgba(249,115,22,0.12)", label: "WARNING"  },
  danger:   { color: "#ef4444", bg: "rgba(239,68,68,0.12)",  label: "CRITICAL" },
  NORMAL:   { color: "#fde047", bg: "rgba(253,224,71,0.12)",  label: "NORMAL"   },
  WARNING:  { color: "#f97316", bg: "rgba(249,115,22,0.12)", label: "WARNING"  },
  CRITICAL: { color: "#ef4444", bg: "rgba(239,68,68,0.12)",  label: "CRITICAL" },
};

const BASELINE_CM = 125;

function getBaselineCutoff(thresholds) {
  return Math.min(BASELINE_CM, thresholds.warning);
}

// Only downgrades a live, "safe" reading into "base" when it's below the
// baseline cutoff. Warning/danger/offline pass through unchanged.
function getDisplayStatus(status, waterLevel, isActuallyLive, thresholds) {
  if (!isActuallyLive) return status;
  if (status === "safe" && waterLevel < getBaselineCutoff(thresholds)) return "base";
  return status;
}

const CM_PER_UNIT = { cm: 1, m: 100, ft: 30.48, in: 2.54 };
const UNIT_DECIMALS = { cm: 0, m: 2, ft: 1, in: 1 };

function convertCm(cm, unit = "cm") {
  if (cm == null || Number.isNaN(cm)) return null;
  const factor = CM_PER_UNIT[unit] || 1;
  return cm / factor;
}

function formatWaterLevel(cm, unit = "cm") {
  const converted = convertCm(cm, unit);
  if (converted == null) return "—";
  const decimals = UNIT_DECIMALS[unit] ?? 0;
  return `${converted.toFixed(decimals)}${unit}`;
}

function fmtCoord(n) {
  return Number(n).toFixed(4);
}

function backendStatusToKey(status) {
  if (!status) return "safe";
  switch (status.toUpperCase()) {
    case "NORMAL":   return "safe";
    case "WARNING":  return "warning";
    case "CRITICAL": return "danger";
    default:         return "safe";
  }
}

const ALL_NAV_ITEMS = [
  { key: "Dashboard",   icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>, label: "Dashboard"    },
  { key: "Statistics",  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="21" x2="21" y2="21"/><rect x="5" y="12" width="4" height="9"/><rect x="15" y="4" width="4" height="17"/></svg>, label: "Statistics"    },  { key: "UnitControl", icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a10 10 0 1 0 10 10"/><polyline points="12 6 12 12 16 14"/><path d="M16 2l4 4-4 4"/></svg>, label: "Unit Control" },
  { key: "Logs",        icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>, label: "Logs"         },
  { key: "Settings",    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>, label: "Settings"     },
];

const PAGE_TITLES = {
  Dashboard:   { title: "Flood Monitoring Dashboard", sub: "Live overview" },
  Statistics:  { title: "Statistics",                 sub: "Historical trends and reports" },
  UnitControl: { title: "Unit Control",               sub: "Manage FEWS units" },
  Logs:        { title: "Logs",                       sub: "System activity log" },
  Settings:    { title: "Settings",                   sub: "System configuration" },
};

const MONTHS     = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAYS_SHORT = ["Su","Mo","Tu","We","Th","Fr","Sa"];

// ─── LOG HELPERS ──────────────────────────────────────────────────────────────
function _pad(n) { return String(n).padStart(2, "0"); }

function _fmtDate(d) {
  const mo = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${mo[d.getMonth()]} ${_pad(d.getDate())}, ${d.getFullYear()}`;
}

function _fmtTime(d) {
  let hours   = d.getHours();
  const mins  = _pad(d.getMinutes());
  const secs  = _pad(d.getSeconds());
  const ampm  = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${_pad(hours)}:${mins}:${secs} ${ampm}`;
}

function parseLog(row) {
  const raw = row.timestamp;
  const utcStr = typeof raw === "string"
    ? raw.replace(" ", "T").replace(/Z?$/, "Z")
    : raw;
  const utc = new Date(utcStr);
  const opts = { timeZone: "Asia/Manila", hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit" };
  const parts = new Intl.DateTimeFormat("en-PH", opts).formatToParts(utc);
  const get = (type) => parts.find(p => p.type === type)?.value ?? "00";
  const year = get("year"), month = get("month"), day = get("day");
  const hour = get("hour"), minute = get("minute"), second = get("second");
  const ph = new Date(year, parseInt(month) - 1, parseInt(day),
                      parseInt(hour), parseInt(minute), parseInt(second));
  return {
    id:      row.id,
    date:    _fmtDate(ph),
    time:    _fmtTime(ph),
    rawDate: utc,
    station: row.station,
    type:    row.type,
    msg:     row.message,
  };
}

const LOG_TYPE_CFG = {
  baseline:     { label: "BASELINE",     mobileLabel: "BASE",     color: "#e2e8f0", bg: "rgba(226,232,240,0.10)" },
  info:         { label: "NORMAL",       mobileLabel: "NORMAL",   color: "#fde047", bg: "rgba(253,224,71,0.10)" },
  warning:      { label: "WARNING",      mobileLabel: "WARNING",  color: "#f97316", bg: "rgba(249,115,22,0.12)" },
  danger:       { label: "CRITICAL",     mobileLabel: "CRITICAL", color: "#ef4444", bg: "rgba(239,68,68,0.12)"  },
  connectivity: { label: "CONNECTIVITY", mobileLabel: "CONN",     color: "#a78bfa", bg: "rgba(167,139,250,0.12)" },
  system:       { label: "ACTIVITY",     mobileLabel: "ACTIVITY", color: "#38bdf8", bg: "rgba(56,189,248,0.12)" },
};

// Some ACTIVITY-type events (auto-siren) are more urgent than a routine
// activity entry (login, threshold edit, etc). This layers a visual
// override on top of the base type config, without introducing a new type.
function getLogRowCfg(l) {
  const cfg = LOG_TYPE_CFG[l.type] || LOG_TYPE_CFG["system"];
  if (l.type === "system" && l.msg.includes("automatically activated due to sustained CRITICAL")) {
    return { ...cfg, color: "#ef4444", bg: "rgba(239,68,68,0.12)" };
  }
  return cfg;
}

const LOG_TYPES_BY_ROLE = {
  Admin:    ["baseline", "info", "warning", "danger", "connectivity", "system"],
  Operator: ["baseline", "info", "warning", "danger", "connectivity"],
};

// Only water-level severity types get a dedicated count box in the stat bar —
// Activity and Connectivity stay fully filterable/exportable, just not in this row.
const READING_TYPES = ["baseline", "info", "warning", "danger"];

const ROWS_PER_PAGE = 30;

// ─── PUSH TO DMS ──────────────────────────────────────────────────────────────
// First and last day of a calendar month, from "2026-09"
function monthRange(period) {
  const [y, m] = period.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` };
}

// Same numbers as summarize() inside StatisticsPage (a copy, so the page code stays untouched)
function summarizeStatsData(wl, sb, up) {
  if (!wl || !Array.isArray(sb) || !up) return null;
  const series = Array.isArray(wl.series) ? wl.series : [];
  const highs  = series.map(s => s.high).filter(v => v != null);
  const peak   = highs.length ? Math.max(...highs) : null;
  const avgs   = series.map(s => s.avg).filter(v => v != null);
  const avg    = avgs.length ? avgs.reduce((a, v) => a + v, 0) / avgs.length : null;
  return {
    avg:  avg  != null ? Math.round(avg * 10) / 10 : null,
    peak: peak != null ? Math.round(peak * 10) / 10 : null,
    weeksWithAlerts: sb.filter(w => w.warning_pct > 0 || w.critical_pct > 0).length,
    totalWeeks: sb.length,
    uptimePct: up.uptime_pct,
  };
}

function logsPdfBlob(rows, summary) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("PDF build timed out")), 60000);
    exportToPDF(rows, summary,
      (msg)  => { clearTimeout(t); reject(new Error(msg)); },
      (blob) => { clearTimeout(t); resolve(blob); });
  });
}

// Which log types go into each monthly report, and the note printed in the PDF header
const DMS_LOG_FILTER = {
  readings:     { types: READING_TYPES,    note: "Readings only (Base, Normal, Warning, Critical)" },
  connectivity: { types: ["connectivity"], note: "Connectivity events only" },
  activity:     { types: ["system"],       note: "Activity events only" },
};

// One month of one log category. null = no rows that month.
async function buildMonthlyLogsPdf(period, token, reportType = "readings") {
  const { from, to } = monthRange(period);
  const f = DMS_LOG_FILTER[reportType] || DMS_LOG_FILTER.readings;
  const params = new URLSearchParams({ date_from: from, date_to: to });
  const res = await authFetch(`${API_BASE}/logs/export?${params}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error("Could not load the logs.");
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("Could not load the logs.");
  const rows = data.map(parseLog).filter(r => f.types.includes(r.type));
  if (!rows.length) return null;
  return logsPdfBlob(rows, `${f.note}  ·  From: ${from}  ·  To: ${to}`);
}

// One month of statistics, compared with the 30-ish days before it (same rule as the page). null = no data.
async function buildMonthlyStatsPdf(period, token, ctx, showToast) {
  const range  = monthRange(period);
  // Compared with the whole previous calendar month (May 1-31 for June), not the same number of days
  const [py, pm] = period.split("-").map(Number);
  const prevPeriod = pm === 1 ? `${py - 1}-12` : `${py}-${String(pm - 1).padStart(2, "0")}`;
  const shadow = monthRange(prevPeriod);
  const headers = { Authorization: `Bearer ${token}` };
  const getJson = async (path, r) => {
    const res = await authFetch(`${API_BASE}${path}?date_from=${r.from}&date_to=${r.to}`, { headers });
    if (!res.ok) throw new Error("Could not load the statistics.");
    return res.json();
  };
  const [wl, sb, up, pWl, pSb, pUp] = await Promise.all([
    getJson("/stats/water-level", range),      getJson("/stats/status-breakdown", range),      getJson("/stats/uptime", range),
    getJson("/stats/water-level", shadow),     getJson("/stats/status-breakdown", shadow),     getJson("/stats/uptime", shadow),
  ]);
  if (!wl?.series?.length) return null;
  if (!Array.isArray(sb) || up?.uptime_pct == null) throw new Error("Could not load the statistics.");
  const blob = await exportStatsToPDF({
    range, shadow, unitPref: "cm",
    thresholds: ctx.thresholds, thresholdsLoaded: ctx.thresholdsLoaded,
    current: summarizeStatsData(wl, sb, up), previous: summarizeStatsData(pWl, pSb, pUp),
    waterLevel: wl, statusBreakdown: sb, uptime: up,
    manualFews: ctx.manualFews || [],
    asBlob: true,
  }, showToast);
  if (!blob) throw new Error("PDF build failed.");
  return blob;
}

const DMS_REPORT_LABEL = { statistics: "Statistics", readings: "Readings", connectivity: "Connectivity", activity: "Activity" };

// "2026-06" ... "2026-09" -> "Jun to Sep 2026" (one month -> "Jun 2026")
function fmtPeriodRange(periods) {
  const part = (p) => { const [y, m] = p.split("-").map(Number); return { y, m: MONTHS[m - 1].slice(0, 3) }; };
  const a = part(periods[0]);
  const b = part(periods[periods.length - 1]);
  if (periods.length === 1) return `${a.m} ${a.y}`;
  return a.y === b.y ? `${a.m} to ${b.m} ${b.y}` : `${a.m} ${a.y} to ${b.m} ${b.y}`;
}

// Sends every completed month that is not in the DMS yet. Months already sent are never touched.
async function pushReportsToDms(reportType, token, showToast, ctx = {}, quiet = false) {
  const headers = { Authorization: `Bearer ${token}` };
  const reportName = DMS_REPORT_LABEL[reportType] || "Report";
  // quiet = no toasts from here; Push all reads the result and shows one combined toast
  const result = { reportName, sent: 0, error: null, unauthorized: false };
  try {
    const st = await authFetch(`${API_BASE}/dms/status`, { headers });
    if (!st.ok) throw new Error("Could not check the DMS.");
    const status  = await st.json();
    const missing = status.missing?.[reportType] || [];
    if (!missing.length) {
      if (!quiet) showToast("Already up to date", false, { kind: "ok", detail: `${reportName} · no new months to send` });
      return result;
    }

    let empty = 0, already = 0;
    const sentPeriods = [];
    for (const period of missing) {
      const blob = reportType === "statistics"
        ? await buildMonthlyStatsPdf(period, token, ctx, showToast)
        : await buildMonthlyLogsPdf(period, token, reportType);
      if (!blob) { empty += 1; continue; }
      const form = new FormData();
      form.append("report_type", reportType);
      form.append("period", period);
      form.append("file", blob, `${period}.pdf`);
      const up = await authFetch(`${API_BASE}/dms/reports`, { method: "POST", headers, body: form }); // no Content-Type: the browser sets it
      if (!up.ok) {
        const d = await up.json().catch(() => ({}));
        throw new Error(d.detail || "Upload failed.");
      }
      const r = await up.json();
      if (r.skipped) already += 1; else { result.sent += 1; sentPeriods.push(period); }
    }
    if (quiet) return result;
    if (result.sent > 0) {
      showToast("Reports sent to the DMS", false, { kind: "sent", detail: `${reportName} · ${result.sent} month${result.sent === 1 ? "" : "s"} · ${fmtPeriodRange(sentPeriods)}` });
    } else {
      showToast("Already up to date", false, { kind: "ok", detail: `${reportName} · no new months to send` });
    }
  } catch (e) {
    if (e?.message === "Unauthorized") {
      result.unauthorized = true;
    } else {
      result.error = e?.message || "Try again.";
      if (!quiet) showToast("Push to DMS failed", false, { kind: "error", detail: result.error });
    }
  }
  return result;
}

// Upload arrow for the Push to DMS buttons (Logs and Statistics)
function PushIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <path d="M7.5 10V1M4 4.5L7.5 1L11 4.5M2 13h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function ExportMenu({ token, userRole, activeFilters, exporting, setExporting, showToast }) {
  const [open, setOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const pushRef = useRef();
  const ref = useRef();
  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Phone: the page scrolls under the menu, so close it on scroll like the other dropdowns
  useEffect(() => {
    if (!open) return;
    const handleScroll = () => { if (isMobileViewport()) setOpen(false); };
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [open]);

  const buildFilterSummary = () => {
    const parts = [];
    if (activeFilters.search)          parts.push(`Search: "${activeFilters.search}"`);
    if (activeFilters.station !== "All") parts.push(`Station: ${activeFilters.station}`);
    if (activeFilters.type    !== "All") parts.push(`Type: ${activeFilters.type}`);
    if (activeFilters.dateFrom)          parts.push(`From: ${activeFilters.dateFrom}`);
    if (activeFilters.dateTo)            parts.push(`To: ${activeFilters.dateTo}`);
    return parts.length ? parts.join("  ·  ") : "None";
  };

  const [pushing, setPushing] = useState(false);
  const isAdmin = userRole === "Admin";

  // Same close rules as the Export menu: click outside, or scroll on phones
  useEffect(() => {
    const handler = (e) => { if (pushRef.current && !pushRef.current.contains(e.target)) setPushOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);
  useEffect(() => {
    if (!pushOpen) return;
    const handleScroll = () => { if (isMobileViewport()) setPushOpen(false); };
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [pushOpen]);

  const pushItems = [
    { key: "all",          types: ["readings", "connectivity", "activity"], label: "Push all" },
    { key: "readings",     types: ["readings"],     label: "Readings" },
    { key: "connectivity", types: ["connectivity"], label: "Connectivity" },
    { key: "activity",     types: ["activity"],     label: "Activity" },
  ];

  const handlePush = async (types) => {
    setPushOpen(false);
    if (pushing) return;
    setPushing(true);
    try {
      if (types.length === 1) {
        await pushReportsToDms(types[0], token, showToast);
      } else {
        // Push all: run the reports one after another, then show ONE toast
        const results = [];
        for (const t of types) {
          const r = await pushReportsToDms(t, token, showToast, {}, true);
          if (r.unauthorized) return; // logged out, so no toast
          results.push(r);
        }
        const failed = results.filter(r => r.error);
        const sentRes = results.filter(r => r.sent > 0);
        if (failed.length) {
          const sentNote = sentRes.length ? ` · Sent: ${sentRes.map(r => `${r.reportName} ${r.sent}`).join(", ")}` : "";
          showToast("Push to DMS failed", false, { kind: "error", detail: `${failed.map(r => `${r.reportName}: ${r.error}`).join(" · ")}${sentNote}` });
        } else if (sentRes.length) {
          showToast("Reports sent to the DMS", false, { kind: "sent", detail: `Months sent: ${sentRes.map(r => `${r.reportName} ${r.sent}`).join(" · ")}` });
        } else {
          showToast("Already up to date", false, { kind: "ok", detail: `${results.map(r => r.reportName).join(", ")} · no new months to send` });
        }
      }
    } finally { setPushing(false); }
  };

  const handleExport = async (format) => {
    setOpen(false);
    setExporting(format);
    try {
      const params = new URLSearchParams();
      if (activeFilters.search)            params.set("search",    activeFilters.search);
      if (activeFilters.station !== "All") params.set("station",   activeFilters.station);
      if (activeFilters.type    !== "All") params.set("type",      activeFilters.type);
      if (activeFilters.dateFrom)          params.set("date_from", activeFilters.dateFrom);
      if (activeFilters.dateTo)            params.set("date_to",   activeFilters.dateTo);

      const res  = await authFetch(`${API_BASE}/logs/export?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!Array.isArray(data)) return;
      const rows = data.map(parseLog);
      const summary = buildFilterSummary();
      if (format === "xlsx") exportToXLSX(rows, summary, showToast);
      else                   exportToPDF(rows, summary, showToast);
    } catch (e) {
      console.error("Export failed", e);
    } finally {
      setTimeout(() => setExporting(null), 1200);
    }
  };

  return (
    <>
    {isAdmin && (
    <div className="export-menu-wrap" ref={pushRef} style={{ alignSelf: "flex-end" }}>
      <button type="button" className="stats-export-btn dms-push-btn" onClick={() => setPushOpen(o => !o)}
        disabled={pushing || !!exporting} title="Push to DMS" aria-label="Push to DMS">
        {pushing
          ? <span className="btn-spinner" style={{ borderColor: "rgba(56,189,248,0.3)", borderTopColor: "#38bdf8" }} />
          : <PushIcon />}
        <span className="stats-export-label">Push to DMS</span>
        <svg className="export-chevron stats-export-label" width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {pushOpen && (
        <div className="export-menu-dropdown dms-push-dropdown">
          {pushItems.map(({ key, types, label }) => (
            <button key={key} className="export-menu-item" onClick={() => handlePush(types)}>
              <span className="export-menu-item-label">{label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
    )}
    <div className="export-menu-wrap" ref={ref} style={{ alignSelf: "flex-end" }}>
      <button type="button" className="stats-export-btn" onClick={() => setOpen(o => !o)}
        disabled={!!exporting || pushing} title="Export" aria-label="Export">
        {exporting ? <span className="btn-spinner" style={{ borderColor: "rgba(56,189,248,0.3)", borderTopColor: "#38bdf8" }} /> : (
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
            <path d="M7.5 1v9M4 7l3.5 3.5L11 7M2 13h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        )}
        <span className="stats-export-label">Export</span>
        <svg className="export-chevron stats-export-label" width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && (
        <div className="export-menu-dropdown">
          {[{ fmt:"xlsx", label:"Excel (.xlsx)" }, { fmt:"pdf", label:"PDF (.pdf)" }]
            .map(({ fmt, label }) => (
              <button key={fmt} className="export-menu-item" onClick={() => handleExport(fmt)}>
                <span className="export-menu-item-label">{label}</span>
              </button>
          ))}
        </div>
      )}
    </div>
    </>
  );
}

// ─── STATISTICS PAGE ──────────────────────────────────────────────────────────
// YYYY-MM-DD in the browser's local time (toISOString converts to UTC,
// which shifts dates back a day in the Philippines)
function toLocalIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getPresetRange(preset) {
  const to = new Date();
  const from = new Date();
  if (preset === "30d") from.setDate(from.getDate() - 30);
  else if (preset === "90d") from.setDate(from.getDate() - 90);
  else if (preset === "12m") from.setFullYear(from.getFullYear() - 1);
  return { from: toLocalIso(from), to: toLocalIso(to) };
}

function getShadowRange(from, to) {
  const fromD = new Date(from + "T00:00:00");
  const toD   = new Date(to + "T00:00:00");
  const days  = Math.round((toD - fromD) / 86400000);
  // Exactly one full calendar month (e.g. Sep 1 - Sep 30): compare with the whole previous calendar month
  const isFullMonth = fromD.getDate() === 1
    && toD.getMonth() === fromD.getMonth()
    && toD.getFullYear() === fromD.getFullYear()
    && new Date(toD.getFullYear(), toD.getMonth() + 1, 0).getDate() === toD.getDate();
  if (isFullMonth) {
    const prevFrom = new Date(fromD.getFullYear(), fromD.getMonth() - 1, 1);
    const prevTo   = new Date(fromD.getFullYear(), fromD.getMonth(), 0);
    return { from: toLocalIso(prevFrom), to: toLocalIso(prevTo) };
  }
  const shadowTo = new Date(fromD);
  shadowTo.setDate(shadowTo.getDate() - 1);
  const shadowFrom = new Date(shadowTo);
  shadowFrom.setDate(shadowFrom.getDate() - days);
  return { from: toLocalIso(shadowFrom), to: toLocalIso(shadowTo) };
}

function DeltaBadge({ current, previous, mode = "neutral", pointsMode = false, precision = 1 }) {
  if (current == null) return null;
  if (previous == null) return <div className="stats-delta stats-delta-flat">No prior-period data</div>;

  // No baseline to divide by — can't express a percentage, but we can
  // still say something instead of rendering nothing.
  if (previous === 0) {
    if (current === 0) return <div className="stats-delta stats-delta-flat">No change vs prior period</div>;
    const isUp = current > 0;
    const arrow = isUp ? "▲" : "▼";
    const amount = Number.isInteger(current) ? Math.abs(current) : Math.abs(current).toFixed(precision);
    const label = `${arrow} ${amount}${pointsMode ? " pts" : ""} more than prior period`;
    let cls = "stats-delta-neutral";
    if (mode === "goodUp")   cls = isUp ? "stats-delta-good" : "stats-delta-bad";
    if (mode === "goodDown") cls = isUp ? "stats-delta-bad"  : "stats-delta-good";
    return <div className={`stats-delta ${cls}`}>{label}</div>;
  }

  const diff = pointsMode ? (current - previous) : ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(diff) < 0.05) return <div className="stats-delta stats-delta-flat">No change vs prior period</div>;
  const isUp = diff > 0;
  const arrow = isUp ? "▲" : "▼";
  const label = `${arrow} ${Math.abs(diff).toFixed(precision)}${pointsMode ? " pts" : "%"} vs prior period`;
  let cls = "stats-delta-neutral";
  if (mode === "goodUp")   cls = isUp ? "stats-delta-good" : "stats-delta-bad";
  if (mode === "goodDown") cls = isUp ? "stats-delta-bad"  : "stats-delta-good";
  return <div className={`stats-delta ${cls}`}>{label}</div>;
}

function fmtBucketLabel(iso, bucket) {
  const d = new Date(iso + "T00:00:00");
  if (bucket === "month") return d.toLocaleDateString("en-PH", { month: "short", year: "2-digit" });
  return d.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

function fmtIncidentStart(iso) {
  const d = new Date(iso.replace(" ", "T").replace(/Z?$/, "Z"));
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(d);
}

function fmtDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

function buildTrendChartData(waterLevel) {
  const labels = waterLevel.series.map(s => fmtBucketLabel(s.bucket_start, waterLevel.bucket));
  return {
    labels,
    datasets: [
      { label: "High",    data: waterLevel.series.map(s => s.high), borderColor: "#a78bfa", backgroundColor: "transparent", tension: 0.2, pointRadius: 2, borderWidth: 2 },
      { label: "Average", data: waterLevel.series.map(s => s.avg),  borderColor: "#2dd4bf", backgroundColor: "transparent", tension: 0.2, pointRadius: 2, borderWidth: 2 },
      { label: "Low",     data: waterLevel.series.map(s => s.low),  borderColor: "#94a3b8", backgroundColor: "transparent", tension: 0.2, pointRadius: 2, borderWidth: 2 },
    ],
  };
}

function TrendChart({ waterLevel, unitPref, thresholds, thresholdsLoaded }) {
  const chartRef = useRef(null);
  const wrapRef  = useRef(null);
  const options  = useMemo(
    () => buildTrendChartOptions(waterLevel, unitPref, thresholds, thresholdsLoaded),
    [waterLevel, unitPref, thresholds.warning, thresholds.danger, thresholdsLoaded]
  );

  // Data changed (new bucket, new range) — the chart instance is reused
  // now (no more `key` remount below), so just re-layout it once the new
  // data has painted.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (chartRef.current) chartRef.current.resize();
    });
    return () => cancelAnimationFrame(raf);
  }, [waterLevel.bucket, waterLevel.series.length]);

  // Container's actual box size changed (zoom, window resize, sidebar
  // toggle) — independent of the data-driven resize above.
  useEffect(() => {
    if (!wrapRef.current) return;
    const observer = new ResizeObserver(() => {
      if (chartRef.current) chartRef.current.resize();
    });
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={wrapRef} style={{ width: "100%", height: "100%" }}>
      <Line
        ref={chartRef}
        data={buildTrendChartData(waterLevel)}
        options={options}
      />
    </div>
  );
}

const TREND_STEP_CM = { cm: 50, m: 50, ft: 30.48, in: 25.4 };

function buildTrendChartOptions(waterLevel, unitPref, thresholds, thresholdsLoaded) {
  const warn   = thresholds.warning;
  const danger = thresholds.danger;
  const highs  = waterLevel.series.map(s => s.high).filter(v => v != null);
  const dataMax = highs.length ? Math.max(...highs) : 0;

  // Warning line is always shown. Critical only once the data has reached Warning.
  const showCritical = dataMax >= warn;
  const rawTop = !thresholdsLoaded
    ? Math.max(100, dataMax * 1.1)
    : showCritical
      ? Math.max(danger * 1.1, dataMax * 1.1)
      : Math.max(warn * 1.15, dataMax * 1.1);
  const yMax = Math.ceil(rawTop / 50) * 50;
  const fmt  = (v) => formatWaterLevel(v, unitPref);

  const lineLabel = (text, color) => ({
    display: true, content: text, position: "start",
    backgroundColor: "rgba(23,23,26,0.85)", color,
    font: { size: 11, weight: "600" }, padding: 4,
  });

  const annotations = {
    lineWarning: {
      type: "line", yMin: warn, yMax: warn,
      borderColor: "rgba(249,115,22,0.80)", borderWidth: 2, borderDash: [4, 4],
      label: lineLabel(`Warning ${fmt(warn)}`, "#f97316"),
    },
  };
  if (showCritical) {
    annotations.lineCritical = {
      type: "line", yMin: danger, yMax: danger,
      borderColor: "rgba(239,68,68,0.80)", borderWidth: 2, borderDash: [4, 4],
      label: lineLabel(`Critical ${fmt(danger)}`, "#ef4444"),
    };
  }

  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      annotation: { annotations: thresholdsLoaded ? annotations : {} },
      tooltip: {
        backgroundColor: "#202024", titleColor: "#fff", bodyColor: "#9aa0a8",
        borderColor: "rgba(255,255,255,0.12)", borderWidth: 1,
        callbacks: {
          label: (ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y == null ? "—" : fmt(ctx.parsed.y)}`,
        },
      },
    },
    scales: {
      y: {
        min: 0, max: yMax,
        grid: { color: "rgba(255,255,255,0.05)" },
        ticks: {
          color: "#7e92b4", font: { size: 11 },
          stepSize: TREND_STEP_CM[unitPref] || 50,
          callback: (v) => fmt(v),
        },
      },
      x: {
        grid: { color: "rgba(255,255,255,0.04)" },
        ticks: { color: "#64748b", font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 },
      },
    },
  };
}

const BREAKDOWN_SEGS = [
  { key: "base_pct",     label: "Base",     color: "#e2e8f0" },
  { key: "normal_pct",   label: "Normal",   color: "#fde047" },
  { key: "warning_pct",  label: "Warning",  color: "#f97316" },
  { key: "critical_pct", label: "Critical", color: "#ef4444" },
];

function StatisticsPage({ userRole, token, manualFews, unitPref, thresholds, thresholdsLoaded, showToast }) {
  const [preset, setPreset]         = useState("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo]     = useState("");
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState(false);
  const [refreshTick, setRefreshTick] = useState(0); // bumped by pull to refresh
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const handlePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    try { await pushReportsToDms("statistics", token, showToast, { thresholds, thresholdsLoaded, manualFews }); }
    finally { setPushBusy(false); }
  };

  const [waterLevel, setWaterLevel]           = useState(null);
  const [statusBreakdown, setStatusBreakdown] = useState(null);
  const [uptime, setUptime]                   = useState(null);
  const [prevWaterLevel, setPrevWaterLevel]           = useState(null);
  const [prevStatusBreakdown, setPrevStatusBreakdown] = useState(null);
  const [prevUptime, setPrevUptime]                   = useState(null);

  const range = preset === "custom" ? { from: customFrom, to: customTo } : getPresetRange(preset);
  const hasValidRange = !!(range.from && range.to);
  const shadow = hasValidRange ? getShadowRange(range.from, range.to) : null;

  useEffect(() => {
    if (!hasValidRange || !token) return;
    let cancelled = false;
    setLoading(true);
    setError(false);

    const qs  = `?date_from=${range.from}&date_to=${range.to}`;
    const qsP = `?date_from=${shadow.from}&date_to=${shadow.to}`;
    const headers = { Authorization: `Bearer ${token}` };

    const fetchJson = (url) => authFetch(url, { headers }).then(r => {
      if (!r.ok) throw new Error(`${url} → ${r.status}`);
      return r.json();
    });

    Promise.all([
      fetchJson(`${API_BASE}/stats/water-level${qs}`),
      fetchJson(`${API_BASE}/stats/status-breakdown${qs}`),
      fetchJson(`${API_BASE}/stats/uptime${qs}`),
      fetchJson(`${API_BASE}/stats/water-level${qsP}`),
      fetchJson(`${API_BASE}/stats/status-breakdown${qsP}`),
      fetchJson(`${API_BASE}/stats/uptime${qsP}`),
    ]).then(([wl, sb, up, pWl, pSb, pUp]) => {
      if (cancelled) return;
      const shapeOk = wl?.series && Array.isArray(sb) && up?.uptime_pct != null
                   && pWl?.series && Array.isArray(pSb) && pUp?.uptime_pct != null;
      if (!shapeOk) { setError(true); return; }
      setWaterLevel(wl); setStatusBreakdown(sb); setUptime(up);
      setPrevWaterLevel(pWl); setPrevStatusBreakdown(pSb); setPrevUptime(pUp);
    }).catch((e) => {
      if (e?.message !== "Unauthorized" && !cancelled) { console.error("[Statistics]", e); setError(true); }
    }).finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [range.from, range.to, token, refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pull to refresh: refetch the current range (old numbers stay on screen, dimmed, until the new ones arrive)
  useEffect(() => {
    const onPull = () => setRefreshTick(t => t + 1);
    window.addEventListener("fews:refresh", onPull);
    return () => window.removeEventListener("fews:refresh", onPull);
  }, []);

  const summarize = (wl, sb, up) => {
    if (!wl || !Array.isArray(sb) || !up) return null;
    const series = Array.isArray(wl.series) ? wl.series : [];
    const highs  = series.map(s => s.high).filter(v => v != null);
    const peak   = highs.length ? Math.max(...highs) : null;
    const avgs   = series.map(s => s.avg).filter(v => v != null);
    const avg    = avgs.length ? avgs.reduce((a, v) => a + v, 0) / avgs.length : null;
    const weeksWithAlerts = sb.filter(w => w.warning_pct > 0 || w.critical_pct > 0).length;
    return {
      avg:  avg  != null ? Math.round(avg * 10) / 10 : null,
      peak: peak != null ? Math.round(peak * 10) / 10 : null,
      weeksWithAlerts,
      totalWeeks: sb.length,
      uptimePct: up.uptime_pct,
    };
  };

  const current  = summarize(waterLevel, statusBreakdown, uptime);
  const previous = summarize(prevWaterLevel, prevStatusBreakdown, prevUptime);

  // Export is only available once the numbers for the chosen range are loaded
  const canExport = !!(hasValidRange && shadow && current && previous && waterLevel && statusBreakdown && uptime && !loading && !error);
  const handleExportPdf = async () => {
    if (!canExport || pdfBusy) return;
    setPdfBusy(true);
    try {
      await exportStatsToPDF(
        { range, shadow, unitPref, thresholds, thresholdsLoaded, current, previous, waterLevel, statusBreakdown, uptime, manualFews },
        showToast
      );
    } finally {
      setPdfBusy(false);
    }
  };

  // Same status logic as the Dashboard chart dots
  const peakColor = (current?.peak == null || !thresholdsLoaded) ? undefined
    : current.peak > thresholds.danger  ? "#ef4444"
    : current.peak > thresholds.warning ? "#f97316"
    : current.peak < getBaselineCutoff(thresholds) ? "#e2e8f0"
    : "#fde047";

  return (
    <div className={`page-body ${loading && waterLevel ? "stats-updating" : ""}`}>
      <div className="page-card stats-controls-card">
        <div className="stats-date-controls">
          {[
            { key: "30d", label: "Last 30 days",   short: "Last 30 d." },
            { key: "90d", label: "Last 90 days",   short: "Last 90 d." },
            { key: "12m", label: "Last 12 months", short: "Last 12 mo." },
          ].map(p => (
            <button key={p.key} className={`stats-preset-btn ${preset === p.key ? "stats-preset-active" : ""}`} onClick={() => { setPreset(p.key); setCustomFrom(""); setCustomTo(""); }}>
              <span className="wl-full">{p.label}</span>
              <span className="wl-abbr">{p.short}</span>
            </button>
          ))}
          <DateRangeFilter
            from={customFrom}
            to={customTo}
            emptyLabel="Custom range"
            onChange={(v) => { setCustomFrom(v.from); setCustomTo(v.to); setPreset("custom"); }}
          />
          {userRole === "Admin" && (
          <button type="button" className="stats-export-btn stats-push-btn" onClick={handlePush}
            disabled={!thresholdsLoaded || pushBusy || pdfBusy} title="Push to DMS" aria-label="Push to DMS">
            {pushBusy
              ? <span className="btn-spinner" style={{ borderColor: "rgba(56,189,248,0.3)", borderTopColor: "#38bdf8" }} />
              : <PushIcon />}
            <span className="stats-export-label">Push to DMS</span>
          </button>
          )}
          <button type="button" className="stats-export-btn" onClick={handleExportPdf}
            disabled={!canExport || pdfBusy || pushBusy} title="Export to PDF" aria-label="Export to PDF">
            {pdfBusy
              ? <span className="btn-spinner" style={{ borderColor: "rgba(56,189,248,0.3)", borderTopColor: "#38bdf8" }} />
              : (
                <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                  <path d="M7.5 1v9M4 7l3.5 3.5L11 7M2 13h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              )}
            <span className="stats-export-label">Export to PDF</span>
          </button>
        </div>
        {hasValidRange && shadow && (
          <div className="stats-compare-note">
            <span className="wl-full">Showing {fmtBucketLabel(range.from, "day")} – {fmtBucketLabel(range.to, "day")} · Compared with {fmtBucketLabel(shadow.from, "day")} – {fmtBucketLabel(shadow.to, "day")}</span>
            <span className="wl-abbr">{fmtBucketLabel(range.from, "day")} – {fmtBucketLabel(range.to, "day")} vs {fmtBucketLabel(shadow.from, "day")} – {fmtBucketLabel(shadow.to, "day")}</span>
            {loading && waterLevel ? " · Updating…" : ""}
          </div>
        )}
      </div>

      {preset === "custom" && !hasValidRange ? (
        <div className="page-card"><div className="page-card-sub" style={{ marginBottom: 0 }}>Pick a custom date range to view statistics.</div></div>
      ) : loading && !waterLevel ? (
        <div className="page-card"><div className="page-card-sub" style={{ marginBottom: 0 }}>Loading statistics…</div></div>
      ) : error ? (
        <div className="page-card"><div className="settings-error">⚠️ Failed to load statistics — check your connection and try refreshing.</div></div>
      ) : (
        <>
          <div className="stats-summary-grid">
            <div className="stats-card">
              <div className="stats-card-label">Average Water Level</div>
              <div className="stats-card-value">{current?.avg != null ? formatWaterLevel(current.avg, unitPref) : "—"}</div>
              <DeltaBadge current={current?.avg} previous={previous?.avg} mode="neutral" />
            </div>
            <div className="stats-card">
              <div className="stats-card-label">Peak Reading</div>
              <div className="stats-card-value" style={{ color: peakColor }}>{current?.peak != null ? formatWaterLevel(current.peak, unitPref) : "—"}</div>
              <DeltaBadge current={current?.peak} previous={previous?.peak} mode="neutral" />
            </div>
            <div className="stats-card">
              <div className="stats-card-label">Weeks With Alerts</div>
              <div className="stats-card-value">{current ? `${current.weeksWithAlerts} of ${current.totalWeeks}` : "—"}</div>
              <DeltaBadge current={current?.weeksWithAlerts} previous={previous?.weeksWithAlerts} mode="goodDown" />
            </div>
            <div className="stats-card">
              <div className="stats-card-label">FEWS 1 Uptime</div>
              <div className="stats-card-value">{current?.uptimePct != null ? `${current.uptimePct}%` : "—"}</div>
              <DeltaBadge current={current?.uptimePct} previous={previous?.uptimePct} mode="goodUp" pointsMode precision={2} />
            </div>
          </div>

          <div className="page-card stats-chart-card">
            <div className="card-header stats-header-grid">
              <h2>Water Level Trend</h2>
              <div className="wl-legend-row">
                <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#a78bfa" }} />High</span>
                <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#2dd4bf" }} />Average</span>
                <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#94a3b8" }} />Low</span>
              </div>
              <span className="card-tag">By {waterLevel?.bucket || "—"}</span>
            </div>
            {waterLevel?.series?.length ? (
              <div className="stats-chart-wrap">
                <TrendChart waterLevel={waterLevel} unitPref={unitPref} thresholds={thresholds} thresholdsLoaded={thresholdsLoaded} />
              </div>
            ) : (
              <div className="stats-chart-empty">No water level data for this range.</div>
            )}
          </div>

          <div className="stats-grid-pair">
            <div className="page-card stats-breakdown-card">
              <div className="card-header stats-header-grid">
                <h2>Status Breakdown by Week</h2>
                <div className="wl-legend-row">
                  <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#e2e8f0" }} />Base</span>
                  <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#fde047" }} />Normal</span>
                  <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#f97316" }} />Warning</span>
                  <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#ef4444" }} />Critical</span>
                </div>
              </div>
              {statusBreakdown?.length ? (
                <div className="stats-breakdown-list">
                  {statusBreakdown.map(w => {
                    const top = BREAKDOWN_SEGS.reduce((best, s) => (w[s.key] > w[best.key] ? s : best), BREAKDOWN_SEGS[0]);
                    return (
                      <div key={w.week_start} className="stats-breakdown-row">
                        <span className="stats-breakdown-week">{fmtBucketLabel(w.week_start < range.from ? range.from : w.week_start, "week")}</span>
                        <div className="stats-breakdown-bar">
                          {BREAKDOWN_SEGS.map(s => w[s.key] > 0 && (
                            <div key={s.key} className="stats-breakdown-seg"
                              style={{ width: `${w[s.key]}%`, background: s.color }}
                              title={`${s.label}: ${w[s.key]}%`}>
                              {w[s.key] >= 12 ? `${Math.round(w[s.key])}%` : ""}
                            </div>
                          ))}
                        </div>
                        <span className="stats-breakdown-count">
                          <strong style={{ color: top.color }}>{Math.round(w[top.key])}% {top.label}</strong>
                          <span>{w.total_readings} readings</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="stats-chart-empty">No status data for this range.</div>
              )}
            </div>

            <div className="page-card stats-donut-card">
              <div className="card-header stats-header-grid">
                <h2>Manual Station Health</h2>
                <span className="card-tag">{manualFews.length} stations</span>
              </div>
              {manualFews.length ? (() => {
                const serviceable = manualFews.filter(m => m.status === "serviceable").length;
                const total = manualFews.length;
                const pct = total ? Math.round((serviceable / total) * 100) : 0;
                const circumference = 2 * Math.PI * 40;
                const dashLength = (pct / 100) * circumference;
                return (
                  <div className="stats-donut-row">
                    <svg viewBox="0 0 100 100" className="stats-donut-svg"
                      style={{ "--donut-size": `${Math.round(Math.min(240, Math.max(120, 120 + ((statusBreakdown?.length || 0) - 5) * 14)))}px` }}>
                      <circle cx="50" cy="50" r="40" fill="none" stroke="#64748b" strokeWidth="14" />
                      <circle
                        cx="50" cy="50" r="40" fill="none" stroke="#38bdf8" strokeWidth="14"
                        strokeDasharray={`${dashLength} ${circumference}`}
                        strokeLinecap="round"
                        transform="rotate(-90 50 50)"
                      />
                      <text x="50" y="46" textAnchor="middle" className="stats-donut-pct">{pct}%</text>
                      <text x="50" y="62" textAnchor="middle" className="stats-donut-sub">serviceable</text>
                    </svg>
                    <div className="stats-donut-legend">
                      <div className="stats-donut-legend-row">
                        <span className="stats-donut-dot" style={{ background: "#38bdf8" }} />
                        Serviceable <strong>{serviceable}</strong>
                      </div>
                      <div className="stats-donut-legend-row">
                        <span className="stats-donut-dot" style={{ background: "#64748b" }} />
                        Unserviceable <strong>{total - serviceable}</strong>
                      </div>
                    </div>
                  </div>
                );
              })() : (
                <div className="stats-chart-empty">No manual station data available.</div>
              )}
            </div>
          </div>

          <div className="page-card">
            <div className="card-header stats-header-grid">
              <h2>Offline Incidents</h2>
              <span className="card-tag">FEWS 1 · gaps ≥ 5 min</span>
            </div>
            {uptime?.worst_incidents?.length ? (
              <div className="stats-incidents-list">
                {uptime.worst_incidents.map((inc, i) => (
                  <div key={i} className={`stats-incident-row ${inc.ongoing ? "stats-incident-ongoing" : ""}`}>
                    <span className="stats-incident-start">{fmtIncidentStart(inc.start_ts)}</span>
                    <span className="stats-incident-duration">{fmtDuration(inc.duration_sec)}</span>
                    {inc.ongoing && <span className="stats-incident-badge">ONGOING</span>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="stats-chart-empty">No offline incidents of 5+ minutes in this range.</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function LogsPage({ token, userRole, showToast }) {
  const allowedTypes = LOG_TYPES_BY_ROLE[userRole] || LOG_TYPES_BY_ROLE["Operator"];

  const [rows,       setRows]       = useState([]);
  const [counts,     setCounts]     = useState({ info:0, warning:0, danger:0, system:0, total:0 });
  const [loading,    setLoading]    = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [page,       setPage]       = useState(1);
  const [exporting,  setExporting]  = useState(null);

  const [search,          setSearch]          = useState("");
  const [filterStation,   setFilterStation]   = useState("All");
  const [filterType,      setFilterType]      = useState("All");
  const [filterDateRange, setFilterDateRange] = useState({ from: "", to: "" });
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Debounce search 400ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(t);
  }, [search]);

  // Reset to page 1 whenever filters change
  useEffect(() => { setPage(1); }, [debouncedSearch, filterStation, filterType, filterDateRange]);

  const fetchLogs = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({
        limit:  ROWS_PER_PAGE,
        offset: (page - 1) * ROWS_PER_PAGE,
      });
      if (debouncedSearch)            params.set("search",    debouncedSearch);
      if (filterStation !== "All")    params.set("station",   filterStation);
      if (filterType    !== "All")    params.set("type",      filterType);
      if (filterDateRange.from)       params.set("date_from", filterDateRange.from);
      if (filterDateRange.to)         params.set("date_to",   filterDateRange.to);

      const res  = await authFetch(`${API_BASE}/logs?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data?.rows) {
        // Filter rows to only allowed types for this role
        const parsed = data.rows
          .map(parseLog)
          .filter(l => allowedTypes.includes(l.type));
        setRows(parsed);
        // Filter counts to only allowed types
        const filteredCounts = { ...data.counts };
        let total = 0;
        allowedTypes.forEach(t => { total += filteredCounts[t] || 0; });
        filteredCounts.total = total;
        setCounts(filteredCounts);
        setFetchError(false);
      }
    } catch (e) {
      if (e?.message !== "Unauthorized") setFetchError(true);
    } finally {
      setLoading(false);
    }
  }, [token, page, debouncedSearch, filterStation, filterType, filterDateRange, userRole]);

  // Initial + filter/page change fetch
  useEffect(() => { fetchLogs(); }, [fetchLogs]);

  // Auto-refresh every 30s (silent — no loading spinner)
  useEffect(() => {
    const id = setInterval(() => fetchLogs(true), 30000);
    return () => clearInterval(id);
  }, [fetchLogs]);

  // Pull to refresh: refetch the current page and counts (same filters and page number)
  useEffect(() => {
    const onPull = () => fetchLogs(true);
    window.addEventListener("fews:refresh", onPull);
    return () => window.removeEventListener("fews:refresh", onPull);
  }, [fetchLogs]);

  const totalPages = Math.max(1, Math.ceil(counts.total / ROWS_PER_PAGE));
  const safePage   = Math.min(page, totalPages);

  const stationOptions = [
    { value: "All",         label: "All Stations" },
    { value: "System",      label: "SYSTEM"       },
    { value: "FEWS 1",      label: "FEWS 1"       },
    { value: "Manual FEWS", label: "MANUAL FEWS"  },
  ];

  const typeOptions = [
    { value: "All", label: "All Types" },
    ...allowedTypes.map(t => ({ value: t, label: LOG_TYPE_CFG[t]?.label || t })),
  ];

  const hasFilters = debouncedSearch || filterStation !== "All" || filterType !== "All" || filterDateRange.from || filterDateRange.to;

  // Quick date presets (days = how many days back from today; "Last 7 days" includes today)
  const datePresets = [
    { key: "today", label: "Today",        days: 0  },
    { key: "7d",    label: "Last 7 days",  days: 6  },
    { key: "30d",   label: "Last 30 days", days: 29 },
  ];
  const presetRange = (days) => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - days);
    return { from: toLocalIso(from), to: toLocalIso(to) };
  };

  const activeFilters = {
    search:    debouncedSearch,
    station:   filterStation,
    type:      filterType,
    dateFrom:  filterDateRange.from,
    dateTo:    filterDateRange.to,
  };

  return (
    <div className="page-body logs-page-body">
      <div className="page-card" style={{ gap: 12 }}>
        <div className="logs-filters-row">
          <div className="logs-search-wrap">
            <span className="logs-search-icon">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
            </span>
            <input
              className="logs-search-input"
              placeholder="Search logs…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button className="logs-search-clear" onClick={() => setSearch("")}>✕</button>
            )}
          </div>
          {datePresets.map(p => {
            const r = presetRange(p.days);
            const active = filterDateRange.from === r.from && filterDateRange.to === r.to;
            return (
              <button key={p.key} type="button"
                className={`stats-preset-btn ${active ? "stats-preset-active" : ""}`}
                onClick={() => setFilterDateRange(active ? { from: "", to: "" } : r)}>
                {p.label}
              </button>
            );
          })}
          <FilterDropdown label="All Stations" options={stationOptions} value={filterStation} onChange={v => setFilterStation(v)} />
          <FilterDropdown label="All Types"    options={typeOptions}    value={filterType}    onChange={v => setFilterType(v)}    />
          <DateRangeFilter
            from={filterDateRange.from}
            to={filterDateRange.to}
            onChange={v => setFilterDateRange(v)}
          />
          {hasFilters && (
            <button className="logs-reset-icon-btn" onClick={() => {
              setSearch("");
              setFilterStation("All");
              setFilterType("All");
              setFilterDateRange({ from: "", to: "" });
            }} title="Reset">↺</button>
          )}
          <ExportMenu
            token={token}
            userRole={userRole}
            activeFilters={activeFilters}
            exporting={exporting}
            setExporting={setExporting}
            showToast={showToast}
          />
        </div>
        <div className="logs-stat-bar">
          {allowedTypes.filter(t => READING_TYPES.includes(t)).map(t => {
            const cfg = LOG_TYPE_CFG[t];
            return (
              <div key={t} className="logs-stat-item">
                <span className="logs-stat-count" style={{ color: (counts[t] ?? 0) > 0 ? cfg.color : "var(--text-3)" }}>{counts[t] ?? 0}</span>
                <span className="logs-stat-label">
                  <span className="stat-label-full">{cfg.label}</span>
                  <span className="stat-label-abbr">{cfg.mobileLabel}</span>
                </span>
              </div>
            );
          })}
          <div className="logs-stat-divider" />
          <div className="logs-stat-item logs-stat-total">
            <span className="logs-stat-count">{counts.total}</span>
            <span className="logs-stat-label">TOTAL</span>
          </div>
        </div>
      </div>

      <div className="page-card logs-table-card" style={{ gap:0, padding:0, overflow:"hidden", flex:1, minHeight:0 }}>
        <div className="logs-table-head">
          <span className="logs-col-date">Date &amp; Time</span>
          <span className="logs-col-station">Station</span>
          <span className="logs-col-type">Type</span>
          <span className="logs-col-msg">Message</span>
        </div>
        <div className="logs-table-body">
          {loading ? (
            <div className="logs-empty">
              <div style={{ fontSize:24, marginBottom:8 }}>⏳</div>
              <div style={{ color:"var(--text-2)", fontWeight:600 }}>Loading logs…</div>
            </div>
          ) : fetchError ? (
            <div className="logs-empty">
              <div style={{ fontSize:28, marginBottom:8 }}>⚠️</div>
              <div style={{ color:"var(--red)", fontWeight:600 }}>Failed to load logs</div>
              <div style={{ color:"var(--text-3)", fontSize:11, marginTop:4 }}>Check your connection and try refreshing</div>
            </div>
          ) : rows.length === 0 ? (
            <div className="logs-empty">
              <div style={{ fontSize:28, marginBottom:8 }}>🔍</div>
              <div style={{ color:"var(--text-2)", fontWeight:600 }}>No logs match your filters</div>
            </div>
          ) : rows.map((l, i) => {
            const cfg = getLogRowCfg(l);
            const isFlaggedActivity = l.type === "system" && cfg.color === "#ef4444";
            return (
              <div key={l.id} className={`logs-row ${i % 2 === 1 ? "logs-row-alt" : ""}`}>
                <span className="logs-col-date">
                  <span className="logs-date-day">{l.date}</span>
                  <span className="logs-date-time">{l.time}</span>
                </span>
                <span className="logs-col-station">
                  <span className="logs-station-tag">{l.station.toUpperCase()}</span>
                </span>
                <span className="logs-col-type">
                  <span className="logs-type-badge" style={{ color:cfg.color, background:cfg.bg, border:`1px solid ${cfg.color}30` }}>
                    <span className="type-badge-full">{cfg.label}</span>
                    <span className="type-badge-abbr">{cfg.mobileLabel}</span>
                  </span>
                </span>
                <span className="logs-col-msg" style={{
                  color: isFlaggedActivity || (READING_TYPES.includes(l.type) && l.type !== "baseline")
                    ? cfg.color
                    : (l.type === "baseline" ? "var(--text-2)" : "var(--text-1)"),
                }}>
                  {l.msg}
                </span>
              </div>
            );
          })}
        </div>
        <div className="logs-pagination">
          <span className="logs-page-info">
            Showing {counts.total === 0 ? 0 : (safePage - 1) * ROWS_PER_PAGE + 1}–{Math.min(safePage * ROWS_PER_PAGE, counts.total)} of {counts.total} entries
          </span>
          <div className="logs-page-btns">
            <button className="logs-page-btn" disabled={safePage === 1}          onClick={() => setPage(1)}>«</button>
            <button className="logs-page-btn" disabled={safePage === 1}          onClick={() => setPage(p => p - 1)}>‹</button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter(p => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
              .reduce((acc, p, i, arr) => {
                if (i > 0 && p - arr[i - 1] > 1) acc.push("…");
                acc.push(p);
                return acc;
              }, [])
              .map((p, i) => p === "…"
                ? <span key={"el" + i} className="logs-page-ellipsis">…</span>
                : <button key={p} className={`logs-page-btn ${p === safePage ? "logs-page-active" : ""}`} onClick={() => setPage(p)}>{p}</button>
              )}
            <button className="logs-page-btn" disabled={safePage === totalPages} onClick={() => setPage(p => p + 1)}>›</button>
            <button className="logs-page-btn" disabled={safePage === totalPages} onClick={() => setPage(totalPages)}>»</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── EXPORT HELPERS ───────────────────────────────────────────────────────────
function exportToXLSX(rows, filterSummary = "", showToast = () => {}) {
  const header = ["Date", "Time", "Station", "Type", "Message"];
  const meta   = [
    ["CDRRMO – FEWS Incident Log Report"],
    [`Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })}`],
    [`Filters: ${filterSummary || "None"}`],
    [`Total Records: ${rows.length}`],
    [],
  ];
  const data = [...meta, header, ...rows.map(r => [r.date, r.time, r.station, LOG_TYPE_CFG[r.type]?.label || r.type.toUpperCase(), r.msg])];
  const doIt = () => {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(data);
    ws["!cols"] = [{ wch: 18 }, { wch: 14 }, { wch: 10 }, { wch: 9 }, { wch: 80 }];
    window.XLSX.utils.book_append_sheet(wb, ws, "FEWS Logs");
    const now = new Date();
    const todayStr = now.toLocaleDateString("en-CA");
    const fromStr = filterSummary.includes("From:") ? filterSummary.match(/From: (\S+)/)?.[1] || "" : "";
    const toStr   = filterSummary.includes("To:")   ? filterSummary.match(/To: (\S+)/)?.[1]   || "" : "";
    let datePart;
    if (fromStr && toStr && fromStr === toStr) datePart = fromStr;
    else if (fromStr && toStr)                 datePart = `${fromStr}_to_${toStr}`;
    else                                       datePart = `All_${todayStr}`;
    window.XLSX.writeFile(wb, `FEWS_Incident-Log_${datePart}.xlsx`);
  };
  if (window.XLSX) { doIt(); return; }
  const s = document.createElement("script");
  s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
  s.onload = doIt;
  s.onerror = () => showToast("Excel export failed — could not load required library. Check your internet connection.");
  document.head.appendChild(s);
}

function exportToPDF(rows, filterSummary = "", showToast = () => {}, onBlob = null) {
  const load = (src) => new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) { res(); return; }
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });

  const doIt = () => {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const centerX = pageW / 2;

    const drawTable = (startY, logo3 = null) => {
      doc.autoTable({
        startY,
        margin: { top: 120, left: 30, right: 30 },
        tableLineColor: [255, 255, 255],
        tableLineWidth: 0,
        head: [["Date", "Time", "Station", "Type", "Message"]],
        body: rows.map(r => {
          const cfg = LOG_TYPE_CFG[r.type];
          const typeLabel = r.type === "connectivity"
            ? (cfg?.mobileLabel || r.type.toUpperCase())   // stays "CONN"
            : (cfg?.label || r.type.toUpperCase());        // full label, e.g. "BASELINE"
          return [r.date, r.time, r.station, typeLabel, r.msg];
        }),
        styles: { fontSize: 8, cellPadding: 5 },
        headStyles: { fillColor: [17, 29, 53], textColor: [226, 232, 240], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [245, 248, 252] },
        columnStyles: {
          0: { cellWidth: 58 },
          1: { cellWidth: 48 },
          2: { cellWidth: 40 },
          3: { cellWidth: 52 },
          4: { cellWidth: "auto" },
        },
        theme: "grid",
        didDrawPage: (data) => {
          const pg = doc.internal.getCurrentPageInfo().pageNumber;

          // Header on every page after page 1
          if (pg > 1 && logo3) {
            const margin = 30;
            const imgW2 = pageW - margin * 2;
            doc.addImage(logo3, "PNG", margin, 20, imgW2, 110, "cdrrmoLogo");
          }
          // Footer — just page number
          doc.setFontSize(7);
          doc.setTextColor(100, 116, 139);
          doc.text(
            `CDRRMO FEWS · Batangas City · Page ${pg}`, 
            centerX, pageH - 12,
            { align: "center" }
          );
        },
      });
      const now = new Date();
      const todayStr = now.toLocaleDateString("en-CA");
      const fromStr = filterSummary.includes("From:") ? filterSummary.match(/From: (\S+)/)?.[1] || "" : "";
      const toStr   = filterSummary.includes("To:")   ? filterSummary.match(/To: (\S+)/)?.[1]   || "" : "";
      let datePart;
      if (fromStr && toStr && fromStr === toStr) datePart = fromStr;
      else if (fromStr && toStr)                 datePart = `${fromStr}_to_${toStr}`;
      else                                       datePart = `All_${todayStr}`;
      if (onBlob) { onBlob(doc.output("blob")); return; }
      doc.save(`FEWS_Incident-Log_${datePart}.pdf`);
    };

    const drawHeader = (logo3) => {
      const margin = 30;
      const imgW = pageW - margin * 2;
      const imgH = 110;
      let y = margin;

      if (logo3) {
        doc.addImage(logo3, "PNG", margin, y, imgW, imgH, "cdrrmoLogo");
        y += imgH - 10;
      }

      // Divider line
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.5);
      doc.line(30, y, pageW - 30, y);

      // Report title
      y += 12;
      doc.setFont("times", "bold");
      doc.setFontSize(11);
      doc.setTextColor(0, 0, 0);
      doc.text("FEWS INCIDENT LOG REPORT", centerX, y, { align: "center" });

      // Filters & generated
      y += 11;
      doc.setFont("times", "normal");
      doc.setFontSize(8);
      doc.setTextColor(80, 80, 80);
      doc.text(`Filters: ${filterSummary || "None"}`, centerX, y, { align: "center" });

      y += 10;
      doc.text(`Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })}  ·  ${rows.length} records`, centerX, y, { align: "center" });

      y += 14;
      return y;
    };

    // Load both logos
    const logo3Img = new Image();
    logo3Img.src = "/logo3.png";
    logo3Img.onload = () => {
      const startY = drawHeader(logo3Img);
      drawTable(startY, logo3Img);
    };
    logo3Img.onerror = () => {
      const startY = drawHeader(null);
      drawTable(startY, null);
    };
  };

  const autoTableReady = !!window.jspdf?.jsPDF && typeof new window.jspdf.jsPDF().autoTable === "function";
  if (autoTableReady) { doIt(); return; }
  load("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js")
    .then(() => load("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js"))
    .then(doIt)
    .catch(() => showToast("PDF export failed — could not load required library. Check your internet connection."));
}

// ─── STATISTICS PDF ───────────────────────────────────────────────────────────
// One A4 landscape page, drawn with jsPDF only (same CDN script the Logs PDF uses, no new library).
function loadScriptOnce(src, isReady) {
  return new Promise((res, rej) => {
    if (isReady()) { res(); return; }
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

// Same wording and rules as DeltaBadge, but returns plain data for the PDF.
// dir: 1 = up, -1 = down, 0 = no arrow. The arrow is drawn as a triangle (the built-in PDF fonts have no ▲ ▼).
function statsDelta(current, previous, mode = "neutral", pointsMode = false, precision = 1) {
  const GOOD = [21, 128, 61], BAD = [185, 28, 28], FLAT = [100, 116, 139];
  if (current == null) return { dir: 0, text: "", rgb: FLAT };
  if (previous == null) return { dir: 0, text: "No prior-period data", rgb: FLAT };
  const pick = (isUp) =>
    mode === "goodUp" ? (isUp ? GOOD : BAD) : mode === "goodDown" ? (isUp ? BAD : GOOD) : FLAT;
  if (previous === 0) {
    if (current === 0) return { dir: 0, text: "No change vs prior period", rgb: FLAT };
    const isUp = current > 0;
    const amount = Number.isInteger(current) ? Math.abs(current) : Math.abs(current).toFixed(precision);
    return { dir: isUp ? 1 : -1, text: `${amount}${pointsMode ? " pts" : ""} more than prior period`, rgb: pick(isUp) };
  }
  const diff = pointsMode ? (current - previous) : ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(diff) < 0.05) return { dir: 0, text: "No change vs prior period", rgb: FLAT };
  const isUp = diff > 0;
  return {
    dir: isUp ? 1 : -1,
    text: `${Math.abs(diff).toFixed(precision)}${pointsMode ? " pts" : "%"} vs prior period`,
    rgb: pick(isUp),
  };
}

function exportStatsToPDF(opts, showToast = () => {}) {
  return new Promise((resolve) => {
    const build = (logo) => {
      try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
        const pageW   = doc.internal.pageSize.getWidth();
        const pageH   = doc.internal.pageSize.getHeight();
        const M       = 30;
        const centerX = pageW / 2;
        const fmtLong = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

        // ── Header (same look as the Logs PDF) ──
        let y = 24;
        if (logo && logo.naturalWidth && logo.naturalHeight) {
          const bh = 94;
          const bw = Math.min(pageW - M * 2, bh * (logo.naturalWidth / logo.naturalHeight));
          doc.addImage(logo, "PNG", (pageW - bw) / 2, y, bw, bh, "cdrrmoLogo");
          y += bh - 10; // the banner image has empty space at the bottom, same trick as the Logs PDF
        }
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.5);
        doc.line(M, y, pageW - M, y);

        y += 13;
        doc.setFont("times", "bold");
        doc.setFontSize(11);
        doc.setTextColor(0, 0, 0);
        doc.text("FEWS STATISTICS REPORT", centerX, y, { align: "center" });

        y += 11;
        doc.setFont("times", "normal");
        doc.setFontSize(8);
        doc.setTextColor(80, 80, 80);
        doc.text(
          `Range: ${fmtLong(opts.range.from)} – ${fmtLong(opts.range.to)}  ·  Compared with: ${fmtLong(opts.shadow.from)} – ${fmtLong(opts.shadow.to)}`,
          centerX, y, { align: "center" }
        );
        y += 10;
        doc.text(
          `Generated: ${new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })}  ·  FEWS 1  ·  Unit: ${opts.unitPref}`,
          centerX, y, { align: "center" }
        );
        y += 12;

        const contentTop    = y;           // the body of the page starts here
        const contentBottom = pageH - 24;  // and must end above this line

        // ── Layout shared by every card (steps 3 and 4 reuse these) ──
        const gap    = 8;
        const kpiH   = 46;
        const bodyY  = contentTop + kpiH + gap;
        const bodyH  = contentBottom - bodyY;
        const leftX  = M;
        const leftW  = Math.round((pageW - M * 2 - gap) * 0.62);
        const rightX = leftX + leftW + gap;
        const rightW = pageW - M - rightX;
        const halfH  = (bodyH - gap) / 2;     // the two cards in the left column
        const trendY  = bodyY;
        const weeklyY = bodyY + halfH + gap;
        const splitH  = 74;                   // the three cards in the right column
        const manualH = 56;
        const manualY = bodyY + splitH + gap;
        const incY    = manualY + manualH + gap;
        const anaH    = 88;                   // analysis box, bottom of the right column
        const anaY    = contentBottom - anaH;
        const incH    = anaY - gap - incY;

        const RGB = {
          base: [226, 232, 240], normal: [253, 224, 71], warning: [249, 115, 22], critical: [239, 68, 68],
          ink: [15, 23, 42], mute: [71, 85, 105], line: [203, 213, 225], edge: [148, 163, 184],
        };
        const card = (x, cy, w, h, title) => {
          doc.setDrawColor(...RGB.line);
          doc.setLineWidth(0.6);
          doc.rect(x, cy, w, h);
          if (title) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(8);
            doc.setTextColor(...RGB.ink);
            doc.text(title, x + 8, cy + 13);
          }
        };

        const { current, previous, thresholds, thresholdsLoaded, unitPref } = opts;

        // ── Four summary boxes ──
        // Peak color follows the same rule as the Statistics page (Base / Normal / Warning / Critical), in deeper shades for paper
        const peakRgb = (current?.peak == null || !thresholdsLoaded) ? RGB.ink
          : current.peak > thresholds.danger  ? [185, 28, 28]
          : current.peak > thresholds.warning ? [194, 65, 12]
          : current.peak < getBaselineCutoff(thresholds) ? [71, 85, 105]
          : [161, 98, 7];
        const kpis = [
          { label: "AVERAGE WATER LEVEL", value: current?.avg  != null ? formatWaterLevel(current.avg, unitPref)  : "—", rgb: RGB.ink, delta: statsDelta(current?.avg,  previous?.avg,  "neutral") },
          { label: "PEAK READING",        value: current?.peak != null ? formatWaterLevel(current.peak, unitPref) : "—", rgb: peakRgb, delta: statsDelta(current?.peak, previous?.peak, "neutral") },
          { label: "WEEKS WITH ALERTS",   value: current ? `${current.weeksWithAlerts} of ${current.totalWeeks}` : "—",  rgb: RGB.ink, delta: statsDelta(current?.weeksWithAlerts, previous?.weeksWithAlerts, "goodDown") },
          { label: "FEWS 1 UPTIME",       value: current?.uptimePct != null ? `${current.uptimePct}%` : "—",             rgb: RGB.ink, delta: statsDelta(current?.uptimePct, previous?.uptimePct, "goodUp", true, 2) },
        ];
        const kpiW = (pageW - M * 2 - gap * 3) / 4;
        kpis.forEach((k, i) => {
          const x = M + i * (kpiW + gap);
          card(x, contentTop, kpiW, kpiH, null);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.5);
          doc.setTextColor(...RGB.mute);
          doc.text(k.label, x + 8, contentTop + 12);
          doc.setFontSize(15);
          doc.setTextColor(...k.rgb);
          doc.text(String(k.value), x + 8, contentTop + 29);
          const d = k.delta;
          if (d.text) {
            let tx = x + 8;
            if (d.dir !== 0) {
              const ty = contentTop + 38.5;
              doc.setFillColor(...d.rgb);
              if (d.dir > 0) doc.triangle(tx, ty + 2.25, tx + 4.5, ty + 2.25, tx + 2.25, ty - 2.25, "F");
              else           doc.triangle(tx, ty - 2.25, tx + 4.5, ty - 2.25, tx + 2.25, ty + 2.25, "F");
              tx += 8;
            }
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7);
            doc.setTextColor(...d.rgb);
            doc.text(d.text, tx, contentTop + 41);
          }
        });

        // ── Status split, whole range (weekly percentages weighted by each week's readings) ──
        card(rightX, bodyY, rightW, splitH, "Status split, whole range");
        const sb = Array.isArray(opts.statusBreakdown) ? opts.statusBreakdown : [];
        const segs = [
          { label: "Base",     key: "base_pct",     rgb: RGB.base },
          { label: "Normal",   key: "normal_pct",   rgb: RGB.normal },
          { label: "Warning",  key: "warning_pct",  rgb: RGB.warning },
          { label: "Critical", key: "critical_pct", rgb: RGB.critical },
        ];
        const totalReadings = sb.reduce((a, w) => a + (w.total_readings || 0), 0);
        const shares = segs.map(s =>
          totalReadings ? sb.reduce((a, w) => a + (w[s.key] || 0) * (w.total_readings || 0), 0) / totalReadings : 0
        );
        const barX = rightX + 8, barW = rightW - 16, barY = bodyY + 22;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        if (totalReadings > 0) {
          let bx = barX;
          shares.forEach((p, i) => {
            const w = barW * p / 100;
            if (w <= 0) return;
            doc.setFillColor(...segs[i].rgb);
            doc.rect(bx, barY, w, 14, "F");
            bx += w;
          });
          doc.setDrawColor(...RGB.edge);
          doc.setLineWidth(0.5);
          doc.rect(barX, barY, barW, 14);
          segs.forEach((s, i) => {
            const lx = barX + (i % 2) * (barW / 2);
            const ly = barY + 26 + Math.floor(i / 2) * 11;
            doc.setFillColor(...s.rgb);
            doc.setDrawColor(...RGB.edge);
            doc.setLineWidth(0.4);
            doc.rect(lx, ly - 5.5, 6, 6, "FD");
            const p = shares[i];
            doc.setTextColor(...RGB.ink);
            doc.text(`${s.label} ${p > 0 && p < 1 ? "<1" : Math.round(p)}%`, lx + 10, ly);
          });
        } else {
          doc.setTextColor(...RGB.mute);
          doc.text("No status data for this range.", barX, barY + 10);
        }

        // ── Manual station health ──
        card(rightX, manualY, rightW, manualH, "Manual station health");
        const mf = Array.isArray(opts.manualFews) ? opts.manualFews : [];
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        if (mf.length) {
          const ok  = mf.filter(m => m.status === "serviceable").length;
          const pct = Math.round((ok / mf.length) * 100);
          const mY  = manualY + 22;
          doc.setFillColor(100, 116, 139);
          doc.rect(barX, mY, barW, 10, "F");
          if (ok > 0) {
            doc.setFillColor(56, 189, 248);
            doc.rect(barX, mY, barW * (ok / mf.length), 10, "F");
          }
          doc.setDrawColor(...RGB.edge);
          doc.setLineWidth(0.5);
          doc.rect(barX, mY, barW, 10);
          doc.setTextColor(...RGB.ink);
          doc.text(`${ok} of ${mf.length} serviceable (${pct}%)`, barX, manualY + 46);
        } else {
          doc.setTextColor(...RGB.mute);
          doc.text("No manual station data.", barX, manualY + 32);
        }

        // ── Water level trend (drawn with lines, print colors) ──
        card(leftX, trendY, leftW, halfH, "Water level trend");
        const wl     = opts.waterLevel;
        const series = Array.isArray(wl?.series) ? wl.series : [];
        const trendColors = { high: [124, 58, 237], avg: [13, 148, 136], low: [100, 116, 139] };

        // legend, top right of the card (drawn right to left, so it reads High · Average · Low)
        let lgx = leftX + leftW - 8;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        [["Low", trendColors.low], ["Average", trendColors.avg], ["High", trendColors.high]].forEach(([name, c]) => {
          const tw = doc.getTextWidth(name);
          doc.setTextColor(...RGB.ink);
          doc.text(name, lgx - tw, trendY + 13);
          doc.setFillColor(...c);
          doc.rect(lgx - tw - 9, trendY + 7, 6, 6, "F");
          lgx -= tw + 9 + 8;
        });

        const tpx = leftX + 42, tpw = leftW - 42 - 12;
        const tpy = trendY + 24, tph = halfH - 24 - 20;
        if (series.length) {
          // same axis rules as the on-screen trend chart
          const highs   = series.map(s => s.high).filter(v => v != null);
          const dataMax = highs.length ? Math.max(...highs) : 0;
          const showCritical = thresholdsLoaded && dataMax >= thresholds.warning;
          const rawTop = !thresholdsLoaded ? Math.max(100, dataMax * 1.1)
            : showCritical ? Math.max(thresholds.danger * 1.1, dataMax * 1.1)
            : Math.max(thresholds.warning * 1.15, dataMax * 1.1);
          const yMax   = Math.ceil(rawTop / 50) * 50;
          const stepCm = Math.ceil(yMax / 4 / 50) * 50;
          const yOf = (v) => tpy + tph - (v / yMax) * tph;
          const xOf = (i) => series.length === 1 ? tpx + tpw / 2 : tpx + (i * tpw) / (series.length - 1);

          // grid and y labels
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.4);
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.5);
          doc.setTextColor(...RGB.mute);
          for (let v = 0; v <= yMax; v += stepCm) {
            doc.line(tpx, yOf(v), tpx + tpw, yOf(v));
            doc.text(formatWaterLevel(v, unitPref), tpx - 4, yOf(v) + 2, { align: "right" });
          }

          // Warning line always, Critical only once the data reached Warning (same as the screen)
          const thrLine = (v, rgb, label) => {
            const ty = yOf(v);
            doc.setDrawColor(...rgb);
            doc.setLineWidth(0.9);
            doc.setLineDashPattern([3, 2], 0);
            doc.line(tpx, ty, tpx + tpw, ty);
            doc.setLineDashPattern([], 0);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(6.5);
            const tw = doc.getTextWidth(label);
            doc.setFillColor(255, 255, 255);
            doc.rect(tpx + tpw - tw - 8, ty - 9, tw + 6, 8, "F");
            doc.setTextColor(...rgb);
            doc.text(label, tpx + tpw - 5, ty - 3, { align: "right" });
          };
          if (thresholdsLoaded) {
            thrLine(thresholds.warning, [194, 65, 12], `Warning ${formatWaterLevel(thresholds.warning, unitPref)}`);
            if (showCritical) thrLine(thresholds.danger, [185, 28, 28], `Critical ${formatWaterLevel(thresholds.danger, unitPref)}`);
          }

          // the three lines (a gap in the data breaks the line)
          const drawSeries = (key, rgb) => {
            doc.setDrawColor(...rgb);
            doc.setFillColor(...rgb);
            doc.setLineWidth(1.1);
            let prev = null;
            series.forEach((s, i) => {
              const v = s[key];
              if (v == null) { prev = null; return; }
              const x = xOf(i), y = yOf(v);
              if (prev) doc.line(prev.x, prev.y, x, y);
              prev = { x, y };
            });
            if (series.length <= 45) {
              series.forEach((s, i) => { if (s[key] != null) doc.circle(xOf(i), yOf(s[key]), 1.3, "F"); });
            }
          };
          drawSeries("low",  trendColors.low);
          drawSeries("avg",  trendColors.avg);
          drawSeries("high", trendColors.high);

          // x labels: first, middle, last
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.5);
          doc.setTextColor(...RGB.mute);
          const lblY = tpy + tph + 11;
          const lbl  = (i) => fmtBucketLabel(series[i].bucket_start, wl.bucket);
          const mid  = Math.floor((series.length - 1) / 2);
          doc.text(lbl(0), tpx, lblY);
          if (series.length > 2) doc.text(lbl(mid), xOf(mid), lblY, { align: "center" });
          if (series.length > 1) doc.text(lbl(series.length - 1), tpx + tpw, lblY, { align: "right" });
        } else {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(...RGB.mute);
          doc.text("No water level data for this range.", leftX + leftW / 2, trendY + halfH / 2, { align: "center" });
        }

        // ── Status breakdown by week (one column per week, scales from 5 to 53 weeks) ──
        card(leftX, weeklyY, leftW, halfH, "Status breakdown by week");
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(...RGB.mute);
        doc.text("each column = 100% of that week", leftX + leftW - 8, weeklyY + 13, { align: "right" });
        if (sb.length) {
          const wpx = leftX + 10, wpw = leftW - 20;
          const wpy = weeklyY + 22, wph = halfH - 22 - 20;
          const n      = sb.length;
          const colGap = n > 30 ? 1 : 4;
          const colW   = Math.min(48, (wpw - colGap * (n - 1)) / n);
          const total  = n * colW + (n - 1) * colGap;
          const x0     = wpx + (wpw - total) / 2;
          sb.forEach((w, i) => {
            const cx  = x0 + i * (colW + colGap);
            const sum = segs.reduce((a, s) => a + (w[s.key] || 0), 0) || 1;
            let cy = wpy + wph;
            segs.forEach(s => {
              const v = w[s.key] || 0;
              const h = (v / sum) * wph;
              if (h <= 0) return;
              cy -= h;
              doc.setFillColor(...s.rgb);
              doc.rect(cx, cy, colW, h, "F");
              if (colW >= 22 && h >= 9) {
                doc.setFont("helvetica", "bold");
                doc.setFontSize(6.5);
                doc.setTextColor(10, 10, 11);
                doc.text(`${Math.round(v)}%`, cx + colW / 2, cy + h / 2 + 2.2, { align: "center" });
              }
            });
            doc.setDrawColor(...RGB.edge);
            doc.setLineWidth(0.4);
            doc.rect(cx, wpy, colW, wph);
          });
          // week labels: first, middle, last
          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.5);
          doc.setTextColor(...RGB.mute);
          const wkY   = wpy + wph + 11;
          const wkLbl = (i) => `Wk of ${fmtBucketLabel(sb[i].week_start < opts.range.from ? opts.range.from : sb[i].week_start, "week")}`;
          const wmid  = Math.floor((n - 1) / 2);
          doc.text(wkLbl(0), x0, wkY);
          if (n > 2) doc.text(wkLbl(wmid), x0 + wmid * (colW + colGap) + colW / 2, wkY, { align: "center" });
          if (n > 1) doc.text(wkLbl(n - 1), x0 + total, wkY, { align: "right" });
        } else {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(...RGB.mute);
          doc.text("No status data for this range.", leftX + leftW / 2, weeklyY + halfH / 2, { align: "center" });
        }

        // ── Offline incidents: as many as fit, the rest become one "+N more" line ──
        card(rightX, incY, rightW, incH, "Offline incidents (5 min or more)");
        const incidents = Array.isArray(opts.uptime?.worst_incidents) ? opts.uptime.worst_incidents : []; // latest first
        const rowH      = 11;
        const rowsFit   = Math.floor((incH - 26 - 6) / rowH);
        const fitAll    = incidents.length <= rowsFit;
        const shown     = fitAll ? incidents.length : Math.max(0, rowsFit - 1);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        if (incidents.length === 0) {
          doc.setTextColor(...RGB.mute);
          doc.text("No offline incidents of 5+ minutes in this range.", rightX + 8, incY + 30);
        } else {
          incidents.slice(0, shown).forEach((inc, i) => {
            const ry = incY + 30 + i * rowH;
            doc.setFont("helvetica", "normal");
            doc.setTextColor(...RGB.ink);
            doc.text(fmtIncidentStart(inc.start_ts), rightX + 8, ry);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(...(inc.ongoing ? [185, 28, 28] : [180, 83, 9]));
            const dur = fmtDuration(inc.duration_sec);
            doc.text(dur, rightX + rightW - 8, ry, { align: "right" });
            if (inc.ongoing) {
              doc.setFontSize(6);
              doc.text("ONGOING", rightX + rightW - 8 - doc.getTextWidth(dur) - 4, ry, { align: "right" });
              doc.setFontSize(7.5);
            }
          });
          if (!fitAll) {
            const sumSec = incidents.reduce((a, inc) => a + inc.duration_sec, 0);
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7);
            doc.setTextColor(...RGB.mute);
            doc.text(
              `+${incidents.length - shown} more · ${incidents.length} total · ${fmtDuration(sumSec)} offline`,
              rightX + 8, incY + 30 + shown * rowH
            );
          }
        }

        // ── Analysis and recommendation (fixed wording rules built from the numbers above, no AI) ──
        card(rightX, anaY, rightW, anaH, "Analysis and recommendation");
        const anaText = (() => {
          if (current?.peak == null || !series.length) return "No readings in this range.";
          if (!thresholdsLoaded) return "Alert levels have not loaded yet, so no analysis is available. Export again in a moment.";
          const peak    = current.peak;
          const peakTxt = formatWaterLevel(peak, unitPref);
          let top = series[0];
          series.forEach(s => { if (s.high != null && (top.high == null || s.high > top.high)) top = s; });
          const when = wl.bucket === "day"   ? `on ${fmtBucketLabel(top.bucket_start, "day")}`
                     : wl.bucket === "month" ? `in ${new Date(top.bucket_start + "T00:00:00").toLocaleDateString("en-PH", { month: "long", year: "numeric" })}`
                     : `week of ${fmtBucketLabel(top.bucket_start, "week")}`;
          const level = peak > thresholds.danger  ? "critical"
                      : peak > thresholds.warning ? "warning"
                      : peak < getBaselineCutoff(thresholds) ? "base" : "normal";
          const baseShare = totalReadings > 0 ? (shares[0] > 0 && shares[0] < 1 ? "<1" : String(Math.round(shares[0]))) : null;
          const warnTxt = formatWaterLevel(thresholds.warning, unitPref);
          const critTxt = formatWaterLevel(thresholds.danger, unitPref);
          const alertWeeks = current.weeksWithAlerts > 0 ? `, with alerts in ${current.weeksWithAlerts} of ${current.totalWeeks} weeks` : "";
          const up      = current.uptimePct;
          const longest = incidents.reduce((m, i) => Math.max(m, i.duration_sec), 0);
          const upSentence = up == null ? ""
            : incidents.length
              ? `FEWS 1 was online ${up}% of the time, with ${incidents.length} offline incident${incidents.length === 1 ? "" : "s"} of 5 minutes or more (longest ${fmtDuration(longest)}).`
              : `FEWS 1 was online ${up}% of the time.`;
          const sh = opts.shadow;
          const shadowIsMonth = sh.from.endsWith("-01") && sh.to === monthRange(sh.from.slice(0, 7)).to;
          const shadowLabel = shadowIsMonth
            ? new Date(sh.from + "T00:00:00").toLocaleDateString("en-PH", { month: "long", year: "numeric" })
            : `${fmtLong(sh.from)} – ${fmtLong(sh.to)}`;
          const compareSentence = (previous?.peak != null && previous?.avg != null && current.avg != null)
            ? `Versus ${shadowLabel}: peak ${peakTxt} vs ${formatWaterLevel(previous.peak, unitPref)}, average ${formatWaterLevel(current.avg, unitPref)} vs ${formatWaterLevel(previous.avg, unitPref)}.`
            : "";
          const alertPct = shares[2] + shares[3];
          const alertShareSentence = totalReadings > 0 && alertPct > 0
            ? `Readings were at Warning or above for ${alertPct < 1 ? "<1" : Math.round(alertPct)}% of the period.`
            : "";
          let first, mid, second;
          if (level === "critical") {
            first  = `Water level reached the Critical level during the reporting period, peaking at ${peakTxt} (${when}), above the Critical level of ${critTxt}${alertWeeks}.`;
            mid    = [alertShareSentence, compareSentence, upSentence].filter(Boolean).join(" ");
            second = "It is recommended to review response actions, siren records, and notification logs for the Critical weeks, and to confirm all alert channels worked.";
          } else if (level === "warning") {
            first  = `Water level reached the Warning level during the reporting period, peaking at ${peakTxt} (${when}), above the Warning level of ${warnTxt}${alertWeeks}.`;
            mid    = [alertShareSentence, compareSentence, upSentence].filter(Boolean).join(" ");
            second = "It is recommended to review preparedness and station readiness for the Warning weeks, and to keep monitoring closely.";
          } else {
            first = level === "base"
              ? `Water level remained at Base${baseShare ? ` for ${baseShare}% of readings` : ""} during the reporting period, peaking at ${peakTxt} (${when}), which is below the Warning level of ${warnTxt}.`
              : `Water level remained below the Warning level during the reporting period${baseShare ? ` (at Base for ${baseShare}% of readings)` : ""}, peaking at ${peakTxt} (${when}) against the Warning level of ${warnTxt}.`;
            mid = [compareSentence, "No flood action is indicated at this time.", upSentence].filter(Boolean).join(" ");
            second = (up != null && up < 98)
              ? "It is recommended to inspect the device's power supply and cellular signal, and to verify the MQTT broker and server connection."
              : "It is recommended to continue routine monitoring and regular inspection of FEWS 1.";
          }
          return [first, mid, second].filter(Boolean).join(" ");
        })();
        doc.setFont("helvetica", "normal");
        let anaSize = 7.5, anaLead = 9.5;
        const anaW    = rightW - 16;
        const anaFits = (n, lead) => 26 + (n - 1) * lead <= anaH - 6;
        doc.setFontSize(anaSize);
        let anaLines = doc.splitTextToSize(anaText, anaW);
        if (!anaFits(anaLines.length, anaLead)) {          // too long: smaller text first
          anaSize = 6.8; anaLead = 8.6;
          doc.setFontSize(anaSize);
          anaLines = doc.splitTextToSize(anaText, anaW);
        }
        if (!anaFits(anaLines.length, anaLead)) {          // still too long: cut it so it never leaves the box
          while (anaLines.length > 1 && !anaFits(anaLines.length, anaLead)) anaLines.pop();
          anaLines[anaLines.length - 1] = `${anaLines[anaLines.length - 1].replace(/\s+$/, "")}…`;
        }
        doc.setTextColor(...RGB.ink);
        anaLines.forEach((ln, i) => doc.text(ln, rightX + 8, anaY + 26 + i * anaLead));

        if (opts.asBlob) { resolve(doc.output("blob")); return; }
        doc.save(`FEWS_Statistics_${opts.range.from}_to_${opts.range.to}.pdf`);
        resolve();
      } catch (e) {
        console.error("[Stats PDF]", e);
        showToast("PDF export failed — could not build the report. Try again.");
        resolve();
      }
    };

    loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => !!window.jspdf?.jsPDF)
      .then(() => {
        const logo = new Image();
        logo.onload  = () => build(logo);
        logo.onerror = () => build(null);
        logo.src = "/logo3.png";
      })
      .catch(() => {
        showToast("PDF export failed — could not load required library. Check your internet connection.");
        resolve();
      });
  });
}

// ─── CUSTOM DATE PICKER ───────────────────────────────────────────────────────
function CustomDatePicker({ value, onChange, placeholder = "Select date of birth" }) {
  const [open, setOpen]           = useState(false);
  const [view, setView]           = useState("day");
  const [viewYear, setViewYear]   = useState(() => {
    if (value) { const d = new Date(value + "T00:00:00"); return d.getFullYear(); }
    return new Date().getFullYear();
  });
  const [viewMonth, setViewMonth] = useState(() => {
    if (value) { const d = new Date(value + "T00:00:00"); return d.getMonth(); }
    return new Date().getMonth();
  });
  const [yearPage, setYearPage]   = useState(() => {
    const y = value ? new Date(value + "T00:00:00").getFullYear() : new Date().getFullYear();
    return Math.floor(y / 16) * 16;
  });
  const ref = useRef();
  const triggerRef = useRef();
  const [calPos, setCalPos] = useState({});

  const selected = value ? (() => {
    const d = new Date(value + "T00:00:00");
    return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
  })() : null;

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target) &&
          !(e.target.closest && e.target.closest(".cdp-calendar-portal"))) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onScroll = () => setOpen(false);
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [open]);

  const toggleOpen = () => {
    if (!open && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      const calW = isMobileViewport() ? 240 : 224; // phone width: keep in sync with .cdp-calendar-portal in App.css
      const left = Math.max(8, Math.min(r.left, window.innerWidth - calW - 8));
      const openUp = window.innerHeight - r.bottom < 300;
      setCalPos(openUp
        ? { left, top: "auto", bottom: window.innerHeight - r.top + 6 }
        : { left, top: r.bottom + 6 });
    }
    setOpen(o => !o);
    setView("day");
  };

  const getDaysInMonth     = (y, m) => new Date(y, m + 1, 0).getDate();
  const getFirstDayOfMonth = (y, m) => new Date(y, m, 1).getDay();

  const prevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1); }
    else setViewMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1); }
    else setViewMonth(m => m + 1);
  };

  const selectDay = (day) => {
    const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    onChange(iso); setOpen(false); setView("day");
  };
  const selectMonth = (m) => { setViewMonth(m); setView("day"); };
  const selectYear  = (y) => { setViewYear(y); setView("month"); };

  const goToday = () => {
    const t = new Date();
    setViewYear(t.getFullYear()); setViewMonth(t.getMonth());
    const iso = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`;
    onChange(iso); setOpen(false); setView("day");
  };

  const displayValue = value ? (() => {
    const d = new Date(value + "T00:00:00");
    return `${MONTHS[d.getMonth()].slice(0,3)} ${d.getDate()}, ${d.getFullYear()}`;
  })() : null;

  const daysInMonth = getDaysInMonth(viewYear, viewMonth);
  const firstDay    = getFirstDayOfMonth(viewYear, viewMonth);
  const cells       = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const isSelected = (day) =>
    selected && selected.year === viewYear && selected.month === viewMonth && selected.day === day;
  const today    = new Date();
  const isToday  = (day) =>
    today.getFullYear() === viewYear && today.getMonth() === viewMonth && today.getDate() === day;
  const years = Array.from({ length: 16 }, (_, i) => yearPage + i);

  return (
    <div className="cdp-wrap" ref={ref}>
      <button className="cdp-trigger" ref={triggerRef} onClick={toggleOpen} type="button">
        <span className="cdp-icon">📅</span>
        <span className={displayValue ? "cdp-val" : "cdp-placeholder"}>
          {displayValue || placeholder}
        </span>
        <svg className="cdp-arrow" width="10" height="6" viewBox="0 0 10 6" fill="none" style={open ? { transform: "rotate(180deg)" } : undefined}>
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>

      {open && createPortal(
        <div className="cdp-calendar cdp-calendar-portal" style={{ position: "fixed", ...calPos }}>
          {view === "day" && (
            <>
              <div className="cdp-header">
                <button className="cdp-nav" onClick={prevMonth} type="button">‹</button>
                <button className="cdp-month-year-btn" onClick={() => setView("month")} type="button">
                  <span className="cdp-month">{MONTHS[viewMonth]}</span>
                  <span className="cdp-year">{viewYear}</span>
                  <span className="cdp-picker-arrow">▾</span>
                </button>
                <button className="cdp-nav" onClick={nextMonth} type="button">›</button>
              </div>
              <div className="cdp-days-header">
                {DAYS_SHORT.map(d => <span key={d} className="cdp-day-label">{d}</span>)}
              </div>
              <div className="cdp-grid">
                {cells.map((day, i) => (
                  <button key={i} type="button"
                    className={["cdp-cell", !day ? "cdp-empty" : "", isSelected(day) ? "cdp-selected" : "", isToday(day) && !isSelected(day) ? "cdp-today" : ""].join(" ")}
                    onClick={() => day && selectDay(day)} disabled={!day}>
                    {day || ""}
                  </button>
                ))}
              </div>
              <div className="cdp-footer">
                <button className="cdp-clear" type="button" onClick={() => { onChange(""); setOpen(false); }}>Clear</button>
                <button className="cdp-today-btn" type="button" onClick={goToday}>Today</button>
              </div>
            </>
          )}
          {view === "month" && (
            <>
              <div className="cdp-header">
                <button className="cdp-nav" onClick={() => setViewYear(y => y - 1)} type="button">‹</button>
                <button className="cdp-month-year-btn" onClick={() => { setYearPage(Math.floor(viewYear / 16) * 16); setView("year"); }} type="button">
                  <span className="cdp-year" style={{ fontSize: 13, color: "var(--text-1)" }}>{viewYear}</span>
                  <span className="cdp-picker-arrow">▾</span>
                </button>
                <button className="cdp-nav" onClick={() => setViewYear(y => y + 1)} type="button">›</button>
              </div>
              <div className="cdp-month-grid">
                {MONTHS.map((m, i) => (
                  <button key={m} type="button"
                    className={["cdp-month-cell", selected && selected.year === viewYear && selected.month === i ? "cdp-selected" : "", today.getFullYear() === viewYear && today.getMonth() === i ? "cdp-today" : ""].join(" ")}
                    onClick={() => selectMonth(i)}>
                    {m.slice(0, 3)}
                  </button>
                ))}
              </div>
              <div className="cdp-footer">
                <button className="cdp-clear" type="button" onClick={() => setView("day")}>← Back</button>
              </div>
            </>
          )}
          {view === "year" && (
            <>
              <div className="cdp-header">
                <button className="cdp-nav" onClick={() => setYearPage(p => p - 16)} type="button">‹</button>
                <div className="cdp-month-year" style={{ pointerEvents: "none" }}>
                  <span className="cdp-year" style={{ fontSize: 12, color: "var(--text-2)" }}>{yearPage} — {yearPage + 15}</span>
                </div>
                <button className="cdp-nav" onClick={() => setYearPage(p => p + 16)} type="button">›</button>
              </div>
              <div className="cdp-year-grid">
                {years.map(y => (
                  <button key={y} type="button"
                    className={["cdp-year-cell", selected && selected.year === y ? "cdp-selected" : "", today.getFullYear() === y ? "cdp-today" : ""].join(" ")}
                    onClick={() => selectYear(y)}>
                    {y}
                  </button>
                ))}
              </div>
              <div className="cdp-footer">
                <button className="cdp-clear" type="button" onClick={() => setView("month")}>← Back</button>
              </div>
            </>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

// ─── MAP HELPERS ──────────────────────────────────────────────────────────────
function FlyToStation({ fews }) {
  const map    = useMap();
  const fewsId = fews?.id ?? null;
  useEffect(() => {
    if (!fews) return;
    const r = 0.002; // ~200m radius
    const bounds = [
      [fews.lat - r, fews.lng - r],
      [fews.lat + r, fews.lng + r],
    ];
    map.flyToBounds(bounds, {
      paddingTopLeft: [20, 90],
      paddingBottomRight: [20, 20],
      duration: 0.6,
    });
  }, [fewsId]);
  return null;
}

function OpenPopup({ fews, markerRefs }) {
  const fewsId = fews?.id ?? null;
  useEffect(() => {
    if (!fewsId) {
      // Close all popups when deselected
      Object.values(markerRefs.current).forEach(marker => {
        if (marker) marker.closePopup();
      });
      return;
    }
    const t = setTimeout(() => {
      const markerRef = markerRefs.current[fewsId];
      if (markerRef) markerRef.openPopup();
    }, 700);
    return () => clearTimeout(t);
  }, [fewsId]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// Covers FEWS 1 plus manual stations 2–14 and 16–18, all clustered
// around Batangas City proper. Deliberately excludes FEWS 15 (Talahib
// Pandayan), which sits ~15km south and would force an extreme zoom-out
// if included — it stays off-screen until the user pans out.
const CITY_DEFAULT_BOUNDS = [[13.744, 121.050], [13.766, 121.082]];

// FEWS 1 close-up — the dashboard map's home view (also used by its center button)
const DASH_DEFAULT_BOUNDS = [[13.760466, 121.066331], [13.764466, 121.070331]];

// Drops the "Leaflet" label and flag from the attribution box. The data and tile credits stay.
function HideLeafletPrefix() {
  const map = useMap();
  useEffect(() => { map.attributionControl?.setPrefix(false); }, [map]);
  return null;
}

// Counts tile loads and failures for one hazard overlay. After each finished load it reports
// "unavailable" only when at least one tile failed and not a single tile arrived, so one stray
// failed tile while panning does not trigger it. The handlers object is stable (useMemo []).
function useTileHealth(onStatus) {
  const cbRef = useRef(onStatus);
  cbRef.current = onStatus;
  return useMemo(() => {
    let ok = 0, bad = 0;
    return {
      loading:   () => { ok = 0; bad = 0; },
      tileload:  () => { ok += 1; },
      tileerror: () => { bad += 1; },
      load:      () => { if (cbRef.current) cbRef.current(bad > 0 && ok === 0); },
    };
  }, []);
}

// Hands the Leaflet map instance to a ref so buttons outside <MapContainer> can drive it
function MapRefSetter({ mapRef }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    return () => { mapRef.current = null; };
  }, [map, mapRef]);
  return null;
}

// Leaflet only re-measures its container on window resize. Collapsing the
// sidebar resizes the container without a window resize, so we watch the
// container ourselves and tell Leaflet to re-measure.
function MapResizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    if (!el || typeof ResizeObserver === "undefined") return;
    let raf = null;
    const observer = new ResizeObserver(() => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [map]);
  return null;
}

// Draws the layers of the chosen base map. Each layer has its own key, so
// switching swaps tile layers without remounting the MapContainer (the view
// doesn't jump). A TileLayer's className / attribution / maxZoom can't be
// changed in place, which is why we swap instead of updating props.
function BaseMapLayers({ mapId }) {
  const cfg = BASE_MAPS[mapId] || BASE_MAPS[DEFAULT_BASE_MAP];
  return (
    <>
      {cfg.layers.map((layer, i) => (
        <TileLayer
          key={`${mapId}-${i}`}
          url={layer.url}
          className={layer.className}
          zIndex={layer.zIndex ?? 1}
          maxZoom={cfg.maxZoom}
          attribution={i === 0 ? cfg.attribution : undefined}
        />
      ))}
    </>
  );
}

// Overlay for services with no WMS (liquefaction). Plain Leaflet, no new library: a
// TileLayer whose getTileUrl builds an ArcGIS export?bbox=... request per tile, in
// EPSG:3857 (the CRS the map already uses). Requests double-size images on retina
// screens so the overlay stays sharp. If the server is slow or down, only this layer fails.
function ArcGisExportLayer({ cfg, health }) {
  const map = useMap();
  useEffect(() => {
    const Layer = L.TileLayer.extend({
      getTileUrl(coords) {
        const b  = this._tileCoordsToBounds(coords);
        const sw = L.CRS.EPSG3857.project(b.getSouthWest());
        const ne = L.CRS.EPSG3857.project(b.getNorthEast());
        const px = this.getTileSize().x * (L.Browser.retina ? 2 : 1);
        return `${cfg.url}?bbox=${sw.x},${sw.y},${ne.x},${ne.y}&bboxSR=3857&imageSR=3857&size=${px},${px}&format=png32&transparent=true&f=image`;
      },
    });
    const layer = new Layer("", {
      opacity: cfg.opacity,
      className: cfg.className,
      zIndex: 3,
      maxZoom: 20,
      attribution: cfg.attribution,
    });
    if (health) layer.on(health);
    layer.addTo(map);
    return () => { map.removeLayer(layer); };
  }, [map, cfg, health]);
  return null;
}

// Hazard overlay (WMS) drawn above the base map and below the station markers.
// The MGB server only speaks EPSG:4326 / CRS:84, hence the crs option. If the
// government server is slow or down, only this layer fails; the base map and
// markers keep working.
function HazardOverlayLayer({ overlayId, onStatus }) {
  const health = useTileHealth(onStatus);
  const cfg = HAZARD_OVERLAYS[overlayId];
  if (!cfg) return null;
  if (cfg.kind === "arcgis") return <ArcGisExportLayer key={overlayId} cfg={cfg} health={health} />;
  return (
    <WMSTileLayer
      key={overlayId}
      url={cfg.url}
      layers={cfg.layers}
      format="image/png"
      transparent={true}
      version="1.3.0"
      crs={L.CRS.EPSG4326}
      opacity={cfg.opacity}
      className={cfg.className}
      zIndex={3}
      maxZoom={20}
      attribution={cfg.attribution}
      eventHandlers={health}
    />
  );
}

// Layers button + "Base map" panel. The panel is portaled to <body> (same
// pattern as CustomDatePicker / MuDropdown) so .map-wrap's overflow:hidden and
// the short phone map card can't clip it. It opens upward from the button.
const LayersIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4l-8 4l8 4l8 -4l-8 -4"/>
    <path d="M4 12l8 4l8 -4"/>
    <path d="M4 16l8 4l8 -4"/>
  </svg>
);

// Where a map panel opens: above its button and, on desktop, never taller than the map it
// sits in, so it can't cover the topbar. It scrolls inside itself if the space is tight.
function getMapPanelPos(btn, width) {
  const r   = btn.getBoundingClientRect();
  const box = isMobileViewport() ? null : btn.closest(".map-wrap, .map-fullscreen-inner")?.getBoundingClientRect();
  // both panels line up with the left edge of the button group, not with their own button
  const grp = btn.closest(".map-ctrl-group")?.getBoundingClientRect();
  return {
    left:      Math.max(8, Math.min(grp ? grp.left : r.left, window.innerWidth - width - 8)),
    bottom:    window.innerHeight - r.top + 8,
    width,
    maxHeight: Math.max(140, r.top - (box ? box.top : 0) - 16),
  };
}

// Phone dashboard map only: the panels are drawn inside the map (.map-wrap), above the buttons,
// so they can't cover the card header. Everywhere else they are portaled to <body> as before.
function getPanelHost(btn, compact) {
  if (!compact || !isMobileViewport()) return { host: document.body, inMap: false };
  const wrap = btn?.closest(".map-wrap");
  return wrap ? { host: wrap, inMap: true } : { host: document.body, inMap: false };
}
const IN_MAP_PANEL_STYLE = {
  position: "absolute", left: 8, bottom: 48,
  width: 184, // 5 buttons (32px) + 4 gaps (6px): left edge on Base map, right edge on Fullscreen
  maxHeight: "calc(100% - 56px)",
};

// Phone fullscreen map: the panels are as wide as the button row, so both edges line up with it
function getPanelWidth(btn, compact) {
  if (isMobileViewport()) {
    const grp = btn?.closest(".map-ctrl-group")?.getBoundingClientRect();
    return grp ? Math.round(grp.width) : Math.min(300, window.innerWidth - 16);
  }
  return compact ? 220 : 260;
}

// Runs fn once the bottom-left buttons have finished sliding down (the sheet just closed).
// Waits for the real transitionend; the timer is only a safety net.
function afterButtonsSettle(btn, fn) {
  const grp = btn?.closest(".map-ctrl-group");
  if (!grp) { setTimeout(fn, 300); return; }
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    grp.removeEventListener("transitionend", onEnd);
    clearTimeout(t);
    fn();
  };
  const onEnd = (e) => { if (e.target === grp && e.propertyName === "bottom") go(); };
  const t = setTimeout(go, 600);
  grp.addEventListener("transitionend", onEnd);
}

function MapSwitcher({ value, onChange, lightPanel = false, compact = false, onOpen }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos]   = useState({ left: 8, bottom: 60, width: 260, maxHeight: 320 });
  const isLight = lightPanel && !!BASE_MAPS[value]?.isLight;
  const btnRef   = useRef(null);
  const panelRef = useRef(null);
  const { host, inMap } = getPanelHost(btnRef.current, compact);

  const toggle = () => {
    if (!open && btnRef.current) {
      const place = () => {
        if (!btnRef.current) return;
        const width = getPanelWidth(btnRef.current, compact);
        setPos(getMapPanelPos(btnRef.current, width));
        setOpen(true);
      };
      // onOpen returns true when it closed the station sheet: wait for the buttons to slide back down
      if (onOpen && onOpen()) afterButtonsSettle(btnRef.current, place); else place();
      return;
    }
    setOpen(o => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onScroll = (e) => {
      if (panelRef.current?.contains(e.target)) return; // scrolling inside the panel is fine
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`map-ctrl-btn ${open ? "map-ctrl-btn-active" : ""}`}
        onClick={toggle}
        title="Base map"
        aria-label="Base map"
        aria-expanded={open}
      >
        <LayersIcon />
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={`msw-panel ${isLight ? "msw-panel-light" : ""} ${compact ? "msw-panel-compact" : ""}`}
          role="dialog"
          aria-label="Base map"
          style={inMap ? IN_MAP_PANEL_STYLE : { position: "fixed", left: pos.left, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}
        >
          <div className="msw-title">Base map</div>
          <div className="msw-list">
            {BASE_MAP_ORDER.map(id => {
              const m = BASE_MAPS[id];
              return (
                <button
                  key={id}
                  type="button"
                  className={`msw-opt ${id === value ? "msw-opt-selected" : ""}`}
                  onClick={() => { onChange(id); setOpen(false); }}
                >
                  <span className="msw-swatch" style={{ background: m.swatch[0] }}>
                    <span className="msw-swatch-water" style={{ background: m.swatch[1] }} />
                    <span className="msw-swatch-road"  style={{ background: m.swatch[2] }} />
                  </span>
                  <span className="msw-opt-text">
                    <span className="msw-opt-name">{m.label}</span>
                    <span className="msw-opt-sub">{m.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>,
        host
      )}
    </>
  );
}

const HazardIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 9v4"/>
    <path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/>
    <path d="M12 16h.01"/>
  </svg>
);

// Hazard button + panel. Same portal pattern as MapSwitcher. With an overlay on, the list
// folds into the chosen row (+ "Change") and the legend sits right under it.
function HazardSwitcher({ value, overlay, onOverlayChange, showLegend = true, lightPanel = false, compact = false, failed = false, onOpen }) {
  const [open, setOpen]         = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [pos, setPos]           = useState({ left: 8, bottom: 60, width: 260, maxHeight: 320 });
  const btnRef   = useRef(null);
  const panelRef = useRef(null);

  const cfg      = overlay ? HAZARD_OVERLAYS[overlay] : null;
  const { host, inMap } = getPanelHost(btnRef.current, compact);
  const legendOn = showLegend || inMap; // phone dashboard map: folded legend view
  const showList = !legendOn || listOpen || !cfg;
  const isLight  = !!BASE_MAPS[value]?.isLight;

  const toggle = () => {
    if (!open && btnRef.current) {
      const place = () => {
        if (!btnRef.current) return;
        const width = getPanelWidth(btnRef.current, compact);
        setPos(getMapPanelPos(btnRef.current, width));
        setListOpen(false);
        setOpen(true);
      };
      if (onOpen && onOpen()) afterButtonsSettle(btnRef.current, place); else place();
      return;
    }
    setOpen(o => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onScroll = (e) => {
      if (panelRef.current?.contains(e.target)) return; // scrolling inside the panel is fine
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const pick = (id) => { onOverlayChange(id); setListOpen(false); if (inMap || !legendOn || !id) setOpen(false); };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`map-ctrl-btn ${open ? "map-ctrl-btn-active" : ""}`}
        onClick={toggle}
        title="Hazard overlay"
        aria-label="Hazard overlay"
        aria-expanded={open}
      >
        <HazardIcon />
        {cfg && <span className="msw-dot" style={{ background: failed ? "#f59e0b" : cfg.dot }} aria-hidden="true" />}
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={`msw-panel ${lightPanel && isLight ? "msw-panel-light" : ""} ${compact ? "msw-panel-compact" : ""}`}
          role="dialog"
          aria-label="Hazard overlay"
          style={inMap ? IN_MAP_PANEL_STYLE : { position: "fixed", left: pos.left, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}
        >
          {!(inMap && !showList) && <div className="msw-title">Hazard overlay</div>}
          {showList ? (
            <div className="msw-list">
              <button type="button" className={`msw-opt ${!overlay ? "msw-opt-selected" : ""}`} onClick={() => pick(null)}>
                <span className="msw-hz-dot msw-hz-dot-none" aria-hidden="true" />
                <span className="msw-opt-text">
                  <span className="msw-opt-name">None</span>
                </span>
              </button>
              {HAZARD_OVERLAY_ORDER.map(id => {
                const o = HAZARD_OVERLAYS[id];
                return (
                  <button key={id} type="button" className={`msw-opt ${id === overlay ? "msw-opt-selected" : ""}`} onClick={() => pick(id)}>
                    <span className="msw-hz-dot" style={{ background: o.dot }} aria-hidden="true" />
                    <span className="msw-opt-text">
                      <span className="msw-opt-name">{o.label}</span>
                      <span className="msw-opt-sub">{o.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <button type="button" className="msw-opt msw-opt-selected" onClick={() => setListOpen(true)}>
              <span className="msw-hz-dot" style={{ background: cfg.dot }} aria-hidden="true" />
              <span className="msw-opt-text">
                <span className="msw-opt-name">{cfg.label}</span>
              </span>
              <span className="msw-change">
                Change
                <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
                  <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </span>
            </button>
          )}
          {cfg && !showList && inMap && (
            <div className="msw-legend msw-legend-compact">
              {failed && (
                <div className="hz-legend-fail" role="status">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
                  </svg>
                  <span><strong>Layer unavailable</strong></span>
                </div>
              )}
              <div className="msw-legend-title">{cfg.legendTitle}</div>
              <div className="msw-legend-grid">
                {cfg.classes.map(c => (
                  <div key={c.label} className="msw-legend-row">
                    <span className="msw-legend-swatch" style={(c.color || c.darkColor) ? { background: (!isLight && c.darkColor) || c.color } : undefined} />
                    <span className="hz-legend-text">
                      <span className="msw-legend-name">{c.label}</span>
                      {c.range && <span className="hz-legend-range">{c.range}</span>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {cfg && !showList && !inMap && (
            <div className="msw-legend">
              <div className="msw-legend-title">{cfg.legendTitle}</div>
              {cfg.classes.map(c => (
                <div key={c.label} className="msw-legend-row">
                  <span className="msw-legend-swatch" style={(c.color || c.darkColor) ? { background: (!isLight && c.darkColor) || c.color } : undefined} />
                  <span className="msw-legend-name">{c.label}</span>
                  {c.range && <span className="msw-legend-range">{c.range}</span>}
                </div>
              ))}
              <div className="msw-legend-src">{(!isLight && cfg.noteDark) || cfg.note}</div>
              <div className="msw-legend-src">{cfg.source}</div>
            </div>
          )}
          {!inMap && (
            <div className="msw-links">
              <a className="msw-link" href="https://hazardhunter.georisk.gov.ph/" target="_blank" rel="noopener noreferrer">HazardHunterPH ↗</a>
              <a className="msw-link" href="https://www.panahon.gov.ph/" target="_blank" rel="noopener noreferrer">PANaHON ↗</a>
            </div>
          )}
        </div>,
        host
      )}
    </>
  );
}

// Legend card for the fullscreen map: the chosen overlay's legend, above the bottom-left
// buttons. Everything comes from HAZARD_OVERLAYS, so it changes with the overlay and is
// gone when none is chosen. Hidden on phones for now (see .hz-legend-card in App.css).
function HazardLegendCard({ overlay, isLight, compact = false, failed = false }) {
  const cfg = overlay ? HAZARD_OVERLAYS[overlay] : null;
  if (!cfg) return null;
  return (
    <div className="hz-legend-card" role="group" aria-label={cfg.legendTitle}>
      <div className="hz-legend-title">{cfg.legendTitle}</div>
      {cfg.classes.map(c => (
        <div key={c.label} className="msw-legend-row">
          <span className="msw-legend-swatch" style={(c.color || c.darkColor) ? { background: (!isLight && c.darkColor) || c.color } : undefined} />
          <span className="hz-legend-text">
            <span className="msw-legend-name">{c.label}</span>
            {c.range && <span className="hz-legend-range">{c.range}</span>}
          </span>
        </div>
      ))}
      {failed && (
        <div className="hz-legend-fail" role="status">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
          <span>{compact ? "Layer unavailable" : <><strong>Layer unavailable.</strong> No color on the map does not mean no hazard.</>}</span>
        </div>
      )}
      {!compact && <div className="msw-legend-src hz-desk-only">{(!isLight && cfg.noteDark) || cfg.note}</div>}
      {!compact && <div className="msw-legend-src hz-desk-only">{cfg.source}</div>}
      {!compact && !failed && <div className="msw-legend-src hz-phone-only hz-legend-opt">{(!isLight && cfg.phoneNoteDark) || cfg.phoneNote || (!isLight && cfg.shortNoteDark) || cfg.shortNote || cfg.note}</div>}
      {!compact && !failed && <div className="msw-legend-src hz-phone-only hz-legend-opt">{cfg.phoneSource || cfg.source}</div>}
      {compact && !failed && cfg.shortNote && <div className="hz-legend-short">{(!isLight && cfg.shortNoteDark) || cfg.shortNote}</div>}
      {compact && !failed && <div className="hz-legend-short-src">{cfg.source}</div>}
    </div>
  );
}

const BoundaryIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6l6-3l6 3l6-3v15l-6 3l-6-3l-6 3z"/><path d="M9 3v15"/><path d="M15 6v15"/>
  </svg>
);
const CenterIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3"/>
    <line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
    <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
  </svg>
);
const ExpandIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="3 8 3 3 8 3"/><polyline points="16 3 21 3 21 8"/>
    <polyline points="21 16 21 21 16 21"/><polyline points="8 21 3 21 3 16"/>
  </svg>
);
const CollapseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="8 3 8 8 3 8"/><polyline points="21 8 16 8 16 3"/>
    <polyline points="16 21 16 16 21 16"/><polyline points="3 16 8 16 8 21"/>
  </svg>
);

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

// Two stacked panes for the fullscreen station markers: every label below, every dot above,
// so a dot is never hidden behind a neighbor's label. Created during render (guarded) so the
// panes exist before the markers that use them are added.
function FsMarkerPanes() {
  const map = useMap();
  if (!map.getPane("fs-labels")) map.createPane("fs-labels").style.zIndex = 610;
  if (!map.getPane("fs-dots"))   map.createPane("fs-dots").style.zIndex = 620;
  return null;
}

// Reports the map's zoom level so the fullscreen markers can hide their labels when zoomed out
function ZoomWatcher({ onZoom }) {
  const map = useMap();
  useEffect(() => {
    const report = () => onZoom(map.getZoom());
    report();
    map.on("zoomend", report);
    return () => { map.off("zoomend", report); };
  }, [map, onZoom]);
  return null;
}

// Fullscreen station marker, one half at a time (part = "label" or "dot"). iconSize is 0x0 so
// each half is anchored exactly on the coordinate; CSS places the label above the dot.
// The pulse ring lives with the label half, under the label and under every dot.
function makeFsLabelIcon({ name, statusWord, statusColor, markerColor, markerBorderColor, showPulse, isSel, part, showLabel = true }) {
  const labelHtml = !showLabel ? "" : `<span class="fs-lb ${isSel ? "fs-lb-sel" : ""}">${escapeHtml(name)} - <span style="color:${statusColor}">${statusWord}</span></span>`;
  const pulseHtml = showPulse ? `<div class="radar-pulse" style="width:14px;height:14px;background:${markerColor};top:-7px;left:-7px;"></div>` : "";
  const dotHtml = `<div class="fs-dot-wrap">
        <div class="fs-dot ${isSel ? "fs-dot-sel" : ""}" style="background:${markerColor};border-color:${markerBorderColor};box-shadow:0 0 8px ${markerColor}"></div>
      </div>`;
  return L.divIcon({
    className: "",
    html: `<div class="fs-mk fs-mk-${part}">${part === "label" ? pulseHtml + labelHtml : dotHtml}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

// Px of map hidden behind the open drawer (desktop) — used so flyTo centers on the visible part
const FS_DRAWER_PAD = 384;

// Phone bottom sheet covers this fraction of the screen height (keep in sync with `height: 55%` in App.css)
const FS_SHEET_VH = 0.55;

// Phone fullscreen map: below this zoom only dots show (plus the live station and the selected one).
// First guess, tune by eye on the phone.
const FS_LABELS_ZOOM = 16;

// Map padding (right, bottom) so flyTo keeps the target in the visible part of the map
function fsInsets(drawerOpen) {
  if (!drawerOpen) return { right: 20, bottom: 20 };
  if (isMobileViewport()) return { right: 20, bottom: Math.round(window.innerHeight * FS_SHEET_VH) + 20 };
  return { right: FS_DRAWER_PAD, bottom: 20 };
}

// DB text sometimes has a literal "\n" at the end; turn it into a real line break and trim
function cleanText(s) {
  return String(s ?? "").replace(/\\n/g, "\n").trim();
}

function FsDrawer({
  open, onToggle, stations, selectedId, onSelect, onBack,
  isHardwareOnline, thresholds, unitPref, todayStats, lastUpdatedStr,
  fews1Info, sirens, sirenLoading, canSiren, onToggleSiren, isLight,
}) {
  const [query, setQuery]   = useState("");
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(null);

  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  useEffect(() => { setCopied(false); }, [selectedId]);

  const selected = selectedId != null ? stations.find(s => s.id === selectedId) : null;
  const clean = (v) => (v && v !== "—" ? v : "");

  // Phone-only (hidden by CSS on desktop): chevron that collapses the sheet
  const collapseBtn = (extra = "") => (
    <button type="button" className={`fs-dr-collapse ${extra}`} onClick={onToggle} aria-label="Hide station panel">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
  );

  const present = (f) => {
    if (f.isLive) {
      const online = isHardwareOnline;
      const ds  = getDisplayStatus(f.status, f.waterLevel, online, thresholds);
      const cfg = STATUS_CONFIG[ds] || STATUS_CONFIG.safe;
      return {
        online, cfg,
        kind:       online ? "live" : "wait",
        dot:        online ? cfg.color : "#64748b",
        badge:      online ? "LIVE" : "WAITING",
        badgeColor: online ? "#22c55e" : "#94a3b8",
        badgeBg:    online ? "rgba(34,197,94,0.15)" : "rgba(148,163,184,0.12)",
      };
    }
    const ok = f.manualStatus === "serviceable";
    return {
      online: false, cfg: null,
      kind:       ok ? "ok" : "no",
      dot:        ok ? "#38bdf8" : "#64748b",
      badge:      ok ? "SERVICEABLE" : "UNSERVICEABLE",
      badgeColor: ok ? "#38bdf8" : "#9aa0a8",
      badgeBg:    ok ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.06)",
    };
  };

  const renderRow = (f) => {
    const p = present(f);
    return (
      <button key={f.id} type="button" className="fs-dr-row" onClick={() => onSelect(f.id)}>
        <span className="fs-dr-dot" style={{ background: p.dot }} />
        <span className="fs-dr-row-info">
          <span className="fs-dr-row-name">{f.name}</span>
          <span className="fs-dr-row-loc">{f.location || "—"}</span>
        </span>
        <span className={`fs-dr-badge fs-dr-badge-${p.kind}`} style={{ color: p.badgeColor, background: p.badgeBg }}>{p.badge}</span>
      </button>
    );
  };

  const renderList = () => {
    const q = query.trim().toLowerCase();
    const shown = q
      ? stations.filter(f => `${f.name} ${f.location || ""}`.toLowerCase().includes(q))
      : stations;
    const live   = shown.filter(f => f.isLive);
    const manual = shown.filter(f => !f.isLive);
    return (
      <>
        <div className="fs-dr-head">
          <span className="fs-dr-title">Stations</span>
          <span className="fs-dr-count">{stations.length} total</span>
          {collapseBtn()}
        </div>
        <div className="fs-dr-search">
          <input className="fs-dr-search-input" placeholder="Search stations" value={query}
            onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="fs-dr-body">
          {live.length > 0 && (
            <>
              <div className="fs-dr-sec-label">Live · {live.length}</div>
              {live.map(renderRow)}
            </>
          )}
          {manual.length > 0 && (
            <>
              <div className="fs-dr-sec-label">Manual · {manual.length}</div>
              {manual.map(renderRow)}
            </>
          )}
          {live.length === 0 && manual.length === 0 && (
            <div className="fs-dr-empty">No stations match your search.</div>
          )}
        </div>
      </>
    );
  };

  const renderDetails = (f) => {
    const p = present(f);
    const info = f.isLive
      ? {
          description: cleanText(fews1Info.description),
          installed:   clean(fews1Info.installed_date) || clean(f.installedDate),
          hw:          clean(fews1Info.hw_technician)  || clean(f.hw_technician),
          sw:          clean(fews1Info.sw_technician)  || clean(f.sw_technician),
        }
      : {
          description: cleanText(f.description),
          installed:   clean(f.installedDate),
          hw:          clean(f.hw_technician),
          sw:          "",
        };
    const today = todayStats[`fews_${f.id}`] || {};
    const sirenOn = !!sirens[f.id];
    // Hero colors: exact status colors on dark maps, deeper shades of the same hue on light maps
    const heroTone = (cfg) => {
      if (!isLight) return { color: cfg.color, bg: cfg.bg };
      const deep = {
        BASE:     { color: "#475569", bg: "rgba(71,85,105,0.12)" },
        NORMAL:   { color: "#a16207", bg: "rgba(202,138,4,0.14)" },
        WARNING:  { color: "#c2410c", bg: "rgba(234,88,12,0.12)" },
        CRITICAL: { color: "#b91c1c", bg: "rgba(220,38,38,0.12)" },
      };
      return deep[cfg.label] || { color: cfg.color, bg: cfg.bg };
    };

    return (
      <>
        <div className="fs-dr-head">
          <button type="button" className="fs-dr-back" onClick={onBack} aria-label="Back to station list">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <span className="fs-dr-title">{f.name}</span>
          <span className={`fs-dr-badge fs-dr-badge-${f.isLive ? p.kind : "manual"}`} style={{
            marginLeft: "auto",
            color:      f.isLive ? p.badgeColor : "var(--text-2)",
            background: f.isLive ? p.badgeBg    : "rgba(255,255,255,0.06)",
          }}>
            {f.isLive ? p.badge : "MANUAL"}
          </span>
          {collapseBtn("fs-dr-collapse-end")}
        </div>

        <div className="fs-dr-body">
          {f.isLive ? (
            <div className="fs-dr-hero">
              <div className="fs-dr-hero-val" style={{ color: p.online ? heroTone(p.cfg).color : "var(--text-3)" }}>
                {p.online ? convertCm(f.waterLevel, unitPref)?.toFixed(UNIT_DECIMALS[unitPref] ?? 0) : "—"}
                {p.online && <span className="fs-dr-hero-unit">{unitPref}</span>}
              </div>
              <span className="fs-dr-hero-pill" style={{ color: p.online ? heroTone(p.cfg).color : "var(--text-3)", background: p.online ? heroTone(p.cfg).bg : "rgba(255,255,255,0.06)" }}>
                {p.online ? p.cfg.label : "OFFLINE"}
              </span>
            </div>
          ) : (
            <div className="fs-dr-hero">
              <div className="fs-dr-hero-val fs-dr-hero-word">MANUAL</div>
              <span className={`fs-dr-hero-pill fs-dr-badge-${p.kind}`} style={{ color: p.badgeColor, background: p.badgeBg }}>{p.badge}</span>
            </div>
          )}

          {f.isLive && (
            <div className="fs-dr-sec">
              <div className="fs-dr-kv"><span>Last sync</span><strong>{lastUpdatedStr ?? "—"}</strong></div>
              <div className="fs-dr-kv"><span>Today's highest</span><strong>{today.high != null ? formatWaterLevel(today.high, unitPref) : "—"}</strong></div>
              <div className="fs-dr-kv"><span>Today's lowest</span><strong>{today.low != null ? formatWaterLevel(today.low, unitPref) : "—"}</strong></div>
              <div className="fs-dr-kv"><span>Warning at</span><strong style={{ color: "#f97316" }}>{formatWaterLevel(thresholds.warning, unitPref)}</strong></div>
              <div className="fs-dr-kv"><span>Critical at</span><strong style={{ color: "var(--red)" }}>{formatWaterLevel(thresholds.danger, unitPref)}</strong></div>
            </div>
          )}

          {info.description && (
            <div className="fs-dr-sec">
              <div className="fs-dr-sec-title">Description</div>
              <div className="fs-dr-desc">{info.description}</div>
            </div>
          )}

          <div className="fs-dr-sec">
            <div className="fs-dr-sec-title">Details</div>
            <div className="fs-dr-kv"><span>Location</span><strong>{f.location || "—"}</strong></div>
            {f.barangay && <div className="fs-dr-kv"><span>Barangay</span><strong>{f.barangay}</strong></div>}
            {info.installed && <div className="fs-dr-kv"><span>Installed</span><strong>{info.installed}</strong></div>}
            {info.hw && <div className="fs-dr-kv"><span>Hardware</span><strong>{info.hw}</strong></div>}
            {info.sw && <div className="fs-dr-kv"><span>Software</span><strong>{info.sw}</strong></div>}
            <div className="fs-dr-kv">
              <span>Coordinates</span>
              <strong style={{ fontFamily: "var(--mono)", fontSize: 11 }}>{fmtCoord(f.lat)}, {fmtCoord(f.lng)}</strong>
            </div>
          </div>

          {f.isLive && canSiren && (
          <div className="fs-dr-sec fs-dr-siren-in">
            <div className="rsb-siren-label">Siren Control</div>
            <div className="rsb-siren-row">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: sirenOn && p.online ? "var(--red)" : (p.online ? "var(--text-2)" : "var(--text-3)") }}>
                {sirenOn && p.online ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                )}
                {sirenOn && p.online ? "Active" : "Off"}
              </span>
              <button
                type="button"
                className={`siren-btn ${sirenOn && p.online ? "siren-on" : "siren-off"}`}
                onClick={() => onToggleSiren(f.id)}
                disabled={!p.online || sirenLoading[f.id]}
              >
                {sirenLoading[f.id]
                  ? <span className="btn-spinner" style={{ width: 10, height: 10, borderWidth: 1.5, borderTopColor: sirenOn && p.online ? "#fff" : "var(--text-2)", borderColor: sirenOn && p.online ? "rgba(255,255,255,0.25)" : "rgba(126,146,180,0.25)" }} />
                  : sirenOn && p.online ? "SILENCE" : "MANUAL ON"}
              </button>
            </div>
            <div className="rsb-siren-note">
              {!p.online ? "Available if fews is live" : sirenOn ? "Tap to silence" : "Tap to manually activate"}
            </div>
          </div>
          )}
        </div>

        <div className="fs-dr-foot">
          <button type="button" className="fs-dr-btn" onClick={() => {
            navigator.clipboard.writeText(`${f.lat}, ${f.lng}`);
            setCopied(true);
            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(false), 1500);
          }}>
            {copied ? "Copied!" : "Copy"}
          </button>
          <a className="fs-dr-btn" href={`https://www.google.com/maps?q=${f.lat},${f.lng}`} target="_blank" rel="noopener noreferrer">
            Open in Maps
          </a>
        </div>
      </>
    );
  };

  return (
    <>
      <button type="button"
        className={`fs-dr-toggle ${open ? "fs-dr-toggle-open" : ""}`}
        onClick={onToggle}
        title={open ? "Hide station panel" : "Show station panel"}
        aria-label={open ? "Hide station panel" : "Show station panel"}>
        <svg className="fs-ic-side" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/>
        </svg>
        <svg className="fs-ic-bottom" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/>
        </svg>
      </button>
      {open && (
        <aside className={`fs-drawer ${isLight ? "fs-drawer-light" : ""}`}>
          <button type="button" className="fs-dr-handle" onClick={onToggle} aria-label="Hide station panel">
            <span />
          </button>
          {selected ? renderDetails(selected) : renderList()}
        </aside>
      )}
    </>
  );
}

// ─── MODALS ───────────────────────────────────────────────────────────────────
function ConfirmModal({ icon, iconColor, title, message, confirmLabel, confirmColor, onConfirm, onCancel, confirmLoading }) {
  useLockBodyScroll();

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !confirmLoading) onCancel(); }}>
      <div className="modal-box">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {icon && <div className="modal-icon" style={{ color: iconColor, marginBottom: 0, display: "flex" }}>{icon}</div>}
          <div className="modal-title">{title}</div>
        </div>
        <div className="modal-msg">{message}</div>
        <div className="modal-actions">
          <button className="modal-btn modal-cancel" onClick={onCancel} disabled={confirmLoading}>Cancel</button>
          <button className="modal-btn" style={{ background: confirmColor || "var(--blue)", color: "#fff", minWidth: 90 }}
            onClick={onConfirm} disabled={confirmLoading}>
            {confirmLoading ? <span className="btn-spinner" style={{ borderTopColor: "#fff", borderColor: "rgba(255,255,255,0.25)" }} /> : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ChangeEmailModal({ onClose, token, user, onEmailChanged, addLog }) {
  const [email, setEmail]     = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError]     = useState("");
  const [saving, setSaving] = useState(false);

  useLockBodyScroll();

  const handle = async () => {
    if (!email.trim())        { setError("New email is required."); return; }
    if (email !== confirm)    { setError("Emails do not match."); return; }
    if (email === user.email) { setError("New email must be different from current."); return; }
    setSaving(true); setError("");
    try {
      const res  = await authFetch(`${API_BASE}/users/me/email`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.detail || "Failed to update email."); setSaving(false); return; }
      addLog({ station: "System", type: "system",
        message: `${user.name} changed their email address` });
      onEmailChanged(email);
      onClose();
    } catch (err) {
      if (err?.message === "Unauthorized") return;
      setError("Network error. Try again.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div className="modal-box" style={{ alignItems: "stretch", gap: 14 }}>
        <div className="modal-title" style={{ textAlign: "left" }}>Change Email</div>
        <div className="modal-msg" style={{ textAlign: "left", marginBottom: 0 }}>
          Current: <span style={{ color: "var(--text-1)", fontWeight: 600, fontSize: 12 }}>{user.email}</span>
        </div>
        <div className="settings-field">
          <label className="settings-label">New Email</label>
          <input className="settings-input" type="email" placeholder="you@cdrrmo.gov.ph"
            value={email} onChange={e => { setEmail(e.target.value); setError(""); }} autoFocus={!isMobileViewport()} />
        </div>
        <div className="settings-field">
          <label className="settings-label">Confirm New Email</label>
          <input className="settings-input" type="email" placeholder="you@cdrrmo.gov.ph"
            value={confirm} onChange={e => { setConfirm(e.target.value); setError(""); }} />
        </div>
        {error && <div className="settings-error">{error}</div>}
        <div className="modal-actions" style={{ marginTop: 4 }}>
          <button className="modal-btn modal-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="modal-btn modal-confirm" onClick={handle} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ChangePasswordModal({ onClose, token, user, addLog }) {
  const [pw, setPw]         = useState({ current: "", next: "", confirm: "" });
  const [error, setError]   = useState("");
  const [saving, setSaving] = useState(false);

  useLockBodyScroll();

  const handle = async () => {
    if (!pw.current)             { setError("Current password is required."); return; }
    if (!pw.next)                { setError("New password is required."); return; }
    if (pw.next.length < 6)      { setError("New password must be at least 6 characters."); return; }
    if (pw.next !== pw.confirm)  { setError("New passwords do not match."); return; }
    if (pw.next === pw.current)  { setError("New password must be different from current."); return; }
    setSaving(true); setError("");
    try {
      const res  = await authFetch(`${API_BASE}/users/me/password`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ current_password: pw.current, new_password: pw.next }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.detail || "Failed to update password."); setSaving(false); return; }
      addLog({ station: "System", type: "system",
        message: `${user.name} changed their password` });
      onClose();
    } catch (err) {
      if (err?.message === "Unauthorized") return;
      setError("Network error. Try again.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div className="modal-box" style={{ alignItems: "stretch", gap: 14 }}>
        <div className="modal-title" style={{ textAlign: "left" }}>Change Password</div>
        <div className="modal-msg" style={{ textAlign: "left", marginBottom: 0 }}>Update your login credentials.</div>
        <div className="settings-field">
          <label className="settings-label">Current Password</label>
          <input className="settings-input" type="password" placeholder="••••••••"
            value={pw.current} onChange={e => { setPw(p => ({...p, current: e.target.value})); setError(""); }} autoFocus={!isMobileViewport()} />
        </div>
        <div className="settings-field">
          <label className="settings-label">New Password</label>
          <input className="settings-input" type="password" placeholder="••••••••"
            value={pw.next} onChange={e => { setPw(p => ({...p, next: e.target.value})); setError(""); }} />
        </div>
        <div className="settings-field">
          <label className="settings-label">Confirm New Password</label>
          <input className="settings-input" type="password" placeholder="••••••••"
            value={pw.confirm} onChange={e => { setPw(p => ({...p, confirm: e.target.value})); setError(""); }} />
        </div>
        {error && <div className="settings-error">{error}</div>}
        <div className="modal-actions" style={{ marginTop: 4 }}>
          <button className="modal-btn modal-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="modal-btn modal-confirm" onClick={handle} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : "Update"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ChangePhoneModal({ onClose, token, user, onPhoneChanged, addLog }) {
  const [phone, setPhone]           = useState("");
  const [phoneConfirm, setConfirm]  = useState("");
  const [error, setError]           = useState("");
  const [saving, setSaving] = useState(false);

  useLockBodyScroll();

  const handle = async () => {
    const cleaned  = normalizePhMobile(phone);
    const cleanedC = normalizePhMobile(phoneConfirm);
    if (!phone.trim()) { setError("New phone number is required."); return; }
    if (!cleaned)      { setError(PH_PHONE_ERROR); return; }
    if (!phoneConfirm.trim()) { setError("Please confirm your phone number."); return; }
    if (cleaned !== cleanedC) { setError("Phone numbers do not match."); return; }
    setSaving(true); setError("");
    try {
      const res  = await authFetch(`${API_BASE}/users/me/phone`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ phone: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.detail || "Failed to update phone number."); setSaving(false); return; }
      addLog({ station: "System", type: "system", message: `${user.name} updated their phone number` });
      onPhoneChanged(data.phone || cleaned);
      onClose();
    } catch (err) {
      if (err?.message === "Unauthorized") return;
      setError("Network error. Try again.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div className="modal-box" style={{ alignItems: "stretch", gap: 14 }}>
        <div className="modal-title" style={{ textAlign: "left" }}>Change Phone Number</div>
        <div className="modal-msg" style={{ textAlign: "left", marginBottom: 0 }}>
          {user.phone
            ? <>Current: <span style={{ color: "var(--text-1)", fontWeight: 600, fontSize: 12 }}>{user.phone}</span></>
            : "No phone number registered yet."}
        </div>
        <div className="settings-field">
          <label className="settings-label">New Phone Number</label>
          <input className="settings-input" type="tel" placeholder="+639XXXXXXXXX"
            value={phone} onChange={e => { setPhone(e.target.value); setError(""); }} autoFocus={!isMobileViewport()} />
        </div>
        <div className="settings-field">
          <label className="settings-label">Confirm Phone Number</label>
          <input className="settings-input" type="tel" placeholder="+639XXXXXXXXX"
            value={phoneConfirm} onChange={e => { setConfirm(e.target.value); setError(""); }} />
        </div>
        {error && <div className="settings-error">{error}</div>}
        <div className="modal-actions" style={{ marginTop: 4 }}>
          <button className="modal-btn modal-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="modal-btn modal-confirm" onClick={handle} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── ADD USER MODAL ───────────────────────────────────────────────────────────
const EMPTY_ADD_FORM = { name: "", email: "", password: "", role: "Operator", department: "MIAD", phone: "" };

function AddUserModal({ onAdd, onClose, token, addLog }) {
  const [form, setForm]     = useState(EMPTY_ADD_FORM);
  const [error, setError]   = useState("");
  const [saving, setSaving] = useState(false);

  useLockBodyScroll();

  const set = (key, val) => { setForm(f => ({ ...f, [key]: val })); setError(""); };

  const handle = async () => {
    if (!form.name.trim())        { setError("Full name is required."); return; }
    if (!form.email.trim())       { setError("Email is required."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) { setError("Enter a valid email address."); return; }
    if (!form.password.trim())    { setError("Password is required."); return; }
    if (form.password.length < 6) { setError("Password must be at least 6 characters."); return; }
    if (!form.phone.trim())       { setError("Phone number is required."); return; }
    const phone = normalizePhMobile(form.phone);
    if (!phone)                   { setError(PH_PHONE_ERROR); return; }
    setSaving(true);
    try {
      const res = await authFetch(`${API_BASE}/users`, {
        method:  "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body:    JSON.stringify({ name: form.name, email: form.email, password: form.password, role: form.role, department: form.department, phone }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.detail || "Failed to create user."); setSaving(false); return; }
      onAdd(data);
      addLog({
        station: "System", type: "system",
        message: `New user ${form.name} (${form.role}, ${form.department}) has been added to the system`,
      });
      onClose();
    } catch (err) {
      if (err?.message === "Unauthorized") return;
      setError("Network error. Try again.");
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div className="modal-box aum-box" style={{ alignItems: "stretch", gap: 16, maxWidth: 420 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="modal-icon" style={{ color: "var(--blue)", marginBottom: 0, display: "flex" }}>{SETTINGS_ICONS.user}</div>
          <div className="modal-title">Add New User</div>
        </div>
        <div className="modal-msg" style={{ textAlign: "left", marginBottom: 0, marginTop: -8 }}>
          Create a new account for a CDRRMO team member.
        </div>
        <div style={{ height: 1, background: "var(--border)" }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="settings-field">
            <label className="settings-label">Full Name</label>
            <input className="settings-input" placeholder="e.g. Juan dela Cruz"
              autoComplete="off" autoFocus={!isMobileViewport()}
              value={form.name} onChange={e => set("name", e.target.value)} />
          </div>
          <div className="settings-field">
            <label className="settings-label">Email</label>
            <input className="settings-input" type="email" placeholder="e.g. juan@cdrrmo.gov.ph"
              autoComplete="off"
              value={form.email} onChange={e => set("email", e.target.value)} />
          </div>
          <div className="settings-field">
            <label className="settings-label">Phone Number</label>
            <input className="settings-input" type="tel" placeholder="+639XXXXXXXXX"
              autoComplete="off"
              value={form.phone} onChange={e => set("phone", e.target.value)} />
          </div>
          <div className="settings-field">
            <label className="settings-label">Password</label>
            <input className="settings-input" type="password" placeholder="Min. 6 characters"
              autoComplete="new-password"
              value={form.password} onChange={e => set("password", e.target.value)} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="settings-field">
              <label className="settings-label">Role</label>
              <MuDropdown
                value={form.role}
                options={["Admin", "Operator"]}
                onChange={val => set("role", val)}
              />
            </div>
            <div className="settings-field">
              <label className="settings-label">Department</label>
              <MuDropdown
                value={form.department}
                options={["MIAD", "OPS", "ITSD"]}
                onChange={val => set("department", val)}
              />
            </div>
          </div>
        </div>
        {error && <div className="settings-error">{error}</div>}
        <div className="modal-actions" style={{ marginTop: 4 }}>
          <button className="modal-btn modal-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="modal-btn" style={{ background: "var(--blue)", color: "#000", opacity: saving ? 0.7 : 1 }}
            onClick={handle} disabled={saving}>
            {saving ? "Adding…" : "Add User"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── PROFILE DROPDOWN ─────────────────────────────────────────────────────────
// Default avatar shown when a user has no profile photo (head + shoulders).
// Fills its container; the circular overflow:hidden parent clips the shoulders.
function DefaultAvatar() {
  return (
    <svg width="100%" height="100%" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="9" r="4.2" />
      <path d="M3.5 24c0-5.2 3.8-8.2 8.5-8.2s8.5 3 8.5 8.2z" />
    </svg>
  );
}

// Shows the photo; if there is none or it fails to load, shows the fallback instead
function SafeImg({ src, alt, style, fallback }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (!src || failed) return <>{fallback}</>;
  return <img src={src} alt={alt} style={style} onError={() => setFailed(true)} />;
}

function ProfileDropdown({ user, token, onSave, onClose, addLog }) {
  const ref                   = useRef();
  const fileRef               = useRef();
  const [editing, setEditing] = useState(false);
  const [name, setName]       = useState(user.name);
  const [photo, setPhoto]     = useState(user.photo || null);
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState("");

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose; // always call the latest one, no stale closure

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) onCloseRef.current(); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    const handleScroll = () => onCloseRef.current();
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, []); // ← attach once, never torn down while mounted

  const handlePhoto = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setPhoto(ev.target.result);
    reader.readAsDataURL(file);
    e.target.value = ""; // lets the same file be picked again after "Remove photo"
  };

  const handleSave = async () => {
    if (!name.trim()) { setError("Name cannot be empty."); return; }
    setSaving(true);
    setError("");
    try {
      const res = await authFetch(`${API_BASE}/users/me`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ name, photo }),
      });
      if (!res.ok) throw new Error("Failed to save");
      const updated = await res.json();
      const normalized = normalizeUser({ ...user, name: updated.name, photo: updated.photo });
      onSave(normalized);
      addLog({
        station: "System",
        type: "system",
        message: `${updated.name} updated their profile`,
      });
      onClose();
    } catch (err) {
      if (err?.message === "Unauthorized") return;
      setError("Failed to save. Try again.");
      setSaving(false);
    }
  };

  return (
    <div className="profile-dropdown" ref={ref}>
      {!editing ? (
        <>
          <div className="pd-header-view">
            <div className="pd-avatar-lg">
              <SafeImg src={user.photo} alt="profile" style={{ width:"100%", height:"100%", borderRadius:"50%", objectFit:"cover" }} fallback={<DefaultAvatar />} />
            </div>
            <div className="pd-view-info">
              <div className="pd-view-name">{user.name}</div>
              <div className="pd-view-role">{user.role}</div>
              <div className="pd-view-dept">{user.department}</div>
            </div>
          </div>
          <div className="pd-divider" />
          <button className="pd-btn" onClick={() => { setPhoto(user.photo || null); setName(user.name); setError(""); setEditing(true); }}>✎  Edit Profile</button>
          <button className="pd-btn pd-logout-mobile" onClick={() => { if(typeof window.__onMobileLogout === 'function') window.__onMobileLogout(); }}>Logout</button>
        </>
      ) : (
        <>
          <div className="pd-edit-photo-wrap">
            <div className="pd-edit-avatar" onClick={() => fileRef.current.click()}>
              <SafeImg src={photo} alt="profile" style={{ width:"100%", height:"100%", borderRadius:"50%", objectFit:"cover" }} fallback={<DefaultAvatar />} />
              <div className="pd-photo-overlay">Change</div>
            </div>
            <input ref={fileRef} type="file" accept="image/*" style={{ display:"none" }} onChange={handlePhoto} />
            <div className="pd-edit-photo-label">Change Profile Photo</div>
            {photo && (
              <button type="button" className="pd-remove-photo" onClick={() => setPhoto("")}>Remove photo</button>
            )}
          </div>
          <div className="pd-divider" />
          <div className="settings-field">
            <label className="settings-label">Change Name</label>
            <input className="settings-input" value={name} onChange={e => setName(e.target.value)} placeholder="Full name" />
          </div>
          {error && <div className="settings-error" style={{ fontSize: 11 }}>{error}</div>}
          <div className="pd-edit-actions">
            <button className="pd-btn" onClick={() => { setPhoto(user.photo || null); setName(user.name); setEditing(false); setError(""); }}>Cancel</button>
            <button className="pd-save-btn" onClick={handleSave} disabled={saving}>
              {saving ? <span className="btn-spinner" /> : "Save"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── UNIT CONTROL PAGE ────────────────────────────────────────────────────────

// Installed date is stored as text ("June 23, 2026"); the picker works in "2026-06-23".
function installedTextToIso(text) {
  if (!text || text === "—" || text === "-") return "";
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return "";
  return toLocalIso(d);
}
function isoToInstalledText(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

const MANUAL_STATUS_OPTIONS = ["SERVICEABLE", "UNSERVICEABLE"];

function ManualFewsCard({ m, canControl, token, manualEditing, setManualEditing, manualSaving, setManualSaving, manualError, setManualError, onSaved }) {
  const ed = manualEditing[m.id];
  const isServiceable = m.status === "serviceable";

  const startEdit = () => {
    setManualEditing(prev => ({
      ...prev,
      [m.id]: {
        latitude:       String(m.latitude),
        longitude:      String(m.longitude),
        installed_date: m.installed_date || "",
        status:         isServiceable ? "SERVICEABLE" : "UNSERVICEABLE",
        hw_technician:  m.hw_technician || "",
        description:    m.description || "",
      }
    }));
  };

  const cancelEdit = () => {
    setManualEditing(prev => { const n = { ...prev }; delete n[m.id]; return n; });
    setManualError(prev => ({ ...prev, [m.id]: "" }));
  };

  const save = async () => {
    const draft = manualEditing[m.id];
    const lat = parseFloat(draft.latitude);
    const lng = parseFloat(draft.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      setManualError(prev => ({ ...prev, [m.id]: "Latitude and longitude must be valid numbers." }));
      return;
    }
    setManualSaving(prev => ({ ...prev, [m.id]: true }));
    setManualError(prev => ({ ...prev, [m.id]: "" }));
    try {
      const res = await authFetch(`${API_BASE}/manual-units/${m.device_id}`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          latitude:       lat,
          longitude:      lng,
          installed_date: draft.installed_date,
          status:         draft.status.toLowerCase(),
          hw_technician:  draft.hw_technician,
          description:    draft.description,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setManualError(prev => ({ ...prev, [m.id]: data.detail || "Failed to save." }));
        return;
      }
      onSaved(data);
      cancelEdit();
    } catch (err) {
      if (err?.message !== "Unauthorized") {
        setManualError(prev => ({ ...prev, [m.id]: "Network error. Try again." }));
      }
    } finally {
      setManualSaving(prev => ({ ...prev, [m.id]: false }));
    }
  };

  return (
    <div className="uc-card" style={{ "--status-color": "#38bdf8" }}>
      <div className="uc-card-header">
        <div className="uc-card-left">
          <div className="uc-status-dot" style={{ background: isServiceable ? "#38bdf8" : "#334155" }} />
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div className="uc-card-name">{m.name}</div>
              <span style={{
                fontSize: 10, fontWeight: 700, fontFamily: "var(--mono)",
                background: "rgba(56,189,248,0.12)", color: "var(--text-3)",
                border: "1px solid rgba(56,189,248,0.2)",
                borderRadius: 999, padding: "2px 7px", letterSpacing: "0.07em"
              }}>
                <span className="uc-manual-icon">◌</span> MANUAL
              </span>
            </div>
            <div className="uc-card-loc">📍 {m.location}, Batangas City</div>
          </div>
        </div>
        <div className="uc-card-right">
          <div className="uc-badge uc-badge-manual" style={{
            color: isServiceable ? "#38bdf8" : "var(--text-3)",
            background: isServiceable ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.04)"
          }}>
            {isServiceable ? "SERVICEABLE" : "UNSERVICEABLE"}
          </div>
        </div>
      </div>

      <div className={`uc-stats-row ${ed ? "uc-stats-editing" : "uc-stats-4"}`}>
        <div className="uc-stat uc-stat-wide">
          <span className="uc-stat-label">Coordinates</span>
          {ed ? (
            <div className="uc-coord-inputs" style={{ display: "flex", gap: 4 }}>
              <input className="uc-inline-input" type="number" step="any" value={ed.latitude}
                onChange={e => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], latitude: e.target.value } }))} />
              <input className="uc-inline-input" type="number" step="any" value={ed.longitude}
                onChange={e => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], longitude: e.target.value } }))} />
            </div>
          ) : <span className="uc-stat-val" style={{ fontFamily:"var(--mono)", fontSize:10 }}>{fmtCoord(m.latitude)}, {fmtCoord(m.longitude)}</span>}
        </div>
        <div className="uc-stat uc-stat-wide">
          <span className="uc-stat-label">Barangay</span>
          <span className="uc-stat-val">{m.barangay ? m.barangay.replace(/^Barangay\s+/i, "") : "—"}</span>
        </div>
        <div className="uc-stat">
          <span className="uc-stat-label">Installed</span>
          {ed ? (
            <CustomDatePicker
              value={installedTextToIso(ed.installed_date)}
              placeholder="Select date"
              onChange={iso => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], installed_date: isoToInstalledText(iso) } }))} />
          ) : <span className="uc-stat-val">{m.installed_date || "—"}</span>}
        </div>
        <div className="uc-stat">
          <span className="uc-stat-label">Status</span>
          {ed ? (
            <MuDropdown value={ed.status} options={MANUAL_STATUS_OPTIONS}
              onChange={val => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], status: val } }))} />
          ) : <span className="uc-stat-val">{isServiceable ? "SERVICEABLE" : "UNSERVICEABLE"}</span>}
        </div>
        <div className="uc-stat" style={{ flex: 1 }}>
          <span className="uc-stat-label">Hardware Technician</span>
          {ed ? (
            <input className="uc-inline-input" value={ed.hw_technician}
              onChange={e => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], hw_technician: e.target.value } }))} />
          ) : <span className="uc-stat-val">{m.hw_technician || "—"}</span>}
        </div>
      </div>

      <div className="uc-desc-section">
        <div className="uc-desc-header">
          <span className="uc-thr-label">Station Description</span>
          {canControl && !ed && (
            <button className="uc-edit-btn" onClick={startEdit}>✎ Edit</button>
          )}
          {canControl && ed && (
            <div style={{ display:"flex", gap:6 }}>
              <button className="uc-edit-btn" onClick={cancelEdit}>Cancel</button>
              <button className="uc-save-info-btn" onClick={save}>{manualSaving[m.id] ? <span className="btn-spinner" /> : "Save"}</button>
            </div>
          )}
        </div>
        {ed ? (
          <textarea className="uc-desc-textarea" rows={3} value={ed.description}
            onChange={e => setManualEditing(prev => ({ ...prev, [m.id]: { ...prev[m.id], description: e.target.value } }))} />
        ) : <div className="uc-description">{m.description || "—"}</div>}
        {manualError[m.id] && <div className="settings-error" style={{ fontSize: 11, marginTop: 4 }}>{manualError[m.id]}</div>}
      </div>
    </div>
  );
}

function UnitControlPage({ allFews, manualFews, fews1Connected, userRole, userName, unitPreference, addLog, token, onThresholdSaved, onManualUnitSaved }) {
  const liveFewsOnly = allFews.filter(f => f.isLive);
  const manualFewsOnly = manualFews;

  const [fewsData, setFewsData]           = useState(liveFewsOnly.map(f => ({ ...f })));
  const [thresholds, setThr]              = useState(Object.fromEntries(liveFewsOnly.map(f => [f.id, { warning: 200, danger: 300 }])));
  const [prevThresholds, setPrevThr]      = useState(Object.fromEntries(liveFewsOnly.map(f => [f.id, { warning: 200, danger: 300 }])));
  const [thrSaving, setThrSaving]         = useState({});
  const [thrConfirm, setThrConfirm]       = useState(null);
  const [editing, setEditing]             = useState({});
  const [infoSaving, setInfoSaving]       = useState({});
  const [loadError, setLoadError]         = useState(false);
  const [thrError, setThrError]           = useState({});
  const [infoError, setInfoError]         = useState({});
  const [initialLoad, setInitialLoad]     = useState(true);

  const [manualEditing, setManualEditing] = useState({});
  const [manualSaving, setManualSaving]   = useState({});
  const [manualError, setManualError]     = useState({});

  const canControl = can(userRole, "unitControl");

  // Pull to refresh: refetch the units, but never while something is being edited, a threshold change
  // is unsaved, or its confirm popup is open (a refetch would overwrite those values)
  const [refreshTick, setRefreshTick] = useState(0);
  const busyRef = useRef(false);
  busyRef.current =
    Object.keys(editing).length > 0 ||
    Object.keys(manualEditing).length > 0 ||
    thrConfirm !== null ||
    Object.keys(thresholds).some(id => {
      const p = prevThresholds[id], t = thresholds[id];
      return p && t && (t.warning !== p.warning || t.danger !== p.danger);
    });
  useEffect(() => {
    const onPull = () => { if (!busyRef.current) setRefreshTick(t => t + 1); };
    window.addEventListener("fews:refresh", onPull);
    return () => window.removeEventListener("fews:refresh", onPull);
  }, []);

  useEffect(() => {
    authFetch(`${API_BASE}/units`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(rows => {
        if (!Array.isArray(rows)) return;
        setLoadError(false);
        setFewsData(prev => prev.map(f => {
          const row = rows.find(r => r.device_id === (f.deviceId || "fews_" + f.id));
          if (!row) return f;
          return {
            ...f,
            installedDate:  row.installed_date  || f.installedDate,
            hw_technician:  row.hw_technician   || f.hw_technician,
            sw_technician:  row.sw_technician   || f.sw_technician,
            description:    row.description     || f.description,
          };
        }));
        setThr(prev => {
          const next = { ...prev };
          rows.forEach(row => {
            const f = allFews.find(f => "fews_" + f.id === row.device_id);
            if (f) next[f.id] = { warning: row.threshold_warning, danger: row.threshold_danger };
          });
          return next;
        });
        setPrevThr(prev => {
          const next = { ...prev };
          rows.forEach(row => {
            const f = allFews.find(f => "fews_" + f.id === row.device_id);
            if (f) next[f.id] = { warning: row.threshold_warning, danger: row.threshold_danger };
          });
          return next;
        });
      })
      .catch(err => {
        if (err?.message !== "Unauthorized") setLoadError(true);
      })
      .finally(() => setInitialLoad(false));
  }, [token, refreshTick]);

  const getDeviceId = (id) => "fews_" + id;

  const saveThr = async (id) => {
    if (!canControl) return;
    const f    = fewsData.find(x => x.id === id);
    const thr  = thresholds[id];
    const prev = prevThresholds[id];
    // Validation already done before modal opens, but double-check here as safety
    setThrSaving(p => ({ ...p, [id]: true }));
    setThrError(p => ({ ...p, [id]: "" }));
    try {
      const res = await authFetch(`${API_BASE}/units/${getDeviceId(id)}`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ threshold_warning: thr.warning, threshold_danger: thr.danger }),
      });
      if (!res.ok) { setThrError(p => ({ ...p, [id]: "Failed to save thresholds." })); return; }
      if (thr.warning !== prev.warning) addLog({ station: f.name, type: "system", message: `${f.name} (${f.location}) warning threshold updated from ${prev.warning} cm to ${thr.warning} cm by ${userName}` });
      if (thr.danger  !== prev.danger)  addLog({ station: f.name, type: "system", message: `${f.name} (${f.location}) danger threshold updated from ${prev.danger} cm to ${thr.danger} cm by ${userName}` });
      setPrevThr(p => ({ ...p, [id]: { ...thr } }));
      // Notify App to update chart thresholds
      if (onThresholdSaved) onThresholdSaved({ warning: thr.warning, danger: thr.danger });
    } catch (err) {
      if (err?.message !== "Unauthorized") setThrError(p => ({ ...p, [id]: "Network error. Try again." }));
    } finally {
      setThrSaving(p => ({ ...p, [id]: false }));
    }
  };

  const startEdit = (id) => {
    if (!canControl) return;
    const f = fewsData.find(x => x.id === id);
    setEditing(prev => ({ ...prev, [id]: { installedDate: f.installedDate, hw_technician: f.hw_technician, sw_technician: f.sw_technician, description: f.description } }));
  };

  const saveInfo = async (id) => {
    const f        = fewsData.find(x => x.id === id);
    const snapshot = editing[id];
    setInfoSaving(prev => ({ ...prev, [id]: true }));
    setInfoError(prev => ({ ...prev, [id]: "" }));
    try {
      const res = await authFetch(`${API_BASE}/units/${getDeviceId(id)}`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({
          installed_date: snapshot.installedDate,
          hw_technician:  snapshot.hw_technician,
          sw_technician:  snapshot.sw_technician,
          description:    snapshot.description,
        }),
      });
      if (!res.ok) { setInfoError(prev => ({ ...prev, [id]: "Failed to save. Try again." })); return; }
      setFewsData(prev => prev.map(x => x.id === id ? { ...x, ...snapshot } : x));
      addLog({ station: f.name, type: "system", message: `${f.name} (${f.location}) station information updated by ${userName}` });
      setEditing(prev => { const n = {...prev}; delete n[id]; return n; });
    } catch (err) {
      if (err?.message !== "Unauthorized") setInfoError(prev => ({ ...prev, [id]: "Network error. Try again." }));
    } finally {
      setInfoSaving(prev => ({ ...prev, [id]: false }));
    }
  };

  const cancelEdit = (id) => setEditing(prev => { const n = {...prev}; delete n[id]; return n; });

  return (
    <>
      {thrConfirm !== null && (() => {
        const confirmId  = thrConfirm;
        const confirmThr = thresholds[confirmId];
        return (
          <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !thrSaving[confirmId]) setThrConfirm(null); }}>
            <div className="modal-box">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="modal-icon" style={{ color: "var(--amber)", marginBottom: 0, display: "flex" }}>{SETTINGS_ICONS.m_warn}</div>
                <div className="modal-title">Update Alert Thresholds?</div>
              </div>
              <div className="modal-msg">
                Warning will be set to <strong style={{ color: "var(--amber)" }}>{formatWaterLevel(confirmThr?.warning, unitPreference)}</strong> and Critical to <strong style={{ color: "var(--red)" }}>{formatWaterLevel(confirmThr?.danger, unitPreference)}</strong>. This will also update the Arduino device.
              </div>
              <div className="modal-actions">
                <button className="modal-btn modal-cancel"
                  onClick={() => setThrConfirm(null)}
                  disabled={thrSaving[confirmId]}>
                  Cancel
                </button>
                <button className="modal-btn"
                  style={{ background: "var(--blue)", color: "#000", minWidth: 90 }}
                  disabled={thrSaving[confirmId]}
                  onClick={() => saveThr(confirmId).then(() => setThrConfirm(null))}>
                  {thrSaving[confirmId]
                    ? <span className="btn-spinner" style={{ borderTopColor: "#000", borderColor: "rgba(0,0,0,0.2)" }} />
                    : "Yes, Save"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      <div className="page-body">
        {loadError && (
          <div style={{ background:"rgba(239,68,68,0.08)", border:"1px solid rgba(239,68,68,0.2)", borderRadius:10, padding:"12px 16px", color:"var(--red)", fontSize:12, fontWeight:600 }}>
            ⚠️ Failed to load unit data — showing defaults. Check your connection and refresh.
          </div>
        )}

        <div style={{ fontSize: 9, fontWeight: 700, color: "var(--text-3)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Live · {liveFewsOnly.length}
        </div>

        {!initialLoad && liveFewsOnly.map(f => {
          const localData = fewsData.find(x => x.id === f.id) || f;
          const thr = thresholds[f.id];
          const isActuallyLive = f.isLive && fews1Connected;
          const displayStatus = getDisplayStatus(f.status, f.waterLevel, isActuallyLive, thr);
          const cfg = STATUS_CONFIG[displayStatus] || STATUS_CONFIG["safe"];
          const ed  = editing[f.id];
          const prevThr  = prevThresholds[f.id];
          const thrDirty = !!prevThr && (thr.warning !== prevThr.warning || thr.danger !== prevThr.danger);
          return (
            <div key={f.id} className={`uc-card ${!isActuallyLive ? "uc-card-offline" : ""}`} style={{ "--status-color": cfg.color }}>
              <div className="uc-card-header">
                <div className="uc-card-left">
                  <div className="uc-status-dot" style={{ background: isActuallyLive ? cfg.color : "#334155" }} />
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div className="uc-card-name">{f.name}</div>
                      {f.isLive && (
                        <span style={{
                          fontSize: 10, fontWeight: 700, fontFamily: "var(--mono)",
                          background: isActuallyLive ? "rgba(34,197,94,0.15)" : "rgba(148,163,184,0.12)",
                          color: isActuallyLive ? "var(--green)" : "var(--text-3)",
                          border: `1px solid ${isActuallyLive ? "rgba(34,197,94,0.3)" : "rgba(148,163,184,0.2)"}`,
                          borderRadius: 999, padding: "2px 7px", letterSpacing: "0.07em"
                        }}>
                          {isActuallyLive ? "● LIVE" : "◌ WAITING"}
                        </span>
                      )}
                    </div>
                    <div className="uc-card-loc">📍 {f.location}, Batangas City</div>
                  </div>
                </div>
                <div className="uc-card-right">
                  <div className="uc-badge" style={{ color: isActuallyLive ? cfg.color : "var(--text-3)", background: isActuallyLive ? cfg.bg : "rgba(255,255,255,0.04)" }}>
                    {isActuallyLive ? cfg.label : "OFFLINE"}
                  </div>
                </div>
              </div>

              <div className={`uc-stats-row ${ed ? "uc-stats-editing" : "uc-stats-4 uc-stats-live"}`}>
                <div className="uc-stat">
                  <span className="uc-stat-label">Water Level</span>
                  <span className="uc-stat-val" style={{ color: isActuallyLive ? cfg.color : "var(--text-3)" }}>
                    {isActuallyLive ? formatWaterLevel(f.waterLevel, unitPreference) : "—"}
                  </span>
                </div>
                <div className="uc-stat">
                  <span className="uc-stat-label">Coordinates</span>
                  <span className="uc-stat-val" style={{ fontFamily:"var(--mono)", fontSize:10 }}>{fmtCoord(f.lat)}, {fmtCoord(f.lng)}</span>
                </div>
                <div className="uc-stat uc-stat-wide">
                  <span className="uc-stat-label">Barangay</span>
                  <span className="uc-stat-val">{f.barangay ? f.barangay.replace(/^Barangay\s+/i, "") : "—"}</span>
                </div>
                <div className="uc-stat uc-stat-wide">
                  <span className="uc-stat-label">Installed</span>
                  {ed ? (
                    <CustomDatePicker
                      value={installedTextToIso(ed.installedDate)}
                      placeholder="Select date"
                      onChange={iso => setEditing(prev => ({ ...prev, [f.id]: { ...prev[f.id], installedDate: isoToInstalledText(iso) } }))} />
                  ) : <span className="uc-stat-val">{localData.installedDate || "—"}</span>}
                </div>
                <div className="uc-stat" style={{ flex: 1 }}>
                  <span className="uc-stat-label">Hardware Technician</span>
                  {ed ? (
                    <input className="uc-inline-input" value={ed.hw_technician}
                      onChange={e => setEditing(prev => ({ ...prev, [f.id]: { ...prev[f.id], hw_technician: e.target.value } }))} />
                  ) : <span className="uc-stat-val">{localData.hw_technician}</span>}
                </div>
                <div className="uc-stat" style={{ flex: 1 }}>
                  <span className="uc-stat-label">Software Technician</span>
                  {ed ? (
                    <input className="uc-inline-input" value={ed.sw_technician}
                      onChange={e => setEditing(prev => ({ ...prev, [f.id]: { ...prev[f.id], sw_technician: e.target.value } }))} />
                  ) : <span className="uc-stat-val">{localData.sw_technician}</span>}
                </div>
              </div>

              <div className="uc-desc-section">
                <div className="uc-desc-header">
                  <span className="uc-thr-label">Station Description</span>
                  {canControl && !ed && (
                    <button className="uc-edit-btn" onClick={() => startEdit(f.id)}>✎ Edit</button>
                  )}
                  {canControl && ed && (
                    <div style={{ display:"flex", gap:6 }}>
                      <button className="uc-edit-btn" onClick={() => cancelEdit(f.id)}>Cancel</button>
                      <button className="uc-save-info-btn" onClick={() => saveInfo(f.id)}>{infoSaving[f.id] ? <span className="btn-spinner" /> : "Save"}</button>
                    </div>
                  )}
                </div>
                {ed ? (
                  <textarea className="uc-desc-textarea" rows={3} value={ed.description}
                    onChange={e => setEditing(prev => ({ ...prev, [f.id]: { ...prev[f.id], description: e.target.value } }))} />
                ) : <div className="uc-description">{localData.description}</div>}
                {infoError[f.id] && <div className="settings-error" style={{ fontSize: 11, marginTop: 4 }}>{infoError[f.id]}</div>}
              </div>

              {canControl && (
                <div className="uc-thr-section">
                  <div className="uc-thr-label">Alert Thresholds</div>
                  <div className="uc-thr-row">
                    <div className="uc-thr-field">
                      <label className="uc-thr-field-label"><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "#f97316", marginRight: 6, verticalAlign: "middle" }} />Warning ({unitPreference})</label>
                      <div className="uc-thr-stepper">
                        <button type="button" className="uc-thr-step-btn"
                          disabled={!isActuallyLive || thr.warning <= 100}
                          onClick={() => { setThrError(p => ({ ...p, [f.id]: "" })); setThr(prev => ({ ...prev, [f.id]: { ...prev[f.id], warning: prev[f.id].warning - 100 } })); }}>
                          −
                        </button>
                        <span className="uc-thr-step-val">{formatWaterLevel(thr.warning, unitPreference)}</span>
                        <button type="button" className="uc-thr-step-btn"
                          disabled={!isActuallyLive || thr.warning >= Math.min(300, thr.danger - 100)}
                          onClick={() => { setThrError(p => ({ ...p, [f.id]: "" })); setThr(prev => ({ ...prev, [f.id]: { ...prev[f.id], warning: prev[f.id].warning + 100 } })); }}>
                          +
                        </button>
                      </div>
                    </div>
                    <div className="uc-thr-field">
                      <label className="uc-thr-field-label"><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "#ef4444", marginRight: 6, verticalAlign: "middle" }} />Critical ({unitPreference})</label>
                      <div className="uc-thr-stepper">
                        <button type="button" className="uc-thr-step-btn"
                          disabled={!isActuallyLive || thr.danger <= Math.max(200, thr.warning + 100)}
                          onClick={() => { setThrError(p => ({ ...p, [f.id]: "" })); setThr(prev => ({ ...prev, [f.id]: { ...prev[f.id], danger: prev[f.id].danger - 100 } })); }}>
                          −
                        </button>
                        <span className="uc-thr-step-val">{formatWaterLevel(thr.danger, unitPreference)}</span>
                        <button type="button" className="uc-thr-step-btn"
                          disabled={!isActuallyLive || thr.danger >= 600}
                          onClick={() => { setThrError(p => ({ ...p, [f.id]: "" })); setThr(prev => ({ ...prev, [f.id]: { ...prev[f.id], danger: prev[f.id].danger + 100 } })); }}>
                          +
                        </button>
                      </div>
                    </div>
                    <button className="uc-thr-save" disabled={!isActuallyLive || !thrDirty} onClick={() => {
                      const thr = thresholds[f.id];
                      if (!thr.warning || thr.warning < 100 || thr.warning % 100 !== 0) {
                        setThrError(p => ({ ...p, [f.id]: "Warning must be a multiple of 100 and at least 100cm." })); return;
                      }
                      if (!thr.danger || thr.danger > 600 || thr.danger % 100 !== 0) {
                        setThrError(p => ({ ...p, [f.id]: "Danger must be a multiple of 100 and at most 600cm." })); return;
                      }
                      if (thr.danger < thr.warning + 100) {
                        setThrError(p => ({ ...p, [f.id]: "Danger must be at least Warning + 100cm." })); return;
                      }
                      setThrError(p => ({ ...p, [f.id]: "" }));
                      setThrConfirm(f.id);
                    }}>Save</button>
                  </div>
                  {thrError[f.id] && <div className="settings-error" role="alert">{thrError[f.id]}</div>}
                  {!isActuallyLive && <div className="uc-thr-note">Available when FEWS 1 is live</div>}
                  {isActuallyLive && thrDirty && <div className="uc-thr-note uc-thr-note-dirty">Unsaved changes</div>}
                </div>
              )}
            </div>
          );
        })}

        <div style={{ fontSize: 9, fontWeight: 700, color: "var(--text-3)", letterSpacing: "0.08em", textTransform: "uppercase", marginTop: 8 }}>
          Manual · {manualFewsOnly.length}
        </div>

        {manualFewsOnly.map(m => (
          <ManualFewsCard
            key={m.id}
            m={m}
            canControl={canControl}
            token={token}
            manualEditing={manualEditing}
            setManualEditing={setManualEditing}
            manualSaving={manualSaving}
            setManualSaving={setManualSaving}
            manualError={manualError}
            setManualError={setManualError}
            onSaved={onManualUnitSaved}
          />
        ))}
      </div>
    </>
  );
}

// ─── FILTER DROPDOWN ──────────────────────────────────────────────────────────
function FilterDropdown({ label, options, value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();

  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleScroll = () => setOpen(false);
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [open]);

  const selected     = options.find(o => o.value === value);
  const displayLabel = selected ? selected.label : label;
  const isFiltered   = value !== options[0]?.value;

  return (
    <div className="fdd-wrap" ref={ref}>
      <button
        type="button"
        className={`fdd-trigger ${isFiltered ? "fdd-trigger-active" : ""} ${open ? "fdd-trigger-open" : ""}`}
        onClick={() => setOpen(o => !o)}
      >
        <span className="fdd-label">{displayLabel}</span>
        <svg className="fdd-chevron" width="10" height="6" viewBox="0 0 10 6" fill="none">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && (
        <div className="fdd-menu">
          {options.map(opt => (
            <button key={opt.value} type="button"
              className={`fdd-item ${opt.value === value ? "fdd-item-selected" : ""}`}
              onClick={() => { onChange(opt.value); setOpen(false); }}>
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── DATE RANGE FILTER ────────────────────────────────────────────────────────
function DateRangeFilter({ from, to, onChange, emptyLabel = "All Dates" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  const today = new Date();
  const [viewYear, setViewYear]   = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleScroll = () => setOpen(false);
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [open]);

  const prevMonth = () => { if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1); } else setViewMonth(m => m - 1); };
  const nextMonth = () => { if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1); } else setViewMonth(m => m + 1); };
  const toIso = (d) => `${viewYear}-${String(viewMonth + 1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
  const fmt = (iso) => { if (!iso) return null; const d = new Date(iso + "T00:00:00"); return `${MONTHS[d.getMonth()].slice(0,3)} ${d.getDate()}`; };

  const handleDayClick = (day) => {
    const iso = toIso(day);
    if (!from && !to) { onChange({ from: iso, to: iso }); }
    else if (from && to && from === to) {
      if (iso === from) { onChange({ from: "", to: "" }); }
      else { const [a, b] = iso < from ? [iso, from] : [from, iso]; onChange({ from: a, to: b }); setOpen(false); }
    } else { onChange({ from: iso, to: iso }); }
  };

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDay    = new Date(viewYear, viewMonth, 1).getDay();
  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const hasFilter = from || to;
  const isSingle  = from && to && from === to;
  let displayLabel = emptyLabel;
  if (isSingle) displayLabel = fmt(from);
  else if (from && to) displayLabel = `${fmt(from)} — ${fmt(to)}`;

  return (
    <div className="fdd-wrap drf-wrap" ref={ref}>
      <button type="button" className={`fdd-trigger ${hasFilter ? "fdd-trigger-active" : ""} ${open ? "fdd-trigger-open" : ""}`}
       onClick={() => setOpen(o => !o)}>
        <span className="fdd-icon" style={{ display: "inline-flex" }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
        </span>
        <span className="fdd-label">{displayLabel}</span>
        <svg className="fdd-chevron" width="10" height="6" viewBox="0 0 10 6" fill="none">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && (
        <div className="drf-panel drf-panel-single">
          <div className="mc-header">
            <button className="cdp-nav" type="button" onClick={prevMonth}>‹</button>
            <span className="mc-month-label">{MONTHS[viewMonth]} {viewYear}</span>
            <button className="cdp-nav" type="button" onClick={nextMonth}>›</button>
          </div>
          <div className="cdp-days-header">
            {DAYS_SHORT.map(d => <span key={d} className="cdp-day-label">{d}</span>)}
          </div>
          <div className="cdp-grid">
            {cells.map((day, i) => {
              const iso   = day ? toIso(day) : null;
              const endpt = day && (iso === from || iso === to);
              const inRng = day && from && to && from !== to && iso > from && iso < to;
              return (
                <button key={i} type="button" disabled={!day}
                  className={["cdp-cell", !day ? "cdp-empty" : "", endpt ? "cdp-selected" : "",
                    day && today.getFullYear() === viewYear && today.getMonth() === viewMonth && today.getDate() === day && !endpt ? "cdp-today" : "",
                    inRng ? "mc-in-range" : "",
                    day && iso === from ? "mc-range-from" : "",
                    day && iso === to   ? "mc-range-to"   : "",
                  ].join(" ")}
                  onClick={() => day && handleDayClick(day)}>
                  {day || ""}
                </button>
              );
            })}
          </div>
          <div className="drf-footer">
            <span className="drf-hint">{!hasFilter && "Pick a day"}{isSingle && "Pick another for range"}{from && to && !isSingle && `${fmt(from)} — ${fmt(to)}`}</span>
            {hasFilter && <button className="cdp-clear" type="button" onClick={() => onChange({ from: "", to: "" })}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── SETTINGS PAGE ────────────────────────────────────────────────────────────
function MuDropdown({ value, options, onChange }) {
  const [open, setOpen]       = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 0 });
  const ref        = useRef();
  const triggerRef = useRef();

  useEffect(() => {
    const h = (e) => {
      if (ref.current && !ref.current.contains(e.target) &&
          !(e.target.closest && e.target.closest(".mu-dd-menu-portal"))) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleScroll = () => setOpen(false);
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [open]);

  const toggleOpen = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setMenuPos({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
    setOpen(o => !o);
  };

  const selected = options.find(o => o === value) || value;

  return (
    <div className="mu-dd-wrap" ref={ref}>
      <button
        type="button"
        ref={triggerRef}
        className={`mu-dd-trigger ${open ? "mu-dd-open" : ""}`}
        onClick={toggleOpen}
      >
        <span className="mu-dd-label">{selected}</span>
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none" className="mu-dd-chevron">
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && createPortal(
        <div
          className="mu-dd-menu mu-dd-menu-portal"
          style={{ position: "fixed", top: menuPos.top, left: menuPos.left, minWidth: menuPos.width }}
        >
          {options.map(opt => (
            <button
              key={opt}
              type="button"
              className={`mu-dd-item ${opt === value ? "mu-dd-item-selected" : ""}`}
              onClick={() => { onChange(opt); setOpen(false); }}
            >
              {opt}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

// Flat line icons for the Settings page (same style as the sidebar icons)
const svgIcon = (children, size = 15) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const SETTINGS_ICONS = {
  mail:   svgIcon(<><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></>, 18),
  lock:   svgIcon(<><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></>, 18),
  phone:  svgIcon(<><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></>, 18),
  user:   svgIcon(<><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></>, 22),
  push_enabled:   svgIcon(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>),
  audio_enabled:  svgIcon(<><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></>),
  banner_enabled: svgIcon(<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></>),
  ticker_enabled: svgIcon(<><line x1="3" y1="21" x2="21" y2="21"/><rect x="5" y="12" width="4" height="9"/><rect x="15" y="4" width="4" height="17"/></>),
  ruler:  svgIcon(<><rect x="2" y="8" width="20" height="8" rx="1"/><line x1="6" y1="8" x2="6" y2="12"/><line x1="10" y1="8" x2="10" y2="11"/><line x1="14" y1="8" x2="14" y2="12"/><line x1="18" y1="8" x2="18" y2="11"/></>),
  // 22px versions for the confirm popups
  m_bell:     svgIcon(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>, 22),
  m_bell_off: svgIcon(<><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></>, 22),
  m_ruler:    svgIcon(<><rect x="2" y="8" width="20" height="8" rx="1"/><line x1="6" y1="8" x2="6" y2="12"/><line x1="10" y1="8" x2="10" y2="11"/><line x1="14" y1="8" x2="14" y2="12"/><line x1="18" y1="8" x2="18" y2="11"/></>, 22),
  m_trash:    svgIcon(<><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></>, 22),
  m_siren:    svgIcon(<><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></>, 22),
  m_warn:     svgIcon(<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></>, 22),
};

const NOTIF_COPY = {
  push_enabled:   { on: "Push notifications will be sent to you for CRITICAL water level events.",
                    off: "You will no longer receive push notifications for CRITICAL water level events." },
  audio_enabled:  { on: "The siren sound will play on the dashboard while an alert is active.",
                    off: "The siren sound will no longer play on the dashboard while an alert is active." },
  banner_enabled: { on: "The scrolling red banner will be shown during CRITICAL events.",
                    off: "The scrolling red banner will no longer be shown during CRITICAL events." },
  ticker_enabled: { on: "The rolling 5-hour reading ticker will be shown on the dashboard.",
                    off: "The rolling 5-hour reading ticker will be hidden from the dashboard." },
};

function SettingsPage({ userRole, userName, user, onUserUpdate, token, addLog }) {
  const [showEmail, setShowEmail]           = useState(false);
  const [showPassword, setShowPassword]     = useState(false);
  const [showPhone, setShowPhone]           = useState(false);
  const [showAddUser, setShowAddUser]       = useState(false);
  const [smsSaving, setSmsSaving]           = useState({});
  const [confirmSms, setConfirmSms]         = useState(null);
  const [users, setUsers]                   = useState([]);
  const [loadingUsers, setLoadingUsers]     = useState(false);
  const [loadUsersError, setLoadUsersError] = useState(false);
  const [actionError, setActionError]       = useState("");
  const [drafts, setDrafts]                 = useState({});
  const [confirmSave, setConfirmSave]         = useState(null);
  const [confirmSaveLoading, setConfirmSaveLoading] = useState(false);
  const [confirmRemove, setConfirmRemove]   = useState(null);
  const [confirmNotif, setConfirmNotif]               = useState(null);
  const [confirmNotifLoading, setConfirmNotifLoading] = useState(false);
  const [confirmUnit, setConfirmUnit]                 = useState(null);
  const [confirmUnitLoading, setConfirmUnitLoading]   = useState(false);

  const isAdmin = userRole === "Admin";

  const handleNotifToggle = async (key, newVal) => {
    setConfirmNotifLoading(true);
    try {
      const res = await authFetch(`${API_BASE}/users/me/notifications`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ [key]: newVal }),
      });
      if (res.ok) {
        onUserUpdate(normalizeUser({ ...user, [key]: newVal }));

        // Push toggled off — actively unsubscribe this browser, not just the DB flag
        if (key === "push_enabled" && newVal === false && 'serviceWorker' in navigator) {
          try {
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            if (sub) {
              await sub.unsubscribe();
              await authFetch(`${API_BASE}/push/unsubscribe`, {
                method:  "DELETE",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body:    JSON.stringify({ subscription: sub.toJSON() }),
              });
            }
          } catch (e) {
            console.warn('[PUSH] Unsubscribe failed:', e);
          }
        }
      } else {
        setActionError("Failed to update alert preference. Try again.");
      }
    } catch (err) {
      if (err?.message !== "Unauthorized") setActionError("Failed to update alert preference. Try again.");
    }
    setConfirmNotifLoading(false);
    setConfirmNotif(null);
  };

  const handleUnitChange = async (newUnit) => {
    setConfirmUnitLoading(true);
    try {
      const res = await authFetch(`${API_BASE}/users/me/display`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ unit_preference: newUnit }),
      });
      if (res.ok) {
        onUserUpdate(normalizeUser({ ...user, unit_preference: newUnit }));
      } else {
        setActionError("Failed to update measurement unit. Try again.");
      }
    } catch (err) {
      if (err?.message !== "Unauthorized") setActionError("Failed to update measurement unit. Try again.");
    }
    setConfirmUnitLoading(false);
    setConfirmUnit(null);
  };
  
  useEffect(() => {
    setLoadingUsers(true);
    setLoadUsersError(false);
    authFetch(`${API_BASE}/users`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json())
      .then(data => { setUsers(Array.isArray(data) ? data : []); })
      .catch(() => setLoadUsersError(true))
      .finally(() => setLoadingUsers(false));
  }, [token]);

  // Pull to refresh: silently refetch the user list (no "Loading users…" flash, unsaved role/department picks stay)
  useEffect(() => {
    const onPull = () => {
      authFetch(`${API_BASE}/users`, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json())
        .then(data => { if (Array.isArray(data)) setUsers(data); })
        .catch(() => {});
    };
    window.addEventListener("fews:refresh", onPull);
    return () => window.removeEventListener("fews:refresh", onPull);
  }, [token]);

  useEffect(() => {
    setUsers(prev => prev.map(u => u.id === user.id ? { ...u, name: user.name, photo: user.photo } : u));
  }, [user.name, user.photo]);

  const getDraft    = (u) => drafts[u.id] || { role: u.role, department: u.department };
  const handleDraft = (id, key, val) => setDrafts(prev => ({ ...prev, [id]: { ...getDraft(users.find(u => u.id === id)), [key]: val } }));

  const doSave = async () => {
    const u = confirmSave;
    const d = getDraft(u);
    setConfirmSaveLoading(true);
    try {
      const res = await authFetch(`${API_BASE}/users/${u.id}`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify(d),
      });
      if (res.ok) {
        if (d.role !== u.role) addLog({ station: "System", type: "system", message: `${u.name}'s role has been changed from ${u.role} to ${d.role} by ${userName}` });
        if (d.department !== u.department) addLog({ station: "System", type: "system", message: `${u.name}'s department has been changed from ${u.department} to ${d.department} by ${userName}` });
        setUsers(prev => prev.map(x => x.id === u.id ? { ...x, ...d } : x));
        setDrafts(prev => { const n={...prev}; delete n[u.id]; return n; });
        if (u.id === user.id) onUserUpdate(normalizeUser({ ...user, ...d }));
        setConfirmSaveLoading(false);
        setConfirmSave(null);
      } else {
        setActionError("Failed to save changes. Try again.");
        setConfirmSaveLoading(false);
        setConfirmSave(null);
      }
    } catch (err) {
      if (err?.message !== "Unauthorized") setActionError("Failed to save changes. Try again.");
      setConfirmSaveLoading(false);
      setConfirmSave(null);
    }
  };

  const doRemove = async () => {
    const u = confirmRemove;
    try {
      const res = await authFetch(`${API_BASE}/users/${u.id}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        addLog({
          station: "System", type: "system",
          message: `User ${u.name} (${u.role}, ${u.department}) has been removed from the system`,
        });
        setUsers(prev => prev.filter(x => x.id !== u.id));
      } else {
        setActionError("Failed to remove user. Try again.");
      }
    } catch (err) {
      if (err?.message !== "Unauthorized") setActionError("Failed to remove user. Try again.");
    }
    setConfirmRemove(null);
  };

  const doAdd = (newUser) => { setUsers(prev => [...prev, newUser]); setActionError(""); };

  const handleSmsToggle = async (userId, newVal) => {
    setSmsSaving(p => ({ ...p, [userId]: true }));
    try {
      const res = await authFetch(`${API_BASE}/users/${userId}/sms`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ sms_enabled: newVal }),
      });
      if (res.ok) {
        const target = users.find(u => u.id === userId);
        setUsers(prev => prev.map(u => u.id === userId ? { ...u, sms_enabled: newVal } : u));
        if (userId === user.id) onUserUpdate(normalizeUser({ ...user, sms_enabled: newVal }));
        addLog({
          station: "System", type: "system",
          message: `SMS alerts for ${target?.name || "user"} have been ${newVal ? "enabled" : "disabled"} by ${userName}`,
        });
      } else {
        setActionError("Failed to update SMS setting. Try again.");
      }
    } catch (err) {
      if (err?.message !== "Unauthorized") setActionError("Failed to update SMS setting. Try again.");
    }
    setSmsSaving(p => ({ ...p, [userId]: false }));
  };

  return (
    <>
      {showAddUser  && <AddUserModal onAdd={doAdd} onClose={() => setShowAddUser(false)} token={token} addLog={addLog} />}
      {showEmail    && <ChangeEmailModal
        onClose={() => setShowEmail(false)}
        token={token} user={user} addLog={addLog}
        onEmailChanged={(newEmail) => {
          onUserUpdate(normalizeUser({ ...user, email: newEmail }));
          setUsers(prev => prev.map(u => u.id === user.id ? { ...u, email: newEmail } : u));
        }} />}
      {showPassword && <ChangePasswordModal
        onClose={() => setShowPassword(false)}
        token={token} user={user} addLog={addLog} />}
      {showPhone && <ChangePhoneModal
        onClose={() => setShowPhone(false)}
        token={token} user={user} addLog={addLog}
        onPhoneChanged={(newPhone) => {
          onUserUpdate(normalizeUser({ ...user, phone: newPhone }));
          setUsers(prev => prev.map(u => u.id === user.id ? { ...u, phone: newPhone } : u));
        }} />}
      {confirmSms && <ConfirmModal
        icon={confirmSms.newVal ? SETTINGS_ICONS.m_bell : SETTINGS_ICONS.m_bell_off}
        iconColor={confirmSms.newVal ? "var(--green)" : "var(--red)"}
        title={confirmSms.newVal ? `Enable SMS for ${confirmSms.name}?` : `Disable SMS for ${confirmSms.name}?`}
        message={confirmSms.newVal ? `${confirmSms.name} will receive SMS alerts on CRITICAL events.` : `${confirmSms.name} will no longer receive SMS alerts.`}
        confirmLabel={confirmSms.newVal ? "Yes, Enable" : "Yes, Disable"}
        confirmColor={confirmSms.newVal ? "var(--green)" : "var(--red)"}
        onConfirm={() => { handleSmsToggle(confirmSms.userId, confirmSms.newVal); setConfirmSms(null); }}
        onCancel={() => setConfirmSms(null)} />}
      {confirmNotif && <ConfirmModal
        icon={confirmNotif.newVal ? SETTINGS_ICONS.m_bell : SETTINGS_ICONS.m_bell_off}
        iconColor={confirmNotif.newVal ? "var(--green)" : "var(--red)"}
        title={confirmNotif.newVal ? `Enable ${confirmNotif.label}?` : `Disable ${confirmNotif.label}?`}
        message={NOTIF_COPY[confirmNotif.key]?.[confirmNotif.newVal ? "on" : "off"] || (confirmNotif.newVal ? `${confirmNotif.label} will be enabled.` : `${confirmNotif.label} will be disabled.`)}
        confirmLabel={confirmNotif.newVal ? "Yes, Enable" : "Yes, Disable"}
        confirmColor={confirmNotif.newVal ? "var(--green)" : "var(--red)"}
        confirmLoading={confirmNotifLoading}
        onConfirm={() => handleNotifToggle(confirmNotif.key, confirmNotif.newVal)}
        onCancel={() => { if (!confirmNotifLoading) setConfirmNotif(null); }} />}
      {confirmUnit && <ConfirmModal
        icon={SETTINGS_ICONS.m_ruler}
        iconColor="var(--blue)"
        title={`Switch display unit to ${confirmUnit}?`}
        message="This changes how water levels appear across the dashboard for your account only."
        confirmLabel="Yes, Switch"
        confirmLoading={confirmUnitLoading}
        onConfirm={() => handleUnitChange(confirmUnit)}
        onCancel={() => { if (!confirmUnitLoading) setConfirmUnit(null); }} />}
      {confirmSave   && <ConfirmModal icon={SETTINGS_ICONS.user} iconColor="var(--blue)" title={`Save Changes for ${confirmSave.name}?`} message={`Role → ${getDraft(confirmSave).role} · Department → ${getDraft(confirmSave).department}`} confirmLabel="Yes, Save" confirmLoading={confirmSaveLoading} onConfirm={doSave} onCancel={() => { if (!confirmSaveLoading) setConfirmSave(null); }} />}
      {confirmRemove && <ConfirmModal icon={SETTINGS_ICONS.m_trash} iconColor="var(--red)" title={`Remove ${confirmRemove.name}?`} message={`This will permanently remove ${confirmRemove.name} from the system.`} confirmLabel="Yes, Remove" confirmColor="var(--red)" onConfirm={doRemove} onCancel={() => setConfirmRemove(null)} />}
      <div className="page-body">

        <div className="page-card">
          <div className="page-card-title">Account</div>
          <div className="page-card-sub">Manage your login credentials.</div>
          <div className="settings-action-row">
            <button className="settings-action-btn" onClick={() => setShowEmail(true)}>
              <span className="sa-icon">{SETTINGS_ICONS.mail}</span><div className="sa-text"><div className="sa-label">Change Email</div><div className="sa-sub">Update your account email address</div></div><span className="sa-arrow">›</span>
            </button>
            <button className="settings-action-btn" onClick={() => setShowPassword(true)}>
              <span className="sa-icon">{SETTINGS_ICONS.lock}</span><div className="sa-text"><div className="sa-label">Change Password</div><div className="sa-sub">Update your login password</div></div><span className="sa-arrow">›</span>
            </button>
            <button className="settings-action-btn" onClick={() => setShowPhone(true)}>
              <span className="sa-icon">{SETTINGS_ICONS.phone}</span><div className="sa-text"><div className="sa-label">Change Phone Number</div><div className="sa-sub">Update your SMS notification number</div></div><span className="sa-arrow">›</span>
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="page-card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
              <div>
                <div className="page-card-title">Manage Users</div>
                <div className="page-card-sub" style={{ marginBottom: 0 }}>Update roles and departments for all system users.</div>
              </div>
              <button className="mu-add-btn" onClick={() => setShowAddUser(true)} title="Add new user">
                <span style={{ fontSize: 16, lineHeight: 1, marginRight: 5 }}>+</span><span className="mu-add-label">Add User</span>
              </button>
            </div>
            {loadingUsers ? (
              <div style={{ color: "var(--text-3)", fontSize: 12, padding: "12px 0" }}>Loading users…</div>
            ) : loadUsersError ? (
              <div style={{ color: "var(--red)", fontSize: 12, padding: "12px 0" }}>⚠️ Failed to load users — check your connection and refresh.</div>
            ) : (
              <>
                {actionError && (
                  <div style={{ color: "var(--red)", fontSize: 12, padding: "8px 12px", background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.2)", borderRadius: 8, marginBottom: 8 }}>
                    ⚠️ {actionError}
                  </div>
                )}
              <div className="mu-list">
                {users.map(u => {
                  const d = getDraft(u); const changed = d.role !== u.role || d.department !== u.department;
                  return (
                    <div key={u.id} className="mu-row">
                      <div className="mu-avatar">
                        <SafeImg src={u.photo} alt={u.name}
                          style={{ width:"100%", height:"100%", borderRadius:"50%", objectFit:"cover" }}
                          fallback={u.name.split(" ").map(w=>w[0]).join("").slice(0,2)} />
                      </div>
                      <div className="mu-info"><div className="mu-name">{u.name}</div><div className="mu-email">{u.email}</div></div>
                      <div className="mu-controls">
                        <MuDropdown
                          value={d.role}
                          options={["Admin", "Operator"]}
                          onChange={val => handleDraft(u.id, "role", val)}
                        />
                        <MuDropdown
                          value={d.department}
                          options={["MIAD", "OPS", "ITSD"]}
                          onChange={val => handleDraft(u.id, "department", val)}
                        />
                        <button className="mu-save-btn" disabled={!changed} onClick={() => setConfirmSave(u)}>Save</button>
                        <button className="mu-remove-btn" onClick={() => setConfirmRemove(u)} title="Remove user" aria-label={`Remove ${u.name}`}>✕</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
            )}
          </div>
        )}

        <div className="page-card">
          <div className="page-card-title">Alert Preferences</div>
          <div className="page-card-sub">Control how you receive alerts from FEWS.</div>
          <div className="settings-toggle-table">
            {[
              { key: "push_enabled",   label: "Push Notifications",   sub: "Browser/phone alerts for CRITICAL events" },
              { key: "audio_enabled",  label: "Alert Sound",           sub: "Play siren audio when an alert is active" },
              { key: "banner_enabled", label: "Critical Alert Banner", sub: "Show the scrolling banner during CRITICAL events" },
              { key: "ticker_enabled", label: "Water Level Ticker",    sub: "Show the rolling 5-hour reading ticker" },
            ].map(({ key, label, sub }) => (
              <div key={key} className="settings-toggle-row">
                <div className="settings-toggle-info">
                  <div className="settings-toggle-label settings-label-icon">{SETTINGS_ICONS[key]}{label}</div>
                  <div className="settings-toggle-sub">{sub}</div>
                </div>
                <button
                  className={`settings-toggle ${user[key] ? "stoggle-on" : "stoggle-off"}`}
                  onClick={() => setConfirmNotif({ key, label, newVal: !user[key] })}
                >
                  {user[key] ? "ON" : "OFF"}
                </button>
              </div>
            ))}
          </div>
        </div>        

        <div className="page-card">
          <div className="page-card-title">Display Preferences</div>
          <div className="page-card-sub">How water levels are shown across the dashboard.</div>
          <div className="settings-toggle-table">
            <div className="settings-toggle-row">
              <div className="settings-toggle-info">
                <div className="settings-toggle-label settings-label-icon">{SETTINGS_ICONS.ruler}Measurement Unit</div>
                <div className="settings-toggle-sub">Thresholds and logs always stay in centimeters.</div>
              </div>
              <MuDropdown
                value={user.unit_preference || "cm"}
                options={["cm", "m", "ft", "in"]}
                onChange={val => setConfirmUnit(val)}
              />
            </div>
          </div>
        </div>

      {isAdmin && (
        <div className="page-card">
          <div className="page-card-title">SMS Notifications</div>
          <div className="page-card-sub">Send SMS alerts to registered operators on CRITICAL events.</div>
          <div className="sms-table">
            <div className="sms-table-header">
              <span>Name</span><span>Role</span><span>Department</span><span>Phone Number</span><span style={{textAlign:"center"}}>Alerts</span>
            </div>
            {(isAdmin ? users : users.filter(u => u.role !== "Admin")).map(u => (
              <div key={u.id} className="sms-table-row">
                <span className="sms-name">
                  {u.name}
                  <span className="sms-phone-inline"> · {u.phone || "—"}</span>
                </span>
                <span className="sms-role-text">{u.role}</span>
                <span style={{ color:"var(--text-2)", fontSize:12 }}>{u.department}</span>
                <span className="sms-phone-col" style={{ color: u.phone ? "var(--text-1)" : "var(--text-3)", fontSize: 12 }}>
                  {u.phone || "—"}
                </span>
                <div style={{ display:"flex", justifyContent:"center" }}>
                  <button
                    className={`settings-toggle ${u.sms_enabled ? "stoggle-on" : "stoggle-off"}`}
                    style={{ minWidth: 48 }}
                    onClick={() => setConfirmSms({ userId: u.id, name: u.name, newVal: !u.sms_enabled })}
                  >
                    {smsSaving[u.id] ? <span className="btn-spinner" style={{ width:10, height:10, borderWidth:1.5 }} /> : u.sms_enabled ? "ON" : "OFF"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      </div>
    </>
  );
}

// ─── TOAST ───────────────────────────────────────────────────────────────────
// Icon tile for the richer toasts (kind: "sent" | "ok" | "error")
function ToastTile({ kind }) {
  const paths = kind === "update" ? (
    <><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></>
  ) : kind === "sent" ? (
    <><path d="M7 18a4.6 4.4 0 0 1 0-9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-1"/><path d="M9 15l3-3l3 3"/><path d="M12 12v9"/></>
  ) : kind === "ok" ? (
    <><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2l4-4"/></>
  ) : (
    <><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></>
  );
  return (
    <span className="toast-tile">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
    </span>
  );
}

function useToast() {
  const [toasts, setToasts] = useState([]);

  // opts (optional): { kind: "sent" | "ok" | "error", detail: "second line" } gives the richer toast with no button
  const showToast = useCallback((msg, persistent = false, opts = null) => {
    const id = Date.now() + Math.random();
    setToasts(prev => {
      // Persistent toasts (the "update available" banner) shouldn't stack —
      // replace any existing persistent toast instead of adding another one.
      const base = persistent ? prev.filter(t => !t.persistent) : prev;
      return [...base, { id, msg, leaving: false, persistent, kind: opts?.kind || null, detail: opts?.detail || "" }];
    });
    if (!persistent) {
      setTimeout(() => {
        setToasts(prev => prev.map(t => t.id === id ? { ...t, leaving: true } : t));
        setTimeout(() => {
          setToasts(prev => prev.filter(t => t.id !== id));
        }, 220);
      }, 3500);
    }
  }, []);

  const dismiss = useCallback((id) => {
    setToasts(prev => prev.map(t => t.id === id ? { ...t, leaving: true } : t));
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 220);
  }, []);

  const ToastContainer = useCallback(() => (
    toasts.length === 0 ? null : (
      <div className="toast-container">
        {toasts.map(t => t.kind ? (
          <div key={t.id} className={`toast toast-rich toast-${t.kind} ${t.persistent ? "toast-rich-persistent" : ""} ${t.leaving ? "toast-leaving" : ""}`}>
            <div className="toast-rich-row">
              <ToastTile kind={t.kind} />
              <div className="toast-rich-text">
                <div className="toast-title">{t.msg}</div>
                {t.detail && <div className="toast-detail">{t.detail}</div>}
              </div>
              {t.persistent && (
                <button className="toast-close toast-refresh-btn" aria-label="Refresh" onClick={async () => {
                  if ('serviceWorker' in navigator) {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map(r => r.unregister()));
                  }
                  if ('caches' in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map(k => caches.delete(k)));
                  }
                  window.location.reload(true);
                }}>↺</button>
              )}
            </div>
            <div className="toast-bar">
              <div className={t.persistent ? "toast-bar-slide" : "toast-bar-fill"} />
            </div>
          </div>
        ) : (
          <div key={t.id} className={`toast ${t.leaving ? "toast-leaving" : ""} ${t.persistent ? "toast-persistent" : ""}`}>
            <span className="toast-icon">{t.persistent ? "🔄" : "⚠"}</span>
            <span className="toast-msg">{t.msg}</span>
            {t.persistent
              ? <button className="toast-close toast-refresh-btn" onClick={async () => {
                  if ('serviceWorker' in navigator) {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map(r => r.unregister()));
                  }
                  if ('caches' in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map(k => caches.delete(k)));
                  }
                  window.location.reload(true);
                }}>↺</button>
              : <button className="toast-close" onClick={() => dismiss(t.id)}>✕</button>
            }
          </div>
        ))}
      </div>
    )
  ), [toasts, dismiss]);
  return { showToast, ToastContainer };
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
// ─── STATION STATUS ───────────────────────────────────────────────────────────
// One row per station for the Station Status card and its expanded table.
// level: 0 = baseline, 1 to 3 = alert level 1 to 3, null = no reading (offline or manual).
const ALERT_LEVEL_CFG = [
  { label: "BASELINE", color: "#e2e8f0" },
  { label: "ALERT 1",  color: "#fde047" },
  { label: "ALERT 2",  color: "#f97316" },
  { label: "ALERT 3",  color: "#ef4444" },
];
const STATION_OFFLINE_COLOR = "#64748b";
const STATION_OK_COLOR      = "#38bdf8";
const STATUS_LEVEL_FROM_KEY = { base: 0, safe: 1, warning: 2, danger: 3 };

const STATUS_KEY = [
  { name: "Baseline",          color: "#e2e8f0" },
  { name: "L1",            color: "#fde047" },
  { name: "L2",            color: "#f97316" },
  { name: "L3",            color: "#ef4444" },
  { name: "Active",   color: STATION_OK_COLOR },
  { name: "Inactive", color: STATION_OFFLINE_COLOR },
];

const STATUS_LEGEND_LIVE = [
  { color: "#e2e8f0", name: "Base",    note: "Steady" },
  { color: "#fde047", name: "Alert 1", note: "Slow blink" },
  { color: "#f97316", name: "Alert 2", note: "Blink" },
  { color: "#ef4444", name: "Alert 3", note: "Fast blink" },
  { color: STATION_OFFLINE_COLOR, name: "Offline", note: "No data" },
];
const STATUS_LEGEND_MANUAL = [
  { color: STATION_OK_COLOR,      name: "Serviceable",   note: "Working" },
  { color: STATION_OFFLINE_COLOR, name: "Unserviceable", note: "Out of service" },
];
const STATUS_FILTERS = [["all", "All"], ["live", "Live"], ["manual", "Manual"], ["alerts", "Alerts"]];

function formatAgo(ts, now) {
  if (!ts) return "—";
  const t = new Date(String(ts).replace(" ", "T").replace(/Z?$/, "Z")).getTime();
  if (Number.isNaN(t)) return "—";
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function buildStatusRows(allFews, isHardwareOnline, thresholds, unit, lastSeenTs) {
  const fmt = (cm) => formatWaterLevel(cm, unit);
  const cutoffs = [getBaselineCutoff(thresholds), thresholds.warning, thresholds.danger];
  return allFews.map((f) => {
    const digits = String(f.name || "").replace(/\D+/g, "");
    if (f.isLive) {
      const online = isHardwareOnline;
      const level  = STATUS_LEVEL_FROM_KEY[getDisplayStatus(f.status, f.waterLevel, online, thresholds)] ?? 1;
      return {
        id: f.id, tile: digits ? `F${digits}` : "?", name: f.name, live: true,
        location: f.location || "—",
        reading:  online ? fmt(f.waterLevel) : "—",
        level:    online ? level : null,
        label:    online ? ALERT_LEVEL_CFG[level].label : "OFFLINE",
        color:    online ? ALERT_LEVEL_CFG[level].color : STATION_OFFLINE_COLOR,
        blink:    online ? level : 0,
        cutoffs:  cutoffs.map(fmt),
        updatedTs: lastSeenTs || null,
        rank:     online ? 3 - level : 4,
      };
    }
    const ok = f.manualStatus === "serviceable";
    return {
      id: f.id, tile: `M${digits}`, name: f.name, live: false,
      location: f.location || "—", reading: "—", level: null,
      label: ok ? "SERVICEABLE" : "UNSERVICEABLE",
      color: ok ? STATION_OK_COLOR : STATION_OFFLINE_COLOR,
      blink: 0, cutoffs: null, rank: ok ? 5 : 6,
    };
  });
}

function statusSummary(rows) {
  const live   = rows.filter(r => r.live);
  const manual = rows.filter(r => !r.live);
  const alerts = live.filter(r => r.level >= 1).length;
  const ok     = manual.filter(r => r.label === "SERVICEABLE").length;
  return `${live.length} live · ${alerts} in alert · ${ok} of ${manual.length} manual serviceable`;
}

function StationStatusCard({ rows, onExpand }) {
  return (
    <div className="card card-battery">
      <div className="card-header ss-head">
        <h2>Station Status</h2>
        <button type="button" className="map-ctrl-btn ss-expand" onClick={() => onExpand(null)}
          title="Expand station status" aria-label="Expand station status">
          <ExpandIcon />
        </button>
      </div>
      <div className="ss-body">
        <div className="ss-summary">{statusSummary(rows)}</div>
        <div className="ss-tiles">
          {rows.map(r => (
            <button key={r.id} type="button"
              className={`ss-tile ${r.blink ? `ss-b${r.blink}` : ""}`}
              style={{ background: r.color, color: r.color === STATION_OFFLINE_COLOR ? "#e2e8f0" : "#0a0a0b" }}
              title={`${r.name} · ${r.location} · ${r.label}`}
              aria-label={`${r.name}, ${r.location}: ${r.label}`}
              onClick={() => onExpand(r.id)}>
              {r.tile}
            </button>
          ))}
        </div>
        <div className="ss-key">
          {STATUS_KEY.map(k => (
            <span key={k.name}><i style={{ background: k.color }} />{k.name}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function StationStatusModal({ rows, focusId, onClose }) {
  const [filter, setFilter] = useState("all");
  const focusRef = useRef(null);
  useLockBodyScroll();
  useEffect(() => { focusRef.current?.scrollIntoView({ block: "center" }); }, []);

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const shown = rows
    .filter(r => filter === "all"
      || (filter === "live" && r.live)
      || (filter === "manual" && !r.live)
      || (filter === "alerts" && r.level >= 1))
    .sort((a, b) => a.rank - b.rank);

  return (
    <div className="ss-overlay" role="dialog" aria-modal="true" aria-label="Station status">
      <div className="ss-shell">
        <div className="ss-top">
          <div>
            <div className="ss-title">Station Status</div>
            <div className="ss-sub">{statusSummary(rows)}</div>
          </div>
          <button type="button" className="map-ctrl-btn" onClick={onClose} title="Close" aria-label="Close">
            <CollapseIcon />
          </button>
        </div>

        <div className="ss-legend">
          <div className="ss-group ss-group-live">
            <div className="ss-group-label">LIVE STATIONS</div>
            <div className="ss-items">
              {STATUS_LEGEND_LIVE.map(l => (
                <div key={l.name} className="ss-item"><i style={{ background: l.color }} /><div><b>{l.name}</b><small>{l.note}</small></div></div>
              ))}
            </div>
          </div>
          <div className="ss-group ss-group-manual">
            <div className="ss-group-label">MANUAL STATIONS</div>
            <div className="ss-items">
              {STATUS_LEGEND_MANUAL.map(l => (
                <div key={l.name} className="ss-item"><i style={{ background: l.color }} /><div><b>{l.name}</b><small>{l.note}</small></div></div>
              ))}
            </div>
          </div>
        </div>

        <div className="ss-filters">
          {STATUS_FILTERS.map(([key, label]) => (
            <button key={key} type="button"
              className={`stats-preset-btn ${filter === key ? "stats-preset-active" : ""}`}
              onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>

        <div className="ss-table">
          <div className="ss-cols">
            <span className="ss-col-station">STATION</span>
            <span className="ss-col-loc">LOCATION</span>
            <span className="ss-col-read">READING</span>
            <span className="ss-col-upd">UPDATED</span>
            <span className="ss-col-group">ALERT STARTS AT</span>
            <span className="ss-col-l1"><i style={{ background: "#fde047" }} />LEVEL 1</span>
            <span className="ss-col-l2"><i style={{ background: "#f97316" }} />LEVEL 2</span>
            <span className="ss-col-l3"><i style={{ background: "#ef4444" }} />LEVEL 3</span>
            <span className="ss-col-status">STATUS</span>
          </div>
          <div className="ss-table-body">
            {shown.length === 0 && <div className="ss-empty">No stations in alert.</div>}
            {shown.map(r => (
              <div key={r.id} ref={r.id === focusId ? focusRef : null}
                className={`ss-row ${r.live ? "" : "ss-row-manual"} ${r.id === focusId ? "ss-row-focus" : ""}`}>
                <div className="ss-name">
                  {r.name}
                  <span className={`ss-kind ${r.live ? "ss-kind-live" : ""}`}>{r.live ? "LIVE" : "manual"}</span>
                </div>
                <div className="ss-loc">{r.location}</div>
                <div className="ss-lvl">{r.reading}</div>
                <div className="ss-upd">{formatAgo(r.updatedTs, now)}</div>
                <div className="ss-lv">
                  {r.cutoffs
                    ? r.cutoffs.map((c, i) => (
                        <span key={i} className={`ss-c ss-c${i + 1}`}
                          style={r.level === i + 1 ? { background: ALERT_LEVEL_CFG[i + 1].color, color: "#0a0a0b", fontWeight: 700 } : undefined}>
                          {c}
                        </span>
                      ))
                    : <span className="ss-none">No sensor, no alert levels</span>}
                </div>
                <div className="ss-st">
                  <span className={`ss-badge ${r.blink ? `ss-p${r.blink}` : ""}`} style={{ "--c": r.color }}>
                    <i />{r.label}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="ss-note">
          <span className="ss-note-full">Each station has its own alert levels. Level 1 to 3 show the reading where each alert starts.</span>
          <span className="ss-note-short">Each station has its own alert levels, shown per row.</span>
        </div>
      </div>
    </div>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(() => {
    try {
      const tok    = getStoredToken();
      const stored = getStoredUser();
      if (!tok || !stored) return false;
      if (isTokenExpired(tok)) {
        clearStoredSession();
        return false;
      }
      const parsed = JSON.parse(stored);
      return !!(parsed && typeof parsed.name === "string" && parsed.name && parsed.role);
    } catch { return false; }
  });
  const [showLogoutModal, setShowLogoutModal]         = useState(false);
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const [sidebarOpen, setSidebarOpen]                 = useState(() => !isMobileViewport());
  const [selectedFEWS, setSelectedFEWS]               = useState(null);
  const [activeNav, setActiveNav]                     = useState(() => {
    return sessionStorage.getItem("activeNav") || "Dashboard";
  });
  const markerRefs = useRef({});
  const dashMapRef = useRef(null);
  const mapCardRef = useRef();
  const [copiedId, setCopiedId] = useState(null);
  // Phone only (CSS decides): which station list groups are expanded
  const [rsbOpen, setRsbOpen] = useState({ live: true, manual: false });
  const focusRafRef = useRef(0); // the running "scroll to station" animation, so it can be cancelled
  const avatarBtnRef = useRef();
  const copiedTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);
  
  // Phone: while the drawer is open it owns one history entry, so the Android back gesture/button
  // (or browser back) closes it instead of leaving the app. Closing it any other way removes that entry.
  useEffect(() => {
    if (!sidebarOpen || !isMobileViewport()) return;
    window.history.pushState({ fewsDrawer: true }, "");
    const onPop = () => setSidebarOpen(false);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (window.history.state?.fewsDrawer) window.history.back();
    };
  }, [sidebarOpen]);

  const [fews1Live, setFews1Live]                 = useState(null);
  const [fews1Connected, setFews1Connected]       = useState(false);
  const [fews1StatusOnline, setFews1StatusOnline] = useState(false);
  const [fews1DataRecent, setFews1DataRecent]     = useState(false);

  const [user, setUser] = useState(() => {
    try {
      const stored = getStoredUser();
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed.name === "string" && typeof parsed.role === "string" && parsed.role) {
          return normalizeUser(parsed);
        }
      }
    } catch {}
    return normalizeUser({});
  });

  const [token, setToken] = useState(() => getStoredToken());
  const [sirens, setSirens] = useState({ 1: false });
  const [manualFews, setManualFews] = useState(() => {
    try {
      const cached = sessionStorage.getItem("manualFews");
      return cached ? JSON.parse(cached) : [];
    } catch { return []; }
  });

  const fetchManualUnits = useCallback((retriesLeft = 1) => {
    if (!token) return;
    authFetch(`${API_BASE}/manual-units`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null)) // null = failed request, not "no manual units"
      .then(rows => {
        if (Array.isArray(rows)) {
          setManualFews(rows);
          try { sessionStorage.setItem("manualFews", JSON.stringify(rows)); } catch {}
        } else if (retriesLeft > 0) {
          // Bad response (likely a cold backend right after redeploy) — retry once shortly after
          setTimeout(() => fetchManualUnits(retriesLeft - 1), 4000);
        }
        // if retries are exhausted, keep whatever's already in state/sessionStorage
        // rather than clobbering it with an empty list
      })
      .catch(() => {
        if (retriesLeft > 0) setTimeout(() => fetchManualUnits(retriesLeft - 1), 4000);
      });
  }, [token]);

  useEffect(() => {
    fetchManualUnits();
    const id = setInterval(fetchManualUnits, 60000);
    return () => clearInterval(id);
  }, [fetchManualUnits]);

  // Pull to refresh: refetch the manual stations too
  useEffect(() => {
    const onPull = () => fetchManualUnits();
    window.addEventListener("fews:refresh", onPull);
    return () => window.removeEventListener("fews:refresh", onPull);
  }, [fetchManualUnits]);
  const pollUnitsNowRef = useRef(null);
  const mapSavedAtRef = useRef(0); // when the user last picked a map (guards against the profile poll flipping it back)
  const [sirenLoading, setSirenLoading] = useState({});
  
  const activeNavRef = useRef(activeNav);
  useEffect(() => { activeNavRef.current = activeNav; }, [activeNav]);

  const sirenAudioRef = useRef(null);
  useEffect(() => {
    if (!sirenAudioRef.current) {
      sirenAudioRef.current = new Audio("/siren.mp3");
      sirenAudioRef.current.loop = true;
    }
    if (sirens[1] && user.audio_enabled && !sirenLoading[1]) {
      sirenAudioRef.current.play().catch(() => {});
    } else {
      sirenAudioRef.current.pause();
      sirenAudioRef.current.currentTime = 0;
    }
  }, [sirens[1], user.audio_enabled, sirenLoading[1]]);
  const [thresholds, setThresholds] = useState({ warning: 200, danger: 300 });
  const [thresholdsLoaded, setThresholdsLoaded] = useState(false); // false until /units has answered once
  const [fews1Info, setFews1Info] = useState({});
  const { showToast, ToastContainer: AppToastContainer } = useToast();

  // Re-fetches the data. The open page (Logs, Statistics...) listens for this event and refetches its own.
  const refreshData = useCallback(() => {
    window.dispatchEvent(new Event("fews:refresh"));
    fetch(`${API_BASE}/data/latest`)
      .then(r => r.json())
      .then(data => { if (data.fews_1) setFews1Live(data.fews_1); })
      .catch(() => {});
    fetch(`${API_BASE}/data/history`)
      .then(r => r.json())
      .then(rows => {
        if (!Array.isArray(rows)) return;
        const GAP_THRESHOLD = 45 * 60 * 1000;
        const rawTimestamps = rows.map(r => new Date(r.timestamp.replace(" ","T").replace(/Z?$/,"Z")).getTime());
        const rawValues     = rows.map(r => r.water_level_cm);
        const rawLabels     = rows.map(r =>
          new Intl.DateTimeFormat("en-PH", {
            timeZone:"Asia/Manila", hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false,
          }).format(new Date(r.timestamp.replace(" ","T").replace(/Z?$/,"Z")))
        );
        const positions = [], values = [], exactLabels = [];
        for (let i = 0; i < rawTimestamps.length; i++) {
          if (i > 0 && rawTimestamps[i] - rawTimestamps[i-1] > GAP_THRESHOLD) {
            positions.push(rawTimestamps[i-1]+1000); values.push(null); exactLabels.push("");
          }
          positions.push(rawTimestamps[i]); values.push(rawValues[i]); exactLabels.push(rawLabels[i]);
        }
        setHistoryData({ positions, values, exactLabels });
      })
      .catch(() => {});
    if (pollUnitsNowRef.current) pollUnitsNowRef.current();
  }, []);

  // Pull: if a new frontend build exists, clear the caches and reload (same steps as the update toast).
  // Otherwise just refresh the data. Any failure falls back to a plain data refresh.
  const handlePullRefresh = useCallback(async () => {
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          const before = reg.active;
          await reg.update();
          if (reg.installing || reg.waiting || (reg.active && reg.active !== before)) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map(r => r.unregister()));
            if ("caches" in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map(k => caches.delete(k)));
            }
            window.location.reload();
            return;
          }
        }
      }
    } catch {
      // no service worker, offline, or the check failed: fall through to the data refresh
    }
    refreshData();
  }, [refreshData]);

  const { PullIndicator } = usePullToRefresh(handlePullRefresh);

  useEffect(() => {
    if (!isLoggedIn) return;
    let currentVersion = null;

    const checkVersion = async () => {
      try {
        const res = await fetch(`${API_BASE}/version`);
        if (!res.ok) return;
        const data = await res.json();
        if (!data.deployed_at) return;
        if (currentVersion === null) {
          currentVersion = data.deployed_at;
        } else if (data.deployed_at !== currentVersion) {
          currentVersion = data.deployed_at;

          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg?.waiting) {
              reg.waiting.postMessage('SKIP_WAITING');
              navigator.serviceWorker.addEventListener('controllerchange', () => {
                window.location.reload();
              }, { once: true });
              showToast("CDRRMO FEWS Dashboard has been updated.", true, { kind: "update", detail: "Refresh to get the latest version." });
              return;
            }
          }

          showToast("CDRRMO FEWS Dashboard has been updated.", true, { kind: "update", detail: "Refresh to get the latest version." });
        }
      } catch {
        // ignore
      }
    };

    checkVersion();
    const id = setInterval(checkVersion, 60000);
    return () => clearInterval(id);
  }, [isLoggedIn]);

  useEffect(() => {
    if (!token) return;
    let timeoutId = null;
    let failCount = 0;
    let loadedOnce = false; // until the first good answer, fetch on every page

    const pollUnits = () => {
        if (loadedOnce && activeNavRef.current !== "Dashboard") {
            timeoutId = setTimeout(pollUnits, 15000);
            return;
        }
        fetch(`${API_BASE}/units`, { headers: { Authorization: `Bearer ${token}` } })
            .then(r => r.ok ? r.json() : null)
            .then(rows => {
                if (!Array.isArray(rows)) return;
                failCount = 0;

                const sirenMap = {};
                rows.forEach(row => {
                    const f = [{ id: 1, deviceId: "fews_1" }].find(x => "fews_" + x.id === row.device_id);
                    if (f) sirenMap[f.id] = row.siren_state ?? false;
                });
                setSirens(prev => {
                  const next = { ...prev };
                  Object.entries(sirenMap).forEach(([id, val]) => {
                    next[id] = val;
                  });
                  return next;
                });

                const fews1Row = rows.find(r => r.device_id === "fews_1");
                if (fews1Row) {
                    setThresholds({
                        warning: fews1Row.threshold_warning ?? 200,
                        danger:  fews1Row.threshold_danger  ?? 300,
                    });
                    loadedOnce = true;
                    setThresholdsLoaded(true);
                    setFews1Info({
                        description:   fews1Row.description,
                        installed_date: fews1Row.installed_date,
                        hw_technician: fews1Row.hw_technician,
                        sw_technician: fews1Row.sw_technician,
                    });
                }
            })
            .catch(() => { failCount += 1; })
            .finally(() => {
                const delay = failCount === 0 ? 15000 : failCount <= 2 ? 30000 : 45000;
                timeoutId = setTimeout(pollUnits, delay);
            });
    };

    pollUnitsNowRef.current = () => {
        if (timeoutId) clearTimeout(timeoutId);
        pollUnits();
    };

    pollUnits();
    return () => {
        if (timeoutId) clearTimeout(timeoutId);
        pollUnitsNowRef.current = null;
    };
}, [token]);

  const [todayStats, setTodayStats] = useState({});

  useEffect(() => {
    let timeoutId = null;
    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/data/today-range`);
        if (res.ok) {
          const data = await res.json();
          setTodayStats(data);
        }
      } catch {
        // silent — retries next tick
      } finally {
        timeoutId = setTimeout(poll, 60000);
      }
    };
    poll();
    return () => { if (timeoutId) clearTimeout(timeoutId); };
  }, []);

  // ── Poll own profile every 30s to sync alert preferences across devices ──
  useEffect(() => {
    if (!token || !user?.name) return;
    let timeoutId = null;

    const pollProfile = async () => {
      try {
        const res = await authFetch(`${API_BASE}/users`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const rows = await res.json();
          const me = Array.isArray(rows) ? rows.find(u => u.email === user.email) : null;
          if (me) {
            setUser(prev => {
              const merged = normalizeUser({
                ...prev,
                push_enabled:     me.notif_push_enabled,
                audio_enabled:    me.notif_audio_enabled,
                banner_enabled:   me.notif_banner_enabled,
                ticker_enabled:   me.notif_ticker_enabled,
                unit_preference:  me.unit_preference,
                // keep a choice made in the last 20s; otherwise take the saved one
                map_preference:   Date.now() - mapSavedAtRef.current > 20000
                                    ? (me.map_preference || prev.map_preference)
                                    : prev.map_preference,
              });
              getStorage().setItem("user", JSON.stringify(merged));
              return merged;
            });
          }
        }
      } catch {
        // silent — retries next tick
      } finally {
        timeoutId = setTimeout(pollProfile, 60000);
      }
    };

    pollProfile();
    return () => { if (timeoutId) clearTimeout(timeoutId); };
  }, [token, user.email]);

  const [historyData, setHistoryData] = useState({ positions: [], values: [], exactLabels: [] });
  const [hadDataBefore, setHadDataBefore] = useState(() => {
  return sessionStorage.getItem("fews1_had_data") === "true";
});

  const [chartNow, setChartNow] = useState(() => Date.now());
  const [showTicker, setShowTicker]     = useState(false);
  const [tickerLeaving, setTickerLeaving] = useState(false);
  const [tickerOffset, setTickerOffset]   = useState(0);
  useEffect(() => {
    const id = setInterval(() => setChartNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!historyData?.values?.length) return;

    const WINDOW = 80; // seconds — duration of 2 full loops
    const INTERVAL = 30 * 60; // 30 minutes in seconds

    const tick = () => {
      const now = new Date();
      const totalSecs = now.getMinutes() * 60 + now.getSeconds();
      const secsIntoBoundary = totalSecs % INTERVAL;
      const shouldShow = secsIntoBoundary < WINDOW;

      setShowTicker(prevShow => {
        if (shouldShow && !prevShow) {
          // Just entered the window — set offset ONCE, then never touch it again
          setTickerOffset(secsIntoBoundary);
          setTickerLeaving(false);
        } else if (!shouldShow && prevShow) {
          // Just left the window
          setTickerLeaving(false);
          setTickerOffset(0);
        }
        return shouldShow;
      });
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [historyData?.values?.length]);

  const userNameRef = useRef(user.name);
  useEffect(() => { userNameRef.current = user.name; }, [user.name]);

  const addLog = useCallback(async ({ station, type, message }) => {
    const tok = sessionStorage.getItem("token") || token;
    if (!tok) return;
    try {
      await fetch(`${API_BASE}/logs`, {
        method:  "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ station, type, message, user_name: userNameRef.current }),
      });
    } catch {
      // Silently ignore
    }
  }, [token]);

  const handleLogin = (role) => {
    try {
      const stored = getStoredUser();
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed.name === "string" && parsed.name && parsed.role) {
          setUser(normalizeUser(parsed));
        }
      }
    } catch {}
    setToken(getStoredToken());
    setIsLoggedIn(true);
    setActiveNav("Dashboard");
    sessionStorage.setItem("activeNav", "Dashboard");
  };

  const handleLogout = useCallback(async () => {
    const tok = getStoredToken();

    if (tok) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        await fetch(`${API_BASE}/logout`, {
          method:  "POST",
          headers: { Authorization: `Bearer ${tok}` },
          signal:  controller.signal,
        });
      } catch (err) {
        if (err.name === "AbortError") {
          console.warn("[LOGOUT] Server unreachable — session cleared locally only. Token may still be valid on server.");
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    clearStoredSession();
    sessionStorage.removeItem("fews1_offline_time");
    sessionStorage.removeItem("fews1_was_offline");
    sessionStorage.removeItem("fews1_initial_logged");
    sessionStorage.removeItem("fews1_had_data");
    sessionStorage.removeItem("activeNav");
    sessionStorage.removeItem("manualFews");
    setIsLoggedIn(false);
    setUser(normalizeUser({}));
    setToken("");
    setShowLogoutModal(false);
    setSelectedFEWS(null);
    setSirens({ 1: false });
    setFews1Live(null);
    setFews1Connected(false);
    setFews1DataRecent(false);
    setHistoryData({ positions: [], values: [], exactLabels: [] });
    setHadDataBefore(false);
    setShowProfileDropdown(false);
    setSidebarOpen(!isMobileViewport());
    setActiveNav("Dashboard");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === "token" && !e.newValue) {
        setIsLoggedIn(false);
        setUser(normalizeUser({}));
        setToken("");
        setSelectedFEWS(null);
        setSirens({ 1: false });
        setFews1Live(null);
        setFews1Connected(false);
        setHistoryData({ positions: [], values: [], exactLabels: [] });
        setHadDataBefore(false);
        setShowProfileDropdown(false);
        setSidebarOpen(!isMobileViewport());
        setActiveNav("Dashboard");
      }
    };
    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, []);

  const mobileLogoutRef = useRef(null);
  mobileLogoutRef.current = () => { setShowProfileDropdown(false); setShowLogoutModal(true); };
  useEffect(() => {
    window.__onMobileLogout = () => { if (mobileLogoutRef.current) mobileLogoutRef.current(); };
    return () => { delete window.__onMobileLogout; };
  }, []);

  const navItems = useMemo(() =>
      ALL_NAV_ITEMS.filter(item => ROLE_ACCESS[user.role]?.includes(item.key)),
      [user.role]
    );

  const wasConnectedRef = useRef(
    sessionStorage.getItem("fews1_was_offline") === "true" ? false : null
  );
  const offlineTimeRef = useRef(
    (() => { const t = sessionStorage.getItem("fews1_offline_time"); return t ? parseInt(t, 10) : null; })()
  );

  useEffect(() => {
      wasConnectedRef.current = sessionStorage.getItem("fews1_was_offline") === "true" ? false : null;
      const storedOfflineTime = sessionStorage.getItem("fews1_offline_time");
      if (storedOfflineTime) offlineTimeRef.current = parseInt(storedOfflineTime, 10);
    }, []);

  const handleOnline = useCallback(() => {
    setFews1Connected(true);
    // fews1StatusOnline is driven purely by /status/fews1 poll — don't touch it here

    if (wasConnectedRef.current === false) {
      offlineTimeRef.current = null;
      setFews1DataRecent(false); // Reset so stale data doesn't show on reconnect
      sessionStorage.removeItem("fews1_offline_time");
      sessionStorage.removeItem("fews1_was_offline");
    } else if (wasConnectedRef.current === null) {
      sessionStorage.setItem("fews1_initial_logged", "true");
    }

    wasConnectedRef.current = true;
  }, []);

  const handleOffline = useCallback(() => {
    setFews1Connected(false);
    setFews1DataRecent(false);
    // Note: fews1StatusOnline is driven by /status/fews1 poll independently
    // so we don't reset it here — the status poll will handle its own timeout

    if (wasConnectedRef.current === true && !offlineTimeRef.current) {
      const offlineTime = Date.now();
      offlineTimeRef.current = offlineTime;
      sessionStorage.setItem("fews1_offline_time", String(offlineTime));
      sessionStorage.setItem("fews1_was_offline", "true");
      sessionStorage.removeItem("fews1_initial_logged");
    }

    wasConnectedRef.current = false;
  }, [addLog]);

  useEffect(() => {
    const failCount = { current: 0 };
    let timeoutId = null;

    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/data/latest`);
        if (!res.ok) throw new Error("non-200");
        const data = await res.json();
    if (data.fews_1) {
          const rawTs  = data.fews_1.timestamp;
          const utcStr = typeof rawTs === "string"
            ? rawTs.replace(" ", "T").replace(/Z?$/, "Z")
            : null;
          const lastSeen = utcStr ? new Date(utcStr) : null;
          const isRecent = lastSeen && (Date.now() - lastSeen.getTime()) < 7200000; // 2 hrs

        setFews1Live(data.fews_1);
          if (isRecent) {
            setFews1DataRecent(true);
            handleOnline();
            failCount.current = 0;
            // Kick units poll so siren state updates immediately
            if (pollUnitsNowRef.current) pollUnitsNowRef.current();
          } else {
            setFews1DataRecent(false);
            handleOffline();
            failCount.current += 1;
          }
        } else {
          handleOffline();
          failCount.current += 1;
        }
      } catch {
        handleOffline();
        failCount.current += 1;
      } finally {
        const delay = failCount.current === 0 ? 15000
                    : failCount.current === 1 ? 25000
                    : failCount.current === 2 ? 35000
                    : 45000;
        timeoutId = setTimeout(poll, delay);
      }
    };

    poll();
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [handleOnline, handleOffline]);

  // ── Poll /status/fews1 for startup ping (drives topbar/sidebar online state) ──
  useEffect(() => {
    let statusTimeoutId = null;
    let statusFailCount = 0;

    const pollStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/status/fews1`);
        if (!res.ok) throw new Error("non-200");
        const data = await res.json();
        setFews1StatusOnline(data.online === true);
        statusFailCount = 0;
      } catch {
        statusFailCount += 1;
      } finally {
        const delay = statusFailCount === 0 ? 15000
                    : statusFailCount === 1 ? 25000
                    : statusFailCount === 2 ? 40000
                    : 60000;
        statusTimeoutId = setTimeout(pollStatus, delay);
      }
    };

    pollStatus();
    return () => { if (statusTimeoutId) clearTimeout(statusTimeoutId); };
  }, []);

  useEffect(() => {
    const buildChart = (rows) => {
      const all = rows || [];

      const rawTimestamps = all.map((r) => {
        const utcStr = r.timestamp.replace(" ", "T").replace(/Z?$/, "Z");
        return new Date(utcStr).getTime();
      });

      const rawValues = all.map((r) => r.water_level_cm);

      const rawLabels = all.map((r) => {
        const utcStr = r.timestamp.replace(" ", "T").replace(/Z?$/, "Z");
        return new Intl.DateTimeFormat("en-PH", {
          timeZone: "Asia/Manila",
          hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
        }).format(new Date(utcStr));
      });

      const GAP_THRESHOLD = 45 * 60 * 1000;
      const positions = [];
      const values = [];
      const exactLabels = [];

      for (let i = 0; i < rawTimestamps.length; i++) {
        if (i > 0 && rawTimestamps[i] - rawTimestamps[i - 1] > GAP_THRESHOLD) {
          // Insert a null point to break the line
          positions.push(rawTimestamps[i - 1] + 1000);
          values.push(null);
          exactLabels.push("");
        }
        positions.push(rawTimestamps[i]);
        values.push(rawValues[i]);
        exactLabels.push(rawLabels[i]);
      }

      setHistoryData({ positions, values, exactLabels });
      sessionStorage.setItem("fews1_had_data", "true");
      setHadDataBefore(true);
    };

    const historyFailCount = { current: 0 };
    let historyTimeoutId = null;

    const scheduledFetch = async () => {
      if (activeNavRef.current !== "Dashboard") {
        historyTimeoutId = setTimeout(scheduledFetch, 45000);
        return;
      }
      try {
        const res = await fetch(`${API_BASE}/data/history`);
        if (!res.ok) throw new Error("non-200");
        const rows = await res.json();
        if (!Array.isArray(rows)) throw new Error("bad data");
        buildChart(rows);
        historyFailCount.current = 0;
      } catch {
        historyFailCount.current += 1;
      } finally {
        const delay = historyFailCount.current === 0 ? 45000
                    : historyFailCount.current === 1 ? 60000
                    : historyFailCount.current === 2 ? 90000
                    : 120000;
        historyTimeoutId = setTimeout(scheduledFetch, delay);
      }
    };

    scheduledFetch();
    return () => {
      if (historyTimeoutId) clearTimeout(historyTimeoutId);
    };
  }, []);

  const isHardwareOnline = fews1StatusOnline;

  const allFews = useMemo(() => {
      let fews1 = { ...FEWS1_BASE };
      if (fews1Live) {
        fews1 = {
          ...fews1,
          lat: fews1Live.latitude,
          lng: fews1Live.longitude,
          barangay: fews1Live.barangay,
        };
        if (isHardwareOnline) {
          fews1 = {
            ...fews1,
            waterLevel: fews1Live.water_level_cm,
            status:     backendStatusToKey(fews1Live.status),
          };
        }
      }
      const manualMapped = manualFews.map(m => ({
        id:            m.device_id,
        name:          m.name,
        location:      m.location,
        barangay:      m.barangay,
        lat:           m.latitude,
        lng:           m.longitude,
        isLive:        false,
        manualStatus:  m.status,
        description:   m.description,
        hw_technician: m.hw_technician,
        installedDate: m.installed_date,
      }));
      return [fews1, ...manualMapped];
    }, [fews1Live, isHardwareOnline, manualFews]);

    const isCritical = useMemo(() => 
      isHardwareOnline && fews1DataRecent && allFews.some(f => f.status === "danger"),
      [allFews, isHardwareOnline, fews1DataRecent]
    );

    const statusRows = useMemo(
      () => buildStatusRows(allFews, isHardwareOnline, thresholds, user.unit_preference, fews1Live?.timestamp),
      [allFews, isHardwareOnline, thresholds, user.unit_preference, fews1Live?.timestamp]
    );
    useEffect(() => {
      if (!isLoggedIn || !user.push_enabled) return;
      const setupPush = async () => {
        try {
          if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
          const reg = await navigator.serviceWorker.ready;
          const permission = await Notification.requestPermission();
          if (permission !== 'granted') return;
          const res  = await fetch(`${API_BASE}/push/vapid-public-key`);
          const { publicKey } = await res.json();
          if (!publicKey) return;
          const urlBase64ToUint8 = (base64String) => {
            const padding = '='.repeat((4 - base64String.length % 4) % 4);
            const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
            const raw     = window.atob(base64);
            return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
          };
          const existing = await reg.pushManager.getSubscription();
          const sub = existing || await reg.pushManager.subscribe({
            userVisibleOnly:      true,
            applicationServerKey: urlBase64ToUint8(publicKey),
          });
          const tok = getStoredToken();
          await fetch(`${API_BASE}/push/subscribe`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
            body:    JSON.stringify({ subscription: sub.toJSON() }),
          });
          console.log('[PUSH] Subscribed successfully');
        } catch (e) {
          console.warn('[PUSH] Setup failed:', e);
        }
      };
      setupPush();
    }, [isLoggedIn, user.push_enabled]);

    const [sirenConfirm, setSirenConfirm] = useState(null);
    const [statusView, setStatusView] = useState(null); // null = closed, { focus: stationId | null } = expanded table
    const [fullscreenMap, setFullscreenMap] = useState(false);
    // One shared base-map choice for the dashboard map and the fullscreen map.
    // Lives here because the fullscreen map is only mounted while it's open.
    const [baseMapId, setBaseMapId] = useState(() => resolveBaseMap(user.map_preference));
    const baseMapIsLight = BASE_MAPS[baseMapId]?.isLight ?? false;
    // Hazard overlay on top of the base map (null = none). Not saved; resets on reload.
    const [overlayId, setOverlayId] = useState(null);
    // True while the chosen overlay could not load any tile (one flag per map)
    const [overlayFail, setOverlayFail] = useState({ dash: false, fs: false });
    // A new choice (or none) starts clean
    useEffect(() => { setOverlayFail({ dash: false, fs: false }); }, [overlayId]);
    // Any logout (button, expired token, or another tab) turns the overlay off
    useEffect(() => { if (!isLoggedIn) setOverlayId(null); }, [isLoggedIn]);
    // Barangay borders on both maps. Not saved; off after reload or logout.
    const [showBoundaries, setShowBoundaries] = useState(false);
    useEffect(() => { if (!isLoggedIn) setShowBoundaries(false); }, [isLoggedIn]);

    // Follow the saved preference: covers login, logout (normalizeUser({}) gives
    // the default again), and a change made on another device via the profile poll.
    useEffect(() => { setBaseMapId(resolveBaseMap(user.map_preference)); }, [user.map_preference]);

    const handleBaseMapChange = (id) => {
      if (!BASE_MAPS[id]) return;
      mapSavedAtRef.current = Date.now();
      setBaseMapId(id);
      setUser(prev => {
        const next = normalizeUser({ ...prev, map_preference: id });
        getStorage().setItem("user", JSON.stringify(next));
        return next;
      });
      if (!token) return;
      authFetch(`${API_BASE}/users/me/map`, {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify({ map_preference: id }),
      })
        .then(res => { if (!res.ok) showToast("Couldn't save your map choice. Try again."); })
        .catch(err => { if (err?.message !== "Unauthorized") showToast("Couldn't save your map choice. Try again."); });
    };
    const [fsSelectedFEWS, setFsSelectedFEWS] = useState(null);
    const [fsDrawerOpen, setFsDrawerOpen] = useState(() => !isMobileViewport());
    const fsMapRef = useRef(null);
    const [fsZoom, setFsZoom] = useState(null);

    // Any logout (button, expired token, or another tab) closes the fullscreen map,
    // so the next person to sign in doesn't land in it
    useEffect(() => {
      if (isLoggedIn) return;
      setFullscreenMap(false);
      setStatusView(null);
      setFsSelectedFEWS(null);
      setFsDrawerOpen(!isMobileViewport());
    }, [isLoggedIn]);

    const closeFullscreen = () => {
      setFullscreenMap(false);
      setFsSelectedFEWS(null);
      setFsDrawerOpen(!isMobileViewport());
    };

    const handleDashCenter = () => {
      setSelectedFEWS(null);
      dashMapRef.current?.flyToBounds(DASH_DEFAULT_BOUNDS, { padding: [20, 20], duration: 0.6 });
    };
    const flyFsToCity = () => {
      const ins = fsInsets(fsDrawerOpen);
      fsMapRef.current?.flyToBounds(CITY_DEFAULT_BOUNDS, {
        paddingTopLeft: [20, 20], paddingBottomRight: [ins.right, ins.bottom], duration: 0.6,
      });
    };
    const handleFsCenter = () => { setFsSelectedFEWS(null); flyFsToCity(); };
    const handleFsBack   = () => { setFsSelectedFEWS(null); flyFsToCity(); };
    // Phone: opening a map panel closes the station sheet. Returns true if it closed one.
    const closeSheetForPanel = () => {
      if (isMobileViewport() && fsDrawerOpen) { setFsDrawerOpen(false); return true; }
      return false;
    };

    const selectFsStation = (id) => {
      const f = allFews.find(x => x.id === id);
      setFsSelectedFEWS(id);
      setFsDrawerOpen(true);
      if (!f || !fsMapRef.current) return;
      const r = 0.002; // ~200m, same close-up as the dashboard map
      const ins = fsInsets(true);
      fsMapRef.current.flyToBounds(
        [[f.lat - r, f.lng - r], [f.lat + r, f.lng + r]],
        { paddingTopLeft: [20, 60], paddingBottomRight: [ins.right, isMobileViewport() ? ins.bottom : 80], duration: 0.6 }
      );
    };

    useEffect(() => {
      if (!fullscreenMap) return;
      const onKey = (e) => {
        if (e.key === "Escape" && sirenConfirm === null) {
          setFullscreenMap(false);
          setFsSelectedFEWS(null);
          setFsDrawerOpen(!isMobileViewport());
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [fullscreenMap, sirenConfirm]);

    useEffect(() => {
      if (!statusView) return;
      const onKey = (e) => { if (e.key === "Escape" && sirenConfirm === null) setStatusView(null); };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [statusView, sirenConfirm]);

    const toggleSiren = async (id) => {
        if (!can(user.role, "sirenControl")) return;
        if (sirenLoading[id]) return;

        const turningOn = !sirens[id];
        if (turningOn) {
          setSirenConfirm(id);
          return;
        }

        await doToggleSiren(id, false);
      };

    const doToggleSiren = async (id, turningOn) => {
        const deviceId = "fews_" + id;

        setSirenLoading(prev => ({ ...prev, [id]: true }));
        setSirens(prev => ({ ...prev, [id]: turningOn }));

    try {
      await authFetch(`${API_BASE}/siren/${deviceId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ state: turningOn ? "on" : "off" })
      });
      console.log(`[SIREN] Command sent: ${turningOn ? "on" : "off"}`);
      // Give backend 800ms to write, then sync units state immediately
      setTimeout(() => {
        if (pollUnitsNowRef.current) pollUnitsNowRef.current();
      }, 800);
    } catch (e) {
      console.error("[SIREN] Control failed:", e);
      setSirens(prev => ({ ...prev, [id]: !turningOn }));
      showToast("Siren command failed — check your connection and try again.");
    }

    // Siren log is now handled server-side in /siren/{device_id}

    setTimeout(() => {
      setSirenLoading(prev => ({ ...prev, [id]: false }));
    }, 6000);
  };

  const chartPoints = useMemo(() =>
    (historyData?.values?.length)
      ? historyData.positions.map((ms, i) => ({ x: ms, y: historyData.values[i] }))
      : [],
    [historyData]
  );

  const CHART_WINDOW  = 5 * 60 * 60 * 1000;
  const CHART_PADDING = 10 * 60 * 1000;
  const chartWinEnd   = useMemo(() => Math.ceil(chartNow / 300000) * 300000, [chartNow]);
  const chartWinStart = useMemo(() => chartWinEnd - CHART_WINDOW - CHART_PADDING, [chartWinEnd]);
  const hasEverHadData = historyData?.values?.length > 0 || hadDataBefore;
  const waterChartData = useMemo(() => ({
    datasets: [{
      label: "FEWS 1",
      data: chartPoints,
      spanGaps: false,
      borderColor: "#ffffff",
      backgroundColor: "rgba(255,255,255,0.05)",
      tension: 0,
      pointRadius: 3,
      pointHoverRadius: 6,
      borderWidth: 3,
      pointBackgroundColor: (ctx) => {
        const v = ctx.parsed?.y;
        if (v == null) return "transparent";
        if (v > thresholds.danger)  return "#ef4444";
        if (v > thresholds.warning) return "#f97316";
        if (v < getBaselineCutoff(thresholds)) return "#e2e8f0";
        return "#fde047";
      },
      pointBorderColor: (ctx) => {
        const v = ctx.parsed?.y;
        if (v == null) return "transparent";
        if (v > thresholds.danger)  return "#ef4444";
        if (v > thresholds.warning) return "#f97316";
        if (v < getBaselineCutoff(thresholds)) return "#e2e8f0";
        return "#fde047";
      },
    }],
  }), [chartPoints, thresholds]);

const waterChartOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
      },
      tooltip: {
        backgroundColor: "#202024",
        titleColor: "#fff",
        bodyColor: "#9aa0a8",
        borderColor: "rgba(255,255,255,0.12)",
        borderWidth: 1,
        callbacks: {
          title: (items) => {
            const i = items[0]?.dataIndex;
            return historyData?.exactLabels?.[i] ?? "";
          },
          label: (ctx) => {
            const v = ctx.parsed.y;
            const status = v > thresholds.danger ? "CRITICAL" : v > thresholds.warning ? "WARNING" : v < getBaselineCutoff(thresholds) ? "BASE" : "NORMAL";
            return ` ${formatWaterLevel(v, user.unit_preference)}  [${status}]`;
          },
          labelColor: (ctx) => {
            const v = ctx.parsed.y;
            const color = v > thresholds.danger ? "#ef4444" : v > thresholds.warning ? "#f97316" : v < getBaselineCutoff(thresholds) ? "#e2e8f0" : "#fde047";
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
      annotation: {
        annotations: {
          zoneLow:     { type: "box", drawTime: "beforeDatasetsDraw", yMin: 0,                    yMax: getBaselineCutoff(thresholds), backgroundColor: "rgba(226,232,240,0.55)", borderWidth: 0 },
          zoneSafe:    { type: "box", drawTime: "beforeDatasetsDraw", yMin: getBaselineCutoff(thresholds), yMax: thresholds.warning, backgroundColor: "rgba(253,224,71,0.60)",  borderWidth: 0 },
          zoneWarning: { type: "box", drawTime: "beforeDatasetsDraw", yMin: thresholds.warning,   yMax: thresholds.danger,  backgroundColor: "rgba(249,115,22,0.60)", borderWidth: 0 },
          zoneCritical:{ type: "box", drawTime: "beforeDatasetsDraw", yMin: thresholds.danger,    yMax: 700,                backgroundColor: "rgba(239,68,68,0.60)",  borderWidth: 0 },
          lineWarning: { type: "line", yMin: thresholds.warning, yMax: thresholds.warning, borderColor: "rgba(249,115,22,0.80)", borderWidth: 2, borderDash: [4, 4], label: { display: false } },
          lineCritical:{ type: "line", yMin: thresholds.danger,  yMax: thresholds.danger,  borderColor: "rgba(239,68,68,0.80)",  borderWidth: 2, borderDash: [4, 4], label: { display: false } },
        },
      },
    },
    scales: {
      y: {
        min: 0, max: 700,
        grid: { color: "rgba(255,255,255,0.05)" },
        ticks: {
          color: (ctx) => {
            const v = ctx.tick.value;
            if (v > thresholds.danger)  return "#ef4444";
            if (v > thresholds.warning) return "#f97316";
            if (v < getBaselineCutoff(thresholds)) return "#e2e8f0";
            return "#fde047";
          },
          font: { size: 10 },
          callback: (v) => formatWaterLevel(v, user.unit_preference),
          stepSize: 50,
        },
      },
      x: {
        type: "linear",
        min: chartWinStart,
        max: chartWinEnd,
        grid: { color: "rgba(255,255,255,0.04)" },
        afterBuildTicks: (axis) => {
          const ticks = [];
          const step = 30 * 60 * 1000;
          const start = Math.ceil(chartWinStart / step) * step;
          for (let t = start; t <= chartWinEnd; t += step) {
            ticks.push({ value: t });
          }
          axis.ticks = ticks;
        },
        ticks: {
          color: "#64748b",
          maxRotation: 0,
          minRotation: 0,
          font: { size: 9 },
          callback: (val) => new Intl.DateTimeFormat("en-PH", {
            timeZone: "Asia/Manila",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }).format(new Date(val)),
        },
      },
    },
  }), [chartWinStart, chartWinEnd, historyData.exactLabels, thresholds, user.unit_preference]);

  const alertCount = (isHardwareOnline && fews1DataRecent)
    ? allFews.filter(f => f.status === "danger").length
    : 0;
  const selectedStation = allFews.find(f => f.id === selectedFEWS) || null;
  const pageInfo        = PAGE_TITLES[activeNav];

  const lastUpdatedStr = fews1Live?.timestamp
  ? new Date(fews1Live.timestamp.replace(" ", "T").replace(/Z?$/, "Z"))
      .toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour:"2-digit", minute:"2-digit", second:"2-digit" })
  : null;

  // Station detail card in the right sidebar. `where` is "inline" (under its own row, phones)
  // or "bottom" (pinned under the list, desktop). CSS shows one copy and hides the other.
  const renderStationDetail = (f, where) => {
    if (!f) return null;
    const cls = `rsb-detail rsb-detail-${where}`;
    const mapLink = where === "inline" ? (
      <button type="button" className="rsb-detail-up"
        onClick={() => {
          const sp = mapCardRef.current?.closest(".main");
          if (sp) sp.scrollTo({ top: 0, behavior: "smooth" });
        }}>
        ↑ Map
      </button>
    ) : null;

    if (!f.isLive) {
      const isServiceable = f.manualStatus === "serviceable";
      return (
        <div className={cls}>
          <div className="rsb-detail-title" style={{ display:"flex", alignItems:"center", gap:6 }}>
            {f.name}
            <span style={{ fontSize:9, fontWeight:700, fontFamily:"var(--mono)", color: isServiceable ? "var(--blue)" : "var(--text-3)", display:"inline-flex", alignItems:"center", gap:4 }}>
              {isServiceable ? (
                "● MANUAL"
              ) : (
                <>
                  <span style={{ width:6, height:6, borderRadius:"50%", border:"1.3px solid var(--text-3)", display:"inline-block", flexShrink:0 }} />
                  MANUAL
                </>
              )}
            </span>
            {mapLink}
          </div>
          <div className="rsb-stat">
            <span>Status</span>
            <strong style={{ color: isServiceable ? "var(--blue)" : "var(--text-3)" }}>
              {isServiceable ? "SERVICEABLE" : "UNSERVICEABLE"}
            </strong>
          </div>
          <div className="rsb-stat"><span>Location</span><strong>{f.location || "—"}</strong></div>
          {f.barangay && <div className="rsb-stat"><span>Barangay</span><strong>{f.barangay}</strong></div>}
          <div className="rsb-stat">
            <span>Coordinates</span>
            <strong style={{ fontFamily: "var(--mono)", fontSize: 10 }}>{fmtCoord(f.lat)}, {fmtCoord(f.lng)}</strong>
          </div>
        </div>
      );
    }

    const sirenOn = sirens[f.id];
    const isActuallyLive = f.isLive && isHardwareOnline;
    const displayStatus = getDisplayStatus(f.status, f.waterLevel, isActuallyLive, thresholds);
    const cfg     = STATUS_CONFIG[displayStatus] || STATUS_CONFIG["safe"];
    const canSiren = can(user.role, "sirenControl");
    return (
      <div className={cls} style={{ "--status-color": isActuallyLive ? cfg.color : "var(--text-3)" }}>
        <div className="rsb-detail-title" style={{ display:"flex", alignItems:"center", gap:6 }}>
          {f.name}
          <span style={{ fontSize:9, fontWeight:700, fontFamily:"var(--mono)",
            color: isActuallyLive ? "var(--green)" : "var(--text-3)" }}>
            {isActuallyLive ? "● LIVE" : "◌ WAITING"}
          </span>
          {mapLink}
        </div>
        <div className="rsb-stat"><span>Water Level</span><strong style={{ color: isActuallyLive ? cfg.color : "var(--text-3)" }}>{isActuallyLive ? formatWaterLevel(f.waterLevel, user.unit_preference) : "—"}</strong></div>
        <div className="rsb-stat"><span>Status</span><strong style={{ color: isActuallyLive ? cfg.color : "var(--text-3)" }}>{isActuallyLive ? cfg.label : "WAITING"}</strong></div>
        <div className="rsb-stat">
          <span>Last sync</span>
          <strong style={{ color: !isActuallyLive ? "var(--text-3)" : "var(--text-1)" }}>
            {lastUpdatedStr ? lastUpdatedStr : "—"}
          </strong>
        </div>
        <div className="rsb-stat">
          <span>Today's highest</span>
          <strong>{todayStats[`fews_${f.id}`]?.high != null ? formatWaterLevel(todayStats[`fews_${f.id}`].high, user.unit_preference) : "—"}</strong>
        </div>
        <div className="rsb-stat">
          <span>Today's lowest</span>
          <strong>{todayStats[`fews_${f.id}`]?.low != null ? formatWaterLevel(todayStats[`fews_${f.id}`].low, user.unit_preference) : "—"}</strong>
        </div>
        <div className="rsb-stat">
          <span>Warning at</span>
          <strong style={{ color: "var(--amber)" }}>{formatWaterLevel(thresholds.warning, user.unit_preference)}</strong>
        </div>
        <div className="rsb-stat">
          <span>Critical at</span>
          <strong style={{ color: "var(--red)" }}>{formatWaterLevel(thresholds.danger, user.unit_preference)}</strong>
        </div>
        {f.barangay && <div className="rsb-stat"><span>Barangay</span><strong>{f.barangay}</strong></div>}
        <div className="rsb-stat">
          <span>Coordinates</span>
          <strong style={{ fontFamily: "var(--mono)", fontSize: 10 }}>{f.lat}, {f.lng}</strong>
        </div>
        {canSiren && (
          <div className="rsb-siren">
            <div className="rsb-siren-label">Siren Control</div>
            <div className="rsb-siren-row">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: sirenOn && isActuallyLive ? "var(--red)" : (isActuallyLive ? "var(--text-2)" : "var(--text-3)") }}>
                {sirenOn && isActuallyLive ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                )}
                {sirenOn && isActuallyLive ? "Active" : "Off"}
              </span>
              <button
                type="button"
                className={`siren-btn ${sirenOn && isActuallyLive ? "siren-on" : "siren-off"}`}
                onClick={() => toggleSiren(f.id)}
                disabled={!isActuallyLive || sirenLoading[f.id]}
              >
                {sirenLoading[f.id]
                  ? <span className="btn-spinner" style={{ width: 10, height: 10, borderWidth: 1.5, borderTopColor: sirenOn && isActuallyLive ? "#fff" : "var(--text-2)", borderColor: sirenOn && isActuallyLive ? "rgba(255,255,255,0.25)" : "rgba(126,146,180,0.25)" }} />
                  : sirenOn && isActuallyLive ? "SILENCE" : "MANUAL ON"}
              </button>
            </div>
            <div className="rsb-siren-note">
              {!isActuallyLive ? "Available if fews is live" : sirenOn ? "Tap to silence" : "Tap to manually activate"}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Phone: tapping a map marker expands that station's group, then scrolls the page to its row and card.
  // Desktop keeps the old behavior (just select / deselect).
  const focusStationRow = (f) => {
    const deselect = selectedFEWS === f.id;
    setSelectedFEWS(deselect ? null : f.id);
    if (deselect || !isMobileViewport()) return;
    setRsbOpen(p => ({ ...p, [f.isLive ? "live" : "manual"]: true }));
    cancelAnimationFrame(focusRafRef.current);
    // The group opens and the card grows while we scroll, so instead of one jump to a
    // measured spot, ease toward the card's live position every frame until it settles.
    focusRafRef.current = requestAnimationFrame(() => {
      const row = document.querySelector(`.rsb-item[data-station-id="${CSS.escape(String(f.id))}"]`);
      const sc  = row?.closest(".main");
      if (!row || !sc) return;
      const stop = () => {
        cancelAnimationFrame(focusRafRef.current);
        sc.removeEventListener("touchstart", stop);
        sc.removeEventListener("wheel", stop);
      };
      // touching or wheeling the page hands control back to the user
      sc.addEventListener("touchstart", stop, { passive: true });
      sc.addEventListener("wheel", stop, { passive: true });
      const calcTarget = () => {
        const card = row.nextElementSibling?.classList.contains("rsb-detail-inline") ? row.nextElementSibling : null;
        const sr = sc.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        const bottom   = (card || row).getBoundingClientRect().bottom;
        const barH = sc.querySelector(".topbar")?.offsetHeight ?? 0; // the sticky topbar covers the top of the scroller
        const visibleH = sr.height - barH - 24; // visible area: below the topbar, small margin at the bottom
        const centered = sc.scrollTop + ((rr.top + bottom) / 2 - sr.top) - barH - visibleH / 2;
        const rowStaysVisible = sc.scrollTop + (rr.top - sr.top) - barH - 12; // a tall card never pushes its row off the top
        return Math.max(0, Math.min(centered, rowStaysVisible));
      };
      let t0 = 0, last = 0;
      const step = (now) => {
        if (!t0) t0 = now;
        const dt   = last ? now - last : 16;
        last = now;
        const diff = calcTarget() - sc.scrollTop;
        sc.scrollTop += diff * (1 - Math.exp(-dt / 90)); // same easing on 60 and 120 Hz screens
        const elapsed = now - t0;
        if ((elapsed > 450 && Math.abs(diff) < 1) || elapsed > 1500) { stop(); return; }
        focusRafRef.current = requestAnimationFrame(step);
      };
      focusRafRef.current = requestAnimationFrame(step);
    });
  };

  // Phone: tapping a station row opens its card under the row. If the card would end below the
  // bottom nav bar, scroll just enough to bring all of it into view: never more than that, and
  // never so far that the row itself leaves the top of the screen. Nothing happens if it already fits.
  const revealStationCard = (f) => {
    cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = requestAnimationFrame(() => {
      const row = document.querySelector(`.rsb-item[data-station-id="${CSS.escape(String(f.id))}"]`);
      const sc  = row?.closest(".main");
      if (!row || !sc) return;
      const stop = () => {
        cancelAnimationFrame(focusRafRef.current);
        sc.removeEventListener("touchstart", stop);
        sc.removeEventListener("wheel", stop);
      };
      // touching or wheeling the page hands control back to the user
      sc.addEventListener("touchstart", stop, { passive: true });
      sc.addEventListener("wheel", stop, { passive: true });
      // How far to scroll right now (px). The card is still growing for ~0.26s, so this is
      // recomputed every frame until it settles.
      const calcWant = () => {
        const card = row.nextElementSibling?.classList.contains("rsb-detail-inline") ? row.nextElementSibling : null;
        if (!card) return 0;
        const visibleBottom = Math.min(sc.getBoundingClientRect().bottom, window.innerHeight) - 24; // just above the screen bottom (clears the home indicator)
        const visibleTop    = sc.getBoundingClientRect().top + (sc.querySelector(".topbar")?.offsetHeight ?? 0) + 12; // below the sticky topbar
        const rr         = row.getBoundingClientRect();
        const cardBottom = card.getBoundingClientRect().bottom;
        const need = Math.max(0, cardBottom - visibleBottom);   // how far the card sticks out below
        return Math.min(need, rr.top - visibleTop);             // a tall card never pushes its row off the top
      };
      let t0 = 0, last = 0;
      const step = (now) => {
        if (!t0) t0 = now;
        const dt = last ? now - last : 16;
        last = now;
        const want = calcWant();
        sc.scrollTop += want * (1 - Math.exp(-dt / 90)); // same easing on 60 and 120 Hz screens
        const elapsed = now - t0;
        if ((elapsed > 450 && Math.abs(want) < 1) || elapsed > 1500) { stop(); return; }
        focusRafRef.current = requestAnimationFrame(step);
      };
      focusRafRef.current = requestAnimationFrame(step);
    });
  };

  if (!isLoggedIn) return <Login onLogin={handleLogin} />;

  return (
      <ErrorBoundary>
      <AppToastContainer />
      <PullIndicator />
      <div className="app-shell" style={{ flexDirection: "column" }}>
        {sirenConfirm !== null && (() => {
        const f = allFews.find(x => x.id === sirenConfirm);
        return (
          <ConfirmModal
            icon={SETTINGS_ICONS.m_siren}
            iconColor="var(--red)"
            title="Activate Siren?"
            message={`This will physically sound the siren at ${f?.name || "the station"} (${f?.location || ""}). Only activate during an actual emergency.`}
            confirmLabel="Yes, Activate"
            confirmColor="var(--red)"
            onConfirm={() => { doToggleSiren(sirenConfirm, true); setSirenConfirm(null); }}
            onCancel={() => setSirenConfirm(null)}
          />
        );
      })()}
        {showLogoutModal && (
        <ConfirmModal title="Logout" message="Are you sure you want to log out of the CDRRMO dashboard?"
          confirmLabel="Yes, Logout" confirmColor="var(--red)"
          onConfirm={handleLogout}
          onCancel={() => setShowLogoutModal(false)}
          noSaved />
      )}

      {/* ─── CRITICAL BANNER (desktop only) ─── */}
      <div className={`critical-banner critical-banner-desktop ${isCritical && user.banner_enabled ? "active" : ""}`}>
        <div className="critical-banner-inner">
          <div className="marquee-track">
            <div className="marquee-content">
              CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
            </div>
            <div className="marquee-content" aria-hidden="true">
              CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
            </div>
          </div>
        </div>
      </div>

      {/* ─── APP BODY ─── */}
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>

      {/* ─── SIDEBAR ─── */}
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? "" : "collapsed"}`}>
        <div className={`brand ${sidebarOpen ? "brand-open" : ""}`}>
          <img src="/logo1.jpg" alt="CDRRMO FEWS" className="brand-logo" />
          <div className={`brand-text ${sidebarOpen ? "" : "hidden"}`}>
            <div className="brand-name">CDRRMO Fews</div>
          </div>
          <button
            className="nav-btn brand-toggle"
            style={{ marginLeft: sidebarOpen ? "auto" : "0", padding: "10px", flexShrink: 0 }}
            onClick={() => setSidebarOpen(o => !o)}
            title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            <span className="nav-icon">
              {sidebarOpen ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                  <line x1="9" y1="3" x2="9" y2="21"/>
                  <polyline points="5 8 7 12 5 16"/>
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                  <line x1="9" y1="3" x2="9" y2="21"/>
                  <polyline points="13 8 17 12 13 16"/>
                </svg>
              )}
            </span>
          </button>
        </div>
        <nav className="nav">
          {navItems.map(item => (
            <button key={item.key} className={`nav-btn ${activeNav === item.key ? "active" : ""}`} onClick={() => {
              setActiveNav(item.key);
              sessionStorage.setItem("activeNav", item.key);
              if (isMobileViewport()) setSidebarOpen(false);
            }}>
              <span className="nav-icon">{item.icon}</span>
              <span className={`nav-label ${sidebarOpen ? "" : "hidden"}`}>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button className="logout-btn" onClick={() => { setShowLogoutModal(true); if (isMobileViewport()) setSidebarOpen(false); }}>
            <span className="nav-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7" />
                <polyline points="17 15 20 12 17 9" />
                <line x1="20" y1="12" x2="9" y2="12" />
              </svg>
            </span>
            <span className={`nav-label ${sidebarOpen ? "" : "hidden"}`}>Logout</span>
          </button>
        </div>
      </aside>

      {/* ─── MAIN ─── */}
      <div className="main">
        <header className="topbar">
          <div className="top-left">
            <button type="button" className="topbar-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
            </button>
            <div className="title-block">
              <h1>{pageInfo.title}</h1>
              <div className="subtitle">{pageInfo.sub}</div>
            </div>
          </div>
          <img src="/logo1.jpg" alt="CDRRMO FEWS" className="topbar-seal-img topbar-seal-mobile" />
          <div className="topbar-seals" />
          <div className="top-right">
            {alertCount > 0 && (
              <div className="alert-badge">
                <span className="alert-dot" />
                {alertCount} Alert{alertCount > 1 ? "s" : ""}
              </div>
            )}
            <div className={`connection ${isHardwareOnline ? "online" : "waiting"}`} role="status" aria-label={isHardwareOnline ? "System Online" : "Waiting for Data"}>
              <span className={isHardwareOnline ? "pulse-dot" : "wait-dot"} />
              <span className="connection-label connection-label-full">{isHardwareOnline ? "System Online" : "Waiting for Data"}</span>
              <span className="connection-label connection-label-short">{isHardwareOnline ? "Online" : "Offline"}</span>
            </div>
            <div className="profile-wrap">
              <div className="profile-avatar-btn" ref={avatarBtnRef} onMouseDown={e => e.stopPropagation()} onClick={() => setShowProfileDropdown(v => !v)}>
                <SafeImg src={user.photo} alt="avatar" style={{ width:"100%", height:"100%", borderRadius:"50%", objectFit:"cover" }} fallback={<DefaultAvatar />} />
              </div>
              {showProfileDropdown && (() => {
                  const rect    = avatarBtnRef.current?.getBoundingClientRect();
                  const top     = rect ? rect.bottom + 8 : 72;
                  const rawRight = rect ? window.innerWidth - rect.right : 16;
                  const dropdownWidth = 260;
                  const right   = Math.max(8, Math.min(rawRight, window.innerWidth - dropdownWidth - 8));
                  return createPortal(
                      <div style={{ position:"fixed", top:`${top}px`, right:`${right}px`, zIndex:99999 }}
                          onKeyDown={e => { if (e.key === "Escape") setShowProfileDropdown(false); }}>
                          <ProfileDropdown
                              user={user}
                              token={token}
                              onSave={u => {
                                  const normalized = normalizeUser(u);
                                  setUser(normalized);
                                  getStorage().setItem("user", JSON.stringify(normalized));
                              }}
                              onClose={() => setShowProfileDropdown(false)}
                              addLog={addLog}
                          />
                      </div>, document.body
                  );
              })()}
            </div>
          </div>
        </header>

        {/* ─── CRITICAL BANNER (mobile only) ─── */}
        <div className={`critical-banner critical-banner-mobile ${isCritical && user.banner_enabled ? "active" : ""}`}>
          <div className="critical-banner-inner">
            <div className="marquee-track">
              <div className="marquee-content">
                CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
              </div>
              <div className="marquee-content" aria-hidden="true">
                CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; CRITICAL WATER LEVEL DETECTED — IMMEDIATE ACTION REQUIRED &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
              </div>
            </div>
          </div>
        </div>

        {/* ─── DASHBOARD ─── */}
        {activeNav === "Dashboard" && showTicker && user.ticker_enabled && historyData?.values?.length > 0 && (() => {
          const sorted = historyData.positions
            .map((ms, i) => ({ ms, value: historyData.values[i], label: historyData.exactLabels[i] }))
            .filter(d => d.value !== null)
            .sort((a, b) => a.ms - b.ms);
          const doubled = [...sorted, ...sorted];
          const animDuration = sorted.length * 4 * 2;

          const fmtDate = (ms) => {
            const d = new Date(ms);
            return d.toLocaleDateString("en-PH", {
              timeZone: "Asia/Manila",
              month: "short", day: "numeric", year: "numeric",
            });
          };

          return (
            <div className="ticker-overlay" style={{
              position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 9000,
              background: "rgba(10,10,11,0.72)",
              borderTop: "1px solid rgba(255,255,255,0.09)",
              overflow: "hidden",
              transition: "opacity 1.5s ease",
              opacity: tickerLeaving ? 0 : 1,
              display: "flex",
              flexDirection: "column",
            }}>
              {/* Scrolling cards row */}
              <div style={{
                display: "flex", gap: 14,
                padding: "8px 18px 8px",
                animation: `tickerSlide ${animDuration}s linear 1 forwards`,
                animationDelay: `-${tickerOffset}s`,
                width: "max-content",
              }}>
                {doubled.map((d, i) => {
                  const statusKey = d.value > thresholds.danger ? "CRITICAL" : d.value > thresholds.warning ? "WARNING" : d.value < getBaselineCutoff(thresholds) ? "BASE" : "NORMAL";
                  const color = statusKey === "CRITICAL" ? "#ef4444" : statusKey === "WARNING" ? "#f97316" : statusKey === "BASE" ? "#e2e8f0" : "#fde047";
                  const borderColor = statusKey === "CRITICAL" ? "rgba(239,68,68,0.2)" : statusKey === "WARNING" ? "rgba(249,115,22,0.2)" : statusKey === "BASE" ? "rgba(226,232,240,0.2)" : "rgba(253,224,71,0.2)";
                  return (
                    <div key={i} className="ticker-card" style={{
                        background: `${color}0d`, border: `1px solid ${borderColor}`,
                        borderRadius: 12, flexShrink: 0,
                      }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10 }}>
                        <span className="ticker-card-name" style={{ fontWeight: 700, color: "#e2e8f0" }}>FEWS 1</span>
                        <span className="ticker-badge" style={{ color, background: `${color}26`, border: `1px solid ${color}59`, borderRadius: 4, padding: "2px 9px", fontFamily: "var(--mono)", fontWeight: 700 }}>{statusKey}</span>
                      </div>
                      <div className="ticker-card-level" style={{ color, fontFamily: "var(--mono)", lineHeight: 1, marginBottom: 10 }}>{formatWaterLevel(d.value, user.unit_preference)}</div>
                      <div className="ticker-card-meta" style={{ color: "#e2e8f0" }}>Bridge of Progress · {d.label} · {fmtDate(d.ms)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {activeNav === "Dashboard" && (
          <div className="dashboard-body">
            <main className="content">
              <div className="card card-map" ref={mapCardRef} style={{ position: "relative" }}>
                <div className="card-header">
                  <h2>FEWS Locations</h2>
                  <span className="card-tag">Batangas City</span>
                </div>
                <div className={`map-wrap ${baseMapIsLight ? "map-is-light" : ""}`}>
                  <HazardLegendCard overlay={overlayId} isLight={baseMapIsLight} compact failed={overlayFail.dash} />
                  {overlayId && HAZARD_OVERLAYS[overlayId] && (
                    <button
                      type="button"
                      className={`hz-strip ${overlayFail.dash ? "hz-strip-fail" : ""}`}
                      aria-label="Open hazard legend"
                      onClick={e => e.currentTarget.closest(".map-wrap")?.querySelector('button[aria-label="Hazard overlay"]')?.click()}
                    >
                      <span className="hz-strip-dot" style={{ background: overlayFail.dash ? "#f59e0b" : HAZARD_OVERLAYS[overlayId].dot }} />
                      {overlayFail.dash ? (
                        <>
                          <span>{HAZARD_OVERLAYS[overlayId].label} unavailable</span>
                          <span className="hz-strip-act">Details ›</span>
                        </>
                      ) : (
                        <>
                          <strong>{HAZARD_OVERLAYS[overlayId].label}</strong>
                          <span className="hz-strip-muted">not live</span>
                          <span className="hz-strip-act">Legend ›</span>
                        </>
                      )}
                    </button>
                  )}
                  <div className="map-ctrl-group">
                    <MapSwitcher value={baseMapId} onChange={handleBaseMapChange} compact />
                    <HazardSwitcher value={baseMapId} overlay={overlayId} onOverlayChange={setOverlayId} showLegend={false} compact failed={overlayFail.dash} />
                    <button type="button" className={`map-ctrl-btn map-ctrl-boundary ${showBoundaries ? "map-ctrl-btn-active" : ""}`}
                      onClick={() => setShowBoundaries(v => !v)} title="Barangay boundaries" aria-label="Barangay boundaries" aria-pressed={showBoundaries}>
                      <BoundaryIcon />
                    </button>
                    <button className="map-ctrl-btn" onClick={handleDashCenter} title="Center map" aria-label="Center map">
                      <CenterIcon />
                    </button>
                    <button className="map-ctrl-btn" onClick={() => setFullscreenMap(true)} title="Fullscreen map" aria-label="Fullscreen map">
                      <ExpandIcon />
                    </button>
                  </div>
                  <MapContainer
                    bounds={DASH_DEFAULT_BOUNDS}
                    boundsOptions={{ padding: [20, 20] }}
                    style={{ height:"100%", width:"100%", borderRadius:"10px" }}
                    zoomControl={false}
                    scrollWheelZoom={true}>
                    <BaseMapLayers mapId={baseMapId} />
                    <HazardOverlayLayer overlayId={overlayId} onStatus={bad => setOverlayFail(p => p.dash === bad ? p : { ...p, dash: bad })} />
                    <MapRefSetter mapRef={dashMapRef} />
                    <GeoBoundariesLayer
                      selected={selectedStation?.barangay}
                      selectionKey={selectedFEWS}
                      onPick={() => setSelectedFEWS(null)}
                      showAll={showBoundaries}
                      surge={overlayId === "surge"}
                      isLight={baseMapIsLight}
                      padTop={overlayId && isMobileViewport() ? 40 : 8}
                      padLeft={overlayId && !isMobileViewport() ? 180 : 8}
                      padBottom={44}
                    />
                    <HideLeafletPrefix />
                    <MapResizeWatcher />
                    <FlyToStation fews={selectedStation} />
                    <OpenPopup fews={selectedStation} markerRefs={markerRefs} />
                    {allFews.map(f => {
                      const isManualServiceable = !f.isLive && f.manualStatus === "serviceable";
                      const isActuallyLive = f.isLive && isHardwareOnline;
                      const displayStatus  = f.isLive ? getDisplayStatus(f.status, f.waterLevel, isActuallyLive, thresholds) : f.status;
                      const cfg            = STATUS_CONFIG[displayStatus] || STATUS_CONFIG["safe"];
                      const isSel          = selectedFEWS === f.id;
                      const markerColor    = f.isLive
                        ? (isActuallyLive ? cfg.color : "#64748b")
                        : (isManualServiceable ? "#38bdf8" : "#64748b");
                      const isBaseLive = isActuallyLive && displayStatus === "base";
                      const popupTextColor = markerColor;
                      // Light base maps: dark ring so Normal (yellow) and Base markers don't vanish
                      const markerBorderColor = baseMapIsLight ? "#1e293b" : (isBaseLive ? "#94a3b8" : "white");
                      const showPulse = isActuallyLive || isManualServiceable;
                      const icon = L.divIcon({
                        className: "",
                        html: `<div style="position:relative;width:${isSel?"18px":"14px"};height:${isSel?"18px":"14px"}">
                          <div style="position:absolute;inset:0;border-radius:50%;background:${markerColor};border:2px solid ${markerBorderColor};box-shadow:0 0 ${isSel?"12px":"8px"} ${markerColor};z-index:2"></div>
                          ${showPulse ? `<div class="radar-pulse" style="width:${isSel?"18px":"14px"};height:${isSel?"18px":"14px"};background:${markerColor};top:0;left:0;"></div>` : ""}
                        </div>`,
                        iconSize: [isSel?18:14, isSel?18:14],
                        iconAnchor: [isSel?9:7, isSel?9:7],
                      });
                      return (
                        <Marker key={f.id} position={[f.lat, f.lng]} icon={icon}
                          ref={el => { markerRefs.current[f.id] = el; }}
                          eventHandlers={{ click: () => focusStationRow(f) }}>
                          <Popup minWidth={180} maxWidth={260} autoPan={false}>
                            <div style={{ fontFamily:"sans-serif", padding:"2px 0" }}>
                              {f.isLive ? (
                                <>
                                  <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:3 }}>
                                    <strong style={{ fontSize:"clamp(13px, 1.1vw, 16px)", color:"#e8eaed" }}>{f.name}</strong>
                                    <span style={{ fontSize:"clamp(9px, 0.8vw, 11px)", color: isHardwareOnline ? "#22c55e" : "#94a3b8", fontWeight:700 }}>
                                      {isHardwareOnline ? "● LIVE" : "◌ WAITING"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize:"clamp(10px, 0.9vw, 12px)", color:"#e8eaed", marginBottom:3 }}>
                                    {f.location}
                                  </div>
                                  <div style={{ display:"flex", alignItems:"baseline", gap:4, marginBottom:3 }}>
                                    <span style={{ fontSize:"clamp(22px, 1.8vw, 28px)", fontWeight:800, lineHeight:1, color: isHardwareOnline ? popupTextColor : "#94a3b8" }}>
                                      {isHardwareOnline ? convertCm(f.waterLevel, user.unit_preference)?.toFixed(UNIT_DECIMALS[user.unit_preference] ?? 0) : "—"}
                                    </span>
                                    {isHardwareOnline && (
                                      <span style={{ fontSize:"clamp(11px, 0.9vw, 13px)", fontWeight:600, color: popupTextColor }}>{user.unit_preference}</span>
                                    )}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:3 }}>
                                    <strong style={{ fontSize:"clamp(13px, 1.1vw, 16px)", color:"#e8eaed" }}>{f.name}</strong>
                                    <span style={{ fontSize:"clamp(9px, 0.8vw, 11px)", color: isManualServiceable ? "#38bdf8" : "#94a3b8", fontWeight:700 }}>
                                      {isManualServiceable ? "● MANUAL" : "◌ MANUAL"}
                                    </span>
                                  </div>
                                  <div style={{ fontSize:"clamp(10px, 0.9vw, 12px)", color:"#e8eaed", marginBottom:3 }}>
                                    {f.location}
                                  </div>
                                  <div>
                                    <span style={{ fontSize:"clamp(11px, 0.95vw, 14px)", fontWeight:700, lineHeight:1, color: markerColor }}>
                                      {isManualServiceable ? "SERVICEABLE" : "UNSERVICEABLE"}
                                    </span>
                                  </div>
                                </>
                              )}
                              <button onClick={() => {
                                navigator.clipboard.writeText(`${f.lat}, ${f.lng}`);
                                setCopiedId(f.id);
                                if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
                                copiedTimerRef.current = setTimeout(() => {
                                  setCopiedId(null);
                                  copiedTimerRef.current = null;
                                }, 1500);
                              }} style={{ marginTop:"4px", padding:"3px 8px", background:"rgba(255,255,255,0.08)", color:"#e8eaed", border:"1px solid rgba(255,255,255,0.14)", outline:"none", boxShadow:"none", borderRadius:"4px", cursor:"pointer", fontWeight:"700", fontSize:"clamp(10px, 0.85vw, 12px)", width:"100%", transition:"background 0.2s" }}>
                                {copiedId===f.id ? "Copied!" : "Copy Coordinates"}
                              </button>
                            </div>
                          </Popup>
                        </Marker>
                      );
                    })}
                  </MapContainer>
                </div>
              </div>

              {/* ─── WATER LEVEL CHART ─── */}
              <div className="card card-water">
                <div className="card-header">
                  <h2>Water Level</h2>

                  {hasEverHadData && fews1Connected && (
                    <div className="wl-legend-row">
                      <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#ffffff", border: "1px solid rgba(255,255,255,0.4)" }} />Baseline</span>
                      <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#fde047" }} />Normal</span>
                      <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#f97316" }} />Warning</span>
                      <span className="wl-legend"><span className="wl-legend-dot" style={{ background: "#ef4444" }} />Critical</span>
                    </div>
                  )}

                    <span className="card-tag">
                      {hasEverHadData
                        ? (fews1Connected
                            ? <><span className="wl-full">Last 5 hrs</span><span className="wl-abbr">5 hrs</span></>
                            : "Last known data")
                        : fews1Connected ? "Loading…" : "Waiting for data"}
                    </span>
                </div>
                  {hasEverHadData ? (
                    <div className="chart-wrap">
                      <Line data={waterChartData} options={waterChartOptions} />
                    </div>
                  ) : fews1Connected ? (
                    <div className="chart-wrap skeleton" />
                  ) : (
                    <div style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:8 }}>
                      <div style={{ fontSize:24 }}>📡</div>
                      <div style={{ color:"var(--text-3)", fontSize:12, fontWeight:600 }}>Waiting for FEWS 1 to come online</div>
                      <div style={{ color:"var(--text-3)", fontSize:10, fontFamily:"var(--mono)" }}>Data will appear once the sensor starts transmitting</div>
                    </div>
                  )}
              </div>

              {/* ─── STATION STATUS ─── */}
              <StationStatusCard rows={statusRows} onExpand={(id) => setStatusView({ focus: id ?? null, detail: id != null })} />
            </main>

            <aside className="right-sidebar">
              <div className="rsb-header">
                <h3>FEWS Stations</h3>
                <span className="rsb-count">{allFews.length}</span>
              </div>
              <div className="rsb-list">
                {(() => {
                  const liveFews   = allFews.filter(f => f.isLive);
                  const manualFews = allFews.filter(f => !f.isLive);

                  const renderItem = (f) => {
                    const isSel = selectedFEWS === f.id;
                    const isActuallyLive = f.isLive && isHardwareOnline;
                    const displayStatus = f.isLive ? getDisplayStatus(f.status, f.waterLevel, isActuallyLive, thresholds) : f.status;
                    const cfg   = STATUS_CONFIG[displayStatus] || STATUS_CONFIG["safe"];
                    return (
                      <React.Fragment key={f.id}>
                      <button className={`rsb-item ${isSel ? "selected" : ""}`}
                        data-station-id={String(f.id)}
                        onClick={() => {
                          setSelectedFEWS(isSel ? null : f.id);
                          if (!isSel && isMobileViewport()) revealStationCard(f);
                        }}
                        style={{ "--status-color": f.isLive ? cfg.color : "#7e92b4" }}>
                        <div className="rsb-dot" style={{
                          background: f.isLive
                            ? (isActuallyLive ? cfg.color : "#334155")
                            : (f.manualStatus === "serviceable" ? "var(--blue)" : "#334155")
                        }} />
                        <div className="rsb-info">
                          <div className="rsb-name" style={{ display:"flex", alignItems:"center", gap:5 }}>
                            {f.name}
                            {f.isLive && (
                              <span style={{ fontSize: 8, fontWeight: 700, color: isActuallyLive ? "var(--green)" : "var(--text-3)", fontFamily: "var(--mono)" }}>
                                {isActuallyLive ? "LIVE" : "WAITING"}
                              </span>
                            )}
                          </div>
                          <div className="rsb-loc">{f.location || "-"}</div>
                        </div>
                        {f.isLive ? (
                          <div className="rsb-badge" style={{
                            color: isActuallyLive ? cfg.color : "var(--text-3)",
                            background: isActuallyLive ? cfg.bg : "rgba(255,255,255,0.04)"
                          }}>
                            {isActuallyLive ? cfg.label : "—"}
                          </div>
                        ) : (
                          <div className="rsb-badge rsb-badge-manual-size" style={{
                            color: f.manualStatus === "serviceable" ? "var(--blue)" : "var(--text-3)",
                            background: f.manualStatus === "serviceable" ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.04)"
                          }}>
                            {f.manualStatus === "serviceable" ? "SERVICEABLE" : "UNSERVICEABLE"}
                          </div>
                        )}
                      </button>
                      {isSel && renderStationDetail(f, "inline")}
                      </React.Fragment>
                    );
                  };

                  return (
                    <>
                      {liveFews.length > 0 && (
                        <div className={`rsb-section ${rsbOpen.live ? "" : "rsb-section-collapsed"}`}>
                          <button type="button" className="rsb-section-label rsb-section-toggle"
                            aria-expanded={rsbOpen.live}
                            onClick={() => setRsbOpen(p => ({ ...p, live: !p.live }))}>
                            <span>Live · {liveFews.length}</span>
                            <svg className="rsb-section-chev" width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
                              <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                            </svg>
                          </button>
                          <div className="rsb-section-items"><div className="rsb-section-inner">{liveFews.map(renderItem)}</div></div>
                        </div>
                      )}
                      {manualFews.length > 0 && (
                        <div className={`rsb-section ${rsbOpen.manual ? "" : "rsb-section-collapsed"}`}>
                          <button type="button" className="rsb-section-label rsb-section-toggle"
                            aria-expanded={rsbOpen.manual}
                            onClick={() => setRsbOpen(p => ({ ...p, manual: !p.manual }))}>
                            <span>Manual · {manualFews.length}</span>
                            <svg className="rsb-section-chev" width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
                              <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                            </svg>
                          </button>
                          <div className="rsb-section-items"><div className="rsb-section-inner">{manualFews.map(renderItem)}</div></div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              {selectedFEWS && renderStationDetail(allFews.find(s => s.id === selectedFEWS), "bottom")}
            </aside>
          </div>
        )}

          {/* ── FULLSCREEN MAP MODAL ── */}
          {fullscreenMap && (
            <div className="map-fullscreen-overlay">
              <div className="map-fullscreen-box">
                <div className={`map-fullscreen-inner ${fsDrawerOpen ? "fs-drawer-open" : ""} ${baseMapIsLight ? "map-is-light" : ""}`}>
                  <MapContainer
                    bounds={CITY_DEFAULT_BOUNDS}
                    boundsOptions={{ paddingTopLeft: [20, 20], paddingBottomRight: [(fsDrawerOpen && !isMobileViewport()) ? FS_DRAWER_PAD : 20, 20] }}
                    style={{ height:"100%", width:"100%" }}
                    zoomControl={false}
                    scrollWheelZoom={true}
                    minZoom={3}>
                    <BaseMapLayers mapId={baseMapId} />
                    <HazardOverlayLayer overlayId={overlayId} onStatus={bad => setOverlayFail(p => p.fs === bad ? p : { ...p, fs: bad })} />
                    <MapRefSetter mapRef={fsMapRef} />
                    <GeoBoundariesLayer
                      selected={allFews.find(f => f.id === fsSelectedFEWS)?.barangay}
                      selectionKey={fsSelectedFEWS}
                      onPick={() => setFsSelectedFEWS(null)}
                      showAll={showBoundaries}
                      surge={overlayId === "surge"}
                      isLight={baseMapIsLight}
                      padTop={isMobileViewport() ? 100 : 64}
                      padLeft={overlayId && !isMobileViewport() ? 442 : 8}
                      padRight={fsDrawerOpen && !isMobileViewport() ? FS_DRAWER_PAD : 8}
                      padBottom={isMobileViewport()
                        ? (fsDrawerOpen ? Math.round(window.innerHeight * FS_SHEET_VH) + 56 : 90)
                        : 72}
                    />
                    <HideLeafletPrefix />
                    <FsMarkerPanes />
                    <ZoomWatcher onZoom={setFsZoom} />
                    {allFews.map(f => {
                      const isManualServiceable = !f.isLive && f.manualStatus === "serviceable";
                      const isActuallyLive = f.isLive && isHardwareOnline;
                      const displayStatus = f.isLive ? getDisplayStatus(f.status, f.waterLevel, isActuallyLive, thresholds) : f.status;
                      const cfg = STATUS_CONFIG[displayStatus] || STATUS_CONFIG["safe"];
                      const markerColor = f.isLive
                        ? (isActuallyLive ? cfg.color : "#64748b")
                        : (isManualServiceable ? "#38bdf8" : "#64748b");
                      const markerBorderColor = baseMapIsLight
                        ? "#1e293b"
                        : ((isActuallyLive && displayStatus === "base") ? "#94a3b8" : "white");
                      const showPulse = isActuallyLive || isManualServiceable;
                      const isFsSel = fsSelectedFEWS === f.id;
                      const statusWord = f.isLive
                        ? (isActuallyLive ? "LIVE" : "WAITING")
                        : (isManualServiceable ? "SERVICEABLE" : "UNSERVICEABLE");
                      const statusColor = baseMapIsLight
                        ? (f.isLive
                            ? (isActuallyLive ? "#15803d" : "#475569")
                            : (isManualServiceable ? "#0369a1" : "#475569"))
                        : (f.isLive
                            ? (isActuallyLive ? "#22c55e" : "#94a3b8")
                            : (isManualServiceable ? "#38bdf8" : "#9aa0a8"));
                      const iconArgs = {
                        name: f.name, statusWord, statusColor,
                        markerColor, markerBorderColor, showPulse, isSel: isFsSel,
                        // phone: label only for the live station, the selected one, or when zoomed in
                        showLabel: !isMobileViewport() || isFsSel || f.isLive || (fsZoom != null && fsZoom >= FS_LABELS_ZOOM),
                      };
                      return (
                        <React.Fragment key={f.id}>
                          <Marker position={[f.lat, f.lng]} icon={makeFsLabelIcon({ ...iconArgs, part: "label" })}
                            pane="fs-labels"
                            zIndexOffset={isFsSel ? 1000 : 0}
                            eventHandlers={{ click: () => selectFsStation(f.id) }} />
                          <Marker position={[f.lat, f.lng]} icon={makeFsLabelIcon({ ...iconArgs, part: "dot" })}
                            pane="fs-dots"
                            zIndexOffset={isFsSel ? 1000 : 0}
                            eventHandlers={{ click: () => selectFsStation(f.id) }} />
                        </React.Fragment>
                      );
                    })}
                  </MapContainer>

                  {/* Map title — top left (the zoom buttons that used to sit here are gone) */}
                  <div className="map-fs-title">FEWS Map</div>

                  {/* Status pill — bottom left, next to the buttons */}
                  <div className="map-fs-pill">
                    <span className="map-fs-pill-dot" style={{ background: alertCount > 0 ? "#ef4444" : "#22c55e" }} />
                    {allFews.filter(f => f.isLive && isHardwareOnline).length} live
                    {" · "}{allFews.filter(f => !f.isLive).length} manual
                    {" · "}{alertCount} alert{alertCount === 1 ? "" : "s"}
                  </div>

                  <FsDrawer
                    open={fsDrawerOpen}
                    onToggle={() => setFsDrawerOpen(o => !o)}
                    stations={allFews}
                    selectedId={fsSelectedFEWS}
                    onSelect={selectFsStation}
                    onBack={handleFsBack}
                    isHardwareOnline={isHardwareOnline}
                    thresholds={thresholds}
                    unitPref={user.unit_preference}
                    todayStats={todayStats}
                    lastUpdatedStr={lastUpdatedStr}
                    fews1Info={fews1Info}
                    sirens={sirens}
                    sirenLoading={sirenLoading}
                    canSiren={can(user.role, "sirenControl")}
                    onToggleSiren={toggleSiren}
                    isLight={baseMapIsLight}
                  />

                  <HazardLegendCard overlay={overlayId} isLight={baseMapIsLight} failed={overlayFail.fs} />
                  {overlayId && overlayFail.fs && (
                    <div className="hz-legend-fail hz-fs-warn" role="status">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
                      </svg>
                      <span><strong>Layer unavailable.</strong> No color on the map does not mean no hazard.</span>
                    </div>
                  )}

                  {/* Map controls — bottom left */}
                  <div className="map-ctrl-group map-ctrl-group-fs">
                    <MapSwitcher value={baseMapId} onChange={handleBaseMapChange} lightPanel onOpen={closeSheetForPanel} />
                    <HazardSwitcher value={baseMapId} overlay={overlayId} onOverlayChange={setOverlayId} showLegend={false} lightPanel failed={overlayFail.fs} onOpen={closeSheetForPanel} />
                    <button type="button" className={`map-ctrl-btn map-ctrl-boundary ${showBoundaries ? "map-ctrl-btn-active" : ""}`}
                      onClick={() => setShowBoundaries(v => !v)} title="Barangay boundaries" aria-label="Barangay boundaries" aria-pressed={showBoundaries}>
                      <BoundaryIcon />
                    </button>
                    <button className="map-ctrl-btn" onClick={handleFsCenter} title="Center map" aria-label="Center map">
                      <CenterIcon />
                    </button>
                    <button className="map-ctrl-btn" onClick={closeFullscreen} title="Exit fullscreen" aria-label="Exit fullscreen">
                      <CollapseIcon />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {statusView && !statusView.detail && (
            <StationStatusModal rows={statusRows} focusId={statusView.focus} onClose={() => setStatusView(null)} />
          )}

          {statusView?.detail && (() => {
            const f = allFews.find(x => x.id === statusView.focus);
            const row = statusRows.find(x => x.id === statusView.focus);
            if (!f || !row) return null;
            const src = f.isLive ? fews1Info : {};
            const info = {
              installed:   src.installed_date || f.installedDate,
              hw:          src.hw_technician  || f.hw_technician,
              sw:          src.sw_technician  || f.sw_technician,
              description: cleanText(f.isLive ? src.description : f.description),
            };
            return (
              <StationDetailView
                key={f.id}
                row={row}
                station={f}
                info={info}
                thresholds={thresholds}
                fmt={(cm) => formatWaterLevel(cm, user.unit_preference)}
                lastSync={lastUpdatedStr}
                today={todayStats[`fews_${f.id}`]}
                coords={`${fmtCoord(f.lat)}, ${fmtCoord(f.lng)}`}
                isLight={baseMapIsLight}
                tiles={<><BaseMapLayers mapId={baseMapId} /><HideLeafletPrefix /></>}
                TrendChart={TrendChart}
                unitPref={user.unit_preference}
                thresholdsLoaded={thresholdsLoaded}
                sirenOn={!!sirens[f.id]}
                fetchJson={(path) => authFetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })}
                onBack={() => setStatusView({ focus: f.id })}
                onClose={() => setStatusView(null)}
              />
            );
          })()}

        {activeNav === "Statistics"  && <StatisticsPage userRole={user.role} token={token} manualFews={manualFews} unitPref={user.unit_preference} thresholds={thresholds} thresholdsLoaded={thresholdsLoaded} showToast={showToast} />}
        {activeNav === "UnitControl" && <UnitControlPage allFews={allFews} manualFews={manualFews} fews1Connected={isHardwareOnline} userRole={user.role} userName={user.name} unitPreference={user.unit_preference} addLog={addLog} token={token} onThresholdSaved={(t) => setThresholds(t)} onManualUnitSaved={(updated) => setManualFews(prev => prev.map(m => m.device_id === updated.device_id ? updated : m))} />}
        {activeNav === "Logs"        && <LogsPage token={token} userRole={user.role} showToast={showToast} />}
        {activeNav === "Settings"    && <SettingsPage
          userRole={user.role}
          userName={user.name}
          user={user}
          onUserUpdate={(u) => {
            const normalized = normalizeUser(u);
            setUser(normalized);
            getStorage().setItem("user", JSON.stringify(normalized));
          }}
          token={token}
          addLog={addLog}
        />}
      </div>
      </div>
    </div>
    </ErrorBoundary>
  );
}