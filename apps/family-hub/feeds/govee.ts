import { randomUUID } from "node:crypto";

const GOVEE_API = "https://openapi.api.govee.com/router/api/v1";
const REPLY_TIMEOUT_MS = 15_000;
const STALE_AFTER_SEC = 30 * 60;
const OUTDOOR_NAMES = ["outside", "outdoor"]; // the names Family Hub leaves off its card

type Capability = { instance: string; state?: { value?: unknown } };
export type GoveeDevice = { sku: string; device: string; deviceName: string; capabilities: Capability[] };
export type RoomReading = { name: string; temperatureF: number | null; humidity: number | null; isOnline: boolean };

/**
 * Sends one request to Govee.
 *
 * @throws without the key in the message, since errors go in the log
 */
async function askGovee(key: string, apiPath: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(GOVEE_API + apiPath, {
    method: body ? "POST" : "GET",
    headers: { "Govee-API-Key": key, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403)
    throw new Error("Govee didn't accept the key in HOME_AI_GOVEE_KEY");
  if (!response.ok) throw new Error(`Govee answered with an error (${response.status})`);
  return (await response.json()) as Record<string, unknown>;
}

/**
 * Picks the devices that measure a room, out of everything in the Govee account (lights, plugs…).
 */
export function findRoomSensors(devices: GoveeDevice[]): GoveeDevice[] {
  return devices.filter((device) =>
    device.capabilities?.some(({ instance }) => instance === "sensorTemperature" || instance === "sensorHumidity"),
  );
}

/**
 * Reads one sensor's numbers out of Govee's answer. A sensor that hasn't reported has an empty value.
 */
export function parseReading(name: string, capabilities: Capability[]): RoomReading {
  const getValue = (instance: string) =>
    capabilities.find((capability) => capability.instance === instance)?.state?.value;
  const getNumber = (instance: string) => {
    const value = getValue(instance);
    return typeof value === "number" ? value : null;
  };
  return {
    name,
    temperatureF: getNumber("sensorTemperature"),
    humidity: getNumber("sensorHumidity"),
    isOnline: getValue("online") !== false,
  };
}

/**
 * Reads every room sensor in the Govee account. It only reads, and never changes a device.
 */
export async function readRooms(key: string): Promise<RoomReading[]> {
  const { data } = (await askGovee(key, "/user/devices")) as { data?: GoveeDevice[] };
  const sensors = findRoomSensors(data ?? []);
  return Promise.all(
    sensors.map(async ({ sku, device, deviceName }) => {
      const reply = (await askGovee(key, "/device/state", { requestId: randomUUID(), payload: { sku, device } })) as {
        payload?: { capabilities?: Capability[] };
      };
      return parseReading(deviceName, reply.payload?.capabilities ?? []);
    }),
  );
}

/**
 * The rooms, the way Family Hub's climate card reads them.
 *
 * @param ageSec how long ago the sensors were read
 */
export function buildRoomsFeed(rooms: RoomReading[], ageSec: number) {
  return {
    available: true,
    rooms: rooms.map((room) => ({
      name: room.name,
      temp_f: room.temperatureF,
      humidity: room.humidity,
      stale: !room.isOnline || ageSec > STALE_AFTER_SEC,
      age_s: Math.round(ageSec),
    })),
  };
}

/**
 * The average humidity and dew point indoors, for the line under the rooms.
 */
export function buildHumidityFeed(rooms: RoomReading[]): { indoor_rh: number | null; indoor_dp: number | null } {
  const indoors = rooms.filter((room) => room.isOnline && !OUTDOOR_NAMES.includes(room.name.trim().toLowerCase()));
  const complete = indoors.filter((room) => room.temperatureF !== null && room.humidity !== null && room.humidity > 0);
  if (complete.length === 0) return { indoor_rh: null, indoor_dp: null };
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    indoor_rh: average(complete.map((room) => room.humidity!)),
    indoor_dp: average(complete.map((room) => getDewPoint(room.temperatureF!, room.humidity!))),
  };
}

/**
 * The dew point in °F, from the Magnus formula.
 */
export function getDewPoint(temperatureF: number, humidity: number): number {
  const celsius = (temperatureF - 32) / 1.8;
  const gamma = Math.log(humidity / 100) + (17.62 * celsius) / (243.12 + celsius);
  return ((243.12 * gamma) / (17.62 - gamma)) * 1.8 + 32;
}
