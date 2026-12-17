"use strict";

const { list } = require("@vercel/blob");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const host = req.headers.host;

    if (!host) {
      return res.status(400).json({ error: "Missing request host" });
    }

    const protocol = req.headers["x-forwarded-proto"] || "https";
    const baseUrl = `${protocol}://${host}/agents-base.json`;

    const baseResponse = await fetch(baseUrl, {
      cache: "no-store"
    });

    if (!baseResponse.ok) {
      throw new Error("Could not load agents-base.json");
    }

    const baseAgents = await baseResponse.json();

    if (!Array.isArray(baseAgents)) {
      throw new Error("Invalid agents-base.json format");
    }

    let generatedAgents = [];

    try {
      const result = await list({
        prefix: "agents/generated.json"
      });

      const blob = result.blobs?.find(
        item => item.pathname === "agents/generated.json"
      );

      if (blob) {
        const generatedResponse = await fetch(blob.url, {
          cache: "no-store"
        });

        if (generatedResponse.ok) {
          const data = await generatedResponse.json();

          if (Array.isArray(data)) {
            generatedAgents = data;
          }
        }
      }
    } catch (error) {
      console.error("Could not load generated agents:", error.message);
    }

    res.setHeader(
      "Cache-Control",
      "s-maxage=60, stale-while-revalidate=300"
    );

    return res.status(200).json([
      ...baseAgents,
      ...generatedAgents
    ]);

  } catch (error) {
    console.error("Agents API error:", error);

    return res.status(500).json({
      error: "Could not load agents",
      message: error.message
    });
  }
};
