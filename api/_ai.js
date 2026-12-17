"use strict";

const PROVIDERS = [
  {
    name: "Gemini",
    key: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.0-flash"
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
  }
];

function shouldFallback(status) {
  return status === 0 ||
    status === 401 ||
    status === 403 ||
    status === 429 ||
    (status >= 500 && status <= 599);
}

async function requestProvider(provider, messages, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeout || 60000
  );

  try {
    const response = await fetch(
      `${provider.url}/chat/completions`,
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${provider.apiKey}`
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          temperature: options.temperature ?? 0.7,
          max_tokens: options.maxTokens ?? 3000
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

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;

    if (typeof content !== "string" || !content.trim()) {
      throw new Error("Provider returned an empty response.");
    }

    return content;
  } finally {
    clearTimeout(timeout);
  }
}

async function generateAI(messages, options = {}) {
  const available = PROVIDERS
    .filter(provider => process.env[provider.key])
    .map(provider => ({
      ...provider,
      apiKey: process.env[provider.key]
    }));

  if (!available.length) {
    throw new Error("No server-side AI provider is configured.");
  }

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
