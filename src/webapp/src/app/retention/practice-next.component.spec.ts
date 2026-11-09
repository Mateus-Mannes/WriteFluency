import { HttpErrorResponse } from '@angular/common/http';
import { PLATFORM_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthSessionStore } from '../auth/services/auth-session.store';
import { UserProgressApiService } from '../user/services/user-progress-api.service';
import { NextExerciseRecommendationApiService } from './next-exercise-recommendation-api.service';
import { PracticeNextComponent } from './practice-next.component';
import { PracticeReminderApiService } from './practice-reminder-api.service';

describe('PracticeNextComponent', () => {
  let fixture: ComponentFixture<PracticeNextComponent>;
  let component: PracticeNextComponent;
  let reminderApi: jasmine.SpyObj<PracticeReminderApiService>;
  let recommendationApi: jasmine.SpyObj<NextExerciseRecommendationApiService>;
  let progressApi: jasmine.SpyObj<UserProgressApiService>;
  let router: jasmine.SpyObj<Router>;
  let authSessionStore: jasmine.SpyObj<AuthSessionStore>;

  beforeEach(async () => {
    reminderApi = jasmine.createSpyObj<PracticeReminderApiService>('PracticeReminderApiService', ['open']);
    recommendationApi = jasmine.createSpyObj<NextExerciseRecommendationApiService>(
      'NextExerciseRecommendationApiService',
      ['next'],
    );
    progressApi = jasmine.createSpyObj<UserProgressApiService>('UserProgressApiService', ['items', 'attempts']);
    router = jasmine.createSpyObj<Router>('Router', ['navigate'], { url: '/practice/next/signed-token' });
    authSessionStore = jasmine.createSpyObj<AuthSessionStore>('AuthSessionStore', ['logout']);
    router.navigate.and.resolveTo(true);
    authSessionStore.logout.and.resolveTo();
    window.sessionStorage.removeItem('wf.auth.post-login-return-url.v1');
    progressApi.items.and.returnValue(of([{ exerciseId: 42, latestAccuracyPercentage: 0.8 } as any]));
    progressApi.attempts.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [PracticeNextComponent],
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ token: 'signed-token' }) } },
        },
        { provide: Router, useValue: router },
        { provide: PracticeReminderApiService, useValue: reminderApi },
        { provide: NextExerciseRecommendationApiService, useValue: recommendationApi },
        { provide: UserProgressApiService, useValue: progressApi },
        {
          provide: AuthSessionStore,
          useValue: authSessionStore,
        },
      ],
    }).compileComponents();
  });

  it('should recompute availability and replace-navigate to the current recommendation', async () => {
    reminderApi.open.and.returnValue(of({
      reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      sourceExerciseId: 42,
      recommendedExerciseId: 91,
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
    }));
    recommendationApi.next.and.returnValue(of({
      recommendationId: 'aa768737-72bb-4a3f-8fa1-03d79c10d33b',
      algorithmVersion: 'next-exercise-v1',
      generatedAtUtc: '2026-08-05T12:00:00Z',
      sourceExerciseId: 42,
      reasonCode: 'same_level_same_topic',
      rankingScore: 95,
      candidateCount: 4,
      recommendation: {
        id: 99,
        title: 'Still available',
        topic: 'Business',
        level: 'Beginner',
        publishedOn: '2026-08-05T00:00:00Z',
        imageFileId: null,
        audioDurationSeconds: 50,
        newsUrl: null,
        requiresPro: false,
      },
    }));

    fixture = TestBed.createComponent(PracticeNextComponent);
    component = fixture.componentInstance;
    await component.ngOnInit();

    expect(recommendationApi.next).toHaveBeenCalledWith(jasmine.objectContaining({
      topicMode: 'prefer_same',
      recentCompletions: [{ exerciseId: 42, accuracyPercentage: 0.8 }],
    }));
    expect(router.navigate).toHaveBeenCalledWith(['/english-writing-exercise', 99], jasmine.objectContaining({
      replaceUrl: true,
      state: jasmine.objectContaining({
        exerciseAttribution: jasmine.objectContaining({
          entrySource: 'practice_reminder',
          reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
        }),
      }),
    }));
  });

  it('should expose an expired terminal state without leaking or navigating', async () => {
    reminderApi.open.and.returnValue(throwError(() => new HttpErrorResponse({ status: 410 })));

    fixture = TestBed.createComponent(PracticeNextComponent);
    component = fixture.componentInstance;
    await component.ngOnInit();

    expect(component.failureKind()).toBe('expired');
    expect(component.message()).toContain('expired');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should expose an account-switch action for a reminder owned by another account', async () => {
    reminderApi.open.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })));

    fixture = TestBed.createComponent(PracticeNextComponent);
    component = fixture.componentInstance;
    await component.ngOnInit();

    expect(component.failureKind()).toBe('wrong_account');
    expect(component.message()).toContain('different WriteFluency account');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should preserve the reminder route and return through login when the open request gets a 401', async () => {
    reminderApi.open.and.returnValue(throwError(() => new HttpErrorResponse({ status: 401 })));

    fixture = TestBed.createComponent(PracticeNextComponent);
    component = fixture.componentInstance;
    await component.ngOnInit();

    expect(window.sessionStorage.getItem('wf.auth.post-login-return-url.v1'))
      .toBe('/practice/next/signed-token');
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        source: 'practice_reminder',
      },
    });
    expect(component.failureKind()).toBeNull();
  });

  it('should switch accounts without putting the reminder token in the login URL', async () => {
    reminderApi.open.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })));
    fixture = TestBed.createComponent(PracticeNextComponent);
    component = fixture.componentInstance;
    await component.ngOnInit();

    await component.signInWithAnotherAccount();

    expect(authSessionStore.logout).toHaveBeenCalled();
    expect(window.sessionStorage.getItem('wf.auth.post-login-return-url.v1'))
      .toBe('/practice/next/signed-token');
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: {
        source: 'practice_reminder_account_switch',
      },
    });
  });
});
