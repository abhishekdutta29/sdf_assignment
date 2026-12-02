const handleNodeRequest = require("../server.js");

module.exports = async (req, res) => {
  try {
    const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const rewrittenPath = parsed.searchParams.get("__path");
    if (rewrittenPath !== null) {
      parsed.searchParams.delete("__path");
      const qs = parsed.searchParams.toString();
      req.url = `/api/${rewrittenPath}${qs ? `?${qs}` : ""}`;
    }
    return await handleNodeRequest(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message || "Internal server error." }));
    }
  }
};
