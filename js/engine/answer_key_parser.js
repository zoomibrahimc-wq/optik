/**
 * Tarayıcı içinde %100 offline çalışan Cevap Anahtarı Okuyucu & Ayrıştırıcı.
 * - parseAnswerKeyFromText(text, sectionsSchema)
 * - parseAnswerKeyFromPdf(fileOrBytes, sectionsSchema)
 * - parseAnswerKeyFromImage(fileOrBlob, sectionsSchema, layoutJson, referenceDataUrl, omrEngine)
 *
 * backend/parsers/answer_key_parser.py ile birebir aynı çoklu kitapçık birleştirme,
 * Türkçe ders takma adları, yabancı ders izolasyonu ve Canvas çoklu font glif tanıma mantığını uygular.
 */

const DEFAULT_SECTION_ALIASES = {
  turkce: ['turkce', 'turkce testi', 'turk dili', 'turk'],
  inkilap: [
    't c inkilap tarihi ve ataturkculuk',
    'tc inkilap tarihi ve ataturkculuk',
    't c inkilap tarihi',
    'tc inkilap tarihi',
    't c inkilap',
    'tc inkilap',
    'inkilap tarihi',
    'inkilap tarihi ve ataturkculuk',
    'inkilap tar',
    'inkilap t',
    'inkilap',
    'ataturkculuk',
  ],
  din: [
    'din kulturu ve ahlak bilgisi',
    'din kulturu ve ahlak',
    'din kulturu ve a b',
    'din kulturu',
    'din k a b',
    'din k',
    'dkab',
    'din',
  ],
  ingilizce: ['yabanci dil ingilizce', 'yabanci dil ing', 'yabanci dil', 'ingilizce', 'english', 'ing'],
  matematik: ['matematik', 'mat'],
  fen: ['fen bilimleri', 'fen ve teknoloji', 'fen bilgisi', 'fen bil', 'fen b', 'fen'],
};

const TR_CHAR_MAP = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  I: 'i',
  İ: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u',
};

const STOP_TOKENS = new Set(['tarihi', 'bilgisi', 'dersi', 'bolumu', 'testi', 'sinavi']);

const BOOKLET_REGEX =
  /(?:^|[\r\n\s(\[])(?:([A-E])\s*[-:]?\s*k[iıİ]tap[cç][iıİ][gğ][iıİ]|k[iıİ]tap[cç][iıİ]k(?:\s*t[uü]r[uü])?\s*[:\-]?\s*([A-E])(?=$|[^A-Za-z0-9çğıöşüÇĞIÖŞÜ])|([A-E])\s*grubu(?=$|[^A-Za-z0-9çğıöşüÇĞIÖŞÜ]))/gi;

const NUMBERED_PAIR_REGEX =
  /(?:^|[^A-Za-z0-9çğıöşüÇĞIÖŞÜ])(\d{1,3})\s*(?:[-.):]|\s)\s*([A-Ea-e])(?=$|[^A-Za-z0-9çğıöşüÇĞIÖŞÜ])/g;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normTr(text) {
  const str = String(text || '');
  let mapped = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    mapped += TR_CHAR_MAP[ch] ?? ch;
  }
  return mapped
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getSectionChoices(sec) {
  if (Array.isArray(sec?.choices) && sec.choices.length > 0) {
    return sec.choices.map((c) => String(c).trim().toUpperCase());
  }
  const count = Math.max(2, Math.min(5, Number(sec?.choices_count ?? 4)));
  return ['A', 'B', 'C', 'D', 'E'].slice(0, count);
}

function buildSectionMatchers(sectionsSchema) {
  const pairs = [];
  const seen = new Set();

  for (const sec of sectionsSchema) {
    const key = String(sec.key);
    const nameNorm = normTr(String(sec.name ?? key));
    const keyNorm = normTr(key);
    const candidates = [nameNorm, keyNorm];

    if (Object.prototype.hasOwnProperty.call(DEFAULT_SECTION_ALIASES, key)) {
      candidates.push(...DEFAULT_SECTION_ALIASES[key]);
    } else {
      for (const [aliasKey, aliasList] of Object.entries(DEFAULT_SECTION_ALIASES)) {
        if (keyNorm.includes(aliasKey) || nameNorm.includes(aliasKey)) {
          candidates.push(...aliasList);
        }
      }
    }

    for (const token of nameNorm.split(/\s+/)) {
      if (token.length >= 4 && !STOP_TOKENS.has(token)) {
        candidates.push(token);
      }
    }

    for (const cand of candidates) {
      const cNorm = normTr(cand);
      const sig = `${cNorm}::${key}`;
      if (cNorm && !seen.has(sig)) {
        seen.add(sig);
        pairs.push([cNorm, key]);
      }
    }
  }

  pairs.sort((a, b) => b[0].length - a[0].length);
  return pairs;
}

function buildForeignSectionMatchers(sectionsSchema, ownMatchers) {
  const ownAliases = new Set(ownMatchers.map(([alias]) => alias));
  const ownKeys = new Set(sectionsSchema.map((s) => String(s.key)));
  const foreign = [];
  const seen = new Set();

  for (const [aliasKey, aliasList] of Object.entries(DEFAULT_SECTION_ALIASES)) {
    if (ownKeys.has(aliasKey)) continue;
    for (const alias of aliasList) {
      const cNorm = normTr(alias);
      if (cNorm && !ownAliases.has(cNorm) && !seen.has(cNorm)) {
        seen.add(cNorm);
        foreign.push(cNorm);
      }
    }
  }

  foreign.sort((a, b) => b.length - a.length);
  return foreign;
}

function splitColonMax1(str) {
  const m = /[:\-–—]/.exec(str);
  if (!m) return [str.trim(), ''];
  return [str.slice(0, m.index).trim(), str.slice(m.index + 1).trim()];
}

function stripQuestionCountTag(str) {
  return str.replace(/\(\s*\d+\s*soru\s*\)/gi, '');
}

function isForeignSectionHeader(line, foreignAliases) {
  const stripped = String(line || '').trim();
  if (!stripped || foreignAliases.length === 0) return false;

  const [headRaw, tailRaw] = splitColonMax1(stripped);
  const headNorm = normTr(stripQuestionCountTag(headRaw));
  const headAlpha = headNorm.replace(/^\d+\s+|\s+\d+$/g, '').trim();
  if (foreignAliases.includes(headAlpha) || foreignAliases.includes(headNorm)) {
    return true;
  }

  if (!tailRaw) {
    const lineNorm = normTr(stripQuestionCountTag(stripped));
    const lineAlpha = lineNorm.replace(/^\d+\s+|\s+\d+$/g, '').trim();
    if (lineAlpha.split(/\s+/).filter(Boolean).length <= 8 && foreignAliases.includes(lineAlpha)) {
      return true;
    }
  }
  return false;
}

function matchSectionHeader(line, matchers) {
  const stripped = String(line || '').trim();
  if (!stripped) return [null, ''];

  const [headRaw, tailRaw] = splitColonMax1(stripped);
  const headNorm = normTr(stripQuestionCountTag(headRaw));
  const headAlphaNorm = headNorm.replace(/^\d+\s+|\s+\d+$/g, '').trim();

  for (const [alias, secKey] of matchers) {
    if (headAlphaNorm === alias || headNorm === alias) {
      return [secKey, tailRaw];
    }
  }

  if (!tailRaw) {
    const lineNorm = normTr(stripQuestionCountTag(stripped));
    const lineAlpha = lineNorm.replace(/^\d+\s+|\s+\d+$/g, '').trim();
    const words = lineAlpha ? lineAlpha.split(/\s+/) : [];
    if (words.length <= 8) {
      for (const [alias, secKey] of matchers) {
        if (lineAlpha === alias || (alias.length >= 5 && lineAlpha.startsWith(`${alias} `))) {
          const mAfter = /\b1\s*[-.):\s]\s*[A-E]\b/i.exec(stripped);
          if (mAfter) {
            return [secKey, stripped.slice(mAfter.index)];
          }
          return [secKey, ''];
        }
      }
    }
  }

  if (tailRaw && headAlphaNorm.split(/\s+/).filter(Boolean).length <= 6) {
    for (const [alias, secKey] of matchers) {
      if (alias.length >= 4 && new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(headAlphaNorm)) {
        return [secKey, tailRaw];
      }
    }
  }

  return [null, line];
}

function findAllMatches(regex, text) {
  regex.lastIndex = 0;
  const out = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    out.push(m);
    if (m[0].length === 0) regex.lastIndex += 1;
  }
  return out;
}

function splitByBooklets(text) {
  const matches = findAllMatches(BOOKLET_REGEX, text);
  if (matches.length === 0) return [['A', text]];

  const segments = [];
  const prefix = text.slice(0, matches[0].index).trim();
  if (prefix) {
    NUMBERED_PAIR_REGEX.lastIndex = 0;
    if (NUMBERED_PAIR_REGEX.test(prefix)) {
      segments.push(['A', prefix]);
    }
  }

  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const code = (m[1] || m[2] || m[3] || 'A').toUpperCase();
    const start = m.index + m[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    if (body) segments.push([code, body]);
  }

  if (segments.length === 0) return [['A', text]];

  // Aynı kitapçık harfi birden fazla blokta geçerse (A KİTAPÇIĞI SAYISAL + A KİTAPÇIĞI SÖZEL) birleştir
  const merged = new Map();
  for (const [code, body] of segments) {
    if (!merged.has(code)) merged.set(code, []);
    merged.get(code).push(body);
  }
  return Array.from(merged.entries()).map(([code, parts]) => [code, parts.join('\n')]);
}

function extractAnswersFromBlock(blockText, warnings) {
  const numbered = new Map();
  const sequential = [];

  const lines = String(blockText || '')
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean);
  const consumed = new Set();

  // 1) Tablo formatı: "1 2 3 4 5" satırı + hemen altında "A B C D A" satırı
  let i = 0;
  while (i < lines.length - 1) {
    const lineNums = lines[i].replace(/^(?:soru(?:lar)?|no)\s*[:\-]?\s*/i, '');
    const lineAns = lines[i + 1].replace(/^(?:cevap(?:lar)?|anahtar)\s*[:\-]?\s*/i, '');

    const numTokens = lineNums.match(/\b\d{1,3}\b/g) || [];
    const numsOnly = /^[\d\s,;|.\-]+$/.test(lineNums.trim() || 'x');
    const ansTokens = lineAns.match(/\b[A-Ea-e]\b/g) || [];
    const ansOnly = /^[A-Ea-e\s,;|.\-]+$/.test(lineAns.trim() || 'x');

    if (numsOnly && ansOnly && numTokens.length >= 2 && ansTokens.length === numTokens.length) {
      for (let k = 0; k < numTokens.length; k += 1) {
        const qNo = Number.parseInt(numTokens[k], 10);
        if (qNo >= 1) numbered.set(qNo, ansTokens[k].toUpperCase());
      }
      consumed.add(i);
      consumed.add(i + 1);
      i += 2;
      continue;
    }
    i += 1;
  }

  // 2) Kalan satırlardan numaralı eşleşmeler ve ardışık şıklar
  lines.forEach((line, idx) => {
    if (consumed.has(idx)) return;

    const rangeMatch = /^\s*(\d{1,3})\s*[-–]\s*(\d{1,3})\s*[:.]\s*(.+)$/.exec(line);
    if (rangeMatch) {
      const startQ = Number.parseInt(rangeMatch[1], 10);
      const rest = rangeMatch[3];
      let letters = rest.match(/\b([A-Ea-e])\b/g) || [];
      if (letters.length === 0 && /^[A-Ea-e\s]+$/.test(rest.trim())) {
        letters = rest.replace(/\s+/g, '').split('');
      }
      letters.forEach((ch, offset) => {
        numbered.set(startQ + offset, ch.toUpperCase());
      });
      return;
    }

    const pairs = findAllMatches(NUMBERED_PAIR_REGEX, line);
    if (pairs.length > 0) {
      for (const m of pairs) {
        const qNo = Number.parseInt(m[1], 10);
        const ch = m[2].toUpperCase();
        if (qNo < 1) continue;
        if (numbered.has(qNo) && numbered.get(qNo) !== ch) {
          warnings.push(`Soru ${qNo} için birden fazla değer bulundu (${numbered.get(qNo)} -> ${ch}).`);
        }
        numbered.set(qNo, ch);
      }
      return;
    }

    const cleanedLine = line.replace(/^(?:cevap(?:lar)?|anahtar)\s*[:\-]?\s*/i, '').trim();
    if (!cleanedLine) return;

    if (/^[A-E]{5,}$/.test(cleanedLine)) {
      sequential.push(...cleanedLine.split(''));
      return;
    }

    const tokens = cleanedLine.split(/[\s,;.|/]+/).filter(Boolean);
    if (tokens.length > 0 && tokens.every((t) => /^[A-Ea-e]$/.test(t))) {
      if (tokens.length >= 2 || cleanedLine.includes(',')) {
        for (const t of tokens) sequential.push(t.toUpperCase());
      }
    }
  });

  return { numbered, sequential };
}

function assignToSection(sec, numbered, sequential, globalOffset, warnings) {
  const secKey = String(sec.key);
  const secName = String(sec.name ?? secKey);
  const qCount = Number(sec.question_count);
  const validChoices = new Set(getSectionChoices(sec));
  const result = {};

  let shift = 0;
  if (numbered.size > 0 && globalOffset > 0) {
    const keys = Array.from(numbered.keys());
    const minQ = Math.min(...keys);
    const maxQ = Math.max(...keys);
    if (minQ >= globalOffset + 1 && maxQ <= globalOffset + qCount) {
      shift = globalOffset;
    }
  }

  const sortedEntries = Array.from(numbered.entries()).sort((a, b) => a[0] - b[0]);
  for (const [rawQ, ch] of sortedEntries) {
    const localQ = rawQ - shift;
    if (localQ < 1 || localQ > qCount) {
      warnings.push(
        `'${secName}' dersi için soru numarası aralık dışında atlandı: ${rawQ} (beklenen 1-${qCount}).`
      );
      continue;
    }
    if (!validChoices.has(ch)) {
      warnings.push(
        `'${secName}' Soru ${localQ} için geçersiz şık '${ch}' atlandı (izin verilen: ${Array.from(validChoices).sort().join(', ')}).`
      );
      continue;
    }
    result[String(localQ)] = ch;
  }

  if (sequential.length > 0) {
    let nextQ = 1;
    for (const ch of sequential) {
      while (Object.prototype.hasOwnProperty.call(result, String(nextQ)) && nextQ <= qCount) {
        nextQ += 1;
      }
      if (nextQ > qCount) break;
      if (!validChoices.has(ch)) {
        warnings.push(`'${secName}' Soru ${nextQ} için geçersiz şık '${ch}' atlandı.`);
      } else {
        result[String(nextQ)] = ch;
      }
      nextQ += 1;
    }
  }

  return result;
}

function makeEmptyAnswers(sectionsSchema) {
  const secMap = {};
  for (const s of sectionsSchema) {
    secMap[String(s.key)] = {};
  }
  return { A: secMap };
}

/**
 * Metinden kitapçık ve ders bazlı cevap anahtarını ayrıştırır.
 */
export function parseAnswerKeyFromText(text, sectionsSchema) {
  if (!Array.isArray(sectionsSchema) || sectionsSchema.length === 0) {
    throw new Error('sectionsSchema boş olamaz.');
  }

  const rawText = String(text || '').trim();
  const rawPreview = rawText.replace(/\s+/g, ' ').slice(0, 500);
  const expectedPerBooklet = sectionsSchema.reduce((sum, s) => sum + Number(s.question_count || 0), 0);
  const warnings = [];

  if (!rawText) {
    warnings.push('Metin boş olduğu için cevap anahtarı çıkarılamadı.');
    return {
      answers: makeEmptyAnswers(sectionsSchema),
      parsed_count: 0,
      expected_count: expectedPerBooklet,
      warnings,
      raw_text_preview: '',
    };
  }

  const matchers = buildSectionMatchers(sectionsSchema);
  const foreignAliases = buildForeignSectionMatchers(sectionsSchema, matchers);
  const secByKey = new Map();
  const secOffsets = new Map();
  let runningOffset = 0;

  for (const s of sectionsSchema) {
    const k = String(s.key);
    secByKey.set(k, s);
    secOffsets.set(k, runningOffset);
    runningOffset += Number(s.question_count || 0);
  }

  const bookletSegments = splitByBooklets(rawText);
  const answers = {};

  for (const [bookletCode, segText] of bookletSegments) {
    if (!answers[bookletCode]) {
      answers[bookletCode] = {};
      for (const s of sectionsSchema) {
        answers[bookletCode][String(s.key)] = {};
      }
    }
    const bookletMap = answers[bookletCode];

    const sectionChunks = [];
    let currentSecKey = null;
    let currentLines = [];
    let sawAnySectionHeader = false;

    for (const line of segText.split(/\r?\n/)) {
      const [matchedKey, remainder] = matchSectionHeader(line, matchers);
      if (matchedKey !== null) {
        sawAnySectionHeader = true;
        if (currentSecKey !== null && currentSecKey !== '__SKIP__') {
          sectionChunks.push([currentSecKey, currentLines]);
        }
        currentSecKey = matchedKey;
        currentLines = remainder ? [remainder] : [];
      } else if (isForeignSectionHeader(line, foreignAliases)) {
        sawAnySectionHeader = true;
        if (currentSecKey !== null && currentSecKey !== '__SKIP__') {
          sectionChunks.push([currentSecKey, currentLines]);
        }
        currentSecKey = '__SKIP__';
        currentLines = [];
      } else if (currentSecKey !== '__SKIP__') {
        currentLines.push(line);
      }
    }

    if (currentSecKey !== null && currentSecKey !== '__SKIP__') {
      sectionChunks.push([currentSecKey, currentLines]);
    }

    if (sectionChunks.length > 0) {
      for (const [secKey, secLines] of sectionChunks) {
        const blockText = secLines.join('\n');
        const { numbered, sequential } = extractAnswersFromBlock(blockText, warnings);
        const secDict = assignToSection(
          secByKey.get(secKey),
          numbered,
          sequential,
          secOffsets.get(secKey),
          warnings
        );
        Object.assign(bookletMap[secKey], secDict);
      }
    } else if (!sawAnySectionHeader) {
      const { numbered, sequential } = extractAnswersFromBlock(segText, warnings);
      const combinedGlobal = new Map(numbered);
      if (sequential.length > 0) {
        let nextG = 1;
        for (const ch of sequential) {
          while (combinedGlobal.has(nextG) && nextG <= expectedPerBooklet) {
            nextG += 1;
          }
          if (nextG > expectedPerBooklet) break;
          combinedGlobal.set(nextG, ch);
          nextG += 1;
        }
      }

      let offset = 0;
      for (const sec of sectionsSchema) {
        const secKey = String(sec.key);
        const qCount = Number(sec.question_count);
        const validChoices = new Set(getSectionChoices(sec));
        for (let localQ = 1; localQ <= qCount; localQ += 1) {
          const gNum = offset + localQ;
          if (combinedGlobal.has(gNum)) {
            const ch = combinedGlobal.get(gNum);
            if (validChoices.has(ch)) {
              bookletMap[secKey][String(localQ)] = ch;
            } else {
              warnings.push(
                `Soru ${gNum} (${sec.name ?? secKey}) için geçersiz şık '${ch}' atlandı.`
              );
            }
          }
        }
        offset += qCount;
      }

      const extraNums = Array.from(combinedGlobal.keys())
        .filter((q) => q > expectedPerBooklet || q < 1)
        .sort((a, b) => a - b);
      if (extraNums.length > 0) {
        warnings.push(
          `Şablon toplam soru sayısının (${expectedPerBooklet}) dışındaki soru numaraları atlandı: ${extraNums.slice(0, 10).join(', ')}`
        );
      }
    }
  }

  if (Object.keys(answers).length === 0) {
    Object.assign(answers, makeEmptyAnswers(sectionsSchema));
  }

  let parsedCount = 0;
  for (const bookletDict of Object.values(answers)) {
    for (const secAnswers of Object.values(bookletDict)) {
      parsedCount += Object.keys(secAnswers).length;
    }
  }
  const expectedCount = expectedPerBooklet * Math.max(1, Object.keys(answers).length);

  if (parsedCount === 0) {
    warnings.push('Metinden geçerli bir cevap anahtarı eşleşmesi çıkarılamadı.');
  } else if (parsedCount < expectedCount) {
    warnings.push(`Beklenen ${expectedCount} sorudan ${parsedCount} tanesi ayrıştırıldı.`);
  }

  return {
    answers,
    parsed_count: parsedCount,
    expected_count: expectedCount,
    warnings,
    raw_text_preview: rawPreview,
  };
}

// ============================================================================
// SAF JS CANVAS ÇOKLU FONT GLİF SINIFLANDIRICI & TABLO OKUYUCU
// ============================================================================

let FONT_TEMPLATE_CACHE = null;

function normalizeGlyphBoxFromUint8(crop, w, h, size = 28) {
  if (w <= 0 || h <= 0) return null;
  const inner = size - 4;
  const scale = Math.min(inner / w, inner / h);
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const out = new Float32Array(size * size);
  const y0 = Math.floor((size - nh) / 2);
  const x0 = Math.floor((size - nw) / 2);

  // En-boy oranı korunarak bilinear yeniden örnekleme
  for (let dy = 0; dy < nh; dy += 1) {
    const sy = ((dy + 0.5) * h) / nh - 0.5;
    const sy0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
    const sy1 = Math.max(0, Math.min(h - 1, sy0 + 1));
    const fy = Math.max(0, sy - sy0);

    for (let dx = 0; dx < nw; dx += 1) {
      const sx = ((dx + 0.5) * w) / nw - 0.5;
      const sx0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
      const sx1 = Math.max(0, Math.min(w - 1, sx0 + 1));
      const fx = Math.max(0, sx - sx0);

      const v00 = crop[sy0 * w + sx0];
      const v10 = crop[sy0 * w + sx1];
      const v01 = crop[sy1 * w + sx0];
      const v11 = crop[sy1 * w + sx1];
      const val = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;

      out[(y0 + dy) * size + (x0 + dx)] = val;
    }
  }

  let sum = 0;
  for (let i = 0; i < out.length; i += 1) sum += out[i];
  const mean = sum / out.length;

  let sqSum = 0;
  for (let i = 0; i < out.length; i += 1) {
    const d = out[i] - mean;
    sqSum += d * d;
  }
  const std = Math.sqrt(sqSum / out.length);
  if (std < 1e-4) return null;

  for (let i = 0; i < out.length; i += 1) {
    out[i] = (out[i] - mean) / std;
  }
  return out;
}

function getGlyphTemplates() {
  if (FONT_TEMPLATE_CACHE !== null) return FONT_TEMPLATE_CACHE;

  const chars = 'ABCDE0123456789'.split('');
  const fonts = ['Segoe UI', 'Calibri', 'Arial', 'Tahoma'];
  const specs = [];
  for (const fontName of fonts) {
    for (const weight of ['400', '700']) {
      for (const fsize of [22, 36]) {
        specs.push(`${weight} ${fsize}px "${fontName}", sans-serif`);
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const cache = {};
  for (const ch of chars) cache[ch] = [];

  for (const ch of chars) {
    for (const fontSpec of specs) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = fontSpec;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(ch, 12, 8);

      const { data } = ctx.getImageData(0, 0, 64, 64);
      let minX = 64;
      let maxX = -1;
      let minY = 64;
      let maxY = -1;

      for (let y = 0; y < 64; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          if (data[(y * 64 + x) * 4] > 95) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX < minX || maxY < minY) continue;
      const cw = maxX - minX + 1;
      const chH = maxY - minY + 1;
      const crop = new Uint8Array(cw * chH);
      for (let yy = 0; yy < chH; yy += 1) {
        for (let xx = 0; xx < cw; xx += 1) {
          crop[yy * cw + xx] = data[((minY + yy) * 64 + (minX + xx)) * 4];
        }
      }
      const norm = normalizeGlyphBoxFromUint8(crop, cw, chH, 28);
      if (norm) cache[ch].push(norm);
    }
  }

  FONT_TEMPLATE_CACHE = cache;
  return cache;
}

function matchGlyph(crop, cw, chH, templates) {
  const norm = normalizeGlyphBoxFromUint8(crop, cw, chH, 28);
  if (!norm) return { ch: '', score: 0.0, isDigit: false };

  let bestLetter = '';
  let bestLetterScore = -1.0;
  let bestDigitScore = -1.0;

  for (const [ch, tmpls] of Object.entries(templates)) {
    if (!tmpls || tmpls.length === 0) continue;
    let chScore = -1.0;
    for (let t = 0; t < tmpls.length; t += 1) {
      const tmpl = tmpls[t];
      let dot = 0;
      for (let i = 0; i < 784; i += 1) dot += norm[i] * tmpl[i];
      const corr = dot / 784;
      if (corr > chScore) chScore = corr;
    }
    if ('ABCDE'.includes(ch)) {
      if (chScore > bestLetterScore) {
        bestLetterScore = chScore;
        bestLetter = ch;
      }
    } else if (chScore > bestDigitScore) {
      bestDigitScore = chScore;
    }
  }

  const isDigit = bestDigitScore > bestLetterScore + 0.05 && bestLetterScore < 0.72;
  return { ch: bestLetter, score: bestLetterScore, isDigit };
}

function dilateBinaryRadius(src, w, h, radius) {
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * w;
    let count = 0;
    for (let x = 0; x <= Math.min(radius, w - 1); x += 1) {
      count += src[rowOff + x];
    }
    for (let x = 0; x < w; x += 1) {
      horiz[rowOff + x] = count > 0 ? 1 : 0;
      const addIdx = x + radius + 1;
      const remIdx = x - radius;
      if (addIdx < w) count += src[rowOff + addIdx];
      if (remIdx >= 0) count -= src[rowOff + remIdx];
    }
  }

  const dst = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let count = 0;
    for (let y = 0; y <= Math.min(radius, h - 1); y += 1) {
      count += horiz[y * w + x];
    }
    for (let y = 0; y < h; y += 1) {
      dst[y * w + x] = count > 0 ? 1 : 0;
      const addY = y + radius + 1;
      const remY = y - radius;
      if (addY < h) count += horiz[addY * w + x];
      if (remY >= 0) count -= horiz[remY * w + x];
    }
  }
  return dst;
}

/**
 * Renkli tablo görsellerindeki beyaz hücrelerden A-E cevap satırlarını (y, metin) çıkarır.
 */
export function extractTableAnswerRowsFromCanvas(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  if (h < 40 || w < 40) return [];

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, w, h);
  const total = w * h;

  const sat = new Uint8Array(total);
  const gray = new Uint8Array(total);
  const whiteBg = new Uint8Array(total);
  const valArr = new Uint8Array(total);

  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const s = maxC === 0 ? 0 : Math.round(((maxC - minC) * 255) / maxC);
    sat[i] = s;
    valArr[i] = maxC;
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (s < 50 && maxC >= 200) whiteBg[i] = 1;
  }

  const bgDilated = dilateBinaryRadius(whiteBg, w, h, 5);
  const darkInk = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = maxC - minC;
    if (valArr[i] < 170 && (sat[i] < 80 || chroma < 55) && bgDilated[i] > 0) {
      darkInk[i] = 1;
    }
  }

  // 8-bağlantılı bileşen analizi (BFS)
  const visited = new Uint8Array(total);
  const queue = new Int32Array(Math.min(total, 65536));
  const templates = getGlyphTemplates();

  const minChH = Math.max(8, Math.round(h * 0.008));
  const maxChH = Math.max(48, Math.round(h * 0.065));
  const maxChW = Math.max(42, Math.round(w * 0.050));

  const candidates = [];

  for (let startIdx = 0; startIdx < total; startIdx += 1) {
    if (!darkInk[startIdx] || visited[startIdx]) continue;

    let qHead = 0;
    let qTail = 0;
    visited[startIdx] = 1;
    queue[qTail++] = startIdx;

    let minX = startIdx % w;
    let maxX = minX;
    let minY = Math.floor(startIdx / w);
    let maxY = minY;
    let sumX = 0;
    let sumY = 0;
    let area = 0;

    while (qHead < qTail) {
      const idx = queue[qHead++];
      const px = idx % w;
      const py = (idx - px) / w;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      sumX += px;
      sumY += py;
      area += 1;

      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = ny * w + nx;
          if (darkInk[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            if (qTail < queue.length) {
              queue[qTail++] = nIdx;
            }
          }
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bh < minChH || bh > maxChH || bw < 4 || bw > maxChW) continue;
    const aspect = bw / bh;
    if (aspect < 0.25 || aspect > 1.75) continue;
    if (area < 12 || area > bw * bh * 0.92) continue;

    // Çevre 3px kutusundaki arka plan piksellerinin %85 persentil doygunluğu düşük (beyaz hücre) olmalı
    const px0 = Math.max(0, minX - 3);
    const py0 = Math.max(0, minY - 3);
    const px1 = Math.min(w - 1, maxX + 3);
    const py1 = Math.min(h - 1, maxY + 3);
    const patchSats = [];
    for (let yy = py0; yy <= py1; yy += 1) {
      for (let xx = px0; xx <= px1; xx += 1) {
        const pIdx = yy * w + xx;
        if (valArr[pIdx] >= 140) {
          patchSats.push(sat[pIdx]);
        }
      }
    }
    if (patchSats.length === 0) continue;
    patchSats.sort((a, b) => a - b);
    const p85 = patchSats[Math.min(patchSats.length - 1, Math.floor(0.85 * (patchSats.length - 1)))];
    if (p85 > 65.0) continue;

    // Ters çevrilmiş kontrast-normalize glif kırpımı
    const crop = new Uint8Array(bw * bh);
    let pMin = 255;
    let pMax = 0;
    for (let yy = 0; yy < bh; yy += 1) {
      for (let xx = 0; xx < bw; xx += 1) {
        const inv = 255 - gray[(minY + yy) * w + (minX + xx)];
        crop[yy * bw + xx] = inv;
        if (inv < pMin) pMin = inv;
        if (inv > pMax) pMax = inv;
      }
    }
    if (pMax > pMin) {
      const span = 255.0 / (pMax - pMin);
      for (let k = 0; k < crop.length; k += 1) {
        crop[k] = Math.round((crop[k] - pMin) * span);
      }
    }

    const { ch, score, isDigit } = matchGlyph(crop, bw, bh, templates);
    candidates.push({
      cx: sumX / area,
      cy: sumY / area,
      h: bh,
      ch,
      score,
      isDigit,
    });
  }

  if (candidates.length < 4) return [];

  candidates.sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const cand of candidates) {
    let placed = false;
    for (const r of rows) {
      const refY = r.reduce((s, it) => s + it.cy, 0) / r.length;
      const refH = r.reduce((s, it) => s + it.h, 0) / r.length;
      if (Math.abs(cand.cy - refY) <= Math.max(7.0, 0.58 * refH)) {
        r.push(cand);
        placed = true;
        break;
      }
    }
    if (!placed) rows.push([cand]);
  }

  const answerRows = [];
  for (const r of rows) {
    if (r.length < 4) continue;
    r.sort((a, b) => a.cx - b.cx);
    const avgScore = r.reduce((s, it) => s + it.score, 0) / r.length;
    const digitCnt = r.filter((it) => it.isDigit).length;
    if (digitCnt > r.length * 0.35 || avgScore < 0.52) continue;

    const letters = r
      .filter((it) => 'ABCDE'.includes(it.ch) && it.score >= 0.42)
      .map((it) => it.ch);
    if (letters.length >= 4) {
      const rowY = r.reduce((s, it) => s + it.cy, 0) / r.length;
      answerRows.push([rowY, letters.join(' ')]);
    }
  }

  return answerRows;
}

function isOcrHeaderLine(text) {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    const alpha = tok.replace(/[^A-Za-zçğıöşüÇĞIÖŞÜ]/g, '');
    if (alpha.length >= 4 && /[^A-Ea-e]/.test(alpha)) {
      return true;
    }
  }
  return false;
}

async function extractTesseractLines(canvas) {
  const tesseract = typeof window !== 'undefined' ? window.Tesseract : null;
  if (!tesseract || typeof tesseract.recognize !== 'function') return [];

  try {
    let res;
    try {
      res = await tesseract.recognize(canvas, 'tur+eng');
    } catch {
      res = await tesseract.recognize(canvas, 'eng');
    }
    const lines = res?.data?.lines || [];
    const out = [];
    for (const ln of lines) {
      const txt = String(ln?.text || '').replace(/[\r\n]+/g, ' ').trim();
      const bbox = ln?.bbox;
      if (txt && bbox) {
        const cy = (Number(bbox.y0 || 0) + Number(bbox.y1 || 0)) / 2;
        out.push([cy, txt]);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function extractAnswerKeyTextFromCanvas(canvas) {
  const rawTableRows = extractTableAnswerRowsFromCanvas(canvas);
  const ocrLines = await extractTesseractLines(canvas);

  const headerYs = ocrLines.filter(([, otxt]) => isOcrHeaderLine(otxt)).map(([oy]) => oy);
  const tableRows = rawTableRows.filter(
    ([ty]) => !headerYs.some((hy) => Math.abs(ty - hy) <= 18.0)
  );

  if (ocrLines.length === 0 && tableRows.length === 0) {
    return '';
  }

  const mergedEntries = [];

  for (const [oy, otxt] of ocrLines) {
    const tokens = otxt.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const isHeader = isOcrHeaderLine(otxt);
    const nearTableSameRow = tableRows.some(([ty]) => Math.abs(oy - ty) <= 24.0);
    const nearTableBelow = tableRows.some(([ty]) => ty - oy >= 0 && ty - oy <= 45.0);
    const onlyShortOrNum = tokens.every((tok) =>
      /^([A-Ea-e]{1,6}|[0-9]{1,3})$/.test(tok.replace(/[^A-Za-z0-9]/g, '') || '_')
    );
    const onlyNumbers = tokens.every((tok) => /^\d+$/.test(tok));

    if (!isHeader && nearTableSameRow && onlyShortOrNum) continue;
    if (!isHeader && nearTableBelow && onlyNumbers) continue;
    mergedEntries.push([oy, 0, otxt]);
  }

  for (const [ty, ttxt] of tableRows) {
    mergedEntries.push([ty, 1, ttxt]);
  }

  mergedEntries.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return mergedEntries
    .map((item) => item[2])
    .filter((s) => s && s.trim())
    .join('\n');
}

async function loadImageBlobToCanvas(fileOrBlob) {
  if (typeof HTMLCanvasElement !== 'undefined' && fileOrBlob instanceof HTMLCanvasElement) {
    return fileOrBlob;
  }

  const url =
    typeof fileOrBlob === 'string'
      ? fileOrBlob
      : URL.createObjectURL(fileOrBlob instanceof Blob ? fileOrBlob : new Blob([fileOrBlob]));

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Görsel yüklenemedi.'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return canvas;
  } finally {
    if (typeof fileOrBlob !== 'string') {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
}

async function toUint8Array(fileOrBytes) {
  if (fileOrBytes instanceof Uint8Array) return fileOrBytes;
  if (fileOrBytes instanceof ArrayBuffer) return new Uint8Array(fileOrBytes);
  if (typeof Blob !== 'undefined' && fileOrBytes instanceof Blob) {
    const ab = await fileOrBytes.arrayBuffer();
    return new Uint8Array(ab);
  }
  if (ArrayBuffer.isView(fileOrBytes)) {
    return new Uint8Array(fileOrBytes.buffer, fileOrBytes.byteOffset, fileOrBytes.byteLength);
  }
  throw new Error('Geçersiz PDF veri biçimi.');
}

function extractPagePiecesFromPdfItems(items) {
  const pieces = [];
  for (const item of items || []) {
    const str = String(item.str || '').replace(/[\r\n]+/g, ' ').trim();
    if (!str) continue;
    const tm = item.transform || [1, 0, 0, 1, 0, 0];
    const x = Number(tm[4] ?? 0);
    const y = Number(tm[5] ?? 0);
    const rawH = Number(item.height ?? Math.hypot(Number(tm[2] || 0), Number(tm[3] || 10))) || 10;
    const h = rawH >= 4 && rawH <= 72 ? rawH : 10;
    const rawW = Number(item.width ?? 0);
    const w = rawW > 0 ? rawW : Math.max(4, str.length * h * 0.54);
    pieces.push({ x, y, w, cx: x + w * 0.5, h, str });
  }
  return pieces;
}

function groupPdfPiecesToLines(pieces) {
  const ordered = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const p of ordered) {
    let placed = false;
    for (const line of lines) {
      if (Math.abs(p.y - line.y) <= 4.5) {
        line.items.push(p);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lines.push({ y: p.y, items: [p] });
    }
  }
  lines.sort((a, b) => b.y - a.y);
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function clusterPdfLineItems(lineItems) {
  const clusters = [];
  for (const it of lineItems) {
    const xStart = Number(it.x);
    const xEnd = xStart + Number(it.w);
    const hVal = Number(it.h);
    if (clusters.length > 0) {
      const prev = clusters[clusters.length - 1];
      const gap = xStart - prev.xEnd;
      const mergeThresh = Math.max(4.0, 0.55 * Math.max(prev.h, hVal));
      if (gap <= mergeThresh) {
        prev.xEnd = Math.max(prev.xEnd, xEnd);
        prev.cx = (prev.x + prev.xEnd) * 0.5;
        prev.h = Math.max(prev.h, hVal);
        prev.text = `${prev.text} ${it.str}`.trim();
        continue;
      }
    }
    clusters.push({
      x: xStart,
      xEnd,
      cx: (xStart + xEnd) * 0.5,
      h: hVal,
      text: it.str,
    });
  }
  return clusters;
}

function matchAnySubject(text, matchers, foreignAliases) {
  const [secKey, remainder] = matchSectionHeader(text, matchers);
  if (secKey !== null) {
    return [secKey, remainder];
  }
  if (isForeignSectionHeader(text, foreignAliases)) {
    return ['__SKIP__', ''];
  }
  return [null, text];
}

function extractPagesSpatialStructured(pagesItems, sectionsSchema) {
  const matchers = buildSectionMatchers(sectionsSchema);
  const foreignAliases = buildForeignSectionMatchers(sectionsSchema, matchers);
  const secByKey = new Map(sectionsSchema.map((s) => [String(s.key), s]));

  let bookletRegions = [[-Infinity, Infinity, 'A']];
  let sectionRegionsByBooklet = new Map();

  const bookletOrder = [];
  const bookletSecOrder = new Map();
  const buckets = new Map();
  const headerLabels = new Map();
  const foreignSeenByBooklet = new Map();

  const bucketKey = (bk, sk) => `${bk}\u0000${sk}`;

  function recordBooklet(bk) {
    if (!bookletOrder.includes(bk)) bookletOrder.push(bk);
  }

  function recordSection(bk, sk, label) {
    recordBooklet(bk);
    if (sk === '__SKIP__') {
      if (!foreignSeenByBooklet.has(bk)) foreignSeenByBooklet.set(bk, []);
      const flist = foreignSeenByBooklet.get(bk);
      if (label && !flist.includes(label)) flist.push(label);
      return;
    }
    if (!bookletSecOrder.has(bk)) bookletSecOrder.set(bk, []);
    const slist = bookletSecOrder.get(bk);
    if (!slist.includes(sk)) slist.push(sk);
    const bKey = bucketKey(bk, sk);
    if (!headerLabels.has(bKey) && label) headerLabels.set(bKey, label);
    if (!buckets.has(bKey)) buckets.set(bKey, []);
  }

  function findBooklet(cx) {
    for (const [bx0, bx1, code] of bookletRegions) {
      if (cx >= bx0 && cx < bx1) return code;
    }
    return bookletRegions[bookletRegions.length - 1][2];
  }

  function findSection(bk, cx) {
    const regs = sectionRegionsByBooklet.get(bk);
    if (!regs || regs.length === 0) return '__UNASSIGNED__';
    for (const [sx0, sx1, sk] of regs) {
      if (cx >= sx0 && cx < sx1) return sk;
    }
    return regs[regs.length - 1][2];
  }

  function appendLineToBucket(bk, sk, lineText) {
    const bKey = bucketKey(bk, sk);
    if (!buckets.has(bKey)) buckets.set(bKey, []);
    buckets.get(bKey).push(lineText);
  }

  for (const items of pagesItems) {
    const pieces = extractPagePiecesFromPdfItems(items);
    if (pieces.length === 0) continue;

    const lines = groupPdfPiecesToLines(pieces);
    for (const line of lines) {
      let clusters = clusterPdfLineItems(line.items);
      if (clusters.length === 0) continue;

      // 1) Kitapçık başlığı satırı tespiti
      const bkMatches = [];
      for (let cIdx = 0; cIdx < clusters.length; cIdx += 1) {
        const cl = clusters[cIdx];
        const ms = findAllMatches(BOOKLET_REGEX, cl.text);
        if (ms.length === 0) continue;
        const tlen = Math.max(1, cl.text.length);
        const cw = cl.xEnd - cl.x;
        for (const m of ms) {
          const code = (m[1] || m[2] || m[3] || 'A').toUpperCase();
          const mcx =
            ms.length === 1
              ? cl.cx
              : cl.x + (((m.index + (m.index + m[0].length)) * 0.5) / tlen) * cw;
          bkMatches.push({ cx: mcx, code, cIdx, start: m.index, end: m.index + m[0].length });
        }
      }

      if (bkMatches.length > 0) {
        bkMatches.sort((a, b) => a.cx - b.cx);
        if (bkMatches.length >= 2) {
          const newRegs = [];
          for (let i = 0; i < bkMatches.length; i += 1) {
            const bx0 = i === 0 ? -Infinity : (bkMatches[i - 1].cx + bkMatches[i].cx) * 0.5;
            const bx1 =
              i === bkMatches.length - 1
                ? Infinity
                : (bkMatches[i].cx + bkMatches[i + 1].cx) * 0.5;
            newRegs.push([bx0, bx1, bkMatches[i].code]);
          }
          bookletRegions = newRegs;
        } else {
          bookletRegions = [[-Infinity, Infinity, bkMatches[0].code]];
        }
        sectionRegionsByBooklet = new Map();

        const remainingClusters = [];
        for (let cIdx = 0; cIdx < clusters.length; cIdx += 1) {
          const cl = clusters[cIdx];
          const spans = bkMatches
            .filter((bm) => bm.cIdx === cIdx)
            .sort((a, b) => a.start - b.start);
          if (spans.length > 0) {
            const parts = [];
            let pos = 0;
            for (const sp of spans) {
              parts.push(cl.text.slice(pos, sp.start));
              pos = sp.end;
            }
            parts.push(cl.text.slice(pos));
            const rem = parts
              .join(' ')
              .replace(/^[\s:\-–—•]+|[\s:\-–—•]+$/g, '')
              .trim();
            if (rem) {
              const [mSk] = matchAnySubject(rem, matchers, foreignAliases);
              if (mSk !== null) remainingClusters.push({ ...cl, text: rem });
            }
          } else {
            const [mSk] = matchAnySubject(cl.text, matchers, foreignAliases);
            if (mSk !== null) remainingClusters.push(cl);
          }
        }
        if (remainingClusters.length === 0) continue;
        clusters = remainingClusters;
      }

      // 2) Ders başlığı satırı tespiti (tekli veya yan yana çok sütunlu)
      const subjMatches = [];
      for (let cIdx = 0; cIdx < clusters.length; cIdx += 1) {
        const cl = clusters[cIdx];
        const [sk, rem] = matchAnySubject(cl.text, matchers, foreignAliases);
        if (sk !== null) {
          let label;
          if (sk === '__SKIP__') {
            label = cl.text;
          } else {
            const secName = String(secByKey.get(sk)?.name || sk);
            label = /[:\-–—]/.test(secName) ? sk : secName;
          }
          subjMatches.push({ cIdx, sk, rem, label });
        }
      }

      if (subjMatches.length > 0) {
        const byBk = new Map();
        for (const sm of subjMatches) {
          const cl = clusters[sm.cIdx];
          const bk = findBooklet(cl.cx);
          if (!byBk.has(bk)) byBk.set(bk, []);
          byBk.get(bk).push({ ...sm, hcx: cl.cx });
        }

        for (const [bk, itemsList] of byBk.entries()) {
          itemsList.sort((a, b) => a.hcx - b.hcx);
          let bkMin = -Infinity;
          let bkMax = Infinity;
          for (const [bx0, bx1, bcode] of bookletRegions) {
            if (bcode === bk && itemsList[0].hcx >= bx0 && itemsList[0].hcx < bx1) {
              bkMin = bx0;
              bkMax = bx1;
              break;
            }
          }

          const secRegs = [];
          for (let i = 0; i < itemsList.length; i += 1) {
            const it = itemsList[i];
            const sx0 = i === 0 ? bkMin : (itemsList[i - 1].hcx + it.hcx) * 0.5;
            const sx1 = i === itemsList.length - 1 ? bkMax : (it.hcx + itemsList[i + 1].hcx) * 0.5;
            secRegs.push([sx0, sx1, it.sk]);
            recordSection(bk, it.sk, it.label);
            if (it.rem && it.sk !== '__SKIP__') {
              appendLineToBucket(bk, it.sk, it.rem);
            }
          }
          sectionRegionsByBooklet.set(bk, secRegs);
        }

        const matchedCidxs = new Set(subjMatches.map((sm) => sm.cIdx));
        const lineBuckets = new Map();
        for (let cIdx = 0; cIdx < clusters.length; cIdx += 1) {
          if (matchedCidxs.has(cIdx)) continue;
          const cl = clusters[cIdx];
          const bk = findBooklet(cl.cx);
          const sk = findSection(bk, cl.cx);
          if (sk !== '__SKIP__' && sk !== '__UNASSIGNED__') {
            const bKey = bucketKey(bk, sk);
            if (!lineBuckets.has(bKey)) lineBuckets.set(bKey, [bk, sk, []]);
            lineBuckets.get(bKey)[2].push(cl.text);
          }
        }
        for (const [, [bk, sk, parts]] of lineBuckets.entries()) {
          appendLineToBucket(bk, sk, parts.join(' '));
        }
        continue;
      }

      // 3) Normal içerik satırı
      const lineBuckets = new Map();
      for (const cl of clusters) {
        const bk = findBooklet(cl.cx);
        const sk = findSection(bk, cl.cx);
        if (sk === '__SKIP__') continue;
        recordBooklet(bk);
        const bKey = bucketKey(bk, sk);
        if (!lineBuckets.has(bKey)) lineBuckets.set(bKey, [bk, sk, []]);
        lineBuckets.get(bKey)[2].push(cl.text);
      }
      for (const [, [bk, sk, parts]] of lineBuckets.entries()) {
        appendLineToBucket(bk, sk, parts.join(' '));
      }
    }
  }

  const outLines = [];
  for (const bk of bookletOrder) {
    outLines.push(`${bk} KİTAPÇIĞI`);
    const ownSecs = (bookletSecOrder.get(bk) || []).filter(
      (sk) => sk !== '__UNASSIGNED__' && sk !== '__SKIP__'
    );
    if (ownSecs.length > 0) {
      for (const sk of ownSecs) {
        const bKey = bucketKey(bk, sk);
        outLines.push(headerLabels.get(bKey) || sk);
        const lines = buckets.get(bKey) || [];
        for (const ln of lines) outLines.push(ln);
      }
    } else if ((foreignSeenByBooklet.get(bk) || []).length > 0) {
      for (const flabel of foreignSeenByBooklet.get(bk)) {
        outLines.push(flabel);
      }
    } else {
      const lines = buckets.get(bucketKey(bk, '__UNASSIGNED__')) || [];
      for (const ln of lines) outLines.push(ln);
    }
  }

  return outLines.join('\n').trim();
}

function extractVisualLinesFromPdfItems(items) {
  const pieces = [];
  for (const item of items || []) {
    const str = String(item.str || '').replace(/[\r\n]+/g, ' ').trim();
    if (!str) continue;
    const tm = item.transform || [1, 0, 0, 1, 0, 0];
    const x = Number(tm[4] ?? 0);
    const y = Number(tm[5] ?? 0);
    const w = Number(item.width ?? 0);
    const h = Number(item.height ?? Math.abs(tm[3] ?? 10)) || 10;
    pieces.push({ x, y, w, h, str });
  }

  if (pieces.length === 0) return '';

  // Görsel sıra: yukarıdan aşağıya (-y), aynı satırda soldan sağa (+x)
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const p of pieces) {
    let placed = false;
    for (const line of lines) {
      if (Math.abs(p.y - line.y) <= 4.5) {
        line.items.push(p);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lines.push({ y: p.y, items: [p] });
    }
  }

  lines.sort((a, b) => b.y - a.y);

  const rendered = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let joined = '';
    let prevEnd = null;
    let prevH = 10;
    for (const it of line.items) {
      if (prevEnd === null) {
        joined = it.str;
      } else {
        const gap = it.x - prevEnd;
        const tight = it.w > 0 && gap < Math.max(1.2, prevH * 0.16);
        joined += tight ? it.str : ` ${it.str}`;
      }
      prevEnd = it.w > 0 ? it.x + it.w : null;
      prevH = it.h;
    }
    const clean = joined.trim();
    if (clean) rendered.push(clean);
  }

  return rendered.join('\n');
}

/**
 * PDF dosyasından (window.pdfjsLib) görsel koordinat sırasıyla metin çıkarıp ayrıştırır.
 * Metin yoksa taranmış PDF sayfalarını canvas'a çizerek görsel okuyucuya yönlendirir.
 */
export async function parseAnswerKeyFromPdf(fileOrBytes, sectionsSchema) {
  if (!Array.isArray(sectionsSchema) || sectionsSchema.length === 0) {
    throw new Error('sectionsSchema boş olamaz.');
  }
  const expectedCount = sectionsSchema.reduce((sum, s) => sum + Number(s.question_count || 0), 0);

  if (!fileOrBytes || (fileOrBytes.size !== undefined && fileOrBytes.size === 0)) {
    return {
      answers: makeEmptyAnswers(sectionsSchema),
      parsed_count: 0,
      expected_count: expectedCount,
      warnings: ['Boş PDF dosyası gönderildi.'],
      raw_text_preview: '',
    };
  }

  const pdfjsLib =
    (typeof window !== 'undefined' && window.pdfjsLib) ||
    (typeof globalThis !== 'undefined' && globalThis.pdfjsLib);
  if (!pdfjsLib || typeof pdfjsLib.getDocument !== 'function') {
    throw new Error('PDF.js kütüphanesi yüklenemedi. Sayfayı yenileyin veya önbelleği kontrol edin.');
  }

  let pdf;
  try {
    const data = await toUint8Array(fileOrBytes);
    pdf = await pdfjsLib.getDocument({ data }).promise;
  } catch (err) {
    return {
      answers: makeEmptyAnswers(sectionsSchema),
      parsed_count: 0,
      expected_count: expectedCount,
      warnings: [`PDF dosyası okunamadı: ${err?.message || err}`],
      raw_text_preview: '',
    };
  }

  const pageTexts = [];
  const pagesItems = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const items = tc?.items || [];
    pagesItems.push(items);
    const pageStr = extractVisualLinesFromPdfItems(items);
    if (pageStr) pageTexts.push(pageStr);
  }

  const combinedText = pageTexts.join('\n').trim();
  if (combinedText) {
    const visualRes = parseAnswerKeyFromText(combinedText, sectionsSchema);
    const spatialText = extractPagesSpatialStructured(pagesItems, sectionsSchema);
    if (spatialText) {
      const spatialRes = parseAnswerKeyFromText(spatialText, sectionsSchema);
      if (
        spatialRes.parsed_count > visualRes.parsed_count ||
        (spatialRes.parsed_count === visualRes.parsed_count &&
          spatialRes.warnings.length < visualRes.warnings.length)
      ) {
        if (spatialRes.parsed_count > 0) {
          return spatialRes;
        }
      }
    }
    if (visualRes.parsed_count > 0) {
      return visualRes;
    }
  }

  // Taranmış (görsel tabanlı) PDF fallback: sayfaları canvas'a render edip glif/OCR okuyucuyu çalıştır
  const ocrPageTexts = [];
  const maxPages = Math.min(pdf.numPages, 6);
  for (let p = 1; p <= maxPages; p += 1) {
    try {
      const page = await pdf.getPage(p);
      const vp1 = page.getViewport({ scale: 1.0 });
      const scale = Math.min(2.5, Math.max(1.8, 1600 / Math.max(1, vp1.width)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      await page.render({ canvasContext: ctx, viewport }).promise;

      const txt = await extractAnswerKeyTextFromCanvas(canvas);
      if (txt && txt.trim()) ocrPageTexts.push(txt.trim());
    } catch {
      // devam
    }
  }

  if (ocrPageTexts.length > 0) {
    const ocrCombined = ocrPageTexts.join('\n').trim();
    const ocrRes = parseAnswerKeyFromText(ocrCombined, sectionsSchema);
    if (ocrRes.parsed_count > 0) {
      return ocrRes;
    }
  }

  return {
    answers: makeEmptyAnswers(sectionsSchema),
    parsed_count: 0,
    expected_count: expectedCount,
    warnings: [
      'PDF dosyasından metin çıkarılamadı. Dosya taranmış (görsel tabanlı) PDF olabilir; lütfen metin tabanlı PDF veya işaretli optik form görseli kullanın.',
    ],
    raw_text_preview: '',
  };
}

function omrResultToAnswerKey(omrRes, sectionsSchema) {
  if (!omrRes || typeof omrRes !== 'object' || !omrRes.ok) return null;
  const rawAnswers = omrRes.answers;
  if (!rawAnswers || typeof rawAnswers !== 'object') return null;

  let booklet = String(omrRes.booklet || 'A').trim().toUpperCase();
  if (!['A', 'B', 'C', 'D', 'E'].includes(booklet)) booklet = 'A';

  const expectedCount = sectionsSchema.reduce((sum, s) => sum + Number(s.question_count || 0), 0);
  const warnings = [];
  const cleanSections = {};
  let parsedCount = 0;

  for (const sec of sectionsSchema) {
    const secKey = String(sec.key);
    const validChoices = new Set(getSectionChoices(sec));
    const secRaw = rawAnswers[secKey] || {};
    const secClean = {};

    for (const [qNum, val] of Object.entries(secRaw)) {
      const ch = String(val ?? '').trim().toUpperCase();
      if (validChoices.has(ch)) {
        secClean[String(qNum)] = ch;
        parsedCount += 1;
      } else if (ch === 'MULTI' || ch === 'DOUBLE' || ch === '*') {
        warnings.push(`${sec.name ?? secKey} Soru ${qNum}: Çoklu işaretleme algılandı.`);
      }
    }
    cleanSections[secKey] = secClean;
  }

  if (parsedCount === 0) return null;
  if (parsedCount < expectedCount) {
    warnings.push(
      `Optik formdan ${expectedCount} sorudan ${parsedCount} tanesi okundu; boş kalanları elle tamamlayabilirsiniz.`
    );
  }

  return {
    answers: { [booklet]: cleanSections },
    parsed_count: parsedCount,
    expected_count: expectedCount,
    warnings,
    raw_text_preview: `[OMR Okuma - Kitapçık ${booklet}] ${parsedCount}/${expectedCount} soru okundu.`,
  };
}

/**
 * Görselden (ekran görüntüsü veya işaretli optik form fotoğrafı) cevap anahtarı çıkarır.
 * - layoutJson ve omrEngine verilmişse önce OMR dener (`parsed_count >= max(3, expected * 0.2)`).
 * - Değilse Saf JS Canvas çoklu font A-E & 0-9 beyaz hücre glif sınıflandırıcı + varsa window.Tesseract ile ayrıştırır.
 */
export async function parseAnswerKeyFromImage(
  fileOrBlob,
  sectionsSchema,
  layoutJsonOrOpts = null,
  referenceDataUrl = null,
  omrEngine = null
) {
  if (!Array.isArray(sectionsSchema) || sectionsSchema.length === 0) {
    throw new Error('sectionsSchema boş olamaz.');
  }

  let layoutJson = layoutJsonOrOpts;
  let refUrl = referenceDataUrl;
  let omr = omrEngine;
  if (
    layoutJsonOrOpts &&
    typeof layoutJsonOrOpts === 'object' &&
    ('layoutJson' in layoutJsonOrOpts || 'omrEngine' in layoutJsonOrOpts || 'referenceDataUrl' in layoutJsonOrOpts)
  ) {
    layoutJson = layoutJsonOrOpts.layoutJson ?? null;
    refUrl = layoutJsonOrOpts.referenceDataUrl ?? null;
    omr = layoutJsonOrOpts.omrEngine ?? null;
  }

  const expectedCount = sectionsSchema.reduce((sum, s) => sum + Number(s.question_count || 0), 0);
  const warnings = [];

  if (!fileOrBlob || (fileOrBlob.size !== undefined && fileOrBlob.size === 0)) {
    return {
      answers: makeEmptyAnswers(sectionsSchema),
      parsed_count: 0,
      expected_count: expectedCount,
      warnings: ['Boş görsel dosyası gönderildi.'],
      raw_text_preview: '',
    };
  }

  // 1) layoutJson + omrEngine verilmişse önce OMR dene
  if (layoutJson && omr) {
    try {
      let omrRes = null;
      if (refUrl && typeof omr.readGenericForm === 'function') {
        omrRes = await omr.readGenericForm(fileOrBlob, refUrl, layoutJson);
      } else if (typeof omr.scanTemplateFrame === 'function') {
        omrRes = await omr.scanTemplateFrame(fileOrBlob, layoutJson);
      }

      const converted = omrResultToAnswerKey(omrRes, sectionsSchema);
      const minOmrAccept = expectedCount > 0 ? Math.max(3, Math.floor(expectedCount * 0.2)) : 1;
      if (converted && converted.parsed_count >= minOmrAccept) {
        return converted;
      }
      if (omrRes?.message) {
        warnings.push(`Optik form işaretleri okunamadı: ${omrRes.message}`);
      }
    } catch (err) {
      warnings.push(`Optik form okuma sırasında hata oluştu: ${err?.message || err}`);
    }
  }

  // 2) Saf JS Canvas Çoklu Font Glif Sınıflandırıcı + opsiyonel window.Tesseract
  try {
    const canvas = await loadImageBlobToCanvas(fileOrBlob);
    const extractedText = await extractAnswerKeyTextFromCanvas(canvas);
    if (extractedText && extractedText.trim()) {
      const parsed = parseAnswerKeyFromText(extractedText, sectionsSchema);
      if (parsed.parsed_count > 0) {
        parsed.warnings = (parsed.warnings || []).filter(Boolean);
        return parsed;
      }
      warnings.push(...(parsed.warnings || []));
    }
  } catch (err) {
    warnings.push(`Görsel çözümleme sırasında hata oluştu: ${err?.message || err}`);
  }

  warnings.push(
    'Cevap anahtarı görseli için lütfen net bir cevap anahtarı ekran görüntüsü, işaretli optik form veya metin tabanlı PDF kullanın ya da elle düzenleyin.'
  );

  return {
    answers: makeEmptyAnswers(sectionsSchema),
    parsed_count: 0,
    expected_count: expectedCount,
    warnings,
    raw_text_preview: '',
  };
}
