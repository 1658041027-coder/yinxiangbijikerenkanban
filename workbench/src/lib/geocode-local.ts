import { formatFromLocalPlaceLabel } from './locationDisplay';

export type LocalPlace = {
  label: string;
  names: string[];
  lat: number;
  lon: number;
  level?: string;
  province?: string;
  parentCity?: string;
};

let cache: LocalPlace[] | null = null;

function normalize(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, '');
}

const PLACES_URL = `${import.meta.env.BASE_URL}cn-places.json`;

export async function loadLocalPlaces(): Promise<LocalPlace[]> {
  if (cache) return cache;
  try {
    const res = await fetch(PLACES_URL);
    if (!res.ok) return [];
    cache = (await res.json()) as LocalPlace[];
    return cache;
  } catch {
    return [];
  }
}

function buildQueryVariants(query: string) {
  const raw = query.trim();
  const q = normalize(raw);
  const variants = new Set<string>();
  if (!q) return variants;

  variants.add(q);
  if (!q.endsWith('市') && !q.endsWith('县') && !q.endsWith('区')) {
    variants.add(`${q}市`);
    variants.add(`${q}县`);
    variants.add(`${q}区`);
  }

  const compact = normalize(
    raw.replace(/[·・,，/\s]+/g, '').replace(/(特别行政区|自治区|自治州|地区|盟|省|市|县|区|镇|乡)/g, ''),
  );
  if (compact) variants.add(compact);

  return variants;
}

export async function geocodeLocal(query: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const places = await loadLocalPlaces();
  if (!places.length) return null;

  const variants = buildQueryVariants(query);
  if (!variants.size) return null;

  let best: { place: LocalPlace; score: number } | null = null;

  for (const place of places) {
    for (const alias of place.names) {
      const a = normalize(alias);
      for (const v of variants) {
        let score = 0;
        if (a === v) score = 5000;
        else if (a.startsWith(v) || v.startsWith(a)) score = 1800;
        else if (a.length >= 3 && v.length >= 3 && (a.includes(v) || v.includes(a))) score = 600;

        if (place.level === 'district' || place.level === 'county') score += 300;
        if (place.level === 'county' && (v.endsWith('县') || alias.includes('县'))) score += 200;
        if (place.level === 'district' && (v.endsWith('区') || alias.includes('区'))) score += 200;
        if (place.level === 'city' && (v.endsWith('市') || alias.includes('市'))) score += 120;

        if (score > (best?.score ?? 0)) best = { place, score };
      }
    }
  }

  if (!best || best.score < 1200) return null;
  return {
    lat: best.place.lat,
    lon: best.place.lon,
    name: formatFromLocalPlaceLabel(best.place.label, best.place.level, {
      province: best.place.province,
      parentCity: best.place.parentCity,
    }),
  };
}
