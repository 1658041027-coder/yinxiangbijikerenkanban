import { pinyin } from 'pinyin-pro';
import { geocodeAmap } from './geocode-amap';
import { geocodeLocal } from './geocode-local';
import { formatProvinceCityDisplay, formatTwoPart } from './locationDisplay';
import { loadSettings } from './settings';

export type WeatherInfo = {
  city: string;
  weatherText: string;
  tempMax: number;
  tempMin: number;
  tempAvg: number;
};

type GeocodeRow = {
  name: string;
  latitude: number;
  longitude: number;
  country_code?: string;
  admin1?: string;
  admin2?: string;
  population?: number;
  feature_code?: string;
};

const WMO: Record<number, string> = {
  0: '晴', 1: '大部晴朗', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
  51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨',
  71: '小雪', 73: '中雪', 75: '大雪', 80: '小阵雨', 81: '阵雨', 82: '大阵雨', 95: '雷雨',
};

function weatherText(code: number) {
  return WMO[code] ?? '未知';
}

function isChinese(text: string) {
  return /[\u4e00-\u9fff]/.test(text);
}

function buildSearchQueries(city: string): string[] {
  const q = city.trim();
  if (!q) return [];

  const queries = new Set<string>([q]);

  if (isChinese(q)) {
    if (!q.endsWith('市') && !q.endsWith('县') && !q.endsWith('区') && !q.endsWith('镇') && !q.endsWith('乡')) {
      queries.add(`${q}市`);
      queries.add(`${q}县`);
      queries.add(`${q}区`);
    }
    if (q.length <= 4) {
      try {
        const py = pinyin(q, { toneType: 'none', type: 'array' }).join('');
        if (py.length >= 3) {
          queries.add(py);
          queries.add(py.charAt(0).toUpperCase() + py.slice(1));
        }
        const pySpaced = pinyin(q, { toneType: 'none', type: 'array', separator: ' ' });
        if (pySpaced.length >= 5) queries.add(pySpaced);
      } catch {
        /* ignore */
      }
    }
  }

  return [...queries];
}

async function searchGeocode(name: string, useCountryFilter: boolean): Promise<GeocodeRow[]> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', name);
  url.searchParams.set('count', '20');
  url.searchParams.set('language', 'zh');
  url.searchParams.set('format', 'json');
  if (useCountryFilter) url.searchParams.set('countryCodes', 'CN');

  const res = await fetch(url.toString());
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results ?? []) as GeocodeRow[];
}

function pickBestRow(rows: GeocodeRow[], original: string): GeocodeRow | null {
  if (!rows.length) return null;

  const cn = rows.filter((r) => r.country_code === 'CN');
  const pool = cn.length ? cn : rows;
  const q = original.trim();
  const qBase = stripPlaceSuffix(q);

  const scored = pool.map((r) => {
    let score = r.population ?? 0;
    const label = `${r.name}${r.admin1 ?? ''}${r.admin2 ?? ''}`;
    const fc = r.feature_code ?? '';
    const rowName = String(r.name || '').trim();
    const rowBase = stripPlaceSuffix(rowName);

    if (fc.startsWith('PPLA')) score += 800000;
    if (fc === 'ADM3' || fc === 'PPLA3') score += 600000;
    if (fc === 'PPL' || fc === 'PPLA4') score += 300000;

    if (isChinese(q) && rowName === q) score += 4500000;
    if (isChinese(qBase) && rowBase === qBase) score += 3500000;
    if (isChinese(q) && label.includes(q)) score += 2000000;
    if (isChinese(qBase) && label.includes(qBase)) score += 1200000;
    if (original.endsWith('县') && (label.includes('县') || r.name?.includes('县'))) score += 1500000;
    if (original.endsWith('区') && label.includes('区')) score += 1200000;
    if (original.endsWith('市') && (fc.startsWith('PPLA') || fc === 'PPL')) score += 900000;

    const adminLabel = `${r.admin1 ?? ''}${r.admin2 ?? ''}`;
    if (qBase === '玉门' && (adminLabel.includes('甘肃') || adminLabel.includes('酒泉') || rowName.includes('玉门'))) {
      score += 6_000_000;
    }
    if (qBase === '玉门' && (adminLabel.includes('安阳') || adminLabel.includes('河南'))) {
      score -= 8_000_000;
    }

    return { r, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.r;
  if (!top) return pool[0] ?? null;

  if (isChinese(q) && qBase.length <= 4) {
    const sameName = pool.filter((r) => stripPlaceSuffix(String(r.name || '')) === qBase);
    const hasAdmin = sameName.some((r) => {
      const fc = r.feature_code ?? '';
      return fc.startsWith('PPLA') || fc === 'ADM3' || fc === 'PPLA3';
    });
    if (sameName.length > 1 && !hasAdmin) return null;
  }

  return top;
}

function stripPlaceSuffix(value: string) {
  return value.trim().replace(/(特别行政区|自治州|自治县|地区|盟|市|县|区|镇|乡)$/u, '');
}

function samePlaceName(a?: string, b?: string) {
  const aa = stripPlaceSuffix(String(a || ''));
  const bb = stripPlaceSuffix(String(b || ''));
  return Boolean(aa && bb && aa === bb);
}

function formatPlaceName(row: GeocodeRow, fallback: string) {
  const rowName = String(row.name || '').trim();
  const query = fallback.trim();
  const locality = isChinese(rowName) ? rowName : query || rowName;
  const admin2 = String(row.admin2 || '').trim();

  if (/[区县]$/.test(locality) && admin2) {
    return formatTwoPart(admin2, locality);
  }

  return formatProvinceCityDisplay({
    province: row.admin1,
    city: locality,
    fallback: query,
    level: 'city',
  });
}

async function geocodeOpenMeteo(city: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const queries = buildSearchQueries(city);
  for (const query of queries) {
    let rows = await searchGeocode(query, true);
    if (!rows.length) rows = await searchGeocode(query, false);
    const best = pickBestRow(rows, city);
    if (best) {
      return {
        lat: best.latitude,
        lon: best.longitude,
        name: formatPlaceName(best, city.trim()),
      };
    }
  }
  return null;
}

export async function geocodeCity(city: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const trimmed = city.trim();
  if (!trimmed) return null;

  const settings = loadSettings();
  if (settings.amapKey) {
    const amap = await geocodeAmap(trimmed, settings.amapKey);
    if (amap) return amap;
  }

  const local = await geocodeLocal(trimmed);
  if (local) return local;

  return geocodeOpenMeteo(trimmed);
}

export async function fetchWeather(city: string, lat?: number, lon?: number): Promise<WeatherInfo | null> {
  let latitude = lat;
  let longitude = lon;
  let displayCity = city.trim();

  if (latitude == null || longitude == null) {
    const geo = await geocodeCity(city);
    if (!geo) return null;
    latitude = geo.lat;
    longitude = geo.lon;
    displayCity = geo.name;
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '1');

  const res = await fetch(url.toString());
  if (!res.ok) return null;
  const data = await res.json();
  const rawMax = Number(data.daily?.temperature_2m_max?.[0] ?? 0);
  const rawMin = Number(data.daily?.temperature_2m_min?.[0] ?? 0);
  const code = data.daily?.weather_code?.[0] ?? 0;
  const tempMax = Math.round(rawMax);
  const tempMin = Math.round(rawMin);
  const tempAvg = Math.round(((tempMax + tempMin) / 2) * 10) / 10;

  return {
    city: displayCity,
    weatherText: weatherText(code),
    tempMax,
    tempMin,
    tempAvg,
  };
}
