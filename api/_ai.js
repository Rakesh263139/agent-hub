"use strict";

const PROVIDERS = [
  {
    name: "Gemini",
    key: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-flash-latest"
  },
  {
    name: "Gemini Lite",
    key: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-flash-lite-latest"
  },
  {
    name: "Groq",
    key: "GROQ_API_KEY",
    url: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile"
  },
  {
    name: "Cerebras",
    key: "CEREBRAS_API_KEY",
    url: "https://api.cerebras.ai/v1",
    model: "llama-3.3-70b"
  },
  {
    name: "Mistral",
    key: "MISTRAL_API_KEY",
    url: "https://api.mistral.ai/v1",
    model: "mistral-small-latest"
  },
  {
    name: "OpenRouter",
    key: "OPENROUTER_API_KEY",
    url: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct:free"
  },
  {
    name: "Pollinations",
    key: null,
    url: "https://text.pollinations.ai/openai",
    model: "openai",
    keyless: true
  }
];

function shouldFallback(status) {
  return (
    status === 0 ||
    status === 401 ||
    status === 403 ||
    status === 429 ||
    (status >= 500 && status <= 599)
  );
}

async function requestProvider(provider, messages, options = {}) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    options.timeout || 60000
  );

  try {
    const headers = {
      "Content-Type": "application/json"
    };

    // Pollinations is keyless and must never receive an Authorization header.
    if (!provider.keyless) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const response = await fetch(
      provider.keyless
        ? provider.url
        : `${provider.url}/chat/completions`,
      {
        method: "POST",
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model: provider.model,
          messages,
          temperature: options.temperature ?? 0.7,
          ...(provider.keyless
            ? {}
            : { max_tokens: options.maxTokens ?? 3000 })
        })
      }
    );

    if (!response.ok) {
      const error = new Error(
        `Provider returned HTTP ${response.status}`
      );

      error.status = response.status;
      throw error;
    }

    const responseText = await response.text();

    if (!responseText.trim()) {
      throw new Error("Provider returned an empty response.");
    }

    let content;

    try {
      const data = JSON.parse(responseText);
      content = data?.choices?.[0]?.message?.content;
    } catch {
      // Pollinations may return plain text instead of JSON.
      if (provider.keyless) {
        content = responseText;
      } else {
        throw new Error("Provider returned invalid JSON.");
      }
    }

    // Support both string and array-style message content.
    if (Array.isArray(content)) {
      content = content
        .map(item => {
          if (typeof item === "string") return item;
          return item?.text || "";
        })
        .join("");
    }

    if (typeof content !== "string" || !content.trim()) {
      throw new Error("Provider returned an empty response.");
    }

    return content.trim();

  } finally {
    clearTimeout(timeout);
  }
}

async function generateAI(messages, options = {}) {
  // Paid/key-based providers are tried first.
  // Pollinations is ALWAYS appended last, even with zero API keys.
  const available = PROVIDERS
    .filter(provider => {
      if (provider.keyless) return true;
      return Boolean(process.env[provider.key]);
    })
    .map(provider => ({
      ...provider,
      apiKey: provider.keyless
        ? null
        : process.env[provider.key]
    }));

  const failures = [];

  for (const provider of available) {
    try {
      const content = await requestProvider(
        provider,
        messages,
        options
      );

      return {
        content,
        provider: provider.name
      };

    } catch (error) {
      const status = error.status || 0;

      if (shouldFallback(status)) {
        failures.push({
          provider: provider.name,
          status,
          message: error.message
        });

        continue;
      }

      throw new Error(
        `${provider.name} request failed: ${error.message}`
      );
    }
  }

  const error = new Error(
    "All configured AI providers are currently unavailable."
  );

  error.failures = failures;

  throw error;
}

module.exports = {
  PROVIDERS,
  generateAI,
  requestProvider,
  shouldFallback
};
