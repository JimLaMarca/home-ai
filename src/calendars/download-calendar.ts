import axios from "axios";
import { globalHttpsAgent } from "request-filtering-agent";

const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20_000;

/**
 * A problem to show the person. It never has the link in it, since the link is a secret.
 */
export class CalendarError extends Error {}

/**
 * Checks a calendar's private link, and tidies it. Apple writes them as webcal://, which is the same as https://.
 *
 * @throws CalendarError if it can't be right
 */
export function cleanCalendarLink(link: string): string {
  const address = link.trim().replace(/^webcal:\/\//i, "https://");
  if (!URL.canParse(address) || new URL(address).protocol !== "https:")
    throw new CalendarError("That isn't a calendar link. It should start with https:// or webcal://.");
  const { hostname, pathname } = new URL(address);
  if (hostname === "calendar.google.com" && !pathname.endsWith(".ics")) {
    throw new CalendarError('That\'s the wrong Google link. Copy the one called "Secret address in iCal format".');
  }
  return address;
}

/**
 * Downloads a calendar. It only goes to the public internet, so a link can't be used to reach things on
 * the home network.
 *
 * @throws CalendarError
 */
export async function downloadCalendar(link: string): Promise<string> {
  try {
    const response = await axios.get<string>(link, {
      httpsAgent: globalHttpsAgent,
      proxy: false, // a proxy would skip the address check
      timeout: DOWNLOAD_TIMEOUT_MS,
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      maxRedirects: 3,
      beforeRedirect: ({ protocol }) => {
        if (protocol !== "https:") throw new Error("not https");
      },
      maxContentLength: MAX_DOWNLOAD_BYTES,
      responseType: "text",
      headers: { "user-agent": "home-ai", accept: "text/calendar, */*;q=0.1" },
    });
    return response.data;
  } catch (error) {
    // The original error has the link in it, so it stops here.
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    if (status)
      throw new CalendarError(
        `That link doesn't open a calendar (error ${status}). Copy it again from your calendar's settings.`,
      );
    throw new CalendarError("Couldn't reach that calendar. Check the link, or try again in a minute.");
  }
}
