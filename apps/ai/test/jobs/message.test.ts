import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { config } from "../../config.ts";
import { ToolRegistry, type Tool, type ToolResult } from "../../harness/registry.ts";
import { toLocalTool } from "../../harness/define-tool.ts";
import { CalendarReader, type PeopleOptions } from "../../shared/calendar-reader.ts";
import { WeatherReader } from "../../shared/weather-reader.ts";
import { createCalendarTools } from "../../tools/calendar.ts";
import { createFamilyTodoTools } from "../../tools/family-todos.ts";
import { FamilyHub } from "../../tools/shared/family-hub.ts";
import { createWeatherTools } from "../../tools/weather.ts";
import type { Job } from "../../jobs/job.ts";
import type { RememberedPage } from "../../jobs/page-changes.ts";
import { parsePeople } from "../../jobs/people.ts";
import { cleanMessage, removeTitle, writeMessage } from "../../jobs/write-message.ts";
import { buildSampleJob } from "./sample-job.ts";

const now = new Date(2026, 11, 28, 7);
const localTime = (day: number, hours: number) => new Date(2026, 11, day, hours).toISOString();
const replies: Record<string, unknown> = {
  "/api/calendar": {
    status: { ok: true },
    events: [
      {
        title: "Dentist",
        start_ts: localTime(29, 15),
        end_ts: localTime(29, 16),
        all_day: 0,
        location: "12 Main St\nPortland",
      },
      {
        title: "Dentist",
        start_ts: localTime(31, 15),
        end_ts: localTime(31, 16),
        all_day: 0,
        location: "12 Main St\nPortland",
      },
      { title: "Already over", start_ts: localTime(28, 5), end_ts: localTime(28, 6), all_day: 0, location: "" },
      { title: "Yesterday", start_ts: "2026-12-27", end_ts: "2026-12-28", all_day: 1, location: "" },
      { title: "Trip", start_ts: "2026-12-30", end_ts: "2027-01-02", all_day: 1, location: "" },
    ],
  },
  "/api/todos": {
    buckets: {
      now: [
        { title: "Jim: Wash the car", done_at: null },
        { title: "Old", done_at: "2026-12-27" },
      ],
      soon: [],
      later: [{ title: "Paint", done_at: null }],
    },
  },
  "/forecast": {
    daily: {
      time: ["2026-12-28", "2026-12-29", "2026-12-30"],
      weather_code: [73, 3, null],
      temperature_2m_max: [28.4, 30, null],
      temperature_2m_min: [12, 15, null],
      precipitation_probability_max: [80, 5, null],
      rain_sum: [0, 0, null],
      showers_sum: [0, 0, null],
      snowfall_sum: [4.52, 0, null],
      wind_gusts_10m_max: [41, 10, null],
    },
    hourly: { precipitation: Array.from({ length: 72 }, (_, hour) => (hour >= 15 && hour <= 22 ? 0.05 : 0)) },
  },
  "/alerts": {
    features: [
      { properties: { event: "Winter Storm Watch", onset: localTime(29, 19), ends: localTime(30, 13) } },
      { properties: { event: "Winter Storm Watch", onset: localTime(29, 19), ends: localTime(30, 13) } },
    ],
  },
};
let server: http.Server;
let url = "";
let logDir = "";
before(async () => {
  logDir = mkdtempSync(path.join(os.tmpdir(), "home-ai-job-message-"));
  server = http.createServer(async (request, response) => {
    if (request.url === "/api/chat") return response.end(JSON.stringify(await answerAsModel(request)));
    const reply = replies[request.url!.split("?")[0]!];
    response.writeHead(reply ? 200 : 500).end(JSON.stringify(reply ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  rmSync(logDir, { recursive: true, force: true });
});

async function answerAsModel(request: http.IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString()) as {
    messages: { role: string; content: string }[];
    tools: { function: { name: string } }[];
  };
  assert.deepEqual(
    tools.map((tool) => tool.function.name).filter((name) => !/^(read|find)_/.test(name)),
    jobMayReadPages ? ["fetch_page"] : [],
  );
  modelMessages = messages.filter((message) => message.role === "user").map((message) => message.content);
  lastToolResult = messages.findLast((message) => message.role === "tool")?.content ?? "";
  const toolCalls = [
    ...modelTools.splice(0).map((name) => ({ function: { name, arguments: {} } })),
    ...(messages.some((message) => message.role === "tool") ? [] : modelLinks).map((url) => ({
      function: { name: "fetch_page", arguments: { url } },
    })),
  ];
  return {
    message: {
      role: "assistant",
      content: toolCalls.length > 0 ? "" : modelAnswers.shift(),
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    done_reason: "stop",
  };
}

/**
 * What the pretend model does: look things up with these tools, then answer with each of these in turn.
 */
let modelTools: string[] = [];
let modelLinks: string[] = [];
let jobMayReadPages = false;
/**
 * The pages the last text read, for the next one
 */
let earlierPages: Record<string, RememberedPage> = {};
let lastToolResult = "";
let modelAnswers: string[] = [];
let modelMessages: string[] = [];

/**
 * The tools a job looks things up with, reading from the pretend services.
 */
function createLookups(hubUrl: string, people?: PeopleOptions): Tool[] {
  const weather = new WeatherReader({
    location: "40.71,-74.01",
    forecastUrl: `${hubUrl}/forecast`,
    alertsUrl: `${hubUrl}/alerts`,
  });
  const getNow = () => now;
  return [
    ...createCalendarTools(new CalendarReader(hubUrl, people), { searchDays: 7, getNow }),
    ...createFamilyTodoTools(new FamilyHub(hubUrl)),
    ...createWeatherTools(weather, getNow),
  ].map(toLocalTool);
}

type WriteTestOptions = { hubUrl?: string; extraTools?: Tool[]; people?: PeopleOptions };

/**
 * Has the pretend model write a job's text.
 */
async function writeTestMessage(
  changes: Partial<Job> = {},
  { hubUrl = url, extraTools = [], people }: WriteTestOptions = {},
): Promise<string> {
  const testConfig = { ...config, logDir, model: { ...config.model, api: "ollama" as const, url } };
  const tools = new ToolRegistry().with([...createLookups(hubUrl, people), ...extraTools]);
  const { text, pages } = await writeMessage(buildSampleJob(changes), tools, testConfig, { earlierPages, now });
  earlierPages = pages;
  return text;
}

/**
 * Runs one of a job's lookups.
 */
async function lookUp(toolName: string, hubUrl = url, input = {}): Promise<string> {
  const tools = new ToolRegistry().with(createLookups(hubUrl));
  const { text } = await tools.callTool(toolName, input, AbortSignal.timeout(5000));
  return text.replace("Today is Monday, December 28, 2026.\n", "");
}

test("the lookups leave out what's over and what's done", async () => {
  assert.equal(
    await lookUp("read_calendar"),
    "- Tue and Thu, 3 PM-4 PM: Dentist (at 12 Main St)\n- Wed to Fri, all day: Trip",
  );
  assert.equal(await lookUp("find_calendar_conflicts"), "No conflicts in the next 7 days.");
  assert.equal(await lookUp("read_family_todos"), "- Jim: Wash the car\n- Paint (later)");
  assert.equal(
    await lookUp("read_weather"),
    "Snow today (4.5 in). Highs 28 to 30, lows 12 to 15.\nEach day:\n" +
      "- Mon, Dec 28 (today): Snow, high 28, low 12. 4.5 in of snow, 80% chance, between 2 PM and 10 PM. Gusts up to 41 mph.\n" +
      "- Tue, Dec 29: Cloudy, high 30, low 15. No rain or snow.",
  );
  assert.equal(await lookUp("read_weather_alerts"), "- Winter Storm Watch: Tue 7 PM to Wed 1 PM");
  assert.equal(await lookUp("read_calendar", url, { search: "Trip" }), "- Wed to Fri, all day: Trip");
  assert.equal(await lookUp("read_family_todos", url, { search: "jim" }), "- Jim: Wash the car");
  assert.match(await lookUp("read_family_todos", "http://127.0.0.1:1"), /isn't running/);
});

test("the model gets the instructions, and only tools that read", async () => {
  [modelTools, modelAnswers] = [[], ["Weekly briefing\n**Trash:** Friday"]];
  assert.equal(
    await writeTestMessage({
      instructions: "Tell me about trash day",
      nextTimeOnly: [{ text: "It moved", addedAt: 1 }],
    }),
    "🏠 Weekly briefing\n\nTrash: Friday",
  );
  for (const expected of ["Monday, December 28, 2026", "Tell me about trash day", "- It moved"])
    assert.ok(modelMessages[0]!.includes(expected), expected);
});

test("the model gets a second look when it forgot something", async () => {
  [modelTools, modelAnswers] = [
    ["read_calendar", "read_family_todos"],
    ["Dentist Tue 3 PM. wash the car (Jim)", "Dentist, Trip, wash the car"],
  ];
  assert.match(await writeTestMessage(), /Dentist, Trip, wash the car$/);
  assert.match(modelMessages.at(-1)!, /aren't in the message:\n- Trip\n- Paint\n/);

  [modelTools, modelAnswers] = [["read_calendar"], ["Dentist and Trip", "never asked for"]];
  assert.match(await writeTestMessage(), /Dentist and Trip$/);
});

test("a lookup that fails is called out, whatever the model says", async () => {
  [modelTools, modelAnswers] = [["read_calendar", "read_weather_alerts"], ["A quiet week"]];
  assert.match(
    await writeTestMessage({}, { hubUrl: `${url}/wrong` }),
    /A quiet week\n\n\(Couldn't check: calendar, severe weather alerts\)$/,
  );
});

/**
 * Has the pretend model open these links, for a job with these instructions.
 */
async function writeFromPages(
  instructions: string,
  links: string[],
  answer: string,
  page: ToolResult = { ok: true, text: "Post: https://blog.example.com/new-post" },
) {
  const opened: unknown[] = [];
  const fetchPage: Tool = {
    name: "fetch_page",
    access: "everyone",
    description: "",
    inputSchema: {},
    needsApproval: false,
    linkInput: "url",
    call: async ({ url: link }) => (opened.push(link), page),
  };
  [modelTools, modelLinks, modelAnswers, jobMayReadPages] = [[], links, [answer, answer], true];
  try {
    return { opened, message: await writeTestMessage({ instructions }, { extraTools: [fetchPage] }) };
  } finally {
    [modelLinks, jobMayReadPages] = [[], false];
  }
}

test("a job only opens the addresses in its instructions", async () => {
  const { opened, message } = await writeFromPages(
    "What's new on https://blog.example.com?",
    ["https://blog.example.com/", "https://blog.example.com/?events=dentist", "https://evil.com"],
    "A new post",
  );
  assert.deepEqual(opened, ["https://blog.example.com/"]);
  assert.equal(message, "🏠 Weekly briefing\n\nA new post", "being kept from other pages isn't a problem to report");
});

test("skipping the page gets a second try, and is called out if that's skipped too", async () => {
  const { message } = await writeFromPages("What's new on https://blog.example.com/posts?", [], "Made up");
  assert.match(modelMessages.at(-1)!, /didn't open https:\/\/blog\.example\.com\/posts, so/);
  assert.match(message, /Made up\n\n\(Didn't open: blog\.example\.com\)$/);
  assert.match(
    (await writeFromPages("Is Node.js on example.com?", [], "Yes")).message,
    /\(Didn't open: example\.com\)$/,
  );
  assert.doesNotMatch(
    (await writeFromPages("Ask Dr.Smith about Node.js and/or email kid@example.com", [], "Ok")).message,
    /Didn't open/,
  );
});

test("the next text only gets what's new on a page", async () => {
  earlierPages = {};
  const readBlog = async (posts: string[]) => {
    const page = { ok: true, text: `# Blog\n\n## Page text\n\n${posts.join("\n")}` };
    await writeFromPages("What's new on https://blog.example.com?", ["https://blog.example.com"], "News", page);
    return lastToolResult;
  };
  assert.match(await readBlog(["- Post one"]), /Post one/);
  assert.match(
    await readBlog(["- Post two", "- Post one"]),
    /^# Blog\nNew on this page since the last text, on Monday, December 28\. .*\n\n- Post two$/,
  );
  assert.match(
    await readBlog(["- Post two", "- Post one"]),
    /^# Blog\nNothing new on this page since the last text, on Monday, December 28\./,
  );
});

test("a page that can't be read is called out", async () => {
  const { message } = await writeFromPages("What's new on blog.example.com?", ["https://blog.example.com"], "Nothing", {
    ok: false,
    text: "blocked",
  });
  assert.match(message, /\n\n\(Couldn't check: blog\.example\.com\)$/);
});

test("only links from the instructions or a page it read stay in the text", async () => {
  const answer =
    "New: https://blog.example.com/new-post. Confirm at https://evil.com/?q=dentist, evil.com/rsvp?week= or dentist.evil.com. Ask Dr.Smith and/or kid@mail.example.com at 7.30";
  const { message } = await writeFromPages(
    "What's new on https://blog.example.com?",
    ["https://blog.example.com"],
    answer,
  );
  assert.match(
    message,
    /New: https:\/\/blog\.example\.com\/new-post\. Confirm at \(link removed\), \(link removed\) or \(link removed\)\. Ask Dr\.Smith and\/or kid@mail\.example\.com at 7\.30$/,
  );
});

test("without an answer from the model there's no message", async () => {
  [modelTools, modelAnswers] = [[], [""]];
  await assert.rejects(writeTestMessage());
});

test("the job's name isn't in the text twice", () => {
  assert.equal(removeTitle("Weekly Briefing:\n\nThis week: Dentist", "Weekly briefing"), "This week: Dentist");
  assert.equal(removeTitle("This week: Dentist", "Weekly briefing"), "This week: Dentist");
});

test("Markdown is taken out of the text", () => {
  assert.equal(cleanMessage("## **This week:**\n* Dentist\n\n\n\nBye "), "This week:\n- Dentist\n\nBye");
});

test("phone numbers are read the way people write them, and a wrong one is never shown", () => {
  assert.deepEqual(
    parsePeople("Jim=(207) 555-0123, Dani=+44 20 7946 0958,Kid=kid@example.com").map((person) => person.address),
    ["+12075550123", "+442079460958", "kid@example.com"],
  );
  assert.deepEqual(parsePeople(""), []);
  for (const wrong of ["Jim=867-5309", "2075550123", "Jim="])
    assert.throws(
      () => parsePeople(wrong),
      (error: Error) => !error.message.includes("5309"),
      wrong,
    );
});

test("a calendar that couldn't be checked is called out, even when others could", async () => {
  modelTools = ["read_calendar"];
  modelAnswers = ["A quiet week", "A quiet week"];
  const jim = { username: "jim", isShared: false, isBehind: false, events: [] };
  const people = { readCalendars: async () => [jim, { ...jim, username: "dani", isBehind: true }], username: "jim" };
  assert.match(
    await writeTestMessage({}, { hubUrl: `${url}/wrong`, people }),
    /\(Couldn't check: the family calendar, Dani's calendar\)$/,
  );
});
