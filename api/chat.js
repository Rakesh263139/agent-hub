"use strict";

const MODEL = "gemini-2.0-flash";
const API_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

// Simple per-instance IP rate limiter.
// Serverless instances may have separate counters.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 30;
const ipRequests = new Map();

function getClientIP(req) {
  const forwarded = req.headers["x-forwarded-for"];

  if (forwarded) {
    return String(forwarded).split(",")[0].trim();
  }

  return req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();
  let entry = ipRequests.get(ip);

  if (!entry || now - entry.start > WINDOW_MS) {
    entry = { start: now, count: 0 };
  }

  if (entry.count >= MAX_REQUESTS) {
    return false;
  }

  entry.count++;
  ipRequests.set(ip, entry);

  // Prevent unlimited stale entries in long-running instances.
  if (ipRequests.size > 5000) {
    for (const [key, value] of ipRequests) {
      if (now - value.start > WINDOW_MS) {
        ipRequests.delete(key);
      }
    }
  }

  return true;
}

function send(res, status, data) {
  return res.status(status).json(data);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Method not allowed." });
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return send(res, 503, {
      error: "Free trial is not configured. Add your own API key."
    });
  }

  const ip = getClientIP(req);

  if (!checkRateLimit(ip)) {
    return send(res, 429, {
      error: "Too many requests. Please try again later."
    });
  }

  try {
    const body = req.body || {};
    const messages = body.messages;

    if (!Array.isArray(messages) || messages.length === 0) {
      return send(res, 400, {
        error: "A valid messages array is required."
      });
    }

    if (messages.length > 22) {
      return send(res, 400, {
        error: "Too many messages in one request."
      });
    }

    const allowedRoles = new Set(["system", "user", "assistant"]);

    const cleanMessages = messages.map(message => {
      if (
        !message ||
        !allowedRoles.has(message.role) ||
        typeof message.content !== "string"
      ) {
        throw new Error("Invalid message format.");
      }

      if (message.content.length > 20000) {
        throw new Error("Message is too long.");
      }

      return {
        role: message.role,
        content: message.content
      };
    });

    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: MODEL,
        messages: cleanMessages,
        temperature: 0.7,
        max_tokens: 2048
      }),
      signal: AbortSignal.timeout(45000)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Gemini trial API error:", response.status);

      return send(res, response.status >= 500 ? 502 : response.status, {
        error: data.error?.message || "AI provider request failed."
      });
    }

    const reply = data?.choices?.[0]?.message?.content;

    if (typeof reply !== "string" || !reply.trim()) {
      return send(res, 502, {
        error: "The AI provider returned an empty response."
      });
    }

    return send(res, 200, { reply });

  } catch (error) {
    console.error("Agent Hub API error:", error.message);

    return send(res, 500, {
      error: error.name === "TimeoutError"
        ? "AI request timed out."
        : "Unable to process your request."
    });
  }
};
