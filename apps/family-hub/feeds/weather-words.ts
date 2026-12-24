/**
 * Open-Meteo's weather codes in words. Family Hub picks its pictures by words like "rain" and "snow".
 */
const CODE_WORDS: Record<number, string> = {
  0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy",
  45: "Fog", 48: "Freezing fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow",
  80: "Light showers", 81: "Showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
};

export function describeWeatherCode(code: number): string {
  return CODE_WORDS[code] ?? "Unknown";
}

export function describeUv(uvIndex: number): string {
  const rounded = Math.round(uvIndex);
  if (rounded <= 2) return "Low";
  if (rounded <= 5) return "Moderate";
  if (rounded <= 7) return "High";
  return rounded <= 10 ? "Very high" : "Extreme";
}

/**
 * The official names for the US air quality index.
 */
export function describeAirQuality(aqi: number): string {
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Unhealthy for some";
  if (aqi <= 200) return "Unhealthy";
  return aqi <= 300 ? "Very unhealthy" : "Hazardous";
}

const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const DAYS_BETWEEN_NEW_MOONS = 29.530588;
const MOON_PHASES = ["New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous", "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent"];

/**
 * Works out how the moon looks by counting from a known new moon. It can be off by half a day or so,
 * which is close enough for a picture.
 */
export function getMoon(date: Date): { phase: string; litPercent: number } {
  const days = (date.getTime() - KNOWN_NEW_MOON) / (24 * 60 * 60 * 1000);
  const cyclePart = (days / DAYS_BETWEEN_NEW_MOONS) % 1; // 0 is new, 0.5 is full
  return {
    phase: MOON_PHASES[Math.round(cyclePart * 8) % 8]!,
    litPercent: Math.round(((1 - Math.cos(2 * Math.PI * cyclePart)) / 2) * 100),
  };
}
