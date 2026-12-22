import type { ConfigResult } from "./run.ts";

const GIGABYTE = 1024 ** 3;

/**
 * The numbers that matter for one setup, for the terminal and the report.
 */
export function measure(result: ConfigResult) {
  const { questions, samples } = result;
  const modelCalls = questions.flatMap((question) => question.modelCalls);
  const total = (values: Array<number | undefined>) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const wallSeconds = questions.map((question) => question.wallMs / 1000);
  // Runners only say how long the prompt took, not how much of it they reused, so this is the speed you'd notice.
  const firstTokenSeconds = modelCalls.filter((call) => call.promptMs !== undefined).map((call) => ((call.loadMs ?? 0) + call.promptMs!) / 1000);
  const highest = (values: number[]) => values.reduce((most, value) => Math.max(most, value), 0);
  const swap = samples.map((sample) => sample.swapBytes / GIGABYTE);
  return {
    questions: questions.length,
    clean: questions.filter((question) => !question.error && question.problems.length === 0).length,
    errors: questions.filter((question) => question.error).length,
    medianSeconds: findPercentile(wallSeconds, 0.5),
    p90Seconds: findPercentile(wallSeconds, 0.9),
    totalMinutes: total(wallSeconds) / 60,
    medianFirstToken: findPercentile(firstTokenSeconds, 0.5),
    p90FirstToken: findPercentile(firstTokenSeconds, 0.9),
    promptTokensPerSecond: (total(modelCalls.map((call) => call.inputTokens)) / total(modelCalls.map((call) => call.promptMs))) * 1000,
    outputTokensPerSecond: (total(modelCalls.map((call) => call.outputTokens)) / total(modelCalls.map((call) => call.outputMs))) * 1000,
    peakRunnerGb: highest(samples.map((sample) => sample.runnerBytes ?? 0)) / GIGABYTE,
    peakWiredGb: highest(samples.map((sample) => sample.wiredBytes)) / GIGABYTE,
    swapGrowthGb: swap.length ? highest(swap) - swap[0]! : 0,
    lowestFreePercent: samples.reduce((least, sample) => Math.min(least, sample.freePercent), 100),
    secondsUnderPressure: samples.filter((sample) => sample.pressure > 1).length,
    longestStallSeconds: highest(samples.map((sample) => Math.max(sample.readMs, sample.lateMs))) / 1000,
    trimmed: total(questions.map((question) => question.trimmed)),
  };
}

export function summarize(result: ConfigResult): string {
  const numbers = Object.entries(measure(result)).map(([name, value]) => `${name} ${Number.isInteger(value) ? value : value.toFixed(1)}`);
  return `${result.name}${result.stoppedEarly ? ` (STOPPED EARLY: ${result.stoppedEarly})` : ""}: ${numbers.join(" · ")}`;
}

function findPercentile(values: number[], share: number): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
}
