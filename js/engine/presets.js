/**
 * Ön tanımlı LGS şablonları ve özel ders şablonu oluşturucu.
 * backend/pdf_gen/presets.py ile birebir uyumludur.
 */

const CHOICE_POOL = ['A', 'B', 'C', 'D', 'E'];

const TR_ASCII_MAP = {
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

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export const LGS_SOZEL = {
  template_type: 'lgs_sozel',
  name: 'LGS Sözel Bölüm',
  sections: [
    {
      key: 'turkce',
      name: 'Türkçe',
      question_count: 20,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 4.0,
    },
    {
      key: 'inkilap',
      name: 'T.C. İnkılap Tarihi',
      question_count: 10,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 1.0,
    },
    {
      key: 'din',
      name: 'Din Kültürü ve Ahlak Bilgisi',
      question_count: 10,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 1.0,
    },
    {
      key: 'ingilizce',
      name: 'Yabancı Dil (İngilizce)',
      question_count: 10,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 1.0,
    },
  ],
};

export const LGS_SAYISAL = {
  template_type: 'lgs_sayisal',
  name: 'LGS Sayısal Bölüm',
  sections: [
    {
      key: 'matematik',
      name: 'Matematik',
      question_count: 20,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 4.0,
    },
    {
      key: 'fen',
      name: 'Fen Bilimleri',
      question_count: 20,
      choices: ['A', 'B', 'C', 'D'],
      coefficient: 4.0,
    },
  ],
};

export const LGS_TAM = {
  template_type: 'lgs_tam',
  name: 'LGS Tam Deneme (Sözel + Sayısal)',
  sections: [
    ...deepClone(LGS_SOZEL.sections),
    ...deepClone(LGS_SAYISAL.sections),
  ],
};

export const PRESETS = {
  lgs_sozel: LGS_SOZEL,
  lgs_sayisal: LGS_SAYISAL,
  lgs_tam: LGS_TAM,
};

export function slugifySectionKey(raw) {
  const input = String(raw || '');
  let asciiText = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    asciiText += TR_ASCII_MAP[ch] || ch;
  }
  const cleaned = asciiText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'ders';
}

function normalizeChoices(rawChoices, choicesCount) {
  if (Array.isArray(rawChoices)) {
    const normalized = rawChoices
      .map((c) => String(c || '').trim().toUpperCase())
      .filter(Boolean);
    if (normalized.length >= 2 && normalized.length <= 5) {
      return normalized;
    }
  }

  const count =
    choicesCount !== undefined && choicesCount !== null ? parseInt(choicesCount, 10) : 4;
  if (!Number.isFinite(count) || count < 2 || count > 5) {
    throw new Error(`Şık sayısı 2 ile 5 arasında olmalıdır (verilen: ${choicesCount}).`);
  }
  return CHOICE_POOL.slice(0, count);
}

export function buildCustomPreset(name, customSections) {
  if (!Array.isArray(customSections) || customSections.length === 0) {
    throw new Error('Özel şablon oluşturmak için en az bir ders tanımlanmalıdır.');
  }

  const usedKeys = new Set();
  const normalizedSections = [];

  customSections.forEach((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new TypeError(`Geçersiz ders tanımı tipi: ${typeof item}`);
    }

    const secName = String(item.name || `Ders ${idx + 1}`).trim();
    const rawKey = item.key || secName;
    const baseKey = slugifySectionKey(String(rawKey));

    let uniqueKey = baseKey;
    let suffix = 2;
    while (usedKeys.has(uniqueKey)) {
      uniqueKey = `${baseKey}_${suffix}`;
      suffix += 1;
    }
    usedKeys.add(uniqueKey);

    const questionCount = parseInt(
      item.question_count !== undefined ? item.question_count : 20,
      10
    );
    if (!Number.isFinite(questionCount) || questionCount < 1 || questionCount > 100) {
      throw new Error(
        `'${secName}' dersi için soru sayısı 1-100 arasında olmalıdır (verilen: ${item.question_count}).`
      );
    }

    const choices = normalizeChoices(
      item.choices,
      item.choices_count !== undefined ? item.choices_count : 4
    );
    const coefficient = Number(item.coefficient !== undefined ? item.coefficient : 1.0);
    if (!Number.isFinite(coefficient) || coefficient <= 0) {
      throw new Error(
        `'${secName}' dersi için katsayı pozitif olmalıdır (verilen: ${item.coefficient}).`
      );
    }

    normalizedSections.push({
      key: uniqueKey,
      name: secName,
      question_count: questionCount,
      choices,
      coefficient: Math.round(coefficient * 10000) / 10000,
    });
  });

  return {
    template_type: 'custom',
    name: String(name || '').trim() || 'Özel Optik Form',
    sections: normalizedSections,
  };
}

export function getPreset(templateType, customSections = null) {
  const normalizedType = String(templateType || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PRESETS, normalizedType)) {
    return deepClone(PRESETS[normalizedType]);
  }
  if (normalizedType === 'custom') {
    if (!Array.isArray(customSections) || customSections.length === 0) {
      throw new Error("Özel ('custom') şablon için customSections listesi zorunludur.");
    }
    return buildCustomPreset('Özel Optik Form', customSections);
  }
  throw new Error(`Desteklenmeyen şablon türü: ${templateType}`);
}
