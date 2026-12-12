/**
 * %100 Çevrimdışı PWA API Katmanı
 * Sunucu fetch yerine docs/js/engine/* modüllerini ve IndexedDB'yi kullanır.
 */

import {
  add,
  exportAllData,
  getAll,
  getById,
  importAllData,
  put,
  remove,
  resetAllData as dbResetAllData,
} from './engine/local_db.js';
import { getPreset } from './engine/presets.js';
import {
  buildCombinedLgsReport,
  buildExamCsvContent,
  buildExamReport,
  buildStudentHistory,
  calculateLgsScore,
  computeGroupStats,
  estimatePercentile,
  scoreStudentAnswers,
} from './engine/lgs_calculator.js';
import * as omrEngine from './engine/omr_engine.js';
import {
  generateExamReportPdf,
  generateOpticalFormPdfAndLayout,
  generateStudentAllExamsPdf,
  generateStudentReportCardPdf,
} from './engine/pdf_generator.js';
import {
  parseAnswerKeyFromImage as parserParseImage,
  parseAnswerKeyFromPdf as parserParsePdf,
} from './engine/answer_key_parser.js';

const calibrationRefCache = new Map();

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

function sanitizeFilename(name, fallback = 'dosya') {
  const cleaned = String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `ref_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildPresetConfigFromGeneratePayload(data = {}) {
  const templateType = String(data.template_type || 'lgs_tam').trim();
  if (templateType === 'custom') {
    return getPreset('custom', data.custom_sections || []);
  }
  return getPreset(templateType);
}

function getCalibrationRefDataUrl(referenceId) {
  const key = String(referenceId || '').trim();
  if (!key) throw new Error('Geçersiz reference_id.');
  if (calibrationRefCache.has(key)) {
    return calibrationRefCache.get(key);
  }
  try {
    const stored = sessionStorage.getItem(`lgs_cal_ref_${key}`);
    if (stored) {
      calibrationRefCache.set(key, stored);
      return stored;
    }
  } catch (_) {
    // ignore storage errors
  }
  throw new Error('Kalibrasyon referans görseli bulunamadı. Lütfen formu yeniden yükleyin.');
}

function saveCalibrationRefDataUrl(referenceId, dataUrl) {
  calibrationRefCache.set(referenceId, dataUrl);
  try {
    sessionStorage.setItem(`lgs_cal_ref_${referenceId}`, dataUrl);
  } catch (_) {
    // ignore quota errors
  }
}

async function getSchoolsMap() {
  const schools = await getAll('schools');
  return new Map(schools.map((s) => [Number(s.id), s]));
}

async function getClassesMap() {
  const classes = await getAll('classes');
  return new Map(classes.map((c) => [Number(c.id), c]));
}

async function getTemplatesMap() {
  const templates = await getAll('templates');
  return new Map(templates.map((t) => [Number(t.id), t]));
}

function enrichExam(exam, templatesMap, schoolsMap, resultCountsMap = null) {
  const tpl = templatesMap.get(Number(exam.template_id));
  const school = exam.school_id ? schoolsMap.get(Number(exam.school_id)) : null;
  let sections = Array.isArray(tpl?.sections_json) ? tpl.sections_json : [];
  if (sections.length === 0 && Array.isArray(tpl?.layout_json?.sections)) {
    sections = tpl.layout_json.sections;
  }
  const resultCount = resultCountsMap
    ? resultCountsMap.get(Number(exam.id)) || 0
    : Number(exam.result_count || 0);
  return {
    ...exam,
    exam_group_id: exam.exam_group_id ?? null,
    session_type: exam.session_type || 'single',
    result_count: resultCount,
    template_name: tpl?.name || '',
    template_type: tpl?.template_type || '',
    template_mode: tpl?.mode || 'generated',
    template_forms_per_page: Number(tpl?.layout_json?.forms_per_page || tpl?.forms_per_page || 1),
    school_name: school?.name || null,
    answer_key_json: exam.answer_key_json && typeof exam.answer_key_json === 'object' ? exam.answer_key_json : {},
    sections,
    layout_json: tpl?.layout_json || {},
  };
}

async function getEnrichedExamOrThrow(examId) {
  const eid = Number(examId);
  const exam = await getById('exams', eid);
  if (!exam) throw new Error('Sınav bulunamadı.');
  const [templatesMap, schoolsMap, allResults] = await Promise.all([
    getTemplatesMap(),
    getSchoolsMap(),
    getAll('exam_results'),
  ]);
  const tpl = templatesMap.get(Number(exam.template_id)) || null;
  const resultCountsMap = new Map();
  let cnt = 0;
  for (const r of allResults) {
    if (Number(r.exam_id) === eid) cnt += 1;
  }
  resultCountsMap.set(eid, cnt);
  const enriched = enrichExam(exam, templatesMap, schoolsMap, resultCountsMap);
  return { exam: enriched, template: tpl, rawExam: exam };
}

function mergeBookletAnswerKeys(existingKey, newKey, explicitBooklet = null) {
  const existing = existingKey && typeof existingKey === 'object' ? existingKey : {};
  const incoming = newKey && typeof newKey === 'object' ? newKey : {};
  const isBookletObj = (obj) =>
    Object.entries(obj).some(
      ([k, v]) =>
        ['A', 'B', 'C', 'D', 'E'].includes(String(k).trim().toUpperCase()) &&
        v &&
        typeof v === 'object'
    );

  if (explicitBooklet && !isBookletObj(incoming)) {
    const bCode = String(explicitBooklet).trim().toUpperCase();
    if (isBookletObj(existing)) {
      return { ...existing, [bCode]: incoming };
    }
    return { [bCode]: incoming };
  }

  if (isBookletObj(existing) && isBookletObj(incoming)) {
    return { ...existing, ...incoming };
  }
  return incoming;
}

async function buildEnrichedStudentsMap() {
  const [students, classesMap, schoolsMap] = await Promise.all([
    getAll('students'),
    getClassesMap(),
    getSchoolsMap(),
  ]);
  const map = {};
  for (const st of students) {
    const cls = classesMap.get(Number(st.class_id));
    const sch = schoolsMap.get(Number(st.school_id));
    map[Number(st.id)] = {
      ...st,
      class_name: cls?.name || '',
      school_name: sch?.name || '',
    };
  }
  return map;
}

function stripLeadingTrailingNoise(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[?_\-\s]+|[?_\-\s]+$/g, '');
}

function matchStudentInBucket(candidates, cleaned) {
  if (!Array.isArray(candidates) || candidates.length === 0 || !cleaned) return null;

  // 1. Birebir eşleşme (büyük/küçük harf duyarsız)
  const cleanedLower = cleaned.toLowerCase();
  const exact = candidates.find((s) => String(s.student_no || '').trim().toLowerCase() === cleanedLower);
  if (exact) return exact;

  const hasWildcard = cleaned.includes('?') || cleaned.includes('_');
  if (!hasWildcard) {
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly) {
      const targetNum = digitsOnly.replace(/^0+/, '') || '0';
      const numericMatches = candidates.filter((s) => {
        const sDigits = String(s.student_no || '')
          .trim()
          .replace(/\D/g, '');
        return sDigits && (sDigits.replace(/^0+/, '') || '0') === targetNum;
      });
      if (numericMatches.length > 0) return numericMatches[0];
    }
    return null;
  }

  // 3. Tek '?' Joker Eşleşmesi (en az 2 bilinen rakam ve benzersiz eşleşme)
  const patternChars = cleaned
    .replace(/_/g, '?')
    .replace(/[^0-9?]/g, '');
  const knownDigits = (patternChars.match(/[0-9]/g) || []).length;
  if (patternChars.includes('?') && knownDigits >= 2 && patternChars.length >= 2) {
    const regexStr =
      '^' +
      patternChars
        .split('')
        .map((ch) => (ch === '?' ? '[0-9]' : ch))
        .join('') +
      '$';
    const regex = new RegExp(regexStr);
    const wildMatches = candidates.filter((s) => {
      const sDigits = String(s.student_no || '')
        .trim()
        .replace(/\D/g, '');
      if (!sDigits) return false;
      if (regex.test(sDigits)) return true;
      if (sDigits.length < patternChars.length) {
        return regex.test(sDigits.padStart(patternChars.length, '0'));
      }
      return false;
    });
    if (wildMatches.length === 1) return wildMatches[0];
  }

  return null;
}

export function findMatchingStudentInList(studentsList, detectedNo, schoolId = null) {
  const cleaned = stripLeadingTrailingNoise(detectedNo);
  if (!cleaned || !Array.isArray(studentsList) || studentsList.length === 0) return null;

  if (schoolId !== null && schoolId !== undefined) {
    const schoolBucket = studentsList.filter((s) => Number(s.school_id) === Number(schoolId));
    const hit = matchStudentInBucket(schoolBucket, cleaned);
    if (hit) return hit;
  }
  return matchStudentInBucket(studentsList, cleaned);
}

async function matchStudentByNo(detectedNo, schoolId = null) {
  const cleaned = stripLeadingTrailingNoise(detectedNo);
  if (!cleaned) return null;
  const [students, classesMap, schoolsMap] = await Promise.all([
    getAll('students'),
    getClassesMap(),
    getSchoolsMap(),
  ]);
  const sortedStudents = [...students].sort((a, b) => Number(a.id) - Number(b.id));
  const match = findMatchingStudentInList(sortedStudents, cleaned, schoolId);
  if (!match) return null;
  const cls = classesMap.get(Number(match.class_id));
  const sch = schoolsMap.get(Number(match.school_id));
  return {
    ...match,
    class_name: cls?.name || null,
    school_name: sch?.name || null,
  };
}

async function recalculateExamCohortScores(examId, sections) {
  const eid = Number(examId);
  const allResults = await getAll('exam_results');
  const examRows = allResults.filter((r) => Number(r.exam_id) === eid);
  if (examRows.length === 0) return;
  const groupStats = computeGroupStats(examRows, sections);
  for (const row of examRows) {
    const clonedScores = JSON.parse(JSON.stringify(row.section_scores || {}));
    const calc = calculateLgsScore(clonedScores, sections, groupStats);
    await put('exam_results', {
      ...row,
      section_scores: clonedScores,
      lgs_score: calc.lgs_score,
      percentile_estimate: estimatePercentile(calc.lgs_score),
      scoring_mode: calc.scoring_mode,
    });
  }
}

export const api = {
  // Sağlık Kontrolü
  health: async () => {
    const results = await getAll('exam_results');
    return {
      ok: true,
      mode: 'offline',
      total_scans: results.length,
      results_count: results.length,
    };
  },

  // Okullar
  getSchools: async () => {
    const rows = await getAll('schools');
    return rows.sort((a, b) => Number(b.id) - Number(a.id));
  },

  createSchool: async (data) => {
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Okul adı boş olamaz.');
    return add('schools', {
      name,
      city: String(data?.city || '').trim(),
      district: String(data?.district || '').trim(),
    });
  },

  deleteSchool: async (id) => {
    const sid = Number(id);
    const existing = await getById('schools', sid);
    if (!existing) throw new Error('Okul bulunamadı.');

    const [classes, students, exams] = await Promise.all([
      getAll('classes'),
      getAll('students'),
      getAll('exams'),
    ]);

    for (const st of students) {
      if (Number(st.school_id) === sid) {
        await remove('students', st.id);
      }
    }
    for (const cls of classes) {
      if (Number(cls.school_id) === sid) {
        await remove('classes', cls.id);
      }
    }
    for (const ex of exams) {
      if (Number(ex.school_id) === sid) {
        await put('exams', { ...ex, school_id: null });
      }
    }
    await remove('schools', sid);
    return { ok: true, id: sid };
  },

  // Sınıflar
  getClasses: async (schoolId = '') => {
    const [classes, schoolsMap] = await Promise.all([getAll('classes'), getSchoolsMap()]);
    let filtered = classes;
    if (schoolId !== undefined && schoolId !== null && String(schoolId).trim() !== '') {
      filtered = classes.filter((c) => Number(c.school_id) === Number(schoolId));
    }
    return filtered
      .map((c) => ({
        ...c,
        school_name: schoolsMap.get(Number(c.school_id))?.name || '',
      }))
      .sort((a, b) => {
        const gd = Number(a.grade || 8) - Number(b.grade || 8);
        if (gd !== 0) return gd;
        const nm = String(a.name || '').localeCompare(String(b.name || ''), 'tr');
        if (nm !== 0) return nm;
        return Number(b.id) - Number(a.id);
      });
  },

  createClass: async (data) => {
    const schoolId = Number(data?.school_id);
    const school = await getById('schools', schoolId);
    if (!school) throw new Error('Belirtilen okul bulunamadı.');
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Sınıf adı boş olamaz.');
    const created = await add('classes', {
      school_id: schoolId,
      name,
      grade: Number(data?.grade || 8),
    });
    return { ...created, school_name: school.name };
  },

  deleteClass: async (id) => {
    const cid = Number(id);
    const existing = await getById('classes', cid);
    if (!existing) throw new Error('Sınıf bulunamadı.');
    const students = await getAll('students');
    for (const st of students) {
      if (Number(st.class_id) === cid) {
        await remove('students', st.id);
      }
    }
    await remove('classes', cid);
    return { ok: true, id: cid };
  },

  // Öğrenciler
  getStudents: async ({ school_id = '', class_id = '', search = '' } = {}) => {
    const [students, schoolsMap, classesMap] = await Promise.all([
      getAll('students'),
      getSchoolsMap(),
      getClassesMap(),
    ]);
    let list = students;
    if (school_id !== undefined && school_id !== null && String(school_id).trim() !== '') {
      list = list.filter((s) => Number(s.school_id) === Number(school_id));
    }
    if (class_id !== undefined && class_id !== null && String(class_id).trim() !== '') {
      list = list.filter((s) => Number(s.class_id) === Number(class_id));
    }
    const q = String(search || '').trim().toLocaleLowerCase('tr-TR');
    if (q) {
      list = list.filter((s) => {
        const hay = `${s.student_no || ''} ${s.first_name || ''} ${s.last_name || ''}`.toLocaleLowerCase('tr-TR');
        return hay.includes(q);
      });
    }
    return list
      .map((st) => ({
        ...st,
        school_name: schoolsMap.get(Number(st.school_id))?.name || '',
        class_name: classesMap.get(Number(st.class_id))?.name || '',
      }))
      .sort((a, b) => Number(b.id) - Number(a.id));
  },

  createStudent: async (data) => {
    const schoolId = Number(data?.school_id);
    const classId = Number(data?.class_id);
    const [school, cls, students] = await Promise.all([
      getById('schools', schoolId),
      getById('classes', classId),
      getAll('students'),
    ]);
    if (!school) throw new Error('Okul bulunamadı.');
    if (!cls) throw new Error('Sınıf bulunamadı.');
    if (Number(cls.school_id) !== schoolId) {
      throw new Error('Seçilen sınıf bu okula ait değil.');
    }

    const studentNo = String(data?.student_no || '').trim();
    const firstName = String(data?.first_name || '').trim();
    const lastName = String(data?.last_name || '').trim();
    if (!studentNo || !firstName) {
      throw new Error('Öğrenci numarası ve ad zorunludur.');
    }

    const dup = students.find(
      (s) => Number(s.school_id) === schoolId && String(s.student_no || '').trim() === studentNo
    );
    if (dup) {
      throw new Error(`Bu okulda '${studentNo}' numaralı öğrenci zaten kayıtlı.`);
    }

    const created = await add('students', {
      school_id: schoolId,
      class_id: classId,
      student_no: studentNo,
      first_name: firstName,
      last_name: lastName,
    });
    return {
      ...created,
      school_name: school.name,
      class_name: cls.name,
    };
  },

  bulkCreateStudents: async (data) => {
    const schoolId = Number(data?.school_id);
    const classId = Number(data?.class_id);
    const [school, cls, existingStudents] = await Promise.all([
      getById('schools', schoolId),
      getById('classes', classId),
      getAll('students'),
    ]);
    if (!school) throw new Error('Okul bulunamadı.');
    if (!cls) throw new Error('Sınıf bulunamadı.');
    if (Number(cls.school_id) !== schoolId) {
      throw new Error('Seçilen sınıf bu okula ait değil.');
    }

    const existingNos = new Set(
      existingStudents
        .filter((s) => Number(s.school_id) === schoolId)
        .map((s) => String(s.student_no || '').trim())
    );

    const createdStudents = [];
    const skipped = [];
    for (const item of Array.isArray(data?.students) ? data.students : []) {
      const sno = String(item?.student_no || '').trim();
      const fname = String(item?.first_name || '').trim();
      const lname = String(item?.last_name || '').trim();
      if (!sno || !fname) continue;
      if (existingNos.has(sno)) {
        skipped.push(sno);
        continue;
      }
      existingNos.add(sno);
      const saved = await add('students', {
        school_id: schoolId,
        class_id: classId,
        student_no: sno,
        first_name: fname,
        last_name: lname || '-',
      });
      createdStudents.push({
        ...saved,
        school_name: school.name,
        class_name: cls.name,
      });
    }

    return {
      ok: true,
      inserted: createdStudents.length,
      created: createdStudents.length,
      skipped: skipped.length,
      skipped_nos: skipped,
      students: createdStudents,
    };
  },

  deleteStudent: async (id) => {
    const sid = Number(id);
    const existing = await getById('students', sid);
    if (!existing) throw new Error('Öğrenci bulunamadı.');
    const results = await getAll('exam_results');
    for (const r of results) {
      if (Number(r.student_id) === sid) {
        await put('exam_results', { ...r, student_id: null });
      }
    }
    await remove('students', sid);
    return { ok: true, id: sid };
  },

  // Optik Şablonlar
  getTemplates: async () => {
    const rows = await getAll('templates');
    return rows.sort((a, b) => Number(b.id) - Number(a.id));
  },

  getTemplate: async (id) => {
    const row = await getById('templates', Number(id));
    if (!row) throw new Error('Şablon bulunamadı.');
    return row;
  },

  deleteTemplate: async (id) => {
    const tid = Number(id);
    const existing = await getById('templates', tid);
    if (!existing) throw new Error('Şablon bulunamadı.');
    const exams = await getAll('exams');
    if (exams.some((ex) => Number(ex.template_id) === tid)) {
      throw new Error('Bu şablona bağlı sınavlar mevcut. Önce ilgili sınavları silin.');
    }
    await remove('templates', tid);
    return { ok: true, id: tid };
  },

  generateTemplate: async (data) => {
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Form adı boş olamaz.');
    const presetConfig = buildPresetConfigFromGeneratePayload(data);
    const schoolName = String(data?.school_name || 'Genel LGS Sınavı').trim() || 'Genel LGS Sınavı';
    const studentNoDigits = Number(data?.student_no_digits || 5);
    const formsPerPage = Number(data?.forms_per_page || 1);

    const sectionsSummary = (presetConfig.sections || []).map((s) => ({
      key: s.key,
      name: s.name,
      coefficient: Number(s.coefficient ?? 1.0),
      question_count: Number(s.question_count ?? 0),
      choices: s.choices || ['A', 'B', 'C', 'D'],
    }));

    const inserted = await add('templates', {
      name,
      template_type: String(data?.template_type || 'lgs_tam'),
      mode: 'generated',
      school_name: schoolName,
      student_no_digits: studentNoDigits,
      forms_per_page: formsPerPage,
      sections_json: sectionsSummary,
      layout_json: {},
      reference_image_data: null,
    });

    try {
      const { layoutJson } = await generateOpticalFormPdfAndLayout({
        templateId: inserted.id,
        title: name,
        presetConfig,
        schoolName,
        studentNoDigits,
        formsPerPage,
      });
      const updated = await put('templates', {
        ...inserted,
        layout_json: layoutJson,
      });
      return updated;
    } catch (err) {
      await remove('templates', inserted.id).catch(() => null);
      throw new Error(`Optik form PDF üretilemedi: ${err?.message || err}`);
    }
  },

  previewTemplatePdf: async (data) => {
    const presetConfig = buildPresetConfigFromGeneratePayload(data);
    const { pdfBlob } = await generateOpticalFormPdfAndLayout({
      templateId: 'ONIZLEME',
      title: String(data?.name || '').trim() || 'Optik Cevap Formu',
      presetConfig,
      schoolName: String(data?.school_name || 'Genel LGS Sınavı').trim() || 'Genel LGS Sınavı',
      studentNoDigits: Number(data?.student_no_digits || 5),
      formsPerPage: Number(data?.forms_per_page || 1),
    });
    return pdfBlob;
  },

  downloadTemplatePdf: async (id) => {
    const tpl = await getById('templates', Number(id));
    if (!tpl) throw new Error('Şablon bulunamadı.');
    if (tpl.mode === 'generic_calibrated') {
      throw new Error('Hazır kalibrasyon şablonları için üretilmiş PDF bulunmaz.');
    }
    const sections = Array.isArray(tpl.sections_json) ? tpl.sections_json : [];
    const presetConfig =
      tpl.template_type === 'custom' || sections.length > 0
        ? {
            template_type: tpl.template_type || 'custom',
            name: tpl.name,
            sections: sections.map((s) => ({
              key: s.key,
              name: s.name,
              question_count: Number(s.question_count || 10),
              choices: Array.isArray(s.choices) && s.choices.length ? s.choices : ['A', 'B', 'C', 'D'],
              coefficient: Number(s.coefficient ?? 1.0),
            })),
          }
        : getPreset(tpl.template_type || 'lgs_tam');

    const studentNoDigits = Number(
      tpl.student_no_digits || tpl.layout_json?.student_no?.digits || 5
    );
    const formsPerPage = Number(
      tpl.forms_per_page || tpl.layout_json?.forms_per_page || 1
    );

    const { pdfBlob } = await generateOpticalFormPdfAndLayout({
      templateId: tpl.id,
      title: tpl.name,
      presetConfig,
      schoolName: tpl.school_name || 'Genel LGS Sınavı',
      studentNoDigits,
      formsPerPage,
    });

    const safeName = sanitizeFilename(tpl.name, `optik_form_${tpl.id}`);
    triggerBlobDownload(pdfBlob, `${safeName}.pdf`);
    return { ok: true };
  },

  // Hazır Optik Kalibrasyon
  uploadGenericReference: async (file) => {
    if (!file) throw new Error('Boş dosya yüklendi.');
    const calRes = await omrEngine.saveCalibrationReference(file);
    const refId = makeUuid();
    if (calRes?.preview_b64) {
      saveCalibrationRefDataUrl(refId, calRes.preview_b64);
    }
    return {
      ok: true,
      reference_id: refId,
      width: calRes?.width || 1000,
      height: calRes?.height || 1414,
      preview_b64: calRes?.preview_b64 || '',
      detected_grids: calRes?.detected_grids || [],
    };
  },

  snapGenericGrid: async (referenceId, blockLayout) => {
    const refDataUrl = getCalibrationRefDataUrl(referenceId);
    return omrEngine.snapGridToBubbles(refDataUrl, blockLayout);
  },

  testReadCalibration: async (referenceId, layoutJson) => {
    const refDataUrl = getCalibrationRefDataUrl(referenceId);
    return omrEngine.testReadReferenceImage(refDataUrl, layoutJson, null);
  },

  saveGenericTemplate: async (data) => {
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Şablon adı boş olamaz.');
    const refId = String(data?.reference_id || '').trim();
    const refDataUrl = refId ? getCalibrationRefDataUrl(refId) : null;

    const layout = JSON.parse(JSON.stringify(data?.layout_json || {}));
    if (!layout.template_type) layout.template_type = 'generic_calibrated';
    const rawSections = Array.isArray(layout.sections) ? layout.sections : [];
    const sectionsSummary = rawSections.map((s) => ({
      key: s.key,
      name: s.name,
      coefficient: Number(s.coefficient ?? 1.0),
      question_count: Number(s.question_count ?? (Array.isArray(s.questions) ? s.questions.length : 0)),
      choices: Array.isArray(s.choices) && s.choices.length ? s.choices : ['A', 'B', 'C', 'D'],
    }));

    return add('templates', {
      name,
      template_type: 'generic_calibrated',
      mode: 'generic_calibrated',
      sections_json: sectionsSummary,
      layout_json: layout,
      reference_id: refId,
      reference_image_data: refDataUrl,
    });
  },

  // Sınavlar & Cevap Anahtarı
  getExams: async () => {
    const [exams, templatesMap, schoolsMap, allResults] = await Promise.all([
      getAll('exams'),
      getTemplatesMap(),
      getSchoolsMap(),
      getAll('exam_results'),
    ]);
    const resultCountsMap = new Map();
    for (const r of allResults) {
      const eid = Number(r.exam_id);
      resultCountsMap.set(eid, (resultCountsMap.get(eid) || 0) + 1);
    }
    return exams
      .map((ex) => enrichExam(ex, templatesMap, schoolsMap, resultCountsMap))
      .sort((a, b) => Number(b.id) - Number(a.id));
  },

  getExam: async (id) => {
    const { exam } = await getEnrichedExamOrThrow(id);
    return exam;
  },

  createExam: async (data) => {
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Sınav adı boş olamaz.');
    const templateId = Number(data?.template_id);
    const tpl = await getById('templates', templateId);
    if (!tpl) throw new Error('Seçilen optik şablon bulunamadı.');

    let schoolId = null;
    if (data?.school_id !== undefined && data?.school_id !== null && String(data.school_id).trim() !== '') {
      schoolId = Number(data.school_id);
      const sch = await getById('schools', schoolId);
      if (!sch) throw new Error('Seçilen okul bulunamadı.');
    }

    const examDate = String(data?.exam_date || '').trim() || new Date().toISOString().slice(0, 10);
    const created = await add('exams', {
      name,
      template_id: templateId,
      school_id: schoolId,
      exam_date: examDate,
      exam_group_id: data?.exam_group_id ?? null,
      session_type: data?.session_type || 'single',
      answer_key_json: data?.answer_key || {},
    });
    const { exam } = await getEnrichedExamOrThrow(created.id);
    return exam;
  },

  createLgsExamPair: async (data = {}) => {
    const name = String(data?.name || '').trim();
    if (!name) throw new Error('Sınav adı boş olamaz.');

    let schoolId = null;
    let schoolName = 'Genel LGS Sınavı';
    if (data?.school_id !== undefined && data?.school_id !== null && String(data.school_id).trim() !== '') {
      schoolId = Number(data.school_id);
      const sch = await getById('schools', schoolId);
      if (!sch) throw new Error('Seçilen okul bulunamadı.');
      schoolName = sch.name || schoolName;
    }

    const examDate = String(data?.exam_date || '').trim() || new Date().toISOString().slice(0, 10);
    const allTemplates = (await getAll('templates')).sort((a, b) => Number(b.id) - Number(a.id));
    const baseFpp = [1, 2, 4, 6].includes(Number(data?.forms_per_page)) ? Number(data.forms_per_page) : 1;
    const sozelFpp = [1, 2, 4, 6].includes(Number(data?.sozel_forms_per_page))
      ? Number(data.sozel_forms_per_page)
      : baseFpp;
    const sayisalFpp = [1, 2, 4, 6].includes(Number(data?.sayisal_forms_per_page))
      ? Number(data.sayisal_forms_per_page)
      : baseFpp;

    const getTplFpp = (t) => Number(t?.layout_json?.forms_per_page || t?.forms_per_page || 1);

    let sozelTemplateId = data?.sozel_template_id ? Number(data.sozel_template_id) : null;
    if (sozelTemplateId) {
      const tpl = await getById('templates', sozelTemplateId);
      if (!tpl) throw new Error('Seçilen Sözel şablonu bulunamadı.');
    } else {
      const foundSozel = allTemplates.find(
        (t) =>
          String(t.template_type || '').toLowerCase() === 'lgs_sozel' &&
          (t.mode || 'generated') === 'generated' &&
          getTplFpp(t) === sozelFpp
      );
      if (foundSozel) {
        sozelTemplateId = Number(foundSozel.id);
      } else {
        const createdSozelTpl = await api.generateTemplate({
          name: `LGS Sözel (A4 ${sozelFpp}'li)`,
          template_type: 'lgs_sozel',
          school_name: schoolName,
          student_no_digits: 5,
          forms_per_page: sozelFpp,
        });
        sozelTemplateId = Number(createdSozelTpl.id);
      }
    }

    let sayisalTemplateId = data?.sayisal_template_id ? Number(data.sayisal_template_id) : null;
    if (sayisalTemplateId) {
      const tpl = await getById('templates', sayisalTemplateId);
      if (!tpl) throw new Error('Seçilen Sayısal şablonu bulunamadı.');
    } else {
      const foundSayisal = allTemplates.find(
        (t) =>
          String(t.template_type || '').toLowerCase() === 'lgs_sayisal' &&
          (t.mode || 'generated') === 'generated' &&
          getTplFpp(t) === sayisalFpp
      );
      if (foundSayisal) {
        sayisalTemplateId = Number(foundSayisal.id);
      } else {
        const createdSayisalTpl = await api.generateTemplate({
          name: `LGS Sayısal (A4 ${sayisalFpp}'li)`,
          template_type: 'lgs_sayisal',
          school_name: schoolName,
          student_no_digits: 5,
          forms_per_page: sayisalFpp,
        });
        sayisalTemplateId = Number(createdSayisalTpl.id);
      }
    }

    const groupId = makeUuid().slice(0, 12);
    const sozelCreated = await add('exams', {
      name: `${name} (Sözel)`,
      template_id: sozelTemplateId,
      school_id: schoolId,
      exam_date: examDate,
      exam_group_id: groupId,
      session_type: 'sozel',
      answer_key_json: {},
    });
    const sayisalCreated = await add('exams', {
      name: `${name} (Sayısal)`,
      template_id: sayisalTemplateId,
      school_id: schoolId,
      exam_date: examDate,
      exam_group_id: groupId,
      session_type: 'sayisal',
      answer_key_json: {},
    });

    const [{ exam: sozelExam }, { exam: sayisalExam }] = await Promise.all([
      getEnrichedExamOrThrow(sozelCreated.id),
      getEnrichedExamOrThrow(sayisalCreated.id),
    ]);

    return {
      ok: true,
      group_id: groupId,
      name,
      exam_date: examDate,
      forms_per_page: baseFpp,
      sozel_exam: sozelExam,
      sayisal_exam: sayisalExam,
    };
  },

  updateExamFormsPerPage: async (examId, formsPerPage) => {
    const eid = Number(examId);
    const fpp = [1, 2, 4, 6].includes(Number(formsPerPage)) ? Number(formsPerPage) : 1;
    const { exam } = await getEnrichedExamOrThrow(eid);
    if (exam.template_mode === 'generic_calibrated') {
      throw new Error('Hazır kalibrasyonlu optik formlar için A4 1/2/4/6 formatı değiştirilemez.');
    }
    const tplType = String(exam.template_type || 'custom');
    const allTemplates = (await getAll('templates')).sort((a, b) => Number(b.id) - Number(a.id));
    const getTplFpp = (t) => Number(t?.layout_json?.forms_per_page || t?.forms_per_page || 1);

    let targetTpl = null;
    if (tplType !== 'custom') {
      targetTpl = allTemplates.find(
        (t) =>
          String(t.template_type || '').toLowerCase() === tplType &&
          (t.mode || 'generated') === 'generated' &&
          getTplFpp(t) === fpp
      );
    }

    if (!targetTpl) {
      const baseTitle =
        tplType === 'lgs_sozel'
          ? 'LGS Sözel'
          : tplType === 'lgs_sayisal'
          ? 'LGS Sayısal'
          : tplType === 'lgs_tam'
          ? 'LGS Tam'
          : String(exam.template_name || exam.name || 'Özel Form').split(' (A4 ')[0];
      targetTpl = await api.generateTemplate({
        name: `${baseTitle} (A4 ${fpp}'li)`,
        template_type: tplType,
        school_name: exam.school_name || 'Genel LGS Sınavı',
        student_no_digits: 5,
        forms_per_page: fpp,
        custom_sections: tplType === 'custom' ? exam.sections : undefined,
      });
    }

    const rawExam = await getById('exams', eid);
    await put('exams', {
      ...rawExam,
      template_id: Number(targetTpl.id),
    });
    const { exam: updated } = await getEnrichedExamOrThrow(eid);
    return updated;
  },

  deleteExamGroup: async (groupId) => {
    const gid = String(groupId || '').trim();
    if (!gid) throw new Error('Geçersiz sınav grup kimliği.');
    const exams = await getAll('exams');
    const targets = exams.filter((ex) => String(ex.exam_group_id || '') === gid);
    if (targets.length === 0) throw new Error('Sınav grubu bulunamadı.');

    const targetIds = new Set(targets.map((ex) => Number(ex.id)));
    const results = await getAll('exam_results');
    for (const r of results) {
      if (targetIds.has(Number(r.exam_id))) {
        await remove('exam_results', r.id);
      }
    }
    for (const ex of targets) {
      await remove('exams', ex.id);
    }
    return { ok: true, group_id: gid, deleted_ids: Array.from(targetIds) };
  },

  deleteExam: async (id) => {
    const eid = Number(id);
    const existing = await getById('exams', eid);
    if (!existing) throw new Error('Sınav bulunamadı.');
    const results = await getAll('exam_results');
    for (const r of results) {
      if (Number(r.exam_id) === eid) {
        await remove('exam_results', r.id);
      }
    }
    await remove('exams', eid);
    return { ok: true, id: eid };
  },

  updateAnswerKey: async (examId, answerKey) => {
    const eid = Number(examId);
    const existing = await getById('exams', eid);
    if (!existing) throw new Error('Sınav bulunamadı.');
    await put('exams', {
      ...existing,
      answer_key_json: answerKey && typeof answerKey === 'object' ? answerKey : {},
    });
    const { exam } = await getEnrichedExamOrThrow(eid);
    return exam;
  },

  parseAnswerKeyPdf: async (examId, file) => {
    const { exam } = await getEnrichedExamOrThrow(examId);
    const parsed = await parserParsePdf(file, exam.sections);
    const answerKey = parsed?.answers || {};
    return {
      ok: true,
      saved: false,
      answer_key: answerKey,
      answers: answerKey,
      parsed_count: parsed?.parsed_count ?? 0,
      expected_count: parsed?.expected_count ?? 0,
      warnings: parsed?.warnings || [],
      raw_text_preview: parsed?.raw_text_preview || '',
    };
  },

  parseAnswerKeyImage: async (examId, file) => {
    const { exam, template } = await getEnrichedExamOrThrow(examId);
    const parsed = await parserParseImage(
      file,
      exam.sections,
      template?.layout_json || null,
      template?.reference_image_data || null,
      omrEngine
    );
    const answerKey = parsed?.answers || {};
    return {
      ok: true,
      saved: false,
      answer_key: answerKey,
      answers: answerKey,
      parsed_count: parsed?.parsed_count ?? 0,
      expected_count: parsed?.expected_count ?? 0,
      warnings: parsed?.warnings || [],
      raw_text_preview: parsed?.raw_text_preview || '',
    };
  },

  parseGroupAnswerKeyPdf: async (groupId, file, opts = {}) => {
    const gid = String(groupId || '').trim();
    const exams = await getAll('exams');
    const groupExams = exams.filter((ex) => String(ex.exam_group_id || '') === gid);
    const sozelRaw = groupExams.find((ex) => ex.session_type === 'sozel');
    const sayisalRaw = groupExams.find((ex) => ex.session_type === 'sayisal');
    if (!sozelRaw || !sayisalRaw) {
      throw new Error('Bu gruba ait Sözel ve Sayısal oturum sınavları bulunamadı.');
    }

    const [{ exam: sozelExam }, { exam: sayisalExam }] = await Promise.all([
      getEnrichedExamOrThrow(sozelRaw.id),
      getEnrichedExamOrThrow(sayisalRaw.id),
    ]);

    const [sozelRes, sayisalRes] = await Promise.all([
      parserParsePdf(file, sozelExam.sections),
      parserParsePdf(file, sayisalExam.sections),
    ]);

    const sozelAnswers = sozelRes?.answers || {};
    const sayisalAnswers = sayisalRes?.answers || {};
    const autoSave = opts?.autoSave !== false;

    let sozelSaved = false;
    let sayisalSaved = false;
    if (autoSave) {
      if ((sozelRes?.parsed_count ?? 0) > 0) {
        const mergedSozel = mergeBookletAnswerKeys(sozelRaw.answer_key_json, sozelAnswers);
        await put('exams', { ...sozelRaw, answer_key_json: mergedSozel });
        sozelSaved = true;
      }
      if ((sayisalRes?.parsed_count ?? 0) > 0) {
        const mergedSayisal = mergeBookletAnswerKeys(sayisalRaw.answer_key_json, sayisalAnswers);
        await put('exams', { ...sayisalRaw, answer_key_json: mergedSayisal });
        sayisalSaved = true;
      }
    }

    const warnings = Array.from(
      new Set([...(sozelRes?.warnings || []), ...(sayisalRes?.warnings || [])].filter(Boolean))
    );

    return {
      ok: true,
      saved: Boolean(sozelSaved || sayisalSaved),
      sozel_exam_id: sozelExam.id,
      sayisal_exam_id: sayisalExam.id,
      sozel_parsed: sozelRes?.parsed_count ?? 0,
      sayisal_parsed: sayisalRes?.parsed_count ?? 0,
      sozel_expected: sozelRes?.expected_count ?? 0,
      sayisal_expected: sayisalRes?.expected_count ?? 0,
      sozel_answers: sozelAnswers,
      sayisal_answers: sayisalAnswers,
      warnings,
    };
  },

  parseGroupAnswerKeyImage: async (groupId, file, optsOrBooklet = null) => {
    const gid = String(groupId || '').trim();
    const exams = await getAll('exams');
    const groupExams = exams.filter((ex) => String(ex.exam_group_id || '') === gid);
    const sozelRaw = groupExams.find((ex) => ex.session_type === 'sozel');
    const sayisalRaw = groupExams.find((ex) => ex.session_type === 'sayisal');
    if (!sozelRaw || !sayisalRaw) {
      throw new Error('Bu gruba ait Sözel ve Sayısal oturum sınavları bulunamadı.');
    }

    const explicitBooklet =
      typeof optsOrBooklet === 'string'
        ? optsOrBooklet.trim().toUpperCase() || null
        : optsOrBooklet?.booklet
        ? String(optsOrBooklet.booklet).trim().toUpperCase()
        : null;
    const autoSave =
      typeof optsOrBooklet === 'object' && optsOrBooklet !== null
        ? optsOrBooklet.autoSave !== false
        : true;

    const [
      { exam: sozelExam, template: sozelTpl },
      { exam: sayisalExam, template: sayisalTpl },
    ] = await Promise.all([
      getEnrichedExamOrThrow(sozelRaw.id),
      getEnrichedExamOrThrow(sayisalRaw.id),
    ]);

    const [sozelRes, sayisalRes] = await Promise.all([
      parserParseImage(
        file,
        sozelExam.sections,
        sozelTpl?.layout_json || null,
        sozelTpl?.reference_image_data || null,
        omrEngine
      ),
      parserParseImage(
        file,
        sayisalExam.sections,
        sayisalTpl?.layout_json || null,
        sayisalTpl?.reference_image_data || null,
        omrEngine
      ),
    ]);

    const sozelAnswers = sozelRes?.answers || {};
    const sayisalAnswers = sayisalRes?.answers || {};

    let sozelSaved = false;
    let sayisalSaved = false;
    if (autoSave) {
      if ((sozelRes?.parsed_count ?? 0) > 0) {
        const mergedSozel = mergeBookletAnswerKeys(
          sozelRaw.answer_key_json,
          sozelAnswers,
          explicitBooklet
        );
        await put('exams', { ...sozelRaw, answer_key_json: mergedSozel });
        sozelSaved = true;
      }
      if ((sayisalRes?.parsed_count ?? 0) > 0) {
        const mergedSayisal = mergeBookletAnswerKeys(
          sayisalRaw.answer_key_json,
          sayisalAnswers,
          explicitBooklet
        );
        await put('exams', { ...sayisalRaw, answer_key_json: mergedSayisal });
        sayisalSaved = true;
      }
    }

    const warnings = Array.from(
      new Set([...(sozelRes?.warnings || []), ...(sayisalRes?.warnings || [])].filter(Boolean))
    );

    return {
      ok: true,
      saved: Boolean(sozelSaved || sayisalSaved),
      sozel_exam_id: sozelExam.id,
      sayisal_exam_id: sayisalExam.id,
      sozel_parsed: sozelRes?.parsed_count ?? 0,
      sayisal_parsed: sayisalRes?.parsed_count ?? 0,
      sozel_expected: sozelRes?.expected_count ?? 0,
      sayisal_expected: sayisalRes?.expected_count ?? 0,
      sozel_answers: sozelAnswers,
      sayisal_answers: sayisalAnswers,
      warnings,
    };
  },

  // Optik Okuma & Kayıt
  scanLive: async (examId, fileOrBlob) => {
    const { exam, template } = await getEnrichedExamOrThrow(examId);
    const layoutJson = template?.layout_json || {};
    const omrRes = await omrEngine.scanTemplateFrame(
      fileOrBlob,
      layoutJson,
      exam.answer_key_json || {}
    );
    const detectedNo = String(omrRes?.detected_student_no || omrRes?.student_no || '').trim();
    const matched = await matchStudentByNo(detectedNo, exam.school_id);
    return {
      ok: Boolean(omrRes?.ok ?? true),
      message: String(omrRes?.message || 'Okuma tamamlandı'),
      quality: omrRes?.quality || {},
      detected_student_no: detectedNo,
      booklet: String(omrRes?.booklet || 'A').trim().toUpperCase() || 'A',
      answers: omrRes?.answers || {},
      low_confidence_questions: omrRes?.low_confidence_questions || [],
      confidence_score: Number(omrRes?.confidence_score ?? 1.0),
      debug_overlay_b64: omrRes?.debug_overlay_b64 || null,
      warped_image_b64: omrRes?.warped_image_b64 || null,
      layout_json: layoutJson,
      matched_student: matched,
    };
  },

  scanGeneric: async (examId, fileOrBlob) => {
    const { exam, template } = await getEnrichedExamOrThrow(examId);
    const layoutJson = template?.layout_json || {};
    const refDataUrl = template?.reference_image_data || '';
    if (!refDataUrl) {
      throw new Error('Bu hazır optik şablonu için referans görsel bulunamadı.');
    }
    const omrRes = await omrEngine.readGenericForm(
      fileOrBlob,
      refDataUrl,
      layoutJson,
      exam.answer_key_json || {}
    );
    const detectedNo = String(omrRes?.detected_student_no || omrRes?.student_no || '').trim();
    const matched = await matchStudentByNo(detectedNo, exam.school_id);
    return {
      ok: Boolean(omrRes?.ok ?? true),
      message: String(omrRes?.message || 'Okuma tamamlandı'),
      quality: omrRes?.quality || {},
      detected_student_no: detectedNo,
      booklet: String(omrRes?.booklet || 'A').trim().toUpperCase() || 'A',
      answers: omrRes?.answers || {},
      low_confidence_questions: omrRes?.low_confidence_questions || [],
      confidence_score: Number(omrRes?.confidence_score ?? 1.0),
      debug_overlay_b64: omrRes?.debug_overlay_b64 || null,
      warped_image_b64: omrRes?.warped_image_b64 || null,
      layout_json: layoutJson,
      matched_student: matched,
    };
  },

  commitScan: async (data) => {
    const examId = Number(data?.exam_id);
    const { exam } = await getEnrichedExamOrThrow(examId);
    const sections = exam.sections || [];
    const answerKey = exam.answer_key_json || {};

    let resolvedStudentId = data?.student_id ? Number(data.student_id) : null;
    if (resolvedStudentId !== null) {
      const stu = await getById('students', resolvedStudentId);
      if (!stu) throw new Error('Seçilen öğrenci bulunamadı.');
    } else if (String(data?.detected_student_no || '').trim()) {
      const matched = await matchStudentByNo(data.detected_student_no, exam.school_id);
      if (matched) resolvedStudentId = Number(matched.id);
    }

    const booklet = String(data?.booklet || 'A').trim().toUpperCase() || 'A';
    const scored = scoreStudentAnswers(data?.answers || {}, answerKey, sections, booklet);

    const allResults = await getAll('exam_results');
    const examResults = allResults.filter((r) => Number(r.exam_id) === examId);

    let existingRow = null;
    if (resolvedStudentId !== null) {
      existingRow = examResults.find((r) => Number(r.student_id) === resolvedStudentId) || null;
    }

    const otherResults = existingRow
      ? examResults.filter((r) => Number(r.id) !== Number(existingRow.id))
      : examResults;

    const draftRow = {
      ...(existingRow || {}),
      exam_id: examId,
      student_id: resolvedStudentId,
      detected_student_no: String(data?.detected_student_no || '').trim(),
      booklet,
      answers: data?.answers || {},
      section_scores: scored.section_scores,
      total_correct: scored.total_correct,
      total_wrong: scored.total_wrong,
      total_empty: scored.total_empty,
      total_net: scored.total_net,
      scan_mode: String(data?.scan_mode || 'live_template'),
      confidence_score: Number(data?.confidence_score ?? 1.0),
    };

    const groupStats = computeGroupStats([...otherResults, draftRow], sections);
    const calc = calculateLgsScore(draftRow.section_scores, sections, groupStats);
    draftRow.lgs_score = calc.lgs_score;
    draftRow.percentile_estimate = estimatePercentile(calc.lgs_score);
    draftRow.scoring_mode = calc.scoring_mode;

    const saved = existingRow
      ? await put('exam_results', draftRow)
      : await add('exam_results', draftRow);

    if (groupStats.scoring_mode === 'group_sd') {
      for (const other of otherResults) {
        const clonedScores = JSON.parse(JSON.stringify(other.section_scores || {}));
        const oCalc = calculateLgsScore(clonedScores, sections, groupStats);
        await put('exam_results', {
          ...other,
          section_scores: clonedScores,
          lgs_score: oCalc.lgs_score,
          percentile_estimate: estimatePercentile(oCalc.lgs_score),
          scoring_mode: oCalc.scoring_mode,
        });
      }
    }

    let studentObj = null;
    if (saved.student_id !== null && saved.student_id !== undefined) {
      const studentsMap = await buildEnrichedStudentsMap();
      studentObj = studentsMap[Number(saved.student_id)] || null;
    }
    const fullName = studentObj
      ? `${studentObj.first_name || ''} ${studentObj.last_name || ''}`.trim()
      : '';

    return {
      ...saved,
      student_no: studentObj?.student_no || null,
      student_name: fullName || null,
      class_name: studentObj?.class_name || null,
      school_name: studentObj?.school_name || null,
    };
  },

  // Raporlar
  updateExamResult: async (resultId, payload = {}) => {
    const rid = Number(resultId);
    const existing = await getById('exam_results', rid);
    if (!existing) throw new Error('Sınav sonucu bulunamadı.');

    const examId = Number(existing.exam_id);
    const { exam } = await getEnrichedExamOrThrow(examId);
    const sections = exam.sections || [];
    const answerKey = exam.answer_key_json || {};

    let nextStudentId = existing.student_id ?? null;
    let nextDetectedNo = String(existing.detected_student_no || '').trim();
    let nextBooklet = String(existing.booklet || 'A').trim().toUpperCase() || 'A';

    const hasStudentIdProp = Object.prototype.hasOwnProperty.call(payload, 'student_id');
    if (hasStudentIdProp) {
      if (payload.student_id !== null && payload.student_id !== undefined && payload.student_id !== '') {
        const targetSid = Number(payload.student_id);
        const stu = await getById('students', targetSid);
        if (!stu) throw new Error('Seçilen öğrenci bulunamadı.');

        const allResults = await getAll('exam_results');
        const conflict = allResults.find(
          (r) =>
            Number(r.exam_id) === examId &&
            Number(r.student_id) === targetSid &&
            Number(r.id) !== rid
        );
        if (conflict) {
          if (!payload.replace_existing) {
            const err = new Error(
              'Bu öğrencinin bu sınavda zaten kayıtlı bir sonucu var. Üzerine yazmak için onay verin.'
            );
            err.status = 409;
            throw err;
          }
          await remove('exam_results', conflict.id);
        }
        nextStudentId = targetSid;
        if (
          !Object.prototype.hasOwnProperty.call(payload, 'detected_student_no') &&
          (!nextDetectedNo || nextDetectedNo.includes('?'))
        ) {
          nextDetectedNo = String(stu.student_no || '').trim();
        }
      } else {
        nextStudentId = null;
      }
    }

    if (
      Object.prototype.hasOwnProperty.call(payload, 'detected_student_no') &&
      payload.detected_student_no !== undefined &&
      payload.detected_student_no !== null
    ) {
      nextDetectedNo = String(payload.detected_student_no).trim();
    }

    let nextSectionScores = existing.section_scores || {};
    let nextTotalCorrect = existing.total_correct ?? 0;
    let nextTotalWrong = existing.total_wrong ?? 0;
    let nextTotalEmpty = existing.total_empty ?? 0;
    let nextTotalNet = existing.total_net ?? 0;

    if (Object.prototype.hasOwnProperty.call(payload, 'booklet') && payload.booklet) {
      const candBk = String(payload.booklet).trim().toUpperCase();
      if (candBk) {
        nextBooklet = candBk;
        const scored = scoreStudentAnswers(
          existing.answers || existing.answers_json || {},
          answerKey,
          sections,
          nextBooklet
        );
        nextSectionScores = scored.section_scores;
        nextTotalCorrect = scored.total_correct;
        nextTotalWrong = scored.total_wrong;
        nextTotalEmpty = scored.total_empty;
        nextTotalNet = scored.total_net;
      }
    }

    const updatedRow = await put('exam_results', {
      ...existing,
      student_id: nextStudentId,
      detected_student_no: nextDetectedNo,
      booklet: nextBooklet,
      section_scores: nextSectionScores,
      total_correct: nextTotalCorrect,
      total_wrong: nextTotalWrong,
      total_empty: nextTotalEmpty,
      total_net: nextTotalNet,
    });

    await recalculateExamCohortScores(examId, sections);
    const refreshedRow = (await getById('exam_results', rid)) || updatedRow;
    let studentObj = null;
    if (refreshedRow.student_id !== null && refreshedRow.student_id !== undefined) {
      const studentsMap = await buildEnrichedStudentsMap();
      studentObj = studentsMap[Number(refreshedRow.student_id)] || null;
    }
    const fullName = studentObj
      ? `${studentObj.first_name || ''} ${studentObj.last_name || ''}`.trim()
      : '';

    return {
      ...refreshedRow,
      student_no: studentObj?.student_no || null,
      student_name: fullName || null,
      class_name: studentObj?.class_name || null,
      school_name: studentObj?.school_name || null,
    };
  },

  deleteExamResult: async (resultId) => {
    const rid = Number(resultId);
    const existing = await getById('exam_results', rid);
    if (!existing) throw new Error('Sınav sonucu bulunamadı.');
    const examId = Number(existing.exam_id);
    const { exam } = await getEnrichedExamOrThrow(examId);
    await remove('exam_results', rid);
    await recalculateExamCohortScores(examId, exam.sections || []);
    return { ok: true, deleted_id: rid, exam_id: examId };
  },

  getExamReport: async (examId) => {
    const eid = Number(examId);
    const [{ exam }, allResults, studentsMap] = await Promise.all([
      getEnrichedExamOrThrow(eid),
      getAll('exam_results'),
      buildEnrichedStudentsMap(),
    ]);
    const results = allResults.filter((r) => Number(r.exam_id) === eid);
    return buildExamReport(exam, results, studentsMap);
  },

  getCombinedExamReport: async (sozelExamId, sayisalExamId) => {
    const sId = Number(sozelExamId);
    const nId = Number(sayisalExamId);
    const [{ exam: sozelExam }, { exam: sayisalExam }, allResults, studentsMap] = await Promise.all([
      getEnrichedExamOrThrow(sId),
      getEnrichedExamOrThrow(nId),
      getAll('exam_results'),
      buildEnrichedStudentsMap(),
    ]);
    const sozelResults = allResults.filter((r) => Number(r.exam_id) === sId);
    const sayisalResults = allResults.filter((r) => Number(r.exam_id) === nId);
    return buildCombinedLgsReport(sozelExam, sozelResults, sayisalExam, sayisalResults, studentsMap);
  },

  downloadExamPdf: async (examId) => {
    const report = await api.getExamReport(examId);
    const pdfBlob = await generateExamReportPdf(report);
    triggerBlobDownload(pdfBlob, `sinav_${examId}_rapor.pdf`);
    return { ok: true };
  },

  downloadCombinedPdf: async (sozelExamId, sayisalExamId) => {
    const report = await api.getCombinedExamReport(sozelExamId, sayisalExamId);
    const pdfBlob = await generateExamReportPdf(report);
    triggerBlobDownload(pdfBlob, `birlesik_lgs_${sozelExamId}_${sayisalExamId}_rapor.pdf`);
    return { ok: true };
  },

  downloadExamCsv: async (examId) => {
    const report = await api.getExamReport(examId);
    const csvText = buildExamCsvContent(report, false);
    const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `sinav_${examId}_rapor.csv`);
    return { ok: true };
  },

  downloadCombinedCsv: async (sozelExamId, sayisalExamId) => {
    const report = await api.getCombinedExamReport(sozelExamId, sayisalExamId);
    const csvText = buildExamCsvContent(report, true);
    const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `birlesik_lgs_${sozelExamId}_${sayisalExamId}.csv`);
    return { ok: true };
  },

  downloadResultPdf: async (resultId) => {
    const rid = Number(resultId);
    const resRow = await getById('exam_results', rid);
    if (!resRow) throw new Error('Sınav sonucu bulunamadı.');

    const [{ exam }, report, studentsMap] = await Promise.all([
      getEnrichedExamOrThrow(resRow.exam_id),
      api.getExamReport(resRow.exam_id),
      buildEnrichedStudentsMap(),
    ]);

    const ranked = (report?.rankings || []).find((r) => Number(r.result_id) === rid);
    const mergedResult = ranked
      ? {
          ...resRow,
          ...ranked,
          answers: resRow.answers || resRow.answers_json || {},
          scoring_mode: report?.scoring_mode || report?.summary?.scoring_mode || 'group_sd',
        }
      : resRow;

    const student =
      resRow.student_id && studentsMap[Number(resRow.student_id)]
        ? studentsMap[Number(resRow.student_id)]
        : {
            student_no: resRow.detected_student_no || '',
            first_name: 'Öğrenci',
            last_name: `#${resRow.detected_student_no || rid}`,
            class_name: '-',
            school_name: exam.school_name || '',
          };

    const pdfBlob = await generateStudentReportCardPdf({
      student,
      exam,
      result: mergedResult,
      combined: null,
    });
    triggerBlobDownload(pdfBlob, `lgs_karne_${rid}.pdf`);
    return { ok: true };
  },

  downloadCombinedStudentPdf: async (sozelExamId, sayisalExamId, studentKey) => {
    const [report, studentsMap] = await Promise.all([
      api.getCombinedExamReport(sozelExamId, sayisalExamId),
      buildEnrichedStudentsMap(),
    ]);
    const ranking = (report?.rankings || []).find(
      (r) => String(r.student_key) === String(studentKey)
    );
    if (!ranking) {
      throw new Error('Birleşik raporda seçilen öğrenci bulunamadı.');
    }
    const student =
      ranking.student_id && studentsMap[Number(ranking.student_id)]
        ? studentsMap[Number(ranking.student_id)]
        : {
            student_no: ranking.student_no || '',
            full_name: ranking.student_name || 'Öğrenci',
            class_name: ranking.class_name || '-',
            school_name: ranking.school_name || '',
          };

    const pdfBlob = await generateStudentReportCardPdf({
      student,
      exam: {
        name: report.summary?.exam_name || 'Sözel + Sayısal Birleşik LGS',
        exam_date: report.summary?.exam_date || new Date().toISOString().slice(0, 10),
        scoring_mode: report.scoring_mode || report.summary?.scoring_mode || 'group_sd',
      },
      result: ranking,
      combined: {
        ...(report.summary || {}),
        scoring_mode: report.scoring_mode || report.summary?.scoring_mode || 'group_sd',
      },
    });
    const safeKey = sanitizeFilename(studentKey, 'ogrenci');
    triggerBlobDownload(pdfBlob, `birlesik_lgs_karne_${safeKey}.pdf`);
    return { ok: true };
  },

  getStudentReport: async (studentId) => {
    const sid = Number(studentId);
    const studentsMap = await buildEnrichedStudentsMap();
    const student = studentsMap[sid];
    if (!student) throw new Error('Öğrenci bulunamadı.');

    const [allResults, allExams] = await Promise.all([getAll('exam_results'), getAll('exams')]);
    const stuResults = allResults.filter((r) => Number(r.student_id) === sid);
    const examsMap = {};
    for (const ex of allExams) {
      examsMap[Number(ex.id)] = ex;
    }
    const history = buildStudentHistory(student, stuResults, examsMap);
    return {
      ...history,
      average_lgs_score: history.summary?.avg_lgs_score ?? 0,
    };
  },

  downloadStudentAllExamsPdf: async (studentId) => {
    const history = await api.getStudentReport(studentId);
    const pdfBlob = await generateStudentAllExamsPdf(history);
    triggerBlobDownload(pdfBlob, `ogrenci_${studentId}_tum_sinavlar.pdf`);
    return { ok: true };
  },

  // Yedekleme & Sıfırlama
  exportBackup: async () => {
    const payload = await exportAllData();
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(blob, `lgs_optik_yedek_${stamp}.json`);
    return { ok: true };
  },

  importBackup: async (file) => {
    if (!file) throw new Error('Yedek dosyası seçilmedi.');
    const text = await file.text();
    const parsed = JSON.parse(text);
    calibrationRefCache.clear();
    return importAllData(parsed);
  },

  resetAllData: async () => {
    calibrationRefCache.clear();
    try {
      const keysToRemove = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('lgs_cal_ref_')) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => sessionStorage.removeItem(k));
    } catch (_) {
      // ignore
    }
    return dbResetAllData();
  },
};
