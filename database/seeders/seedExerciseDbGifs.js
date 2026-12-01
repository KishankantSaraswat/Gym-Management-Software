import 'dotenv/config';
import { Op } from 'sequelize';
import { sequelize } from '../db.js';
import { ExerciseMaster } from '../../models/index.js';

const BASE_API_URL = 'https://oss.exercisedb.dev/api/v1/exercises?limit=25';

const ACRONYMS = new Set(['ez', 'trx', 'hiit', 'db', 'bb', 'kb', 'emom', 'amrap', 't-bar', 'v-bar', 'v-up', 'v-sit']);

const MUSCLE_MAP = {
  pectorals: 'Chest',
  chest: 'Chest',
  lats: 'Back',
  'upper back': 'Back',
  spine: 'Back',
  'erector spinae': 'Back',
  traps: 'Back',
  'levator scapulae': 'Back',
  rhomboids: 'Back',
  back: 'Back',
  delts: 'Shoulders',
  deltoids: 'Shoulders',
  shoulders: 'Shoulders',
  neck: 'Shoulders',
  glutes: 'Glutes',
  quads: 'Legs',
  quadriceps: 'Legs',
  hamstrings: 'Legs',
  calves: 'Legs',
  adductors: 'Legs',
  abductors: 'Legs',
  'upper legs': 'Legs',
  'lower legs': 'Legs',
  biceps: 'Biceps',
  'upper arms': 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  'lower arms': 'Forearms',
  abs: 'Abs & Core',
  abdominals: 'Abs & Core',
  obliques: 'Abs & Core',
  'serratus anterior': 'Abs & Core',
  waist: 'Abs & Core',
  'cardiovascular system': 'Cardio',
  cardio: 'Cardio'
};

const EQUIPMENT_MAP = {
  barbell: 'Barbell',
  'olympic barbell': 'Barbell',
  'trap bar': 'Barbell',
  'ez barbell': 'EZ-Bar',
  'e-z curl bar': 'EZ-Bar',
  dumbbell: 'Dumbbells',
  cable: 'Cable Machine',
  'smith machine': 'Smith Machine',
  machine: 'Machine',
  'leverage machine': 'Machine',
  'sled machine': 'Machine',
  'stepmill machine': 'Machine',
  'stationary bike': 'Machine',
  'elliptical machine': 'Machine',
  'upper body ergometer': 'Machine',
  'skierg machine': 'Machine',
  assisted: 'Machine',
  bodyweight: 'Bodyweight',
  'body weight': 'Bodyweight',
  weighted: 'Bodyweight',
  none: 'Bodyweight',
  kettlebell: 'Kettlebell',
  'resistance band': 'Resistance Bands',
  band: 'Resistance Bands',
  'medicine ball': 'Medicine Ball',
  'stability ball': 'Exercise Ball',
  'bosu ball': 'Exercise Ball',
  'exercise ball': 'Exercise Ball',
  roller: 'Foam Roller',
  'wheel roller': 'Foam Roller'
};

const EXISTING_NAME_ALIASES = {
  'barbell bench press': ['barbell bench press'],
  'push-ups': ['push-up', 'incline push-up', 'wide hand push up'],
  'lat pulldown': ['cable pulldown', 'cable wide grip lat pulldown', 'cable bar lateral pulldown'],
  'seated cable row': ['cable seated row'],
  'barbell squat': ['barbell full squat', 'barbell squat'],
  'dumbbell shoulder press': ['dumbbell shoulder press', 'dumbbell seated shoulder press'],
  'bicep curl': ['dumbbell biceps curl', 'dumbbell alternate biceps curl'],
  plank: ['front plank', 'plank']
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const toTitleCase = (str = '') =>
  String(str)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return word.toUpperCase();
      if (lower.includes('-')) {
        return lower
          .split('-')
          .map((seg) => (ACRONYMS.has(seg) ? seg.toUpperCase() : seg.charAt(0).toUpperCase() + seg.slice(1)))
          .join('-');
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');

const normalizeMuscleGroup = (targetMuscles = [], bodyParts = []) => {
  const targetKey = String(targetMuscles[0] || '').trim().toLowerCase();
  if (targetKey && MUSCLE_MAP[targetKey]) return MUSCLE_MAP[targetKey];

  const bodyKey = String(bodyParts[0] || '').trim().toLowerCase();
  if (bodyKey && MUSCLE_MAP[bodyKey]) return MUSCLE_MAP[bodyKey];

  return targetMuscles[0] ? toTitleCase(targetMuscles[0]) : (bodyParts[0] ? toTitleCase(bodyParts[0]) : 'Strength');
};

const normalizeEquipment = (equipments = []) => {
  const eqKey = String(equipments[0] || '').trim().toLowerCase();
  if (!eqKey) return 'Bodyweight';
  return EQUIPMENT_MAP[eqKey] || 'Other';
};

const deriveExerciseType = (item, muscleGroup) => {
  const lowerName = String(item.name || '').toLowerCase();
  const bodyKey = String(item.bodyParts?.[0] || '').toLowerCase();
  if (bodyKey === 'cardio' || muscleGroup === 'Cardio' || /(burpee|jump|run|sprint|skipping|mountain climber|high knee)/i.test(lowerName)) {
    return 'Cardio & Warm-up';
  }
  if (/stretch|mobility|pose|dog/i.test(lowerName)) {
    return 'Stretching & Mobility';
  }
  if (muscleGroup === 'Abs & Core') {
    return 'Core';
  }
  return 'Strength';
};

const deriveDifficulty = (item, equipment) => {
  const name = String(item.name || '').toLowerCase();
  if (/one arm|single leg|pistol|snatch|clean|muscle up|handstand|dragon flag|plyo/i.test(name)) {
    return 'advanced';
  }
  if (equipment === 'Barbell' || equipment === 'Kettlebell' || /barbell|bulgarian|romanian|deadlift|squat|bench press/i.test(name)) {
    return 'intermediate';
  }
  if (equipment === 'Machine' || equipment === 'Bodyweight' || equipment === 'Resistance Bands') {
    return 'beginner';
  }
  return 'intermediate';
};

const formatInstructions = (steps = []) => {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  return steps
    .map((s, idx) => {
      const cleaned = String(s || '').replace(/^Step:\s*\d+\s*/i, '').trim();
      return cleaned ? `${idx + 1}. ${cleaned}` : null;
    })
    .filter(Boolean)
    .join('\n');
};

const buildDescription = (item, muscleGroup, equipment, cleanInstructions) => {
  const targetLabel = item.targetMuscles?.[0] ? toTitleCase(item.targetMuscles[0]) : muscleGroup;
  const firstStep = cleanInstructions ? cleanInstructions.split('\n')[0].replace(/^\d+\.\s*/, '') : '';
  return firstStep
    ? `Targets ${targetLabel} (${muscleGroup}) using ${equipment}. ${firstStep}`
    : `Targets ${targetLabel} (${muscleGroup}) using ${equipment}.`;
};

const transformExercise = (item) => {
  const muscleGroup = normalizeMuscleGroup(item.targetMuscles, item.bodyParts);
  const equipment = normalizeEquipment(item.equipments);
  const exerciseType = deriveExerciseType(item, muscleGroup);
  const difficultyLevel = deriveDifficulty(item, equipment);
  const instructions = formatInstructions(item.instructions);
  const secondaryMuscleGroups = Array.isArray(item.secondaryMuscles) && item.secondaryMuscles.length
    ? Array.from(new Set(item.secondaryMuscles.map(toTitleCase)))
    : null;

  return {
    exerciseName: toTitleCase(item.name).slice(0, 150),
    exerciseCode: `EXDB-${String(item.exerciseId || '').trim()}`.slice(0, 50),
    description: buildDescription(item, muscleGroup, equipment, instructions),
    muscleGroup,
    secondaryMuscleGroups,
    equipment,
    exerciseType,
    difficultyLevel,
    instructions,
    imageUrl: item.gifUrl || null,
    videoUrl: null
  };
};

async function fetchJsonWithRetry(url, maxAttempts = 5) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url);
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after')) || attempt * 1.5;
        console.warn(`HTTP ${res.status} on ${url}; waiting ${retryAfter}s (attempt ${attempt}/${maxAttempts})`);
        await sleep(retryAfter * 1000);
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return await res.json();
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      await sleep(attempt * 800);
    }
  }
  throw new Error(`Exhausted retries fetching ${url}`);
}

async function fetchAllExerciseDbItems() {
  const collected = [];
  const seenIds = new Set();
  let nextCursor = null;
  let pageCount = 0;

  while (true) {
    const url = nextCursor
      ? `${BASE_API_URL}&after=${encodeURIComponent(nextCursor)}`
      : BASE_API_URL;
    const json = await fetchJsonWithRetry(url);
    const items = Array.isArray(json?.data) ? json.data : [];
    pageCount += 1;

    for (const item of items) {
      if (item?.exerciseId && !seenIds.has(item.exerciseId)) {
        seenIds.add(item.exerciseId);
        collected.push(item);
      }
    }

    if (pageCount % 10 === 0 || !json?.meta?.hasNextPage) {
      console.log(`Fetched page ${pageCount}: ${collected.length} / ${json?.meta?.total || '?'} exercises`);
    }

    if (!json?.meta?.hasNextPage || !json?.meta?.nextCursor || json.meta.nextCursor === nextCursor) {
      break;
    }
    nextCursor = json.meta.nextCursor;
    await sleep(120);
  }

  return collected;
}

async function getReferencedExerciseIds() {
  const referenced = new Set();
  const tables = ['workout_exercises', 'member_workout_progress'];
  for (const tbl of tables) {
    try {
      const [rows] = await sequelize.query(`SELECT DISTINCT exercise_id FROM ${tbl} WHERE exercise_id IS NOT NULL`);
      for (const r of rows) {
        if (r.exercise_id !== null && r.exercise_id !== undefined) {
          referenced.add(String(r.exercise_id));
        }
      }
    } catch (_) {}
  }
  return referenced;
}

async function run() {
  console.log('Downloading full ExerciseDB OSS catalog (3D muscle-highlighted GIFs)...');
  const catalog = await fetchAllExerciseDbItems();
  if (catalog.length < 1000) {
    throw new Error(`Unexpected small catalog (${catalog.length} items). Aborting before altering database.`);
  }

  const byLowerName = new Map();
  for (const item of catalog) {
    const key = String(item.name || '').trim().toLowerCase();
    if (key && !byLowerName.has(key)) {
      byLowerName.set(key, item);
    }
  }

  const referencedIds = await getReferencedExerciseIds();
  console.log(`Referenced exercise IDs preserved: ${referencedIds.size}`);

  // Remove old global rows not referenced by any workout plan/progress
  const deleteWhere = referencedIds.size > 0
    ? { isGlobal: true, id: { [Op.notIn]: Array.from(referencedIds) } }
    : { isGlobal: true };
  const deletedGlobal = await ExerciseMaster.destroy({ where: deleteWhere });
  console.log(`Removed ${deletedGlobal} unreferenced previous global rows.`);

  // Enrich all retained rows (gym-owned + any referenced rows)
  const retainedRows = await ExerciseMaster.findAll();
  const existingCodes = new Set();
  const existingNames = new Set();
  let enrichedCount = 0;

  for (const row of retainedRows) {
    const lowerName = String(row.exerciseName || '').trim().toLowerCase();
    existingNames.add(lowerName);
    if (row.exerciseCode) existingCodes.add(row.exerciseCode);

    const aliasList = EXISTING_NAME_ALIASES[lowerName] || [lowerName];
    let match = null;
    for (const candidate of aliasList) {
      if (byLowerName.has(candidate)) {
        match = byLowerName.get(candidate);
        break;
      }
    }
    if (!match) {
      for (const item of catalog) {
        const candName = String(item.name || '').toLowerCase();
        if (candName.includes(lowerName) || lowerName.includes(candName)) {
          match = item;
          break;
        }
      }
    }

    if (match) {
      const mapped = transformExercise(match);
      await row.update({
        imageUrl: mapped.imageUrl,
        videoUrl: null,
        instructions: mapped.instructions || row.instructions,
        description: mapped.description || row.description,
        secondaryMuscleGroups: mapped.secondaryMuscleGroups || row.secondaryMuscleGroups,
        muscleGroup: mapped.muscleGroup || row.muscleGroup,
        equipment: mapped.equipment || row.equipment
      });
      enrichedCount += 1;
    }
  }
  console.log(`Enriched ${enrichedCount} retained exercise rows with animated GIFs.`);

  // Bulk insert global ExerciseDB OSS rows
  const toInsert = [];
  for (const item of catalog) {
    const mapped = transformExercise(item);
    const lowerName = mapped.exerciseName.toLowerCase();
    if (!mapped.exerciseName || !mapped.imageUrl) continue;
    if (existingNames.has(lowerName) || existingCodes.has(mapped.exerciseCode)) continue;

    existingNames.add(lowerName);
    existingCodes.add(mapped.exerciseCode);

    toInsert.push({
      gymId: null,
      exerciseName: mapped.exerciseName,
      exerciseCode: mapped.exerciseCode,
      description: mapped.description,
      muscleGroup: mapped.muscleGroup,
      secondaryMuscleGroups: mapped.secondaryMuscleGroups,
      equipment: mapped.equipment,
      exerciseType: mapped.exerciseType,
      difficultyLevel: mapped.difficultyLevel,
      instructions: mapped.instructions,
      imageUrl: mapped.imageUrl,
      videoUrl: null,
      isGlobal: true,
      isActive: true
    });
  }

  const BATCH_SIZE = 100;
  for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
    await ExerciseMaster.bulkCreate(toInsert.slice(i, i + BATCH_SIZE));
  }
  console.log(`Inserted ${toInsert.length} animated GIF global exercises.`);

  const totalCount = await ExerciseMaster.count();
  console.log(`Total exercise_master rows in DB: ${totalCount}`);
  await sequelize.close();
}

run().catch(async (err) => {
  console.error('ExerciseDB GIF seeder failed:', err);
  try {
    await sequelize.close();
  } catch (_) {}
  process.exit(1);
});
