// Deliberately fictional logs. The demo passes through the same analyzer as an import.
const lifts = ['Bench Press', 'Leg Press', 'Cable Row', 'Deadlift', 'Incline Press'];
const row = (lift, load, reps, variation) => ({
  exercise_template_id: `lift-${lift}`,
  title: lifts[lift],
  superset_id: variation === 'superset' ? 0 : null,
  sets: reps.map((count, index) => ({
    index,
    type: variation === 'warmup' && !index ? 'warmup' :
      variation === 'failure' && index === reps.length - 1 ? 'failure' : 'normal',
    reps: count,
    weight_kg: Array.isArray(load) ? load[index] : load,
  })),
});

const day = (date, ...exercises) => ({
  id: `example-${date}`, start_time: `2026-${date}T18:10:00Z`, exercises,
});

export const example = [
  day('12-30', row(0, 60, [10, 9, 7]), row(1, 100, [14, 9, 7]), row(2, 40, [8, 9, 7])),
  day('12-28', row(0, [60, 60, 65], [10, 9, 5]), row(3, [90, 95, 100, 100], [8, 7, 6, 6])),
  day('12-26', row(0, [20, 60, 60, 60], [12, 8, 8, 7], 'warmup'), row(2, 40, [9, 8, 9])),
  day('12-23', row(0, 60, [9, 8], 'superset'), row(1, 100, [12, 10, 8]), row(4, 30, [10, 9, 8])),
  day('12-20', row(0, 60, [9, 8, 7]), row(1, 100, [12, 9, 10]), row(3, [90, 95, 100, 100], [8, 6, 5, 5])),
  day('12-17', row(0, 60, [8, 8, 8, 6]), row(4, 27.5, [11, 9, 8]), row(2, 40, [10, 9, 8]),
    row(3, [90, 100, 95, 100], [8, 6, 6, 5])),
  day('12-14', row(0, 60, [8, 7, 6]), row(2, 40, [9, 7, 7], 'failure'), row(1, 105, [9, 9, 8])),
  day('12-10', row(0, 60, [7, 6, 6], 'failure'), row(4, 30, [9, 8], 'superset'),
    row(3, [90, 95, 100, 100], [7, 6, 6, 4])),
  day('12-04', row(3, [90, 95, 100, 100], [7, 5, 4, 4])),
  day('11-28', row(3, [90, 95, 100, 100], [8, 6, 3, 3])),
  day('11-21', row(3, [90, 95, 100, 100], [6, 5, 4, 2])),
];
