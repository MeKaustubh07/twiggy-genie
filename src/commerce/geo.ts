import { config } from "@/lib/config";
import type { GeoPoint } from "./types";

/**
 * Twiggy's six cities. A user who only gives a city is placed at its centre; a user who
 * picks an area is placed at that area. No external geocoder, so ETAs are deterministic.
 */
export interface CityInfo {
  name: string;
  center: GeoPoint;
  aliases: string[];
  areas: Record<string, GeoPoint>;
}

export const CITIES: CityInfo[] = [
  {
    name: "Bengaluru",
    center: { lat: 12.9716, lng: 77.5946 },
    aliases: ["bangalore", "bengaluru", "blr", "bengalooru"],
    areas: {
      Indiranagar: { lat: 12.9719, lng: 77.6412 },
      Koramangala: { lat: 12.9352, lng: 77.6245 },
      "HSR Layout": { lat: 12.9116, lng: 77.6389 },
      Jayanagar: { lat: 12.9308, lng: 77.5838 },
      Malleshwaram: { lat: 13.0031, lng: 77.5643 },
      "MG Road": { lat: 12.9756, lng: 77.605 },
    },
  },
  {
    name: "Mumbai",
    center: { lat: 19.076, lng: 72.8777 },
    aliases: ["mumbai", "bombay", "bom"],
    areas: {
      "Bandra West": { lat: 19.0596, lng: 72.8295 },
      "Andheri West": { lat: 19.1364, lng: 72.8296 },
      Powai: { lat: 19.1176, lng: 72.906 },
      "Lower Parel": { lat: 18.998, lng: 72.83 },
      Dadar: { lat: 19.0178, lng: 72.8478 },
      Chembur: { lat: 19.0522, lng: 72.9005 },
    },
  },
  {
    name: "Delhi",
    center: { lat: 28.6139, lng: 77.209 },
    aliases: ["delhi", "new delhi", "ncr", "dilli", "del"],
    areas: {
      "Connaught Place": { lat: 28.6315, lng: 77.2167 },
      "Karol Bagh": { lat: 28.6519, lng: 77.1909 },
      "Hauz Khas": { lat: 28.5494, lng: 77.2001 },
      "Lajpat Nagar": { lat: 28.5677, lng: 77.2433 },
      "Rajouri Garden": { lat: 28.6415, lng: 77.1209 },
      "Civil Lines": { lat: 28.6814, lng: 77.2226 },
    },
  },
  {
    name: "Hyderabad",
    center: { lat: 17.385, lng: 78.4867 },
    aliases: ["hyderabad", "hyd", "secunderabad"],
    areas: {
      "Banjara Hills": { lat: 17.4126, lng: 78.4482 },
      "Jubilee Hills": { lat: 17.4325, lng: 78.407 },
      Himayatnagar: { lat: 17.4005, lng: 78.4897 },
      Secunderabad: { lat: 17.4399, lng: 78.4983 },
      Charminar: { lat: 17.3616, lng: 78.4747 },
      Ameerpet: { lat: 17.4375, lng: 78.4483 },
    },
  },
  {
    name: "Chennai",
    center: { lat: 13.0827, lng: 80.2707 },
    aliases: ["chennai", "madras", "maa"],
    areas: {
      "T. Nagar": { lat: 13.0418, lng: 80.2341 },
      Adyar: { lat: 13.0067, lng: 80.257 },
      "Anna Nagar": { lat: 13.085, lng: 80.2101 },
      Mylapore: { lat: 13.0339, lng: 80.2676 },
      Nungambakkam: { lat: 13.0569, lng: 80.2425 },
      Egmore: { lat: 13.0732, lng: 80.2609 },
    },
  },
  {
    name: "Pune",
    center: { lat: 18.5204, lng: 73.8567 },
    aliases: ["pune", "poona", "pnq"],
    areas: {
      "Koregaon Park": { lat: 18.5362, lng: 73.894 },
      Shivajinagar: { lat: 18.5308, lng: 73.8475 },
      Kothrud: { lat: 18.5074, lng: 73.8077 },
      Camp: { lat: 18.5123, lng: 73.8796 },
      "Kalyani Nagar": { lat: 18.5463, lng: 73.9033 },
      Swargate: { lat: 18.5018, lng: 73.8636 },
    },
  },
];

const key = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

export function findCity(input: string | null | undefined): CityInfo | null {
  if (!input) return null;
  const wanted = key(input);
  return CITIES.find((c) => key(c.name) === wanted || c.aliases.includes(wanted)) ?? null;
}

export function findArea(city: CityInfo, input: string | null | undefined): { name: string; point: GeoPoint } | null {
  if (!input) return null;
  const wanted = key(input);
  const name = Object.keys(city.areas).find((a) => key(a) === wanted);
  return name ? { name, point: city.areas[name] } : null;
}

/** Great-circle distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Distance-based travel time: straight-line km x road factor, ridden at the average
 * speed, rounded up, never under 2 minutes (handover). With the defaults this is
 * about 2.6 minutes per straight-line kilometre.
 */
export function travelMinutes(distanceKm: number): number {
  const minutes = ((distanceKm * config.roadFactor) / config.avgSpeedKmph) * 60;
  return Math.max(2, Math.ceil(minutes));
}

/** Delivery ETA = prep time + distance-based travel. */
export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutes(distanceKm);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface Delivery {
  distanceKm: number;
  travelMinutes: number;
  deliverable: boolean;
  /** True when the user has no usable location and we assumed the restaurant's own city centre. */
  locationAssumed: boolean;
}

/**
 * Where the food is going and how long the ride is. A user without a known location is
 * measured from the centre of the restaurant's city so that browsing still works, and the
 * assumption is surfaced to the caller instead of hidden.
 */
export function deliveryFor(userLocation: GeoPoint | null, restaurant: GeoPoint & { city: string }): Delivery {
  const assumed = userLocation === null;
  const origin = userLocation ?? findCity(restaurant.city)?.center ?? restaurant;
  const distanceKm = haversineKm(origin, restaurant);
  return {
    distanceKm: round1(distanceKm),
    travelMinutes: travelMinutes(distanceKm),
    deliverable: distanceKm <= config.maxDeliveryKm,
    locationAssumed: assumed,
  };
}
