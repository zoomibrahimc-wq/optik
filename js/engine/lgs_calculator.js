/**
 * 2026 MEB Merkezî Sınav Raporu MSP (100 Taban – 500 Tavan, Boş=200) Standart Sapmalı Puanlama Motoru.
 * backend/scoring/lgs_calculator.py ile birebir uyumludur.
 */

export const BASE_LGS_SCORE = 100.0;
export const MAX_LGS_SCORE = 500.0;
export const SCORE_SPAN = 400.0;

export const OFFICIAL_LGS_WEIGHTS = {
  turkce: 4.0,
  matematik: 4.0,
  fen: 4.0,
  inkilap: 1.0,
  din: 1.0,
  ingilizce: 1.0,
};

// 2026 MEB Merkezî Sınav Raporu Tablo 8 (994.358 katılımcı) psikometrik verileri
export const MEB_2026_TABLE8 = {
  turkce: {
    question_count: 20,
    mean_difficulty: 0.47,
    mean_discrimination: 0.48,
    reliability: 0.82,
    mean_hp: 7.28,
    std_hp: 5.32,
  },
  inkilap: {
    question_count: 10,
    mean_difficulty: 0.53,
    mean_discrimination: 0.60,
    reliability: 0.81,
    mean_hp: 4.36,
    std_hp: 3.40,
  },
  din: {
    question_count: 10,
    mean_difficulty: 0.63,
    mean_discrimination: 0.53,
    reliability: 0.72,
    mean_hp: 5.56,
    std_hp: 2.88,
  },
  ingilizce: {
    question_count: 10,
    mean_difficulty: 0.44,
    mean_discrimination: 0.69,
    reliability: 0.88,
    mean_hp: 3.28,
    std_hp: 3.85,
  },
  matematik: {
    question_count: 20,
    mean_difficulty: 0.28,
    mean_discrimination: 0.52,
    reliability: 0.86,
    mean_hp: 2.72,
    std_hp: 5.26,
  },
  fen: {
    question_count: 20,
    mean_difficulty: 0.45,
    mean_discrimination: 0.54,
    reliability: 0.87,
    mean_hp: 6.80,
    std_hp: 5.98,
  },
};

export const MEB_REF_STATS = {
  turkce: { mean: 7.28, std: 5.32 },
  inkilap: { mean: 4.36, std: 3.40 },
  din: { mean: 5.56, std: 2.88 },
  ingilizce: { mean: 3.28, std: 3.85 },
  matematik: { mean: 2.72, std: 5.26 },
  fen: { mean: 6.80, std: 5.98 },
};

export const PERCENTILE_ANCHORS = [
  [100.0, 99.99],
  [200.0, 92.0],
  [250.0, 72.0],
  [292.0, 50.0],
  [340.0, 26.0],
  [385.0, 12.0],
  [425.0, 5.0],
  [460.0, 1.5],
  [485.0, 0.35],
  [500.0, 0.05],
];

function roundTo(val, decimals = 2) {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(val) + Number.EPSILON) * factor) / factor;
}

function parseJsonSafe(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

function cloneObj(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getStudentFromMap(studentsMap, sid) {
  if (sid === undefined || sid === null) return null;
  if (studentsMap instanceof Map) {
    return studentsMap.get(sid) || studentsMap.get(Number(sid)) || studentsMap.get(String(sid)) || null;
  }
  if (studentsMap && typeof studentsMap === 'object') {
    return studentsMap[sid] || studentsMap[String(sid)] || null;
  }
  return null;
}

function getExamFromMap(examsMap, eid) {
  if (eid === undefined || eid === null) return null;
  if (examsMap instanceof Map) {
    return examsMap.get(eid) || examsMap.get(Number(eid)) || examsMap.get(String(eid)) || null;
  }
  if (examsMap && typeof examsMap === 'object') {
    return examsMap[eid] || examsMap[String(eid)] || null;
  }
  return null;
}

function getDefaultRefStat(secKey, qCount) {
  const known = MEB_REF_STATS[secKey];
  if (known) {
    return { mean: known.mean, std: known.std };
  }
  const qc = Math.max(1, Number(qCount) || 10);
  return {
    mean: roundTo(0.44 * qc, 2),
    std: roundTo(Math.max(1.0, 0.24 * qc), 2),
  };
}

function getQuestionNumbers(sec) {
  let qCount = parseInt(sec?.question_count || 0, 10);
  const questions = Array.isArray(sec?.questions) ? sec.questions : [];
  if (qCount <= 0 && questions.length > 0) {
    qCount = questions.length;
  }
  if (questions.length > 0 && questions.length === qCount) {
    return questions.map((q, idx) => parseInt(q?.number ?? idx + 1, 10));
  }
  const nums = [];
  for (let i = 1; i <= qCount; i += 1) {
    nums.push(i);
  }
  return nums;
}

function extractSectionsFromExam(exam) {
  if (!exam || typeof exam !== 'object') return [];
  let sections = parseJsonSafe(exam.sections, null);
  if (!Array.isArray(sections) || sections.length === 0) {
    sections = parseJsonSafe(exam.sections_json, null);
  }
  if (!Array.isArray(sections) || sections.length === 0) {
    const layout = parseJsonSafe(exam.layout_json, {});
    if (layout && Array.isArray(layout.sections)) {
      sections = layout.sections;
    }
  }
  return Array.isArray(sections) ? sections : [];
}

export function resolveAnswerKeyForBooklet(answerKey, booklet = 'A') {
  if (!answerKey || typeof answerKey !== 'object') {
    return {};
  }

  let isBookletKeyed = false;
  for (const [k, v] of Object.entries(answerKey)) {
    const up = String(k).trim().toUpperCase();
    if ((up === 'A' || up === 'B' || up === 'C' || up === 'D' || up === 'E') && v && typeof v === 'object' && !Array.isArray(v)) {
      const vals = Object.values(v);
      if (vals.length === 0 || vals.some((inner) => inner && typeof inner === 'object')) {
        isBookletKeyed = true;
        break;
      }
    }
  }

  if (isBookletKeyed) {
    const bKey = String(booklet || 'A').trim().toUpperCase();
    if (answerKey[bKey] && typeof answerKey[bKey] === 'object') {
      return answerKey[bKey];
    }
    for (const [k, v] of Object.entries(answerKey)) {
      if (String(k).trim().toUpperCase() === bKey && v && typeof v === 'object') {
        return v;
      }
    }
    for (const fb of ['A', 'B', 'C', 'D', 'E']) {
      if (answerKey[fb] && typeof answerKey[fb] === 'object') {
        return answerKey[fb];
      }
    }
    return {};
  }

  return answerKey;
}

export function scoreStudentAnswers(
  studentAnswers,
  answerKey,
  sectionsSchema,
  booklet = 'A'
) {
  const resolvedKey = resolveAnswerKeyForBooklet(answerKey, booklet);
  const stuAns = studentAnswers || {};
  const sections = Array.isArray(sectionsSchema) ? sectionsSchema : [];

  const sectionScores = {};
  let totalCorrect = 0;
  let totalWrong = 0;
  let totalEmpty = 0;
  let totalMulti = 0;
  let totalNet = 0.0;

  for (const sec of sections) {
    const key = String(sec.key);
    const name = String(sec.name || key);
    const coeff = Number(sec.coefficient ?? OFFICIAL_LGS_WEIGHTS[key] ?? 1.0);
    const qNums = getQuestionNumbers(sec);
    const qCount = qNums.length;

    const secStudent = stuAns[key] || {};
    const secKey = resolvedKey[key] || {};

    let correct = 0;
    let wrong = 0;
    let empty = 0;
    let multi = 0;

    for (const qNum of qNums) {
      const qStr = String(qNum);
      const rawAns = secStudent[qStr] !== undefined ? secStudent[qStr] : secStudent[qNum];
      const ans = rawAns !== undefined && rawAns !== null ? String(rawAns).trim().toUpperCase() : '';

      const rawCorrect = secKey[qStr] !== undefined ? secKey[qStr] : secKey[qNum];
      const correctAns =
        rawCorrect !== undefined && rawCorrect !== null
          ? String(rawCorrect).trim().toUpperCase()
          : '';

      if (ans === '' || ans === 'EMPTY' || ans === 'BOS' || ans === '-') {
        empty += 1;
      } else if (ans === 'MULTI' || ans.length > 1) {
        wrong += 1;
        multi += 1;
      } else if (correctAns === 'IPTAL' || correctAns === '*') {
        correct += 1;
      } else if (correctAns === '') {
        empty += 1;
      } else if (ans === correctAns) {
        correct += 1;
      } else {
        wrong += 1;
      }
    }

    const net = roundTo(correct - wrong / 3.0, 2);

    sectionScores[key] = {
      key,
      name,
      coefficient: coeff,
      question_count: qCount,
      correct,
      wrong,
      empty,
      multi,
      net,
      mean: 0.0,
      std: 0.0,
      z_score: 0.0,
      sp: 50.0,
      asp: 0.0,
      weighted_contribution: 0.0,
      point_per_net: 0.0,
    };

    totalCorrect += correct;
    totalWrong += wrong;
    totalEmpty += empty;
    totalMulti += multi;
    totalNet += net;
  }

  return {
    section_scores: sectionScores,
    total_correct: totalCorrect,
    total_wrong: totalWrong,
    total_empty: totalEmpty,
    total_multi: totalMulti,
    total_net: roundTo(totalNet, 2),
  };
}

export function computeGroupStats(results, sectionsSchema) {
  const rows = Array.isArray(results) ? results : [];
  const sections = Array.isArray(sectionsSchema) ? sectionsSchema : [];

  const statsSections = {};
  let anyGroupSd = false;

  for (const sec of sections) {
    const key = String(sec.key);
    const qCount = Math.max(1, parseInt(sec.question_count || 0, 10) || 10);
    const nets = [];

    for (const r of rows) {
      const scMap = parseJsonSafe(r?.section_scores ?? r?.section_scores_json, {});
      if (scMap && typeof scMap === 'object' && scMap[key] && typeof scMap[key] === 'object') {
        const val = Number(scMap[key].net ?? 0.0);
        if (Number.isFinite(val)) {
          nets.push(val);
        }
      }
    }

    const n = nets.length;
    if (n > 0) {
      const meanRaw = nets.reduce((acc, v) => acc + v, 0) / n;
      const variance = nets.reduce((acc, v) => acc + (v - meanRaw) * (v - meanRaw), 0) / n;
      const stdRaw = Math.sqrt(variance);
      const minNet = Math.min(...nets);
      const maxNet = Math.max(...nets);

      if (n >= 2 && stdRaw > 0.05) {
        anyGroupSd = true;
        statsSections[key] = {
          key,
          n,
          mean: roundTo(meanRaw, 4),
          std: roundTo(stdRaw, 4),
          min_net: roundTo(minNet, 2),
          max_net: roundTo(maxNet, 2),
          source: 'group_sd',
        };
        continue;
      }

      const ref = getDefaultRefStat(key, qCount);
      statsSections[key] = {
        key,
        n,
        mean: ref.mean,
        std: ref.std,
        min_net: roundTo(minNet, 2),
        max_net: roundTo(maxNet, 2),
        source: 'reference_sd',
      };
    } else {
      const ref = getDefaultRefStat(key, qCount);
      statsSections[key] = {
        key,
        n: 0,
        mean: ref.mean,
        std: ref.std,
        min_net: 0.0,
        max_net: 0.0,
        source: 'reference_sd',
      };
    }
  }

  return {
    n: rows.length,
    scoring_mode: anyGroupSd ? 'group_sd' : 'reference_sd',
    sections: statsSections,
  };
}

export function calculateLgsScore(sectionScores, sectionsSchema, groupStats = null) {
  const scoresMap =
    sectionScores && typeof sectionScores === 'object' && sectionScores.section_scores
      ? sectionScores.section_scores
      : sectionScores || {};
  const sections = Array.isArray(sectionsSchema) ? sectionsSchema : [];

  const statsSections =
    groupStats && typeof groupStats === 'object'
      ? groupStats.sections || groupStats
      : {};
  const scoringMode =
    groupStats && groupStats.scoring_mode === 'group_sd' ? 'group_sd' : 'reference_sd';

  let weightedNet = 0.0;
  let tasp = 0.0;
  let taspMin = 0.0;
  let taspMax = 0.0;

  const perSectionCalc = {};
  let validSections = 0;

  for (const sec of sections) {
    const key = String(sec.key);
    const coeff = Number(sec.coefficient ?? OFFICIAL_LGS_WEIGHTS[key] ?? 1.0);
    const s = scoresMap[key];
    const qCount = parseInt(sec.question_count ?? s?.question_count ?? 0, 10) || 0;
    if (qCount <= 0 || coeff <= 0) continue;

    validSections += 1;
    const hpMin = -qCount / 3.0;
    const hpMax = qCount;
    const hasExactDw =
      s && typeof s === 'object' && s.correct !== undefined && s.correct !== null && s.wrong !== undefined && s.wrong !== null;
    const rawNet = hasExactDw ? Number(s.correct) - Number(s.wrong) / 3.0 : Number(s?.net ?? 0.0);
    const netVal = Math.min(hpMax, Math.max(hpMin, rawNet));
    weightedNet += netVal * coeff;

    const st = statsSections[key];
    const ref = getDefaultRefStat(key, qCount);
    const meanI = st && Number.isFinite(Number(st.mean)) ? Number(st.mean) : ref.mean;
    const stdI =
      st && Number.isFinite(Number(st.std)) && Number(st.std) > 0.05
        ? Number(st.std)
        : ref.std;

    const zI = (netVal - meanI) / stdI;
    const spI = 50.0 + 10.0 * zI;
    const spMinI = 50.0 + 10.0 * ((hpMin - meanI) / stdI);
    const spMaxI = 50.0 + 10.0 * ((hpMax - meanI) / stdI);
    const aspI = coeff * spI;

    tasp += aspI;
    taspMin += coeff * spMinI;
    taspMax += coeff * spMaxI;

    perSectionCalc[key] = {
      coeff,
      meanI,
      stdI,
      zI,
      spI,
      spMinI,
      aspI,
    };
  }

  if (validSections === 0) {
    return {
      lgs_score: BASE_LGS_SCORE,
      weighted_net: 0.0,
      scoring_mode: scoringMode,
      total_asp: 0.0,
    };
  }

  const denom = Math.max(1e-9, taspMax - taspMin);
  const rawScore = BASE_LGS_SCORE + SCORE_SPAN * ((tasp - taspMin) / denom);
  const lgsScore = roundTo(Math.min(MAX_LGS_SCORE, Math.max(BASE_LGS_SCORE, rawScore)), 2);

  for (const sec of sections) {
    const key = String(sec.key);
    const calc = perSectionCalc[key];
    const s = scoresMap[key];
    if (!calc || !s || typeof s !== 'object') continue;

    const contrib = SCORE_SPAN * calc.coeff * ((calc.spI - calc.spMinI) / denom);
    const ppn = SCORE_SPAN * calc.coeff * (10.0 / calc.stdI) / denom;

    s.mean = roundTo(calc.meanI, 2);
    s.std = roundTo(calc.stdI, 2);
    s.z_score = roundTo(calc.zI, 3);
    s.sp = roundTo(calc.spI, 2);
    s.asp = roundTo(calc.aspI, 2);
    s.weighted_contribution = roundTo(Math.max(0.0, Math.min(SCORE_SPAN, contrib)), 2);
    s.point_per_net = roundTo(Math.max(0.0, ppn), 3);
  }

  return {
    lgs_score: lgsScore,
    weighted_net: roundTo(weightedNet, 2),
    scoring_mode: scoringMode,
    total_asp: roundTo(tasp, 2),
  };
}

export function estimatePercentile(lgsScore) {
  const score = Math.min(MAX_LGS_SCORE, Math.max(BASE_LGS_SCORE, Number(lgsScore) || BASE_LGS_SCORE));
  for (let i = 0; i < PERCENTILE_ANCHORS.length - 1; i += 1) {
    const [sLow, pLow] = PERCENTILE_ANCHORS[i];
    const [sHigh, pHigh] = PERCENTILE_ANCHORS[i + 1];
    if (score >= sLow && score <= sHigh) {
      const ratio = (score - sLow) / (sHigh - sLow);
      return roundTo(pLow + ratio * (pHigh - pLow), 2);
    }
  }
  return 99.99;
}

function difficultyLabel(correctRate) {
  if (correctRate >= 85.0) return 'Çok Kolay';
  if (correctRate >= 70.0) return 'Kolay';
  if (correctRate >= 40.0) return 'Orta';
  if (correctRate >= 20.0) return 'Zor';
  return 'Çok Zor';
}

function buildItemAnalysis(sections, rankings, answerKeyResolver) {
  const itemAnalysis = [];
  for (const sec of sections) {
    const k = String(sec.key);
    const secName = String(sec.name || k);
    const choices = (Array.isArray(sec.choices) ? sec.choices : ['A', 'B', 'C', 'D']).map((c) =>
      String(c).toUpperCase()
    );
    const qNums = getQuestionNumbers(sec);

    for (const qNum of qNums) {
      const qStr = String(qNum);
      const defaultKey = answerKeyResolver('A', k);
      const refCorrect = String(defaultKey[qStr] ?? defaultKey[qNum] ?? '').trim().toUpperCase();

      const dist = {};
      for (const c of choices) dist[c] = 0;
      dist.EMPTY = 0;
      dist.MULTI = 0;

      let correctCount = 0;
      let wrongCount = 0;
      let emptyCount = 0;
      let multiCount = 0;
      const distractorCounts = {};

      for (const r of rankings) {
        const booklet = r.booklet || 'A';
        const stuKeySec = answerKeyResolver(booklet, k);
        const qCorrectRaw = stuKeySec[qStr] ?? stuKeySec[qNum] ?? refCorrect;
        const qCorrect = String(qCorrectRaw ?? '').trim().toUpperCase();

        const ansMap = (r._answers && r._answers[k]) || {};
        const rawAns = ansMap[qStr] ?? ansMap[qNum] ?? '';
        const ans = rawAns !== null && rawAns !== undefined ? String(rawAns).trim().toUpperCase() : '';

        if (ans === '' || ans === 'EMPTY' || ans === 'BOS' || ans === '-') {
          emptyCount += 1;
          dist.EMPTY += 1;
        } else if (ans === 'MULTI' || ans.length > 1) {
          wrongCount += 1;
          multiCount += 1;
          dist.MULTI += 1;
        } else {
          dist[ans] = (dist[ans] || 0) + 1;
          if (qCorrect === 'IPTAL' || qCorrect === '*' || (qCorrect !== '' && ans === qCorrect)) {
            correctCount += 1;
          } else if (qCorrect === '') {
            emptyCount += 1;
          } else {
            wrongCount += 1;
            distractorCounts[ans] = (distractorCounts[ans] || 0) + 1;
          }
        }
      }

      const totalResp = rankings.length;
      const correctRate = totalResp > 0 ? roundTo((correctCount / totalResp) * 100.0, 1) : 0.0;

      let mostDistractor = null;
      let maxDistCount = -1;
      for (const [choice, cnt] of Object.entries(distractorCounts)) {
        if (cnt > maxDistCount) {
          maxDistCount = cnt;
          mostDistractor = choice;
        }
      }

      itemAnalysis.push({
        section_key: k,
        section_name: secName,
        question_number: qNum,
        correct_choice: refCorrect,
        total_responses: totalResp,
        correct_count: correctCount,
        wrong_count: wrongCount,
        empty_count: emptyCount,
        multi_count: multiCount,
        correct_rate: correctRate,
        most_common_distractor: mostDistractor,
        difficulty_level: difficultyLabel(correctRate),
        choice_distribution: dist,
      });
    }
  }
  return itemAnalysis;
}

function computeSectionPsychometrics(sections, rowsWithAnswers, answerKeyResolver) {
  const out = {};
  const rows = Array.isArray(rowsWithAnswers) ? rowsWithAnswers : [];
  const n = rows.length;

  for (const sec of sections) {
    const k = String(sec.key);
    const qNums = getQuestionNumbers(sec);
    const qCnt = qNums.length;
    const mebRef = MEB_2026_TABLE8[k] ? { ...MEB_2026_TABLE8[k] } : null;

    if (n === 0 || qCnt === 0) {
      out[k] = {
        avg_difficulty: null,
        avg_discrimination: null,
        kr20_reliability: null,
        meb_2026_ref: mebRef,
      };
      continue;
    }

    const binaryMatrix = [];
    const totCorrects = [];
    for (const r of rows) {
      const booklet = r.booklet || 'A';
      const defaultSecKey = answerKeyResolver('A', k) || {};
      const stuSecKey = answerKeyResolver(booklet, k) || {};
      const secAns = (r._answers && r._answers[k]) || {};
      const vec = [];
      let sTot = 0;
      for (const qNum of qNums) {
        const qStr = String(qNum);
        const qCorrectRaw = stuSecKey[qStr] ?? stuSecKey[qNum] ?? defaultSecKey[qStr] ?? defaultSecKey[qNum] ?? '';
        const qCorrect = String(qCorrectRaw ?? '').trim().toUpperCase();
        const rawAns = secAns[qStr] ?? secAns[qNum] ?? '';
        const ans = rawAns !== null && rawAns !== undefined ? String(rawAns).trim().toUpperCase() : '';
        let isRight = 0;
        if (ans !== '' && ans !== 'EMPTY' && ans !== 'BOS' && ans !== '-' && ans !== 'MULTI' && ans.length <= 1) {
          if (qCorrect === 'IPTAL' || qCorrect === '*' || (qCorrect !== '' && ans === qCorrect)) {
            isRight = 1;
          }
        }
        vec.push(isRight);
        sTot += isRight;
      }
      binaryMatrix.push(vec);
      totCorrects.push(sTot);
    }

    const pVals = [];
    for (let j = 0; j < qCnt; j += 1) {
      let cSum = 0;
      for (let u = 0; u < n; u += 1) cSum += binaryMatrix[u][j];
      pVals.push(cSum / n);
    }
    const avgDiff = roundTo(pVals.reduce((a, b) => a + b, 0) / qCnt, 2);

    let kr20 = null;
    if (n >= 2 && qCnt >= 2) {
      const meanT = totCorrects.reduce((a, b) => a + b, 0) / n;
      const varT = totCorrects.reduce((acc, s) => acc + (s - meanT) ** 2, 0) / n;
      if (varT > 1e-9) {
        const sumPq = pVals.reduce((acc, p) => acc + p * (1.0 - p), 0);
        const alpha = (qCnt / (qCnt - 1.0)) * (1.0 - sumPq / varT);
        kr20 = roundTo(Math.max(-1.0, Math.min(1.0, alpha)), 2);
      }
    }

    let avgDisc = null;
    if (n >= 4) {
      const kGrp = Math.max(1, Math.round(0.27 * n));
      const order = Array.from({ length: n }, (_, idx) => idx).sort(
        (a, b) => totCorrects[b] - totCorrects[a]
      );
      const topIdx = order.slice(0, kGrp);
      const botIdx = order.slice(n - kGrp);
      let discSum = 0;
      for (let j = 0; j < qCnt; j += 1) {
        let uCnt = 0;
        let lCnt = 0;
        for (const u of topIdx) uCnt += binaryMatrix[u][j];
        for (const u of botIdx) lCnt += binaryMatrix[u][j];
        discSum += (uCnt - lCnt) / kGrp;
      }
      avgDisc = roundTo(discSum / qCnt, 2);
    }

    out[k] = {
      avg_difficulty: avgDiff,
      avg_discrimination: avgDisc,
      kr20_reliability: kr20,
      meb_2026_ref: mebRef,
    };
  }
  return out;
}

function buildClassAndSectionAggregates(
  sections,
  rankings,
  secAgg,
  groupStats,
  dummySampleScores,
  psychometrics = {}
) {
  const classBuckets = new Map();
  for (const r of rankings) {
    const cls = r.class_name || 'Sınıfsız';
    if (!classBuckets.has(cls)) classBuckets.set(cls, []);
    classBuckets.get(cls).push(r);
  }

  const classAverages = [];
  for (const [clsName, items] of Array.from(classBuckets.entries()).sort((a, b) =>
    a[0].localeCompare(b[0], 'tr')
  )) {
    const cnt = items.length;
    const clsScores = items.map((x) => x.lgs_score);
    const secNets = {};
    for (const sec of sections) {
      const k = String(sec.key);
      const vals = items
        .map((x) => x.section_scores?.[k])
        .filter((sc) => sc && typeof sc === 'object')
        .map((sc) => Number(sc.net ?? 0.0));
      secNets[k] = vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : 0.0;
    }

    classAverages.push({
      class_name: clsName,
      student_count: cnt,
      avg_lgs_score: roundTo(clsScores.reduce((a, b) => a + b, 0) / cnt, 2),
      max_lgs_score: roundTo(Math.max(...clsScores), 2),
      min_lgs_score: roundTo(Math.min(...clsScores), 2),
      avg_total_net: roundTo(items.reduce((a, x) => a + x.total_net, 0) / cnt, 2),
      section_avg_nets: secNets,
    });
  }
  classAverages.sort((a, b) => b.avg_lgs_score - a.avg_lgs_score);

  const sectionAverages = [];
  const statsMap = groupStats?.sections || {};
  for (const sec of sections) {
    const k = String(sec.key);
    const agg = secAgg[k];
    const st = statsMap[k] || {};
    const cnt = agg.count;
    const qCnt = Math.max(1, agg.question_count);
    const avgC = cnt > 0 ? roundTo(agg.sum_correct / cnt, 2) : 0.0;
    const avgW = cnt > 0 ? roundTo(agg.sum_wrong / cnt, 2) : 0.0;
    const avgE = cnt > 0 ? roundTo(agg.sum_empty / cnt, 2) : 0.0;
    const avgN = cnt > 0 ? roundTo(agg.sum_net / cnt, 2) : 0.0;
    const successRate = cnt > 0 ? roundTo((Math.max(0.0, avgN) / qCnt) * 100.0, 1) : 0.0;
    const ppn = Number(dummySampleScores?.[k]?.point_per_net ?? 0.0);

    const psy = psychometrics[k] || {};
    const avgDiff = psy.avg_difficulty !== undefined && psy.avg_difficulty !== null
      ? psy.avg_difficulty
      : cnt > 0
      ? roundTo(avgC / qCnt, 2)
      : null;
    const mebRef = psy.meb_2026_ref || (MEB_2026_TABLE8[k] ? { ...MEB_2026_TABLE8[k] } : null);

    sectionAverages.push({
      key: k,
      name: agg.name,
      question_count: agg.question_count,
      coefficient: agg.coefficient,
      avg_correct: avgC,
      avg_wrong: avgW,
      avg_empty: avgE,
      avg_net: avgN,
      mean_net: roundTo(st.mean ?? avgN, 2),
      std_dev: roundTo(st.std ?? 0.0, 2),
      std: roundTo(st.std ?? 0.0, 2),
      min_net: roundTo(st.min_net ?? 0.0, 2),
      max_net: roundTo(st.max_net ?? 0.0, 2),
      point_per_net: roundTo(ppn, 3),
      stats_source: st.source || 'reference_sd',
      success_rate: successRate,
      avg_difficulty: avgDiff,
      avg_discrimination: psy.avg_discrimination ?? null,
      kr20_reliability: psy.kr20_reliability ?? null,
      meb_2026_ref: mebRef,
    });
  }

  return { classAverages, sectionAverages };
}

export function buildExamReport(exam, results, studentsMap = {}) {
  const sections = extractSectionsFromExam(exam);
  const answerKey = parseJsonSafe(exam?.answer_key_json ?? exam?.answer_key, {});
  const rows = Array.isArray(results) ? results : [];

  const preparedResults = rows.map((res) => {
    const cloned = { ...res };
    const answers = parseJsonSafe(res.answers ?? res.answers_json, {});
    let secScores = parseJsonSafe(res.section_scores ?? res.section_scores_json, null);

    if (!secScores || typeof secScores !== 'object' || Object.keys(secScores).length === 0) {
      const scored = scoreStudentAnswers(answers, answerKey, sections, res.booklet || 'A');
      secScores = scored.section_scores;
      cloned.total_correct = scored.total_correct;
      cloned.total_wrong = scored.total_wrong;
      cloned.total_empty = scored.total_empty;
      cloned.total_net = scored.total_net;
    } else {
      secScores = cloneObj(secScores);
    }

    cloned._answers = answers;
    cloned.section_scores = secScores;
    return cloned;
  });

  const groupStats = computeGroupStats(preparedResults, sections);

  // Referans point_per_net değerlerini almak için örnek skorlama
  const refSectionScores = {};
  for (const sec of sections) {
    refSectionScores[String(sec.key)] = {
      key: String(sec.key),
      question_count: parseInt(sec.question_count || 0, 10),
      net: 1.0,
    };
  }
  calculateLgsScore(refSectionScores, sections, groupStats);

  const secAgg = {};
  for (const sec of sections) {
    const k = String(sec.key);
    secAgg[k] = {
      key: k,
      name: String(sec.name || k),
      question_count: parseInt(sec.question_count || 0, 10),
      coefficient: Number(sec.coefficient ?? OFFICIAL_LGS_WEIGHTS[k] ?? 1.0),
      sum_correct: 0,
      sum_wrong: 0,
      sum_empty: 0,
      sum_net: 0.0,
      count: 0,
    };
  }

  const rankings = [];
  for (const res of preparedResults) {
    const sid = res.student_id;
    const student = getStudentFromMap(studentsMap, sid);
    const studentName = student
      ? `${student.first_name || ''} ${student.last_name || ''}`.trim()
      : `Öğrenci #${res.detected_student_no || res.id}`;
    const studentNo = student ? student.student_no : res.detected_student_no || '';
    const className = (student && student.class_name) || 'Sınıfsız';
    const schoolName = (student && student.school_name) || null;

    const scoreRes = calculateLgsScore(res.section_scores, sections, groupStats);
    const lgsScore = scoreRes.lgs_score;
    const pct = estimatePercentile(lgsScore);

    const studentKey =
      sid !== undefined && sid !== null
        ? `id:${sid}`
        : studentNo
        ? `no:${studentNo}`
        : `res:${res.id}`;

    const entry = {
      result_id: res.id,
      student_id: sid ?? null,
      student_key: studentKey,
      student_no: studentNo || '',
      student_name: studentName,
      class_name: className,
      school_name: schoolName,
      booklet: res.booklet || 'A',
      total_correct: parseInt(res.total_correct || 0, 10),
      total_wrong: parseInt(res.total_wrong || 0, 10),
      total_empty: parseInt(res.total_empty || 0, 10),
      total_net: roundTo(Number(res.total_net || 0.0), 2),
      lgs_score: lgsScore,
      percentile_estimate: pct,
      section_scores: res.section_scores,
      _answers: res._answers,
    };
    rankings.push(entry);

    for (const [k, agg] of Object.entries(secAgg)) {
      const sc = res.section_scores[k];
      if (sc && typeof sc === 'object') {
        agg.sum_correct += parseInt(sc.correct || 0, 10);
        agg.sum_wrong += parseInt(sc.wrong || 0, 10);
        agg.sum_empty += parseInt(sc.empty || 0, 10);
        agg.sum_net += Number(sc.net || 0.0);
        agg.count += 1;
      }
    }
  }

  rankings.sort((a, b) => {
    if (b.lgs_score !== a.lgs_score) return b.lgs_score - a.lgs_score;
    if (b.total_net !== a.total_net) return b.total_net - a.total_net;
    return b.total_correct - a.total_correct;
  });
  rankings.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  const participantCount = rankings.length;
  const examSummary =
    participantCount > 0
      ? {
          exam_id: exam?.id,
          exam_name: exam?.name,
          exam_date: exam?.exam_date,
          exam_group_id: exam?.exam_group_id ?? null,
          session_type: exam?.session_type || 'single',
          participant_count: participantCount,
          scoring_mode: groupStats.scoring_mode,
          base_score: BASE_LGS_SCORE,
          max_score: MAX_LGS_SCORE,
          avg_lgs_score: roundTo(rankings.reduce((a, r) => a + r.lgs_score, 0) / participantCount, 2),
          max_lgs_score: roundTo(Math.max(...rankings.map((r) => r.lgs_score)), 2),
          min_lgs_score: roundTo(Math.min(...rankings.map((r) => r.lgs_score)), 2),
          avg_total_net: roundTo(rankings.reduce((a, r) => a + r.total_net, 0) / participantCount, 2),
          avg_total_correct: roundTo(
            rankings.reduce((a, r) => a + r.total_correct, 0) / participantCount,
            2
          ),
          avg_total_wrong: roundTo(
            rankings.reduce((a, r) => a + r.total_wrong, 0) / participantCount,
            2
          ),
          avg_total_empty: roundTo(
            rankings.reduce((a, r) => a + r.total_empty, 0) / participantCount,
            2
          ),
        }
      : {
          exam_id: exam?.id,
          exam_name: exam?.name,
          exam_date: exam?.exam_date,
          exam_group_id: exam?.exam_group_id ?? null,
          session_type: exam?.session_type || 'single',
          participant_count: 0,
          scoring_mode: groupStats.scoring_mode,
          base_score: BASE_LGS_SCORE,
          max_score: MAX_LGS_SCORE,
          avg_lgs_score: 0.0,
          max_lgs_score: 0.0,
          min_lgs_score: 0.0,
          avg_total_net: 0.0,
          avg_total_correct: 0.0,
          avg_total_wrong: 0.0,
          avg_total_empty: 0.0,
        };

  const psychometrics = computeSectionPsychometrics(sections, rankings, (booklet, secKey) => {
    const resolved = resolveAnswerKeyForBooklet(answerKey, booklet);
    return (resolved && resolved[secKey]) || {};
  });

  const { classAverages, sectionAverages } = buildClassAndSectionAggregates(
    sections,
    rankings,
    secAgg,
    groupStats,
    refSectionScores,
    psychometrics
  );

  const itemAnalysis = buildItemAnalysis(sections, rankings, (booklet, secKey) => {
    const resolved = resolveAnswerKeyForBooklet(answerKey, booklet);
    return (resolved && resolved[secKey]) || {};
  });

  const cleanRankings = rankings.map(({ _answers, ...rest }) => rest);

  return {
    summary: examSummary,
    exam_summary: examSummary,
    scoring_mode: groupStats.scoring_mode,
    rankings: cleanRankings,
    class_averages: classAverages,
    section_averages: sectionAverages,
    item_analysis: itemAnalysis,
  };
}

export function buildCombinedLgsReport(
  sozelExam,
  sozelResults,
  sayisalExam,
  sayisalResults,
  studentsMap = {}
) {
  const sozelSections = extractSectionsFromExam(sozelExam);
  const sayisalSections = extractSectionsFromExam(sayisalExam);
  const sozelKey = parseJsonSafe(sozelExam?.answer_key_json ?? sozelExam?.answer_key, {});
  const sayisalKey = parseJsonSafe(sayisalExam?.answer_key_json ?? sayisalExam?.answer_key, {});

  const combinedSections = [];
  const seenKeys = new Set();
  const sozelKeySet = new Set();
  const sayisalKeySet = new Set();

  for (const sec of sozelSections) {
    const k = String(sec.key);
    sozelKeySet.add(k);
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      combinedSections.push(cloneObj(sec));
    }
  }
  for (const sec of sayisalSections) {
    const k = String(sec.key);
    sayisalKeySet.add(k);
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      combinedSections.push(cloneObj(sec));
    }
  }

  const normStuNo = (rawNo) => {
    const c = String(rawNo || '')
      .trim()
      .replace(/^[?_\-\s]+|[?_\-\s]+$/g, '');
    if (!c) return '';
    if (!c.includes('?') && !c.includes('_')) {
      const compact = c.replace(/[\s\-]/g, '');
      const digits = c.replace(/\D/g, '');
      if (digits && digits === compact) {
        return digits.replace(/^0+/, '') || '0';
      }
    }
    return c.toLowerCase();
  };

  const getStuKey = (res, prefix) => {
    if (res.student_id !== undefined && res.student_id !== null) {
      return `id:${res.student_id}`;
    }
    const no = normStuNo(res.detected_student_no);
    if (no) {
      return `no:${no}`;
    }
    return `res:${prefix}:${res.id}`;
  };

  const mergedMap = new Map();

  const ingest = (resultsList, kind) => {
    for (const res of Array.isArray(resultsList) ? resultsList : []) {
      const sKey = getStuKey(res, kind);
      if (!mergedMap.has(sKey)) {
        mergedMap.set(sKey, {
          student_key: sKey,
          student_id: res.student_id ?? null,
          detected_student_no: String(res.detected_student_no || '').trim(),
          sozel: null,
          sayisal: null,
        });
      }
      const bucket = mergedMap.get(sKey);
      if (bucket.student_id == null && res.student_id != null) {
        bucket.student_id = res.student_id;
      }
      if (!bucket.detected_student_no && res.detected_student_no) {
        bucket.detected_student_no = String(res.detected_student_no).trim();
      }
      bucket[kind] = res;
    }
  };

  ingest(sozelResults, 'sozel');
  ingest(sayisalResults, 'sayisal');

  // Katılımcıların gerçek girdikleri oturumlardan grup standart sapmalarını hesapla
  const statsInputResults = [];
  for (const r of Array.isArray(sozelResults) ? sozelResults : []) {
    const ans = parseJsonSafe(r.answers ?? r.answers_json, {});
    let sc = parseJsonSafe(r.section_scores ?? r.section_scores_json, null);
    if (!sc || Object.keys(sc).length === 0) {
      sc = scoreStudentAnswers(ans, sozelKey, sozelSections, r.booklet || 'A').section_scores;
    }
    statsInputResults.push({ section_scores: sc });
  }
  for (const r of Array.isArray(sayisalResults) ? sayisalResults : []) {
    const ans = parseJsonSafe(r.answers ?? r.answers_json, {});
    let sc = parseJsonSafe(r.section_scores ?? r.section_scores_json, null);
    if (!sc || Object.keys(sc).length === 0) {
      sc = scoreStudentAnswers(ans, sayisalKey, sayisalSections, r.booklet || 'A').section_scores;
    }
    statsInputResults.push({ section_scores: sc });
  }

  const groupStats = computeGroupStats(statsInputResults, combinedSections);

  const refSectionScores = {};
  for (const sec of combinedSections) {
    refSectionScores[String(sec.key)] = {
      key: String(sec.key),
      question_count: parseInt(sec.question_count || 0, 10),
      net: 1.0,
    };
  }
  calculateLgsScore(refSectionScores, combinedSections, groupStats);

  const secAgg = {};
  for (const sec of combinedSections) {
    const k = String(sec.key);
    secAgg[k] = {
      key: k,
      name: String(sec.name || k),
      question_count: parseInt(sec.question_count || 0, 10),
      coefficient: Number(sec.coefficient ?? OFFICIAL_LGS_WEIGHTS[k] ?? 1.0),
      sum_correct: 0,
      sum_wrong: 0,
      sum_empty: 0,
      sum_net: 0.0,
      count: 0,
    };
  }

  const rankings = [];
  let fullAttendanceCount = 0;
  let sozelOnlyCount = 0;
  let sayisalOnlyCount = 0;

  for (const bucket of mergedMap.values()) {
    const hasSozel = Boolean(bucket.sozel);
    const hasSayisal = Boolean(bucket.sayisal);
    let attendanceStatus = 'Tam Katılım';
    if (hasSozel && hasSayisal) {
      fullAttendanceCount += 1;
    } else if (hasSozel) {
      attendanceStatus = 'Sadece Sözel';
      sozelOnlyCount += 1;
    } else {
      attendanceStatus = 'Sadece Sayısal';
      sayisalOnlyCount += 1;
    }

    const sid = bucket.student_id;
    const student = getStudentFromMap(studentsMap, sid);
    const studentName = student
      ? `${student.first_name || ''} ${student.last_name || ''}`.trim()
      : `Öğrenci #${bucket.detected_student_no || bucket.sozel?.id || bucket.sayisal?.id}`;
    const studentNo = student ? student.student_no : bucket.detected_student_no || '';
    const className = (student && student.class_name) || 'Sınıfsız';
    const schoolName = (student && student.school_name) || null;

    const mergedSectionScores = {};
    const mergedAnswers = {};

    const sozAns = bucket.sozel
      ? parseJsonSafe(bucket.sozel.answers ?? bucket.sozel.answers_json, {})
      : {};
    const sayAns = bucket.sayisal
      ? parseJsonSafe(bucket.sayisal.answers ?? bucket.sayisal.answers_json, {})
      : {};

    let sozScores = bucket.sozel
      ? parseJsonSafe(bucket.sozel.section_scores ?? bucket.sozel.section_scores_json, null)
      : null;
    if (bucket.sozel && (!sozScores || Object.keys(sozScores).length === 0)) {
      sozScores = scoreStudentAnswers(
        sozAns,
        sozelKey,
        sozelSections,
        bucket.sozel.booklet || 'A'
      ).section_scores;
    }

    let sayScores = bucket.sayisal
      ? parseJsonSafe(bucket.sayisal.section_scores ?? bucket.sayisal.section_scores_json, null)
      : null;
    if (bucket.sayisal && (!sayScores || Object.keys(sayScores).length === 0)) {
      sayScores = scoreStudentAnswers(
        sayAns,
        sayisalKey,
        sayisalSections,
        bucket.sayisal.booklet || 'A'
      ).section_scores;
    }

    let sozelNet = 0.0;
    let sayisalNet = 0.0;
    let totalCorrect = 0;
    let totalWrong = 0;
    let totalEmpty = 0;

    for (const sec of combinedSections) {
      const k = String(sec.key);
      const qCount = parseInt(sec.question_count || 0, 10);
      const coeff = Number(sec.coefficient ?? OFFICIAL_LGS_WEIGHTS[k] ?? 1.0);
      let sc = null;
      let secAnsObj = {};
      let tookSection = false;

      if (sozelKeySet.has(k) && sozScores && sozScores[k]) {
        sc = cloneObj(sozScores[k]);
        secAnsObj = sozAns[k] || {};
        tookSection = true;
      } else if (sayisalKeySet.has(k) && sayScores && sayScores[k]) {
        sc = cloneObj(sayScores[k]);
        secAnsObj = sayAns[k] || {};
        tookSection = true;
      } else {
        sc = {
          key: k,
          name: String(sec.name || k),
          coefficient: coeff,
          question_count: qCount,
          correct: 0,
          wrong: 0,
          empty: qCount,
          multi: 0,
          net: 0.0,
          mean: 0.0,
          std: 0.0,
          z_score: 0.0,
          sp: 50.0,
          asp: 0.0,
          weighted_contribution: 0.0,
          point_per_net: 0.0,
        };
      }

      mergedSectionScores[k] = sc;
      mergedAnswers[k] = secAnsObj;

      if (tookSection) {
        const netVal = Number(sc.net || 0.0);
        if (sozelKeySet.has(k)) sozelNet += netVal;
        if (sayisalKeySet.has(k)) sayisalNet += netVal;
        totalCorrect += parseInt(sc.correct || 0, 10);
        totalWrong += parseInt(sc.wrong || 0, 10);
        totalEmpty += parseInt(sc.empty || 0, 10);

        const agg = secAgg[k];
        agg.sum_correct += parseInt(sc.correct || 0, 10);
        agg.sum_wrong += parseInt(sc.wrong || 0, 10);
        agg.sum_empty += parseInt(sc.empty || 0, 10);
        agg.sum_net += netVal;
        agg.count += 1;
      }
    }

    const totalNet = roundTo(sozelNet + sayisalNet, 2);
    const scoreRes = calculateLgsScore(mergedSectionScores, combinedSections, groupStats);
    const lgsScore = scoreRes.lgs_score;
    const pct = estimatePercentile(lgsScore);

    const bookletLabel =
      hasSozel && hasSayisal
        ? `${bucket.sozel.booklet || 'A'}/${bucket.sayisal.booklet || 'A'}`
        : hasSozel
        ? bucket.sozel.booklet || 'A'
        : bucket.sayisal.booklet || 'A';

    rankings.push({
      student_key: bucket.student_key,
      student_id: sid ?? null,
      result_id: bucket.sozel?.id || bucket.sayisal?.id || null,
      sozel_result_id: bucket.sozel?.id || null,
      sayisal_result_id: bucket.sayisal?.id || null,
      student_no: studentNo || '',
      student_name: studentName,
      class_name: className,
      school_name: schoolName,
      booklet: bookletLabel,
      sozel_booklet: bucket.sozel?.booklet || 'A',
      sayisal_booklet: bucket.sayisal?.booklet || 'A',
      attendance_status: attendanceStatus,
      sozel_net: roundTo(sozelNet, 2),
      sayisal_net: roundTo(sayisalNet, 2),
      total_correct: totalCorrect,
      total_wrong: totalWrong,
      total_empty: totalEmpty,
      total_net: totalNet,
      lgs_score: lgsScore,
      percentile_estimate: pct,
      section_scores: mergedSectionScores,
      _answers: mergedAnswers,
    });
  }

  rankings.sort((a, b) => {
    if (b.lgs_score !== a.lgs_score) return b.lgs_score - a.lgs_score;
    if (b.total_net !== a.total_net) return b.total_net - a.total_net;
    return b.total_correct - a.total_correct;
  });
  rankings.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  const participantCount = rankings.length;
  const combinedName = `${sozelExam?.name || 'Sözel'} + ${sayisalExam?.name || 'Sayısal'}`;
  const summary =
    participantCount > 0
      ? {
          exam_name: combinedName,
          sozel_exam_id: sozelExam?.id,
          sayisal_exam_id: sayisalExam?.id,
          sozel_exam_name: sozelExam?.name,
          sayisal_exam_name: sayisalExam?.name,
          exam_date: sayisalExam?.exam_date || sozelExam?.exam_date,
          participant_count: participantCount,
          full_attendance_count: fullAttendanceCount,
          sozel_only_count: sozelOnlyCount,
          sayisal_only_count: sayisalOnlyCount,
          scoring_mode: groupStats.scoring_mode,
          base_score: BASE_LGS_SCORE,
          max_score: MAX_LGS_SCORE,
          avg_lgs_score: roundTo(rankings.reduce((a, r) => a + r.lgs_score, 0) / participantCount, 2),
          max_lgs_score: roundTo(Math.max(...rankings.map((r) => r.lgs_score)), 2),
          min_lgs_score: roundTo(Math.min(...rankings.map((r) => r.lgs_score)), 2),
          avg_sozel_net: roundTo(rankings.reduce((a, r) => a + r.sozel_net, 0) / participantCount, 2),
          avg_sayisal_net: roundTo(
            rankings.reduce((a, r) => a + r.sayisal_net, 0) / participantCount,
            2
          ),
          avg_total_net: roundTo(rankings.reduce((a, r) => a + r.total_net, 0) / participantCount, 2),
          avg_total_correct: roundTo(
            rankings.reduce((a, r) => a + r.total_correct, 0) / participantCount,
            2
          ),
          avg_total_wrong: roundTo(
            rankings.reduce((a, r) => a + r.total_wrong, 0) / participantCount,
            2
          ),
          avg_total_empty: roundTo(
            rankings.reduce((a, r) => a + r.total_empty, 0) / participantCount,
            2
          ),
        }
      : {
          exam_name: combinedName,
          sozel_exam_id: sozelExam?.id,
          sayisal_exam_id: sayisalExam?.id,
          sozel_exam_name: sozelExam?.name,
          sayisal_exam_name: sayisalExam?.name,
          exam_date: sayisalExam?.exam_date || sozelExam?.exam_date,
          participant_count: 0,
          full_attendance_count: 0,
          sozel_only_count: 0,
          sayisal_only_count: 0,
          scoring_mode: groupStats.scoring_mode,
          base_score: BASE_LGS_SCORE,
          max_score: MAX_LGS_SCORE,
          avg_lgs_score: 0.0,
          max_lgs_score: 0.0,
          min_lgs_score: 0.0,
          avg_sozel_net: 0.0,
          avg_sayisal_net: 0.0,
          avg_total_net: 0.0,
          avg_total_correct: 0.0,
          avg_total_wrong: 0.0,
          avg_total_empty: 0.0,
        };

  const combinedPsychometrics = {};
  for (const sec of combinedSections) {
    const k = String(sec.key);
    const isSoz = sozelKeySet.has(k);
    const targetRankings = rankings.filter((r) =>
      isSoz ? r.sozel_result_id !== null : r.sayisal_result_id !== null
    );
    const ak = isSoz ? sozelKey : sayisalKey;
    const partPsych = computeSectionPsychometrics([sec], targetRankings, (bookletStr, secKey) => {
      const bParts = String(bookletStr || 'A').split('/');
      const b = isSoz ? bParts[0] || 'A' : bParts[1] || bParts[0] || 'A';
      const resolved = resolveAnswerKeyForBooklet(ak, b);
      return (resolved && resolved[secKey]) || {};
    });
    Object.assign(combinedPsychometrics, partPsych);
  }

  const { classAverages, sectionAverages } = buildClassAndSectionAggregates(
    combinedSections,
    rankings,
    secAgg,
    groupStats,
    refSectionScores,
    combinedPsychometrics
  );

  // Madde analizinde sadece ilgili oturuma katılan öğrencileri değerlendir
  const itemAnalysis = [];
  for (const sec of combinedSections) {
    const k = String(sec.key);
    const isSoz = sozelKeySet.has(k);
    const targetRankings = rankings.filter((r) =>
      isSoz ? r.sozel_result_id !== null : r.sayisal_result_id !== null
    );
    const ak = isSoz ? sozelKey : sayisalKey;
    const partAnalysis = buildItemAnalysis([sec], targetRankings, (bookletStr, secKey) => {
      const bParts = String(bookletStr || 'A').split('/');
      const b = isSoz ? bParts[0] || 'A' : bParts[1] || bParts[0] || 'A';
      const resolved = resolveAnswerKeyForBooklet(ak, b);
      return (resolved && resolved[secKey]) || {};
    });
    itemAnalysis.push(...partAnalysis);
  }

  const cleanRankings = rankings.map(({ _answers, ...rest }) => rest);

  return {
    is_combined: true,
    summary,
    exam_summary: summary,
    scoring_mode: groupStats.scoring_mode,
    sozel_exam: { id: sozelExam?.id, name: sozelExam?.name, exam_date: sozelExam?.exam_date },
    sayisal_exam: { id: sayisalExam?.id, name: sayisalExam?.name, exam_date: sayisalExam?.exam_date },
    rankings: cleanRankings,
    class_averages: classAverages,
    section_averages: sectionAverages,
    item_analysis: itemAnalysis,
  };
}

export function buildStudentHistory(student, results, examsMap = {}) {
  const items = [];
  const subjAgg = {};

  for (const res of Array.isArray(results) ? results : []) {
    const eid = res.exam_id;
    const exam = getExamFromMap(examsMap, eid) || {};
    const secScores = parseJsonSafe(res.section_scores ?? res.section_scores_json, {});
    const examDate = exam.exam_date || String(res.created_at || '').slice(0, 10);

    items.push({
      result_id: res.id,
      exam_id: eid,
      exam_name: exam.name || `Sınav #${eid}`,
      exam_date: examDate,
      exam_group_id: exam.exam_group_id ?? res.exam_group_id ?? null,
      session_type: exam.session_type || res.session_type || 'single',
      booklet: res.booklet || 'A',
      total_correct: parseInt(res.total_correct || 0, 10),
      total_wrong: parseInt(res.total_wrong || 0, 10),
      total_empty: parseInt(res.total_empty || 0, 10),
      total_net: roundTo(Number(res.total_net || 0.0), 2),
      lgs_score: roundTo(Number(res.lgs_score || BASE_LGS_SCORE), 2),
      percentile_estimate: roundTo(Number(res.percentile_estimate || 99.99), 2),
      section_scores: secScores,
      created_at: res.created_at || '',
    });

    if (secScores && typeof secScores === 'object') {
      for (const [k, sc] of Object.entries(secScores)) {
        if (!sc || typeof sc !== 'object') continue;
        if (!subjAgg[k]) {
          subjAgg[k] = {
            key: k,
            name: sc.name || k,
            total_questions: 0,
            total_correct: 0,
            total_wrong: 0,
            total_empty: 0,
            sum_net: 0.0,
            count: 0,
          };
        }
        const b = subjAgg[k];
        b.total_questions += parseInt(sc.question_count || 0, 10);
        b.total_correct += parseInt(sc.correct || 0, 10);
        b.total_wrong += parseInt(sc.wrong || 0, 10);
        b.total_empty += parseInt(sc.empty || 0, 10);
        b.sum_net += Number(sc.net || 0.0);
        b.count += 1;
      }
    }
  }

  items.sort((a, b) => {
    if (a.exam_date !== b.exam_date) return a.exam_date.localeCompare(b.exam_date);
    if (a.created_at !== b.created_at) return a.created_at.localeCompare(b.created_at);
    return (a.result_id || 0) - (b.result_id || 0);
  });

  const scoreTrend = items.map((it) => ({
    exam_id: it.exam_id,
    exam_name: it.exam_name,
    exam_date: it.exam_date,
    exam_group_id: it.exam_group_id,
    session_type: it.session_type,
    lgs_score: it.lgs_score,
    total_net: it.total_net,
    percentile_estimate: it.percentile_estimate,
  }));

  const examCount = items.length;
  const summary =
    examCount > 0
      ? {
          exam_count: examCount,
          avg_lgs_score: roundTo(items.reduce((a, it) => a + it.lgs_score, 0) / examCount, 2),
          best_lgs_score: roundTo(Math.max(...items.map((it) => it.lgs_score)), 2),
          latest_lgs_score: items[items.length - 1].lgs_score,
          avg_total_net: roundTo(items.reduce((a, it) => a + it.total_net, 0) / examCount, 2),
        }
      : {
          exam_count: 0,
          avg_lgs_score: 0.0,
          best_lgs_score: 0.0,
          latest_lgs_score: 0.0,
          avg_total_net: 0.0,
        };

  const subjectAverages = [];
  for (const [k, b] of Object.entries(subjAgg)) {
    const cnt = Math.max(1, b.count);
    const tq = Math.max(1, b.total_questions);
    const successPct = roundTo((Math.max(0.0, b.sum_net) / tq) * 100.0, 1);
    const accuracyPct = roundTo((b.total_correct / tq) * 100.0, 1);
    subjectAverages.push({
      key: k,
      name: b.name,
      exam_count: b.count,
      avg_correct: roundTo(b.total_correct / cnt, 2),
      avg_wrong: roundTo(b.total_wrong / cnt, 2),
      avg_empty: roundTo(b.total_empty / cnt, 2),
      avg_net: roundTo(b.sum_net / cnt, 2),
      success_percentage: successPct,
      accuracy_percentage: accuracyPct,
    });
  }

  const fullName = `${student?.first_name || ''} ${student?.last_name || ''}`.trim();
  return {
    student: {
      id: student?.id,
      student_no: student?.student_no || '',
      first_name: student?.first_name || '',
      last_name: student?.last_name || '',
      full_name: fullName,
      class_name: student?.class_name || null,
      school_name: student?.school_name || null,
    },
    summary,
    exams: items,
    score_trend: scoreTrend,
    subject_averages: subjectAverages,
  };
}

function escapeCsvCell(val) {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildExamCsvContent(report, isCombined = false) {
  const sections = Array.isArray(report?.section_averages) ? report.section_averages : [];
  const rankings = Array.isArray(report?.rankings) ? report.rankings : [];

  const headers = [
    'Sıra',
    'Öğrenci No',
    'Ad Soyad',
    'Sınıf',
    'Kitapçık',
  ];
  if (isCombined) {
    headers.push('Katılım', 'Sözel Net', 'Sayısal Net');
  }
  headers.push(
    'Toplam Doğru',
    'Toplam Yanlış',
    'Toplam Boş',
    'Toplam Net',
    'LGS Puanı',
    'Yüzdelik Dilim (%)'
  );
  for (const sec of sections) {
    const secName = sec.name || sec.key;
    headers.push(`${secName} D`, `${secName} Y`, `${secName} Net`);
  }

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const r of rankings) {
    const row = [
      r.rank,
      r.student_no,
      r.student_name,
      r.class_name,
      r.booklet,
    ];
    if (isCombined) {
      row.push(
        r.attendance_status || 'Tam Katılım',
        Number(r.sozel_net || 0).toFixed(2),
        Number(r.sayisal_net || 0).toFixed(2)
      );
    }
    row.push(
      r.total_correct,
      r.total_wrong,
      r.total_empty,
      Number(r.total_net || 0).toFixed(2),
      Number(r.lgs_score || BASE_LGS_SCORE).toFixed(2),
      Number(r.percentile_estimate || 99.99).toFixed(2)
    );

    const secScores = r.section_scores || {};
    for (const sec of sections) {
      const sc = secScores[sec.key] || {};
      row.push(
        sc.correct ?? 0,
        sc.wrong ?? 0,
        Number(sc.net ?? 0.0).toFixed(2)
      );
    }
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
