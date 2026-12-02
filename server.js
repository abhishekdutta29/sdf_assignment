/* =========================================================
   Eventra — Online Event Management System (Node.js Backend)
   Supports Supabase Postgres (when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
   are set in .env) with automatic local SQLite fallback (node:sqlite).
   ========================================================= */

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT_DIR = __dirname;

// Minimal .env loader (no external dotenv package required)
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || "127.0.0.1";
const DATA_DIR = path.join(ROOT_DIR, "data");
const DB_PATH = path.join(DATA_DIR, "eventra.db");
const SECRET_PATH = path.join(DATA_DIR, ".secret");
const SESSION_COOKIE = "eventra_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const SUPABASE_URL = (process.env.SUPABASE_URL || "")
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/rest\/v1$/i, "");
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);

function loadOrCreateSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (USE_SUPABASE) {
    return crypto.createHash("sha256").update(`eventra-session:${SUPABASE_KEY}`).digest("hex");
  }
  try {
    if (fs.existsSync(SECRET_PATH)) {
      const existing = fs.readFileSync(SECRET_PATH, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // fall through and generate
  }
  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SECRET_PATH, generated, { encoding: "utf8", mode: 0o600 });
  } catch {
    // ignore if filesystem is read-only
  }
  return generated;
}

const SESSION_SECRET = loadOrCreateSecret();

// ==================== CRYPTO & SESSION HELPERS ====================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, originalHex] = storedHash.split(":");
  if (!salt || !originalHex) return false;
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const originalBuf = Buffer.from(originalHex, "hex");
  if (derivedBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

function signSessionToken(user) {
  const payload = {
    uid: user.id,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(payloadB64).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!parsed || !parsed.uid || !parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function generateId(prefix) {
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${stamp}${rand}`;
}

// ==================== SHARED SEED DATA & MAPPERS ====================
function buildSeedRecords() {
  const now = new Date().toISOString();
  const demoUserId = "USR-DEMO1";
  const demoAdminId = "ADM-DEMO1";

  const users = [
    {
      id: demoUserId,
      name: "Alex Morgan",
      email: "alex@eventra.com",
      password_hash: hashPassword("user123"),
      role: "user",
      created_at: now
    },
    {
      id: demoAdminId,
      name: "Abhishek Dutta",
      email: "admin@eventra.com",
      password_hash: hashPassword("admin123"),
      role: "admin",
      created_at: now
    }
  ];

  const events = [
    {
      id: "EVT-101",
      title: "Cloud & AI Engineering Summit",
      category: "Technology",
      date: "2026-12-12",
      time: "09:30",
      venue: "BIEC Exhibition Centre, Tumkur Rd, Bengaluru",
      organizer: "Eventra Tech Guild",
      price: 199,
      capacity: 150,
      seats_left: 42,
      image_url: "",
      description:
        "Full-day summit covering distributed systems, applied AI architectures, and live cloud-native workshops led by industry engineers.",
      created_at: now
    },
    {
      id: "EVT-102",
      title: "Product Design & UX Systems Forum",
      category: "Design",
      date: "2026-12-18",
      time: "11:00",
      venue: "Indiranagar Design Loft, 100 Feet Rd, Bengaluru",
      organizer: "Craft & Grid Collective",
      price: 149,
      capacity: 80,
      seats_left: 29,
      image_url: "",
      description:
        "Interactive design critiques, accessibility deep-dives, and scalable component tokens for modern digital products.",
      created_at: now
    },
    {
      id: "EVT-103",
      title: "FinTech & Venture Leadership Conclave",
      category: "Business",
      date: "2026-12-22",
      time: "14:00",
      venue: "Taj West End Ballroom, Race Course Rd, Bengaluru",
      organizer: "Apex Founders Network",
      price: 299,
      capacity: 120,
      seats_left: 64,
      image_url: "",
      description:
        "Executive panels on global digital payments, startup fundraising strategy, and sustainable unit economics.",
      created_at: now
    },
    {
      id: "EVT-104",
      title: "Midnight Synth & Acoustic Live",
      category: "Music & Arts",
      date: "2026-12-28",
      time: "19:30",
      venue: "Palace Grounds Amphitheatre, Sadashivanagar, Bengaluru",
      organizer: "Pulse Cultural Arts",
      price: 99,
      capacity: 300,
      seats_left: 118,
      image_url: "",
      description:
        "An atmospheric evening blending live electronic synths, indie acoustic ensembles, and immersive projection art.",
      created_at: now
    },
    {
      id: "EVT-105",
      title: "Hands-On Full-Stack Web Bootcamp",
      category: "Workshops",
      date: "2027-01-09",
      time: "10:00",
      venue: "HSR Layout Tech Hub, Sector 2, Bengaluru",
      organizer: "CodeCraft Academy",
      price: 129,
      capacity: 50,
      seats_left: 14,
      image_url: "",
      description:
        "Build and deploy a complete web application from scratch with mentored code reviews and architecture checklists.",
      created_at: now
    },
    {
      id: "EVT-106",
      title: "Open Source Community Meetup",
      category: "Technology",
      date: "2027-01-16",
      time: "17:00",
      venue: "Cubbon Park Civic Auditorium, MG Road, Bengaluru",
      organizer: "OSS Builders",
      price: 0,
      capacity: 100,
      seats_left: 53,
      image_url: "",
      description:
        "Lightning talks, contributor onboarding, and networking with local open-source maintainers. Free registration required.",
      created_at: now
    }
  ];

  const bookings = [
    {
      ticket_id: "TKT-9042A",
      transaction_id: "GPAY-8812K9",
      refund_id: null,
      event_id: "EVT-101",
      event_title: "Cloud & AI Engineering Summit",
      event_date: "2026-12-12",
      event_time: "09:30",
      event_venue: "BIEC Exhibition Centre, Tumkur Rd, Bengaluru",
      user_id: demoUserId,
      user_name: "Alex Morgan",
      user_email: "alex@eventra.com",
      quantity: 1,
      unit_price: 199,
      total_paid: 199,
      payment_method: "Google Pay UPI (Verified)",
      status: "Confirmed",
      issued_at: "Nov 25, 2026",
      cancel_reason: null,
      created_at: now
    }
  ];

  return { users, events, bookings };
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role
  };
}

function mapEventRow(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    date: row.date,
    time: row.time,
    venue: row.venue,
    organizer: row.organizer,
    price: Number(row.price),
    capacity: Number(row.capacity),
    seatsLeft: Number(row.seats_left),
    imageUrl: row.image_url || "",
    description: row.description
  };
}

function mapBookingRow(row) {
  return {
    ticketId: row.ticket_id,
    transactionId: row.transaction_id,
    refundId: row.refund_id || null,
    eventId: row.event_id,
    eventTitle: row.event_title,
    eventDate: row.event_date,
    eventTime: row.event_time,
    eventVenue: row.event_venue,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    totalPaid: Number(row.total_paid),
    paymentMethod: row.payment_method,
    status: row.status,
    issuedAt: row.issued_at,
    cancelReason: row.cancel_reason || null
  };
}

// ==================== SQLITE STORE ====================
function createSqliteStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      venue TEXT NOT NULL,
      organizer TEXT NOT NULL,
      price REAL NOT NULL,
      capacity INTEGER NOT NULL,
      seats_left INTEGER NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      ticket_id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL,
      refund_id TEXT,
      event_id TEXT NOT NULL,
      event_title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL,
      event_venue TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_email TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total_paid REAL NOT NULL,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('Confirmed', 'Refunded')),
      issued_at TEXT NOT NULL,
      cancel_reason TEXT,
      created_at TEXT NOT NULL
    );
  `);

  function seed() {
    const { users, events, bookings } = buildSeedRecords();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM bookings; DELETE FROM events; DELETE FROM users;");
      const insU = db.prepare("INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)");
      for (const u of users) insU.run(u.id, u.name, u.email, u.password_hash, u.role, u.created_at);

      const insE = db.prepare(
        "INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const ev of events) {
        insE.run(ev.id, ev.title, ev.category, ev.date, ev.time, ev.venue, ev.organizer, ev.price, ev.capacity, ev.seats_left, ev.image_url, ev.description, ev.created_at);
      }

      const insB = db.prepare(
        "INSERT INTO bookings (ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time, event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid, payment_method, status, issued_at, cancel_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const b of bookings) {
        insB.run(b.ticket_id, b.transaction_id, b.refund_id, b.event_id, b.event_title, b.event_date, b.event_time, b.event_venue, b.user_id, b.user_name, b.user_email, b.quantity, b.unit_price, b.total_paid, b.payment_method, b.status, b.issued_at, b.cancel_reason, b.created_at);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  return {
    async init() {
      const cnt = db.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
      if (cnt === 0) seed();
    },
    async findUserById(id) {
      return mapUserRow(db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(id));
    },
    async findAuthUserByEmail(email) {
      return db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(email) || null;
    },
    async createUser({ id, name, email, passwordHash }) {
      db.prepare("INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)").run(
        id, name, email, passwordHash, new Date().toISOString()
      );
      return { id, name, email, role: "user" };
    },
    async listEvents() {
      return db.prepare("SELECT * FROM events ORDER BY date ASC, rowid DESC").all().map(mapEventRow);
    },
    async createEvent(payload) {
      const id = generateId("EVT");
      db.prepare(
        "INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        id, payload.title, payload.category, payload.date, payload.time, payload.venue,
        payload.organizer, payload.price, payload.capacity, payload.capacity,
        payload.imageUrl, payload.description, new Date().toISOString()
      );
      return mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(id));
    },
    async updateEvent(eventId, payload) {
      const existing = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
      if (!existing) return null;
      const booked = Math.max(0, Number(existing.capacity) - Number(existing.seats_left));
      const capacity = Math.max(payload.capacity, booked);
      const seatsLeft = Math.max(0, capacity - booked);
      db.prepare(
        "UPDATE events SET title = ?, category = ?, date = ?, time = ?, venue = ?, organizer = ?, price = ?, capacity = ?, seats_left = ?, image_url = ?, description = ? WHERE id = ?"
      ).run(
        payload.title, payload.category, payload.date, payload.time, payload.venue,
        payload.organizer, payload.price, capacity, seatsLeft, payload.imageUrl, payload.description, eventId
      );
      return mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(eventId));
    },
    async deleteEvent(eventId) {
      const result = db.prepare("DELETE FROM events WHERE id = ?").run(eventId);
      return result.changes > 0;
    },
    async listBookings(user) {
      const rows = user.role === "admin"
        ? db.prepare("SELECT * FROM bookings ORDER BY created_at DESC, rowid DESC").all()
        : db.prepare("SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, rowid DESC").all(user.id);
      return rows.map(mapBookingRow);
    },
    async createBooking({ user, eventId, quantity, paymentMethod }) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const ev = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
        if (!ev) {
          db.exec("ROLLBACK");
          throw Object.assign(new Error("Selected event no longer exists."), { statusCode: 404 });
        }
        if (quantity > Number(ev.seats_left)) {
          db.exec("ROLLBACK");
          throw Object.assign(new Error("Not enough seats remaining for this quantity."), { statusCode: 409 });
        }
        const newSeatsLeft = Number(ev.seats_left) - quantity;
        db.prepare("UPDATE events SET seats_left = ? WHERE id = ?").run(newSeatsLeft, eventId);

        const ticketId = generateId("TKT");
        const transactionId = generateId("GPAY");
        const unitPrice = Number(ev.price);
        const totalPaid = unitPrice * quantity;
        const issuedAt = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
        const now = new Date().toISOString();

        db.prepare(`
          INSERT INTO bookings (
            ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time,
            event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid,
            payment_method, status, issued_at, cancel_reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          ticketId, transactionId, null, ev.id, ev.title, ev.date, ev.time, ev.venue,
          user.id, user.name, user.email, quantity, unitPrice, totalPaid,
          paymentMethod, "Confirmed", issuedAt, null, now
        );
        db.exec("COMMIT");

        return {
          booking: mapBookingRow(db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId)),
          event: mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(eventId))
        };
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      }
    },
    async cancelBooking({ ticketId, user, reason }) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const bookingRow = db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId);
        if (!bookingRow) {
          db.exec("ROLLBACK");
          throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
        }
        if (bookingRow.user_id !== user.id && user.role !== "admin") {
          db.exec("ROLLBACK");
          throw Object.assign(new Error("You are not authorized to cancel this ticket."), { statusCode: 403 });
        }
        if (bookingRow.status !== "Confirmed") {
          db.exec("ROLLBACK");
          throw Object.assign(new Error("Ticket is already cancelled/refunded."), { statusCode: 409 });
        }

        const refundId = generateId("RFD");
        db.prepare("UPDATE bookings SET status = 'Refunded', refund_id = ?, cancel_reason = ? WHERE ticket_id = ?").run(
          refundId, reason, ticketId
        );
        db.prepare("UPDATE events SET seats_left = MIN(capacity, seats_left + ?) WHERE id = ?").run(
          Number(bookingRow.quantity), bookingRow.event_id
        );
        db.exec("COMMIT");
        return mapBookingRow(db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId));
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      }
    },
    async exportBackup() {
      const users = db.prepare("SELECT id, name, email, password_hash AS passwordHash, role, created_at AS createdAt FROM users").all();
      const events = db.prepare("SELECT * FROM events ORDER BY date ASC").all().map(mapEventRow);
      const bookings = db.prepare("SELECT * FROM bookings ORDER BY created_at DESC").all().map(mapBookingRow);
      return { users, events, bookings, exportedAt: new Date().toISOString() };
    },
    async restoreBackup(body) {
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec("DELETE FROM bookings; DELETE FROM events; DELETE FROM users;");
        const insU = db.prepare("INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)");
        let hasAdmin = false;
        for (const u of body.users) {
          const role = u.role === "admin" && !hasAdmin ? "admin" : "user";
          if (role === "admin") hasAdmin = true;
          const storedHash = typeof u.passwordHash === "string" && u.passwordHash.includes(":")
            ? u.passwordHash
            : hashPassword(role === "admin" ? "admin123" : "user123");
          insU.run(
            String(u.id || generateId("USR")),
            role === "admin" ? "Abhishek Dutta" : String(u.name || "User"),
            String(u.email),
            storedHash,
            role,
            String(u.createdAt || now)
          );
        }
        if (!hasAdmin) {
          insU.run("ADM-DEMO1", "Abhishek Dutta", "admin@eventra.com", hashPassword("admin123"), "admin", now);
        }

        const insE = db.prepare(
          "INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        );
        for (const ev of body.events) {
          const cap = Math.max(1, parseInt(ev.capacity, 10) || 1);
          const left = Math.max(0, Math.min(cap, parseInt(ev.seatsLeft ?? ev.seats_left, 10) || 0));
          insE.run(
            String(ev.id || generateId("EVT")), String(ev.title || "Untitled Event"), String(ev.category || "Technology"),
            String(ev.date || "2026-12-31"), String(ev.time || "10:00"), String(ev.venue || "Bengaluru"),
            String(ev.organizer || "Eventra"), Math.max(0, Number(ev.price) || 0), cap, left,
            String(ev.imageUrl || ev.image_url || ""), String(ev.description || ""), now
          );
        }

        const insB = db.prepare(
          "INSERT INTO bookings (ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time, event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid, payment_method, status, issued_at, cancel_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        );
        for (const b of body.bookings) {
          insB.run(
            String(b.ticketId || b.ticket_id || generateId("TKT")),
            String(b.transactionId || b.transaction_id || generateId("GPAY")),
            b.refundId || b.refund_id || null,
            String(b.eventId || b.event_id || ""), String(b.eventTitle || b.event_title || ""),
            String(b.eventDate || b.event_date || ""), String(b.eventTime || b.event_time || ""),
            String(b.eventVenue || b.event_venue || ""), String(b.userId || b.user_id || ""),
            String(b.userName || b.user_name || ""), String(b.userEmail || b.user_email || ""),
            Math.max(1, parseInt(b.quantity, 10) || 1),
            Math.max(0, Number(b.unitPrice ?? b.unit_price) || 0),
            Math.max(0, Number(b.totalPaid ?? b.total_paid) || 0),
            String(b.paymentMethod || b.payment_method || "Google Pay UPI (Verified)"),
            b.status === "Refunded" ? "Refunded" : "Confirmed",
            String(b.issuedAt || b.issued_at || ""),
            b.cancelReason || b.cancel_reason || null,
            now
          );
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    async resetDemo() {
      seed();
      return mapUserRow(db.prepare("SELECT id, name, email, role FROM users WHERE id = 'ADM-DEMO1'").get());
    }
  };
}

// ==================== SUPABASE POSTGRES REST STORE ====================
function createSupabaseStore() {
  async function sbFetch(restPath, options = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${restPath}`, {
      ...options,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const msg = (data && (data.message || data.error || data.hint)) || `Supabase error (${res.status})`;
      throw Object.assign(new Error(msg), { statusCode: res.status >= 400 && res.status < 500 ? res.status : 500 });
    }
    return data;
  }

  async function seed() {
    const { users, events, bookings } = buildSeedRecords();
    await sbFetch("bookings?ticket_id=not.is.null", { method: "DELETE" });
    await sbFetch("events?id=not.is.null", { method: "DELETE" });
    await sbFetch("users?id=not.is.null", { method: "DELETE" });

    await sbFetch("users", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(users)
    });
    await sbFetch("events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(events)
    });
    await sbFetch("bookings", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(bookings)
    });
  }

  return {
    async init() {
      const existing = await sbFetch("users?select=id&limit=1");
      if (!Array.isArray(existing) || existing.length === 0) {
        await seed();
      }
    },
    async findUserById(id) {
      const rows = await sbFetch(`users?select=id,name,email,role&id=eq.${encodeURIComponent(id)}&limit=1`);
      return mapUserRow(rows && rows[0]);
    },
    async findAuthUserByEmail(email) {
      const rows = await sbFetch(`users?select=*&email=ilike.${encodeURIComponent(email)}&limit=1`);
      return (rows && rows[0]) || null;
    },
    async createUser({ id, name, email, passwordHash }) {
      const rows = await sbFetch("users", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify([{
          id,
          name,
          email,
          password_hash: passwordHash,
          role: "user",
          created_at: new Date().toISOString()
        }])
      });
      return mapUserRow(rows[0]);
    },
    async listEvents() {
      const rows = await sbFetch("events?select=*&order=date.asc,created_at.desc");
      return (rows || []).map(mapEventRow);
    },
    async createEvent(payload) {
      const id = generateId("EVT");
      const rows = await sbFetch("events", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify([{
          id,
          title: payload.title,
          category: payload.category,
          date: payload.date,
          time: payload.time,
          venue: payload.venue,
          organizer: payload.organizer,
          price: payload.price,
          capacity: payload.capacity,
          seats_left: payload.capacity,
          image_url: payload.imageUrl,
          description: payload.description
        }])
      });
      return mapEventRow(rows[0]);
    },
    async updateEvent(eventId, payload) {
      const existingRows = await sbFetch(`events?select=*&id=eq.${encodeURIComponent(eventId)}&limit=1`);
      const existing = existingRows && existingRows[0];
      if (!existing) return null;
      const booked = Math.max(0, Number(existing.capacity) - Number(existing.seats_left));
      const capacity = Math.max(payload.capacity, booked);
      const seatsLeft = Math.max(0, capacity - booked);

      const rows = await sbFetch(`events?id=eq.${encodeURIComponent(eventId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          title: payload.title,
          category: payload.category,
          date: payload.date,
          time: payload.time,
          venue: payload.venue,
          organizer: payload.organizer,
          price: payload.price,
          capacity,
          seats_left: seatsLeft,
          image_url: payload.imageUrl,
          description: payload.description
        })
      });
      return rows && rows[0] ? mapEventRow(rows[0]) : null;
    },
    async deleteEvent(eventId) {
      const rows = await sbFetch(`events?id=eq.${encodeURIComponent(eventId)}`, {
        method: "DELETE",
        headers: { Prefer: "return=representation" }
      });
      return Array.isArray(rows) && rows.length > 0;
    },
    async listBookings(user) {
      const query = user.role === "admin"
        ? "bookings?select=*&order=created_at.desc"
        : `bookings?select=*&user_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc`;
      const rows = await sbFetch(query);
      return (rows || []).map(mapBookingRow);
    },
    async createBooking({ user, eventId, quantity, paymentMethod }) {
      const ticketId = generateId("TKT");
      const transactionId = generateId("GPAY");
      const issuedAt = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      try {
        const res = await sbFetch("rpc/book_event_tickets", {
          method: "POST",
          body: JSON.stringify({
            p_ticket_id: ticketId,
            p_transaction_id: transactionId,
            p_event_id: eventId,
            p_user_id: user.id,
            p_user_name: user.name,
            p_user_email: user.email,
            p_quantity: quantity,
            p_payment_method: paymentMethod,
            p_issued_at: issuedAt
          })
        });
        return {
          booking: mapBookingRow(res.booking),
          event: mapEventRow(res.event)
        };
      } catch (err) {
        if (err.message.includes("EVENT_NOT_FOUND")) {
          throw Object.assign(new Error("Selected event no longer exists."), { statusCode: 404 });
        }
        if (err.message.includes("INSUFFICIENT_SEATS")) {
          throw Object.assign(new Error("Not enough seats remaining for this quantity."), { statusCode: 409 });
        }
        if (err.message.includes("INVALID_QUANTITY")) {
          throw Object.assign(new Error("Invalid event or ticket quantity (1-5 allowed)."), { statusCode: 400 });
        }
        throw err;
      }
    },
    async cancelBooking({ ticketId, user, reason }) {
      const refundId = generateId("RFD");
      try {
        const res = await sbFetch("rpc/cancel_event_booking", {
          method: "POST",
          body: JSON.stringify({
            p_ticket_id: ticketId,
            p_refund_id: refundId,
            p_user_id: user.id,
            p_is_admin: user.role === "admin",
            p_reason: reason
          })
        });
        return mapBookingRow(res.booking);
      } catch (err) {
        if (err.message.includes("BOOKING_NOT_FOUND")) {
          throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
        }
        if (err.message.includes("FORBIDDEN")) {
          throw Object.assign(new Error("You are not authorized to cancel this ticket."), { statusCode: 403 });
        }
        if (err.message.includes("ALREADY_REFUNDED")) {
          throw Object.assign(new Error("Ticket is already cancelled/refunded."), { statusCode: 409 });
        }
        throw err;
      }
    },
    async exportBackup() {
      const [users, events, bookings] = await Promise.all([
        sbFetch("users?select=id,name,email,password_hash,role,created_at"),
        sbFetch("events?select=*&order=date.asc"),
        sbFetch("bookings?select=*&order=created_at.desc")
      ]);
      return {
        users: (users || []).map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          passwordHash: u.password_hash,
          role: u.role,
          createdAt: u.created_at
        })),
        events: (events || []).map(mapEventRow),
        bookings: (bookings || []).map(mapBookingRow),
        exportedAt: new Date().toISOString()
      };
    },
    async restoreBackup(body) {
      const now = new Date().toISOString();
      await sbFetch("bookings?ticket_id=not.is.null", { method: "DELETE" });
      await sbFetch("events?id=not.is.null", { method: "DELETE" });
      await sbFetch("users?id=not.is.null", { method: "DELETE" });

      let hasAdmin = false;
      const usersPayload = body.users.map((u) => {
        const role = u.role === "admin" && !hasAdmin ? "admin" : "user";
        if (role === "admin") hasAdmin = true;
        const storedHash = typeof u.passwordHash === "string" && u.passwordHash.includes(":")
          ? u.passwordHash
          : hashPassword(role === "admin" ? "admin123" : "user123");
        return {
          id: String(u.id || generateId("USR")),
          name: role === "admin" ? "Abhishek Dutta" : String(u.name || "User"),
          email: String(u.email),
          password_hash: storedHash,
          role,
          created_at: String(u.createdAt || now)
        };
      });
      if (!hasAdmin) {
        usersPayload.push({
          id: "ADM-DEMO1",
          name: "Abhishek Dutta",
          email: "admin@eventra.com",
          password_hash: hashPassword("admin123"),
          role: "admin",
          created_at: now
        });
      }

      const eventsPayload = body.events.map((ev) => {
        const cap = Math.max(1, parseInt(ev.capacity, 10) || 1);
        const left = Math.max(0, Math.min(cap, parseInt(ev.seatsLeft ?? ev.seats_left, 10) || 0));
        return {
          id: String(ev.id || generateId("EVT")),
          title: String(ev.title || "Untitled Event"),
          category: String(ev.category || "Technology"),
          date: String(ev.date || "2026-12-31"),
          time: String(ev.time || "10:00"),
          venue: String(ev.venue || "Bengaluru"),
          organizer: String(ev.organizer || "Eventra"),
          price: Math.max(0, Number(ev.price) || 0),
          capacity: cap,
          seats_left: left,
          image_url: String(ev.imageUrl || ev.image_url || ""),
          description: String(ev.description || ""),
          created_at: now
        };
      });

      const bookingsPayload = body.bookings.map((b) => ({
        ticket_id: String(b.ticketId || b.ticket_id || generateId("TKT")),
        transaction_id: String(b.transactionId || b.transaction_id || generateId("GPAY")),
        refund_id: b.refundId || b.refund_id || null,
        event_id: String(b.eventId || b.event_id || ""),
        event_title: String(b.eventTitle || b.event_title || ""),
        event_date: String(b.eventDate || b.event_date || ""),
        event_time: String(b.eventTime || b.event_time || ""),
        event_venue: String(b.eventVenue || b.event_venue || ""),
        user_id: String(b.userId || b.user_id || ""),
        user_name: String(b.userName || b.user_name || ""),
        user_email: String(b.userEmail || b.user_email || ""),
        quantity: Math.max(1, parseInt(b.quantity, 10) || 1),
        unit_price: Math.max(0, Number(b.unitPrice ?? b.unit_price) || 0),
        total_paid: Math.max(0, Number(b.totalPaid ?? b.total_paid) || 0),
        payment_method: String(b.paymentMethod || b.payment_method || "Google Pay UPI (Verified)"),
        status: b.status === "Refunded" ? "Refunded" : "Confirmed",
        issued_at: String(b.issuedAt || b.issued_at || ""),
        cancel_reason: b.cancelReason || b.cancel_reason || null,
        created_at: now
      }));

      if (usersPayload.length > 0) {
        await sbFetch("users", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(usersPayload) });
      }
      if (eventsPayload.length > 0) {
        await sbFetch("events", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(eventsPayload) });
      }
      if (bookingsPayload.length > 0) {
        await sbFetch("bookings", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(bookingsPayload) });
      }
    },
    async resetDemo() {
      await seed();
      return this.findUserById("ADM-DEMO1");
    }
  };
}

let storeInstance = null;
let initPromise = null;

function getStore() {
  if (storeInstance) return storeInstance;
  if (USE_SUPABASE) {
    storeInstance = createSupabaseStore();
    return storeInstance;
  }
  if (IS_SERVERLESS) {
    throw Object.assign(
      new Error("Supabase environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are not configured."),
      { statusCode: 503 }
    );
  }
  storeInstance = createSqliteStore();
  return storeInstance;
}

const store = new Proxy(
  {},
  {
    get(_target, prop) {
      const target = getStore();
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    }
  }
);

function ensureInit() {
  if (!initPromise) {
    initPromise = getStore()
      .init()
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

// ==================== HTTP HELPERS ====================
function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  res.end(body);
}

function setSessionCookieHeader(user) {
  const token = signSessionToken(user);
  const secureFlag = IS_SERVERLESS ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

function clearSessionCookieHeader() {
  const secureFlag = IS_SERVERLESS ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=0`;
}

async function getAuthenticatedUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const tokenPayload = verifySessionToken(cookies[SESSION_COOKIE]);
  if (!tokenPayload) return null;
  return store.findUserById(tokenPayload.uid);
}

function readJsonBody(req) {
  if (req && req._preParsedBody !== undefined) {
    return Promise.resolve(req._preParsedBody);
  }
  if (req && typeof req.body === "object" && req.body !== null && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

const STATIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/style.css", { file: "style.css", type: "text/css; charset=utf-8" }],
  ["/script.js", { file: "script.js", type: "application/javascript; charset=utf-8" }]
]);

// ==================== API ROUTER ====================
async function handleApiRequest(req, res, pathname) {
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      mode: "backend",
      runtime: "node",
      database: USE_SUPABASE ? "supabase" : "sqlite"
    });
  }

  // Auth routes
  if (method === "GET" && pathname === "/api/auth/me") {
    const user = await getAuthenticatedUser(req);
    return sendJson(res, 200, { user });
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    const body = await readJsonBody(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) {
      return sendJson(res, 400, { error: "Email and password are required." });
    }
    const row = await store.findAuthUserByEmail(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return sendJson(res, 401, { error: "Invalid email or password." });
    }
    const user = mapUserRow(row);
    return sendJson(res, 200, { user }, { "Set-Cookie": setSessionCookieHeader(user) });
  }

  if (method === "POST" && pathname === "/api/auth/register") {
    const body = await readJsonBody(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (name.length < 2) {
      return sendJson(res, 400, { error: "Please enter your full name." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: "Please enter a valid email address." });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { error: "Password must be at least 6 characters." });
    }
    const existing = await store.findAuthUserByEmail(email);
    if (existing) {
      return sendJson(res, 409, { error: "An account with this email already exists." });
    }

    const newUser = await store.createUser({
      id: generateId("USR"),
      name,
      email,
      passwordHash: hashPassword(password)
    });
    return sendJson(res, 201, { user: newUser }, { "Set-Cookie": setSessionCookieHeader(newUser) });
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookieHeader() });
  }

  // Events routes
  if (method === "GET" && pathname === "/api/events") {
    const events = await store.listEvents();
    return sendJson(res, 200, { events });
  }

  if (method === "POST" && pathname === "/api/events") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const body = await readJsonBody(req);
    const payload = {
      title: String(body.title || "").trim(),
      category: String(body.category || "").trim(),
      date: String(body.date || "").trim(),
      time: String(body.time || "").trim(),
      venue: String(body.venue || "").trim(),
      organizer: String(body.organizer || "").trim(),
      price: Math.max(0, Number(body.price) || 0),
      capacity: Math.max(1, parseInt(body.capacity, 10) || 1),
      imageUrl: String(body.imageUrl || "").trim(),
      description: String(body.description || "").trim()
    };

    if (!payload.title || !payload.category || !payload.date || !payload.time || !payload.venue || !payload.organizer || !payload.description) {
      return sendJson(res, 400, { error: "All required event fields must be provided." });
    }

    const created = await store.createEvent(payload);
    return sendJson(res, 201, { event: created });
  }

  const eventMatch = pathname.match(/^\/api\/events\/([^/]+)$/);
  if (eventMatch && method === "PUT") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const eventId = decodeURIComponent(eventMatch[1]);
    const body = await readJsonBody(req);
    const payload = {
      title: String(body.title || "").trim(),
      category: String(body.category || "").trim(),
      date: String(body.date || "").trim(),
      time: String(body.time || "").trim(),
      venue: String(body.venue || "").trim(),
      organizer: String(body.organizer || "").trim(),
      price: Math.max(0, Number(body.price) || 0),
      capacity: Math.max(1, parseInt(body.capacity, 10) || 1),
      imageUrl: String(body.imageUrl || "").trim(),
      description: String(body.description || "").trim()
    };

    if (!payload.title || !payload.category || !payload.date || !payload.time || !payload.venue || !payload.organizer || !payload.description) {
      return sendJson(res, 400, { error: "All required event fields must be provided." });
    }

    const updated = await store.updateEvent(eventId, payload);
    if (!updated) {
      return sendJson(res, 404, { error: "Event not found." });
    }
    return sendJson(res, 200, { event: updated });
  }

  if (eventMatch && method === "DELETE") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const eventId = decodeURIComponent(eventMatch[1]);
    const deleted = await store.deleteEvent(eventId);
    if (!deleted) {
      return sendJson(res, 404, { error: "Event not found." });
    }
    return sendJson(res, 200, { ok: true });
  }

  // Bookings routes
  if (method === "GET" && pathname === "/api/bookings") {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return sendJson(res, 401, { error: "Authentication required." });
    }
    const bookings = await store.listBookings(user);
    return sendJson(res, 200, { bookings });
  }

  if (method === "POST" && pathname === "/api/bookings") {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return sendJson(res, 401, { error: "Please sign in first to register for an event." });
    }
    const body = await readJsonBody(req);
    const eventId = String(body.eventId || "").trim();
    const quantity = parseInt(body.quantity, 10) || 1;
    const paymentMethod = String(body.paymentMethod || "Google Pay UPI (Verified)").trim();

    if (!eventId || quantity < 1 || quantity > 5) {
      return sendJson(res, 400, { error: "Invalid event or ticket quantity (1-5 allowed)." });
    }

    const result = await store.createBooking({ user, eventId, quantity, paymentMethod });
    return sendJson(res, 201, result);
  }

  const cancelMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/);
  if (cancelMatch && method === "POST") {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return sendJson(res, 401, { error: "Authentication required." });
    }
    const ticketId = decodeURIComponent(cancelMatch[1]);
    const body = await readJsonBody(req);
    const reason = String(body.reason || "Cancelled by user").trim();

    const booking = await store.cancelBooking({ ticketId, user, reason });
    return sendJson(res, 200, { booking });
  }

  // Backup & Recovery routes (NFR7 - Admin only)
  if (method === "GET" && pathname === "/api/backup") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const payload = await store.exportBackup();
    return sendJson(res, 200, payload);
  }

  if (method === "POST" && pathname === "/api/restore") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const body = await readJsonBody(req);
    if (!Array.isArray(body.users) || !Array.isArray(body.events) || !Array.isArray(body.bookings)) {
      return sendJson(res, 400, { error: "Invalid backup structure." });
    }
    await store.restoreBackup(body);
    return sendJson(res, 200, { ok: true });
  }

  if (method === "POST" && pathname === "/api/reset") {
    const user = await getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const adminUser = await store.resetDemo();
    return sendJson(res, 200, { ok: true, user: adminUser }, { "Set-Cookie": setSessionCookieHeader(adminUser) });
  }

  return sendJson(res, 404, { error: "API endpoint not found." });
}

// ==================== UNIFIED REQUEST HANDLER ====================
async function handleNodeRequest(req, res) {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/")) {
      await ensureInit();
      await handleApiRequest(req, res, pathname);
      return;
    }

    const asset = STATIC_FILES.get(pathname);
    if (!asset || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const filePath = path.join(ROOT_DIR, asset.file);
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": asset.type,
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(content);
    }
  } catch (err) {
    const status = err.statusCode || 500;
    const message = status >= 500 ? err.message || "Internal server error." : err.message;
    if (!res.headersSent) {
      sendJson(res, status, { error: message });
    } else {
      res.end();
    }
  }
}

async function handleWebRequest(webReq) {
  const url = new URL(webReq.url);
  let preParsedBody = undefined;

  if (webReq.method !== "GET" && webReq.method !== "HEAD") {
    const rawText = await webReq.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
      return new Response(JSON.stringify({ error: "Payload too large" }), {
        status: 413,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
    if (rawText) {
      try {
        preParsedBody = JSON.parse(rawText);
      } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
    } else {
      preParsedBody = {};
    }
  }

  const fakeReq = {
    method: webReq.method,
    url: url.pathname + url.search,
    headers: {
      host: url.host,
      cookie: webReq.headers.get("cookie") || ""
    },
    _preParsedBody: preParsedBody
  };

  let resStatus = 200;
  let resHeaders = {};
  let resBody = "";

  const fakeRes = {
    headersSent: false,
    writeHead(status, headers = {}) {
      resStatus = status;
      resHeaders = headers;
      this.headersSent = true;
    },
    end(body = "") {
      resBody = typeof body === "string" ? body : Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
    }
  };

  await handleNodeRequest(fakeReq, fakeRes);
  return new Response(resBody, { status: resStatus, headers: resHeaders });
}

if (require.main === module) {
  const server = http.createServer(handleNodeRequest);
  ensureInit()
    .then(() => {
      server.listen(PORT, HOST, () => {
        const dbInfo = USE_SUPABASE ? `Supabase (${SUPABASE_URL})` : `SQLite (${DB_PATH})`;
        console.log(`Eventra server running at http://${HOST}:${PORT}/ (Database: ${dbInfo})`);
      });
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}

handleNodeRequest.ensureInit = ensureInit;
handleNodeRequest.handleNodeRequest = handleNodeRequest;
handleNodeRequest.handleWebRequest = handleWebRequest;

module.exports = handleNodeRequest;
