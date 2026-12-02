/* =========================================================
   Eventra — Online Event Management System
   Modules: State Store, Auth (FR1), Search & Browse (FR2),
            Registration (FR3), Google Pay & Ticket Generator (FR4),
            Cancellation & Refund (FR5), Admin & Backup (FR6, FR7, NFR7)
   ========================================================= */

(() => {
  "use strict";

  const STORAGE_KEY = "eventra_ems_state_v3";
  const THEME_KEY = "eventra_theme_v1";

  // Simple deterministic string hash for client-side credential verification (NFR2)
  function hashPassword(raw) {
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return "h_" + (hash >>> 0).toString(16);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatRupees(amount) {
    const num = Number(amount) || 0;
    const hasFraction = Math.round(num * 100) % 100 !== 0;
    return `₹${num.toLocaleString("en-IN", {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2
    })}`;
  }

  function formatCurrency(amount) {
    const num = Number(amount) || 0;
    return num === 0 ? "Free" : formatRupees(num);
  }

  function formatDateDisplay(dateStr, timeStr) {
    if (!dateStr) return "TBA";
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const formatted = dt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
    return timeStr ? `${formatted} • ${timeStr}` : formatted;
  }

  function categoryBannerClass(category) {
    const map = {
      Technology: "banner-tech",
      Design: "banner-design",
      Business: "banner-business",
      "Music & Arts": "banner-music",
      Workshops: "banner-workshops"
    };
    return map[category] || "banner-tech";
  }

  function buildEventArtworkDataUri(category, variantSeed = "") {
    const themes = {
      Technology: {
        bg1: "#1e1b4b",
        bg2: "#4f46e5",
        accent: "#38bdf8",
        motif: `
          <circle cx="470" cy="70" r="95" fill="#38bdf8" opacity="0.16"/>
          <circle cx="470" cy="70" r="56" stroke="#a5b4fc" stroke-width="2" fill="none" opacity="0.5"/>
          <path d="M60 220 L150 150 L240 185 L340 110 L450 140 L560 65" stroke="#38bdf8" stroke-width="3" fill="none" opacity="0.65"/>
          <circle cx="150" cy="150" r="7" fill="#ffffff"/>
          <circle cx="240" cy="185" r="7" fill="#38bdf8"/>
          <circle cx="340" cy="110" r="8" fill="#ffffff"/>
          <circle cx="450" cy="140" r="7" fill="#a5b4fc"/>
          <rect x="44" y="54" width="120" height="72" rx="12" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.28)"/>
          <line x1="62" y1="80" x2="132" y2="80" stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
          <line x1="62" y1="98" x2="110" y2="98" stroke="#38bdf8" stroke-width="4" stroke-linecap="round" opacity="0.9"/>
        `
      },
      Design: {
        bg1: "#701a75",
        bg2: "#ec4899",
        accent: "#fde047",
        motif: `
          <circle cx="480" cy="180" r="110" fill="#fde047" opacity="0.18"/>
          <rect x="330" y="45" width="150" height="150" rx="28" transform="rotate(14 405 120)" fill="rgba(255,255,255,0.15)" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
          <path d="M60 210 C 140 80, 260 250, 360 95 S 510 150, 580 70" stroke="#fde047" stroke-width="4" fill="none" opacity="0.75"/>
          <circle cx="155" cy="148" r="10" fill="#ffffff"/>
          <circle cx="360" cy="95" r="10" fill="#fde047"/>
          <rect x="42" y="48" width="94" height="32" rx="16" fill="rgba(255,255,255,0.22)"/>
        `
      },
      Business: {
        bg1: "#064e3b",
        bg2: "#10b981",
        accent: "#a7f3d0",
        motif: `
          <rect x="330" y="135" width="38" height="125" rx="6" fill="rgba(255,255,255,0.2)"/>
          <rect x="385" y="102" width="38" height="158" rx="6" fill="rgba(255,255,255,0.3)"/>
          <rect x="440" y="65" width="38" height="195" rx="6" fill="rgba(167,243,208,0.55)"/>
          <rect x="495" y="92" width="38" height="168" rx="6" fill="rgba(255,255,255,0.24)"/>
          <path d="M55 205 L165 162 L260 175 L380 88 L460 52" stroke="#a7f3d0" stroke-width="4" fill="none" stroke-linecap="round"/>
          <circle cx="460" cy="52" r="8" fill="#ffffff"/>
        `
      },
      "Music & Arts": {
        bg1: "#4c1d95",
        bg2: "#9333ea",
        accent: "#f472b6",
        motif: `
          <polygon points="160,0 260,260 60,260" fill="rgba(255,255,255,0.1)"/>
          <polygon points="430,0 550,260 310,260" fill="rgba(244,114,182,0.14)"/>
          <circle cx="470" cy="95" r="62" stroke="#f472b6" stroke-width="3" fill="none" opacity="0.6"/>
          <circle cx="470" cy="95" r="36" stroke="#ffffff" stroke-width="2" fill="none" opacity="0.55"/>
          <g fill="#ffffff" opacity="0.72">
            <rect x="70" y="150" width="12" height="70" rx="6"/>
            <rect x="94" y="120" width="12" height="100" rx="6"/>
            <rect x="118" y="138" width="12" height="82" rx="6"/>
            <rect x="142" y="96" width="12" height="124" rx="6"/>
            <rect x="166" y="130" width="12" height="90" rx="6"/>
            <rect x="190" y="156" width="12" height="64" rx="6"/>
          </g>
        `
      },
      Workshops: {
        bg1: "#7c2d12",
        bg2: "#ea580c",
        accent: "#fed7aa",
        motif: `
          <rect x="300" y="42" width="245" height="164" rx="14" fill="rgba(15,23,42,0.42)" stroke="rgba(255,255,255,0.3)" stroke-width="2"/>
          <circle cx="322" cy="64" r="5" fill="#fb7185"/>
          <circle cx="338" cy="64" r="5" fill="#fbbf24"/>
          <circle cx="354" cy="64" r="5" fill="#34d399"/>
          <line x1="322" y1="98" x2="455" y2="98" stroke="#fed7aa" stroke-width="5" stroke-linecap="round"/>
          <line x1="322" y1="122" x2="505" y2="122" stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity="0.7"/>
          <line x1="322" y1="146" x2="420" y2="146" stroke="#fb923c" stroke-width="4" stroke-linecap="round"/>
          <circle cx="110" cy="145" r="70" fill="rgba(255,255,255,0.12)"/>
        `
      }
    };

    const t = themes[category] || themes.Technology;
    const flip = variantSeed.length % 2 === 1 ? ' transform="translate(600,0) scale(-1,1)"' : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 260" width="600" height="260">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${t.bg1}"/>
          <stop offset="100%" stop-color="${t.bg2}"/>
        </linearGradient>
      </defs>
      <rect width="600" height="260" fill="url(#g)"/>
      <g${flip}>${t.motif}</g>
    </svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  }

  function getEventImageSrc(ev) {
    const url = (ev.imageUrl || "").trim();
    if (/^(https?:\/\/|data:image\/)/i.test(url)) {
      return url;
    }
    return buildEventArtworkDataUri(ev.category, ev.id || ev.title);
  }

  function generateId(prefix) {
    const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
    const stamp = Date.now().toString(36).slice(-4).toUpperCase();
    return `${prefix}-${stamp}${rand}`;
  }

  // ==================== SEED DATA ====================
  function createSeedState() {
    const demoUserId = "USR-DEMO1";
    const demoAdminId = "ADM-DEMO1";

    return {
      users: [
        {
          id: demoUserId,
          name: "Alex Morgan",
          email: "alex@eventra.com",
          passwordHash: hashPassword("user123"),
          role: "user"
        },
        {
          id: demoAdminId,
          name: "Abhishek Dutta",
          email: "admin@eventra.com",
          passwordHash: hashPassword("admin123"),
          role: "admin"
        }
      ],
      currentUserId: null,
      events: [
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
          description:
            "Lightning talks, contributor onboarding, and networking with local open-source maintainers. Free registration required."
        }
      ],
      bookings: [
        {
          ticketId: "TKT-9042A",
          transactionId: "GPAY-8812K9",
          refundId: null,
          eventId: "EVT-101",
          eventTitle: "Cloud & AI Engineering Summit",
          eventDate: "2026-12-12",
          eventTime: "09:30",
          eventVenue: "BIEC Exhibition Centre, Tumkur Rd, Bengaluru",
          userId: demoUserId,
          userName: "Alex Morgan",
          userEmail: "alex@eventra.com",
          quantity: 1,
          unitPrice: 199,
          totalPaid: 199,
          paymentMethod: "Google Pay UPI (Verified)",
          status: "Confirmed",
          issuedAt: "Nov 25, 2026",
          cancelReason: null
        }
      ]
    };
  }

  // ==================== STATE PERSISTENCE (NFR3) ====================
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seed = createSeedState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
        return seed;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.events) || !Array.isArray(parsed.bookings)) {
        throw new Error("Invalid state schema");
      }
      const adminUser = parsed.users.find((u) => u.id === "ADM-DEMO1" || u.role === "admin");
      if (adminUser && adminUser.name !== "Abhishek Dutta") {
        adminUser.name = "Abhishek Dutta";
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
      return parsed;
    } catch {
      const seed = createSeedState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
  }

  let state = loadState();
  let backendMode = false;
  let backendUser = null;

  function saveState() {
    if (backendMode) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast("Storage warning: Unable to persist changes locally.", "error");
    }
  }

  function getCurrentUser() {
    if (backendMode) return backendUser;
    if (!state.currentUserId) return null;
    return state.users.find((u) => u.id === state.currentUserId) || null;
  }

  async function apiRequest(url, options = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function syncFromBackend() {
    const [meRes, eventsRes] = await Promise.all([
      apiRequest("/api/auth/me"),
      apiRequest("/api/events")
    ]);
    backendUser = meRes.user || null;
    state.events = Array.isArray(eventsRes.events) ? eventsRes.events : [];
    if (backendUser) {
      const bookingsRes = await apiRequest("/api/bookings");
      state.bookings = Array.isArray(bookingsRes.bookings) ? bookingsRes.bookings : [];
    } else {
      state.bookings = [];
    }
  }

  // ==================== UI CONTEXT STATE ====================
  let activeView = "explore";
  let selectedCategory = "All";
  let searchQuery = "";
  let sortMode = "date-asc";
  let ticketFilter = "all";
  let selectedEventId = null;
  let pendingCheckout = null;

  // ==================== DOM REFERENCES ====================
  const els = {
    navExplore: document.getElementById("navExplore"),
    navTickets: document.getElementById("navTickets"),
    navAdmin: document.getElementById("navAdmin"),
    brandHome: document.getElementById("brandHome"),
    themeToggleBtn: document.getElementById("themeToggleBtn"),
    themeToggleIcon: document.getElementById("themeToggleIcon"),
    themeToggleLabel: document.getElementById("themeToggleLabel"),
    navAuthArea: document.getElementById("navAuthArea"),
    ticketsCountBadge: document.getElementById("ticketsCountBadge"),

    viewExplore: document.getElementById("view-explore"),
    viewTickets: document.getElementById("view-tickets"),
    viewAdmin: document.getElementById("view-admin"),

    statTotalEvents: document.getElementById("statTotalEvents"),
    statTotalSeats: document.getElementById("statTotalSeats"),
    heroAuthPrompt: document.getElementById("heroAuthPrompt"),
    heroQuickActions: document.getElementById("heroQuickActions"),

    eventSearchInput: document.getElementById("eventSearchInput"),
    eventSortSelect: document.getElementById("eventSortSelect"),
    categoryChips: document.getElementById("categoryChips"),
    resultsCountText: document.getElementById("resultsCountText"),
    clearFiltersBtn: document.getElementById("clearFiltersBtn"),
    eventsGrid: document.getElementById("eventsGrid"),

    ticketsContainer: document.getElementById("ticketsContainer"),

    adminGateNotice: document.getElementById("adminGateNotice"),
    adminDashboardContent: document.getElementById("adminDashboardContent"),
    adminGateLoginBtn: document.getElementById("adminGateLoginBtn"),
    adminGateDemoBtn: document.getElementById("adminGateDemoBtn"),
    adminKpiGrid: document.getElementById("adminKpiGrid"),
    toggleAddEventBtn: document.getElementById("toggleAddEventBtn"),
    closeAddEventBtn: document.getElementById("closeAddEventBtn"),
    cancelEventFormBtn: document.getElementById("cancelEventFormBtn"),
    addEventPanel: document.getElementById("addEventPanel"),
    adminEventForm: document.getElementById("adminEventForm"),
    eventFormTitle: document.getElementById("eventFormTitle"),
    saveEventSubmitBtn: document.getElementById("saveEventSubmitBtn"),
    editEventId: document.getElementById("editEventId"),
    evTitle: document.getElementById("evTitle"),
    evCategory: document.getElementById("evCategory"),
    evDate: document.getElementById("evDate"),
    evTime: document.getElementById("evTime"),
    evVenue: document.getElementById("evVenue"),
    evOrganizer: document.getElementById("evOrganizer"),
    evPrice: document.getElementById("evPrice"),
    evCapacity: document.getElementById("evCapacity"),
    evImageUrl: document.getElementById("evImageUrl"),
    evDescription: document.getElementById("evDescription"),
    adminEventsTableBody: document.getElementById("adminEventsTableBody"),
    adminRegistrationsTableBody: document.getElementById("adminRegistrationsTableBody"),
    exportBackupBtn: document.getElementById("exportBackupBtn"),
    importBackupInput: document.getElementById("importBackupInput"),
    resetDemoDataBtn: document.getElementById("resetDemoDataBtn"),

    authModal: document.getElementById("authModal"),
    loginForm: document.getElementById("loginForm"),
    registerForm: document.getElementById("registerForm"),
    loginEmail: document.getElementById("loginEmail"),
    loginPassword: document.getElementById("loginPassword"),
    loginError: document.getElementById("loginError"),
    regName: document.getElementById("regName"),
    regEmail: document.getElementById("regEmail"),
    regPassword: document.getElementById("regPassword"),
    registerError: document.getElementById("registerError"),
    fillDemoUser: document.getElementById("fillDemoUser"),
    fillDemoAdmin: document.getElementById("fillDemoAdmin"),

    eventDetailModal: document.getElementById("eventDetailModal"),
    detailCategoryBadge: document.getElementById("detailCategoryBadge"),
    detailBanner: document.getElementById("detailBanner"),
    detailBannerImg: document.getElementById("detailBannerImg"),
    detailBannerText: document.getElementById("detailBannerText"),
    detailEventTitle: document.getElementById("detailEventTitle"),
    detailOrganizer: document.getElementById("detailOrganizer"),
    detailDescription: document.getElementById("detailDescription"),
    detailDateTime: document.getElementById("detailDateTime"),
    detailVenue: document.getElementById("detailVenue"),
    detailPrice: document.getElementById("detailPrice"),
    detailSeats: document.getElementById("detailSeats"),
    ticketQtySelect: document.getElementById("ticketQtySelect"),
    regTotalAmount: document.getElementById("regTotalAmount"),
    proceedToPaymentBtn: document.getElementById("proceedToPaymentBtn"),

    gpayModal: document.getElementById("gpayModal"),
    gpayCheckoutForm: document.getElementById("gpayCheckoutForm"),
    gpEventName: document.getElementById("gpEventName"),
    gpQtyText: document.getElementById("gpQtyText"),
    gpTotalAmount: document.getElementById("gpTotalAmount"),
    gpUpiId: document.getElementById("gpUpiId"),
    gpMethod: document.getElementById("gpMethod"),
    gpProcessingBox: document.getElementById("gpProcessingBox"),
    gpConfirmPayBtn: document.getElementById("gpConfirmPayBtn"),

    ticketModal: document.getElementById("ticketModal"),
    tktEventTitle: document.getElementById("tktEventTitle"),
    tktVenueDate: document.getElementById("tktVenueDate"),
    tktStatusPill: document.getElementById("tktStatusPill"),
    tktAttendee: document.getElementById("tktAttendee"),
    tktQty: document.getElementById("tktQty"),
    tktId: document.getElementById("tktId"),
    tktTxnId: document.getElementById("tktTxnId"),
    tktPaid: document.getElementById("tktPaid"),
    tktIssuedAt: document.getElementById("tktIssuedAt"),
    ticketQrCanvas: document.getElementById("ticketQrCanvas"),
    printTicketBtn: document.getElementById("printTicketBtn"),
    backendStatusText: document.getElementById("backendStatusText"),

    cancelModal: document.getElementById("cancelModal"),
    cancelBookingForm: document.getElementById("cancelBookingForm"),
    cancelTicketId: document.getElementById("cancelTicketId"),
    cancelEventName: document.getElementById("cancelEventName"),
    cancelRefundAmount: document.getElementById("cancelRefundAmount"),
    cancelReason: document.getElementById("cancelReason"),

    toastContainer: document.getElementById("toastContainer")
  };

  // ==================== NOTIFICATIONS & MODALS ====================
  function showToast(message, type = "info") {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove("hidden");
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add("hidden");
  }

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeModal(btn.getAttribute("data-close-modal"));
    });
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        backdrop.classList.add("hidden");
      }
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    }
  });

  // ==================== NAVIGATION ====================
  function switchView(viewName) {
    activeView = viewName;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-view") === viewName);
    });
    els.viewExplore.classList.toggle("active", viewName === "explore");
    els.viewTickets.classList.toggle("active", viewName === "tickets");
    els.viewAdmin.classList.toggle("active", viewName === "admin");

    if (viewName === "tickets") renderTicketsView();
    if (viewName === "admin") renderAdminView();
  }

  [els.navExplore, els.navTickets, els.navAdmin].forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.getAttribute("data-view")));
  });

  els.brandHome.addEventListener("click", (e) => {
    e.preventDefault();
    switchView("explore");
  });

  // ==================== AUTHENTICATION (FR1) ====================
  function switchAuthMode(mode) {
    document.querySelectorAll(".auth-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.getAttribute("data-auth-mode") === mode);
    });
    els.loginForm.classList.toggle("hidden", mode !== "login");
    els.registerForm.classList.toggle("hidden", mode !== "register");
    els.loginError.classList.add("hidden");
    els.registerError.classList.add("hidden");
  }

  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchAuthMode(tab.getAttribute("data-auth-mode")));
  });

  async function loginAsDemo(role) {
    const email = role === "admin" ? "admin@eventra.com" : "alex@eventra.com";
    const password = role === "admin" ? "admin123" : "user123";

    if (backendMode) {
      try {
        const res = await apiRequest("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });
        await syncFromBackend();
        closeModal("authModal");
        if (res.user.role === "admin") {
          switchView("admin");
        } else if (activeView === "admin") {
          switchView("explore");
        }
        renderAll();
        showToast(`Signed in as ${res.user.name} (${res.user.role.toUpperCase()})`, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const user = state.users.find((u) => u.email === email);
    if (!user) return;
    state.currentUserId = user.id;
    saveState();
    closeModal("authModal");
    if (user.role === "admin") {
      switchView("admin");
    } else if (activeView === "admin") {
      switchView("explore");
    }
    renderAll();
    showToast(`Signed in as ${user.name} (${user.role.toUpperCase()})`, "success");
  }

  async function logout() {
    if (backendMode) {
      try {
        await apiRequest("/api/auth/logout", { method: "POST" });
        await syncFromBackend();
      } catch {
        backendUser = null;
        state.bookings = [];
      }
    } else {
      state.currentUserId = null;
      saveState();
    }
    if (activeView === "admin") {
      switchView("explore");
    }
    renderAll();
    showToast("You have signed out safely.", "info");
  }

  els.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = els.loginEmail.value.trim().toLowerCase();
    const pass = els.loginPassword.value;

    if (backendMode) {
      try {
        const res = await apiRequest("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password: pass })
        });
        await syncFromBackend();
        els.loginForm.reset();
        closeModal("authModal");
        if (res.user.role === "admin") {
          switchView("admin");
        } else if (activeView === "admin") {
          switchView("explore");
        }
        renderAll();
        showToast(`Welcome back, ${res.user.name}!`, "success");
      } catch (err) {
        els.loginError.textContent = err.message || "Invalid email or password.";
        els.loginError.classList.remove("hidden");
      }
      return;
    }

    const user = state.users.find((u) => u.email.toLowerCase() === email);

    if (!user || user.passwordHash !== hashPassword(pass)) {
      els.loginError.textContent = "Invalid email or password. Try Demo User or Demo Admin below.";
      els.loginError.classList.remove("hidden");
      return;
    }

    state.currentUserId = user.id;
    saveState();
    els.loginForm.reset();
    closeModal("authModal");
    if (user.role === "admin") {
      switchView("admin");
    } else if (activeView === "admin") {
      switchView("explore");
    }
    renderAll();
    showToast(`Welcome back, ${user.name}!`, "success");
  });

  els.registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = els.regName.value.trim();
    const email = els.regEmail.value.trim().toLowerCase();
    const password = els.regPassword.value;

    if (name.length < 2) {
      els.registerError.textContent = "Please enter your full name.";
      els.registerError.classList.remove("hidden");
      return;
    }

    if (backendMode) {
      try {
        const res = await apiRequest("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({ name, email, password })
        });
        await syncFromBackend();
        els.registerForm.reset();
        closeModal("authModal");
        if (activeView === "admin") {
          switchView("explore");
        }
        renderAll();
        showToast(`Account created! Welcome to Eventra, ${res.user.name}.`, "success");
      } catch (err) {
        els.registerError.textContent = err.message || "Registration failed.";
        els.registerError.classList.remove("hidden");
      }
      return;
    }

    if (state.users.some((u) => u.email.toLowerCase() === email)) {
      els.registerError.textContent = "An account with this email already exists.";
      els.registerError.classList.remove("hidden");
      return;
    }

    // Enforce single-admin rule: public registration always creates a User account
    const newUser = {
      id: generateId("USR"),
      name,
      email,
      passwordHash: hashPassword(password),
      role: "user"
    };

    state.users.push(newUser);
    state.currentUserId = newUser.id;
    saveState();
    els.registerForm.reset();
    closeModal("authModal");
    if (activeView === "admin") {
      switchView("explore");
    }
    renderAll();
    showToast(`Account created! Welcome to Eventra, ${newUser.name}.`, "success");
  });

  els.fillDemoUser.addEventListener("click", () => loginAsDemo("user"));
  els.fillDemoAdmin.addEventListener("click", () => loginAsDemo("admin"));

  function renderAuthUI() {
    const user = getCurrentUser();
    const isAdmin = Boolean(user && user.role === "admin");

    // Show Admin Console tab strictly when Admin is signed in
    els.navAdmin.classList.toggle("hidden", !isAdmin);
    if (!isAdmin && activeView === "admin") {
      switchView("explore");
    }

    if (user) {
      const initial = escapeHtml(user.name.charAt(0).toUpperCase());
      els.navAuthArea.innerHTML = `
        <div class="user-pill">
          <span class="user-avatar">${initial}</span>
          <span>${escapeHtml(user.name)}</span>
          <span class="role-tag ${isAdmin ? "admin" : ""}">${escapeHtml(user.role)}</span>
        </div>
        <button class="btn btn-outline btn-sm" id="logoutBtn">Logout</button>
      `;
      document.getElementById("logoutBtn").addEventListener("click", logout);

      els.heroAuthPrompt.innerHTML = `Signed in as <strong>${escapeHtml(user.name)}</strong> (${escapeHtml(user.role.toUpperCase())}). ${
        isAdmin ? "You can manage events, registrations, and backups in the Admin Console." : "Browse Bengaluru events and manage your digital tickets."
      }`;
      els.heroQuickActions.innerHTML = `
        <button class="btn btn-primary btn-sm" id="heroGoTicketsBtn">View My Tickets</button>
        ${isAdmin ? `<button class="btn btn-outline btn-sm" id="heroGoAdminBtn">Open Admin Console</button>` : ""}
        <button class="btn btn-outline btn-sm" id="heroLogoutBtn">Sign Out</button>
      `;
      document.getElementById("heroGoTicketsBtn").addEventListener("click", () => switchView("tickets"));
      const goAdmin = document.getElementById("heroGoAdminBtn");
      if (goAdmin) goAdmin.addEventListener("click", () => switchView("admin"));
      document.getElementById("heroLogoutBtn").addEventListener("click", logout);
    } else {
      els.navAuthArea.innerHTML = `
        <button class="btn btn-primary btn-sm" id="openAuthBtn">Sign In / Register</button>
      `;
      document.getElementById("openAuthBtn").addEventListener("click", () => {
        switchAuthMode("login");
        openModal("authModal");
      });

      els.heroAuthPrompt.innerHTML = `Sign in as a <strong>User</strong> to register &amp; manage tickets, or as an <strong>Admin</strong> to publish &amp; manage events.`;
      els.heroQuickActions.innerHTML = `
        <button class="btn btn-primary btn-sm" id="heroLoginBtn">Sign In / Register</button>
        <button class="btn btn-outline btn-sm" id="quickDemoUserBtn">Demo User</button>
        <button class="btn btn-outline btn-sm" id="quickDemoAdminBtn">Demo Admin</button>
      `;
      document.getElementById("heroLoginBtn").addEventListener("click", () => {
        switchAuthMode("login");
        openModal("authModal");
      });
      document.getElementById("quickDemoUserBtn").addEventListener("click", () => loginAsDemo("user"));
      document.getElementById("quickDemoAdminBtn").addEventListener("click", () => loginAsDemo("admin"));
    }

    const activeUserBookings = user
      ? state.bookings.filter((b) => b.userId === user.id && b.status === "Confirmed").length
      : 0;
    els.ticketsCountBadge.textContent = String(activeUserBookings);
  }

  // ==================== EVENT SEARCH & BROWSING (FR2) ====================
  function getFilteredEvents() {
    const q = searchQuery.trim().toLowerCase();
    const list = state.events.filter((ev) => {
      const catOk = selectedCategory === "All" || ev.category === selectedCategory;
      if (!catOk) return false;
      if (!q) return true;
      const haystack = `${ev.title} ${ev.category} ${ev.venue} ${ev.organizer} ${ev.description}`.toLowerCase();
      return haystack.includes(q);
    });

    list.sort((a, b) => {
      if (sortMode === "price-asc") return a.price - b.price;
      if (sortMode === "price-desc") return b.price - a.price;
      if (sortMode === "seats-desc") return b.seatsLeft - a.seatsLeft;
      return a.date.localeCompare(b.date);
    });

    return list;
  }

  function renderEventsGrid() {
    const totalSeats = state.events.reduce((sum, ev) => sum + Math.max(0, ev.seatsLeft), 0);
    els.statTotalEvents.textContent = String(state.events.length);
    els.statTotalSeats.textContent = String(totalSeats);

    const filtered = getFilteredEvents();
    els.resultsCountText.textContent = `Showing ${filtered.length} of ${state.events.length} upcoming events`;
    els.clearFiltersBtn.classList.toggle("hidden", selectedCategory === "All" && !searchQuery.trim());

    if (filtered.length === 0) {
      els.eventsGrid.innerHTML = `
        <div class="empty-card" style="grid-column: 1 / -1;">
          <div class="empty-icon">🔍</div>
          <h3>No matching events found</h3>
          <p>Try adjusting your search keywords or selecting another category.</p>
          <button class="btn btn-outline" id="emptyResetBtn">Clear Filters</button>
        </div>
      `;
      document.getElementById("emptyResetBtn").addEventListener("click", resetFilters);
      return;
    }

    els.eventsGrid.innerHTML = filtered
      .map((ev) => {
        const booked = Math.max(0, ev.capacity - ev.seatsLeft);
        const fillPct = ev.capacity > 0 ? Math.min(100, Math.round((booked / ev.capacity) * 100)) : 100;
        const soldOut = ev.seatsLeft <= 0;
        const fallbackImg = buildEventArtworkDataUri(ev.category, ev.id || ev.title);
        const imgSrc = getEventImageSrc(ev);

        return `
          <article class="event-card">
            <div class="event-banner ${categoryBannerClass(ev.category)}">
              <img class="event-banner-img" src="${escapeHtml(imgSrc)}" data-fallback-src="${escapeHtml(fallbackImg)}" alt="${escapeHtml(ev.title)}" loading="lazy" />
              <div class="banner-top">
                <span class="banner-cat">${escapeHtml(ev.category)}</span>
                <span class="banner-price">${escapeHtml(formatCurrency(ev.price))}</span>
              </div>
              <div class="banner-date">${escapeHtml(formatDateDisplay(ev.date, ev.time))}</div>
            </div>
            <div class="event-body">
              <h3 class="event-title">${escapeHtml(ev.title)}</h3>
              <p class="event-venue">📍 ${escapeHtml(ev.venue)}</p>
              <p class="event-desc">${escapeHtml(ev.description)}</p>

              <div class="seat-meter">
                <div class="seat-meter-labels">
                  <span>${soldOut ? "Sold Out" : `${ev.seatsLeft} seats left`}</span>
                  <span>${booked}/${ev.capacity} booked</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${ev.seatsLeft <= 15 ? "low" : ""}" style="width: ${fillPct}%"></div>
                </div>
              </div>

              <div class="event-card-footer">
                <button class="btn btn-primary btn-full" data-open-event="${escapeHtml(ev.id)}" ${soldOut ? "disabled" : ""}>
                  ${soldOut ? "Sold Out" : "Select & Register"}
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    els.eventsGrid.querySelectorAll(".event-banner-img").forEach((img) => {
      img.addEventListener("error", () => {
        const fallback = img.getAttribute("data-fallback-src");
        if (fallback && img.src !== fallback) {
          img.src = fallback;
        }
      });
    });

    els.eventsGrid.querySelectorAll("[data-open-event]").forEach((btn) => {
      btn.addEventListener("click", () => openEventDetailModal(btn.getAttribute("data-open-event")));
    });
  }

  function resetFilters() {
    selectedCategory = "All";
    searchQuery = "";
    sortMode = "date-asc";
    els.eventSearchInput.value = "";
    els.eventSortSelect.value = "date-asc";
    els.categoryChips.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("active", c.getAttribute("data-category") === "All");
    });
    renderEventsGrid();
  }

  els.eventSearchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderEventsGrid();
  });

  els.eventSortSelect.addEventListener("change", (e) => {
    sortMode = e.target.value;
    renderEventsGrid();
  });

  els.categoryChips.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      selectedCategory = chip.getAttribute("data-category");
      els.categoryChips.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      renderEventsGrid();
    });
  });

  els.clearFiltersBtn.addEventListener("click", resetFilters);

  // ==================== EVENT SELECTION & REGISTRATION (FR3) ====================
  function openEventDetailModal(eventId) {
    const ev = state.events.find((item) => item.id === eventId);
    if (!ev) return;

    selectedEventId = ev.id;
    const fallbackImg = buildEventArtworkDataUri(ev.category, ev.id || ev.title);
    els.detailCategoryBadge.textContent = ev.category;
    els.detailBanner.className = `detail-banner ${categoryBannerClass(ev.category)}`;
    els.detailBannerImg.onerror = () => {
      if (els.detailBannerImg.src !== fallbackImg) {
        els.detailBannerImg.src = fallbackImg;
      }
    };
    els.detailBannerImg.src = getEventImageSrc(ev);
    els.detailBannerImg.alt = ev.title;
    els.detailBannerText.textContent = `${ev.category} • ${formatDateDisplay(ev.date, ev.time)}`;
    els.detailEventTitle.textContent = ev.title;
    els.detailOrganizer.textContent = `Hosted by ${ev.organizer}`;
    els.detailDescription.textContent = ev.description;
    els.detailDateTime.textContent = formatDateDisplay(ev.date, ev.time);
    els.detailVenue.textContent = ev.venue;
    els.detailPrice.textContent = formatCurrency(ev.price);
    els.detailSeats.textContent = `${ev.seatsLeft} / ${ev.capacity} available`;

    const maxQty = Math.min(5, Math.max(0, ev.seatsLeft));
    els.ticketQtySelect.innerHTML = "";
    for (let i = 1; i <= Math.max(1, maxQty); i++) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `${i} Ticket${i > 1 ? "s" : ""}`;
      els.ticketQtySelect.appendChild(opt);
    }

    els.ticketQtySelect.disabled = ev.seatsLeft <= 0;
    els.proceedToPaymentBtn.disabled = ev.seatsLeft <= 0;
    updateRegistrationTotal();
    openModal("eventDetailModal");
  }

  function updateRegistrationTotal() {
    const ev = state.events.find((item) => item.id === selectedEventId);
    if (!ev) return;
    const qty = Number(els.ticketQtySelect.value) || 1;
    const total = ev.price * qty;
    els.regTotalAmount.textContent = formatCurrency(total);
    els.proceedToPaymentBtn.textContent =
      total === 0 ? "Confirm Free Registration & Generate Ticket" : "Proceed to Google Pay Checkout";
  }

  els.ticketQtySelect.addEventListener("change", updateRegistrationTotal);

  els.proceedToPaymentBtn.addEventListener("click", () => {
    const user = getCurrentUser();
    if (!user) {
      closeModal("eventDetailModal");
      switchAuthMode("login");
      openModal("authModal");
      showToast("Please sign in first to register for an event (FR1).", "info");
      return;
    }

    const ev = state.events.find((item) => item.id === selectedEventId);
    if (!ev) return;

    const qty = Number(els.ticketQtySelect.value) || 1;
    if (qty > ev.seatsLeft) {
      showToast("Not enough seats remaining for this quantity.", "error");
      return;
    }

    pendingCheckout = {
      eventId: ev.id,
      quantity: qty,
      total: ev.price * qty
    };

    closeModal("eventDetailModal");

    // If free event, complete immediately without Google Pay charge
    if (pendingCheckout.total === 0) {
      finalizeBooking("Google Pay Zero-Fee Pass");
      return;
    }

    // Open Google Pay Actor Checkout Modal (FR4)
    els.gpEventName.textContent = ev.title;
    els.gpQtyText.textContent = `${qty} Ticket${qty > 1 ? "s" : ""} × ${formatCurrency(ev.price)}`;
    els.gpTotalAmount.textContent = formatRupees(pendingCheckout.total);
    const upiHandle = user.email.split("@")[0].replace(/[^a-z0-9._-]/gi, "") || "user";
    els.gpUpiId.value = `${upiHandle}@okaxis`;
    els.gpProcessingBox.classList.add("hidden");
    els.gpConfirmPayBtn.disabled = false;
    openModal("gpayModal");
  });

  // ==================== GOOGLE PAY PAYMENT & TICKET GENERATOR (FR4) ====================
  els.gpayCheckoutForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!pendingCheckout) return;

    els.gpProcessingBox.classList.remove("hidden");
    els.gpConfirmPayBtn.disabled = true;

    setTimeout(() => {
      const method = els.gpMethod.value;
      closeModal("gpayModal");
      els.gpProcessingBox.classList.add("hidden");
      els.gpConfirmPayBtn.disabled = false;
      finalizeBooking(method);
    }, 850);
  });

  async function finalizeBooking(paymentMethod) {
    const user = getCurrentUser();
    const ev = state.events.find((item) => item.id === pendingCheckout?.eventId);
    if (!user || !ev) return;

    const qty = pendingCheckout.quantity;

    if (backendMode) {
      try {
        const res = await apiRequest("/api/bookings", {
          method: "POST",
          body: JSON.stringify({ eventId: ev.id, quantity: qty, paymentMethod })
        });
        pendingCheckout = null;
        await syncFromBackend();
        renderAll();
        openDigitalTicketModal(res.booking.ticketId);
        showToast("Payment verified via Google Pay! Digital ticket generated.", "success");
      } catch (err) {
        pendingCheckout = null;
        showToast(err.message || "Booking failed.", "error");
      }
      return;
    }

    if (qty > ev.seatsLeft) {
      showToast("Seats became unavailable. Payment was not charged.", "error");
      pendingCheckout = null;
      return;
    }

    ev.seatsLeft -= qty;

    const booking = {
      ticketId: generateId("TKT"),
      transactionId: generateId("GPAY"),
      refundId: null,
      eventId: ev.id,
      eventTitle: ev.title,
      eventDate: ev.date,
      eventTime: ev.time,
      eventVenue: ev.venue,
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      quantity: qty,
      unitPrice: ev.price,
      totalPaid: pendingCheckout.total,
      paymentMethod,
      status: "Confirmed",
      issuedAt: new Date().toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric"
      }),
      cancelReason: null
    };

    state.bookings.unshift(booking);
    pendingCheckout = null;
    saveState();
    renderAll();
    openDigitalTicketModal(booking.ticketId);
    showToast("Payment verified via Google Pay! Digital ticket generated.", "success");
  }

  function drawTicketQrCode(canvas, seedText) {
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    const cells = 14;
    const cellSize = Math.floor(size / cells);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);

    let seed = 0;
    for (let i = 0; i < seedText.length; i++) {
      seed = (seed * 31 + seedText.charCodeAt(i)) >>> 0;
    }

    ctx.fillStyle = "#0f172a";
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        // Finder corners
        const inTopLeft = r < 4 && c < 4;
        const inTopRight = r < 4 && c >= cells - 4;
        const inBottomLeft = r >= cells - 4 && c < 4;

        let dark = false;
        if (inTopLeft || inTopRight || inBottomLeft) {
          const lr = r >= cells - 4 ? r - (cells - 4) : r;
          const lc = c >= cells - 4 ? c - (cells - 4) : c;
          dark = lr === 0 || lr === 3 || lc === 0 || lc === 3 || (lr >= 1 && lr <= 2 && lc >= 1 && lc <= 2);
        } else {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          dark = (seed & 1) === 1;
        }

        if (dark) {
          ctx.fillRect(c * cellSize, r * cellSize, cellSize - 1, cellSize - 1);
        }
      }
    }
  }

  function openDigitalTicketModal(ticketId) {
    const booking = state.bookings.find((b) => b.ticketId === ticketId);
    if (!booking) return;

    els.tktEventTitle.textContent = booking.eventTitle;
    els.tktVenueDate.textContent = `${formatDateDisplay(booking.eventDate, booking.eventTime)} • ${booking.eventVenue}`;
    els.tktStatusPill.textContent = booking.status === "Confirmed" ? "CONFIRMED" : "REFUNDED";
    els.tktStatusPill.classList.toggle("refunded", booking.status !== "Confirmed");
    els.tktAttendee.textContent = `${booking.userName} (${booking.userEmail})`;
    els.tktQty.textContent = `${booking.quantity} Admit`;
    els.tktId.textContent = booking.ticketId;
    els.tktTxnId.textContent = booking.transactionId;
    els.tktPaid.textContent = formatCurrency(booking.totalPaid);
    els.tktIssuedAt.textContent = booking.issuedAt;

    drawTicketQrCode(els.ticketQrCanvas, `${booking.ticketId}|${booking.transactionId}|${booking.userEmail}`);
    openModal("ticketModal");
  }

  els.printTicketBtn.addEventListener("click", () => {
    window.print();
  });

  // ==================== MY TICKETS & CANCELLATION / REFUND (FR5) ====================
  document.querySelectorAll("[data-ticket-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ticketFilter = btn.getAttribute("data-ticket-filter");
      document.querySelectorAll("[data-ticket-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderTicketsView();
    });
  });

  function renderTicketsView() {
    const user = getCurrentUser();
    if (!user) {
      els.ticketsContainer.innerHTML = `
        <div class="empty-card">
          <div class="empty-icon">🎟️</div>
          <h3>Sign In to View Your Tickets</h3>
          <p>Log in to inspect your confirmed digital passes, Google Pay receipts, or request cancellations &amp; refunds.</p>
          <div class="empty-actions">
            <button class="btn btn-primary" id="ticketsLoginBtn">Sign In / Register</button>
            <button class="btn btn-outline" id="ticketsDemoBtn">Use Demo User</button>
          </div>
        </div>
      `;
      document.getElementById("ticketsLoginBtn").addEventListener("click", () => {
        switchAuthMode("login");
        openModal("authModal");
      });
      document.getElementById("ticketsDemoBtn").addEventListener("click", () => loginAsDemo("user"));
      return;
    }

    const userBookings = state.bookings.filter((b) => {
      if (b.userId !== user.id) return false;
      if (ticketFilter === "all") return true;
      return b.status === ticketFilter;
    });

    if (userBookings.length === 0) {
      els.ticketsContainer.innerHTML = `
        <div class="empty-card">
          <div class="empty-icon">📅</div>
          <h3>No registrations in this view</h3>
          <p>Explore upcoming events and book your pass with instant Google Pay digital ticket generation.</p>
          <button class="btn btn-primary" id="ticketsExploreBtn">Browse Upcoming Events</button>
        </div>
      `;
      document.getElementById("ticketsExploreBtn").addEventListener("click", () => switchView("explore"));
      return;
    }

    els.ticketsContainer.innerHTML = `
      <div class="tickets-list">
        ${userBookings
          .map((b) => {
            const isConfirmed = b.status === "Confirmed";
            return `
              <div class="ticket-row-card">
                <div class="ticket-row-info">
                  <h3>${escapeHtml(b.eventTitle)}</h3>
                  <div class="ticket-row-meta">
                    <span>🎫 <strong>${escapeHtml(b.ticketId)}</strong></span>
                    <span>📅 ${escapeHtml(formatDateDisplay(b.eventDate, b.eventTime))}</span>
                    <span>📍 ${escapeHtml(b.eventVenue)}</span>
                    <span>💳 ${escapeHtml(b.transactionId)} (${formatCurrency(b.totalPaid)})</span>
                    ${b.refundId ? `<span>↩️ Refund: <strong>${escapeHtml(b.refundId)}</strong></span>` : ""}
                  </div>
                </div>
                <div class="ticket-row-actions">
                  <span class="status-badge ${isConfirmed ? "confirmed" : "refunded"}">
                    ${escapeHtml(b.status)}
                  </span>
                  <button class="btn btn-outline btn-sm" data-view-ticket="${escapeHtml(b.ticketId)}">
                    View Digital Ticket
                  </button>
                  ${
                    isConfirmed
                      ? `<button class="btn btn-danger-outline btn-sm" data-cancel-ticket="${escapeHtml(b.ticketId)}">Cancel &amp; Refund</button>`
                      : ""
                  }
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    els.ticketsContainer.querySelectorAll("[data-view-ticket]").forEach((btn) => {
      btn.addEventListener("click", () => openDigitalTicketModal(btn.getAttribute("data-view-ticket")));
    });

    els.ticketsContainer.querySelectorAll("[data-cancel-ticket]").forEach((btn) => {
      btn.addEventListener("click", () => openCancelModal(btn.getAttribute("data-cancel-ticket")));
    });
  }

  function openCancelModal(ticketId) {
    const booking = state.bookings.find((b) => b.ticketId === ticketId);
    if (!booking || booking.status !== "Confirmed") return;

    els.cancelTicketId.value = booking.ticketId;
    els.cancelEventName.textContent = booking.eventTitle;
    els.cancelRefundAmount.textContent = booking.totalPaid === 0 ? "₹0 (Free Pass)" : formatRupees(booking.totalPaid);
    openModal("cancelModal");
  }

  els.cancelBookingForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ticketId = els.cancelTicketId.value;
    const booking = state.bookings.find((b) => b.ticketId === ticketId);
    if (!booking || booking.status !== "Confirmed") return;

    if (backendMode) {
      try {
        const res = await apiRequest(`/api/bookings/${encodeURIComponent(ticketId)}/cancel`, {
          method: "POST",
          body: JSON.stringify({ reason: els.cancelReason.value })
        });
        await syncFromBackend();
        closeModal("cancelModal");
        renderAll();
        showToast(
          `Registration ${res.booking.ticketId} cancelled. Google Pay refund ${res.booking.refundId} initiated.`,
          "info"
        );
      } catch (err) {
        showToast(err.message || "Cancellation failed.", "error");
      }
      return;
    }

    booking.status = "Refunded";
    booking.refundId = generateId("RFD");
    booking.cancelReason = els.cancelReason.value;

    const ev = state.events.find((item) => item.id === booking.eventId);
    if (ev) {
      ev.seatsLeft = Math.min(ev.capacity, ev.seatsLeft + booking.quantity);
    }

    saveState();
    closeModal("cancelModal");
    renderAll();
    showToast(`Registration ${booking.ticketId} cancelled. Google Pay refund ${booking.refundId} initiated.`, "info");
  });

  // ==================== ADMIN MANAGEMENT & UPLOAD EVENTS (FR6, FR7, NFR7) ====================
  els.adminGateLoginBtn.addEventListener("click", () => {
    switchAuthMode("login");
    openModal("authModal");
  });

  els.adminGateDemoBtn.addEventListener("click", () => loginAsDemo("admin"));

  document.querySelectorAll("[data-admin-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-admin-tab");
      document.querySelectorAll("[data-admin-tab]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      document.querySelectorAll(".admin-tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `adminTab-${target}`);
      });
    });
  });

  function openEventFormForCreate() {
    els.adminEventForm.reset();
    els.editEventId.value = "";
    els.eventFormTitle.textContent = "Upload Upcoming Event";
    els.saveEventSubmitBtn.textContent = "Publish Event";
    els.evDate.value = new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0];
    els.evTime.value = "10:00";
    els.addEventPanel.classList.remove("hidden");
  }

  function openEventFormForEdit(eventId) {
    const ev = state.events.find((item) => item.id === eventId);
    if (!ev) return;
    els.editEventId.value = ev.id;
    els.eventFormTitle.textContent = `Edit Event: ${ev.title}`;
    els.saveEventSubmitBtn.textContent = "Save Changes";
    els.evTitle.value = ev.title;
    els.evCategory.value = ev.category;
    els.evDate.value = ev.date;
    els.evTime.value = ev.time;
    els.evVenue.value = ev.venue;
    els.evOrganizer.value = ev.organizer;
    els.evPrice.value = String(ev.price);
    els.evCapacity.value = String(ev.capacity);
    els.evImageUrl.value = ev.imageUrl || "";
    els.evDescription.value = ev.description;
    els.addEventPanel.classList.remove("hidden");
    els.addEventPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  els.toggleAddEventBtn.addEventListener("click", () => {
    if (els.addEventPanel.classList.contains("hidden")) {
      openEventFormForCreate();
    } else {
      els.addEventPanel.classList.add("hidden");
    }
  });

  els.closeAddEventBtn.addEventListener("click", () => els.addEventPanel.classList.add("hidden"));
  els.cancelEventFormBtn.addEventListener("click", () => els.addEventPanel.classList.add("hidden"));

  els.adminEventForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = getCurrentUser();
    if (!user || user.role !== "admin") return;

    const editId = els.editEventId.value;
    const capacity = Math.max(1, parseInt(els.evCapacity.value, 10) || 1);
    const price = Math.max(0, Number(els.evPrice.value) || 0);
    const eventPayload = {
      title: els.evTitle.value.trim(),
      category: els.evCategory.value,
      date: els.evDate.value,
      time: els.evTime.value,
      venue: els.evVenue.value.trim(),
      organizer: els.evOrganizer.value.trim(),
      price,
      capacity,
      imageUrl: els.evImageUrl.value.trim(),
      description: els.evDescription.value.trim()
    };

    if (backendMode) {
      try {
        if (editId) {
          await apiRequest(`/api/events/${encodeURIComponent(editId)}`, {
            method: "PUT",
            body: JSON.stringify(eventPayload)
          });
          showToast("Event updated successfully.", "success");
        } else {
          const res = await apiRequest("/api/events", {
            method: "POST",
            body: JSON.stringify(eventPayload)
          });
          showToast(`Upcoming event "${res.event.title}" published!`, "success");
        }
        await syncFromBackend();
        els.addEventPanel.classList.add("hidden");
        els.adminEventForm.reset();
        renderAll();
      } catch (err) {
        showToast(err.message || "Failed to save event.", "error");
      }
      return;
    }

    if (editId) {
      const ev = state.events.find((item) => item.id === editId);
      if (ev) {
        const booked = Math.max(0, ev.capacity - ev.seatsLeft);
        ev.title = eventPayload.title;
        ev.category = eventPayload.category;
        ev.date = eventPayload.date;
        ev.time = eventPayload.time;
        ev.venue = eventPayload.venue;
        ev.organizer = eventPayload.organizer;
        ev.price = price;
        ev.capacity = Math.max(capacity, booked);
        ev.seatsLeft = Math.max(0, ev.capacity - booked);
        ev.imageUrl = eventPayload.imageUrl;
        ev.description = eventPayload.description;
        showToast("Event updated successfully.", "success");
      }
    } else {
      const newEvent = {
        id: generateId("EVT"),
        ...eventPayload,
        seatsLeft: capacity
      };
      state.events.unshift(newEvent);
      showToast(`Upcoming event "${newEvent.title}" published!`, "success");
    }

    saveState();
    els.addEventPanel.classList.add("hidden");
    els.adminEventForm.reset();
    renderAll();
  });

  async function deleteEvent(eventId) {
    const ev = state.events.find((item) => item.id === eventId);
    if (!ev) return;
    if (!confirm(`Delete "${ev.title}" from upcoming events? Existing ticket records will remain in history.`)) {
      return;
    }
    if (backendMode) {
      try {
        await apiRequest(`/api/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
        await syncFromBackend();
        renderAll();
        showToast("Event removed from catalog.", "info");
      } catch (err) {
        showToast(err.message || "Failed to delete event.", "error");
      }
      return;
    }
    state.events = state.events.filter((item) => item.id !== eventId);
    saveState();
    renderAll();
    showToast("Event removed from catalog.", "info");
  }

  function renderAdminView() {
    const user = getCurrentUser();
    const isAdmin = Boolean(user && user.role === "admin");

    els.adminGateNotice.classList.toggle("hidden", isAdmin);
    els.adminDashboardContent.classList.toggle("hidden", !isAdmin);

    if (!isAdmin) return;

    const confirmed = state.bookings.filter((b) => b.status === "Confirmed");
    const refunded = state.bookings.filter((b) => b.status === "Refunded");
    const netRevenue = confirmed.reduce((sum, b) => sum + b.totalPaid, 0);
    const totalRefunded = refunded.reduce((sum, b) => sum + b.totalPaid, 0);

    els.adminKpiGrid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Active Events</div>
        <div class="kpi-value">${state.events.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Confirmed Bookings</div>
        <div class="kpi-value">${confirmed.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Net Google Pay Revenue</div>
        <div class="kpi-value">${formatRupees(netRevenue)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Processed Refunds</div>
        <div class="kpi-value">${refunded.length} (${formatRupees(totalRefunded)})</div>
      </div>
    `;

    els.adminEventsTableBody.innerHTML = state.events
      .map((ev) => {
        const booked = Math.max(0, ev.capacity - ev.seatsLeft);
        return `
          <tr>
            <td><strong>${escapeHtml(ev.title)}</strong><br><small>${escapeHtml(ev.organizer)}</small></td>
            <td>${escapeHtml(ev.category)}</td>
            <td>${escapeHtml(formatDateDisplay(ev.date, ev.time))}<br><small>${escapeHtml(ev.venue)}</small></td>
            <td>${escapeHtml(formatCurrency(ev.price))}</td>
            <td>${booked} / ${ev.capacity} booked</td>
            <td>
              <div class="table-actions">
                <button class="btn btn-outline btn-xs" data-edit-event="${escapeHtml(ev.id)}">Edit</button>
                <button class="btn btn-danger-outline btn-xs" data-delete-event="${escapeHtml(ev.id)}">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    els.adminEventsTableBody.querySelectorAll("[data-edit-event]").forEach((btn) => {
      btn.addEventListener("click", () => openEventFormForEdit(btn.getAttribute("data-edit-event")));
    });
    els.adminEventsTableBody.querySelectorAll("[data-delete-event]").forEach((btn) => {
      btn.addEventListener("click", () => deleteEvent(btn.getAttribute("data-delete-event")));
    });

    if (state.bookings.length === 0) {
      els.adminRegistrationsTableBody.innerHTML = `
        <tr><td colspan="6" style="text-align:center; color: var(--text-light);">No registrations recorded yet.</td></tr>
      `;
    } else {
      els.adminRegistrationsTableBody.innerHTML = state.bookings
        .map((b) => {
          const isConfirmed = b.status === "Confirmed";
          return `
            <tr>
              <td><strong>${escapeHtml(b.ticketId)}</strong></td>
              <td>${escapeHtml(b.userName)}<br><small>${escapeHtml(b.userEmail)}</small></td>
              <td>${escapeHtml(b.eventTitle)}</td>
              <td>${b.quantity} • ${formatCurrency(b.totalPaid)}</td>
              <td>
                ${escapeHtml(b.transactionId)}
                ${b.refundId ? `<br><small>Refund: ${escapeHtml(b.refundId)}</small>` : ""}
              </td>
              <td>
                <span class="status-badge ${isConfirmed ? "confirmed" : "refunded"}">
                  ${escapeHtml(b.status)}
                </span>
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }

  // Backup & Recovery (NFR7)
  els.exportBackupBtn.addEventListener("click", async () => {
    let dataToExport = state;
    if (backendMode) {
      try {
        dataToExport = await apiRequest("/api/backup");
      } catch (err) {
        showToast(err.message || "Failed to export backup.", "error");
        return;
      }
    }
    const payload = JSON.stringify(dataToExport, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `eventra-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("System backup JSON downloaded.", "success");
  });

  els.importBackupInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.users) || !Array.isArray(parsed.events) || !Array.isArray(parsed.bookings)) {
          throw new Error("Invalid backup structure");
        }
        if (backendMode) {
          await apiRequest("/api/restore", {
            method: "POST",
            body: JSON.stringify(parsed)
          });
          await syncFromBackend();
        } else {
          state = parsed;
          saveState();
        }
        renderAll();
        showToast("System data recovered from backup file.", "success");
      } catch (err) {
        showToast(err.message || "Invalid backup JSON file. Recovery aborted.", "error");
      } finally {
        els.importBackupInput.value = "";
      }
    };
    reader.readAsText(file);
  });

  els.resetDemoDataBtn.addEventListener("click", async () => {
    if (!confirm("Reset all events, accounts, and ticket transactions back to the default demo dataset?")) {
      return;
    }
    if (backendMode) {
      try {
        await apiRequest("/api/reset", { method: "POST" });
        await syncFromBackend();
        renderAll();
        showToast("Demo dataset restored in SQLite database.", "info");
      } catch (err) {
        showToast(err.message || "Failed to reset demo data.", "error");
      }
      return;
    }
    state = createSeedState();
    // Keep current session signed in as demo admin so admin console remains open
    state.currentUserId = "ADM-DEMO1";
    saveState();
    renderAll();
    showToast("Demo dataset restored.", "info");
  });

  // ==================== THEME (LIGHT / DARK MODE) ====================
  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    els.themeToggleIcon.textContent = isDark ? "☀️" : "🌙";
    els.themeToggleLabel.textContent = isDark ? "Light" : "Dark";
    els.themeToggleBtn.setAttribute("aria-pressed", String(isDark));
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {
      saved = null;
    }
    if (saved === "dark" || saved === "light") {
      applyTheme(saved);
      return;
    }
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(prefersDark ? "dark" : "light");
  }

  els.themeToggleBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore storage errors
    }
  });

  // ==================== MASTER RENDER ====================
  function renderAll() {
    renderAuthUI();
    renderEventsGrid();
    if (activeView === "tickets") renderTicketsView();
    if (activeView === "admin") renderAdminView();
  }

  async function bootstrapApp() {
    initTheme();
    if (window.location.protocol !== "file:") {
      try {
        const health = await apiRequest("/api/health");
        if (health && health.ok) {
          backendMode = true;
          await syncFromBackend();
          if (els.backendStatusText) {
            els.backendStatusText.textContent =
              health.database === "supabase" ? "Node.js + Supabase Postgres" : "Node.js + SQLite Backend";
          }
          renderAll();
          return;
        }
      } catch {
        backendMode = false;
      }
    }
    if (els.backendStatusText) {
      els.backendStatusText.textContent = "Local Browser Storage";
    }
    renderAll();
  }

  bootstrapApp();
})();
