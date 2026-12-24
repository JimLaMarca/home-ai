const FEEDS_URL = "http://feeds:8080"; // the other container in docker-compose.yml
const SOURCES_PAGE = "/home-ai/sources"; // from guard.py

export type HubOptions = {
  /**
   * the calendar's "secret address in iCal format", or "" for no calendar
   */
  calendarLink: string;
  hasWeather: boolean;
  hasRooms: boolean;
};

/**
 * Builds Family Hub's own settings file. Cameras, laundry and the rest stay off because they aren't
 * in it.
 *
 * @throws if the calendar link can't be right. The message never includes it, since it's a secret.
 */
export function buildHubSettings({ calendarLink, hasWeather, hasRooms }: HubOptions): string {
  if (calendarLink) checkCalendarLink(calendarLink);
  const settings = {
    port: 8138,
    calendars: calendarLink ? [{ id: "family", label: "Family", color: "#5BC9F0", kind: "ics", url: calendarLink }] : [],
    ...(hasWeather ? { weather_base: FEEDS_URL } : {}),
    ...(hasRooms ? { climate_base: FEEDS_URL } : {}),
    // Without a panel, a card has no place on the screen. The page opens when you tap its title.
    panels: [
      ...(hasWeather ? [{ id: "weather", label: "Weather", url: SOURCES_PAGE, vw: 1024, vh: 600 }] : []),
      ...(hasRooms ? [{ id: "climate", label: "House Climate", url: SOURCES_PAGE, vw: 1024, vh: 600 }] : []),
    ],
  };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

function checkCalendarLink(calendarLink: string): void {
  if (!URL.canParse(calendarLink) || new URL(calendarLink).protocol !== "https:") {
    throw new Error("HOME_AI_FAMILY_CALENDAR_LINK isn't a link. It should start with https:// and end with .ics.");
  }
  const { hostname, pathname } = new URL(calendarLink);
  if (hostname === "calendar.google.com" && !pathname.endsWith(".ics")) {
    throw new Error('HOME_AI_FAMILY_CALENDAR_LINK is the wrong Google link. Copy the one called "Secret address in iCal format".');
  }
}

/**
 * Reads a location like "40.7128, -74.0060" and rounds it to about half a mile. That's plenty for
 * weather, and the weather service doesn't learn your exact address.
 *
 * @returns it as "40.71,-74.01", or "" if there's none
 * @throws if it isn't a latitude and a longitude
 */
export function roundLocation(location: string): string {
  if (!location.trim()) return "";
  const parts = location.split(",").map((part) => (part.trim() ? Number(part) : NaN));
  const [latitude, longitude] = parts;
  const isValid = parts.length === 2 && Math.abs(latitude!) <= 90 && Math.abs(longitude!) <= 180;
  if (!isValid) throw new Error('HOME_AI_WEATHER_LOCATION should be a latitude and longitude, like "40.71, -74.01".');
  return `${latitude!.toFixed(2)},${longitude!.toFixed(2)}`;
}
