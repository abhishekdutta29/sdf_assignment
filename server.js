/* =========================================================
   Eventra — Online Event Management System (Node.js + SQLite Backend)
   Zero-dependency server using built-in node:http, node:crypto, node:sqlite
   ========================================================= */

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || "127.0.0.1";
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const DB_PATH = path.join(DATA_DIR, "eventra.db");
const SECRET_PATH = path.join(DATA_DIR, ".secret");
const SESSION_COOKIE = "eventra_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadOrCreateSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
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

// ==================== SQLITE DATABASE SETUP ====================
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

function seedDatabase() {
  const now = new Date().toISOString();
  const demoUserId = "USR-DEMO1";
  const demoAdminId = "ADM-DEMO1";

  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DELETE FROM bookings; DELETE FROM events; DELETE FROM users;");

    const insertUser = db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertUser.run(demoUserId, "Alex Morgan", "alex@eventra.com", hashPassword("user123"), "user", now);
    insertUser.run(demoAdminId, "Abhishek Dutta", "admin@eventra.com", hashPassword("admin123"), "admin", now);

    const seedEvents = [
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
        seatsLeft: 42,
        imageUrl: "",
        description:
          "Full-day summit covering distributed systems, applied AI architectures, and live cloud-native workshops led by industry engineers."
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
        seatsLeft: 29,
        imageUrl: "",
        description:
          "Interactive design critiques, accessibility deep-dives, and scalable component tokens for modern digital products."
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
        seatsLeft: 64,
        imageUrl: "",
        description:
          "Executive panels on global digital payments, startup fundraising strategy, and sustainable unit economics."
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
        seatsLeft: 118,
        imageUrl: "",
        description:
          "An atmospheric evening blending live electronic synths, indie acoustic ensembles, and immersive projection art."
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
        seatsLeft: 14,
        imageUrl: "",
        description:
          "Build and deploy a complete web application from scratch with mentored code reviews and architecture checklists."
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
        seatsLeft: 53,
        imageUrl: "",
        description:
          "Lightning talks, contributor onboarding, and networking with local open-source maintainers. Free registration required."
      }
    ];

    const insertEvent = db.prepare(`
      INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const ev of seedEvents) {
      insertEvent.run(
        ev.id,
        ev.title,
        ev.category,
        ev.date,
        ev.time,
        ev.venue,
        ev.organizer,
        ev.price,
        ev.capacity,
        ev.seatsLeft,
        ev.imageUrl,
        ev.description,
        now
      );
    }

    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time,
        event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid,
        payment_method, status, issued_at, cancel_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertBooking.run(
      "TKT-9042A",
      "GPAY-8812K9",
      null,
      "EVT-101",
      "Cloud & AI Engineering Summit",
      "2026-12-12",
      "09:30",
      "BIEC Exhibition Centre, Tumkur Rd, Bengaluru",
      demoUserId,
      "Alex Morgan",
      "alex@eventra.com",
      1,
      199,
      199,
      "Google Pay UPI (Verified)",
      "Confirmed",
      "Nov 25, 2026",
      null,
      now
    );

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

const existingCount = db.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
if (existingCount === 0) {
  seedDatabase();
}

// ==================== ROW MAPPERS ====================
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
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const tokenPayload = verifySessionToken(cookies[SESSION_COOKIE]);
  if (!tokenPayload) return null;
  const row = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(tokenPayload.uid);
  return mapUserRow(row);
}

function readJsonBody(req) {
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
    return sendJson(res, 200, { ok: true, mode: "backend", runtime: "node", database: "sqlite" });
  }

  // Auth routes
  if (method === "GET" && pathname === "/api/auth/me") {
    const user = getAuthenticatedUser(req);
    return sendJson(res, 200, { user });
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    const body = await readJsonBody(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) {
      return sendJson(res, 400, { error: "Email and password are required." });
    }
    const row = db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(email);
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
    const existing = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(email);
    if (existing) {
      return sendJson(res, 409, { error: "An account with this email already exists." });
    }

    // Single-admin enforcement: public registration strictly creates 'user'
    const newUser = {
      id: generateId("USR"),
      name,
      email,
      role: "user"
    };
    db.prepare(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(newUser.id, newUser.name, newUser.email, hashPassword(password), newUser.role, new Date().toISOString());

    return sendJson(res, 201, { user: newUser }, { "Set-Cookie": setSessionCookieHeader(newUser) });
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookieHeader() });
  }

  // Events routes
  if (method === "GET" && pathname === "/api/events") {
    const rows = db.prepare("SELECT * FROM events ORDER BY date ASC, rowid DESC").all();
    return sendJson(res, 200, { events: rows.map(mapEventRow) });
  }

  if (method === "POST" && pathname === "/api/events") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const body = await readJsonBody(req);
    const title = String(body.title || "").trim();
    const category = String(body.category || "").trim();
    const date = String(body.date || "").trim();
    const time = String(body.time || "").trim();
    const venue = String(body.venue || "").trim();
    const organizer = String(body.organizer || "").trim();
    const price = Math.max(0, Number(body.price) || 0);
    const capacity = Math.max(1, parseInt(body.capacity, 10) || 1);
    const imageUrl = String(body.imageUrl || "").trim();
    const description = String(body.description || "").trim();

    if (!title || !category || !date || !time || !venue || !organizer || !description) {
      return sendJson(res, 400, { error: "All required event fields must be provided." });
    }

    const id = generateId("EVT");
    db.prepare(`
      INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, title, category, date, time, venue, organizer, price, capacity, capacity, imageUrl, description, new Date().toISOString());

    const created = mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(id));
    return sendJson(res, 201, { event: created });
  }

  const eventMatch = pathname.match(/^\/api\/events\/([^/]+)$/);
  if (eventMatch && method === "PUT") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const eventId = decodeURIComponent(eventMatch[1]);
    const existing = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
    if (!existing) {
      return sendJson(res, 404, { error: "Event not found." });
    }

    const body = await readJsonBody(req);
    const title = String(body.title || "").trim();
    const category = String(body.category || "").trim();
    const date = String(body.date || "").trim();
    const time = String(body.time || "").trim();
    const venue = String(body.venue || "").trim();
    const organizer = String(body.organizer || "").trim();
    const price = Math.max(0, Number(body.price) || 0);
    const requestedCapacity = Math.max(1, parseInt(body.capacity, 10) || 1);
    const imageUrl = String(body.imageUrl || "").trim();
    const description = String(body.description || "").trim();

    if (!title || !category || !date || !time || !venue || !organizer || !description) {
      return sendJson(res, 400, { error: "All required event fields must be provided." });
    }

    const booked = Math.max(0, Number(existing.capacity) - Number(existing.seats_left));
    const capacity = Math.max(requestedCapacity, booked);
    const seatsLeft = Math.max(0, capacity - booked);

    db.prepare(`
      UPDATE events
      SET title = ?, category = ?, date = ?, time = ?, venue = ?, organizer = ?,
          price = ?, capacity = ?, seats_left = ?, image_url = ?, description = ?
      WHERE id = ?
    `).run(title, category, date, time, venue, organizer, price, capacity, seatsLeft, imageUrl, description, eventId);

    const updated = mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(eventId));
    return sendJson(res, 200, { event: updated });
  }

  if (eventMatch && method === "DELETE") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const eventId = decodeURIComponent(eventMatch[1]);
    const result = db.prepare("DELETE FROM events WHERE id = ?").run(eventId);
    if (result.changes === 0) {
      return sendJson(res, 404, { error: "Event not found." });
    }
    return sendJson(res, 200, { ok: true });
  }

  // Bookings routes
  if (method === "GET" && pathname === "/api/bookings") {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return sendJson(res, 401, { error: "Authentication required." });
    }
    const rows =
      user.role === "admin"
        ? db.prepare("SELECT * FROM bookings ORDER BY created_at DESC, rowid DESC").all()
        : db.prepare("SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, rowid DESC").all(user.id);
    return sendJson(res, 200, { bookings: rows.map(mapBookingRow) });
  }

  if (method === "POST" && pathname === "/api/bookings") {
    const user = getAuthenticatedUser(req);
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

    db.exec("BEGIN IMMEDIATE");
    try {
      const ev = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
      if (!ev) {
        db.exec("ROLLBACK");
        return sendJson(res, 404, { error: "Selected event no longer exists." });
      }
      if (quantity > Number(ev.seats_left)) {
        db.exec("ROLLBACK");
        return sendJson(res, 409, { error: "Not enough seats remaining for this quantity." });
      }

      const newSeatsLeft = Number(ev.seats_left) - quantity;
      db.prepare("UPDATE events SET seats_left = ? WHERE id = ?").run(newSeatsLeft, eventId);

      const ticketId = generateId("TKT");
      const transactionId = generateId("GPAY");
      const unitPrice = Number(ev.price);
      const totalPaid = unitPrice * quantity;
      const issuedAt = new Date().toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric"
      });
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO bookings (
          ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time,
          event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid,
          payment_method, status, issued_at, cancel_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ticketId,
        transactionId,
        null,
        ev.id,
        ev.title,
        ev.date,
        ev.time,
        ev.venue,
        user.id,
        user.name,
        user.email,
        quantity,
        unitPrice,
        totalPaid,
        paymentMethod,
        "Confirmed",
        issuedAt,
        null,
        now
      );

      db.exec("COMMIT");

      const booking = mapBookingRow(db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId));
      const updatedEvent = mapEventRow(db.prepare("SELECT * FROM events WHERE id = ?").get(eventId));
      return sendJson(res, 201, { booking, event: updatedEvent });
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  const cancelMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/);
  if (cancelMatch && method === "POST") {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return sendJson(res, 401, { error: "Authentication required." });
    }
    const ticketId = decodeURIComponent(cancelMatch[1]);
    const body = await readJsonBody(req);
    const reason = String(body.reason || "Cancelled by user").trim();

    db.exec("BEGIN IMMEDIATE");
    try {
      const bookingRow = db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId);
      if (!bookingRow) {
        db.exec("ROLLBACK");
        return sendJson(res, 404, { error: "Booking not found." });
      }
      if (bookingRow.user_id !== user.id && user.role !== "admin") {
        db.exec("ROLLBACK");
        return sendJson(res, 403, { error: "You are not authorized to cancel this ticket." });
      }
      if (bookingRow.status !== "Confirmed") {
        db.exec("ROLLBACK");
        return sendJson(res, 409, { error: "Ticket is already cancelled/refunded." });
      }

      const refundId = generateId("RFD");
      db.prepare("UPDATE bookings SET status = 'Refunded', refund_id = ?, cancel_reason = ? WHERE ticket_id = ?").run(
        refundId,
        reason,
        ticketId
      );

      db.prepare("UPDATE events SET seats_left = MIN(capacity, seats_left + ?) WHERE id = ?").run(
        Number(bookingRow.quantity),
        bookingRow.event_id
      );

      db.exec("COMMIT");

      const updated = mapBookingRow(db.prepare("SELECT * FROM bookings WHERE ticket_id = ?").get(ticketId));
      return sendJson(res, 200, { booking: updated });
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  // Backup & Recovery routes (NFR7 - Admin only)
  if (method === "GET" && pathname === "/api/backup") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const users = db.prepare("SELECT id, name, email, password_hash AS passwordHash, role, created_at AS createdAt FROM users").all();
    const events = db.prepare("SELECT * FROM events ORDER BY date ASC").all().map(mapEventRow);
    const bookings = db.prepare("SELECT * FROM bookings ORDER BY created_at DESC").all().map(mapBookingRow);
    return sendJson(res, 200, { users, events, bookings, exportedAt: new Date().toISOString() });
  }

  if (method === "POST" && pathname === "/api/restore") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    const body = await readJsonBody(req);
    if (!Array.isArray(body.users) || !Array.isArray(body.events) || !Array.isArray(body.bookings)) {
      return sendJson(res, 400, { error: "Invalid backup structure." });
    }

    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM bookings; DELETE FROM events; DELETE FROM users;");

      const insertUser = db.prepare(
        "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      );
      let hasAdmin = false;
      for (const u of body.users) {
        const role = u.role === "admin" && !hasAdmin ? "admin" : "user";
        if (role === "admin") hasAdmin = true;
        const storedHash =
          typeof u.passwordHash === "string" && u.passwordHash.includes(":")
            ? u.passwordHash
            : hashPassword(role === "admin" ? "admin123" : "user123");
        insertUser.run(
          String(u.id || generateId("USR")),
          role === "admin" ? "Abhishek Dutta" : String(u.name || "User"),
          String(u.email),
          storedHash,
          role,
          String(u.createdAt || now)
        );
      }

      if (!hasAdmin) {
        insertUser.run("ADM-DEMO1", "Abhishek Dutta", "admin@eventra.com", hashPassword("admin123"), "admin", now);
      }

      const insertEvent = db.prepare(`
        INSERT INTO events (id, title, category, date, time, venue, organizer, price, capacity, seats_left, image_url, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const ev of body.events) {
        const cap = Math.max(1, parseInt(ev.capacity, 10) || 1);
        const left = Math.max(0, Math.min(cap, parseInt(ev.seatsLeft ?? ev.seats_left, 10) || 0));
        insertEvent.run(
          String(ev.id || generateId("EVT")),
          String(ev.title || "Untitled Event"),
          String(ev.category || "Technology"),
          String(ev.date || "2026-12-31"),
          String(ev.time || "10:00"),
          String(ev.venue || "Bengaluru"),
          String(ev.organizer || "Eventra"),
          Math.max(0, Number(ev.price) || 0),
          cap,
          left,
          String(ev.imageUrl || ev.image_url || ""),
          String(ev.description || ""),
          now
        );
      }

      const insertBooking = db.prepare(`
        INSERT INTO bookings (
          ticket_id, transaction_id, refund_id, event_id, event_title, event_date, event_time,
          event_venue, user_id, user_name, user_email, quantity, unit_price, total_paid,
          payment_method, status, issued_at, cancel_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const b of body.bookings) {
        insertBooking.run(
          String(b.ticketId || b.ticket_id || generateId("TKT")),
          String(b.transactionId || b.transaction_id || generateId("GPAY")),
          b.refundId || b.refund_id || null,
          String(b.eventId || b.event_id || ""),
          String(b.eventTitle || b.event_title || ""),
          String(b.eventDate || b.event_date || ""),
          String(b.eventTime || b.event_time || ""),
          String(b.eventVenue || b.event_venue || ""),
          String(b.userId || b.user_id || ""),
          String(b.userName || b.user_name || ""),
          String(b.userEmail || b.user_email || ""),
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
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  if (method === "POST" && pathname === "/api/reset") {
    const user = getAuthenticatedUser(req);
    if (!user || user.role !== "admin") {
      return sendJson(res, 403, { error: "Admin privileges required." });
    }
    seedDatabase();
    const adminUser = mapUserRow(db.prepare("SELECT id, name, email, role FROM users WHERE id = 'ADM-DEMO1'").get());
    return sendJson(res, 200, { ok: true, user: adminUser }, { "Set-Cookie": setSessionCookieHeader(adminUser) });
  }

  return sendJson(res, 404, { error: "API endpoint not found." });
}

// ==================== HTTP SERVER ====================
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/")) {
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
    const message = status >= 500 ? "Internal server error." : err.message;
    if (!res.headersSent) {
      sendJson(res, status, { error: message });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Eventra server running at http://${HOST}:${PORT}/ (SQLite: ${DB_PATH})`);
});
