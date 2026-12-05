const Anthropic = require("@anthropic-ai/sdk");

// Reads ANTHROPIC_API_KEY from the environment.
const client = new Anthropic();

const MODEL = "claude-opus-5-5";

// Sends a prompt to Claude and returns the parsed JSON response.
// `schema` is a JSON Schema; structured outputs guarantee the reply matches
// it, so there is no need to strip ```json fences or retry on bad JSON.
async function generateJSON(prompt, schema) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema },
    },
    // If Claude's safety filter declines a request, the API retries it on a
    // fallback model inside the same call instead of failing.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("The AI declined this request.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("The AI response was cut off before it finished.");
  }

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
  return JSON.parse(text);
}

// Shared schema pieces for schedule blocks.
const blockProperties = {
  title: { type: "string" },
  start_time: { type: "string", description: "HH:MM, 24-hour" },
  end_time: { type: "string", description: "HH:MM, 24-hour" },
  type: { type: "string", enum: ["fixed", "flexible", "break"] },
  tip: { type: "string" },
};

function blocksSchema({ withDone }) {
  const properties = withDone
    ? { ...blockProperties, done: { type: "boolean" } }
    : blockProperties;
  return {
    type: "object",
    properties: {
      blocks: {
        type: "array",
        items: {
          type: "object",
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        },
      },
    },
    required: ["blocks"],
    additionalProperties: false,
  };
}

const scheduleSchema = blocksSchema({ withDone: false });
const adjustedScheduleSchema = blocksSchema({ withDone: true });

const subtasksSchema = {
  type: "object",
  properties: {
    subtasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          notes: { type: "string" },
        },
        required: ["title", "notes"],
        additionalProperties: false,
      },
    },
  },
  required: ["subtasks"],
  additionalProperties: false,
};

module.exports = {
  generateJSON,
  scheduleSchema,
  adjustedScheduleSchema,
  subtasksSchema,
};
