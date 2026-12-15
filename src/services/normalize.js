const NOISE_PATTERNS = [
  /^image\s*:\s*/gi,
  /ดูซีรี่ย์(?:จีน|เกาหลี|ญี่ปุ่น|ไทย|ฝรั่ง)?/gi,
  /ดูซีรีส์(?:จีน|เกาหลี|ญี่ปุ่น|ไทย|ฝรั่ง)?/gi,
  /ดูหนัง(?:ออนไลน์|ใหม่|ฟรี|ไทย|ฝรั่ง|จีน|เกาหลี)?/gi,
  /ซีรี่ย์(?:จีน|เกาหลี|ญี่ปุ่น|ไทย|ฝรั่ง)?/gi,
  /ซีรีส์(?:จีน|เกาหลี|ญี่ปุ่น|ไทย|ฝรั่ง)?/gi,
  /พากย์ไทย\s*\+?\s*ซับไทย/gi,
  /ซับไทย\s*\+?\s*พากย์ไทย/gi,
  /พากย์ไทย|ซับไทย|บรรยายไทย|เสียงไทย|ซาวด์แทร็ก|soundtrack/gi,
  /ครบทุกตอน|เต็มเรื่อง|ยังไม่จบ|จบแล้ว|ตอนจบ|ชนโรง|อัปเดตล่าสุด/gi,
  /\b(?:ep|episode)\.?\s*\d+(?:\s*[-–/]\s*\d+)?/gi,
  /ตอนที่\s*\d+(?:\s*[-–/]\s*\d+)?/gi,
  /\b(?:season|ss)\.?\s*\d+/gi,
  /ภาค\s*\d+/gi,
  /\b(?:4k|uhd|fhd|full\s*hd|hd|sd|cam|ts|g4)\b/gi,
  /\b(?:19\d{2}|20\d{2})\b/g,
  /(?:^|\s)จบ(?=\s|$)/g
];

function cleanText(text) {
  let result = String(text || '');
  for (const pattern of NOISE_PATTERNS) {
    result = result.replace(pattern, ' ');
  }
  return result
    .replace(/[()[\]{}【】「」『』:：\-–—/|,.!?'"~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Normalize a media title and extract English/Thai keys for cross-provider matching.
 */
export function normalizeTitle(rawTitle) {
  const input = String(rawTitle || '').trim();
  const englishMatches = [];

  const withoutParens = input.replace(/\(([^)]+)\)/g, (_, inner) => {
    const cleanedInner = cleanText(inner);
    if (cleanedInner && /[a-z0-9]/.test(cleanedInner)) {
      englishMatches.push(cleanedInner);
    }
    return ' ';
  });

  const primary = cleanText(withoutParens);
  const latinOnly = primary.replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
  const thaiOnly = primary.replace(/[a-z0-9\s]+/gi, ' ').replace(/\s+/g, ' ').trim();

  const english = englishMatches[0] || (latinOnly.length >= 3 ? latinOnly : '');
  const keys = Array.from(
    new Set(
      [
        english,
        primary,
        latinOnly.length >= 3 ? latinOnly : '',
        thaiOnly.length >= 2 ? thaiOnly : ''
      ].filter(Boolean)
    )
  );

  return { primary, english, keys };
}

/**
 * Detect audio/subtitle type from title or badge text.
 */
export function detectAudioType(text) {
  const value = String(text || '');
  const hasDub = /พากย์ไทย|thai\s*dub/i.test(value);
  const hasSub = /ซับไทย|บรรยายไทย|thai\s*sub/i.test(value);

  if (hasDub && hasSub) return 'พากย์ไทย+ซับไทย';
  if (hasDub) return 'พากย์ไทย';
  if (hasSub) return 'ซับไทย';
  return null;
}
