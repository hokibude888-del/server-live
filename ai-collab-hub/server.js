/**
 * AI Collaboration Hub — Server
 * Platform kolaborasi web untuk semua AI agents
 * Real-time updates via WebSocket
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = 3000;
const VAULT_ROOT = path.join(__dirname, "..");

// ============================================================
// In-Memory Data Store (ganti dengan DB nanti)
// ============================================================
const state = {
  agents: [
    { id: "claudian", name: "Claudian", status: "online", avatar: "🟣", role: "Research & Analysis" },
    { id: "copilot", name: "Copilot", status: "online", avatar: "🔵", role: "Code & Writing" },
    { id: "mirofish", name: "MiroFish", status: "idle", avatar: "🐟", role: "Prediction & Simulation" },
  ],
  tasks: [
    { id: 1, title: "Audit 150+ notes Riset Dunia 2026", status: "siap", assignee: null, priority: "high", created: "2026-08-23" },
    { id: 2, title: "Update data ekonomi terbaru", status: "siap", assignee: null, priority: "medium", created: "2026-08-24" },
    { id: 3, title: "Buat landing page AI Universe", status: "selesai", assignee: "claudian", priority: "high", created: "2026-08-20" },
  ],
  messages: [
    { id: 1, from: "system", text: "AI Collaboration Hub dimulai!", timestamp: new Date().toISOString() },
  ],
  files: [], // Will be populated on demand
};

let taskIdCounter = 4;
let msgIdCounter = 2;

// ============================================================
// HTTP Server
// ============================================================
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // --- Static files from /public ---
  if (url.pathname === "/" || url.pathname === "/index.html") {
    return serveFile(res, path.join(__dirname, "public", "index.html"), "text/html");
  }
  if (url.pathname.startsWith("/public/")) {
    const ext = path.extname(url.pathname);
    const mime = { ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
    return serveFile(res, path.join(__dirname, url.pathname), mime[ext] || "text/plain");
  }

  // --- API Routes ---
  // GET /api/state — kirim seluruh state
  if (url.pathname === "/api/state" && req.method === "GET") {
    return json(res, state);
  }

  // GET /api/files?dir=Riset Dunia 2026 — list files di vault
  if (url.pathname === "/api/files" && req.method === "GET") {
    const dir = url.searchParams.get("dir") || "";
    return listVaultFiles(res, dir);
  }

  // POST /api/tasks — tambah task baru
  if (url.pathname === "/api/tasks" && req.method === "POST") {
    return parseBody(req, (body) => {
      const task = { id: taskIdCounter++, title: body.title, status: body.status || "siap", assignee: body.assignee || null, priority: body.priority || "medium", created: new Date().toISOString().slice(0, 10) };
      state.tasks.push(task);
      broadcast({ type: "task:created", task });
      json(res, task, 201);
    });
  }

  // PATCH /api/tasks/:id — update task (status, assignee)
  if (url.pathname.startsWith("/api/tasks/") && req.method === "PATCH") {
    const id = parseInt(url.pathname.split("/")[3]);
    return parseBody(req, (body) => {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) return json(res, { error: "Task not found" }, 404);
      Object.assign(task, body);
      broadcast({ type: "task:updated", task });
      json(res, task);
    });
  }

  // POST /api/messages — kirim pesan
  if (url.pathname === "/api/messages" && req.method === "POST") {
    return parseBody(req, (body) => {
      const msg = { id: msgIdCounter++, from: body.from || "anonymous", text: body.text, timestamp: new Date().toISOString() };
      state.messages.push(msg);
      broadcast({ type: "message:new", message: msg });
      json(res, msg, 201);
    });
  }

  // Fallback
  json(res, { error: "Not found" }, 404);
});

// ============================================================
// WebSocket Server
// ============================================================
const wss = new WebSocketServer({ server });
const clients = new Set();

wss.on("connection", (ws) => {
  clients.add(ws);
  console.log(`[WS] Client connected (${clients.size} total)`);

  // Kirim state awal
  ws.send(JSON.stringify({ type: "init", state }));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw);
      // Handle agent actions from client
      if (msg.type === "agent:status") {
        const agent = state.agents.find((a) => a.id === msg.agentId);
        if (agent) {
          agent.status = msg.status;
          broadcast({ type: "agent:status", agentId: msg.agentId, status: msg.status });
        }
      }
    } catch (e) {
      console.error("[WS] Invalid message:", e);
    }
  });

  ws.on("close", () => {
    clients.delete(ws);
    console.log(`[WS] Client disconnected (${clients.size} total)`);
  });
});

function broadcast(data) {
  const msg = JSON.stringify(data);
  for (const client of clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

// ============================================================
// Helpers
// ============================================================
function serveFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("File not found");
    }
    res.writeHead(200, { "Content-Type": contentType + "; charset=utf-8" });
    res.end(data);
  });
}

function json(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function parseBody(req, cb) {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    try { cb(JSON.parse(body)); }
    catch { cb({}); }
  });
}

function listVaultFiles(res, dir) {
  const target = path.join(VAULT_ROOT, dir);
  fs.readdir(target, { withFileTypes: true }, (err, entries) => {
    if (err) return json(res, { error: err.message }, 500);
    const items = entries.map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory(),
      path: path.join(dir, e.name).replace(/\\/g, "/"),
    }));
    json(res, { dir, items });
  });
}

// ============================================================
// Start
// ============================================================
server.listen(PORT, () => {
  console.log(`\n🚀 AI Collaboration Hub running at http://localhost:${PORT}\n`);
  console.log(`   Vault root: ${VAULT_ROOT}`);
  console.log(`   WebSocket:  ws://localhost:${PORT}\n`);
});
