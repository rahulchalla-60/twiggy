import { CITY_ALIAS_MAP } from "../constants.js";

export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
const MINUTES_PER_KM = 3.5;
const MIN_TRAVEL_MINUTES = 5;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function assertFiniteCoords(point: GeoPoint, label: string): void {
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    point.lat < -90 ||
    point.lat > 90 ||
    point.lng < -180 ||
    point.lng > 180
  ) {
    throw new Error(`Invalid coordinates for ${label}`);
  }
}

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  assertFiniteCoords(a, "origin");
  assertFiniteCoords(b, "destination");

  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const clampedH = Math.min(1, Math.max(0, h));
  const km = 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clampedH));
  return Math.round(km * 100) / 100;
}

export function computeTravelMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new Error(`Invalid distanceKm: ${distanceKm}`);
  }
  return Math.max(MIN_TRAVEL_MINUTES, Math.round(distanceKm * MINUTES_PER_KM));
}

export function computeDishEtaMinutes(
  prepMinutes: number,
  travelMinutes: number,
): number {
  if (!Number.isFinite(prepMinutes) || prepMinutes < 0) {
    throw new Error(`Invalid prepMinutes: ${prepMinutes}`);
  }
  if (!Number.isFinite(travelMinutes) || travelMinutes < 0) {
    throw new Error(`Invalid travelMinutes: ${travelMinutes}`);
  }
  return prepMinutes + travelMinutes;
}

export function computeCartEtaMinutes(
  prepMinutesList: readonly number[],
  travelMinutes: number,
): number {
  if (!Number.isFinite(travelMinutes) || travelMinutes < 0) {
    throw new Error(`Invalid travelMinutes: ${travelMinutes}`);
  }
  if (prepMinutesList.length === 0) {
    return 0;
  }
  for (const prep of prepMinutesList) {
    if (!Number.isFinite(prep) || prep < 0) {
      throw new Error(`Invalid prepMinutes: ${prep}`);
    }
  }
  return travelMinutes + Math.max(...prepMinutesList);
}

function canonicalizeCity(city: string): string {
  const cleaned = city.trim().toLowerCase().replace(/\s+/g, " ");
  return CITY_ALIAS_MAP.get(cleaned)?.toLowerCase() ?? cleaned;
}

export function isCrossCity(userCity: string, restaurantCity: string): boolean {
  return canonicalizeCity(userCity) !== canonicalizeCity(restaurantCity);
}
