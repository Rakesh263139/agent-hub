"use strict";

const { list, put } = require("@vercel/blob");
const { generateAI } = require("./_ai.js");

const BLOB_PATH = "agents/generated.json";

async function readGeneratedAgents() {
  const result = await list({
    prefix: BLOB_PATH
  });

  const blob = result.blobs?.find(
    item => item.pathname === BLOB_PATH
  );

  if (!blob) {
    return [];
  }

  const response = await fetch(blob.url, {
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error("Could not read generated agents from Blob");
  }

  const data = await response.json();

  if (!Array.isArray(data)) {
    throw new Error("Generated agents data is invalid");
  }

  return data;
}

async function loadBaseAgents(req) {
  const host = req.headers.host;

  if (!host) {
    throw new Error("Missing request host");
  }

  const protocol = req.headers["x-forwarded-proto"] || "https";
  const url = `${protocol}://${host}/agents-base.json`;

  const response = await fetch(url, {
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error("Could not load agents-base.json");
  }

  const agents = await response.json();

  if (!Array.isArray(agents)) {
    throw new Error("Invalid agents-base.json format");
  }

  return agents;
}

function extractJson(text) {
  let cleaned = String(text || "").trim();

  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");

  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error("AI did not return a JSON object");
  }

  return JSON.parse(
    cleaned.slice(firstBrace, lastBrace + 1)
  );
}

function validateAgent(agent) {
  if (!agent || typeof agent !== "object" || Array.isArray(agent)) {
    throw new Error("Invalid agent object");
  }

  const requiredFields = [
    "name",
    "icon",
    "description",
    "systemPrompt",
    "howTo"
  ];

  for (const field of requiredFields) {
    if (
      typeof agent[field] !== "string" ||
      !agent[field].trim()
    ) {
      throw new Error(`Invalid or missing field: ${field}`);
    }
  }

  if (agent.name.trim().length >= 40) {
    throw new Error("Agent name must be shorter than 40 characters");
  }

  const steps = agent.howTo
    .split("\n")
    .map(line => line.trim())
    .filter(line => /^\d+[.)]\s+/.test(line));

  if (steps.length < 5 || steps.length > 8) {
    throw new Error("howTo must contain 5 to 8 numbered steps");
  }

  return {
    name: agent.name.trim(),
    icon: agent.icon.trim(),
    description: agent.description.trim(),
    systemPrompt: agent.systemPrompt.trim(),
    howTo: agent.howTo.trim()
  };
}

function createSlug(name) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "new-agent";
}

async function generateNewAgent(existingNames) {
  const systemPrompt = `
You are an expert AI product designer.

Create exactly ONE genuinely useful, safe, free AI chat agent.

Requirements:
- It must solve a practical problem for ordinary users.
- It must be meaningfully different from all existing agents.
- Do not create agents for illegal, harmful, deceptive, or unsafe activities.
- Do not create agents that require paid APIs, subscriptions, or external services.
- It must work through normal text conversation.
- Give it a short, clear name under 40 characters.
- Write a useful, detailed systemPrompt that defines its role and behavior.
- Write howTo as 5 to 8 numbered steps.
- Return ONLY valid JSON. Do not use Markdown or code fences.

Required JSON structure:
{
  "name": "Agent Name",
  "icon": "🤖",
  "description": "Short description",
  "systemPrompt": "Detailed instructions for the agent",
  "howTo": "1. First step\\n2. Second step\\n3. Third step\\n4. Fourth step\\n5. Fifth step"
}

Existing agent names (do not duplicate or create a close variation):
${JSON.stringify(existingNames)}
`;

  let lastError;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const messages = [
        {
          role: "user",
          content: attempt === 0
            ? "Invent one new useful agent and return the required JSON only."
            : "Your previous response was invalid. Try again. Return one valid JSON object only, following every requirement."
        }
      ];

      const result = await generateAI(
        [
          {
            role: "system",
            content: systemPrompt
          },
          ...messages
        ],
        {
          temperature: 0.8,
          maxTokens: 2500,
          timeout: 60000
        }
      );

      const text = typeof result === "string"
        ? result
        : result?.content;

      const parsed = extractJson(text);
      return validateAgent(parsed);

    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("Could not generate a valid agent");
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const cronSecret = process.env.CRON_SECRET;
  const authorization = req.headers.authorization || "";
  const userAgent = req.headers["user-agent"] || "";

  if (cronSecret) {
    if (authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({
        error: "Unauthorized"
      });
    }
  } else if (!userAgent.toLowerCase().includes("vercel-cron")) {
    return res.status(401).json({
      error: "Unauthorized"
    });
  }

  try {
    const generatedAgents = await readGeneratedAgents();

    const today = new Date().toISOString().slice(0, 10);

    const alreadyCreatedToday = generatedAgents.some(agent => {
      if (!agent.createdAt) {
        return false;
      }

      const createdDate = new Date(agent.createdAt);

      if (Number.isNaN(createdDate.getTime())) {
        return false;
      }

      return createdDate.toISOString().slice(0, 10) === today;
    });

    if (alreadyCreatedToday) {
      return res.status(200).json({
        skipped: true,
        reason: "An agent has already been created today"
      });
    }

    const baseAgents = await loadBaseAgents(req);

    const existingNames = [
      ...baseAgents,
      ...generatedAgents
    ]
      .map(agent => agent.name)
      .filter(Boolean);

    const newAgentData = await generateNewAgent(existingNames);

    const normalizedExistingNames = existingNames.map(name =>
      name.trim().toLowerCase()
    );

    if (
      normalizedExistingNames.includes(
        newAgentData.name.toLowerCase()
      )
    ) {
      throw new Error("Generated agent name already exists");
    }

    const createdAt = new Date().toISOString();
    const dateSlug = createdAt.slice(0, 10);

    const baseSlug = createSlug(newAgentData.name);
    const id = `${baseSlug}-${dateSlug}`;

    const newAgent = {
      id,
      ...newAgentData,
      type: "chat",
      createdAt
    };

    const updatedAgents = [
      ...generatedAgents,
      newAgent
    ];

    await put(
      BLOB_PATH,
      JSON.stringify(updatedAgents, null, 2),
      {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json"
      }
    );

    return res.status(200).json(newAgent);

  } catch (error) {
    console.error("Generate agent error:", error);

    return res.status(500).json({
      error: "Could not generate agent",
      message: error.message
    });
  }
};
