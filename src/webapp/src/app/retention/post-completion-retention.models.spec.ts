import {
  buildRecommendationHistoryContext,
  countDistinctCompletedExercises,
} from './post-completion-retention.models';

describe('post-completion recommendation context', () => {
  it('should prepend the local completion and de-duplicate recent exercises', () => {
    const context = buildRecommendationHistoryContext(
      [
        { exerciseId: 12 } as any,
        { exerciseId: 13 } as any,
      ],
      [
        { exerciseId: 12, accuracyPercentage: 0.8, createdAtUtc: '2026-08-04T12:00:00Z' } as any,
        { exerciseId: 42, accuracyPercentage: 0.7, createdAtUtc: '2026-08-03T12:00:00Z' } as any,
        { exerciseId: 13, accuracyPercentage: 0.6, createdAtUtc: '2026-08-02T12:00:00Z' } as any,
        { exerciseId: 14, accuracyPercentage: null, createdAtUtc: '2026-08-01T12:00:00Z' } as any,
      ],
      42,
      { exerciseId: 42, accuracyPercentage: 0.94 },
    );

    expect(context.excludedExerciseIds).toEqual([42, 12, 13, 14]);
    expect(context.recentCompletions).toEqual([
      { exerciseId: 42, accuracyPercentage: 0.94 },
      { exerciseId: 12, accuracyPercentage: 0.8 },
      { exerciseId: 13, accuracyPercentage: 0.6 },
    ]);
  });

  it('should use progress accuracy conservatively when reminder attempt history is unavailable', () => {
    const context = buildRecommendationHistoryContext(
      [{ exerciseId: 42, latestAccuracyPercentage: 0.72 } as any],
      [],
      42,
    );

    expect(context.recentCompletions).toEqual([
      { exerciseId: 42, accuracyPercentage: 0.72 },
    ]);
  });

  it('should use the newest completion as reminder-open context when the user practiced since scheduling', () => {
    const context = buildRecommendationHistoryContext(
      [{ exerciseId: 42, latestAccuracyPercentage: 0.72 } as any],
      [
        { exerciseId: 77, accuracyPercentage: 0.91, createdAtUtc: '2026-08-05T12:00:00Z' } as any,
        { exerciseId: 42, accuracyPercentage: 0.72, createdAtUtc: '2026-08-01T12:00:00Z' } as any,
      ],
      42,
    );

    expect(context.recentCompletions[0]).toEqual({
      exerciseId: 77,
      accuracyPercentage: 0.91,
    });
  });

  it('should count distinct exercises rather than retries for feedback eligibility', () => {
    expect(countDistinctCompletedExercises([
      { exerciseId: 42 } as any,
      { exerciseId: 42 } as any,
      { exerciseId: 7 } as any,
    ], 42)).toBe(2);
  });
});
