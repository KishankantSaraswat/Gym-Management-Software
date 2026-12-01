import 'dotenv/config';
import { sequelize } from '../db.js';
import { ExerciseMaster } from '../../models/index.js';

const DATASET_URL = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';
const IMAGE_CDN_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

const MUSCLE_GROUP_MAP = {
  chest: 'Chest',
  lats: 'Back',
  'middle back': 'Back',
  'lower back': 'Back',
  traps: 'Back',
  shoulders: 'Shoulders',
  neck: 'Shoulders',
  quadriceps: 'Legs',
  hamstrings: 'Legs',
  calves: 'Legs',
  adductors: 'Legs',
  abductors: 'Legs',
  glutes: 'Glutes',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  abdominals: 'Abs & Core'
};

const EQUIPMENT_MAP = {
  barbell: 'Barbell',
  'e-z curl bar': 'EZ-Bar',
  dumbbell: 'Dumbbells',
  cable: 'Cable Machine',
  machine: 'Machine',
  'body only': 'Bodyweight',
  none: 'Bodyweight',
  bands: 'Resistance Bands',
  kettlebells: 'Kettlebell',
  'medicine ball': 'Medicine Ball',
  'exercise ball': 'Exercise Ball',
  'foam roll': 'Foam Roller',
  other: 'Other'
};

const EXERCISE_TYPE_MAP = {
  strength: 'Strength',
  stretching: 'Stretching & Mobility',
  cardio: 'Cardio & Warm-up',
  plyometrics: 'Plyometrics',
  powerlifting: 'Powerlifting',
  'olympic weightlifting': 'Olympic Weightlifting',
  strongman: 'Strongman'
};

const DIFFICULTY_MAP = {
  beginner: 'beginner',
  intermediate: 'intermediate',
  expert: 'advanced',
  advanced: 'advanced'
};

const EXISTING_EXERCISE_ALIASES = {
  'barbell bench press': 'barbell bench press - medium grip',
  'push-ups': 'pushups',
  'lat pulldown': 'wide-grip lat pulldown',
  'seated cable row': 'seated cable rows',
  'barbell squat': 'barbell squat',
  'dumbbell shoulder press': 'dumbbell shoulder press',
  'bicep curl': 'dumbbell bicep curl',
  plank: 'plank'
};

const toTitleCase = (str = '') =>
  String(str)
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');

const normalizeMuscleGroup = (raw) => {
  if (!raw) return 'Other';
  const key = String(raw).trim().toLowerCase();
  return MUSCLE_GROUP_MAP[key] || toTitleCase(raw);
};

const normalizeEquipment = (raw) => {
  if (!raw) return 'Bodyweight';
  const key = String(raw).trim().toLowerCase();
  return EQUIPMENT_MAP[key] || toTitleCase(raw);
};

const normalizeType = (raw) => {
  if (!raw) return 'Strength';
  const key = String(raw).trim().toLowerCase();
  return EXERCISE_TYPE_MAP[key] || toTitleCase(raw);
};

const buildCode = (idOrName, usedCodes) => {
  const baseSlug = String(idOrName || 'EX')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'EXERCISE';
  let code = `LIB-${baseSlug}`.slice(0, 50);
  let counter = 2;
  while (usedCodes.has(code)) {
    const suffix = `-${counter}`;
    code = `LIB-${baseSlug.slice(0, 46 - suffix.length)}${suffix}`.slice(0, 50);
    counter += 1;
  }
  usedCodes.add(code);
  return code;
};

const buildDescription = (item, muscleGroup, equipment) => {
  const parts = [];
  const mechanic = item.mechanic ? toTitleCase(item.mechanic) : null;
  const force = item.force ? `${item.force} movement` : null;
  const targetDetail = item.primaryMuscles?.[0] ? toTitleCase(item.primaryMuscles[0]) : muscleGroup;
  const headline = [mechanic, force].filter(Boolean).join(' • ');
  parts.push(
    headline
      ? `${headline} targeting ${targetDetail} using ${equipment}.`
      : `Targets ${targetDetail} using ${equipment}.`
  );
  if (Array.isArray(item.instructions) && item.instructions[0]) {
    parts.push(String(item.instructions[0]).trim());
  }
  return parts.join(' ');
};

const transformExercise = (item) => {
  const primary = item.primaryMuscles?.[0] || null;
  const muscleGroup = normalizeMuscleGroup(primary);
  const equipment = normalizeEquipment(item.equipment);
  const exerciseType = normalizeType(item.category);
  const difficultyLevel = DIFFICULTY_MAP[String(item.level || 'intermediate').toLowerCase()] || 'intermediate';
  const secondaryMuscleGroups = Array.isArray(item.secondaryMuscles) && item.secondaryMuscles.length
    ? item.secondaryMuscles.map(toTitleCase)
    : null;
  const instructions = Array.isArray(item.instructions) && item.instructions.length
    ? item.instructions.map((step, i) => `${i + 1}. ${String(step).trim()}`).join('\n')
    : null;
  const images = Array.isArray(item.images) ? item.images : [];
  const imageUrl = images[0] ? `${IMAGE_CDN_BASE}${images[0]}` : null;
  const videoUrl = images[1] ? `${IMAGE_CDN_BASE}${images[1]}` : null;

  return {
    exerciseName: String(item.name || '').trim().slice(0, 150),
    description: buildDescription(item, muscleGroup, equipment),
    muscleGroup,
    secondaryMuscleGroups,
    equipment,
    exerciseType,
    difficultyLevel,
    instructions,
    imageUrl,
    videoUrl
  };
};

async function seedGlobalExerciseLibrary() {
  console.log('Fetching public-domain free-exercise-db catalog...');
  const response = await fetch(DATASET_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch dataset (${response.status} ${response.statusText})`);
  }
  const catalog = await response.json();
  if (!Array.isArray(catalog) || catalog.length === 0) {
    throw new Error('Dataset returned empty or invalid array.');
  }
  console.log(`Fetched ${catalog.length} exercises.`);

  const byLowerName = new Map();
  for (const item of catalog) {
    const key = String(item.name || '').trim().toLowerCase();
    if (key && !byLowerName.has(key)) {
      byLowerName.set(key, item);
    }
  }

  const existingRows = await ExerciseMaster.findAll();
  const usedCodes = new Set();
  const existingNames = new Set();

  for (const row of existingRows) {
    if (row.exerciseCode) usedCodes.add(row.exerciseCode);
    if (row.exerciseName) existingNames.add(row.exerciseName.trim().toLowerCase());
  }

  // Enrich existing gym exercises without breaking foreign keys in workout_exercises
  let enrichedCount = 0;
  for (const row of existingRows) {
    const lowerName = String(row.exerciseName || '').trim().toLowerCase();
    const aliasName = EXISTING_EXERCISE_ALIASES[lowerName] || lowerName;
    const match = byLowerName.get(aliasName);
    if (match) {
      const mapped = transformExercise(match);
      const updates = {};
      if (!row.imageUrl && mapped.imageUrl) updates.imageUrl = mapped.imageUrl;
      if (!row.videoUrl && mapped.videoUrl) updates.videoUrl = mapped.videoUrl;
      if (!row.instructions && mapped.instructions) updates.instructions = mapped.instructions;
      if ((!row.description || row.description.length < 30) && mapped.description) {
        updates.description = mapped.description;
      }
      if (!row.secondaryMuscleGroups && mapped.secondaryMuscleGroups) {
        updates.secondaryMuscleGroups = mapped.secondaryMuscleGroups;
      }
      // Align legacy labels so filter pills match cleanly
      if (row.muscleGroup === 'Quadriceps') updates.muscleGroup = 'Legs';
      if (row.muscleGroup === 'Core') updates.muscleGroup = 'Abs & Core';

      if (Object.keys(updates).length > 0) {
        await row.update(updates);
        enrichedCount += 1;
      }
    }
  }
  console.log(`Enriched ${enrichedCount} existing exercise_master rows.`);

  // Prepare new global library entries idempotently
  const toInsert = [];
  for (const item of catalog) {
    const mapped = transformExercise(item);
    const lowerName = mapped.exerciseName.toLowerCase();
    if (!mapped.exerciseName || existingNames.has(lowerName)) continue;
    existingNames.add(lowerName);

    toInsert.push({
      gymId: null,
      exerciseName: mapped.exerciseName,
      exerciseCode: buildCode(item.id || mapped.exerciseName, usedCodes),
      description: mapped.description,
      muscleGroup: mapped.muscleGroup,
      secondaryMuscleGroups: mapped.secondaryMuscleGroups,
      equipment: mapped.equipment,
      exerciseType: mapped.exerciseType,
      difficultyLevel: mapped.difficultyLevel,
      instructions: mapped.instructions,
      imageUrl: mapped.imageUrl,
      videoUrl: mapped.videoUrl,
      isGlobal: true,
      isActive: true
    });
  }

  const BATCH_SIZE = 100;
  for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
    const chunk = toInsert.slice(i, i + BATCH_SIZE);
    await ExerciseMaster.bulkCreate(chunk);
  }
  console.log(`Inserted ${toInsert.length} new global exercises.`);

  const totalCount = await ExerciseMaster.count();
  console.log(`Total exercise_master rows now: ${totalCount}`);
  await sequelize.close();
}

seedGlobalExerciseLibrary().catch(async (err) => {
  console.error('Exercise library seeding failed:', err);
  try {
    await sequelize.close();
  } catch (_) {}
  process.exit(1);
});
