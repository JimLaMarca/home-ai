import type { ModelSettings } from "../apps/ai/harness/model-client.ts";

/**
 * One setup to measure: a model, the program that runs it, and their settings.
 */
export type BenchConfig = {
  runner: "ollama" | "omlx";
  model: string;
  contextTokens: number;
  think?: ModelSettings["think"];
  /**
   * The most characters one web page or sheet hands the model (production: 24,000)
   */
  maxResultCharacters?: number;
  /**
   * Extra environment variables for the runner
   */
  env?: Record<string, string>;
  /**
   * Extra command line options for the runner
   */
  args?: string[];
};

const GEMMA = "gemma4:26b-a4b-it-qat";
const SMALL_CACHE = { LLAMA_ARG_CACHE_RAM: "2048" }; // in MiB; llama.cpp's default is 8192
const NO_CACHE = { LLAMA_ARG_CACHE_RAM: "0" };
const QUANTIZED = { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" };

/**
 * Every setup the benchmark knows, by the name you pass to `npm run bench`.
 */
export const configs: Record<string, BenchConfig> = {
  baseline: { runner: "ollama", model: GEMMA, contextTokens: 32_768 },
  "gemma-cache2g": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE },
  "gemma-cache0": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: NO_CACHE },
  "gemma-24k": { runner: "ollama", model: GEMMA, contextTokens: 24_576, env: SMALL_CACHE },
  "gemma-q8": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { ...SMALL_CACHE, ...QUANTIZED } },
  "gemma-lean": { runner: "ollama", model: GEMMA, contextTokens: 24_576, env: SMALL_CACHE, maxResultCharacters: 12_000 },
  "gemma-nothink": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE, think: false },
  "gemma-nothink-short": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE, think: false, maxResultCharacters: 12_000 },
  "gemma-pick": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { LLAMA_ARG_CACHE_RAM: "4096" }, think: false, maxResultCharacters: 12_000 },
  "gemma-pick-think": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { LLAMA_ARG_CACHE_RAM: "4096" }, think: true, maxResultCharacters: 12_000 },
  "gpt-oss": { runner: "ollama", model: "gpt-oss:20b", contextTokens: 32_768, env: SMALL_CACHE },
  "gemma-12b": { runner: "ollama", model: "gemma4:12b-it-qat", contextTokens: 32_768, env: SMALL_CACHE },
  "gemma-12b-nothink": { runner: "ollama", model: "gemma4:12b-it-qat", contextTokens: 32_768, env: SMALL_CACHE, think: false },
  "qwen-9b": { runner: "ollama", model: "qwen3.5:9b", contextTokens: 32_768, env: SMALL_CACHE },
  "qwen-9b-nothink": { runner: "ollama", model: "qwen3.5:9b", contextTokens: 32_768, env: SMALL_CACHE, think: false },
  "omlx-gemma": { runner: "omlx", model: "gemma-4-26B-A4B-it-qat-4bit", contextTokens: 32_768 },
};
