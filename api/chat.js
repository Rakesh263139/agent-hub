"use strict";

const { generateAI } = require("./_ai");

/*
 * Basic per-IP daily rate limiter.
 *
 * Note: Vercel serverless instances have separate memory.
 * For a globally enforced production limit, use Redis/KV.
 */
const DAILY_LIMIT = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const requests = new Map();

function getIP(req) {
  const forwarded = req.headers["x-forwarded-for"];

  if (forwarded) {
    return String(forwarded).split(",")[0].trim();
  }

  return req.socket?.remoteAddress || "unknown";
}

function checkLimit(ip) {
  const now = Date.now();
  let record = requests.get(ip);

  if (!record || now - record.started >= DAY_MS) {
    record = {
      started: now,
      count: 0
    };
  }

  if (record.count >= DAILY_LIMIT) {
    return false;
  }

  record.count++;
  requests.set(ip, record);

  if (requests.size > 10000) {
    for (const [key, value] of requests.entries()) {
      if (now - value.started >= DAY_MS) {
        requests.delete(key);
      }
    }
  }

  return true;
}

function send(res, status, body) {
  return res.status(status).json(body);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, {
      error: "Method not allowed."
    });
  }

  const ip = getIP(req);

  if (!checkLimit(ip)) {
    return send(res, 429, {
      error: "Daily limit of 60 requests reached. Try again later."
    });
  }

  try {
    const body = req.body || {};
    const systemPrompt = body.systemPrompt;
    const messages = body.messages;

    if (
      typeof systemPrompt !== "string" ||
      !systemPrompt.trim() ||
      systemPrompt.length > 20000
    ) {
      return send(res, 400, {
        error: "A valid systemPrompt is required."
      });
    }

    if (
      !Array.isArray(messages) ||
      messages.length === 0 ||
      messages.length > 22
    ) {
      return send(res, 400, {
        error: "Invalid messages array."
      });
    }

    const allowedRoles = new Set([
      "user",
      "assistant"
    ]);

    const cleanMessages = messages.map(message => {
      if (
        !message ||
        !allowedRoles.has(message.role) ||
        typeof message.content !== "string" ||
        !message.content.trim() ||
        message.content.length > 20000
      ) {
        throw new Error("Invalid message format.");
      }

      return {
        role: message.role,
        content: message.content
      };
    });

    const aiMessages = [
      {
        role: "system",
        content: systemPrompt.trim()
      },
      ...cleanMessages
    ];

    const result = await generateAI(aiMessages, {
      temperature: 0.7,
      maxTokens: 3000,
      timeout: 60000
    });

    return send(res, 200, {
      reply: result.content,
      provider: result.provider
    });

  } catch (error) {
    console.error("Agent Hub chat error:", error.message);

    return send(res, 502, {
      error: "AI services are temporarily unavailable. Please try again."
    });
  }
};
