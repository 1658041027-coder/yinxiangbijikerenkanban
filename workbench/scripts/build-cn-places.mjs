/**
 * 从 cn-pcas-geo 生成 public/cn-places.json（全国省市区县坐标，无需 API Key）
 * 数据源：https://github.com/simonkuang/cn-pcas-geo
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';

const SOURCE_URL =
  'https://cdn.jsdelivr.net/gh/simonkuang/cn-pcas-geo@main/xzqh_with_amap_coordinates.json';
const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '../public/cn-places.json');

function stripSuffix(value) {
  return value.trim().replace(/(特别行政区|自治区|自治州|地区|盟|省|市|县|区)$/u, '');
}

function isPrefecture(level) {
  return level === 'city' || level === 'prefecture';
}

function isCountyLevel(level) {
  return level === 'county';
}

function walk(node, ctx, out) {
  const prov = node.level === 'province' ? node.name : ctx.prov;
  const city = isPrefecture(node.level) ? node.name : ctx.city;
  const nextCtx = { prov, city: isPrefecture(node.level) ? node.name : city };

  if ((isPrefecture(node.level) || isCountyLevel(node.level)) && node.center?.longitude != null) {
    const loc = node.name;
    const provShort = stripSuffix(prov || '');
    const cityShort = city ? stripSuffix(city) : '';
    const region =
      cityShort && provShort && cityShort !== provShort
        ? `${provShort}${cityShort}`
        : provShort || cityShort;
    const label = region ? `${loc} · ${region}` : loc;
    const base = stripSuffix(loc);

    const names = new Set([loc]);
    if (base && base !== loc) names.add(base);
    if (loc.endsWith('新区') && loc.length > 2) names.add(loc.slice(0, -2));
    if (cityShort && base) names.add(`${cityShort}${base}`);
    if (cityShort && loc) names.add(`${cityShort}${loc}`);
    if (provShort && base && provShort !== cityShort) names.add(`${provShort}${base}`);

    if (base.length >= 2) {
      try {
        const py = pinyin(base, { toneType: 'none', type: 'array' }).join('');
        if (py.length >= 2) names.add(py);
      } catch {
        /* ignore */
      }
    }

    out.push({
      label,
      names: [...names],
      lat: node.center.latitude,
      lon: node.center.longitude,
      level: isCountyLevel(node.level) ? (loc.endsWith('区') ? 'district' : 'county') : 'city',
      province: prov || '',
      parentCity: isCountyLevel(node.level) ? city || prov || '' : '',
    });
  }

  for (const child of node.children || []) walk(child, nextCtx, out);
}

async function main() {
  console.log('Downloading', SOURCE_URL);
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const tree = await res.json();

  const places = [];
  for (const prov of tree) walk(prov, {}, places);

  places.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  writeFileSync(OUT, `${JSON.stringify(places)}\n`, 'utf8');
  console.log(`Wrote ${places.length} places -> ${OUT}`);

  const sample = places.find((p) => p.names.includes('黄陂'));
  console.log('Sample 黄陂:', sample);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
