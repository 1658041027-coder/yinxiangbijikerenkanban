import dayjs from 'dayjs';
import { weekdayLabel } from '@/lib/date';
import { isLegacyBrokenPlaceLabel } from '@/lib/locationDisplay';
import { loadSettings, saveSettings } from '@/lib/settings';
import { fetchWeather, geocodeCity, type WeatherInfo } from '@/lib/weather';

/** 与看板天气块相同：按设置中的城市/坐标拉取当日天气 */
export async function resolveDashboardWeather(): Promise<WeatherInfo | null> {
  const s = loadSettings();
  const query = (s.cityQuery || s.city).trim();
  if (!query && s.latitude == null) return null;

  let lat = s.latitude;
  let lon = s.longitude;
  let displayCity = s.city;

  if (isLegacyBrokenPlaceLabel(s.city) || lat == null || lon == null) {
    const geo = await geocodeCity(query || s.city);
    if (!geo) return null;
    lat = geo.lat;
    lon = geo.lon;
    displayCity = geo.name;
  }

  const info = await fetchWeather(displayCity, lat, lon);
  if (!info) return null;

  saveSettings({
    city: displayCity,
    cityQuery: query || displayCity,
    latitude: lat,
    longitude: lon,
    weatherUpdatedDate: dayjs().format('YYYY-MM-DD'),
  });

  return { ...info, city: displayCity };
}

/** 项目笔记/工作日记自动标题：年月日、星期、天气与温度（与看板一致） */
export function buildProjectNoteTitle(weather: WeatherInfo | null, at: Date = new Date()): string {
  const d = dayjs(at);
  const datePart = `${d.format('YYYY年M月D日')} ${weekdayLabel(d.toISOString())}`;
  if (!weather) {
    return `${datePart} · 天气暂无（请先在首页看板查询天气）`;
  }
  return `${datePart} · ${weather.city} · ${weather.weatherText} · 最高${weather.tempMax}℃ 最低${weather.tempMin}℃ 平均${weather.tempAvg.toFixed(1)}℃`;
}
