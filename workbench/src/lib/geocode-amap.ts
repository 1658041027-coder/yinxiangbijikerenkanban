import { formatProvinceCityDisplay } from './locationDisplay';

/** 高德 Web 服务地理编码（需用户自行申请 Key，县城覆盖最全） */
export async function geocodeAmap(
  address: string,
  key: string,
): Promise<{ lat: number; lon: number; name: string } | null> {
  const k = key.trim();
  if (!k) return null;

  const url = new URL('https://restapi.amap.com/v3/geocode/geo');
  url.searchParams.set('key', k);
  url.searchParams.set('address', address.trim());
  url.searchParams.set('city', address.trim());

  const res = await fetch(url.toString());
  if (!res.ok) return null;
  const data = await res.json();
  if (data.status !== '1' || !data.geocodes?.length) return null;

  const row = data.geocodes[0];
  const [lon, lat] = String(row.location || '').split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const province = Array.isArray(row.province) ? '' : String(row.province || '').trim();
  const city = Array.isArray(row.city) ? '' : String(row.city || '').trim();
  const district = String(row.district || '').trim();
  const name = formatProvinceCityDisplay({
    province,
    city,
    district,
    fallback: address.trim(),
    level: district ? 'district' : 'city',
  });
  return { lat, lon, name: name || String(row.formatted_address || address).replace(/^中国/, '') };
}
