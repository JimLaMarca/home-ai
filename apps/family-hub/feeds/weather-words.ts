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
const MOON_PHASES = [
  "New Moon",
  "Waxing Crescent",
  "First Quarter",
  "Waxing Gibbous",
  "Full Moon",
  "Waning Gibbous",
  "Last Quarter",
  "Waning Crescent",
];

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
