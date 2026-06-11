import { useCallback, useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { MapPin, RefreshCw, Settings2 } from 'lucide-react';
import { formatLunarFull } from '@/lib/lunar';
import { isLegacyBrokenPlaceLabel } from '@/lib/locationDisplay';
import { DashboardWelcomeTicker } from '@/components/DashboardWelcomeTicker';
import { fetchWeather, geocodeCity, type WeatherInfo } from '@/lib/weather';
import { loadSettings, saveSettings } from '@/lib/settings';

export function DashboardHeader({ date }: { date: string }) {
  const initial = loadSettings();
  const [cityInput, setCityInput] = useState(initial.cityQuery || initial.city);
  const [amapKey, setAmapKey] = useState(initial.amapKey || '');
  const [showAmap, setShowAmap] = useState(false);
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const loadWeather = useCallback(async (city: string, coords?: { lat: number; lon: number; displayCity?: string }) => {
    const trimmed = city.trim();
    if (!trimmed && !coords) {
      setError('请输入城市或县名');
      return;
    }

    setLoading(true);
    setError('');
    try {
      let lat = coords?.lat;
      let lon = coords?.lon;
      let displayCity = coords?.displayCity || trimmed;

      if (lat == null || lon == null) {
        const geo = await geocodeCity(trimmed);
        if (!geo) {
          setError(`未找到「${trimmed}」。县城可试：泾县、阜南县；或配置高德 Key 覆盖全国`);
          setWeather(null);
          return;
        }
        lat = geo.lat;
        lon = geo.lon;
        displayCity = geo.name;
      }

      const info = await fetchWeather(displayCity, lat, lon);
      if (!info) {
        setError('天气数据获取失败，请稍后重试');
        setWeather(null);
        return;
      }
      saveSettings({
        city: displayCity,
        cityQuery: trimmed || displayCity,
        latitude: lat,
        longitude: lon,
        weatherUpdatedDate: dayjs().format('YYYY-MM-DD'),
        amapKey: amapKey.trim() || undefined,
      });
      setCityInput(trimmed || displayCity);
      setWeather({ ...info, city: displayCity });
    } catch {
      setError('天气获取失败，请检查网络');
    } finally {
      setLoading(false);
    }
  }, [amapKey]);

  useEffect(() => {
    const s = loadSettings();
    setCityInput(s.cityQuery || s.city);
    setAmapKey(s.amapKey || '');
    const query = s.cityQuery || s.city;
    if (isLegacyBrokenPlaceLabel(s.city)) {
      void loadWeather(query);
    } else if (s.latitude != null && s.longitude != null) {
      void loadWeather(query, { lat: s.latitude, lon: s.longitude, displayCity: s.city });
    } else {
      void loadWeather(query);
    }

    const refreshIfNewDay = () => {
      if (!mountedRef.current || document.visibilityState === 'hidden') return;
      const latest = loadSettings();
      const today = dayjs().format('YYYY-MM-DD');
      if (latest.weatherUpdatedDate === today) return;
      const query = latest.cityQuery || latest.city;
      if (latest.latitude != null && latest.longitude != null) {
        void loadWeather(query, { lat: latest.latitude, lon: latest.longitude, displayCity: latest.city });
      } else {
        void loadWeather(query);
      }
    };

    const timer = window.setInterval(refreshIfNewDay, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', refreshIfNewDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfNewDay);
    };
  }, [loadWeather]);

  const handleSubmit = () => {
    if (amapKey.trim()) saveSettings({ amapKey: amapKey.trim() });
    loadWeather(cityInput);
  };

  const d = dayjs(date);

  return (
    <div className="dashboard-header">
      <div className="dashboard-header-main">
        <div className="dashboard-date-line">
          <span className="dashboard-date-big">{d.format('YYYY.MM.DD')}</span>
          <span className="dashboard-weekday">{d.format('dddd')}</span>
        </div>
        <div className="dashboard-lunar-line">
          农历 {formatLunarFull(date)}
        </div>
      </div>

      <DashboardWelcomeTicker />

      <div className="dashboard-weather-block">
        <div className="dashboard-city-row">
          <MapPin size={14} />
          <input
            className="input dashboard-city-input"
            value={cityInput}
            onChange={(e) => setCityInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              handleSubmit();
            }}
            placeholder="城市/县，如：泾县、阜南县"
            title="支持市、县、区；输入后点查询"
          />
          <button type="button" className="btn btn-sm btn-primary" disabled={loading} onClick={handleSubmit}>
            {loading ? '查询中' : '查询'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={loading}
            onClick={handleSubmit}
            title="刷新天气"
            aria-label="刷新天气"
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowAmap((v) => !v)}
            title="高德 Key（可选，查全国县城）"
            aria-label="设置"
          >
            <Settings2 size={14} />
          </button>
        </div>

        {showAmap && (
          <div className="dashboard-amap-row">
            <input
              className="input"
              type="password"
              placeholder="高德 Web 服务 Key（可选）"
              value={amapKey}
              onChange={(e) => setAmapKey(e.target.value)}
              onBlur={() => saveSettings({ amapKey: amapKey.trim() || undefined })}
            />
            <span className="dashboard-amap-hint">
              填写后全国县/区均可查。
              <a href="https://lbs.amap.com/api/webservice/guide/create-project/get-key" target="_blank" rel="noreferrer">
                申请 Key
              </a>
            </span>
          </div>
        )}

        {weather ? (
          <div className="dashboard-weather-stats">
            <span className="weather-place">{weather.city}</span>
            <span className="weather-condition">{weather.weatherText}</span>
            <span>最高 <b>{weather.tempMax}℃</b></span>
            <span>最低 <b>{weather.tempMin}℃</b></span>
            <span>平均 <b>{weather.tempAvg.toFixed(1)}℃</b></span>
          </div>
        ) : (
          <div className="dashboard-weather-hint">{error || '输入城市或县名后点击「查询」'}</div>
        )}
      </div>
    </div>
  );
}
