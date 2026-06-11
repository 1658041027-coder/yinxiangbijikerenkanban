/** 地点展示：区县前展示市，地级市前展示省 */

const PROVINCE_FROM_SHORT: Record<string, string> = {
  北京: '北京市',
  天津: '天津市',
  上海: '上海市',
  重庆: '重庆市',
  河北: '河北省',
  山西: '山西省',
  辽宁: '辽宁省',
  吉林: '吉林省',
  黑龙江: '黑龙江省',
  江苏: '江苏省',
  浙江: '浙江省',
  安徽: '安徽省',
  福建: '福建省',
  江西: '江西省',
  山东: '山东省',
  河南: '河南省',
  湖北: '湖北省',
  湖南: '湖南省',
  广东: '广东省',
  海南: '海南省',
  四川: '四川省',
  贵州: '贵州省',
  云南: '云南省',
  陕西: '陕西省',
  甘肃: '甘肃省',
  青海: '青海省',
  台湾: '台湾省',
  内蒙古: '内蒙古自治区',
  广西: '广西壮族自治区',
  西藏: '西藏自治区',
  宁夏: '宁夏回族自治区',
  新疆: '新疆维吾尔自治区',
  香港: '香港特别行政区',
  澳门: '澳门特别行政区',
};

const EN_PROVINCE: Record<string, string> = {
  Beijing: '北京市',
  Tianjin: '天津市',
  Shanghai: '上海市',
  Chongqing: '重庆市',
  Hebei: '河北省',
  Shanxi: '山西省',
  Liaoning: '辽宁省',
  Jilin: '吉林省',
  Heilongjiang: '黑龙江省',
  Jiangsu: '江苏省',
  Zhejiang: '浙江省',
  Anhui: '安徽省',
  Fujian: '福建省',
  Jiangxi: '江西省',
  Shandong: '山东省',
  Henan: '河南省',
  Hubei: '湖北省',
  Hunan: '湖南省',
  Guangdong: '广东省',
  Hainan: '海南省',
  Sichuan: '四川省',
  Guizhou: '贵州省',
  Yunnan: '云南省',
  Shaanxi: '陕西省',
  Gansu: '甘肃省',
  Qinghai: '青海省',
  Taiwan: '台湾省',
  'Inner Mongolia': '内蒙古自治区',
  Guangxi: '广西壮族自治区',
  Tibet: '西藏自治区',
  Ningxia: '宁夏回族自治区',
  Xinjiang: '新疆维吾尔自治区',
  'Hong Kong': '香港特别行政区',
  Macao: '澳门特别行政区',
};

const MUNICIPALITIES = new Set(['北京市', '天津市', '上海市', '重庆市']);
const PROVINCE_KEYS = Object.keys(PROVINCE_FROM_SHORT).sort((a, b) => b.length - a.length);

function stripSuffix(value: string) {
  return value.trim().replace(/(特别行政区|自治区|自治州|自治县|地区|盟|省|市|县|区|镇|乡)$/u, '');
}

function isChinese(text: string) {
  return /[\u4e00-\u9fff]/.test(text);
}

function samePlace(a: string, b: string) {
  const aa = stripSuffix(a);
  const bb = stripSuffix(b);
  return Boolean(aa && bb && aa === bb);
}

export function normalizeProvinceName(raw?: string) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (EN_PROVINCE[value]) return EN_PROVINCE[value];
  if (/省|市|自治区|特别行政区$/.test(value)) return value;
  if (value.length >= 2 && isChinese(value)) {
    const short = value.slice(0, 2);
    if (PROVINCE_FROM_SHORT[short]) return PROVINCE_FROM_SHORT[short];
    if (PROVINCE_FROM_SHORT[value]) return PROVINCE_FROM_SHORT[value];
    return `${value}省`;
  }
  return value;
}

function normalizePrefectureName(raw?: string) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/[省市州盟地区]$/.test(value)) return value;
  if (value.length >= 2 && isChinese(value)) return `${value}市`;
  return value;
}

export function normalizeLocalityName(raw?: string, queryHint = '') {
  const value = String(raw || queryHint || '').trim();
  if (!value) return '';
  if (/[省市县区镇乡]$/.test(value)) return value;
  const hint = queryHint.trim();
  if (hint.endsWith('县') || hint.endsWith('区') || hint.endsWith('旗')) return `${value}县`;
  if (hint.endsWith('市') || value.length <= 4) return `${value}市`;
  return value;
}

export function formatTwoPart(parent: string, child: string) {
  const p = parent.trim();
  const c = child.trim();
  if (!p || !c || samePlace(p, c)) return c || p;
  if (c.startsWith(p) || p.includes(stripSuffix(c))) return c;
  return `${p} ${c}`;
}

function parseRegionSegment(region: string): { province: string; parentCity: string } {
  const r = region.trim();
  if (!r) return { province: '', parentCity: '' };

  for (const key of PROVINCE_KEYS) {
    if (!r.startsWith(key)) continue;
    const rest = r.slice(key.length);
    const province = PROVINCE_FROM_SHORT[key];
    return {
      province,
      parentCity: rest ? normalizePrefectureName(rest) : MUNICIPALITIES.has(province) ? province : '',
    };
  }

  return { province: normalizeProvinceName(r), parentCity: '' };
}

function isDistrictOrCountyLevel(level?: string, loc?: string) {
  const name = String(loc || '').trim();
  if (level === 'district' || level === 'county') return true;
  return /[区县旗]$/.test(name) || (name.endsWith('市') && level === 'county');
}

/** 区县 →「市 区」；地级市 →「省 市」 */
export function formatFromLocalPlaceLabel(
  label: string,
  level?: string,
  meta?: { province?: string; parentCity?: string },
) {
  const text = label.trim();
  if (!/[·・]/.test(text)) return text;

  const [loc, region] = text.split(/[·・]/).map((s) => s.trim());
  if (!loc) return text;

  const parsed = parseRegionSegment(region || '');
  const province = normalizeProvinceName(meta?.province || parsed.province);
  const parentCity = normalizePrefectureName(meta?.parentCity || parsed.parentCity);

  if (isDistrictOrCountyLevel(level, loc)) {
    const parent = parentCity || (MUNICIPALITIES.has(province) ? province : '');
    return formatTwoPart(parent, loc);
  }

  return formatTwoPart(province, loc);
}

/** 统一为「省 市」或「市 区县」（按层级） */
export function formatProvinceCityDisplay(parts: {
  province?: string;
  city?: string;
  district?: string;
  fallback?: string;
  level?: string;
}) {
  const province = normalizeProvinceName(parts.province);
  const district = String(parts.district || '').trim();
  const city = normalizePrefectureName(parts.city);
  const locality = normalizeLocalityName(
    district || parts.city || parts.fallback,
    parts.fallback || parts.city || district || '',
  );

  if (district || isDistrictOrCountyLevel(parts.level, locality)) {
    const parent = city || (MUNICIPALITIES.has(province) ? province : '');
    return formatTwoPart(parent, district || locality);
  }

  return formatTwoPart(province, locality);
}

/** 历史错误缓存：「玉门·安阳市」等，用查询词重新格式化 */
export function isLegacyBrokenPlaceLabel(name: string) {
  return /[·・]/.test(name);
}

export function repairLegacyPlaceLabel(savedCity: string, cityQuery: string) {
  if (!isLegacyBrokenPlaceLabel(savedCity)) return savedCity;
  return cityQuery.trim() || savedCity;
}
