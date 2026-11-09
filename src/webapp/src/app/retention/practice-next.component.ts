import { CommonModule, isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, Optional, PLATFORM_ID, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Insights } from '../../telemetry/insights.service';
import { AuthSessionStore } from '../auth/services/auth-session.store';
import { UserProgressApiService } from '../user/services/user-progress-api.service';
import { ProgressAttemptResponse } from '../user/models/user-progress.model';
import { NextExerciseRecommendationApiService } from './next-exercise-recommendation-api.service';
import {
  ExerciseEntryAttribution,
  RecommendedExercise,
  buildRecommendationHistoryContext,
} from './post-completion-retention.models';
import { PracticeReminderApiService } from './practice-reminder-api.service';

type PracticeNextFailureKind = 'invalid' | 'expired' | 'wrong_account' | 'unavailable';
const postLoginReturnUrlStorageKey = 'wf.auth.post-login-return-url.v1';

@Component({
  selector: 'app-practice-next',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './practice-next.component.html',
  styleUrls: ['./practice-next.component.scss'],
})
export class PracticeNextComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authSessionStore = inject(AuthSessionStore);
  private readonly reminderApi = inject(PracticeReminderApiService);
  private readonly recommendationApi = inject(NextExerciseRecommendationApiService);
  private readonly progressApi = inject(UserProgressApiService);

  readonly isLoading = signal(true);
  readonly failureKind = signal<PracticeNextFailureKind | null>(null);
  readonly title = signal('Preparing your next exercise');
  readonly message = signal('Checking your progress and finding an exercise you can start now.');

  constructor(@Optional() private readonly insights: Insights | null = null) {}

  async ngOnInit(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    const token = this.route.snapshot.paramMap.get('token')?.trim() ?? '';
    if (!token) {
      this.fail('invalid', 'This reminder link is not valid.');
      return;
    }

    try {
      const openedReminder = await firstValueFrom(this.reminderApi.open(token));
      this.trackEvent('practice_reminder_link_opened', {
        reminder_id: openedReminder.reminderId,
        recommendation_id: openedReminder.recommendationId,
        recommendation_algorithm_version: openedReminder.algorithmVersion,
        source_exercise_id: String(openedReminder.sourceExerciseId),
      });

      const progressItems = await firstValueFrom(this.progressApi.items());
      let attempts: ProgressAttemptResponse[] = [];
      try {
        attempts = await firstValueFrom(this.progressApi.attempts());
      } catch {
        // The recommendation context safely falls back to the source progress item.
      }

      const context = buildRecommendationHistoryContext(
        progressItems,
        attempts,
        openedReminder.sourceExerciseId,
      );
      const response = await firstValueFrom(this.recommendationApi.next({
        ...context,
        topicMode: 'prefer_same',
      }));
      const exercise = response.recommendation;
      if (!exercise) {
        this.trackEvent('practice_reminder_link_resolution_failed', {
          reminder_id: openedReminder.reminderId,
          reason: response.reasonCode,
        });
        this.fail('unavailable', 'We could not find a new exercise available for your plan right now.');
        return;
      }

      const attribution: ExerciseEntryAttribution = {
        targetExerciseId: exercise.id,
        entrySource: 'practice_reminder',
        recommendationId: response.recommendationId,
        recommendationAlgorithmVersion: response.algorithmVersion,
        sourceExerciseId: response.sourceExerciseId,
        reminderId: openedReminder.reminderId,
      };

      this.trackEvent('practice_reminder_link_resolved', {
        reminder_id: openedReminder.reminderId,
        recommendation_id: response.recommendationId,
        recommendation_algorithm_version: response.algorithmVersion,
        source_exercise_id: String(response.sourceExerciseId),
        recommended_exercise_id: String(exercise.id),
        reason_code: response.reasonCode,
      });

      await this.router.navigate(['/english-writing-exercise', exercise.id], {
        replaceUrl: true,
        state: {
          initialProposition: this.toInitialProposition(exercise),
          exerciseAttribution: attribution,
        },
      });
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      if (status === 401) {
        this.storePostLoginReturnUrl(this.router.url);
        this.trackEvent('practice_reminder_link_resolution_failed', {
          reason: 'session_expired',
          status_code: String(status),
        });
        await this.router.navigate(['/auth/login'], {
          queryParams: {
            source: 'practice_reminder',
          },
        });
        return;
      }

      const failureKind: PracticeNextFailureKind = status === 403
        ? 'wrong_account'
        : status === 410
          ? 'expired'
          : status === 400
            ? 'invalid'
            : 'unavailable';
      const message = failureKind === 'wrong_account'
        ? 'This reminder belongs to a different WriteFluency account.'
        : failureKind === 'expired'
          ? 'This reminder link has expired.'
          : failureKind === 'invalid'
            ? 'This reminder link is not valid.'
            : 'We could not prepare your next exercise. Please browse the catalog instead.';

      this.trackEvent('practice_reminder_link_resolution_failed', {
        reason: failureKind,
        status_code: String(status),
      });
      this.fail(failureKind, message);
    }
  }

  async signInWithAnotherAccount(): Promise<void> {
    const returnUrl = this.router.url;
    await this.authSessionStore.logout();
    this.storePostLoginReturnUrl(returnUrl);
    await this.router.navigate(['/auth/login'], {
      queryParams: {
        source: 'practice_reminder_account_switch',
      },
    });
  }

  private fail(kind: PracticeNextFailureKind, message: string): void {
    this.failureKind.set(kind);
    this.title.set(kind === 'wrong_account' ? 'Use the account that received this reminder' : 'Choose another exercise');
    this.message.set(message);
    this.isLoading.set(false);
  }

  private storePostLoginReturnUrl(returnUrl: string): void {
    try {
      window.sessionStorage.setItem(postLoginReturnUrlStorageKey, returnUrl);
    } catch {
      // Continue to login even if session storage is unavailable.
    }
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

  private trackEvent(name: string, properties: Record<string, string>): void {
    this.insights?.trackEvent(name, properties);
  }
}
