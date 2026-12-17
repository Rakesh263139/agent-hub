"use strict";

const { list } = require("@vercel/blob");
const baseAgents = require("../agents-base.json");

const GENERATED_PATH = "agents/generated.json";

module.exports = async function handler(req, res) {
  let generated = [];
  try {
    const { blobs } = await list({ prefix: GENERATED_PATH });
    const blob = blobs.find((b) => b.pathname === GENERATED_PATH);
    if (blob) {
      const r = await fetch(blob.url + "?t=" + Date.now(), { cache: "no-store" });
      if (r.ok) {
        const data = await r.json();
        if (Array.isArray(data)) generated = data;
      }
    }
  } catch (err) {
    console.error("Agents API blob error:", err);
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
  res.status(200).send(JSON.stringify([...baseAgents, ...generated]));
};
