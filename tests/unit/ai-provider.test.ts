import { describe, expect, it, vi } from "vitest";

import { buildDetectInput } from "@/domain/ai/minimize";
import { ExplicitTestFakeAIProvider } from "@/server/ai/fake-provider";
import { OpenAIProvider, type OpenAIProviderOptions } from "@/server/ai/openai-provider";
import { resolveAIProvider } from "@/server/ai/resolve-provider";

const signal = () => new AbortController().signal;

describe("AI provider resolution", () => {
  const input = buildDetectInput({ raw_text: "Did 3 things", role: null, scope: null, outcome: null, locale: "en" });

  it("defaults to unavailable", async () => {
    const provider = resolveAIProvider({ mode: "unavailable", nodeEnv: "production" });
    expect(provider.kind).toBe("unavailable");
    expect(await provider.detect(input, signal())).toEqual({ status: "error", code: "AI_UNAVAILABLE" });
  });

  it("treats an unknown mode as unavailable", async () => {
    expect(resolveAIProvider({ mode: "magic", nodeEnv: "production" }).kind).toBe("unavailable");
  });

  it("allows the explicit fake only in development or tests", () => {
    expect(resolveAIProvider({ mode: "fake", nodeEnv: "test" }).kind).toBe("fake");
    expect(resolveAIProvider({ mode: "fake", nodeEnv: "development" }).kind).toBe("fake");
    expect(() => resolveAIProvider({ mode: "fake", nodeEnv: "production" })).toThrow("FAKE_AI_NOT_ALLOWED_IN_PRODUCTION");
    expect(() => resolveAIProvider({ mode: "fake", nodeEnv: "staging" })).toThrow("FAKE_AI_NOT_ALLOWED_IN_PRODUCTION");
  });

  it("fails closed when OpenAI configuration is incomplete or unsafe", async () => {
    for (const options of [
      { apiKey: "", model: "gpt-6-luna" },
      { apiKey: "sk-test", model: "" },
      { apiKey: "sk-test", model: "gpt-6-luna", baseUrl: "http://api.example.com/v1" },
      { apiKey: "sk-test", model: "gpt-6-luna", baseUrl: "https://user:pass@api.openai.com/v1" },
      { apiKey: "sk-test", model: "gpt-6-luna", baseUrl: "not a url" },
    ]) {
      const provider = resolveAIProvider({ mode: "openai", nodeEnv: "production", ...options });
      expect(provider.kind).toBe("unavailable");
      expect(await provider.detect(input, signal())).toEqual({ status: "error", code: "AI_CONFIG_INVALID" });
    }
  });

  it("fails closed for an unknown API style or structured-output mode", async () => {
    for (const options of [{ api: "completions" }, { structuredOutput: "text" }]) {
      const provider = resolveAIProvider({
        mode: "openai-compatible", nodeEnv: "production", apiKey: "sk-test", model: "gpt-6-luna",
        baseUrl: "https://compatible.example.test/v1", ...options,
      });
      expect(await provider.detect(input, signal())).toEqual({ status: "error", code: "AI_CONFIG_INVALID" });
    }
  });

  it("selects the same adapter for openai-compatible with the configured endpoint and styles", async () => {
    const fetchMock = async () => new Response(JSON.stringify({
      model: "gpt-6-luna",
      choices: [{ finish_reason: "stop", message: { content: "{\"schema_version\":\"detect.v1\",\"potential\":false,\"suggestion\":null,\"questions\":[]}" } }],
    }), { status: 200 });
    const seen: string[] = [];
    const provider = resolveAIProvider({
      mode: "openai-compatible", nodeEnv: "production", apiKey: "sk-test", model: "gpt-6-luna",
      baseUrl: "https://compatible.example.test/v1/", structuredOutput: "json_object",
      fetch: (async (url: string | URL | Request) => { seen.push(String(url)); return fetchMock(); }) as typeof fetch,
    });
    expect(provider.kind).toBe("openai");
    expect((await provider.detect(input, signal())).status).toBe("ok");
    expect(seen).toEqual(["https://compatible.example.test/v1/chat/completions"]);
  });

  it("builds the OpenAI adapter for https or a localhost stub", () => {
    expect(resolveAIProvider({ mode: "openai", nodeEnv: "production", apiKey: "sk-test", model: "gpt-6-luna" }).kind).toBe("openai");
    expect(resolveAIProvider({ mode: "openai", nodeEnv: "test", apiKey: "sk-test", model: "gpt-6-luna", baseUrl: "http://127.0.0.1:4010/v1" }).kind)
      .toBe("openai");
  });
});

describe("ExplicitTestFakeAIProvider", () => {
  const input = buildDetectInput({ raw_text: "Migrated 3 reports", role: null, scope: null, outcome: null, locale: "en" });

  it("valid scenario asks about outcome for a detect job when outcome is missing", async () => {
    const result = await new ExplicitTestFakeAIProvider("valid").detect(input, signal(), "detect");
    expect(result).toMatchObject({ status: "ok" });
    const output = (result as { output: { questions: unknown[] } }).output;
    expect(output.questions).toHaveLength(1);
  });

  it("valid scenario returns no questions for a refine job even when outcome is missing", async () => {
    const result = await new ExplicitTestFakeAIProvider("valid").detect(input, signal(), "refine");
    const output = (result as { output: { questions: unknown[] } }).output;
    expect(output.questions).toEqual([]);
  });

  it("no_potential scenario returns potential=false with no suggestion", async () => {
    const result = await new ExplicitTestFakeAIProvider("no_potential").detect(input, signal());
    expect(result).toMatchObject({ status: "ok", output: { potential: false, suggestion: null, questions: [] } });
  });

  it("fabricated_text scenario writes a number in cv_bullet that is never in the input", async () => {
    const result = await new ExplicitTestFakeAIProvider("fabricated_text").detect(input, signal());
    const output = (result as { output: { suggestion: { cv_bullet: string } } }).output;
    expect(output.suggestion.cv_bullet).toContain("4173");
    expect(input.raw_text).not.toContain("4173");
  });

  it("with_skills scenario behaves like valid and proposes skill labels", async () => {
    const result = await new ExplicitTestFakeAIProvider("with_skills").detect(input, signal(), "detect");
    const output = (result as { output: { suggestion: { skills: string[] }; questions: unknown[] } }).output;
    expect(output.suggestion.skills).toEqual(["Data pipelines", "Reporting"]);
    expect(output.questions).toHaveLength(1);
  });

  it("many_questions scenario returns 4 questions regardless of kind", async () => {
    const detect = await new ExplicitTestFakeAIProvider("many_questions").detect(input, signal(), "detect");
    expect((detect as { output: { questions: unknown[] } }).output.questions).toHaveLength(4);
    const refine = await new ExplicitTestFakeAIProvider("many_questions").detect(input, signal(), "refine");
    expect((refine as { output: { questions: unknown[] } }).output.questions).toHaveLength(4);
  });
});

describe("OpenAI provider adapters", () => {
  const KEY = "sk-test-WP-SENTINEL-KEY";
  const input = buildDetectInput({ raw_text: "WP-PRIVATE-SENTINEL led 3 reports", role: null, scope: null, outcome: null, locale: "en" });
  const output = { schema_version: "detect.v1", potential: false, suggestion: null, questions: [] };

  function responsesBody(content: unknown[]) {
    return {
      id: "resp_1",
      status: "completed",
      model: "gpt-6-luna",
      output: [
        { type: "reasoning", summary: [] },
        { type: "message", role: "assistant", content },
      ],
      usage: { input_tokens: 120, output_tokens: 40 },
    };
  }

  function chatBody(message: Record<string, unknown>, finishReason = "stop") {
    return {
      id: "chatcmpl_1",
      model: "gpt-6-luna",
      choices: [{ index: 0, finish_reason: finishReason, message: { role: "assistant", ...message } }],
      usage: { prompt_tokens: 90, completion_tokens: 30 },
    };
  }

  function providerWith(response: Response | Error, options: Partial<OpenAIProviderOptions> = {}) {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    const provider = new OpenAIProvider({
      apiKey: KEY,
      model: "gpt-6-luna",
      baseUrl: "https://compatible.example.test/v1",
      fetch: fetchMock,
      ...options,
    });
    return { provider, fetchMock };
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  describe("OpenAI-compatible Chat Completions adapter (default)", () => {
    it("sends a strict json_schema chat request with the key only in the header", async () => {
      const { provider, fetchMock } = providerWith(json(chatBody({ content: JSON.stringify(output) })));

      const result = await provider.detect(input, signal());

      expect(result).toEqual({ status: "ok", output, model: "gpt-6-luna", usage: { inputTokens: 90, outputTokens: 30 } });
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("https://compatible.example.test/v1/chat/completions");
      expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: "gpt-6-luna",
        response_format: { type: "json_schema", json_schema: { name: "detect_v1", strict: true } },
        max_completion_tokens: 4000,
      });
      expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user"]);
      expect(JSON.parse(body.messages[1].content)).toEqual(input);
      expect(body).not.toHaveProperty("store");
      expect(body).not.toHaveProperty("reasoning");
      expect(String(init?.body)).not.toContain(KEY);
    });

    it("uses the refine instructions and keeps the five-key payload for a refine job", async () => {
      const { provider, fetchMock } = providerWith(json(chatBody({ content: JSON.stringify(output) })));

      await provider.detect(input, signal(), "refine");

      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
      expect(body.messages[0].content).toContain("questions must be [].");
      expect(Object.keys(JSON.parse(body.messages[1].content)).sort()).toEqual(["locale", "outcome", "raw_text", "role", "scope"]);
    });

    it("uses the detect instructions by default and when kind is detect", async () => {
      const { provider, fetchMock } = providerWith(json(chatBody({ content: JSON.stringify(output) })));

      await provider.detect(input, signal(), "detect");

      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
      expect(body.messages[0].content).not.toContain("questions must be [].");
    });

    it("sends store=false when the base URL is the official OpenAI API", async () => {
      const { provider, fetchMock } = providerWith(json(chatBody({ content: JSON.stringify(output) })), {
        baseUrl: "https://api.openai.com/v1",
      });
      await provider.detect(input, signal());
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)).store).toBe(false);
    });

    it("uses JSON mode with the schema in the system prompt when json_schema is unsupported", async () => {
      const fenced = "```json\n" + JSON.stringify(output) + "\n```";
      const { provider, fetchMock } = providerWith(json(chatBody({ content: fenced })), { structuredOutput: "json_object" });

      expect(await provider.detect(input, signal())).toMatchObject({ status: "ok", output });
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.messages[0].content).toContain("JSON Schema");
      expect(body.messages[0].content).toContain("\"schema_version\"");
    });

    it("maps chat refusals, filtering, truncation and broken JSON", async () => {
      expect(await providerWith(json(chatBody({ content: null, refusal: "no" }))).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_REFUSED" });
      expect(await providerWith(json(chatBody({ content: "" }, "content_filter"))).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_REFUSED" });
      expect(await providerWith(json(chatBody({ content: "{\"schema" }, "length"))).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
      expect(await providerWith(json(chatBody({ content: "Sure! Here it is: {" }))).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
      expect(await providerWith(json({ choices: [] })).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
    });

    it.each([
      [401, "AI_CONFIG_INVALID"],
      [403, "AI_CONFIG_INVALID"],
      [400, "AI_CONFIG_INVALID"],
      [404, "AI_CONFIG_INVALID"],
      [429, "AI_RATE_LIMITED"],
      [500, "AI_PROVIDER_UNAVAILABLE"],
      [503, "AI_PROVIDER_UNAVAILABLE"],
    ])("maps HTTP %i to %s without the body", async (status, code) => {
      const { provider } = providerWith(json({ error: { message: `leak ${KEY} WP-PRIVATE-SENTINEL` } }, status));
      const result = await provider.detect(input, signal());
      expect(result).toEqual({ status: "error", code });
      expect(JSON.stringify(result)).not.toMatch(/SENTINEL/);
    });

    it("maps network failures and aborts", async () => {
      expect(await providerWith(new TypeError("fetch failed WP-PRIVATE-SENTINEL")).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_PROVIDER_UNAVAILABLE" });
      const timeout = new DOMException("timed out", "TimeoutError");
      expect(await providerWith(timeout).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_PROVIDER_TIMEOUT" });
    });
  });

  describe("OpenAI Responses adapter (api=responses)", () => {
    const responses = { api: "responses" as const };

    it("sends a strict structured-output request with store=false", async () => {
      const { provider, fetchMock } = providerWith(json(responsesBody([{ type: "output_text", text: JSON.stringify(output) }])), responses);

      const result = await provider.detect(input, signal());

      expect(result).toEqual({ status: "ok", output, model: "gpt-6-luna", usage: { inputTokens: 120, outputTokens: 40 } });
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("https://compatible.example.test/v1/responses");
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: "gpt-6-luna",
        store: false,
        reasoning: { effort: "low" },
        text: { format: { type: "json_schema", name: "detect_v1", strict: true } },
      });
      expect(JSON.parse(body.input)).toEqual(input);
    });

    it("maps refusals, incomplete responses and broken JSON", async () => {
      expect(await providerWith(json(responsesBody([{ type: "refusal", refusal: "no" }])), responses).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_REFUSED" });
      expect(await providerWith(json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }), responses)
        .provider.detect(input, signal())).toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
      expect(await providerWith(json(responsesBody([{ type: "output_text", text: "{not json" }])), responses).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
      expect(await providerWith(new Response("<html>", { status: 200 }), responses).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_OUTPUT_INVALID" });
      expect(await providerWith(json({ status: "failed", output: [] }), responses).provider.detect(input, signal()))
        .toEqual({ status: "error", code: "AI_PROVIDER_UNAVAILABLE" });
    });
  });

  describe("OpenAI-compatible import extraction (T15)", () => {
    const importOutput = { schema_version: "import.v1", profile: null, experiences: [], education: [], certifications: [], skills: [], achievements: [] };

    it("sends only the extracted text with the import instructions and strict import_v1 schema", async () => {
      const { provider, fetchMock } = providerWith(json(chatBody({ content: JSON.stringify(importOutput) })));
      const result = await provider.extractImport({ text: "EXP|WP-PRIVATE-IMPORT-SENTINEL|Analis|2019|2022" }, signal());
      expect(result).toMatchObject({ status: "ok", output: importOutput });
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
      expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "import_v1", strict: true } });
      expect(body.max_completion_tokens).toBe(16000);
      expect(body.messages[0].content).toContain("Copy `excerpt` verbatim");
      expect(JSON.parse(body.messages[1].content)).toEqual({ text: "EXP|WP-PRIVATE-IMPORT-SENTINEL|Analis|2019|2022" });
      expect(String(fetchMock.mock.calls[0]![1]?.body)).not.toContain(KEY);
    });

    it("uses the Responses API format when configured and maps provider failures like detect", async () => {
      const responses = providerWith(json(responsesBody([{ type: "output_text", text: JSON.stringify(importOutput) }])), { api: "responses" });
      expect(await responses.provider.extractImport({ text: "x" }, signal())).toMatchObject({ status: "ok" });
      const body = JSON.parse(String(responses.fetchMock.mock.calls[0]![1]?.body));
      expect(body.text.format).toMatchObject({ type: "json_schema", name: "import_v1", strict: true });
      expect(body.store).toBe(false);
      expect(await providerWith(json({}, 429)).provider.extractImport({ text: "x" }, signal())).toEqual({ status: "error", code: "AI_RATE_LIMITED" });
      expect(await providerWith(new Error("down")).provider.extractImport({ text: "x" }, signal())).toEqual({ status: "error", code: "AI_PROVIDER_UNAVAILABLE" });
    });
  });
});
