import { Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthSessionStore } from '../../auth/services/auth-session.store';
import {
  ExerciseEntryAttribution,
  NextExerciseRecommendationRequest,
  NextExerciseRecommendationResponse,
  RecommendedExercise,
  RecommendationHistoryContext,
  buildRecommendationHistoryContext,
  countDistinctCompletedExercises,
} from '../../retention/post-completion-retention.models';
import { NextExerciseRecommendationApiService } from '../../retention/next-exercise-recommendation-api.service';
import { PracticeReminderApiService } from '../../retention/practice-reminder-api.service';
import { UserProgressApiService } from '../../user/services/user-progress-api.service';
import { ExerciseFeedbackFlowService } from './exercise-feedback-flow.service';
import { ExerciseSessionTrackingService } from './exercise-session-tracking.service';

export type PracticeReminderUiState =
  | 'idle'
  | 'scheduling'
  | 'scheduled'
  | 'cancelling'
  | 'error';

export interface RecommendedExerciseNavigation {
  exerciseId: number;
  initialProposition: Record<string, unknown>;
  attribution: ExerciseEntryAttribution;
}

export interface PostCompletionEngagementContext {
  exerciseId: number | null;
  accuracyPercentage: number | null | undefined;
  hasProposition: boolean;
  isResults: boolean;
}

/**
 * Coordinates the signed-in post-completion retention loop for one exercise page.
 * This service is intentionally provided by ListenAndWriteComponent so its state
 * and request generations cannot leak between routed exercise instances.
 */
@Injectable()
export class PostCompletionRetentionFacade {
  readonly recommendation = signal<NextExerciseRecommendationResponse | null>(null);
  readonly isRecommendationLoading = signal(false);
  readonly isChangingTopic = signal(false);
  readonly recommendationStatusMessage = signal<string | null>(null);
  readonly reminderState = signal<PracticeReminderUiState>('idle');
  readonly reminderDueAtUtc = signal<string | null>(null);
  readonly reminderStatusMessage = signal<string | null>(null);
  readonly scheduledReminderId = signal<string | null>(null);

  private readonly scheduledReminderRecommendationId = signal<string | null>(null);
  private engagementGeneration = 0;
  private routeGeneration = 0;
  private reminderRouteActivityRecordedGeneration = -1;
  private postCompletionLoadStarted = false;
  private activeExerciseId: number | null = null;
  private resultsActive = false;
  private recommendationHistoryContext: RecommendationHistoryContext | null = null;
  private hasTrackedExitModalRecommendation = false;

  constructor(
    private readonly authSessionStore: AuthSessionStore,
    private readonly userProgressApi: UserProgressApiService,
    private readonly recommendationApi: NextExerciseRecommendationApiService,
    private readonly practiceReminderApi: PracticeReminderApiService,
    private readonly exerciseFeedbackFlow: ExerciseFeedbackFlowService,
    private readonly exerciseSessionTracking: ExerciseSessionTrackingService,
  ) {}

  activateRoute(exerciseId: number): void {
    this.routeGeneration += 1;
    this.activeExerciseId = exerciseId;
    this.resetState();
    this.recordRouteEntryActivityIfNeeded();
  }

  onReliableAuthenticatedSessionAvailable(): void {
    this.recordRouteEntryActivityIfNeeded();
  }

  sync(context: PostCompletionEngagementContext): void {
    if (context.exerciseId && this.activeExerciseId === null) {
      this.activeExerciseId = context.exerciseId;
    }

    if (this.postCompletionLoadStarted
        || !context.isResults
        || !context.exerciseId
        || context.exerciseId !== this.activeExerciseId
        || !context.hasProposition
        || !this.authSessionStore.isAuthenticated()) {
      return;
    }

    this.resultsActive = true;
    void this.load(context.exerciseId, context.accuracyPercentage);
  }

  loadAfterCompletion(
    exerciseId: number | null,
    accuracyPercentage: number | null | undefined,
  ): void {
    this.postCompletionLoadStarted = false;
    this.sync({
      exerciseId,
      accuracyPercentage,
      hasProposition: true,
      isResults: true,
    });
  }

  resetResults(): void {
    this.resetState();
  }

  destroy(): void {
    this.engagementGeneration += 1;
    this.resultsActive = false;
  }

  recordExerciseStart(exerciseId: number | null): void {
    if (exerciseId && this.activeExerciseId === null) {
      this.activeExerciseId = exerciseId;
    }

    this.recordActivity('exercise_start');
  }

  async changeTopic(): Promise<void> {
    const currentResponse = this.recommendation();
    const currentRecommendation = currentResponse?.recommendation;
    const historyContext = this.recommendationHistoryContext;
    const exerciseId = this.activeExerciseId;
    if (!currentResponse
        || !currentRecommendation
        || !historyContext
        || !exerciseId
        || this.isChangingTopic()
        || this.reminderState() === 'scheduling'
        || this.reminderState() === 'scheduled'
        || this.reminderState() === 'cancelling') {
      return;
    }

    const request: NextExerciseRecommendationRequest = {
      recentCompletions: historyContext.recentCompletions,
      excludedExerciseIds: Array.from(new Set([
        currentRecommendation.id,
        ...historyContext.excludedExerciseIds,
      ])).slice(0, 300),
      topicMode: 'different_from_source',
    };
    const generation = ++this.engagementGeneration;
    const routeGeneration = this.routeGeneration;
    this.isChangingTopic.set(true);
    this.recommendationStatusMessage.set(null);
    this.exerciseSessionTracking.trackEvent('exercise_recommendation_change_topic_requested', {
      recommendation_id: currentResponse.recommendationId,
      source_exercise_id: String(exerciseId),
    });

    try {
      const response = await firstValueFrom(this.recommendationApi.next(request));
      if (!this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        return;
      }

      if (!response.recommendation) {
        this.recommendationStatusMessage.set('No other topic is available right now. Keeping this suggestion.');
        this.exerciseSessionTracking.trackEvent('exercise_recommendation_change_topic_unavailable', {
          recommendation_id: currentResponse.recommendationId,
          reason_code: response.reasonCode,
        });
        return;
      }

      this.recommendationHistoryContext = {
        ...historyContext,
        excludedExerciseIds: request.excludedExerciseIds,
      };
      this.applyRecommendationResponse(response);
    } catch (error) {
      if (!this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        return;
      }

      this.recommendationStatusMessage.set('We could not change the topic. Keeping this suggestion.');
      this.exerciseSessionTracking.trackEvent('exercise_recommendation_load_failed', {
        source_exercise_id: String(exerciseId),
        stage: 'change_topic',
        status_code: String(this.extractStatusCode(error)),
      });
    } finally {
      if (this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        this.isChangingTopic.set(false);
      }
    }
  }

  acceptRecommendedNavigation(): RecommendedExerciseNavigation | null {
    const response = this.recommendation();
    const exercise = response?.recommendation;
    if (!response || !exercise) {
      return null;
    }

    const attribution: ExerciseEntryAttribution = {
      targetExerciseId: exercise.id,
      entrySource: 'post_completion_recommendation',
      recommendationId: response.recommendationId,
      recommendationAlgorithmVersion: response.algorithmVersion,
      sourceExerciseId: response.sourceExerciseId,
    };
    this.exerciseSessionTracking.trackEvent('exercise_recommendation_clicked', {
      recommendation_id: response.recommendationId,
      recommendation_algorithm_version: response.algorithmVersion,
      source_exercise_id: String(response.sourceExerciseId),
      recommended_exercise_id: String(exercise.id),
      reason_code: response.reasonCode,
    }, {
      ranking_score: response.rankingScore ?? 0,
      candidate_count: response.candidateCount,
    });
    this.exerciseSessionTracking.trackEvent('exercise_post_submit_click', {
      action: 'start_recommended_exercise',
    });
    this.exerciseSessionTracking.trackEvent('exercise_recommendation_navigation', {
      recommendation_id: response.recommendationId,
      source_exercise_id: String(response.sourceExerciseId),
      recommended_exercise_id: String(exercise.id),
      destination: `/english-writing-exercise/${exercise.id}`,
    });

    return {
      exerciseId: exercise.id,
      initialProposition: this.toInitialProposition(exercise),
      attribution,
    };
  }

  shouldOfferPracticeReminder(): boolean {
    return this.authSessionStore.isAuthenticated()
      && this.reminderState() !== 'scheduled'
      && this.reminderState() !== 'cancelling'
      && (Boolean(this.recommendation()) || this.isRecommendationLoading());
  }

  recordExitModalShown(): void {
    const response = this.recommendation();
    const exercise = response?.recommendation;
    if (!response
        || !exercise
        || this.hasTrackedExitModalRecommendation
        || this.reminderState() === 'scheduled'
        || this.reminderState() === 'cancelling') {
      return;
    }

    this.hasTrackedExitModalRecommendation = true;
    this.exerciseSessionTracking.trackEvent('exercise_recommendation_shown', {
      recommendation_id: response.recommendationId,
      recommendation_algorithm_version: response.algorithmVersion,
      source_exercise_id: String(response.sourceExerciseId),
      recommended_exercise_id: String(exercise.id),
      reason_code: response.reasonCode,
      recommended_topic: exercise.topic,
      recommended_level: exercise.level,
      source: 'results_exit_modal',
    }, {
      ranking_score: response.rankingScore ?? 0,
      candidate_count: response.candidateCount,
    });
    this.exerciseSessionTracking.trackEvent('practice_reminder_cta_shown', {
      recommendation_id: response.recommendationId,
      recommendation_algorithm_version: response.algorithmVersion,
      source_exercise_id: String(response.sourceExerciseId),
      recommended_exercise_id: String(exercise.id),
      reason_code: response.reasonCode,
      source: 'results_exit_modal',
    });
  }

  async scheduleReminder(dueAtUtc: string): Promise<boolean> {
    const response = this.recommendation();
    const exercise = response?.recommendation;
    if (!response
        || !exercise
        || this.isChangingTopic()
        || this.reminderState() === 'scheduling'
        || this.reminderState() === 'scheduled'
        || this.reminderState() === 'cancelling') {
      return false;
    }

    this.exerciseSessionTracking.trackEvent('practice_reminder_cta_clicked', {
      recommendation_id: response.recommendationId,
      recommendation_algorithm_version: response.algorithmVersion,
      source_exercise_id: String(response.sourceExerciseId),
      recommended_exercise_id: String(exercise.id),
      reason_code: response.reasonCode,
      source: 'results_exit_modal',
    });

    const engagementGeneration = this.engagementGeneration;
    const routeGeneration = this.routeGeneration;
    this.reminderState.set('scheduling');
    this.reminderStatusMessage.set(null);
    try {
      const reminder = await firstValueFrom(this.practiceReminderApi.schedule({
        sourceExerciseId: response.sourceExerciseId,
        recommendedExerciseId: exercise.id,
        recommendationId: response.recommendationId,
        algorithmVersion: response.algorithmVersion,
        dueAtUtc,
      }));
      if (!this.isCurrentReminderRequest(engagementGeneration, routeGeneration)) {
        return false;
      }

      this.reminderDueAtUtc.set(reminder.dueAtUtc);
      this.scheduledReminderId.set(reminder.reminderId);
      this.scheduledReminderRecommendationId.set(response.recommendationId);
      this.reminderState.set('scheduled');
      this.reminderStatusMessage.set('Reminder set. We’ll email you tomorrow.');
      this.exerciseSessionTracking.trackEvent('practice_reminder_scheduled', {
        reminder_id: reminder.reminderId,
        recommendation_id: response.recommendationId,
        recommendation_algorithm_version: response.algorithmVersion,
        source_exercise_id: String(response.sourceExerciseId),
        recommended_exercise_id: String(exercise.id),
        due_at_utc: reminder.dueAtUtc,
      });
      return true;
    } catch (error) {
      if (!this.isCurrentReminderRequest(engagementGeneration, routeGeneration)) {
        return false;
      }

      this.reminderState.set('error');
      this.reminderStatusMessage.set('We could not set the reminder. Please try again.');
      this.exerciseSessionTracking.trackEvent('practice_reminder_schedule_failed', {
        recommendation_id: response.recommendationId,
        status_code: String(this.extractStatusCode(error)),
      });
      return false;
    }
  }

  async cancelReminder(): Promise<void> {
    if (this.reminderState() !== 'scheduled') {
      return;
    }

    const engagementGeneration = this.engagementGeneration;
    const routeGeneration = this.routeGeneration;
    const reminderId = this.scheduledReminderId() ?? '';
    const recommendationId = this.scheduledReminderRecommendationId() ?? '';
    this.reminderState.set('cancelling');
    try {
      await firstValueFrom(this.practiceReminderApi.cancel());
      if (!this.isCurrentReminderRequest(engagementGeneration, routeGeneration)) {
        return;
      }

      this.reminderState.set('idle');
      this.reminderDueAtUtc.set(null);
      this.scheduledReminderId.set(null);
      this.scheduledReminderRecommendationId.set(null);
      this.reminderStatusMessage.set('Reminder cancelled.');
      this.exerciseSessionTracking.trackEvent('practice_reminder_cancelled', {
        reminder_id: reminderId,
        recommendation_id: recommendationId,
        source: 'results_panel',
      });
    } catch (error) {
      if (!this.isCurrentReminderRequest(engagementGeneration, routeGeneration)) {
        return;
      }

      this.reminderState.set('scheduled');
      this.reminderStatusMessage.set('We could not cancel the reminder. Please try again.');
      this.exerciseSessionTracking.trackEvent('practice_reminder_cancel_failed', {
        reminder_id: reminderId,
        recommendation_id: recommendationId,
        status_code: String(this.extractStatusCode(error)),
      });
    }
  }

  private async load(
    exerciseId: number,
    accuracyPercentage: number | null | undefined,
  ): Promise<void> {
    this.postCompletionLoadStarted = true;
    const generation = ++this.engagementGeneration;
    const routeGeneration = this.routeGeneration;
    this.isRecommendationLoading.set(true);
    this.recommendationStatusMessage.set(null);
    this.exerciseFeedbackFlow.setAuthenticatedCompletionEligibility(false);
    this.exerciseSessionTracking.trackEvent('exercise_recommendation_requested', {
      source_exercise_id: String(exerciseId),
      topic_mode: 'prefer_same',
    });

    const [itemsResult, attemptsResult, currentReminderResult] = await Promise.allSettled([
      firstValueFrom(this.userProgressApi.items()),
      firstValueFrom(this.userProgressApi.attempts()),
      firstValueFrom(this.practiceReminderApi.current()),
    ]);
    if (!this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
      return;
    }

    const attempts = attemptsResult.status === 'fulfilled' ? attemptsResult.value : [];
    if (currentReminderResult.status === 'fulfilled' && currentReminderResult.value) {
      this.scheduledReminderId.set(currentReminderResult.value.reminderId);
      this.scheduledReminderRecommendationId.set(currentReminderResult.value.recommendationId);
      this.reminderDueAtUtc.set(currentReminderResult.value.dueAtUtc);
      this.reminderState.set('scheduled');
      this.reminderStatusMessage.set('You already have a practice reminder scheduled.');
    }
    if (attemptsResult.status === 'fulfilled') {
      this.exerciseFeedbackFlow.setAuthenticatedCompletionEligibility(
        countDistinctCompletedExercises(attempts, exerciseId) >= 2,
      );
    }

    if (itemsResult.status === 'rejected') {
      this.isRecommendationLoading.set(false);
      this.exerciseSessionTracking.trackEvent('exercise_recommendation_load_failed', {
        source_exercise_id: String(exerciseId),
        stage: 'progress_items',
        status_code: String(this.extractStatusCode(itemsResult.reason)),
      });
      return;
    }

    const historyContext = buildRecommendationHistoryContext(
      itemsResult.value,
      attempts,
      exerciseId,
      { exerciseId, accuracyPercentage: this.normalizeAccuracy(accuracyPercentage) },
    );
    this.recommendationHistoryContext = historyContext;

    try {
      const response = await firstValueFrom(this.recommendationApi.next({
        ...historyContext,
        topicMode: 'prefer_same',
      }));
      if (!this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        return;
      }

      this.applyRecommendationResponse(response);
    } catch (error) {
      if (!this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        return;
      }

      this.exerciseSessionTracking.trackEvent('exercise_recommendation_load_failed', {
        source_exercise_id: String(exerciseId),
        stage: 'recommendation',
        status_code: String(this.extractStatusCode(error)),
        history_degraded: String(attemptsResult.status === 'rejected'),
      });
    } finally {
      if (this.isCurrentEngagementRequest(generation, routeGeneration, exerciseId)) {
        this.isRecommendationLoading.set(false);
      }
    }
  }

  private applyRecommendationResponse(response: NextExerciseRecommendationResponse): void {
    this.recommendation.set(response.recommendation ? response : null);
    this.recommendationStatusMessage.set(null);

    if (!response.recommendation) {
      this.exerciseSessionTracking.trackEvent('exercise_recommendation_unavailable', {
        source_exercise_id: String(response.sourceExerciseId),
        reason_code: response.reasonCode,
        recommendation_algorithm_version: response.algorithmVersion,
      }, {
        candidate_count: response.candidateCount,
      });
      return;
    }

    this.hasTrackedExitModalRecommendation = false;
  }

  private resetState(): void {
    this.engagementGeneration += 1;
    this.resultsActive = false;
    this.postCompletionLoadStarted = false;
    this.recommendationHistoryContext = null;
    this.hasTrackedExitModalRecommendation = false;
    this.recommendation.set(null);
    this.isRecommendationLoading.set(false);
    this.isChangingTopic.set(false);
    this.recommendationStatusMessage.set(null);
    this.reminderState.set('idle');
    this.reminderDueAtUtc.set(null);
    this.reminderStatusMessage.set(null);
    this.scheduledReminderId.set(null);
    this.scheduledReminderRecommendationId.set(null);
    this.exerciseFeedbackFlow.setAuthenticatedCompletionEligibility(false);
  }

  private recordRouteEntryActivityIfNeeded(): void {
    if (!this.activeExerciseId
        || !this.authSessionStore.isAuthenticated()
        || !this.authSessionStore.hasReliableSessionState()
        || this.reminderRouteActivityRecordedGeneration === this.routeGeneration) {
      return;
    }

    this.reminderRouteActivityRecordedGeneration = this.routeGeneration;
    this.recordActivity('route_entry');
  }

  private recordActivity(activitySource: 'route_entry' | 'exercise_start'): void {
    const exerciseId = this.activeExerciseId;
    if (!exerciseId || !this.authSessionStore.isAuthenticated()) {
      return;
    }

    const routeGeneration = this.routeGeneration;
    this.practiceReminderApi.recordExerciseActivity(exerciseId).subscribe({
      next: () => {
        if (routeGeneration === this.routeGeneration) {
          this.exerciseSessionTracking.trackEvent('practice_reminder_activity_recorded', {
            exercise_id: String(exerciseId),
            activity_source: activitySource,
          });
        }
      },
      error: (error) => {
        if (routeGeneration === this.routeGeneration) {
          this.exerciseSessionTracking.trackEvent('practice_reminder_activity_failed', {
            exercise_id: String(exerciseId),
            activity_source: activitySource,
            status_code: String(this.extractStatusCode(error)),
          });
        }
      },
    });
  }

  private isCurrentEngagementRequest(
    generation: number,
    routeGeneration: number,
    exerciseId: number,
  ): boolean {
    return generation === this.engagementGeneration
      && routeGeneration === this.routeGeneration
      && exerciseId === this.activeExerciseId
      && this.resultsActive;
  }

  private isCurrentReminderRequest(
    engagementGeneration: number,
    routeGeneration: number,
  ): boolean {
    return engagementGeneration === this.engagementGeneration
      && routeGeneration === this.routeGeneration;
  }

  private toInitialProposition(exercise: RecommendedExercise): Record<string, unknown> {
    return {
      id: exercise.id,
      title: exercise.title,
      subjectId: exercise.topic,
      complexityId: exercise.level,
      audioDurationSeconds: exercise.audioDurationSeconds,
      imageFileId: exercise.imageFileId,
      newsUrl: exercise.newsUrl,
      requiresPro: exercise.requiresPro,
      date: new Date(exercise.publishedOn),
    };
  }

  private normalizeAccuracy(value: number | null | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return 0;
    }

    return Math.min(1, Math.max(0, value));
  }

  private extractStatusCode(error: unknown): number {
    if (typeof error === 'object' && error !== null && 'status' in error) {
      const status = Number((error as { status?: unknown }).status);
      return Number.isFinite(status) ? status : 0;
    }

    return 0;
  }
}
