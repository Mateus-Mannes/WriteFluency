import { ProgressAttemptResponse, ProgressItemResponse } from '../user/models/user-progress.model';

export type RecommendationTopicMode = 'prefer_same' | 'different_from_source';

export interface RecentExerciseCompletion {
  exerciseId: number;
  accuracyPercentage: number;
}

export interface NextExerciseRecommendationRequest {
  recentCompletions: RecentExerciseCompletion[];
  excludedExerciseIds: number[];
  topicMode: RecommendationTopicMode;
}

export interface RecommendedExercise {
  id: number;
  title: string | null;
  topic: string;
  level: string;
  publishedOn: string;
  imageFileId: string | null;
  audioDurationSeconds: number;
  newsUrl: string | null;
  requiresPro: boolean;
}

export type RecommendationReasonCode =
  | 'same_level_same_topic'
  | 'same_level_new_topic'
  | 'level_up_same_topic'
  | 'level_up_new_topic'
  | 'fallback_unseen'
  | 'source_unavailable'
  | 'no_accessible_candidate';

export interface NextExerciseRecommendationResponse {
  recommendationId: string;
  algorithmVersion: string;
  generatedAtUtc: string;
  sourceExerciseId: number;
  reasonCode: RecommendationReasonCode;
  rankingScore: number | null;
  candidateCount: number;
  recommendation: RecommendedExercise | null;
}

export interface SchedulePracticeReminderRequest {
  sourceExerciseId: number;
  recommendedExerciseId: number;
  recommendationId: string;
  algorithmVersion: string;
  dueAtUtc: string;
}

export interface PracticeReminderScheduleResponse {
  reminderId: string;
  dueAtUtc: string;
  status: 'scheduled';
}

export interface CurrentPracticeReminderResponse extends PracticeReminderScheduleResponse {
  sourceExerciseId: number;
  recommendedExerciseId: number;
  recommendationId: string;
  algorithmVersion: string;
}

export interface OpenPracticeReminderResponse {
  reminderId: string;
  sourceExerciseId: number;
  recommendedExerciseId: number;
  recommendationId: string;
  algorithmVersion: string;
}

export interface PracticeReminderEmailPreference {
  enabled: boolean;
  updatedAtUtc: string | null;
}

export interface ExerciseEntryAttribution {
  targetExerciseId: number;
  entrySource: 'post_completion_recommendation' | 'practice_reminder';
  recommendationId: string;
  recommendationAlgorithmVersion: string;
  sourceExerciseId: number;
  reminderId?: string;
}

export interface RecommendationHistoryContext {
  recentCompletions: RecentExerciseCompletion[];
  excludedExerciseIds: number[];
}

export function buildRecommendationHistoryContext(
  progressItems: ProgressItemResponse[],
  attempts: ProgressAttemptResponse[],
  sourceExerciseId: number,
  currentCompletion?: RecentExerciseCompletion,
): RecommendationHistoryContext {
  const excludedExerciseIds = Array.from(new Set([
    sourceExerciseId,
    ...progressItems
      .map(item => item.exerciseId)
      .filter(isPositiveInteger),
    ...attempts
      .map(attempt => attempt.exerciseId)
      .filter(isPositiveInteger),
  ])).slice(0, 300);

  const sortedAttempts = [...attempts].sort((left, right) =>
    Date.parse(right.createdAtUtc) - Date.parse(left.createdAtUtc));
  const completionCandidates: RecentExerciseCompletion[] = [];
  const hasValidCurrentCompletion = Boolean(
    currentCompletion && isValidCompletion(currentCompletion),
  );

  if (currentCompletion && hasValidCurrentCompletion) {
    completionCandidates.push(currentCompletion);
  }

  for (const attempt of sortedAttempts) {
    if (!isPositiveInteger(attempt.exerciseId) || !isAccuracy(attempt.accuracyPercentage)) {
      continue;
    }

    completionCandidates.push({
      exerciseId: attempt.exerciseId,
      accuracyPercentage: normalizeAccuracy(attempt.accuracyPercentage),
    });
  }

  if (!hasValidCurrentCompletion && completionCandidates.length === 0) {
    const sourceAttempt = sortedAttempts.find(attempt =>
      attempt.exerciseId === sourceExerciseId
      && isAccuracy(attempt.accuracyPercentage));
    const sourceItem = progressItems.find(item => item.exerciseId === sourceExerciseId);
    const sourceAccuracy = sourceAttempt?.accuracyPercentage
      ?? sourceItem?.latestAccuracyPercentage
      ?? 0.65;

    completionCandidates.push({
      exerciseId: sourceExerciseId,
      accuracyPercentage: normalizeAccuracy(sourceAccuracy),
    });
  }

  const seenCompletionIds = new Set<number>();
  const recentCompletions = completionCandidates.filter(completion => {
    if (seenCompletionIds.has(completion.exerciseId)) {
      return false;
    }

    seenCompletionIds.add(completion.exerciseId);
    return true;
  }).slice(0, 10);

  return { recentCompletions, excludedExerciseIds };
}

export function countDistinctCompletedExercises(
  attempts: ProgressAttemptResponse[],
  currentExerciseId: number,
): number {
  return new Set([
    currentExerciseId,
    ...attempts
      .map(attempt => attempt.exerciseId)
      .filter(isPositiveInteger),
  ]).size;
}

function isValidCompletion(completion: RecentExerciseCompletion): boolean {
  return isPositiveInteger(completion.exerciseId) && isAccuracy(completion.accuracyPercentage);
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function isAccuracy(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function normalizeAccuracy(value: number): number {
  return Math.min(1, Math.max(0, value));
}
