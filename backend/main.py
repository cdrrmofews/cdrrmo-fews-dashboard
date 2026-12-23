from fastapi import FastAPI, HTTPException, Depends, Header
from mqtt_bridge import start_bridge_thread
from fastapi.middleware.cors import CORSMiddleware

import jwt
from pydantic import BaseModel

from database import get_db, release_db, init_db
from auth import hash_password, verify_password, create_token, decode_token

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

import os, uuid, base64, re, time, threading, json
from supabase import create_client

from datetime import datetime

from models import (
    LoginRequest, CreateUserRequest, UpdateUserRequest,
    UpdateProfileRequest, ChangeEmailRequest, ChangePasswordRequest,
    ChangePhoneRequest, SmsEnabledRequest, CreateLogRequest,
    SirenRequest, UpdateUnitRequest, PushSubscribeRequest,
    UpdateNotifPrefsRequest, UpdateManualUnitRequest,
    UpdateDisplayPrefsRequest,
)

DEPLOY_TIME          = datetime.utcnow().isoformat()
SUPABASE_URL         = os.environ.get("SUPABASE_URL")
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY")
supabase             = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY) if SUPABASE_URL and SUPABASE_SERVICE_KEY else None

# --- APP SETUP ---

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://cdrrmo-fews.vercel.app",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin"
        return response

app.add_middleware(SecurityHeadersMiddleware)

limiter = Limiter(key_func=get_remote_address)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
VALID_ROLES = {"Admin", "Operator"}
LOG_TYPES_BY_ROLE = {
    "Admin":    ["info", "baseline", "warning", "danger", "connectivity", "system"],
    "Operator": ["info", "baseline", "warning", "danger", "connectivity"],
}

# Philippine mobile numbers only. Accepts 09XXXXXXXXX, 9XXXXXXXXX,
# 639XXXXXXXXX and +639XXXXXXXXX (spaces and dashes allowed) and returns
# the stored form +639XXXXXXXXX, or None if the number is not valid.
# Keep in sync with normalizePhMobile() in the frontend App.jsx.
PH_PHONE_ERROR = "Enter a Philippine mobile number, like 09171234567."

def normalize_ph_mobile(raw):
    digits = re.sub(r"[\s\-]", "", raw or "")
    m = re.fullmatch(r"(?:\+?63|0)?(9[0-9]{9})", digits)
    return f"+63{m.group(1)}" if m else None

@app.on_event("startup")
def startup():
    threading.Thread(target=cleanup_logs, daemon=True).start()
    print("[CLEANUP] Log retention thread started (365 days)")
    try:
        init_db()
        conn = get_db()
        cur  = conn.cursor()
        try:
            cur.execute("SELECT id FROM fews_units WHERE device_id = 'fews_1'")
            if not cur.fetchone():
                cur.execute("""
                    INSERT INTO fews_units (device_id, name, location, installed_date, hw_technician, sw_technician, description, threshold_warning, threshold_danger)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (
                    "fews_1", "FEWS 1", "Bridge of Progress", "-",
                    "Engr. Andrew Van Ryan / Engr. Katrina Rivera",
                    "Zhenrel Ocampo",
                    "Deployed at the Bridge of Progress along Calumpang River, Batangas City. Monitors the water level of the river passing beneath the bridge to provide early flood warnings for the surrounding community.",
                    200, 300
                ))
            cur.execute("""
                CREATE TABLE IF NOT EXISTS manual_fews_units (
                    id             SERIAL PRIMARY KEY,
                    device_id      TEXT UNIQUE NOT NULL,
                    name           TEXT NOT NULL,
                    location       TEXT NOT NULL,
                    latitude       DOUBLE PRECISION NOT NULL,
                    longitude      DOUBLE PRECISION NOT NULL,
                    status         TEXT NOT NULL DEFAULT 'serviceable',
                    description    TEXT DEFAULT '',
                    hw_technician  TEXT DEFAULT '',
                    installed_date TEXT DEFAULT '',
                    created_at     TIMESTAMPTZ DEFAULT NOW(),
                    updated_at     TIMESTAMPTZ DEFAULT NOW()
                )
            """)
            cur.execute("SELECT COUNT(*) as cnt FROM manual_fews_units")
            if cur.fetchone()["cnt"] == 0:
                manual_seed = [
                    ("manual_1",  "FEWS 1",  "Cuta Sitio Buhanginan",                 13.746451, 121.061156, "serviceable",   "Monitors the river segment along Sitio Buhanginan in Barangay Cuta, providing early flood warning for nearby residential areas."),
                    ("manual_2",  "FEWS 2",  "Kumintang Ibaba Sitio Ferry",           13.761058, 121.066804, "unserviceable", "Deployed near the ferry crossing in Sitio Ferry, Kumintang Ibaba. Currently unserviceable due to stolen wire and sensor components; repair pending."),
                    ("manual_3",  "FEWS 3",  "Libjo Old San Vicente",                 13.732562, 121.073700, "serviceable",   "Monitors water levels along the river in Old San Vicente, Barangay Libjo, supporting flood early warning for the community."),
                    ("manual_4",  "FEWS 4",  "Malitam",                               13.747917, 121.055238, "serviceable",   "Installed along the riverbank in Barangay Malitam to monitor rising water levels and alert nearby residents of potential flooding."),
                    ("manual_5",  "FEWS 5",  "Pallocan East",                         13.755576, 121.079892, "serviceable",   "Monitors the river passing through Barangay Pallocan East, providing flood alerts to residents along the waterway."),
                    ("manual_6",  "FEWS 6",  "Pallocan West Sitio Ternate",           13.748540, 121.065023, "serviceable",   "Deployed in Sitio Ternate, Pallocan West. Scheduled for replacement of its liquid level controller."),
                    ("manual_7",  "FEWS 7",  "Pallocan West Sitio Ternate Creek",     13.749544, 121.065986, "serviceable",   "Monitors the creek in Sitio Ternate, Pallocan West. Scheduled for replacement of one siren unit."),
                    ("manual_8",  "FEWS 8",  "Poblacion 1",                           13.754366, 121.062169, "serviceable",   "Monitors river conditions within Barangay Poblacion 1 to support early flood warning for the town center."),
                    ("manual_9",  "FEWS 9",  "Poblacion 2",                           13.755707, 121.062567, "serviceable",   "Monitors river conditions within Barangay Poblacion 2 to support early flood warning for the town center."),
                    ("manual_10", "FEWS 10", "Poblacion 3",                           13.756666, 121.063044, "serviceable",   "Monitors river conditions within Barangay Poblacion 3 to support early flood warning for the town center."),
                    ("manual_11", "FEWS 11", "Poblacion 4",                           13.759262, 121.064646, "serviceable",   "Monitors river conditions within Barangay Poblacion 4 to support early flood warning for the town center."),
                    ("manual_12", "FEWS 12", "Poblacion 24",                          13.759710, 121.053972, "unserviceable", "Monitors river conditions within Barangay Poblacion 24. Currently unserviceable — one unit was reported unserviceable following a resident complaint."),
                    ("manual_13", "FEWS 13", "San Isidro Sitio Gitna",                13.737219, 121.072214, "unserviceable", "Monitors the creek in Sitio Gitna, Barangay San Isidro. Currently unserviceable and dismantled due to ongoing creek construction work."),
                    ("manual_14", "FEWS 14", "San Isidro Sitio Gitna Little Simlong", 13.736153, 121.072892, "unserviceable", "Monitors the creek near Little Simlong, Sitio Gitna, Barangay San Isidro. Currently unserviceable and dismantled due to ongoing creek construction work."),
                    ("manual_15", "FEWS 15", "Talahib Pandayan",                      13.641939, 121.143401, "serviceable",   "Monitors flood-prone areas in Barangay Talahib Pandayan. Slated for relocation to a more effective monitoring site."),
                    ("manual_16", "FEWS 16", "Tierra Verde Ville Entrance",           13.752524, 121.070501, "serviceable",   "Installed at the entrance of Tierra Verde Ville subdivision to monitor rising water levels in the surrounding area."),
                    ("manual_17", "FEWS 17", "Tierra Verde Ville Inside",             13.751590, 121.071212, "serviceable",   "Installed within Tierra Verde Ville subdivision to monitor rising water levels in the surrounding area."),
                    ("manual_18", "FEWS 18", "Wawa – COURT",                          13.761058, 121.052390, "unserviceable", "Monitors river conditions near the court area in Barangay Wawa. Currently unserviceable and slated for relocation."),
                ]
                for device_id, name, location, lat, lng, status, desc in manual_seed:
                    cur.execute("""
                        INSERT INTO manual_fews_units
                            (device_id, name, location, latitude, longitude, status, description, hw_technician)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """, (device_id, name, location, lat, lng, status, desc,
                          "Monitoring, Information and Analytics Division"))
                print("[STARTUP] Seeded 18 manual FEWS units")
            cur.execute("""
                CREATE TABLE IF NOT EXISTS push_subscriptions (
                    id         SERIAL PRIMARY KEY,
                    endpoint   TEXT UNIQUE NOT NULL,
                    sub_json   TEXT NOT NULL,
                    created_at TIMESTAMPTZ DEFAULT NOW()
                )
            """)
            cur.execute("""
                ALTER TABLE users
                ADD COLUMN IF NOT EXISTS notif_push_enabled   BOOLEAN DEFAULT TRUE,
                ADD COLUMN IF NOT EXISTS notif_audio_enabled  BOOLEAN DEFAULT TRUE,
                ADD COLUMN IF NOT EXISTS notif_banner_enabled BOOLEAN DEFAULT TRUE,
                ADD COLUMN IF NOT EXISTS notif_ticker_enabled BOOLEAN DEFAULT TRUE,
                ADD COLUMN IF NOT EXISTS unit_preference       TEXT DEFAULT 'cm',
                ADD COLUMN IF NOT EXISTS map_preference        TEXT DEFAULT 'dark'
            """)
            cur.execute("""
                ALTER TABLE push_subscriptions
                  ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)
            """)
            cur.execute("""
                CREATE TABLE IF NOT EXISTS dms_reports (
                    id           SERIAL PRIMARY KEY,
                    report_type  TEXT NOT NULL,
                    period       TEXT NOT NULL,
                    title        TEXT NOT NULL,
                    filename     TEXT NOT NULL,
                    storage_path TEXT NOT NULL,
                    file_size    INTEGER NOT NULL DEFAULT 0,
                    sent_by      TEXT DEFAULT '',
                    created_at   TIMESTAMPTZ DEFAULT NOW(),
                    UNIQUE (report_type, period)
                )
            """)
            # TEMP: the sensor value exactly as the device sent it (before the offset and the cap)
            cur.execute("""
                ALTER TABLE sensor_readings
                  ADD COLUMN IF NOT EXISTS raw_cm DOUBLE PRECISION
            """)
            conn.commit()
        except Exception as e:
            print(f"[STARTUP] Migration error: {e}")
            conn.rollback()
        finally:
            cur.close()
            release_db(conn)
    except Exception as e:
        print(f"[STARTUP] DB connection failed, continuing anyway: {e}")
    start_bridge_thread()

# --- AUTH HELPERS ---

def get_current_user(authorization: str = Header(...)):
    try:
        scheme, token = authorization.split()
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid auth scheme")
    if scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Invalid auth scheme")

    try:
        payload = decode_token(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    user_id = int(payload["sub"])
    token_version = payload.get("token_version", 0)

    try:
        conn = get_db()
    except Exception:
        raise HTTPException(status_code=503, detail="Database temporarily unavailable, please retry")

    cur = conn.cursor()
    try:
        cur.execute("SELECT token_version FROM users WHERE id = %s", (user_id,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="User no longer exists")
        if row["token_version"] != token_version:
            raise HTTPException(status_code=401, detail="Session expired")
    finally:
        cur.close()
        release_db(conn)

    return payload

def require_admin(user=Depends(get_current_user)):
    if user.get("role") != "Admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user

# --- AUTH ---

@app.post("/login")
@limiter.limit("10/minute")
def login(request: Request, req: LoginRequest):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute(
            "SELECT * FROM users WHERE email = %s OR name = %s",
            (req.username, req.username)
        )
        user = cur.fetchone()
        if not user or not verify_password(req.password, user["password"]):
            raise HTTPException(status_code=401, detail="Invalid credentials")
        token = create_token(user["id"], user["role"], user["token_version"], req.remember_me)

        cur.execute("""
            INSERT INTO system_logs (station, type, message, user_name)
            VALUES (%s, %s, %s, %s)
        """, (
            "System", "system",
            f"{user['name']} ({user['role']}, {user['department']}) has logged in to the system",
            user["name"]
        ))
        conn.commit()

        return {
            "token":      token,
            "username":   user["name"],
            "role":       user["role"],
            "department": user["department"],
            "email":      user["email"],
            "id":         user["id"],
            "photo":      user.get("photo"),
            "phone":      user.get("phone"),
            "notif_push_enabled":   user.get("notif_push_enabled", True),
            "notif_audio_enabled":  user.get("notif_audio_enabled", True),
            "notif_banner_enabled": user.get("notif_banner_enabled", True),
            "notif_ticker_enabled": user.get("notif_ticker_enabled", True),
            "unit_preference":      user.get("unit_preference", "cm"),
            "map_preference":       user.get("map_preference") or "dark",
        }
    finally:
        cur.close()
        release_db(conn)

@app.post("/logout")
def logout(user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        cur.execute("SELECT name, role, department FROM users WHERE id = %s", (user_id,))
        row = cur.fetchone()
        cur.execute(
            "UPDATE users SET token_version = token_version + 1 WHERE id = %s",
            (user_id,)
        )
        if row:
            cur.execute("""
                INSERT INTO system_logs (station, type, message, user_name)
                VALUES (%s, %s, %s, %s)
            """, (
                "System", "system",
                f"{row['name']} ({row['role']}, {row['department']}) has logged out of the system",
                row["name"],
            ))
        conn.commit()
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

# --- PROFILE ---

@app.put("/users/me")
def update_profile(req: UpdateProfileRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        fields = []
        values = []
        if req.name is not None:
            fields.append("name = %s")
            values.append(req.name)

        if req.photo is not None:
            # If it's a base64 image, upload to Supabase Storage
            if req.photo.startswith("data:image/"):
                if supabase is None:
                    raise HTTPException(status_code=500, detail="Storage not configured.")
                try:
                    header, data = req.photo.split(",", 1)
                    decoded = base64.b64decode(data)
                    if len(decoded) > 5 * 1024 * 1024:
                        raise HTTPException(status_code=400, detail="Photo must be under 5MB.")
                    mime_match = re.search(r"data:(image/\w+);base64", header)
                    mime_type  = mime_match.group(1) if mime_match else "image/jpeg"
                    ext        = mime_type.split("/")[1]
                    filename   = f"user_{user_id}_{uuid.uuid4().hex[:8]}.{ext}"
                    supabase.storage.from_("avatars").upload(
                        filename,
                        decoded,
                        {"content-type": mime_type, "upsert": "true"}
                    )
                    photo_url = f"{SUPABASE_URL}/storage/v1/object/public/avatars/{filename}"
                except HTTPException:
                    raise
                except Exception as e:
                    raise HTTPException(status_code=500, detail=f"Photo upload failed: {e}")
                fields.append("photo = %s")
                values.append(photo_url)
            else:
                # Already a URL, save as-is
                fields.append("photo = %s")
                values.append(req.photo)

        if not fields:
            raise HTTPException(status_code=400, detail="Nothing to update")
        values.append(user_id)
        cur.execute(
            f"UPDATE users SET {', '.join(fields)} WHERE id = %s RETURNING id, name, email, role, department, photo",
            values
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/me/email")
def change_email(req: ChangeEmailRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        cur.execute("SELECT id FROM users WHERE email = %s AND id != %s", (req.email, user_id))
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="Email already in use by another account.")
        cur.execute(
            "UPDATE users SET email = %s WHERE id = %s RETURNING id, name, email, role, department, photo",
            (req.email, user_id)
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/me/password")
def change_password(req: ChangePasswordRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        cur.execute("SELECT * FROM users WHERE id = %s", (user_id,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        if not verify_password(req.current_password, row["password"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")
        if len(req.new_password) < 6:
            raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
        cur.execute(
            "UPDATE users SET password = %s, token_version = token_version + 1 WHERE id = %s RETURNING id",
            (hash_password(req.new_password), user_id)
        )
        conn.commit()
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/me/phone")
def change_phone(req: ChangePhoneRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        phone = normalize_ph_mobile(req.phone)
        if not phone:
            raise HTTPException(status_code=400, detail=PH_PHONE_ERROR)
        user_id = int(user["sub"])
        cur.execute(
            "UPDATE users SET phone = %s WHERE id = %s RETURNING id, name, email, role, department, photo, phone",
            (phone, user_id)
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/me/notifications")
def update_notif_prefs(req: UpdateNotifPrefsRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        fields = []
        values = []
        if req.push_enabled   is not None: fields.append("notif_push_enabled = %s");   values.append(req.push_enabled)
        if req.audio_enabled  is not None: fields.append("notif_audio_enabled = %s");  values.append(req.audio_enabled)
        if req.banner_enabled is not None: fields.append("notif_banner_enabled = %s"); values.append(req.banner_enabled)
        if req.ticker_enabled is not None: fields.append("notif_ticker_enabled = %s"); values.append(req.ticker_enabled)
        if not fields:
            raise HTTPException(status_code=400, detail="Nothing to update")
        values.append(user_id)
        cur.execute(
            f"""UPDATE users SET {', '.join(fields)} WHERE id = %s
                RETURNING id, notif_push_enabled, notif_audio_enabled, notif_banner_enabled, notif_ticker_enabled""",
            values
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/me/display")
def update_display_prefs(req: UpdateDisplayPrefsRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        if req.unit_preference not in ("cm", "m", "ft", "in"):
            raise HTTPException(status_code=400, detail="Invalid unit preference.")
        cur.execute(
            "UPDATE users SET unit_preference = %s WHERE id = %s RETURNING id, unit_preference",
            (req.unit_preference, user_id)
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

# Base-map choice for the dashboard / fullscreen map (one per user)
VALID_MAP_PREFS = {"light", "dark", "bright", "terrain", "positron", "osm"}

class UpdateMapPrefRequest(BaseModel):
    map_preference: str

@app.put("/users/me/map")
def update_map_pref(req: UpdateMapPrefRequest, user=Depends(get_current_user)):
    if req.map_preference not in VALID_MAP_PREFS:
        raise HTTPException(status_code=400, detail="Invalid map preference.")
    conn = get_db()
    cur  = conn.cursor()
    try:
        user_id = int(user["sub"])
        cur.execute(
            "UPDATE users SET map_preference = %s WHERE id = %s RETURNING id, map_preference",
            (req.map_preference, user_id)
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/{user_id}/sms")
def update_sms_enabled(user_id: int, req: SmsEnabledRequest, admin=Depends(require_admin)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute(
            "UPDATE users SET sms_enabled = %s WHERE id = %s RETURNING id",
            (req.sms_enabled, user_id)
        )
        conn.commit()
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="User not found")
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

# FEWS 1 barangay: same rule as the manual stations, looked up again only when the coordinates change
_fews1_barangay = {"key": None, "name": None}

def lookup_fews1_barangay(conn, cur, lat, lng):
    if lat is None or lng is None:
        return None
    try:
        key = (round(float(lat), 4), round(float(lng), 4))
        if key != _fews1_barangay["key"]:
            cur.execute(
                "SELECT barangay FROM public.barangay_for_point(%s, %s)",
                (float(lat), float(lng)),
            )
            row = cur.fetchone()
            _fews1_barangay.update(key=key, name=row["barangay"] if row else None)
        return _fews1_barangay["name"]
    except Exception as e:
        print(f"[GEO] FEWS 1 barangay lookup failed: {e}")
        conn.rollback()  # a geofence failure must never block the reading
        return None

# --- SENSOR DATA ---

@app.get("/data/latest")
def latest():
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT DISTINCT ON (device_id) *
            FROM sensor_readings
            ORDER BY device_id, timestamp DESC
        """)
        rows = cur.fetchall()
        result = {}
        for row in rows:
            key = row["device_id"].lower().replace("-", "_").replace(" ", "_")
            result[key] = dict(row)
            result[key].pop("raw_cm", None)  # TEMP: the raw device value stays out of this public endpoint
        fews1 = result.get("fews_1")
        if fews1:
            fews1["barangay"] = lookup_fews1_barangay(conn, cur, fews1.get("latitude"), fews1.get("longitude"))
        return result
    finally:
        cur.close()
        release_db(conn)

@app.get("/data/history")
def history():
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT device_id, water_level_cm, timestamp
            FROM sensor_readings
            WHERE device_id = 'fews_1'
            AND timestamp >= NOW() - INTERVAL '5 hours 40 minutes'
            ORDER BY timestamp ASC
        """)
        rows = cur.fetchall()
        return [dict(r) for r in rows]
    finally:
        cur.close()
        release_db(conn)

@app.get("/data/today-range")
def today_range():
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT device_id, MIN(water_level_cm) as low, MAX(water_level_cm) as high
            FROM sensor_readings
            WHERE (timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date =
                  (NOW() AT TIME ZONE 'Asia/Manila')::date
            GROUP BY device_id
        """)
        rows = cur.fetchall()
        result = {}
        for row in rows:
            key = row["device_id"].lower().replace("-", "_").replace(" ", "_")
            result[key] = {"high": row["high"], "low": row["low"]}
        return result
    finally:
        cur.close()
        release_db(conn)

@app.get("/status/fews1")
def fews1_status():
    from mqtt_bridge import get_last_online
    last = get_last_online("fews_1")
    if last == 0:
        return { "online": False, "last_seen": None }
    age = time.time() - last
    return {
        "online":    age < 180,
        "last_seen": last,
    }
# --- SYSTEM LOGS ---

@app.post("/logs")
def create_log(req: CreateLogRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            INSERT INTO system_logs (station, type, message, user_name)
            VALUES (%s, %s, %s, %s)
            RETURNING id, station, type, message, user_name, timestamp
        """, (req.station, req.type, req.message, req.user_name))
        conn.commit()
        return cur.fetchone()
    finally:
        cur.close()
        release_db(conn)

def cleanup_logs():
    """Delete logs older than 365 days. Runs on startup and every 24h."""
    while True:
        conn = None
        try:
            conn = get_db()
            cur  = conn.cursor()
            try:
                cur.execute("""
                    DELETE FROM system_logs
                    WHERE timestamp < NOW() - INTERVAL '365 days'
                """)
                deleted = cur.rowcount
                conn.commit()
                if deleted > 0:
                    print(f"[CLEANUP] Deleted {deleted} logs older than 365 days")
            finally:
                cur.close()
                release_db(conn)
        except Exception as e:
            print(f"[CLEANUP] Error: {e}")
            if conn:
                release_db(conn)
            time.sleep(300)  # retry in 5 minutes on failure
            continue
        time.sleep(86400)  # 24 hours

def _build_log_filters(
    search:    str,
    station:   str,
    type:      str,
    date_from: str,
    date_to:   str,
    user_role: str,
):
    filters = []
    params  = []

    if search:
        filters.append("(message ILIKE %s OR station ILIKE %s)")
        params.extend([f"%{search}%", f"%{search}%"])
    if station:
        filters.append("station = %s")
        params.append(station)
    allowed_log_types = LOG_TYPES_BY_ROLE.get(user_role, LOG_TYPES_BY_ROLE["Operator"])
    if type and type in allowed_log_types:
        filters.append("type = %s")
        params.append(type)
    elif type and type not in allowed_log_types:
        filters.append("type = ANY(%s)")
        params.append(allowed_log_types)
    else:
        filters.append("type = ANY(%s)")
        params.append(allowed_log_types)
    if date_from:
        filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date >= %s::date")
        params.append(date_from)
    if date_to:
        filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date <= %s::date")
        params.append(date_to)

    where = ("WHERE " + " AND ".join(filters)) if filters else ""
    return filters, params, where

@app.get("/logs")
def get_logs(
    limit:     int = 30,
    offset:    int = 0,
    search:    str = "",
    station:   str = "",
    type:      str = "",
    date_from: str = "",
    date_to:   str = "",
    user=Depends(get_current_user)
):
    conn = get_db()
    cur  = conn.cursor()
    try:
        filters, params, where = _build_log_filters(
            search, station, type, date_from, date_to, user.get("role", "Operator")
        )

        # Get counts per type + total
        cur.execute(f"""
            SELECT type, COUNT(*) as count
            FROM system_logs
            {where}
            GROUP BY type
        """, params)
        type_counts = { row["type"]: row["count"] for row in cur.fetchall() }

        # Get paginated rows
        cur.execute(f"""
            SELECT id, station, type, message, user_name, timestamp
            FROM system_logs
            {where}
            ORDER BY timestamp DESC
            LIMIT %s OFFSET %s
        """, params + [min(limit, 100), offset])
        rows = cur.fetchall()

        return {
            "rows":   [dict(r) for r in rows],
            "counts": {
                "info":         type_counts.get("info",         0),
                "baseline":     type_counts.get("baseline",     0),
                "warning":      type_counts.get("warning",      0),
                "danger":       type_counts.get("danger",       0),
                "connectivity": type_counts.get("connectivity", 0),
                "system":       type_counts.get("system",       0),
                "total":        sum(type_counts.values()),
            }
        }
    finally:
        cur.close()
        release_db(conn)

@app.get("/logs/export")
def export_logs(
    search:    str = "",
    station:   str = "",
    type:      str = "",
    date_from: str = "",
    date_to:   str = "",
    user=Depends(get_current_user)
):
    conn = get_db()
    cur  = conn.cursor()
    try:
        filters, params, where = _build_log_filters(
            search, station, type, date_from, date_to, user.get("role", "Operator")
        )

        cur.execute(f"""
            SELECT id, station, type, message, user_name, timestamp
            FROM system_logs
            {where}
            ORDER BY timestamp DESC
        """, params)
        rows = cur.fetchall()
        return [dict(r) for r in rows]
    finally:
        cur.close()
        release_db(conn)

# --- STATISTICS ---

STATUS_TYPE_LABELS = {
    "baseline": "BASE",
    "info":     "NORMAL",
    "warning":  "WARNING",
    "danger":   "CRITICAL",
}

@app.get("/stats/status-breakdown")
def stats_status_breakdown(
    date_from: str = "",
    date_to:   str = "",
    user=Depends(get_current_user)
):
    conn = get_db()
    cur  = conn.cursor()
    try:
        filters = ["type = ANY(%s)"]
        params  = [list(STATUS_TYPE_LABELS.keys())]
        if date_from:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date >= %s::date")
            params.append(date_from)
        if date_to:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date <= %s::date")
            params.append(date_to)
        where = "WHERE " + " AND ".join(filters)

        cur.execute(f"""
            SELECT
                date_trunc('week', (timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila'))::date AS week_start,
                type,
                COUNT(*) AS count
            FROM system_logs
            {where}
            GROUP BY week_start, type
            ORDER BY week_start ASC
        """, params)
        rows = cur.fetchall()

        weeks = {}
        for row in rows:
            wk = row["week_start"].isoformat()
            if wk not in weeks:
                weeks[wk] = {"BASE": 0, "NORMAL": 0, "WARNING": 0, "CRITICAL": 0, "total": 0}
            label = STATUS_TYPE_LABELS.get(row["type"])
            if label:
                weeks[wk][label] += row["count"]
                weeks[wk]["total"] += row["count"]

        result = []
        for wk in sorted(weeks.keys()):
            w = weeks[wk]
            total = w["total"] or 1  # avoid div-by-zero on an empty week
            result.append({
                "week_start":     wk,
                "base_pct":       round(w["BASE"]     / total * 100, 1),
                "normal_pct":     round(w["NORMAL"]   / total * 100, 1),
                "warning_pct":    round(w["WARNING"]  / total * 100, 1),
                "critical_pct":   round(w["CRITICAL"] / total * 100, 1),
                "total_readings": w["total"],
            })
        return result
    finally:
        cur.close()
        release_db(conn)

@app.get("/stats/uptime")
def stats_uptime(
    date_from: str = "",
    date_to:   str = "",
    user=Depends(get_current_user)
):
    conn = get_db()
    cur  = conn.cursor()
    try:
        filters = ["type = 'connectivity'"]
        params  = []
        if date_from:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date >= %s::date")
            params.append(date_from)
        if date_to:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date <= %s::date")
            params.append(date_to)
        where = "WHERE " + " AND ".join(filters)

        cur.execute(f"""
            SELECT message, timestamp
            FROM system_logs
            {where}
            ORDER BY timestamp ASC
        """, params)
        rows = cur.fetchall()

        if date_from:
            range_start = datetime.fromisoformat(date_from)
        else:
            cur.execute("SELECT MIN(timestamp) AS earliest FROM sensor_readings")
            earliest_row = cur.fetchone()
            range_start = earliest_row["earliest"] if earliest_row and earliest_row["earliest"] else None

        range_end = datetime.fromisoformat(date_to) if date_to else datetime.utcnow()

        incidents      = []
        offline_since  = None
        for row in rows:
            if "went offline" in row["message"]:
                if offline_since is None:
                    offline_since = row["timestamp"]
                else:
                    # A new "went offline" arrived while a prior incident was
                    # still open — its closing "back online" log is missing
                    # (this is what caused durations like 361h). Check
                    # sensor_readings for real proof the station came back
                    # online in between before treating this as two incidents.
                    cur.execute("""
                        SELECT MIN(timestamp) AS recovered_at
                        FROM sensor_readings
                        WHERE device_id = 'fews_1' AND timestamp > %s AND timestamp < %s
                    """, (offline_since, row["timestamp"]))
                    recovery_row = cur.fetchone()
                    recovered_at = recovery_row["recovered_at"] if recovery_row else None
                    if recovered_at is not None:
                        # Confirmed real recovery in between — close the first
                        # incident here and start tracking a new one.
                        incidents.append({
                            "start_ts":     offline_since.isoformat(),
                            "duration_sec": (recovered_at - offline_since).total_seconds(),
                            "ongoing":      False,
                        })
                        offline_since = row["timestamp"]
                    # else: no reading found in between — the station likely
                    # never actually recovered, so this "went offline" is
                    # probably a stale duplicate. Keep the original
                    # offline_since and ignore this row.
            else:
                if offline_since is not None:
                    incidents.append({
                        "start_ts":     offline_since.isoformat(),
                        "duration_sec": (row["timestamp"] - offline_since).total_seconds(),
                        "ongoing":      False,
                    })
                    offline_since = None

        # A dangling "went offline" with no matching "back online" usually means
        # the backend restarted and lost its in-memory offline-tracking state
        # (see mqtt_bridge.py's _offline_logged dict) rather than a real ongoing
        # outage. Before treating it as ongoing, check sensor_readings — if a
        # reading exists after this timestamp, the device was clearly back up
        # by then, so use that reading's time as the effective recovery point.
        if offline_since is not None:
            cur.execute("""
                SELECT MIN(timestamp) AS recovered_at
                FROM sensor_readings
                WHERE device_id = 'fews_1' AND timestamp > %s
            """, (offline_since,))
            recovery_row = cur.fetchone()
            recovered_at = recovery_row["recovered_at"] if recovery_row else None

            if recovered_at is not None:
                incidents.append({
                    "start_ts":     offline_since.isoformat(),
                    "duration_sec": (recovered_at - offline_since).total_seconds(),
                    "ongoing":      False,
                })
            else:
                incidents.append({
                    "start_ts":     offline_since.isoformat(),
                    "duration_sec": (range_end - offline_since).total_seconds(),
                    "ongoing":      True,
                })

        total_seconds   = (range_end - range_start).total_seconds() if range_start else 0
        downtime_seconds = sum(i["duration_sec"] for i in incidents)
        uptime_pct = round((1 - downtime_seconds / total_seconds) * 100, 2) if total_seconds > 0 else 100.0

        MIN_DISPLAY_SEC = 300  # 5 minutes — filters the LIST only, not the uptime % above
        worst_incidents = sorted(
            [i for i in incidents if i["duration_sec"] >= MIN_DISPLAY_SEC],
            key=lambda i: i["start_ts"],
            reverse=True
        )

        return {
            "uptime_pct":       uptime_pct,
            "total_incidents":  len(incidents),
            "worst_incidents":  worst_incidents,
        }
    finally:
        cur.close()
        release_db(conn)

@app.get("/stats/water-level")
def stats_water_level(
    date_from: str = "",
    date_to:   str = "",
    user=Depends(get_current_user)
):
    conn = get_db()
    cur  = conn.cursor()
    try:
        filters = ["device_id = 'fews_1'"]
        params  = []
        if date_from:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date >= %s::date")
            params.append(date_from)
        if date_to:
            filters.append("(timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila')::date <= %s::date")
            params.append(date_to)
        where = "WHERE " + " AND ".join(filters)

        if date_from and date_to:
            span_days = (datetime.fromisoformat(date_to) - datetime.fromisoformat(date_from)).days
        else:
            cur.execute(f"""
                SELECT MIN(timestamp) AS earliest, MAX(timestamp) AS latest
                FROM sensor_readings {where}
            """, params)
            row = cur.fetchone()
            span_days = (row["latest"] - row["earliest"]).days if row and row["earliest"] and row["latest"] else 0

        bucket = "day" if span_days <= 60 else "week" if span_days <= 180 else "month"

        cur.execute(f"""
            SELECT
                date_trunc('{bucket}', (timestamp AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila'))::date AS bucket_start,
                MAX(water_level_cm) AS high,
                AVG(water_level_cm) AS avg,
                MIN(water_level_cm) AS low
            FROM sensor_readings
            {where}
            GROUP BY bucket_start
            ORDER BY bucket_start ASC
        """, params)
        rows = cur.fetchall()

        return {
            "bucket": bucket,
            "series": [
                {
                    "bucket_start": r["bucket_start"].isoformat(),
                    "high": round(r["high"], 1) if r["high"] is not None else None,
                    "avg":  round(r["avg"], 1)  if r["avg"]  is not None else None,
                    "low":  round(r["low"], 1)  if r["low"]  is not None else None,
                }
                for r in rows
            ],
        }
    finally:
        cur.close()
        release_db(conn)

# --- USER MANAGEMENT (Admin only) ---

@app.get("/users")
def list_users(user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT id, name, email, role, department, photo, phone, sms_enabled, created_at,
                   notif_push_enabled, notif_audio_enabled, notif_banner_enabled, notif_ticker_enabled,
                   unit_preference, map_preference
            FROM users ORDER BY id
        """)
        return cur.fetchall()
    finally:
        cur.close()
        release_db(conn)

@app.post("/users")
def create_user(req: CreateUserRequest, admin=Depends(require_admin)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        if req.role not in VALID_ROLES:
            raise HTTPException(status_code=400, detail=f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
        cur.execute("SELECT id FROM users WHERE email = %s", (req.email,))
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="Email already exists")
        phone = None
        if req.phone and req.phone.strip():
            phone = normalize_ph_mobile(req.phone)
            if not phone:
                raise HTTPException(status_code=400, detail=PH_PHONE_ERROR)
        cur.execute("""
            INSERT INTO users (name, email, password, role, department, phone)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id, name, email, role, department, phone
        """, (req.name, req.email, hash_password(req.password), req.role, req.department, phone))
        conn.commit()
        return cur.fetchone()
    finally:
        cur.close()
        release_db(conn)

@app.put("/users/{user_id}")
def update_user(user_id: int, req: UpdateUserRequest, admin=Depends(require_admin)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        fields = []
        values = []
        if req.role is not None:
            if req.role not in VALID_ROLES:
                raise HTTPException(status_code=400, detail=f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
            fields.append("role = %s")
            values.append(req.role)
            # a changed role ends the user's sessions, so a demoted Admin loses access right away
            fields.append("token_version = CASE WHEN role IS DISTINCT FROM %s THEN token_version + 1 ELSE token_version END")
            values.append(req.role)
        if req.department is not None:
            fields.append("department = %s")
            values.append(req.department)
        if not fields:
            raise HTTPException(status_code=400, detail="Nothing to update")
        values.append(user_id)
        cur.execute(
            f"UPDATE users SET {', '.join(fields)} WHERE id = %s RETURNING id, name, email, role, department",
            values
        )
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        return row
    finally:
        cur.close()
        release_db(conn)

@app.delete("/users/{user_id}")
def delete_user(user_id: int, admin=Depends(require_admin)):
    admin_id = int(admin["sub"])
    if user_id == admin_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account.")

    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT role FROM users WHERE id = %s", (user_id,))
        target = cur.fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="User not found")

        if target["role"] == "Admin":
            cur.execute("SELECT COUNT(*) as cnt FROM users WHERE role = 'Admin'")
            count = cur.fetchone()["cnt"]
            if count <= 1:
                raise HTTPException(status_code=400, detail="Cannot remove the last Admin account.")

        cur.execute(
            "UPDATE users SET token_version = token_version + 1 WHERE id = %s",
            (user_id,)
        )
        cur.execute("DELETE FROM users WHERE id = %s RETURNING id", (user_id,))
        conn.commit()
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="User not found")
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

@app.get("/version")
def get_version():
    return {"deployed_at": DEPLOY_TIME}

@app.get("/")
def root():
    return {"ok": True}

# --- DMS REPORTS API (pulled by the CDRRMO DMS) ---
import hmac
from fastapi.responses import Response

DMS_API_TOKEN = os.environ.get("DMS_API_TOKEN", "")
DMS_BUCKET    = "dms-reports"
DMS_REPORT_META = {
    "statistics":   {"folder": "STATISTICS",   "about": "Water level statistics"},
    "readings":     {"folder": "READINGS",     "about": "Water level readings log"},
    "connectivity": {"folder": "CONNECTIVITY", "about": "FEWS 1 connectivity log"},
    "activity":     {"folder": "ACTIVITY",     "about": "System activity log"},
}

def require_dms_token(authorization: str = Header(None)):
    if not DMS_API_TOKEN:
        raise HTTPException(status_code=503, detail="DMS API is not configured")
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(token.encode(), DMS_API_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Invalid token")

def dms_item(row):
    meta  = DMS_REPORT_META[row["report_type"]]
    month = datetime.strptime(row["period"] + "-01", "%Y-%m-%d").strftime("%B %Y")
    return {
        "id":           row["id"],
        "title":        row["title"],
        "description":  f"{meta['about']} for {month} · FEWS 1",
        "filename":     row["filename"],
        "category":     "FEWS",
        "subcategory":  f"{meta['folder']} {row['period'][:4]}",
        "updated_at":   row["created_at"].isoformat(),
        "download_url": f"/dms/documents/{row['id']}/download",
    }

@app.get("/dms/documents")
@limiter.limit("30/minute")
def dms_list_documents(request: Request, dms=Depends(require_dms_token)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT id, report_type, period, title, filename, created_at
            FROM dms_reports ORDER BY id
        """)
        return {"documents": [dms_item(r) for r in cur.fetchall()]}
    finally:
        cur.close()
        release_db(conn)

@app.get("/dms/documents/{doc_id}/download")
@limiter.limit("120/minute")
def dms_download_document(request: Request, doc_id: int, dms=Depends(require_dms_token)):
    if supabase is None:
        raise HTTPException(status_code=500, detail="Storage not configured.")
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT filename, storage_path FROM dms_reports WHERE id = %s", (doc_id,))
        row = cur.fetchone()
    finally:
        cur.close()
        release_db(conn)
    if not row:
        raise HTTPException(status_code=404, detail="Report not found")
    try:
        data = supabase.storage.from_(DMS_BUCKET).download(row["storage_path"])
    except Exception as e:
        print(f"[DMS] Could not read {row['storage_path']}: {e}")
        raise HTTPException(status_code=502, detail="Report file could not be read.")
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{row["filename"]}"'},
    )

# --- DMS REPORTS: dashboard side (which months are due, and the upload) ---
from datetime import timedelta
from fastapi import File, Form, UploadFile

DMS_FIRST_PERIOD = "2026-06"          # first month with data
DMS_MAX_BYTES    = 10 * 1024 * 1024   # 10 MB per PDF

def dms_periods_due():
    # Every completed calendar month from June 2026 up to last month (Manila time, UTC+8, no DST)
    now  = datetime.utcnow() + timedelta(hours=8)
    last = (now.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    y, m = map(int, DMS_FIRST_PERIOD.split("-"))
    out  = []
    while f"{y:04d}-{m:02d}" <= last:
        out.append(f"{y:04d}-{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out

@app.get("/dms/status")
def dms_status(user=Depends(require_admin)):
    due  = dms_periods_due()
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT report_type, period FROM dms_reports")
        sent = {t: set() for t in DMS_REPORT_META}
        for r in cur.fetchall():
            if r["report_type"] in sent:
                sent[r["report_type"]].add(r["period"])
        return {
            "due":     due,
            "missing": {t: [p for p in due if p not in sent[t]] for t in DMS_REPORT_META},
        }
    finally:
        cur.close()
        release_db(conn)

@app.post("/dms/reports")
@limiter.limit("60/minute")
def dms_upload_report(
    request:     Request,
    report_type: str        = Form(...),
    period:      str        = Form(...),
    file:        UploadFile = File(...),
    user=Depends(require_admin),
):
    if supabase is None:
        raise HTTPException(status_code=500, detail="Storage not configured.")
    if report_type not in DMS_REPORT_META:
        raise HTTPException(status_code=400, detail="Unknown report type.")
    if period not in dms_periods_due():
        raise HTTPException(status_code=400, detail="That month is not ready to send.")
    data = file.file.read(DMS_MAX_BYTES + 1)
    if len(data) > DMS_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Report is too large.")
    if not data.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="File must be a PDF.")

    meta     = DMS_REPORT_META[report_type]
    nice     = meta["folder"].title()                      # "Statistics" / "History Logs"
    month    = datetime.strptime(period + "-01", "%Y-%m-%d").strftime("%B %Y")
    title    = f"FEWS {nice} - {month}"
    filename = f"FEWS_{nice.replace(' ', '-')}_{period}.pdf"
    path     = f"{report_type}/{period}.pdf"

    conn = get_db()
    cur  = conn.cursor()
    try:
        # A month already sent is never replaced or duplicated
        cur.execute("SELECT id FROM dms_reports WHERE report_type = %s AND period = %s", (report_type, period))
        if cur.fetchone():
            return {"ok": True, "skipped": True}

        cur.execute("SELECT name FROM users WHERE id = %s", (int(user["sub"]),))
        u       = cur.fetchone()
        sent_by = u["name"] if u else ""

        try:
            supabase.storage.from_(DMS_BUCKET).upload(
                path, data, {"content-type": "application/pdf", "upsert": "true"}
            )
        except Exception as e:
            import traceback
            print(f"[DMS] Upload failed for {path}: {e}")
            traceback.print_exc()
            raise HTTPException(status_code=502, detail="Report could not be stored.")

        cur.execute("""
            INSERT INTO dms_reports (report_type, period, title, filename, storage_path, file_size, sent_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (report_type, period) DO NOTHING
            RETURNING id
        """, (report_type, period, title, filename, path, len(data), sent_by))
        row = cur.fetchone()
        conn.commit()
        return {"ok": True, "skipped": row is None}
    finally:
        cur.close()
        release_db(conn)

# --- PUSH NOTIFICATIONS ---

VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "")
VAPID_PUBLIC_KEY  = os.environ.get("VAPID_PUBLIC_KEY", "")
VAPID_CLAIMS      = {"sub": "mailto:cdrrmo@batangas.gov.ph"}

@app.get("/push/vapid-public-key")
def get_vapid_public_key():
    return {"publicKey": VAPID_PUBLIC_KEY}

@app.post("/push/subscribe")
def push_subscribe(req: PushSubscribeRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        endpoint = req.subscription.get("endpoint", "")
        if not endpoint:
            raise HTTPException(status_code=400, detail="Invalid subscription")
        user_id = int(user["sub"])
        cur.execute("""
            INSERT INTO push_subscriptions (endpoint, sub_json, user_id)
            VALUES (%s, %s, %s)
            ON CONFLICT (endpoint) DO UPDATE SET sub_json = EXCLUDED.sub_json, user_id = EXCLUDED.user_id
        """, (endpoint, json.dumps(req.subscription), user_id))
        conn.commit()
        print(f"[PUSH] Subscription saved for user {user_id}")
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

@app.delete("/push/unsubscribe")
def push_unsubscribe(req: PushSubscribeRequest, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        endpoint = req.subscription.get("endpoint", "")
        cur.execute("DELETE FROM push_subscriptions WHERE endpoint = %s", (endpoint,))
        conn.commit()
        return {"ok": True}
    finally:
        cur.close()
        release_db(conn)

# --- FEWS UNITS ---

@app.get("/units")
def get_units(user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT * FROM fews_units ORDER BY id")
        return cur.fetchall()
    finally:
        cur.close()
        release_db(conn)

@app.put("/units/{device_id}")
def update_unit(device_id: str, req: UpdateUnitRequest, user=Depends(get_current_user)):
    if user["role"] not in ("Admin", "Operator"):
        raise HTTPException(status_code=403, detail="Not authorized")

    # Operators cannot edit unit information or alert thresholds (Admin only)
    if user["role"] == "Operator":
        if any(v is not None for v in [
            req.installed_date, req.hw_technician, req.sw_technician, req.description,
            req.threshold_warning, req.threshold_danger,
        ]):
            raise HTTPException(status_code=403, detail="Only Admins can update unit information or alert thresholds.")

    # Server-side threshold validation
    w = req.threshold_warning
    d = req.threshold_danger
    if w is not None:
        if w < 100 or w % 100 != 0:
            raise HTTPException(status_code=400, detail="Warning threshold must be a multiple of 100 and at least 100.")
    if d is not None:
        if d > 600 or d % 100 != 0:
            raise HTTPException(status_code=400, detail="Danger threshold must be a multiple of 100 and at most 600.")
    if w is not None and d is not None:
        if d < w + 100:
            raise HTTPException(status_code=400, detail="Danger threshold must be at least Warning + 100.")

    conn = get_db()
    cur  = conn.cursor()
    try:
        fields, values = [], []
        if req.installed_date    is not None: fields.append("installed_date = %s");    values.append(req.installed_date)
        if req.hw_technician     is not None: fields.append("hw_technician = %s");     values.append(req.hw_technician)
        if req.sw_technician     is not None: fields.append("sw_technician = %s");     values.append(req.sw_technician)
        if req.description       is not None: fields.append("description = %s");       values.append(req.description)
        if req.threshold_warning is not None: fields.append("threshold_warning = %s"); values.append(req.threshold_warning)
        if req.threshold_danger  is not None: fields.append("threshold_danger = %s");  values.append(req.threshold_danger)
        if not fields:
            raise HTTPException(status_code=400, detail="No fields to update")
        fields.append("updated_at = NOW()")
        values.append(device_id)
        cur.execute(f"UPDATE fews_units SET {', '.join(fields)} WHERE device_id = %s RETURNING *", values)
        conn.commit()
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Unit not found")

        # Publish new thresholds to Arduino if thresholds were updated
        if req.threshold_warning is not None or req.threshold_danger is not None:
            from mqtt_bridge import publish_config
            publish_config(device_id, row["threshold_warning"], row["threshold_danger"])

        return row
    finally:
        cur.close()
        release_db(conn)

# --- MANUAL FEWS UNITS ---

@app.get("/manual-units")
def get_manual_units(user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT * FROM manual_fews_units ORDER BY id")
        return cur.fetchall()
    finally:
        cur.close()
        release_db(conn)

@app.put("/manual-units/{device_id}")
def update_manual_unit(device_id: str, req: UpdateManualUnitRequest, admin=Depends(require_admin)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT * FROM manual_fews_units WHERE device_id = %s", (device_id,))
        existing = cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Manual unit not found")

        fields, values = [], []
        if req.latitude       is not None: fields.append("latitude = %s");       values.append(req.latitude)
        if req.longitude      is not None: fields.append("longitude = %s");      values.append(req.longitude)
        if req.installed_date is not None: fields.append("installed_date = %s"); values.append(req.installed_date)
        if req.status         is not None: fields.append("status = %s");         values.append(req.status)
        if req.hw_technician  is not None: fields.append("hw_technician = %s");  values.append(req.hw_technician)
        if req.description    is not None: fields.append("description = %s");    values.append(req.description)
        if not fields:
            raise HTTPException(status_code=400, detail="No fields to update")
        fields.append("updated_at = NOW()")
        values.append(device_id)

        cur.execute(
            f"UPDATE manual_fews_units SET {', '.join(fields)} WHERE device_id = %s RETURNING *",
            values
        )
        row = cur.fetchone()

        admin_id = int(admin["sub"])
        cur.execute("SELECT name FROM users WHERE id = %s", (admin_id,))
        admin_row  = cur.fetchone()
        admin_name = admin_row["name"] if admin_row else "Unknown"

        if req.status is not None and req.status != existing["status"]:
            message = (
                f"Manual {row['name']} ({row['location']}) status changed from "
                f"{existing['status'].capitalize()} to {row['status'].capitalize()} by {admin_name}"
            )
        else:
            message = f"Manual {row['name']} ({row['location']}) station information updated by {admin_name}"

        cur.execute("""
            INSERT INTO system_logs (station, type, message, user_name)
            VALUES (%s, %s, %s, %s)
        """, ("Manual FEWS", "system", message, admin_name))

        conn.commit()
        return row
    except HTTPException:
        conn.rollback()
        raise
    finally:
        cur.close()
        release_db(conn)

# Date of a manual station's latest logged status change. Any signed-in user; no names are returned.
@app.get("/manual-units/{device_id}/last-status-change")
def manual_last_status_change(device_id: str, user=Depends(get_current_user)):
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT name, location, status FROM manual_fews_units WHERE device_id = %s", (device_id,))
        unit = cur.fetchone()
        if not unit:
            raise HTTPException(status_code=404, detail="Manual unit not found")

        # Same wording that update_manual_unit writes to system_logs
        cur.execute("""
            SELECT message, timestamp FROM system_logs
            WHERE station = 'Manual FEWS' AND type = 'system' AND starts_with(message, %s)
            ORDER BY timestamp DESC
            LIMIT 1
        """, (f"Manual {unit['name']} ({unit['location']}) status changed from ",))
        row = cur.fetchone()

        # If the log disagrees with the current status (edited in SQL), show no date
        if not row or f" to {unit['status'].capitalize()} by " not in row["message"]:
            return {"changed_at": None}
        return {"changed_at": row["timestamp"].isoformat()}
    finally:
        cur.close()
        release_db(conn)

# --- SIREN CONTROL ---

@app.post("/siren/{device_id}")
def control_siren(device_id: str, req: SirenRequest, user=Depends(get_current_user)):
    from mqtt_bridge import publish_siren
    publish_siren(device_id, req.state)
    conn = get_db()
    cur  = conn.cursor()
    try:
        cur.execute(
            "UPDATE fews_units SET siren_state = %s, siren_auto_triggered = FALSE, siren_manual_off = %s WHERE device_id = %s",
            (req.state == "on", req.state == "off", device_id)
        )
        cur.execute("SELECT name, location FROM fews_units WHERE device_id = %s", (device_id,))
        unit = cur.fetchone()
        user_id = int(user["sub"])
        cur.execute("SELECT name FROM users WHERE id = %s", (user_id,))
        user_row = cur.fetchone()
        user_name = user_row["name"] if user_row else "Unknown"
        station_name = unit["name"] if unit else device_id
        location     = unit["location"] if unit else ""
        action_msg = (
            f"{station_name} ({location}) siren has been manually activated by {user_name}"
            if req.state == "on"
            else f"{station_name} ({location}) siren has been silenced by {user_name}"
        )
        cur.execute("""
            INSERT INTO system_logs (station, type, message, user_name)
            VALUES (%s, %s, %s, %s)
        """, (station_name, "system", action_msg, user_name))
        conn.commit()
    finally:
        cur.close()
        release_db(conn)
    return {"ok": True}