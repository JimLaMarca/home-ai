// Gives Family Hub its weather and room readings. It runs in its own container (docker-compose.yml),
// and only Family Hub can reach it.

import http from "node:http";
import { buildHumidityFeed, buildRoomsFeed, readRooms } from "./govee.ts";
import { Refresher } from "./refresher.ts";
import { buildWeatherFeed, readWeather } from "./weather.ts";

const WEATHER_EVERY_MS = 5 * 60_000; // Family Hub says it stopped updating once it's 10 minutes old
const ROOMS_EVERY_MS = 5 * 60_000; // Govee allows 10,000 requests a day, and each sensor takes one

const [latitude, longitude] = (process.env.WEATHER_LOCATION ?? "").split(",");
const goveeKey = process.env.GOVEE_KEY ?? "";

const weather = new Refresher("Weather", () => readWeather({ latitude: latitude!, longitude: longitude! }));
const rooms = new Refresher("Govee", () => readRooms(goveeKey));
if (latitude && longitude) weather.start(WEATHER_EVERY_MS);
if (goveeKey) rooms.start(ROOMS_EVERY_MS);

/**
 * Builds the answer for one of the addresses Family Hub asks for.
 *
 * @returns null if there's nothing to show yet, or no such address
 */
function buildReply(path: string | undefined): unknown {
  if (path === "/wx.json") return weather.latest && buildWeatherFeed(weather.latest.data, weather.latest.readAt);
  if (path === "/api/rooms")
    return rooms.latest && buildRoomsFeed(rooms.latest.data, (Date.now() - rooms.latest.readAt) / 1000);
  if (path === "/api/humidity") return rooms.latest && buildHumidityFeed(rooms.latest.data);
  return null;
}

const server = http.createServer((request, response) => {
  let reply: unknown = null;
  try {
    reply = buildReply(request.url);
  } catch (error) {
    console.error((error as Error).message);
  }
  response.writeHead(reply ? 200 : 503, { "content-type": "application/json" });
  response.end(JSON.stringify(reply ?? { error: "Nothing to show yet" }));
});
server.listen(8080);
process.on("SIGTERM", () => process.exit(0));
