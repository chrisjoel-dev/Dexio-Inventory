// mcp-server.ts
import "dotenv/config";
import express from "express";

const app = express();
const port = Number(process.env.MCP_PORT) || 5050;

app.get("/inventory-mcp", async (req, res) => {
  try {
    const householdId = req.query.householdId as string;
    if (!householdId) return res.status(400).json({ error: "householdId required" });

    const apiUrl = `${process.env.API_BASE || "http://localhost:4000"}/inventory/list?householdId=${encodeURIComponent(householdId)}`;

    const response = await fetch(apiUrl);       // <-- global fetch
    const data: any = await response.json();

    if (!data?.ok) return res.status(500).json({ error: "Failed to fetch inventory" });

    res.json({ ok: true, inventory: data.items });
  } catch (err: any) {
    console.error("MCP inventory error:", err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(port, () => {
  console.log(`✅ MCP Server running on :${port}`);
});
