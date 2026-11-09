import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of, Subject } from 'rxjs';

import { ListenAndWriteComponent } from './listen-and-write.component';
import { ExerciseProgressTrackingService } from './services/exercise-progress-tracking.service';
import { AuthSessionStore } from '../auth/services/auth-session.store';
import { Insights } from '../../telemetry/insights.service';
import { GuestExerciseProgressTransferService } from '../core/services/guest-exercise-progress-transfer.service';
import { FeedbackService } from './services/feedback.service';
import { ResultsTourService } from './services/results-tour.service';
import { TextComparisonsService } from 'src/api/listen-and-write';
import { PropositionsService } from '../../api/listen-and-write/api/propositions.service';
import { UserProgressApiService } from '../user/services/user-progress-api.service';
import { NextExerciseRecommendationApiService } from '../retention/next-exercise-recommendation-api.service';
import { PracticeReminderApiService } from '../retention/practice-reminder-api.service';
import * as constants from './listen-and-write.constants';

describe('ListenAndWriteComponent', () => {
  let component: ListenAndWriteComponent;
  let fixture: ComponentFixture<ListenAndWriteComponent>;
  let routeParams$: Subject<Record<string, unknown>>;
  let progressSyncNotificationSignal: ReturnType<typeof signal>;
  let authSessionStoreMock: jasmine.SpyObj<AuthSessionStore>;
  let feedbackServiceMock: jasmine.SpyObj<FeedbackService>;
  let textComparisonsServiceMock: jasmine.SpyObj<TextComparisonsService>;
  let propositionsServiceMock: jasmine.SpyObj<PropositionsService>;
  let insightsMock: jasmine.SpyObj<Insights>;
  let resultsTourServiceMock: jasmine.SpyObj<ResultsTourService>;
  let userProgressApiMock: jasmine.SpyObj<UserProgressApiService>;
  let recommendationApiMock: jasmine.SpyObj<NextExerciseRecommendationApiService>;
  let practiceReminderApiMock: jasmine.SpyObj<PracticeReminderApiService>;
  let exerciseProgressTrackingMock: {
    trackStart: jasmine.Spy;
    trackComplete: jasmine.Spy;
    saveState: jasmine.Spy;
    loadState: jasmine.Spy;
    dismissSyncNotification: jasmine.Spy;
    syncNotification: () => any;
  };

  beforeEach(async () => {
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);
    window.localStorage.removeItem(constants.guestBeginAttemptCountStorageKey);
    window.localStorage.removeItem(constants.guestBeginLoginModalLastShownStorageKey);
    window.localStorage.removeItem(constants.anonymousSampleResultsTourStorageKey);

    routeParams$ = new Subject<Record<string, unknown>>();
    progressSyncNotificationSignal = signal<any>(null);
    insightsMock = jasmine.createSpyObj<Insights>('Insights', ['trackException', 'trackEvent']);
    resultsTourServiceMock = jasmine.createSpyObj<ResultsTourService>(
      'ResultsTourService',
      ['maybeStartAnonymousSampleTour'],
    );
    userProgressApiMock = jasmine.createSpyObj<UserProgressApiService>(
      'UserProgressApiService',
      ['items', 'attempts'],
    );
    userProgressApiMock.items.and.returnValue(of([]));
    userProgressApiMock.attempts.and.returnValue(of([]));
    recommendationApiMock = jasmine.createSpyObj<NextExerciseRecommendationApiService>(
      'NextExerciseRecommendationApiService',
      ['next'],
    );
    recommendationApiMock.next.and.returnValue(of({
      recommendationId: '19d74acb-24d7-4ac0-b691-0f68a23ae6c0',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 1,
      reasonCode: 'no_accessible_candidate',
      rankingScore: null,
      candidateCount: 0,
      recommendation: null,
    }));
    practiceReminderApiMock = jasmine.createSpyObj<PracticeReminderApiService>(
      'PracticeReminderApiService',
      ['current', 'recordExerciseActivity', 'schedule', 'cancel'],
    );
    practiceReminderApiMock.current.and.returnValue(of(null));
    practiceReminderApiMock.recordExerciseActivity.and.returnValue(of(undefined));
    practiceReminderApiMock.schedule.and.returnValue(of({
      reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      dueAtUtc: '2026-08-06T12:00:00Z',
      status: 'scheduled',
    }));
    practiceReminderApiMock.cancel.and.returnValue(of(undefined));
    authSessionStoreMock = jasmine.createSpyObj<AuthSessionStore>(
      'AuthSessionStore',
      [
        'isAuthenticated',
        'hasReliableSessionState',
        'listenWriteTutorialCompleted',
        'userId',
        'isPro',
        'markListenWriteTutorialCompletedInBackground',
      ],
    );
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    authSessionStoreMock.userId.and.returnValue('user-1');
    authSessionStoreMock.isPro.and.returnValue(false);
    feedbackServiceMock = jasmine.createSpyObj<FeedbackService>(
      'FeedbackService',
      ['shouldShowPrompt', 'consumePromptOpportunity', 'markDismissed', 'submitFeedback'],
    );
    feedbackServiceMock.shouldShowPrompt.and.returnValue(false);
    feedbackServiceMock.consumePromptOpportunity.and.returnValue(false);
    propositionsServiceMock = jasmine.createSpyObj<PropositionsService>(
      'PropositionsService',
      ['apiPropositionIdGet', 'apiPropositionIdBeginPost', 'apiPropositionIdPreviewAccessPost'],
    );
    propositionsServiceMock.apiPropositionIdGet.and.returnValue(of({
      id: 1,
      title: 'Exercise 1',
      subjectId: 'Business',
      complexityId: 'Beginner',
      audioDurationSeconds: 60,
      newsUrl: 'https://example.com/news',
      requiresPro: false,
    } as any) as any);
    propositionsServiceMock.apiPropositionIdBeginPost.and.callFake((id: number) => of({
      access: 'granted',
      audioUrl: 'https://minio.test/propositions/audio.mp3?signature=test',
      audioExpiresAtUtc: '2026-04-20T20:00:00.000Z',
      metadata: {
        id,
        title: `Exercise ${id}`,
        subjectId: 'Business',
        complexityId: 'Beginner',
        audioDurationSeconds: 60,
        newsUrl: 'https://example.com/news',
        requiresPro: false,
      },
    } as any) as any);
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.and.callFake((id: number) => of({
      accessStatus: 'preview_available_free_intro',
      audioUrl: 'https://minio.test/propositions/preview-audio.mp3?signature=test',
      audioExpiresAtUtc: '2026-04-20T20:00:00.000Z',
      metadata: {
        id,
        title: `Exercise ${id}`,
        subjectId: 'Business',
        complexityId: 'Beginner',
        audioDurationSeconds: 60,
        newsUrl: 'https://example.com/news',
        requiresPro: true,
      },
    } as any) as any);
    textComparisonsServiceMock = jasmine.createSpyObj<TextComparisonsService>(
      'TextComparisonsService',
      ['apiTextComparisonCompareTextsPost'],
    );
    textComparisonsServiceMock.apiTextComparisonCompareTextsPost.and.returnValue(of({
      originalText: 'proposition original text',
      userText: 'server submitted answer',
      comparisons: [],
      accuracyPercentage: 0.75,
    } as any) as any);
    exerciseProgressTrackingMock = {
      trackStart: jasmine.createSpy('trackStart'),
      trackComplete: jasmine.createSpy('trackComplete'),
      saveState: jasmine.createSpy('saveState'),
      loadState: jasmine.createSpy('loadState').and.resolveTo(null),
      dismissSyncNotification: jasmine.createSpy('dismissSyncNotification'),
      syncNotification: progressSyncNotificationSignal.asReadonly(),
    };

    await TestBed.configureTestingModule({
      imports: [ListenAndWriteComponent],
      providers: [
        {
          provide: ExerciseProgressTrackingService,
          useValue: exerciseProgressTrackingMock,
        },
        {
          provide: ActivatedRoute,
          useValue: {
            params: routeParams$.asObservable(),
            queryParams: routeParams$.asObservable()
          }
        },
        {
          provide: AuthSessionStore,
          useValue: authSessionStoreMock,
        },
        {
          provide: FeedbackService,
          useValue: feedbackServiceMock,
        },
        {
          provide: ResultsTourService,
          useValue: resultsTourServiceMock,
        },
        {
          provide: UserProgressApiService,
          useValue: userProgressApiMock,
        },
        {
          provide: NextExerciseRecommendationApiService,
          useValue: recommendationApiMock,
        },
        {
          provide: PracticeReminderApiService,
          useValue: practiceReminderApiMock,
        },
        {
          provide: TextComparisonsService,
          useValue: textComparisonsServiceMock,
        },
        {
          provide: PropositionsService,
          useValue: propositionsServiceMock,
        },
        {
          provide: Insights,
          useValue: insightsMock,
        },
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ListenAndWriteComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should load and render a signed-in recommendation using current result plus history', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    userProgressApiMock.items.and.returnValue(of([{
      exerciseId: 7,
      status: 'completed',
      exerciseTitle: 'Seen exercise',
      subject: 'Business',
      complexity: 'Beginner',
      attemptCount: 1,
      latestAccuracyPercentage: 0.88,
      bestAccuracyPercentage: 0.88,
      activeSeconds: 30,
      startedAtUtc: '2026-08-04T12:00:00Z',
      completedAtUtc: '2026-08-04T12:05:00Z',
      updatedAtUtc: '2026-08-04T12:05:00Z',
    }]));
    userProgressApiMock.attempts.and.returnValue(of([{
      attemptId: 'attempt-7',
      exerciseId: 7,
      accuracyPercentage: 0.88,
      wordCount: 30,
      originalWordCount: 35,
      activeSeconds: 90,
      createdAtUtc: '2026-08-04T12:05:00Z',
      exerciseTitle: 'Seen exercise',
      subject: 'Business',
      complexity: 'Beginner',
    }]));
    recommendationApiMock.next.and.returnValue(of({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic',
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    }));
    component.exerciseId = 42;
    component.proposition.set({ id: 42, title: 'Current exercise' } as any);

    (component as any).applySubmitSuccess(component.proposition(), {
      originalText: 'Original',
      userText: 'Answer',
      comparisons: [],
      accuracyPercentage: 0.94,
    }, 'Answer');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(recommendationApiMock.next).toHaveBeenCalledWith(jasmine.objectContaining({
      topicMode: 'prefer_same',
      excludedExerciseIds: [42, 7],
      recentCompletions: [
        { exerciseId: 42, accuracyPercentage: 0.94 },
        { exerciseId: 7, accuracyPercentage: 0.88 },
      ],
    }));
    expect(fixture.nativeElement.querySelector('.next-exercise-panel')).toBeNull();

    component.onFindAnotherExercise();
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('.next-exercise-panel');
    expect(panel?.textContent).toContain('Recommended practice');
    expect(panel?.textContent).toContain('Remind me tomorrow');
  });

  it('should schedule and cancel a reminder for the displayed recommendation', async () => {
    const tracking = (component as any).exerciseSessionTracking;
    const trackEvent = spyOn(tracking, 'trackEvent');
    component.postCompletionRetention.recommendation.set({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic',
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    });
    practiceReminderApiMock.recordExerciseActivity.calls.reset();

    const dueAtUtc = '2026-08-06T11:50:00Z';
    await component.postCompletionRetention.scheduleReminder(dueAtUtc);

    expect(trackEvent).toHaveBeenCalledWith('practice_reminder_cta_clicked', {
      recommendation_id: '9637185a-c027-40fa-ac73-23c34445220b',
      recommendation_algorithm_version: 'next-exercise-v1',
      source_exercise_id: '42',
      recommended_exercise_id: '99',
      reason_code: 'same_level_same_topic',
      source: 'results_exit_modal',
    });
    expect(practiceReminderApiMock.schedule).toHaveBeenCalledWith({
      sourceExerciseId: 42,
      recommendedExerciseId: 99,
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      dueAtUtc,
    });
    expect(component.postCompletionRetention.reminderState()).toBe('scheduled');
    expect(practiceReminderApiMock.recordExerciseActivity).not.toHaveBeenCalled();

    await component.postCompletionRetention.cancelReminder();

    expect(practiceReminderApiMock.cancel).toHaveBeenCalled();
    expect(component.postCompletionRetention.reminderState()).toBe('idle');
  });

  it('should track a reminder CTA impression when a recommendation makes it available', () => {
    const tracking = (component as any).exerciseSessionTracking;
    const trackEvent = spyOn(tracking, 'trackEvent');
    const response = {
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic' as const,
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    };

    (component.postCompletionRetention as any).applyRecommendationResponse(response);
    component.postCompletionRetention.recordExitModalShown();

    expect(trackEvent).toHaveBeenCalledWith('practice_reminder_cta_shown', {
      recommendation_id: '9637185a-c027-40fa-ac73-23c34445220b',
      recommendation_algorithm_version: 'next-exercise-v1',
      source_exercise_id: '42',
      recommended_exercise_id: '99',
      reason_code: 'same_level_same_topic',
      source: 'results_exit_modal',
    });
  });

  it('should not track a reminder CTA impression when a reminder is already scheduled', () => {
    const tracking = (component as any).exerciseSessionTracking;
    const trackEvent = spyOn(tracking, 'trackEvent');
    component.postCompletionRetention.reminderState.set('scheduled');

    (component.postCompletionRetention as any).applyRecommendationResponse({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic',
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    });
    component.postCompletionRetention.recordExitModalShown();

    expect(trackEvent.calls.allArgs().some(args => args[0] === 'practice_reminder_cta_shown'))
      .toBeFalse();
  });

  it('should ignore a late reminder response after Try Again invalidates engagement work', async () => {
    const scheduleResponse$ = new Subject<any>();
    const tracking = (component as any).exerciseSessionTracking;
    const trackEvent = spyOn(tracking, 'trackEvent');
    component.exerciseId = 42;
    component.exerciseState.set('results');
    component.postCompletionRetention.recommendation.set({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic',
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    });
    practiceReminderApiMock.schedule.and.returnValue(scheduleResponse$);

    const scheduling = component.postCompletionRetention.scheduleReminder('2026-08-06T11:50:00Z');
    expect(component.postCompletionRetention.reminderState()).toBe('scheduling');

    component.onTryAgain();
    scheduleResponse$.next({
      reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      dueAtUtc: '2026-08-06T12:00:00Z',
      status: 'scheduled',
    });
    scheduleResponse$.complete();
    await scheduling;

    expect(component.postCompletionRetention.reminderState()).toBe('idle');
    expect(component.postCompletionRetention.scheduledReminderId()).toBeNull();
    expect(trackEvent.calls.allArgs().some(args => args[0] === 'practice_reminder_scheduled'))
      .toBeFalse();
  });

  it('should not show the exit reminder prompt when a reminder is already scheduled', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    practiceReminderApiMock.current.and.returnValue(of({
      reminderId: '0a97f6da-343f-4786-bc87-3bbf7dadb46e',
      dueAtUtc: '2026-08-06T12:00:00Z',
      status: 'scheduled',
      sourceExerciseId: 7,
      recommendedExerciseId: 8,
      recommendationId: 'af932298-01f0-40a9-af8f-afbf1d9a7d90',
      algorithmVersion: 'next-exercise-v1',
    }));
    recommendationApiMock.next.and.returnValue(of({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'no_accessible_candidate',
      rankingScore: null,
      candidateCount: 0,
      recommendation: null,
    }));
    component.exerciseId = 42;
    component.proposition.set({ id: 42, title: 'Current exercise' } as any);

    (component as any).applySubmitSuccess(component.proposition(), {
      originalText: 'Original',
      userText: 'Answer',
      comparisons: [],
      accuracyPercentage: 0.8,
    }, 'Answer');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.postCompletionRetention.recommendation()).toBeNull();
    expect(component.postCompletionRetention.scheduledReminderId()).toBe('0a97f6da-343f-4786-bc87-3bbf7dadb46e');
    expect(component.postCompletionRetention.shouldOfferPracticeReminder()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.next-exercise-panel')).toBeNull();
  });

  it('should attribute cancellation to the scheduled campaign rather than a new recommendation', async () => {
    const tracking = (component as any).exerciseSessionTracking;
    const trackEvent = spyOn(tracking, 'trackEvent');
    component.postCompletionRetention.reminderState.set('scheduled');
    component.postCompletionRetention.scheduledReminderId.set('0a97f6da-343f-4786-bc87-3bbf7dadb46e');
    (component.postCompletionRetention as any).scheduledReminderRecommendationId
      .set('af932298-01f0-40a9-af8f-afbf1d9a7d90');
    component.postCompletionRetention.recommendation.set({
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'no_accessible_candidate',
      rankingScore: null,
      candidateCount: 0,
      recommendation: null,
    });

    await component.postCompletionRetention.cancelReminder();

    expect(trackEvent).toHaveBeenCalledWith('practice_reminder_cancelled', {
      reminder_id: '0a97f6da-343f-4786-bc87-3bbf7dadb46e',
      recommendation_id: 'af932298-01f0-40a9-af8f-afbf1d9a7d90',
      source: 'results_panel',
    });
    expect(component.postCompletionRetention.scheduledReminderId()).toBeNull();
    expect((component.postCompletionRetention as any).scheduledReminderRecommendationId()).toBeNull();
  });

  it('should not schedule a reminder while a topic change is in flight', async () => {
    const currentRecommendation = {
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic' as const,
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 99,
        title: 'Recommended practice',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    };
    const changeTopicResponse$ = new Subject<any>();
    component.exerciseId = 42;
    component.exerciseState.set('results');
    component.postCompletionRetention.activateRoute(42);
    (component.postCompletionRetention as any).resultsActive = true;
    component.postCompletionRetention.recommendation.set(currentRecommendation);
    (component.postCompletionRetention as any).recommendationHistoryContext = {
      recentCompletions: [{ exerciseId: 42, accuracyPercentage: 0.9 }],
      excludedExerciseIds: [42],
    };
    recommendationApiMock.next.and.returnValue(changeTopicResponse$);
    practiceReminderApiMock.schedule.calls.reset();

    const topicChange = component.postCompletionRetention.changeTopic();
    await component.postCompletionRetention.scheduleReminder('2026-08-06T11:50:00Z');

    expect(component.postCompletionRetention.isChangingTopic()).toBeTrue();
    expect(practiceReminderApiMock.schedule).not.toHaveBeenCalled();

    changeTopicResponse$.next({
      ...currentRecommendation,
      recommendationId: '961678e1-ce21-4100-bbaa-8c2dc618b7f8',
      reasonCode: 'no_accessible_candidate',
      rankingScore: null,
      candidateCount: 0,
      recommendation: null,
    });
    changeTopicResponse$.complete();
    await topicChange;
  });

  it('should keep the displayed recommendation in a capped change-topic exclusion list', async () => {
    const currentRecommendation = {
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic' as const,
      rankingScore: 95,
      candidateCount: 8,
      recommendation: {
        id: 999,
        title: 'Displayed recommendation',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 52,
        newsUrl: null,
        requiresPro: false,
      },
    };
    component.exerciseId = 42;
    component.exerciseState.set('results');
    component.postCompletionRetention.activateRoute(42);
    (component.postCompletionRetention as any).resultsActive = true;
    component.postCompletionRetention.recommendation.set(currentRecommendation);
    (component.postCompletionRetention as any).recommendationHistoryContext = {
      recentCompletions: [{ exerciseId: 42, accuracyPercentage: 0.9 }],
      excludedExerciseIds: Array.from({ length: 300 }, (_, index) => index + 1),
    };
    recommendationApiMock.next.and.returnValue(of({
      ...currentRecommendation,
      recommendationId: '961678e1-ce21-4100-bbaa-8c2dc618b7f8',
      reasonCode: 'no_accessible_candidate',
      rankingScore: null,
      candidateCount: 0,
      recommendation: null,
    }));

    await component.postCompletionRetention.changeTopic();

    const request = recommendationApiMock.next.calls.mostRecent().args[0];
    expect(request.excludedExerciseIds.length).toBe(300);
    expect(request.excludedExerciseIds[0]).toBe(999);
    expect(request.excludedExerciseIds).toContain(999);
    expect(request.excludedExerciseIds).not.toContain(300);
  });

  it('should treat tutorial as first-time when local key is missing and session is reliably unauthenticated', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);

    expect(component.isFirstTime()).toBeTrue();
  });

  it('should not treat tutorial as first-time when authenticated user already completed on server', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(true);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);

    expect(component.isFirstTime()).toBeFalse();
  });

  it('should treat tutorial as first-time when authenticated user has not completed on server', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(false);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);

    expect(component.isFirstTime()).toBeTrue();
  });

  it('should suppress tutorial and log one Insights exception when session reliability is unknown', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(false);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);

    expect(component.isFirstTime()).toBeFalse();
    expect(component.isFirstTime()).toBeFalse();
    expect(insightsMock.trackException).toHaveBeenCalledTimes(1);
  });

  it('should backfill tutorial completion once per authenticated user when local key is already done', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    authSessionStoreMock.userId.and.returnValue('user-123');
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');

    expect(component.isFirstTime()).toBeFalse();
    expect(component.isFirstTime()).toBeFalse();
    expect(authSessionStoreMock.markListenWriteTutorialCompletedInBackground).toHaveBeenCalledTimes(1);
  });

  it('should include authenticated user id when submitting exercise feedback', () => {
    authSessionStoreMock.userId.and.returnValue('user-123');
    component.exerciseId = 42;
    component.proposition.set({
      id: 42,
      complexityId: 'Beginner',
      subjectId: 'Business',
    } as any);

    component.onFeedbackSubmitted({
      rating: 5,
      tags: ['useful'],
      comment: 'Great exercise',
    });

    expect(feedbackServiceMock.submitFeedback).toHaveBeenCalledWith(jasmine.objectContaining({
      exerciseId: '42',
      difficulty: 'Beginner',
      topic: 'Business',
      userId: 'user-123',
    }));
  });

  it('should send empty user id when guest submits exercise feedback', () => {
    authSessionStoreMock.userId.and.returnValue(null);

    component.onFeedbackSubmitted({
      rating: 4,
      tags: [],
      comment: null,
    });

    expect(feedbackServiceMock.submitFeedback).toHaveBeenCalledWith(jasmine.objectContaining({
      userId: '',
    }));
  });

  it('should not save exercise state when audio pauses outside exercise state', () => {
    component.exerciseId = 55;
    component.exerciseState.set('results');

    const browserService = (component as any).browserService;
    spyOn(browserService, 'setItem');
    spyOn(component, 'onSaveExerciseState').and.callThrough();

    component.onAudioPaused();

    expect(component.onSaveExerciseState).not.toHaveBeenCalled();
    expect(browserService.setItem).not.toHaveBeenCalled();
  });

  it('should not save exercise state when called outside exercise state', () => {
    component.exerciseId = 56;
    component.exerciseState.set('results');

    const browserService = (component as any).browserService;
    spyOn(browserService, 'setItem');

    component.onSaveExerciseState();

    expect(browserService.setItem).not.toHaveBeenCalled();
    expect(exerciseProgressTrackingMock.saveState).not.toHaveBeenCalled();
  });

  it('should use auto-pause value plus one for rewind shortcut when enabled', () => {
    const rewindAudio = jasmine.createSpy('rewindAudio');

    component.exerciseState.set('exercise');
    component.exerciseSectionComponent = {
      selectedAutoPause: () => 5
    } as any;
    component.newsAudioComponent = {
      rewindAudio,
      forwardAudio: jasmine.createSpy('forwardAudio'),
      isAudioPlaying: () => false
    } as any;

    const event = {
      ctrlKey: true,
      metaKey: false,
      key: 'ArrowLeft',
      code: 'ArrowLeft',
      preventDefault: jasmine.createSpy('preventDefault')
    } as unknown as KeyboardEvent;

    component.handleKeyboardEvent(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(rewindAudio).toHaveBeenCalledWith(6);
  });

  it('should use 2 seconds for forward shortcut when auto-pause is off', () => {
    const forwardAudio = jasmine.createSpy('forwardAudio');

    component.exerciseState.set('exercise');
    component.exerciseSectionComponent = {
      selectedAutoPause: () => 0
    } as any;
    component.newsAudioComponent = {
      rewindAudio: jasmine.createSpy('rewindAudio'),
      forwardAudio,
      isAudioPlaying: () => false
    } as any;

    const event = {
      ctrlKey: true,
      metaKey: false,
      key: 'ArrowRight',
      code: 'ArrowRight',
      preventDefault: jasmine.createSpy('preventDefault')
    } as unknown as KeyboardEvent;

    component.handleKeyboardEvent(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(forwardAudio).toHaveBeenCalledWith(2);
  });

  it('should save progress state when audio starts during exercise', () => {
    component.exerciseId = 55;
    component.exerciseState.set('exercise');
    component.result.set(null);
    component.proposition.set({ id: 55, title: 'Exercise 55' } as any);
    component.exerciseSectionComponent = {
      text: () => 'one two',
      selectedAutoPause: () => 0,
      blurTextArea: jasmine.createSpy('blurTextArea'),
    } as any;
    component.newsAudioComponent = {
      audioRef: { nativeElement: { currentTime: 8 } },
      isAudioPlaying: () => false,
    } as any;

    component.onAudioPlayClicked();

    expect(exerciseProgressTrackingMock.saveState).toHaveBeenCalled();
  });

  it('should save progress state when audio seek happens during exercise', () => {
    component.exerciseId = 56;
    component.exerciseState.set('exercise');
    component.result.set(null);
    component.proposition.set({ id: 56, title: 'Exercise 56' } as any);
    component.exerciseSectionComponent = {
      text: () => 'one two three',
      selectedAutoPause: () => 2,
    } as any;
    component.newsAudioComponent = {
      audioRef: { nativeElement: { currentTime: 14 } },
      isAudioPlaying: () => false,
    } as any;

    component.onAudioSeeked();

    expect(exerciseProgressTrackingMock.saveState).toHaveBeenCalled();
  });

  it('should consider audio completed for submit warning when user reached last 10 seconds', () => {
    component.newsAudioComponent = {
      audioEnded: false,
      audioRef: { nativeElement: { duration: 50, currentTime: 40 } },
    } as any;

    const hasCompletedPlayback = (component as any).hasCompletedAudioPlayback();

    expect(hasCompletedPlayback).toBeTrue();
  });

  it('should not consider audio completed for submit warning when more than 10 seconds remain', () => {
    component.newsAudioComponent = {
      audioEnded: false,
      audioRef: { nativeElement: { duration: 50, currentTime: 39.9 } },
    } as any;

    const hasCompletedPlayback = (component as any).hasCompletedAudioPlayback();

    expect(hasCompletedPlayback).toBeFalse();
  });

  it('should include exercise goal as a bullet in submit warning message', () => {
    component.newsAudioComponent = {
      audioEnded: false,
      audioRef: { nativeElement: { duration: 50, currentTime: 0 } },
    } as any;

    const warningMessage = (component as any).getSubmitWarningMessage();

    expect(warningMessage).toContain('Quick reminder before submitting:\n\n- Goal: write as much of the full audio text as you can.');
  });

  it('should pause and reset audio when submitting the exercise', () => {
    const pauseAudio = jasmine.createSpy('pauseAudio');
    const resetAudioToStart = jasmine.createSpy('resetAudioToStart');
    component.exerciseId = 60;
    (component as any).exerciseStartedAtMs = Date.now() - 1000;
    component.proposition.set({ id: 60, title: 'Exercise 60' } as any);
    component.exerciseSectionComponent = {
      text: () => 'submitted text',
    } as any;
    component.newsAudioComponent = {
      audioEnded: true,
      pauseAudio,
      resetAudioToStart,
      audioRef: { nativeElement: { duration: 50, currentTime: 50 } },
    } as any;

    component.onExerciseSubmit();

    expect(pauseAudio).toHaveBeenCalled();
    expect(resetAudioToStart).toHaveBeenCalled();
    expect(textComparisonsServiceMock.apiTextComparisonCompareTextsPost).toHaveBeenCalledWith({
      propositionId: 60,
      userText: 'submitted text',
    });
  });

  it('should schedule anonymous sample results tour after generated Pro review result', fakeAsync(() => {
    textComparisonsServiceMock.apiTextComparisonCompareTextsPost.and.returnValue(of({
      originalText: 'They may be ready',
      userText: 'They maybe ready',
      comparisons: [
        {
          originalTextRange: { initialIndex: 5, finalIndex: 10 },
          originalText: 'may be',
          userTextRange: { initialIndex: 5, finalIndex: 10 },
          userText: 'maybe',
          sourceComparisonIndex: 0,
          mistakePatternTags: ['word_boundary'],
          mistakePatternPhrase: 'Spacing changes the meaning here.',
        },
      ],
      accuracyPercentage: 0.75,
      mistakePatternStatus: 'generated',
      mistakePatternReviewSource: 'anonymous_sample',
    } as any) as any);

    component.exerciseId = 62;
    (component as any).exerciseStartedAtMs = Date.now() - 1000;
    component.proposition.set({ id: 62, title: 'Exercise 62' } as any);
    component.exerciseSectionComponent = {
      text: () => 'They maybe ready',
    } as any;
    component.newsAudioComponent = {
      audioEnded: true,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      resetAudioToStart: jasmine.createSpy('resetAudioToStart'),
      audioRef: { nativeElement: { duration: 50, currentTime: 50 } },
    } as any;

    component.onExerciseSubmit();
    tick(constants.submitMinLoadingMs);
    tick(0);

    expect(resultsTourServiceMock.maybeStartAnonymousSampleTour).toHaveBeenCalledWith(
      jasmine.objectContaining({
        mistakePatternStatus: 'generated',
        mistakePatternReviewSource: 'anonymous_sample',
      }),
      false,
      jasmine.any(Boolean));
  }));

  it('should keep the mistake-pattern review column for generated results with no comparisons', () => {
    component.result.set({
      originalText: 'The original text',
      userText: 'The original text',
      comparisons: [],
      accuracyPercentage: 1,
      mistakePatternStatus: 'generated',
    } as any);

    expect(component.shouldShowMistakePatternReview()).toBeTrue();
  });

  it('should keep the mistake-pattern review column for not-applicable perfect results with no comparisons', () => {
    component.result.set({
      originalText: 'The original text',
      userText: 'The original text',
      comparisons: [],
      accuracyPercentage: 1,
      mistakePatternStatus: 'not_applicable',
    } as any);

    expect(component.shouldShowMistakePatternReview()).toBeTrue();
  });

  it('should keep the mistake-pattern review column for blank user text results', () => {
    component.result.set({
      originalText: 'The original text',
      userText: '',
      comparisons: [],
      accuracyPercentage: 0,
      mistakePatternStatus: 'not_applicable',
    } as any);

    expect(component.shouldShowMistakePatternReview()).toBeTrue();
  });

  it('should keep the mistake-pattern review column for restored blank user text results without review status', () => {
    component.result.set({
      originalText: 'The original text',
      userText: '',
      comparisons: [],
      accuracyPercentage: 0,
    } as any);

    expect(component.shouldShowMistakePatternReview()).toBeTrue();
  });

  it('should not pause or reset audio when submit opens the warning modal', () => {
    const pauseAudio = jasmine.createSpy('pauseAudio');
    const resetAudioToStart = jasmine.createSpy('resetAudioToStart');
    component.exerciseId = 61;
    component.proposition.set({ id: 61, title: 'Exercise 61' } as any);
    component.exerciseSectionComponent = {
      text: () => 'draft text',
    } as any;
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio,
      resetAudioToStart,
      audioRef: { nativeElement: { duration: 50, currentTime: 5 } },
    } as any;

    component.onExerciseSubmit();

    expect(pauseAudio).not.toHaveBeenCalled();
    expect(resetAudioToStart).not.toHaveBeenCalled();
    expect(textComparisonsServiceMock.apiTextComparisonCompareTextsPost).not.toHaveBeenCalled();
  });

  it('should render inline progress sync toast when tracking service exposes one', () => {
    progressSyncNotificationSignal.set({
      id: 1,
      kind: 'warning',
      message: 'We had a problem saving your progress.',
    });
    fixture.detectChanges();

    const toast = fixture.nativeElement.querySelector('.progress-sync-toast');
    expect(toast).toBeTruthy();
    expect(toast.textContent).toContain('problem saving your progress');
  });

  it('should dismiss progress sync toast when dismiss is clicked', () => {
    progressSyncNotificationSignal.set({
      id: 2,
      kind: 'session_expired',
      message: 'Please log in again.',
    });
    fixture.detectChanges();

    const dismissButton = fixture.nativeElement.querySelector('.progress-sync-toast button');
    expect(dismissButton).toBeTruthy();

    dismissButton.click();
    expect(exerciseProgressTrackingMock.dismissSyncNotification).toHaveBeenCalled();
  });

  it('should open tutorial video modal from exercise help icon and track telemetry', () => {
    const sessionTracking = (component as any).exerciseSessionTracking;
    const trackEventSpy = spyOn(sessionTracking, 'trackEvent');

    component.onExerciseTutorialVideoRequested();
    component.onTutorialVideoModalOpened();
    component.onTutorialVideoModalClosed();

    expect(component.isTutorialVideoModalOpen()).toBeFalse();
    expect(trackEventSpy).toHaveBeenCalledWith('tutorial_video_cta_clicked', jasmine.objectContaining({
      source: 'exercise_help_icon',
    }));
    expect(trackEventSpy).toHaveBeenCalledWith('tutorial_video_opened', jasmine.objectContaining({
      source: 'exercise_help_icon',
    }));
    expect(trackEventSpy).toHaveBeenCalledWith('tutorial_video_closed', jasmine.objectContaining({
      source: 'exercise_help_icon',
    }));
  });

  it('should open tutorial video modal when exercise tour watch callback is triggered', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);

    const browserService = (component as any).browserService;
    spyOn(browserService, 'getWindowWidth').and.returnValue(1200);
    const sessionTracking = (component as any).exerciseSessionTracking;
    const trackEventSpy = spyOn(sessionTracking, 'trackEvent');
    const tourService = (component as any).exerciseTourService;
    const startTourSpy = spyOn(tourService, 'startTour').and.callFake((options?: { onWatchTutorialVideo?: () => void }) => {
      options?.onWatchTutorialVideo?.();
    });

    component.setNewState('exercise');

    expect(startTourSpy).toHaveBeenCalled();
    expect(component.isTutorialVideoModalOpen()).toBeTrue();
    expect(trackEventSpy).toHaveBeenCalledWith('tutorial_video_cta_clicked', jasmine.objectContaining({
      source: 'exercise_tour_final_step',
    }));
  });

  it('should restore from server first when authenticated and skip local fallback', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 42;
    const browserService = (component as any).browserService;
    const getItemSpy = spyOn(browserService, 'getItem').and.returnValue(null);
    exerciseProgressTrackingMock.loadState.and.resolveTo({
      trackingEnabled: true,
      exerciseId: 42,
      hasServerState: true,
      exerciseState: 'exercise',
      userText: 'server text',
      wordCount: 2,
      autoPauseSeconds: 4,
      pausedTimeSeconds: 8,
      updatedAtUtc: new Date().toISOString(),
    });

    await component.restoreExerciseState();

    expect(exerciseProgressTrackingMock.loadState).toHaveBeenCalledWith(42);
    expect(getItemSpy).toHaveBeenCalled();
    expect(component.exerciseState()).toBe('exercise');
    expect(component.initialText()).toBe('server text');
    expect(component.initialAutoPause()).toBe(4);
    expect(component.isRestoringExercise()).toBeFalse();
  });

  it('should fallback to local storage when authenticated server restore has no state', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 10;
    exerciseProgressTrackingMock.loadState.and.resolveTo(null);
    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:user:user-1:10') {
        return 'exercise';
      }

      if (key === 'wf.listen-write.snapshot.v2:user:user-1:10') {
        return JSON.stringify({
          userText: 'local draft',
          autoPause: 3,
          pausedTime: 5,
          result: null,
        });
      }

      return null;
    });

    await component.restoreExerciseState();

    expect(exerciseProgressTrackingMock.loadState).toHaveBeenCalledWith(10);
    expect(component.exerciseState()).toBe('exercise');
    expect(component.initialText()).toBe('local draft');
    expect(component.initialAutoPause()).toBe(3);
    expect(component.isRestoringExercise()).toBeFalse();
  });

  it('should fallback to local storage after server restore timeout', fakeAsync(() => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 12;
    exerciseProgressTrackingMock.loadState.and.returnValue(new Promise(() => {}));
    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:user:user-1:12') {
        return 'exercise';
      }

      if (key === 'wf.listen-write.snapshot.v2:user:user-1:12') {
        return JSON.stringify({
          userText: 'timeout fallback',
          autoPause: 2,
          pausedTime: 0,
          result: null,
        });
      }

      return null;
    });

    let resolved = false;
    void component.restoreExerciseState().then(() => {
      resolved = true;
    });

    expect(component.isRestoringExercise()).toBeTrue();
    tick(3000);
    tick();

    expect(resolved).toBeTrue();
    expect(component.exerciseState()).toBe('exercise');
    expect(component.initialText()).toBe('timeout fallback');
    expect(component.isRestoringExercise()).toBeFalse();
  }));

  it('should restore from local storage without calling server when unauthenticated', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    component.exerciseId = 15;
    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:guest:15') {
        return 'exercise';
      }

      if (key === 'wf.listen-write.snapshot.v2:guest:15') {
        return JSON.stringify({
          userText: 'unauthenticated local',
          autoPause: 2,
          pausedTime: 0,
          result: null,
        });
      }

      return null;
    });

    await component.restoreExerciseState();

    expect(exerciseProgressTrackingMock.loadState).not.toHaveBeenCalled();
    expect(component.exerciseState()).toBe('exercise');
    expect(component.initialText()).toBe('unauthenticated local');
    expect(component.isRestoringExercise()).toBeFalse();
  });

  it('should ignore stale restore results from older requests', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);

    let resolveFirst!: (value: any) => void;
    let resolveSecond!: (value: any) => void;
    const firstPromise = new Promise<any>((resolve) => { resolveFirst = resolve; });
    const secondPromise = new Promise<any>((resolve) => { resolveSecond = resolve; });

    exerciseProgressTrackingMock.loadState.and.callFake((exerciseId: number) => {
      if (exerciseId === 1) {
        return firstPromise;
      }

      return secondPromise;
    });

    component.exerciseId = 1;
    const firstRestore = component.restoreExerciseState();
    component.exerciseId = 2;
    const secondRestore = component.restoreExerciseState();

    resolveSecond({
      trackingEnabled: true,
      exerciseId: 2,
      hasServerState: true,
      exerciseState: 'exercise',
      userText: 'newer restore',
      wordCount: 2,
      autoPauseSeconds: 2,
      pausedTimeSeconds: 0,
      updatedAtUtc: new Date().toISOString(),
    });
    await secondRestore;

    resolveFirst({
      trackingEnabled: true,
      exerciseId: 1,
      hasServerState: true,
      exerciseState: 'intro',
      userText: 'stale restore',
      wordCount: 2,
      autoPauseSeconds: 5,
      pausedTimeSeconds: 0,
      updatedAtUtc: new Date().toISOString(),
    });
    await firstRestore;

    expect(component.exerciseState()).toBe('exercise');
    expect(component.initialText()).toBe('newer restore');
    expect(component.initialAutoPause()).toBe(2);
  });

  it('should prefer fresher local completed snapshot over stale server draft state', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 16;

    exerciseProgressTrackingMock.loadState.and.resolveTo({
      trackingEnabled: true,
      exerciseId: 16,
      hasServerState: true,
      exerciseState: 'exercise',
      userText: 'older server draft',
      wordCount: 3,
      autoPauseSeconds: 2,
      pausedTimeSeconds: 7,
      updatedAtUtc: '2026-04-20T17:00:00.000Z',
    });

    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:user:user-1:16') {
        return 'results';
      }

      if (key === 'wf.listen-write.snapshot.v2:user:user-1:16') {
        return JSON.stringify({
          userText: 'final local submission',
          autoPause: 2,
          pausedTime: 15,
          result: {
            accuracyPercentage: 0.42,
            userText: 'final local submission',
            originalText: 'final original text',
          },
          savedAtUtc: '2026-04-20T17:05:00.000Z',
        });
      }

      return null;
    });

    await component.restoreExerciseState();

    expect(exerciseProgressTrackingMock.loadState).toHaveBeenCalledWith(16);
    expect(component.exerciseState()).toBe('results');
    expect(component.initialText()).toBe('final local submission');
    expect(exerciseProgressTrackingMock.trackComplete).not.toHaveBeenCalled();
    expect(component.result()).toEqual(jasmine.objectContaining({
      accuracyPercentage: 0.42,
    }));
  });

  it('should restore completed result state from the server', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 18;
    component.proposition.set({
      id: 18,
      text: 'proposition original text',
    } as any);

    exerciseProgressTrackingMock.loadState.and.resolveTo({
      trackingEnabled: true,
      exerciseId: 18,
      hasServerState: true,
      exerciseState: 'results',
      userText: 'server submitted answer',
      wordCount: 3,
      autoPauseSeconds: null,
      pausedTimeSeconds: null,
      updatedAtUtc: '2026-04-20T18:00:00.000Z',
      accuracyPercentage: 0.75,
      originalText: 'server original text',
      comparisons: [
        {
          originalTextRange: { initialIndex: 0, finalIndex: 10 },
          originalText: 'server original',
          userTextRange: { initialIndex: 0, finalIndex: 5 },
          userText: 'server',
        },
      ],
    });

    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.returnValue(null);

    await component.restoreExerciseState();

    expect(component.exerciseState()).toBe('results');
    expect(component.initialText()).toBe('server submitted answer');
    expect(textComparisonsServiceMock.apiTextComparisonCompareTextsPost).not.toHaveBeenCalled();
    expect(component.result()).toEqual(jasmine.objectContaining({
      accuracyPercentage: 0.75,
      userText: 'server submitted answer',
      originalText: 'server original text',
      comparisons: [
        jasmine.objectContaining({
          originalText: 'server original',
          userText: 'server',
        }),
      ],
    }));
  });

  it('should sync completed result once after login when pending save intent exists', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseId = 17;
    component.proposition.set({ id: 17, title: 'Exercise 17' } as any);
    exerciseProgressTrackingMock.loadState.and.resolveTo(null);

    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:guest:17') {
        return 'results';
      }

      if (key === 'wf.listen-write.snapshot.v2:guest:17') {
        return JSON.stringify({
          userText: 'typed answer',
          autoPause: 2,
          pausedTime: 11,
          result: {
            accuracyPercentage: 0.6,
            userText: 'typed answer',
            originalText: 'original',
          },
          savedAtUtc: '2026-04-20T20:00:00.000Z',
        });
      }

      return null;
    });

    const guestProgressTransfer = TestBed.inject(GuestExerciseProgressTransferService);
    guestProgressTransfer.request(17);
    guestProgressTransfer.resolveSuccessfulLogin('results_save_cta', 'user-1');

    await component.restoreExerciseState();

    expect(exerciseProgressTrackingMock.trackComplete).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 17 }),
      jasmine.objectContaining({ accuracyPercentage: 0.6 }),
    );
  });

  it('should restore only once on route load', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    exerciseProgressTrackingMock.loadState.and.resolveTo(null);
    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.returnValue(null);
    spyOn(component, 'loadProposition').and.stub();

    routeParams$.next({ id: '77' });
    await fixture.whenStable();

    expect(exerciseProgressTrackingMock.loadState).toHaveBeenCalledTimes(1);
    expect(exerciseProgressTrackingMock.loadState).toHaveBeenCalledWith(77);
  });

  it('should record authenticated reminder activity once on route entry before exercise start', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    practiceReminderApiMock.recordExerciseActivity.calls.reset();
    spyOn(component, 'loadProposition').and.stub();

    routeParams$.next({ id: '77' });
    await fixture.whenStable();
    (component.postCompletionRetention as any).recordRouteEntryActivityIfNeeded();

    expect(practiceReminderApiMock.recordExerciseActivity).toHaveBeenCalledOnceWith(77);
    expect(exerciseProgressTrackingMock.trackStart).not.toHaveBeenCalled();
  });

  it('should reset the rendered state before restoring a different exercise route', async () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    const browserService = (component as any).browserService;
    spyOn(browserService, 'getItem').and.callFake((key: string) => {
      if (key === 'wf.listen-write.state.v2:guest:1') {
        return 'exercise';
      }

      return null;
    });
    spyOn(component, 'loadProposition').and.stub();

    routeParams$.next({ id: '1' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.exerciseState()).toBe('exercise');
    expect(fixture.nativeElement.querySelector('app-exercise-section')).toBeTruthy();

    routeParams$.next({ id: '2' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.exerciseState()).toBe('intro');
    expect(fixture.nativeElement.querySelector('app-exercise-intro-section')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-exercise-section')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-exercise-results-section')).toBeNull();
  });

  it('should render login CTA on results when user is not authenticated', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    component.exerciseState.set('results');

    fixture.detectChanges();

    const cta = fixture.nativeElement.querySelector('.exercise-login-cta');
    expect(cta).toBeTruthy();
    expect(cta.textContent).toContain('Sign in to save');
  });

  it('should hide login CTA on results when user is authenticated', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    component.exerciseState.set('results');

    fixture.detectChanges();

    const cta = fixture.nativeElement.querySelector('.exercise-login-cta');
    expect(cta).toBeNull();
  });

  it('should navigate to login with returnUrl when CTA is clicked', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    component.exerciseId = 88;
    component.exerciseState.set('results');

    const router = (component as any).router;
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));

    fixture.detectChanges();
    const ctaButton = fixture.nativeElement.querySelector('.exercise-login-cta-primary');
    expect(ctaButton).toBeTruthy();

    ctaButton.click();

    expect(navigateSpy).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        returnUrl: '/english-writing-exercise/88',
        source: 'results_save_cta',
      }
    });
  });

  it('should resolve audio access after hydration without starting the writing exercise', () => {
    (component as any).hasHydrated = true;
    component.exerciseId = 42;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 42, title: 'Exercise 42', requiresPro: false } as any);
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.calls.reset();

    (component as any).tryResolveAudioAccessAfterHydration();

    expect(propositionsServiceMock.apiPropositionIdBeginPost).toHaveBeenCalledWith(42);
    expect(propositionsServiceMock.apiPropositionIdPreviewAccessPost).not.toHaveBeenCalled();
    expect(component.exerciseAudioUrl()).toBe('https://minio.test/propositions/audio.mp3?signature=test');
    expect(component.shouldShowAudioPanel()).toBeTrue();
    expect(component.exerciseState()).toBe('intro');
    expect(exerciseProgressTrackingMock.trackStart).not.toHaveBeenCalled();
  });

  it('should wait for requiresPro metadata before resolving hydrated audio access', () => {
    (component as any).hasHydrated = true;
    component.exerciseId = 51;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 51, title: 'Exercise 51' } as any);
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.calls.reset();

    (component as any).tryResolveAudioAccessAfterHydration();

    expect(propositionsServiceMock.apiPropositionIdBeginPost).not.toHaveBeenCalled();
    expect(propositionsServiceMock.apiPropositionIdPreviewAccessPost).not.toHaveBeenCalled();

    component.proposition.set({ id: 51, title: 'Exercise 51', requiresPro: true } as any);

    (component as any).tryResolveAudioAccessAfterHydration();

    expect(propositionsServiceMock.apiPropositionIdPreviewAccessPost).toHaveBeenCalledWith(51);
    expect(propositionsServiceMock.apiPropositionIdBeginPost).not.toHaveBeenCalled();
  });

  it('should preview restricted non-Pro audio after hydration without beginning', () => {
    (component as any).hasHydrated = true;
    component.exerciseId = 49;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 49, title: 'Exercise 49', requiresPro: true } as any);
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.calls.reset();

    (component as any).tryResolveAudioAccessAfterHydration();

    expect(propositionsServiceMock.apiPropositionIdPreviewAccessPost).toHaveBeenCalledWith(49);
    expect(propositionsServiceMock.apiPropositionIdBeginPost).not.toHaveBeenCalled();
    expect(component.exerciseAudioUrl()).toBe('https://minio.test/propositions/preview-audio.mp3?signature=test');
    expect(component.beginExerciseLabel()).toBe('Begin Exercise');
    expect(component.exerciseState()).toBe('intro');
  });

  it('should open the Pro modal when hydrated audio access is denied', () => {
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.and.returnValue(of({
      accessStatus: 'upgrade_required_to_unlock_exercise',
      audioUrl: null,
      audioExpiresAtUtc: null,
      metadata: {
        id: 43,
        title: 'Exercise 43',
        subjectId: 'Business',
        complexityId: 'Beginner',
        audioDurationSeconds: 60,
        newsUrl: 'https://example.com/news',
        requiresPro: true,
      },
    } as any) as any);
    (component as any).hasHydrated = true;
    component.exerciseId = 43;
    component.exerciseState.set('exercise');
    component.proposition.set({ id: 43, title: 'Exercise 43', requiresPro: true } as any);
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();
    propositionsServiceMock.apiPropositionIdPreviewAccessPost.calls.reset();

    (component as any).tryResolveAudioAccessAfterHydration();

    expect(component.exerciseAudioUrl()).toBeNull();
    expect(component.shouldShowAudioPanel()).toBeTrue();
    expect(component.isProUpgradeModalOpen()).toBeTrue();
    expect(component.catalogAccessDenialStatus()).toBe('upgrade_required_to_unlock_exercise');
    expect(component.exerciseState()).toBe('intro');
  });

  it('should close the Pro modal and navigate to plans from the upgrade CTA', async () => {
    const router = (component as any).router;
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
    component.exerciseId = 43;
    component.isProUpgradeModalOpen.set(true);

    await component.viewAvailablePlans();

    expect(component.isProUpgradeModalOpen()).toBeFalse();
    expect(navigateSpy).toHaveBeenCalledWith(['/plans'], {
      queryParams: {
        source: 'catalog_access_upgrade_cta',
        returnUrl: '/english-writing-exercise/43',
      },
    });
  });

  it('should route catalog login-required CTA to login with returnUrl', async () => {
    const router = (component as any).router;
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
    component.exerciseId = 50;
    component.openProUpgradeModal(constants.catalogLoginRequiredAccess);

    await component.onCatalogAccessPrimaryCta();

    expect(component.isProUpgradeModalOpen()).toBeFalse();
    expect(navigateSpy).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        returnUrl: '/english-writing-exercise/50',
        source: 'catalog_access_login_cta',
      }
    });
  });

  it('should not allow catalog access login-required modal to be dismissed', () => {
    component.openProUpgradeModal(constants.catalogLoginRequiredAccess);

    component.dismissProUpgradeModal();

    expect(component.isProUpgradeModalOpen()).toBeTrue();

    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pro-upgrade-modal-close')).toBeNull();
  });

  it('should not allow catalog access upgrade-required modal to be dismissed', () => {
    component.openProUpgradeModal(constants.catalogUpgradeRequiredAccess);

    component.dismissProUpgradeModal();

    expect(component.isProUpgradeModalOpen()).toBeTrue();
  });

  it('should still allow the regular Pro modal to be dismissed', () => {
    component.openProUpgradeModal(constants.proRequiredAccess);

    component.dismissProUpgradeModal();

    expect(component.isProUpgradeModalOpen()).toBeFalse();
  });

  it('should close the Pro modal and navigate to exercises from the free practice CTA', async () => {
    const router = (component as any).router;
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
    component.isProUpgradeModalOpen.set(true);

    await component.keepPracticingFreeExercises();

    expect(component.isProUpgradeModalOpen()).toBeFalse();
    expect(navigateSpy).toHaveBeenCalledWith(['/exercises'], {
      queryParams: {
        source: 'pro_exercise_begin',
      },
    });
  });

  it('should begin writing without requesting audio again when audio was already resolved', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(true);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');
    const pauseAudio = jasmine.createSpy('pauseAudio');
    const resetAudioToStart = jasmine.createSpy('resetAudioToStart');
    component.exerciseId = 44;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 44, title: 'Exercise 44' } as any);
    component.exerciseAudioUrl.set('https://minio.test/propositions/audio.mp3?signature=test');
    (component as any).exerciseAudioAccess.audioAccessMode.set('begin_granted');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio,
      resetAudioToStart,
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 0 } },
    } as any;
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();

    component.beginExercise();

    expect(propositionsServiceMock.apiPropositionIdBeginPost).not.toHaveBeenCalled();
    expect(pauseAudio).toHaveBeenCalled();
    expect(resetAudioToStart).toHaveBeenCalled();
    expect(component.exerciseState()).toBe('exercise');
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 44 }),
    );
  });

  it('should call begin before starting when audio access came from preview', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(true);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');
    component.exerciseId = 48;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 48, title: 'Exercise 48', requiresPro: true } as any);
    component.exerciseAudioUrl.set('https://minio.test/propositions/preview-audio.mp3?signature=test');
    (component as any).exerciseAudioAccess.audioAccessMode.set('preview_only');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      resetAudioToStart: jasmine.createSpy('resetAudioToStart'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 0 } },
    } as any;
    propositionsServiceMock.apiPropositionIdBeginPost.calls.reset();

    component.beginExercise();

    expect(propositionsServiceMock.apiPropositionIdBeginPost).toHaveBeenCalledWith(48);
    expect(component.exerciseState()).toBe('exercise');
  });

  it('should show listen-first prompt before first-time users start without completing audio', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);
    const pauseAudio = jasmine.createSpy('pauseAudio');
    const resetAudioToStart = jasmine.createSpy('resetAudioToStart');
    const playAudio = jasmine.createSpy('playAudio');
    component.exerciseId = 45;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 45, title: 'Exercise 45' } as any);
    component.exerciseAudioUrl.set('https://minio.test/propositions/audio.mp3?signature=test');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio,
      resetAudioToStart,
      playAudio,
      audioRef: { nativeElement: { currentTime: 12 } },
    } as any;
    const listenFirstTour = (component as any).listenFirstTourService;
    let playFullAudio: (() => void) | null = null;
    const promptSpy = spyOn(listenFirstTour, 'prompt').and.callFake((
      _anchor: string,
      onListen: () => void,
      _onSkip: () => void,
    ) => {
      playFullAudio = onListen;
    });

    component.beginExercise();

    expect(pauseAudio).toHaveBeenCalled();
    expect(resetAudioToStart).not.toHaveBeenCalled();
    expect(promptSpy).toHaveBeenCalledWith('#newsAudio', jasmine.any(Function), jasmine.any(Function));
    expect(playAudio).not.toHaveBeenCalled();
    expect(component.exerciseState()).toBe('intro');
    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(window.localStorage.getItem(constants.guestBeginAttemptCountStorageKey)).toBeNull();
    expect(exerciseProgressTrackingMock.trackStart).not.toHaveBeenCalled();

    playFullAudio!();

    expect(resetAudioToStart).not.toHaveBeenCalled();
    expect(playAudio).toHaveBeenCalled();
    expect(component.exerciseState()).toBe('intro');
  });

  it('should treat the last 10 seconds as completed and start without the listen-first prompt', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);
    const pauseAudio = jasmine.createSpy('pauseAudio');
    const resetAudioToStart = jasmine.createSpy('resetAudioToStart');
    component.exerciseId = 45;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 45, title: 'Exercise 45' } as any);
    component.exerciseAudioUrl.set('https://minio.test/propositions/audio.mp3?signature=test');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio,
      resetAudioToStart,
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { duration: 50, currentTime: 40 } },
    } as any;
    const listenFirstTour = (component as any).listenFirstTourService;
    const promptSpy = spyOn(listenFirstTour, 'prompt');

    component.beginExercise();

    expect(promptSpy).not.toHaveBeenCalled();
    expect(component.exerciseState()).toBe('exercise');
    expect(pauseAudio).toHaveBeenCalled();
    expect(resetAudioToStart).toHaveBeenCalled();
    expect(window.localStorage.getItem(constants.guestBeginAttemptCountStorageKey)).toBe('1');
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 45 }),
    );
  });

  it('should start the exercise when first-time users skip the listen-first prompt', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    authSessionStoreMock.hasReliableSessionState.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(null);
    window.localStorage.removeItem(constants.listenWriteFirstTimeKey);
    component.exerciseId = 46;
    component.exerciseState.set('intro');
    component.proposition.set({ id: 46, title: 'Exercise 46' } as any);
    component.exerciseAudioUrl.set('https://minio.test/propositions/audio.mp3?signature=test');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      resetAudioToStart: jasmine.createSpy('resetAudioToStart'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 8 } },
    } as any;
    const listenFirstTour = (component as any).listenFirstTourService;
    spyOn(listenFirstTour, 'prompt').and.callFake((
      _anchor: string,
      _onListen: () => void,
      onSkip: () => void,
    ) => onSkip());

    component.beginExercise();

    expect(component.exerciseState()).toBe('exercise');
    expect(component.newsAudioComponent.resetAudioToStart).toHaveBeenCalled();
    expect(window.localStorage.getItem(constants.guestBeginAttemptCountStorageKey)).toBe('1');
    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 46 }),
    );
  });

  it('should show guest login modal after the second exercise actually starts', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');

    component.exerciseId = 1;
    component.exerciseState.set('intro');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 12 } },
    } as any;

    component.beginExercise();
    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(component.exerciseState()).toBe('exercise');

    component.setNewState('intro');
    component.beginExercise();

    expect(component.isGuestLoginModalOpen()).toBeTrue();
    expect(component.exerciseState()).toBe('exercise');
    expect(window.localStorage.getItem(constants.guestBeginAttemptCountStorageKey)).toBe('2');
  });

  it('should dismiss the guest modal without starting the exercise twice', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');
    window.localStorage.setItem(constants.guestBeginAttemptCountStorageKey, '1');

    component.exerciseId = 1;
    component.exerciseState.set('intro');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 0 } },
    } as any;

    component.beginExercise();
    expect(component.isGuestLoginModalOpen()).toBeTrue();
    expect(component.exerciseState()).toBe('exercise');
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledTimes(1);

    component.onGuestLoginModalContinueAsGuest();

    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(component.exerciseState()).toBe('exercise');
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledTimes(1);
  });

  it('should send reset-completed-state intent only when starting after try again', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(true);
    authSessionStoreMock.listenWriteTutorialCompleted.and.returnValue(true);
    component.exerciseId = 91;
    component.proposition.set({ id: 91, title: 'Exercise 91' } as any);
    component.exerciseState.set('results');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 25 } },
    } as any;

    component.onTryAgain();
    component.beginExercise();

    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 91 }),
      { resetCompletedState: true },
    );
    expect(practiceReminderApiMock.recordExerciseActivity).toHaveBeenCalledWith(91);

    component.setNewState('intro');
    component.beginExercise();

    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledWith(
      jasmine.objectContaining({ id: 91 }),
    );
    expect(exerciseProgressTrackingMock.trackStart).toHaveBeenCalledTimes(2);
  });

  it('should navigate to login with returnUrl when guest begin modal sign-in CTA is clicked', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');
    window.localStorage.setItem(constants.guestBeginAttemptCountStorageKey, '1');

    component.exerciseId = 99;
    component.exerciseState.set('intro');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 0 } },
    } as any;

    const router = (component as any).router;
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));
    const guestProgressTransfer = TestBed.inject(GuestExerciseProgressTransferService);
    const requestActiveExerciseSpy = spyOn(guestProgressTransfer, 'requestActiveExercise').and.callThrough();

    component.beginExercise();
    expect(component.isGuestLoginModalOpen()).toBeTrue();
    expect(component.exerciseState()).toBe('exercise');

    component.onGuestLoginModalSignIn();

    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(requestActiveExerciseSpy).toHaveBeenCalledWith(99);
    expect(navigateSpy).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        returnUrl: '/english-writing-exercise/99',
        source: 'begin_exercise_modal',
      }
    });
  });

  it('should respect cooldown and skip begin modal when it was recently shown', () => {
    authSessionStoreMock.isAuthenticated.and.returnValue(false);
    window.localStorage.setItem(constants.listenWriteFirstTimeKey, 'false');
    window.localStorage.setItem(constants.guestBeginAttemptCountStorageKey, '4');
    window.localStorage.setItem(constants.guestBeginLoginModalLastShownStorageKey, new Date().toISOString());

    component.exerciseId = 1;
    component.exerciseState.set('intro');
    component.newsAudioComponent = {
      audioEnded: false,
      pauseAudio: jasmine.createSpy('pauseAudio'),
      playAudio: jasmine.createSpy('playAudio'),
      audioRef: { nativeElement: { currentTime: 0 } },
    } as any;

    component.beginExercise();

    expect(component.isGuestLoginModalOpen()).toBeFalse();
    expect(component.exerciseState()).toBe('exercise');
  });
});
