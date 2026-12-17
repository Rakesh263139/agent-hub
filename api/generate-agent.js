"use strict";

const crypto = require("crypto");
const { generateAI } = require("./_ai");

const OWNER = "Rakesh263139";
const REPO = "agent-hub";
const BRANCH = "main";
const FILE_PATH = "agents.json";
const GITHUB_API = "https://api.github.com";

function send(res, status, body) {
  return res.status(status).json(body);
}

function secureEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length &&
    crypto.timingSafeEqual(left, right);
}

function slugify(value) {
  return String(value)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 55);
}

function parseJSON(content) {
  let value = String(content).trim();

  value = value
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");

  if (start < 0 || end <= start) {
    throw new Error("AI did not return valid JSON.");
  }

  return JSON.parse(value.slice(start, end + 1));
}

function validateAgent(agent) {
  const required = [
    "name",
    "icon",
    "description",
    "systemPrompt",
    "howTo"
  ];

  for (const field of required) {
    if (
      typeof agent[field] !== "string" ||
      !agent[field].trim()
    ) {
      throw new Error(`Invalid agent field: ${field}`);
    }
  }

  if (agent.name.length > 80) {
    throw new Error("Agent name is too long.");
  }

  if (agent.icon.length > 20) {
    throw new Error("Agent icon is too long.");
  }

  if (agent.description.length > 300) {
    throw new Error("Agent description is too long.");
  }

  if (agent.systemPrompt.length > 12000) {
    throw new Error("Agent system prompt is too long.");
  }

  if (agent.howTo.length > 10000) {
    throw new Error("Agent guide is too long.");
  }

  const steps = agent.howTo
    .split(/\r?\n/)
    .filter(line => /^\s*\d+[.)]\s+/.test(line));

  if (steps.length < 5 || steps.length > 8) {
    throw new Error(
      "Agent howTo must contain 5 to 8 numbered steps."
    );
  }

  return {
    name: agent.name.trim(),
    icon: agent.icon.trim(),
    description: agent.description.trim(),
    systemPrompt: agent.systemPrompt.trim(),
    howTo: agent.howTo.trim()
  };
}

async function githubRequest(path, options = {}) {
  const token = process.env.GITHUB_TOKEN;

  if (!token) {
    throw new Error("GITHUB_TOKEN is not configured.");
  }

  const response = await fetch(
    `${GITHUB_API}${path}`,
    {
      ...options,
      headers: {
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        ...options.headers
      }
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      `GitHub API error (${response.status}): ${
        data.message || "Request failed"
      }`
    );
  }

  return data;
}

async function readAgentsFile() {
  const path =
    `/repos/${OWNER}/${REPO}/contents/${FILE_PATH}` +
    `?ref=${encodeURIComponent(BRANCH)}`;

  const file = await githubRequest(path);

  if (!file.content || !file.sha) {
    throw new Error("Could not read agents.json from GitHub.");
  }

  const decoded = Buffer.from(
    file.content.replace(/\n/g, ""),
    "base64"
  ).toString("utf8");

  const agents = JSON.parse(decoded);

  if (!Array.isArray(agents)) {
    throw new Error("GitHub agents.json is not an array.");
  }

  return {
    agents,
    sha: file.sha
  };
}

function buildPrompt(existingAgents, idea, automatic) {
  const names = existingAgents.map(agent => agent.name);

  const task = automatic
    ? "Invent one genuinely useful, practical, original AI chat agent for everyday productivity, business, learning, writing, technology, research or work."
    : `Create one useful AI chat agent based on this administrator idea:\n${idea}`;

  return [
    "You are the Agent Hub agent architect.",
    task,
    "",
    "Existing agent names (never duplicate these):",
    JSON.stringify(names),
    "",
    "Create exactly ONE new agent.",
    "The agent must be useful, specific, practical and different from existing agents.",
    "Do not create an image generation, PDF, or other tool agent.",
    "The agent must be a chat-type assistant with a clear purpose.",
    "",
    "Return ONLY valid JSON. No markdown fences or explanations.",
    "Use exactly this JSON structure:",
    "{",
    '  "name": "Agent name",',
    '  "icon": "one emoji",',
    '  "description": "Short description",',
    '  "systemPrompt": "Detailed instructions for the agent",',
    '  "howTo": "1. First step\\n2. Second step\\n3. Third step\\n4. Fourth step\\n5. Fifth step"',
    "}",
    "",
    "Requirements:",
    "- howTo must have 5 to 8 numbered, practical steps.",
    "- The systemPrompt must clearly define the agent's role and behavior.",
    "- The description must be short and understandable.",
    "- Do not invent external integrations or claim capabilities the app does not have.",
    "- Return plain JSON with all five fields."
  ].join("\n");
}

async function generateNewAgent(existingAgents, idea, automatic) {
  const prompt = buildPrompt(existingAgents, idea, automatic);

  const result = await generateAI([
    {
      role: "system",
      content: "You create high-quality AI agent definitions. Return strict JSON only."
    },
    {
      role: "user",
      content: prompt
    }
  ], {
    temperature: 0.9,
    maxTokens: 1800,
    timeout: 60000
  });

  const parsed = parseJSON(result.content);
  const agent = validateAgent(parsed);

  const duplicate = existingAgents.some(
    existing =>
      existing.name.trim().toLowerCase() ===
      agent.name.toLowerCase()
  );

  if (duplicate) {
    throw new Error(
      "The generated agent name already exists. Please try another idea."
    );
  }

  return agent;
}

function createUniqueId(name, existingAgents) {
  const base = slugify(name);

  if (!base) {
    throw new Error("Could not create an agent ID.");
  }

  const existingIds = new Set(
    existingAgents.map(agent => agent.id)
  );

  let id = base;
  let number = 2;

  while (existingIds.has(id)) {
    id = `${base}-${number++}`;
  }

  return id;
}

async function saveAgentsFile(agents, sha, newAgent) {
  const content = Buffer.from(
    JSON.stringify(agents, null, 2) + "\n",
    "utf8"
  ).toString("base64");

  const path =
    `/repos/${OWNER}/${REPO}/contents/${FILE_PATH}`;

  return githubRequest(path, {
    method: "PUT",
    body: JSON.stringify({
      message: `Add AI agent: ${newAgent.name}`,
      content,
      sha,
      branch: BRANCH
    })
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const automatic = req.method === "GET";

  if (!automatic && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");

    return send(res, 405, {
      error: "Method not allowed."
    });
  }

  if (automatic) {
    const secret = process.env.CRON_SECRET;
    const authorization = req.headers.authorization || "";

    if (
      !secret ||
      !secureEqual(
        authorization,
        `Bearer ${secret}`
      )
    ) {
      return send(res, 401, {
        error: "Unauthorized cron request."
      });
    }
  } else {
    const password = req.body?.password;
    const expected = process.env.ADMIN_PASSWORD;

    if (
      !expected ||
      !secureEqual(password, expected)
    ) {
      return send(res, 401, {
        error: "Invalid administrator password."
      });
    }

    if (
      typeof req.body?.idea !== "string" ||
      !req.body.idea.trim() ||
      req.body.idea.length > 2000
    ) {
      return send(res, 400, {
        error: "Please provide a valid agent idea."
      });
    }
  }

  try {
    if (
      !process.env.GITHUB_TOKEN ||
      !process.env.ADMIN_PASSWORD ||
      !process.env.CRON_SECRET
    ) {
      throw new Error(
        "Missing required GitHub or administrator environment variables."
      );
    }

    // Always read the latest repository version.
    const repository = await readAgentsFile();

    const idea = automatic
      ? ""
      : req.body.idea.trim();

    // Generate one new agent using the shared AI fallback router.
    const generated = await generateNewAgent(
      repository.agents,
      idea,
      automatic
    );

    const newAgent = {
      id: createUniqueId(
        generated.name,
        repository.agents
      ),
      ...generated,
      createdAt: new Date().toISOString(),
      type: "chat"
    };

    const updatedAgents = [
      ...repository.agents,
      newAgent
    ];

    // Commit updated agents.json to GitHub.
    const commit = await saveAgentsFile(
      updatedAgents,
      repository.sha,
      newAgent
    );

    return send(res, 200, {
      success: true,
      message: "Agent successfully created and committed to GitHub.",
      agent: newAgent,
      commit: {
        sha: commit.commit?.sha || null,
        url: commit.commit?.html_url || null
      }
    });

  } catch (error) {
    console.error("Agent generation error:", error.message);

    return send(res, 500, {
      error: error.message || "Agent generation failed."
    });
  }
};
