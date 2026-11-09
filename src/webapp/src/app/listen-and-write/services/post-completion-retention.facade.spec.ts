import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { of, Subject } from 'rxjs';

import { AuthSessionStore } from '../../auth/services/auth-session.store';
import { NextExerciseRecommendationApiService } from '../../retention/next-exercise-recommendation-api.service';
import { PracticeReminderApiService } from '../../retention/practice-reminder-api.service';
import { NextExerciseRecommendationResponse } from '../../retention/post-completion-retention.models';
import { UserProgressApiService } from '../../user/services/user-progress-api.service';
import { ExerciseFeedbackFlowService } from './exercise-feedback-flow.service';
import { ExerciseSessionTrackingService } from './exercise-session-tracking.service';
import { PostCompletionRetentionFacade } from './post-completion-retention.facade';

describe('PostCompletionRetentionFacade', () => {
  let facade: PostCompletionRetentionFacade;
  let recommendationApi: jasmine.SpyObj<NextExerciseRecommendationApiService>;
  let reminderApi: jasmine.SpyObj<PracticeReminderApiService>;
  let progressApi: jasmine.SpyObj<UserProgressApiService>;
  let feedbackFlow: jasmine.SpyObj<ExerciseFeedbackFlowService>;
  let tracking: jasmine.SpyObj<ExerciseSessionTrackingService>;

  const recommendation: NextExerciseRecommendationResponse = {
    recommendationId: 'recommendation-1',
    algorithmVersion: 'next-exercise-v1',
    generatedAtUtc: '2026-08-17T12:00:00Z',
    sourceExerciseId: 42,
    reasonCode: 'same_level_same_topic',
    rankingScore: 95,
    candidateCount: 4,
    recommendation: {
      id: 99,
      title: 'Recommended practice',
      topic: 'Business',
      level: 'Beginner',
      publishedOn: '2026-08-16T12:00:00Z',
      imageFileId: null,
      audioDurationSeconds: 45,
      newsUrl: null,
      requiresPro: false,
    },
  };

  beforeEach(() => {
    const auth = jasmine.createSpyObj<AuthSessionStore>(
      'AuthSessionStore',
      ['isAuthenticated', 'hasReliableSessionState'],
    );
    auth.isAuthenticated.and.returnValue(true);
    auth.hasReliableSessionState.and.returnValue(true);

    recommendationApi = jasmine.createSpyObj('NextExerciseRecommendationApiService', ['next']);
    recommendationApi.next.and.returnValue(of(recommendation));
    reminderApi = jasmine.createSpyObj(
      'PracticeReminderApiService',
      ['current', 'schedule', 'cancel', 'recordExerciseActivity'],
    );
    reminderApi.current.and.returnValue(of(null));
    reminderApi.recordExerciseActivity.and.returnValue(of(undefined));
    reminderApi.cancel.and.returnValue(of(undefined));
    progressApi = jasmine.createSpyObj('UserProgressApiService', ['items', 'attempts']);
    progressApi.items.and.returnValue(of([]));
    progressApi.attempts.and.returnValue(of([]));
    feedbackFlow = jasmine.createSpyObj('ExerciseFeedbackFlowService', [
      'setAuthenticatedCompletionEligibility',
    ]);
    tracking = jasmine.createSpyObj('ExerciseSessionTrackingService', ['trackEvent']);

    TestBed.configureTestingModule({
      providers: [
        PostCompletionRetentionFacade,
        { provide: AuthSessionStore, useValue: auth },
        { provide: NextExerciseRecommendationApiService, useValue: recommendationApi },
        { provide: PracticeReminderApiService, useValue: reminderApi },
        { provide: UserProgressApiService, useValue: progressApi },
        { provide: ExerciseFeedbackFlowService, useValue: feedbackFlow },
        { provide: ExerciseSessionTrackingService, useValue: tracking },
      ],
    });
    facade = TestBed.inject(PostCompletionRetentionFacade);
  });

  it('composes current completion with progress before requesting a recommendation', fakeAsync(() => {
    facade.activateRoute(42);
    reminderApi.recordExerciseActivity.calls.reset();

    facade.loadAfterCompletion(42, 0.94);
    tick();

    expect(recommendationApi.next).toHaveBeenCalledWith({
      recentCompletions: [{ exerciseId: 42, accuracyPercentage: 0.94 }],
      excludedExerciseIds: [42],
      topicMode: 'prefer_same',
    });
    expect(facade.recommendation()).toEqual(recommendation);
    expect(feedbackFlow.setAuthenticatedCompletionEligibility).toHaveBeenCalledWith(false);
  }));

  it('invalidates an in-flight reminder when results are reset', fakeAsync(() => {
    const scheduleResult = new Subject<any>();
    reminderApi.schedule.and.returnValue(scheduleResult);
    facade.activateRoute(42);
    facade.recommendation.set(recommendation);

    void facade.scheduleReminder('2026-08-18T12:00:00Z');
    expect(facade.reminderState()).toBe('scheduling');

    facade.resetResults();
    scheduleResult.next({
      reminderId: 'reminder-1',
      dueAtUtc: '2026-08-18T12:00:00Z',
      status: 'scheduled',
    });
    scheduleResult.complete();
    tick();

    expect(facade.reminderState()).toBe('idle');
    expect(facade.scheduledReminderId()).toBeNull();
    expect(tracking.trackEvent.calls.allArgs().some(args => args[0] === 'practice_reminder_scheduled'))
      .toBeFalse();
  }));

  it('records recommendation navigation only when navigation is accepted', () => {
    facade.recommendation.set(recommendation);

    const navigation = facade.acceptRecommendedNavigation();

    expect(navigation).toEqual(jasmine.objectContaining({
      exerciseId: 99,
      attribution: jasmine.objectContaining({
        entrySource: 'post_completion_recommendation',
        recommendationId: 'recommendation-1',
      }),
    }));
    expect(tracking.trackEvent).toHaveBeenCalledWith(
      'exercise_recommendation_navigation',
      jasmine.objectContaining({ recommended_exercise_id: '99' }),
    );
  });
});
