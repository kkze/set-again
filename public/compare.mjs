const hasId = value => typeof value === 'string' && value.trim() !== '' && value.trim() === value;
const validReps = count => Number.isSafeInteger(count) && count > 0;
const validWeight = kg => Number.isFinite(kg) && kg > 0;

function timestamp(date) {
  // Require a timezone and reject dates that Date.parse silently rolls into another month.
  if (typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(date)) return NaN;
  const time = Date.parse(date);
  const day = date.slice(0, 10);
  if (!Number.isFinite(time) || !new Date(day).toISOString().startsWith(day)) return NaN;
  return time;
}

function session(date, exercise) {
  const exclude = reason => ({ date, weights: [], reps: [], reason, key: null });
  if (!exercise) return exclude('Exercise logged more than once');
  if (exercise.superset_id === undefined) return exclude('Missing superset status');
  if (exercise.superset_id !== null) return exclude('Part of a superset');

  const sets = Array.isArray(exercise.sets) ? exercise.sets : [];
  const normal = sets.filter(set => set?.type === 'normal');
  if (!normal.length) return exclude('No normal sets');
  if (sets.some(set => set?.type === 'failure' || set?.type === 'dropset')) {
    return exclude('Includes failure or drop sets');
  }
  if (sets.some(set => set?.type !== 'normal' && set?.type !== 'warmup')) return exclude('Unknown set type');
  if (normal.some(set => set.duration_seconds != null || set.distance_meters != null)) {
    return exclude('Time or distance logged');
  }
  if (normal.some(set => !validWeight(set.weight_kg) || !validReps(set.reps))) {
    return exclude('Missing or invalid weight or reps');
  }
  if (normal.some(set => !Number.isSafeInteger(set.index) || set.index < 0)) return exclude('Invalid set order');
  normal.sort((a, b) => a.index - b.index);
  if (normal.some((set, i) => i > 0 && set.index === normal[i - 1].index)) return exclude('Ambiguous set order');

  const weights = normal.map(set => set.weight_kg);
  const reps = normal.map(set => set.reps);
  // The array encodes set count and order without rounding recorded kg for display.
  const key = JSON.stringify([exercise.exercise_template_id, weights]);
  return { date, weights, reps, reason: null, key };
}

/** Group one occurrence per workout and template, newest first. Never group by display name. */
export function analyze(workouts) {
  if (!Array.isArray(workouts)) return [];
  const unique = new Map();
  for (const workout of workouts) {
    if (!hasId(workout?.id) || unique.has(workout.id) || !Array.isArray(workout.exercises)) continue;
    const time = timestamp(workout.start_time);
    if (Number.isFinite(time)) unique.set(workout.id, { workout, time });
  }

  const groups = new Map();
  for (const { workout } of [...unique.values()].sort((a, b) => b.time - a.time)) {
    const occurrences = new Map();
    for (const exercise of workout.exercises) {
      const id = exercise?.exercise_template_id;
      if (!hasId(id)) continue;
      if (!groups.has(id)) groups.set(id, { id, title: '', sessions: [] });
      const group = groups.get(id);
      if (!group.title && typeof exercise.title === 'string') group.title = exercise.title.trim();
      // A repeated block cannot be combined or picked arbitrarily.
      occurrences.set(id, occurrences.has(id) ? null : exercise);
    }
    for (const [id, exercise] of occurrences) {
      groups.get(id).sessions.push(session(workout.start_time, exercise));
    }
  }
  return [...groups.values()].map(group => ({ ...group, title: group.title || group.id }));
}

/** Compare recorded reps only. A matching log does not establish equal effort or training conditions. */
export function compare(session, earlier) {
  if (!session?.key || session.key !== earlier?.key || session.reason !== null || earlier.reason !== null ||
      !(timestamp(session.date) > timestamp(earlier.date))) return null;
  const counts = session.reps;
  const prior = earlier.reps;
  if (!Array.isArray(counts) || !Array.isArray(prior) || !counts.length || counts.length !== prior.length ||
      counts.length !== session.weights?.length || counts.length !== earlier.weights?.length) return null;
  let before = 0;
  let after = 0;
  const perSet = [];
  for (let i = 0; i < counts.length; i++) {
    if (!validReps(counts[i]) || !validReps(prior[i]) || !validWeight(session.weights[i]) ||
        session.weights[i] !== earlier.weights[i]) return null;
    before += prior[i];
    after += counts[i];
    perSet.push(counts[i] - prior[i]);
  }
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after)) return null;
  return { before, after, delta: after - before, perSet };
}
