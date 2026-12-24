import { readFileSync } from "node:fs";
import { sheets, type sheets_v4 } from "@googleapis/sheets";
import { JWT } from "google-auth-library";
import { z } from "zod";
import type { ToolSettings } from "../config.ts";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { ToolError } from "../shared/tool-error.ts";

/**
 * Most rows one read returns. A tab can be thousands of rows; use `search` to narrow it down.
 */
const MAX_ROWS = 300;

/**
 * Read-only: even a bug here can't change a sheet.
 */
const READ_ONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";

class SheetError extends ToolError {}

type AllowedSheet = { spreadsheetId: string; about?: string };

/**
 * The sheets the model may read, by nickname, from HOME_AI_SHEETS, like
 * "food planner (dinners and their recipes)=https://docs.google.com/spreadsheets/d/<id>/edit; budget=<id>".
 * The words in brackets tell the model what the sheet is for. Anything not listed here can't be
 * read, even if the service account has access to it.
 *
 * @returns nickname (lowercased) to the sheet's ID and description
 */
export function parseSheetList(setting: string | undefined): Map<string, AllowedSheet> {
  const sheetsByName = new Map<string, AllowedSheet>();
  for (const entry of (setting ?? "").split(";")) {
    const separator = entry.indexOf("=");
    if (separator === -1) continue;
    const label = /^\s*([^(]*?)\s*(?:\((.*)\))?\s*$/.exec(entry.slice(0, separator));
    const name = label?.[1]?.toLowerCase() ?? "";
    const about = label?.[2]?.trim() || undefined;
    const value = entry.slice(separator + 1).trim();
    const spreadsheetId = /\/spreadsheets\/d\/([\w-]+)/.exec(value)?.[1] ?? value; // a full link or just the ID
    if (name && /^[\w-]+$/.test(spreadsheetId)) sheetsByName.set(name, { spreadsheetId, about });
  }
  return sheetsByName;
}

/**
 * Signs in as the service account, read-only.
 *
 * @throws SheetError if the key file is missing or isn't a service account key
 */
function connectToSheets(keyFile: string): sheets_v4.Sheets {
  let key: { client_email?: string; private_key?: string };
  try {
    key = JSON.parse(readFileSync(keyFile, "utf8"));
  } catch {
    throw new SheetError("Google Sheets isn't set up: the service account key file is missing.");
  }
  if (!key.client_email || !key.private_key) throw new SheetError("The Google key file isn't a service account key.");
  const auth = new JWT({ email: key.client_email, key: key.private_key, scopes: [READ_ONLY_SCOPE] });
  return sheets({ version: "v4", auth });
}

/**
 * read_sheet: reads a Google Sheet the user has allowed, read-only. With no tab it lists the
 * tabs; with a tab it returns the rows.
 */
export function createReadSheetTool(
  settings: Pick<ToolSettings, "sheets" | "googleCredentials" | "maxResultCharacters">,
): ToolDefinition {
  const allowedSheets = parseSheetList(settings.sheets);
  const sheetNames = [...allowedSheets.keys()];
  const sheetList = [...allowedSheets]
    .map(([name, sheet]) => `"${name}"${sheet.about ? ` (${sheet.about})` : ""}`)
    .join(", ");
  let client: sheets_v4.Sheets | undefined; // signs in the first time a sheet is read
  return defineTool({
    name: "read_sheet",
    description:
      "Read one of the user's Google Sheets (read-only). " +
      (sheetNames.length
        ? `Sheets you can read: ${sheetList}. Look in them when a question is about what they hold. `
        : "No sheets are set up yet. ") +
      "Call it with just the sheet to see its tabs, then with a tab to read its rows. Use `search` to find " +
      "rows containing some text in a big tab. Cells are shown as-is: a cell can hold a link, a reference " +
      "to something offline (like a book and page number), notes, or nothing, so check what a cell actually " +
      "says before acting on it.",
    access: "admin",
    haiku: "sheets",
    changesThings: false,
    jobLabel: "sheets",
    failure: "Couldn't read the sheet",
    input: {
      sheet: z.string().describe("Which sheet, by its name from the list above"),
      tab: z.string().optional().describe("Which tab to read. Leave out to list the tabs."),
      search: z
        .string()
        .optional()
        .describe("Only return rows containing this text (not case-sensitive). The header row is always included."),
    },
    async run({ sheet, tab, search }) {
      const spreadsheetId = allowedSheets.get(sheet.trim().toLowerCase())?.spreadsheetId;
      if (!spreadsheetId) {
        throw new SheetError(
          `"${sheet}" isn't a sheet you can read. ${sheetNames.length ? `Try: ${sheetNames.join(", ")}.` : ""}`,
        );
      }
      client ??= connectToSheets(settings.googleCredentials);
      try {
        if (!tab) return await listTabs(client, spreadsheetId);
        return formatRows(tab, await readTab(client, spreadsheetId, tab), search, settings.maxResultCharacters);
      } catch (error) {
        throw explainSheetError(error);
      }
    },
  });
}

/**
 * Lists a spreadsheet's tabs.
 */
async function listTabs(client: sheets_v4.Sheets, spreadsheetId: string): Promise<string> {
  const response = await client.spreadsheets.get({
    spreadsheetId,
    fields: "properties.title,sheets.properties.title",
  });
  const tabs = (response.data.sheets ?? []).map((tab) => `- ${tab.properties?.title}`);
  return [`# ${response.data.properties?.title ?? "Spreadsheet"}`, "Tabs:", ...tabs].join("\n");
}

/**
 * Reads a tab's rows, with the link behind any cell that has one.
 */
async function readTab(client: sheets_v4.Sheets, spreadsheetId: string, tab: string): Promise<string[][]> {
  const response = await client.spreadsheets.get({
    spreadsheetId,
    ranges: [`'${tab.replace(/'/g, "''")}'`], // quoted so tab names with spaces work
    fields: "sheets.data.rowData.values(formattedValue,hyperlink,textFormatRuns.format.link.uri)",
  });
  const rowData = response.data.sheets?.[0]?.data?.[0]?.rowData ?? [];
  return rowData.map((row) => (row.values ?? []).map(formatCell));
}

/**
 * Turns one cell into text. When a cell links somewhere other than what it says (like a cell
 * reading "Recipe" that links to a web page), the link is added in brackets.
 */
function formatCell(cell: sheets_v4.Schema$CellData): string {
  const text = (cell.formattedValue ?? "").trim();
  const link =
    cell.hyperlink ?? cell.textFormatRuns?.find((run) => run.format?.link?.uri)?.format?.link?.uri ?? undefined;
  return link && link !== text ? `${text} [link: ${link}]` : text;
}

/**
 * Lays rows out for the model: the row number, then the cells separated by " | ". Empty rows are
 * skipped, and the header row always comes first.
 *
 * @param rows each row's cells as text
 * @param search only keep rows containing this text (plus the header row)
 */
export function formatRows(tab: string, rows: string[][], search?: string, maxCharacters = 24_000): string {
  const searchText = search?.trim().toLowerCase();
  const numbered = rows
    .map((cells, index) => ({ rowNumber: index + 1, cells }))
    .filter(({ cells }) => cells.some(Boolean));
  const [header, ...body] = numbered;
  if (!header) return `The "${tab}" tab is empty.`;

  const matches = searchText
    ? body.filter(({ cells }) => cells.some((cell) => cell.toLowerCase().includes(searchText)))
    : body;
  const shown = matches.slice(0, MAX_ROWS);
  const lines = [`# ${tab}`, `Row ${header.rowNumber} (header): ${header.cells.join(" | ")}`];
  for (const { rowNumber, cells } of shown) lines.push(`Row ${rowNumber}: ${cells.join(" | ")}`);

  if (searchText && matches.length === 0) lines.push(`(No rows contain "${search}".)`);
  if (matches.length > shown.length)
    lines.push(`(…${matches.length - shown.length} more rows. Use search to narrow it down.)`);
  const text = lines.join("\n");
  return text.length > maxCharacters
    ? `${text.slice(0, maxCharacters)}\n(…cut to keep this short. Use search to narrow it down.)`
    : text;
}

/**
 * Puts Google's errors that people can do something about in plain words.
 */
function explainSheetError(error: unknown): unknown {
  const { code, status = code, message = "" } = error as { code?: number; status?: number; message?: string };
  if (status === 403)
    return new SheetError(
      "No access to that sheet. It needs to be shared (as Viewer) with home-ai's Google service account.",
    );
  if (status === 404) return new SheetError("That sheet doesn't exist anymore.");
  if (status === 400 && /Unable to parse range/i.test(message))
    return new SheetError("That tab doesn't exist. Call read_sheet without a tab to see the tab names.");
  return error;
}
