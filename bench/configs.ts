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
   * The most characters one web page or sheet hands the model (home-ai's own setting when left out)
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
const SHORT_PAGE_LENGTH = 12_000;
const OLD_PAGE_LENGTH = 24_000; // the reported runs with this also had untidied pages
const SMALL_CACHE = { LLAMA_ARG_CACHE_RAM: "2048" }; // in MiB; llama.cpp's default is 8192
// oMLX keeps part of its cache on disk, which this computer is short on
const OMLX_LIMITS = ["--headless", "--memory-guard", "balanced", "--max-concurrent-requests", "2", "--hot-cache-max-size", "4GB", "--paged-ssd-cache-max-size", "4GB"];
const NO_CACHE = { LLAMA_ARG_CACHE_RAM: "0" };
const QUANTIZED = { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" };

/**
 * Every setup the benchmark knows, by the name you pass to `npm run bench`.
 */
export const configs: Record<string, BenchConfig> = {
  baseline: { runner: "ollama", model: GEMMA, contextTokens: 32_768, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-cache2g": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-cache0": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: NO_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-24k": { runner: "ollama", model: GEMMA, contextTokens: 24_576, env: SMALL_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-q8": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { ...SMALL_CACHE, ...QUANTIZED }, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-lean": { runner: "ollama", model: GEMMA, contextTokens: 24_576, env: SMALL_CACHE, maxResultCharacters: SHORT_PAGE_LENGTH },
  "gemma-nothink": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE, think: false, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-nothink-short": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: SMALL_CACHE, think: false, maxResultCharacters: SHORT_PAGE_LENGTH },
  "gemma-pick": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { LLAMA_ARG_CACHE_RAM: "4096" }, think: false, maxResultCharacters: SHORT_PAGE_LENGTH },
  "gemma-final": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { LLAMA_ARG_CACHE_RAM: "4096" }, think: false },
  "gemma-pick-think": { runner: "ollama", model: GEMMA, contextTokens: 32_768, env: { LLAMA_ARG_CACHE_RAM: "4096" }, think: true, maxResultCharacters: SHORT_PAGE_LENGTH },
  "gpt-oss": { runner: "ollama", model: "gpt-oss:20b", contextTokens: 32_768, env: SMALL_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-12b": { runner: "ollama", model: "gemma4:12b-it-qat", contextTokens: 32_768, env: SMALL_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "gemma-12b-nothink": { runner: "ollama", model: "gemma4:12b-it-qat", contextTokens: 32_768, env: SMALL_CACHE, think: false, maxResultCharacters: OLD_PAGE_LENGTH },
  "qwen-9b": { runner: "ollama", model: "qwen3.5:9b", contextTokens: 32_768, env: SMALL_CACHE, maxResultCharacters: OLD_PAGE_LENGTH },
  "qwen-9b-nothink": { runner: "ollama", model: "qwen3.5:9b", contextTokens: 32_768, env: SMALL_CACHE, think: false, maxResultCharacters: OLD_PAGE_LENGTH },
  "omlx-gemma": { runner: "omlx", model: "gemma-4-26B-A4B-it-qat-4bit", contextTokens: 32_768, think: false, maxResultCharacters: SHORT_PAGE_LENGTH, args: OMLX_LIMITS },
};
