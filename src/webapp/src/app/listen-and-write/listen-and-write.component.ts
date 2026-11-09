import { Component, signal, ViewChild, HostListener, effect, OnDestroy, Optional, afterNextRender, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NewsInfoComponent } from './news-info/news-info.component';
import { NewsImageComponent } from './news-image/news-image.component';
import { NewsAudioComponent } from './news-audio/news-audio.component';
import { ExerciseIntroSectionComponent } from './exercise-intro-section/exercise-intro-section.component';
import { ExerciseSectionComponent } from './exercise-section/exercise-section.component';
import { ExerciseResultsSectionComponent } from './exercise-results-section/exercise-results-section.component';
import { ListenFirstTourService } from './services/listen-first-tour.service';
import { ExerciseTourService } from './services/exercise-tour.service';
import { SubmitTourService } from './services/submit-tour.service';
import { NewsHighlightedTextComponent } from './news-highlighted-text/news-highlighted-text.component';
import { MistakePatternReviewComponent } from './mistake-pattern-review/mistake-pattern-review.component';
import { PropositionsService } from '../../api/listen-and-write/api/propositions.service';
import { Proposition } from '../../api/listen-and-write/model/proposition';
import { TextComparisonResult } from 'src/api/listen-and-write';
import { BrowserService } from '../core/services/browser.service';
import { GuestExerciseProgressTransferService } from '../core/services/guest-exercise-progress-transfer.service';
import { ProCtaTelemetryService } from '../core/services/pro-cta-telemetry.service';
import { ExerciseSessionTrackingService } from './services/exercise-session-tracking.service';
import { ExerciseProgressTrackingService, ProgressSyncNotification } from './services/exercise-progress-tracking.service';
import { ExerciseAudioAccessService, type AudioAccessCallbacks } from './services/exercise-audio-access.service';
import { ExerciseAudioControllerService } from './services/exercise-audio-controller.service';
import { ExerciseFeedbackFlowService } from './services/exercise-feedback-flow.service';
import { ExerciseLocalStateStorageService } from './services/exercise-local-state-storage.service';
import { ExerciseSeoService } from './services/exercise-seo.service';
import { ExerciseStateRestoreService } from './services/exercise-state-restore.service';
import { ExerciseSubmissionService, type SubmitAudioState } from './services/exercise-submission.service';
import { GuestExerciseLoginPromptService } from './services/guest-exercise-login-prompt.service';
import { ProReviewPendingRequestService } from './services/pro-review-pending-request.service';
import { ResultsTourService } from './services/results-tour.service';
import { AuthSessionStore } from '../auth/services/auth-session.store';
import { ExerciseEntryAttribution } from '../retention/post-completion-retention.models';
import { PracticeReminderModalComponent } from './next-exercise-panel/next-exercise-panel.component';
import { PostCompletionRetentionFacade } from './services/post-completion-retention.facade';
import { Insights } from '../../telemetry/insights.service';
import * as feedbackModal from '../shared/feedback-modal/feedback-modal.component';
import * as tutorialVideoModal from '../shared/tutorial-video-modal/tutorial-video-modal.component';
import * as tutorialVideoConfig from '../core/config/tutorial-video.config';
import * as constants from './listen-and-write.constants';
import * as models from './listen-and-write.models';

@Component({
  selector: 'app-listen-and-write',
  imports: [
    NewsInfoComponent,
    NewsImageComponent,
    NewsAudioComponent,
    ExerciseIntroSectionComponent,
    ExerciseSectionComponent,
    ExerciseResultsSectionComponent,
    NewsHighlightedTextComponent,
    MistakePatternReviewComponent,
    PracticeReminderModalComponent,
    feedbackModal.FeedbackModalComponent,
    tutorialVideoModal.TutorialVideoModalComponent
  ],
  templateUrl: './listen-and-write.component.html',
  styleUrls: ['./listen-and-write.component.scss'],
  providers: [
    ExerciseAudioAccessService,
    ExerciseAudioControllerService,
    ExerciseFeedbackFlowService,
    ExerciseSeoService,
    ExerciseStateRestoreService,
    ExerciseSubmissionService,
    GuestExerciseLoginPromptService,
    PostCompletionRetentionFacade,
  ],
})
export class ListenAndWriteComponent implements OnDestroy {
  private readonly exerciseAudioAccess = inject(ExerciseAudioAccessService);
  private readonly exerciseAudioController = inject(ExerciseAudioControllerService);
  private readonly exerciseFeedbackFlow = inject(ExerciseFeedbackFlowService);
  private readonly exerciseLocalStateStorage = inject(ExerciseLocalStateStorageService);
  private readonly exerciseSeo = inject(ExerciseSeoService);
  private readonly exerciseStateRestore = inject(ExerciseStateRestoreService);
  private readonly exerciseSubmission = inject(ExerciseSubmissionService);
  private readonly guestProgressTransfer = inject(GuestExerciseProgressTransferService);
  private readonly guestExerciseLoginPrompt = inject(GuestExerciseLoginPromptService);
  private readonly proReviewPendingRequest = inject(ProReviewPendingRequestService);
  private readonly resultsTourService = inject(ResultsTourService);
  readonly postCompletionRetention = inject(PostCompletionRetentionFacade);

  @ViewChild(ExerciseSectionComponent) exerciseSectionComponent!: ExerciseSectionComponent;

  private newsAudioComponentRef: NewsAudioComponent | null = null;
  private hasCompletedInitialBrowserRender = false;

  @ViewChild(NewsAudioComponent)
  set newsAudioComponent(component: NewsAudioComponent | undefined) {
    this.newsAudioComponentRef = component ?? null;
    this.exerciseAudioController.applyPendingPausedTimeIfNeeded(this.newsAudioComponentRef);
  }

  get newsAudioComponent(): NewsAudioComponent {
    return this.newsAudioComponentRef as NewsAudioComponent;
  }

  exerciseState = signal<models.ExerciseState>('intro');

  stateAnimOn = signal(false);
  stateAnimEnabled = signal(false);

  proposition = signal<Proposition | null>(null);
  exerciseAudioUrl = this.exerciseAudioAccess.audioUrl;
  beginExerciseLabel = signal('Begin Exercise');

  result = signal<TextComparisonResult | null>(null);
  activeMistakePatternComparisonIndex = signal<number | null>(null);
  pinnedMistakePatternComparisonIndex = signal<number | null>(null);
  highlightedMistakePatternComparisonIndex = computed(() =>
    this.pinnedMistakePatternComparisonIndex()
    ?? this.activeMistakePatternComparisonIndex());
  shouldShowMistakePatternReview = computed(() => {
    const result = this.result();
    if (!result) {
      return false;
    }

    const mistakePatternStatus = result.mistakePatternStatus ?? 'not_applicable';

    if (mistakePatternStatus === 'generated'
        || mistakePatternStatus === 'skipped_usage_limit'
        || mistakePatternStatus === 'login_required_to_unlock_review'
        || mistakePatternStatus === 'upgrade_required_to_unlock_review') {
      return true;
    }

    if (mistakePatternStatus === 'not_applicable'
        && (result.comparisons ?? []).length === 0
        && (result.accuracyPercentage ?? 0) >= 0.999) {
      return true;
    }

    if (mistakePatternStatus === 'not_applicable'
        && !result.userText?.trim()) {
      return true;
    }

    return (result.comparisons ?? []).some(comparison => {
      const hasTag = (comparison.mistakePatternTags ?? [])
        .some(tag => Boolean(tag?.trim()));
      return hasTag && Boolean(comparison.mistakePatternPhrase?.trim());
    });
  });

  isSubmitting = this.exerciseSubmission.isSubmitting;
  isBeginningExercise = this.exerciseAudioAccess.isBeginningExercise;
  isResolvingAudioAccess = this.exerciseAudioAccess.isResolving;
  shouldShowAudioPanel = computed(() =>
    Boolean(this.exerciseAudioUrl())
    || this.isResolvingAudioAccess()
    || (this.exerciseState() === 'intro' && Boolean(this.proposition())));
  isRestoringExercise = this.exerciseStateRestore.isRestoring;
  isGuestLoginModalOpen = this.guestExerciseLoginPrompt.isOpen;
  isProUpgradeModalOpen = signal<boolean>(false);
  catalogAccessDenialStatus = signal<string | null>(null);

  initialText = signal<string | null>(null);
  
  initialAutoPause = signal<number | null>(null);

  userText = signal<string>('');

  isFeedbackModalOpen = this.exerciseFeedbackFlow.isModalOpen;
  isPracticeReminderModalOpen = this.exerciseFeedbackFlow.isReminderModalOpen;
  isPostCompletionModalOpen = computed(() =>
    this.isPracticeReminderModalOpen() || this.isFeedbackModalOpen());
  isTutorialVideoModalOpen = signal<boolean>(false);

  exerciseId: number | null = null;
  readonly tutorialVideoEmbedUrl = tutorialVideoConfig.tutorialVideoConfig.embedUrl;
  readonly tutorialVideoWatchUrl = tutorialVideoConfig.tutorialVideoConfig.watchUrl;
  readonly tutorialVideoTitle = tutorialVideoConfig.tutorialVideoConfig.title;

  private hasTrackedResultsLoginCtaView = false;
  private exerciseStartedAtMs: number | null = null;
  private shouldResetCompletedStateOnNextStart = false;
  private hasLoggedTutorialSuppressedException = false;
  private readonly tutorialBackfillRequestedUsers = new Set<string>();
  private tutorialVideoSource: tutorialVideoConfig.TutorialVideoSource | null = null;
  private hasHydrated = false;
  private pendingProReviewRestoreInFlight = false;
  private hasTrackedPostCompletionExitModalOpen = false;
  constructor(
    private listenFirstTourService: ListenFirstTourService,
    private exerciseTourService: ExerciseTourService,
    private submitTour: SubmitTourService,
    private route: ActivatedRoute,
    private router: Router,
    private propositionsService: PropositionsService,
    private browserService: BrowserService,
    private proCtaTelemetry: ProCtaTelemetryService,
    private exerciseSessionTracking: ExerciseSessionTrackingService,
    private exerciseProgressTracking: ExerciseProgressTrackingService,
    private authSessionStore: AuthSessionStore,
    @Optional() private readonly insights: Insights | null = null,
  ) {
    let lastState: models.ExerciseState | null = null;
    // Get the exercise ID from route parameters
    this.route.params.pipe(
      takeUntilDestroyed()
    ).subscribe(params => {
      const id = params['id'];
      if (id) {
        const parsedId = Number(id);
        if (!Number.isFinite(parsedId)) {
          return;
        }

        this.exerciseSessionTracking.endSession('route_changed');
        this.exerciseId = parsedId;
        this.postCompletionRetention.activateRoute(parsedId);
        this.exerciseFeedbackFlow.resetPostCompletionFlow();
        this.guestExerciseLoginPrompt.reset();
        this.catalogAccessDenialStatus.set(null);
        const attribution = this.getExerciseAttributionFromState(parsedId);
        this.exerciseSessionTracking.startSession({
          exerciseId: this.exerciseId,
          source: attribution?.entrySource ?? 'route_navigation',
          attribution,
        });
        this.hasTrackedResultsLoginCtaView = false;
        this.hasTrackedPostCompletionExitModalOpen = false;
        this.exerciseStartedAtMs = null;
        this.shouldResetCompletedStateOnNextStart = false;
        this.exerciseState.set('intro');
        this.stateAnimOn.set(false);
        this.isSubmitting.set(false);
        this.isRestoringExercise.set(false);
        this.initialText.set(null);
        this.initialAutoPause.set(null);
        this.userText.set('');
        this.activeMistakePatternComparisonIndex.set(null);
        this.pinnedMistakePatternComparisonIndex.set(null);
        this.exerciseAudioController.reset();
        this.exerciseAudioAccess.reset();
        this.exerciseStateRestore.resetForExercise(this.exerciseId);
        this.result.set(null);
        if(this.browserService.isBrowserEnvironment()) {
          const initialProposition = this.getInitialPropositionFromState();
          if (initialProposition && initialProposition.id === this.exerciseId) {
            this.proposition.set(initialProposition);
          } else {
            this.proposition.set(null);
          }
        }
        this.loadProposition(this.exerciseId);
        if (!this.browserService.isBrowserEnvironment() || this.hasCompletedInitialBrowserRender) {
          void this.restoreExerciseState();
        }
      }
    });

    // Animate state changes
    effect(() => {
      const state = this.exerciseState();
      const animEnabled = this.stateAnimEnabled();
      if (lastState === null) {
        lastState = state;
        return;
      }
      if (!animEnabled) {
        lastState = state;
        return;
      }
      if (state === lastState) return;
      lastState = state;
      this.stateAnimOn.set(false);
      queueMicrotask(() => this.stateAnimOn.set(true));
    });

    afterNextRender(() => {
      this.hasCompletedInitialBrowserRender = true;
      this.hasHydrated = true;
      this.tryResolveAudioAccessAfterHydration();
      this.exerciseAudioController.applyPendingPausedTimeIfNeeded(this.newsAudioComponentRef);
      queueMicrotask(() => this.stateAnimEnabled.set(true));
      void this.restoreExerciseState();
    });

    effect(() => {
      const isAuthenticated = this.authSessionStore.isAuthenticated();
      const hasReliableSessionState = this.authSessionStore.hasReliableSessionState();
      if (isAuthenticated && hasReliableSessionState) {
        queueMicrotask(() => {
          this.postCompletionRetention.onReliableAuthenticatedSessionAvailable();
          this.tryRestorePendingProReviewRequest();
          this.syncPostCompletionEngagement();
        });
      }
    });

    effect(() => {
      if (this.isPracticeReminderModalOpen() && this.postCompletionRetention.recommendation()) {
        this.postCompletionRetention.recordExitModalShown();
      }
    });
  }

  private getInitialPropositionFromState(): Proposition | null {
    const state = this.router.currentNavigation()?.extras?.state ?? history.state;
    const initialProposition = state?.initialProposition;
    if (!initialProposition || typeof initialProposition !== 'object') {
      return null;
    }
    const proposition = initialProposition as Proposition;
    proposition.publishedOn = initialProposition.date;
    proposition.newsUrl = initialProposition.newsUrl;
    return proposition;
  }

  private getExerciseAttributionFromState(exerciseId: number): ExerciseEntryAttribution | null {
    if (!this.browserService.isBrowserEnvironment()) {
      return null;
    }

    const state = this.router.currentNavigation()?.extras?.state ?? history.state;
    const candidate = state?.exerciseAttribution as Partial<ExerciseEntryAttribution> | undefined;
    if (!candidate
        || candidate.targetExerciseId !== exerciseId
        || (candidate.entrySource !== 'post_completion_recommendation'
          && candidate.entrySource !== 'practice_reminder')
        || typeof candidate.recommendationId !== 'string'
        || !candidate.recommendationId
        || typeof candidate.recommendationAlgorithmVersion !== 'string'
        || !candidate.recommendationAlgorithmVersion
        || typeof candidate.sourceExerciseId !== 'number'
        || !Number.isInteger(candidate.sourceExerciseId)
        || candidate.sourceExerciseId <= 0) {
      return null;
    }

    return {
      targetExerciseId: exerciseId,
      entrySource: candidate.entrySource,
      recommendationId: candidate.recommendationId,
      recommendationAlgorithmVersion: candidate.recommendationAlgorithmVersion,
      sourceExerciseId: candidate.sourceExerciseId,
      ...(typeof candidate.reminderId === 'string' && candidate.reminderId
        ? { reminderId: candidate.reminderId }
        : {}),
    };
  }

  private getExerciseStateKey(exerciseId: number | null = this.exerciseId): string | null {
    return this.exerciseLocalStateStorage.getCurrentSnapshotKey(exerciseId);
  }

  private getStateKey(exerciseId: number | null = this.exerciseId): string | null {
    return this.exerciseLocalStateStorage.getCurrentStateKey(exerciseId);
  }

  loadProposition(id: number): void {
    this.propositionsService.apiPropositionIdGet(id).subscribe({
      next: (data) => {
        if (this.exerciseId !== id) {
          return;
        }

        this.proposition.set(data);
        this.exerciseSessionTracking.updateSessionContext({
          exerciseId: id
        });
        this.exerciseSessionTracking.trackEvent('exercise_content_loaded', {
          title: data.title,
          subject: data.subjectId ?? '',
          complexity: data.complexityId ?? ''
        }, {
          audio_duration_seconds: data.audioDurationSeconds ?? 0
        });
        this.exerciseSeo.applyExerciseSeo(id, data);
        this.syncCompletedResultAfterRestoreIfNeeded(data);
        this.tryResolveAudioAccessAfterHydration();
        this.tryRestorePendingProReviewRequest();
        this.syncPostCompletionEngagement();
      },
      error: (error) => {
        if (this.exerciseId !== id) {
          return;
        }
        
        console.error('Error loading proposition:', error);
        // notify the user and back to the home page
        alert('Error loading exercise. Returning to home page.');
        this.browserService.navigateTo('/');
      }
    });
  }

  async restoreExerciseState(): Promise<void> {
    await this.exerciseStateRestore.restore({
      exerciseId: this.exerciseId,
      applySnapshot: (snapshot) => this.applyRestoredExerciseSnapshot(snapshot),
      resetPendingPausedTime: () => this.exerciseAudioController.resetPendingPausedTime(),
    });

    this.syncCompletedResultAfterRestoreIfNeeded(this.proposition());
    this.syncPostCompletionEngagement();
  }

  private applyRestoredExerciseSnapshot(snapshot: models.RestoredExerciseSnapshot): void {
    if (snapshot.state) {
      this.exerciseState.set(snapshot.state);
      if (snapshot.state === 'exercise' && this.exerciseStartedAtMs === null) {
        this.exerciseStartedAtMs = Date.now();
      }
    }

    this.initialText.set(snapshot.userText);
    this.initialAutoPause.set(snapshot.autoPauseSeconds ?? 2);
    this.setPendingPausedTime(snapshot.pausedTimeSeconds);
    this.result.set(snapshot.result);
  }

  private syncCompletedResultAfterRestoreIfNeeded(proposition: Proposition | null): void {
    this.exerciseStateRestore.syncCompletedResultAfterRestoreIfNeeded({
      proposition,
      exerciseState: this.exerciseState(),
      result: this.result(),
    });
  }

  private setPendingPausedTime(pausedTimeSeconds: number | null): void {
    this.exerciseAudioController.setPendingPausedTime(pausedTimeSeconds, this.newsAudioComponentRef);
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent) {
    this.exerciseAudioController.handleKeyboardEvent(event, this.getAudioControlContext());
  }

  getBeginExerciseLoadingTooltip(): string {
    return this.isResolvingAudioAccess()
      ? 'Loading audio...'
      : 'Starting exercise...';
  }

  playAudioWithAutoPause() {
    this.exerciseAudioController.playAudioWithAutoPause(this.getAudioControlContext());
  }

  pauseAudioWithTimerClear() {
    this.exerciseAudioController.pauseAudioWithTimerClear(this.newsAudioComponentRef);
  }

  clearAutoPauseTimer() {
    this.exerciseAudioController.clearAutoPauseTimer();
  }

  beginExercise() {
    const audioCompletedBeforeBegin = this.hasCompletedAudioPlayback();

    const beginContext = this.guestExerciseLoginPrompt.prepareBeginExercise({
      isFirstTimeUser: this.isFirstTime(),
      audioCompletedBeforeBegin,
    });

    this.startExerciseFromContext(beginContext);
  }

  onGuestLoginModalSignIn(): void {
    this.onSaveExerciseState();
    this.guestProgressTransfer.requestActiveExercise(this.exerciseId);
    this.guestExerciseLoginPrompt.signIn(this.getPostLoginReturnUrl());
  }

  onGuestLoginModalContinueAsGuest(): void {
    this.guestExerciseLoginPrompt.continueAsGuest();
  }

  onGuestLoginModalBackdropClick(): void {
    this.guestExerciseLoginPrompt.dismissBackdrop();
  }

  private startExerciseFromContext(context: models.BeginExerciseContext): void {
    if (!this.exerciseId) {
      return;
    }

    if (this.exerciseAudioAccess.canStartWithResolvedAudio()) {
      this.startWritingExercise(context);
      return;
    }

    this.resolveExerciseAudioAccess({
      context,
      startWritingWhenGranted: true,
    });
  }

  private tryResolveAudioAccessAfterHydration(): void {
    const proposition = this.proposition();

    if (!proposition || proposition.requiresPro == null) {
      return;
    }

    this.exerciseAudioAccess.tryResolveAfterHydration({
      exerciseId: this.exerciseId,
      hasHydrated: this.hasHydrated,
      isBrowserEnvironment: this.browserService.isBrowserEnvironment(),
      hasProposition: true,
      isPro: this.authSessionStore.isPro(),
      requiresPro: proposition.requiresPro === true,
      exerciseState: this.exerciseState(),
      callbacks: this.buildAudioAccessCallbacks(),
    });
  }

  private resolveExerciseAudioAccess(options: {
    startWritingWhenGranted: boolean;
    context?: models.BeginExerciseContext;
  }): void {
    if (!this.exerciseId) {
      return;
    }

    this.exerciseAudioAccess.resolve({
      exerciseId: this.exerciseId,
      startWritingWhenGranted: options.startWritingWhenGranted,
      context: options.context,
      callbacks: this.buildAudioAccessCallbacks(),
    });
  }

  private buildAudioAccessCallbacks(): AudioAccessCallbacks {
    return {
      onMetadata: (metadata: Proposition) => this.proposition.set(metadata),
      onProRequired: (accessStatus?: string) => {
        this.exerciseAudioController.clearAutoPauseTimer();
        if (this.exerciseState() !== 'intro') {
          this.setNewState('intro');
        }
        this.openProUpgradeModal(accessStatus);
      },
      onGranted: (context?: models.BeginExerciseContext) => {
        this.catalogAccessDenialStatus.set(null);
        if (context) {
          this.startWritingExercise(context);
        }
      },
      onMissingAudio: (startWritingWhenGranted: boolean) => {
        if (startWritingWhenGranted) {
          alert('Error starting exercise. Please try again.');
        }
      },
      onError: (_error: unknown, startWritingWhenGranted: boolean) => {
        if (startWritingWhenGranted) {
          alert('Error starting exercise. Please try again.');
        }
      },
    };
  }

  private startWritingExercise(context: models.BeginExerciseContext): void {
    if (!this.exerciseAudioUrl()) {
      this.resolveExerciseAudioAccess({
        context,
        startWritingWhenGranted: true,
      });
      return;
    }

    if (context.audioCompletedBeforeBegin) {
      this.completeExerciseStart(context, 'audio_already_completed');
      return;
    }

    if (context.isFirstTimeUser) {
      this.exerciseAudioController.pauseAudioWithTimerClear(this.newsAudioComponentRef);
      this.exerciseSessionTracking.trackEvent('listen_first_prompt_shown', {}, {
        guest_begin_attempt_count: context.guestBeginAttemptCount ?? 0,
      });
      this.listenFirstTourService.prompt(
        '#newsAudio',
        () => {
          this.exerciseAudioController.playAudioFromListenFirstPrompt(this.newsAudioComponentRef);
        },
        () => this.completeExerciseStart(context, 'skip_listen_first_prompt'),
      );
      return;
    }

    this.completeExerciseStart(context, 'direct_start');
  }

  private completeExerciseStart(
    context: models.BeginExerciseContext,
    startMode: 'audio_already_completed' | 'skip_listen_first_prompt' | 'direct_start',
  ): void {
    const guestPrompt = this.guestExerciseLoginPrompt.evaluateAfterExerciseStarted(context);
    const startedContext = guestPrompt.context;

    this.exerciseSessionTracking.trackEvent('exercise_started', {
      start_mode: startMode,
      guest_login_modal_shown_after_start: guestPrompt.decision.shouldShow,
      audio_url_expires_at_utc: this.exerciseAudioAccess.getAudioExpiresAtUtc() ?? '',
    }, {
      guest_begin_attempt_count: startedContext.guestBeginAttemptCount ?? 0,
    });
    this.trackExerciseStart();
    this.setNewState('exercise');
    this.exerciseAudioController.pauseAndResetAudio(this.newsAudioComponentRef);
    this.browserService.scrollToTop();

    if (guestPrompt.decision.shouldShow) {
      this.guestExerciseLoginPrompt.open(startedContext);
    }
  }

  openProUpgradeModal(accessStatus: string = constants.proRequiredAccess): void {
    this.catalogAccessDenialStatus.set(accessStatus);
    this.isProUpgradeModalOpen.set(true);
    this.proCtaTelemetry.trackShown({
      ctaId: this.getCatalogAccessPrimaryCtaId(accessStatus),
      location: 'listen_write_access_modal',
      label: this.getCatalogAccessPrimaryCtaLabelForStatus(accessStatus),
      destination: accessStatus === constants.catalogLoginRequiredAccess ? '/auth/login' : '/plans',
      source: this.getCatalogAccessSourceForStatus(accessStatus),
      accessStatus,
      exerciseId: this.exerciseId,
      returnUrl: this.getPostLoginReturnUrl(),
    });
  }

  closeProUpgradeModal(): void {
    this.isProUpgradeModalOpen.set(false);
  }

  dismissProUpgradeModal(): void {
    if (this.isCatalogAccessBlockingModal()) {
      return;
    }

    this.closeProUpgradeModal();
  }

  isCatalogAccessBlockingModal(): boolean {
    const accessStatus = this.catalogAccessDenialStatus();
    return accessStatus === constants.catalogLoginRequiredAccess
      || accessStatus === constants.catalogUpgradeRequiredAccess;
  }

  async viewAvailablePlans(): Promise<void> {
    const accessStatus = this.catalogAccessDenialStatus();
    this.proCtaTelemetry.trackClicked({
      ctaId: this.getCatalogAccessPrimaryCtaId(accessStatus),
      location: 'listen_write_access_modal',
      label: this.getCatalogAccessPrimaryCtaLabelForStatus(accessStatus),
      destination: '/plans',
      source: this.getCatalogAccessSourceForStatus(accessStatus),
      accessStatus,
      exerciseId: this.exerciseId,
      returnUrl: this.getPostLoginReturnUrl(),
    });
    this.closeProUpgradeModal();
    await this.router.navigate(['/plans'], {
      queryParams: {
        source: 'catalog_access_upgrade_cta',
        returnUrl: this.getPostLoginReturnUrl(),
      },
    });
  }

  async onCatalogAccessLoginToUnlock(): Promise<void> {
    const accessStatus = this.catalogAccessDenialStatus();
    this.proCtaTelemetry.trackClicked({
      ctaId: this.getCatalogAccessPrimaryCtaId(accessStatus),
      location: 'listen_write_access_modal',
      label: this.getCatalogAccessPrimaryCtaLabelForStatus(accessStatus),
      destination: '/auth/login',
      source: 'catalog_access_login_cta',
      accessStatus,
      exerciseId: this.exerciseId,
      returnUrl: this.getPostLoginReturnUrl(),
    });
    this.closeProUpgradeModal();
    await this.router.navigate(['/auth/login'], {
      queryParams: {
        returnUrl: this.getPostLoginReturnUrl(),
        source: 'catalog_access_login_cta',
      }
    });
  }

  async onCatalogAccessPrimaryCta(): Promise<void> {
    if (this.catalogAccessDenialStatus() === constants.catalogLoginRequiredAccess) {
      await this.onCatalogAccessLoginToUnlock();
      return;
    }

    await this.viewAvailablePlans();
  }

  async keepPracticingFreeExercises(): Promise<void> {
    const accessStatus = this.catalogAccessDenialStatus();
    this.proCtaTelemetry.trackClicked({
      ctaId: 'catalog_access_keep_practicing_free',
      location: 'listen_write_access_modal',
      label: 'Keep practicing free exercises',
      destination: '/exercises',
      source: 'pro_exercise_begin',
      accessStatus,
      exerciseId: this.exerciseId,
    });
    this.closeProUpgradeModal();
    await this.router.navigate(['/exercises'], {
      queryParams: {
        source: 'pro_exercise_begin',
      },
    });
  }

  getCatalogAccessModalBadge(): string {
    return this.catalogAccessDenialStatus() === constants.catalogLoginRequiredAccess
      ? 'Log in'
      : 'Pro';
  }

  getCatalogAccessModalTitle(): string {
    return this.catalogAccessDenialStatus() === constants.catalogLoginRequiredAccess
      ? 'Log in to unlock this exercise'
      : 'This exercise is available on Pro';
  }

  getCatalogAccessModalDescription(): string {
    return this.catalogAccessDenialStatus() === constants.catalogLoginRequiredAccess
      ? 'Sign in to use your free full-catalog exercise and keep practicing from this page.'
      : 'Free includes the latest 18 exercises. Pro unlocks the full catalog, including this one, plus AI correction.';
  }

  getCatalogAccessPrimaryCtaLabel(): string {
    return this.getCatalogAccessPrimaryCtaLabelForStatus(this.catalogAccessDenialStatus());
  }

  private getCatalogAccessPrimaryCtaLabelForStatus(accessStatus: string | null): string {
    return accessStatus === constants.catalogLoginRequiredAccess
      ? 'Log in to unlock'
      : 'See available plans';
  }

  private getCatalogAccessPrimaryCtaId(accessStatus: string | null): string {
    if (accessStatus === constants.catalogLoginRequiredAccess) {
      return 'catalog_access_login_to_unlock';
    }

    if (accessStatus === constants.catalogUpgradeRequiredAccess) {
      return 'catalog_access_see_available_plans';
    }

    return 'pro_required_see_available_plans';
  }

  private getCatalogAccessSourceForStatus(accessStatus: string | null): string {
    return accessStatus === constants.catalogLoginRequiredAccess
      ? 'catalog_access_login_cta'
      : 'catalog_access_upgrade_cta';
  }

  private trackExerciseStart(): void {
    this.postCompletionRetention.recordExerciseStart(this.exerciseId);
    if (this.shouldResetCompletedStateOnNextStart) {
      this.shouldResetCompletedStateOnNextStart = false;
      this.exerciseProgressTracking.trackStart(this.proposition(), { resetCompletedState: true });
      return;
    }

    this.exerciseProgressTracking.trackStart(this.proposition());
  }

  onAudioPlayClicked() {
    this.exerciseAudioController.onAudioPlayClicked(this.getAudioControlContext());
  }

  cancelTour() {
    this.listenFirstTourService.cancelTour();
  }

  startExerciseTour() {
    this.exerciseTourService.startTour();
  }

  applyAutoPause() {
    this.exerciseAudioController.applyAutoPause(this.getAudioControlContext());
  }

  onExerciseSubmit() {
    const submitWarning = this.getSubmitWarningMessage();
    this.exerciseSubmission.trackSubmitClicked(Boolean(submitWarning));

    if (submitWarning) {
      queueMicrotask(() => {
        this.submitTour.startRecommendationTour(submitWarning, () => this.submitExercise());
      });
      return;
    }

    this.submitExercise();
  }

  private submitExercise() {
    const proposition = this.proposition();
    const submittedUserText = this.exerciseSectionComponent.text();
    this.exerciseAudioController.pauseAndResetAudio(this.newsAudioComponentRef);

    this.exerciseSubmission.submit({
      proposition,
      exerciseId: this.exerciseId,
      submittedUserText,
      exerciseTimeUsedMs: this.getExerciseTimeUsedMs(),
      onSuccess: (result, finalSubmittedUserText) => this.applySubmitSuccess(
        proposition,
        result,
        finalSubmittedUserText,
      ),
      onProRequired: () => this.openProUpgradeModal(),
      onFailure: (message?: string) => alert(
        message ?? 'Error processing your exercise. Please try again.'),
    });
  }

  private applySubmitSuccess(
    proposition: Proposition | null,
    result: TextComparisonResult,
    submittedUserText: string,
  ): void {
    if (!proposition) {
      return;
    }

    this.userText.set(submittedUserText);
    this.result.set(result);
    this.trackProReviewCtaShownIfNeeded(result);
    this.activeMistakePatternComparisonIndex.set(null);
    this.pinnedMistakePatternComparisonIndex.set(null);
    this.exerciseProgressTracking.trackComplete(proposition, result);
    this.onSaveExerciseState();
    this.setNewState('results');
    this.exerciseFeedbackFlow.resetPostCompletionFlow();
    this.hasTrackedPostCompletionExitModalOpen = false;
    this.browserService.scrollToTop();
    this.scheduleAnonymousSampleResultsTour(result);
    this.postCompletionRetention.loadAfterCompletion(
      this.exerciseId,
      result.accuracyPercentage,
    );
  }

  private syncPostCompletionEngagement(): void {
    this.postCompletionRetention.sync({
      exerciseId: this.exerciseId,
      accuracyPercentage: this.result()?.accuracyPercentage,
      hasProposition: Boolean(this.proposition()),
      isResults: this.exerciseState() === 'results',
    });
  }

  onStartRecommendedExercise(): void {
    const navigation = this.postCompletionRetention.acceptRecommendedNavigation();
    if (!navigation) {
      return;
    }

    this.exerciseSessionTracking.endSession('navigate_to_recommended_exercise');
    void this.router.navigate(['/english-writing-exercise', navigation.exerciseId], {
      state: {
        initialProposition: navigation.initialProposition,
        exerciseAttribution: navigation.attribution,
      },
    });
  }

  async onSchedulePracticeReminder(dueAtUtc: string): Promise<void> {
    const scheduled = await this.postCompletionRetention.scheduleReminder(dueAtUtc);
    if (scheduled) {
      this.exerciseFeedbackFlow.continueAfterReminder();
    }
  }

  onPracticeNowInstead(): void {
    this.exerciseSessionTracking.trackEvent('post_completion_exit_modal_practice_now');
    this.exerciseFeedbackFlow.cancelPendingLeaveAndStay();
    this.onStartRecommendedExercise();
  }

  onLeaveWithoutReminder(): void {
    this.exerciseSessionTracking.trackEvent('post_completion_exit_modal_left_without_reminder');
    this.exerciseFeedbackFlow.continueAfterReminder();
  }

  private scheduleAnonymousSampleResultsTour(result: TextComparisonResult): void {
    if (!this.browserService.isBrowserEnvironment()) {
      return;
    }

    queueMicrotask(() => {
      window.setTimeout(() => {
        this.resultsTourService.maybeStartAnonymousSampleTour(
          result,
          this.authSessionStore.isAuthenticated(),
          this.isMobileLayout());
      }, 0);
    });
  }

  private trackProReviewCtaShownIfNeeded(result: TextComparisonResult): void {
    const status = result.mistakePatternStatus;
    const ctaType = status === 'login_required_to_unlock_review'
      ? 'login_to_unlock'
      : status === 'upgrade_required_to_unlock_review'
        ? 'upgrade_to_pro'
        : status === 'skipped_usage_limit'
          ? 'usage_limit'
          : null;
    if (!ctaType) {
      return;
    }

    this.exerciseSessionTracking.trackEvent('pro_review_cta_shown', {
      cta_type: ctaType,
      exercise_id: String(this.exerciseId ?? ''),
      review_status: status ?? '',
    }, {
      comparison_count: result.comparisons?.length ?? 0,
    });
    this.proCtaTelemetry.trackShown({
      ctaId: ctaType === 'login_to_unlock'
        ? 'pro_review_login_to_unlock'
        : ctaType === 'upgrade_to_pro'
          ? 'pro_review_upgrade_to_pro'
          : 'pro_review_usage_limit',
      location: 'listen_write_results_pro_review',
      label: ctaType === 'login_to_unlock'
        ? 'Log in to unlock'
        : ctaType === 'upgrade_to_pro'
          ? 'Upgrade to Pro'
          : 'AI review limit reached',
      destination: ctaType === 'login_to_unlock'
        ? '/auth/login'
        : ctaType === 'upgrade_to_pro'
          ? '/plans'
          : '',
      source: `pro_review_${ctaType}`,
      reviewStatus: status,
      exerciseId: this.exerciseId,
      returnUrl: this.getPostLoginReturnUrl(),
      measurements: {
        comparison_count: result.comparisons?.length ?? 0,
      },
    });
  }

  private tryRestorePendingProReviewRequest(): void {
    if (this.pendingProReviewRestoreInFlight
        || !this.exerciseId
        || !this.proposition()
        || !this.authSessionStore.hasReliableSessionState()
        || !this.authSessionStore.isAuthenticated()) {
      return;
    }

    const pendingRequest = this.proReviewPendingRequest.peek();
    if (!pendingRequest || pendingRequest.exerciseId !== this.exerciseId) {
      return;
    }

    const isExpired = this.proReviewPendingRequest.isExpired(pendingRequest);
    this.exerciseSessionTracking.trackEvent('pro_review_pending_restore_attempted', {
      exercise_id: String(this.exerciseId),
      source: pendingRequest.source,
      is_expired: String(isExpired),
      has_draft_user_text: String(Boolean(pendingRequest.draftUserText.trim())),
    });

    if (isExpired || !pendingRequest.draftUserText.trim()) {
      this.proReviewPendingRequest.clear();
      this.exerciseSessionTracking.trackEvent('pro_review_pending_restore_expired', {
        exercise_id: String(this.exerciseId),
        source: pendingRequest.source,
      });
      return;
    }

    const consumedRequest = this.proReviewPendingRequest.consumeForExercise(this.exerciseId);
    if (!consumedRequest) {
      return;
    }

    this.pendingProReviewRestoreInFlight = true;
    this.userText.set(consumedRequest.draftUserText);
    this.exerciseSubmission.submit({
      proposition: this.proposition(),
      exerciseId: this.exerciseId,
      submittedUserText: consumedRequest.draftUserText,
      exerciseTimeUsedMs: null,
      onSuccess: (result, finalSubmittedUserText) => {
        this.pendingProReviewRestoreInFlight = false;
        this.exerciseSessionTracking.trackEvent('pro_review_pending_restore_completed', {
          exercise_id: String(this.exerciseId ?? ''),
          review_status: result.mistakePatternStatus ?? '',
        });
        this.applySubmitSuccess(
          this.proposition(),
          result,
          finalSubmittedUserText);
      },
      onProRequired: () => {
        this.pendingProReviewRestoreInFlight = false;
        this.openProUpgradeModal();
      },
      onFailure: () => {
        this.pendingProReviewRestoreInFlight = false;
        alert('Unable to unlock your Pro review. Please try again.');
      },
    });
  }

  private getSubmitWarningMessage(): string | null {
    return this.exerciseSubmission.getSubmitWarningMessage(
      this.getSubmitAudioState(),
      this.proposition()?.originalWordCount,
      this.exerciseSectionComponent?.wordCount ?? 0,
    );
  }

  private hasCompletedAudioPlayback(): boolean {
    return this.exerciseSubmission.hasCompletedAudioPlayback(this.getSubmitAudioState());
  }

  private getSubmitAudioState(): SubmitAudioState {
    const audio = this.newsAudioComponent?.audioRef?.nativeElement;

    return {
      audioEnded: this.newsAudioComponent?.audioEnded ?? false,
      currentTime: audio?.currentTime ?? null,
      duration: audio?.duration ?? null,
    };
  }

  private getExerciseTimeUsedMs(): number | null {
    if (this.exerciseStartedAtMs === null) {
      return null;
    }

    return Math.max(0, Date.now() - this.exerciseStartedAtMs);
  }

  ngOnDestroy(): void {
    this.postCompletionRetention.destroy();
    this.exerciseFeedbackFlow.destroy();
    this.exerciseSessionTracking.endSession('component_destroyed');
    this.exerciseAudioController.reset();
  }

  canDeactivateFromRoute(): boolean | Promise<boolean> {
    const result = this.exerciseFeedbackFlow.canDeactivateFromRoute(
      this.exerciseState(),
      { offerPracticeReminder: this.postCompletionRetention.shouldOfferPracticeReminder() },
    );
    this.trackPostCompletionModalShownIfNeeded();
    return result;
  }

  onTryAgain() {
    this.exerciseSessionTracking.trackEvent('exercise_post_submit_click', {
      action: 'try_again'
    });
    this.resetExerciseForTryAgain();
  }

  onFindAnotherExercise() {
    this.exerciseSessionTracking.trackEvent('exercise_post_submit_click', {
      action: 'find_another_exercise'
    });
    this.attemptLeaveResults(() => this.navigateToExercises());
  }

  shouldShowResultsLoginCta(): boolean {
    return this.exerciseState() === 'results'
      && !this.authSessionStore.isAuthenticated();
  }

  onSignInToSaveProgress(): void {
    const returnUrl = this.getPostLoginReturnUrl();
    this.guestProgressTransfer.request(this.exerciseId);
    this.exerciseSessionTracking.trackEvent('results_login_cta_clicked', {
      return_url: returnUrl,
      exercise_id: String(this.exerciseId ?? ''),
      source: 'results_inline_cta',
    });

    void this.router.navigate(['/auth/login'], {
      queryParams: {
        returnUrl,
        source: 'results_save_cta',
      }
    });
  }

  onProReviewLoginToUnlock(): void {
    if (!this.exerciseId) {
      return;
    }

    const returnUrl = this.getPostLoginReturnUrl();
    this.proReviewPendingRequest.save(
      this.exerciseId,
      this.userText(),
      returnUrl);
    this.exerciseSessionTracking.trackEvent('pro_review_cta_clicked', {
      cta_type: 'login_to_unlock',
      exercise_id: String(this.exerciseId),
      review_status: this.result()?.mistakePatternStatus ?? '',
      return_url_present: 'true',
    });
    this.proCtaTelemetry.trackClicked({
      ctaId: 'pro_review_login_to_unlock',
      location: 'listen_write_results_pro_review',
      label: 'Log in to unlock',
      destination: '/auth/login',
      source: 'pro_review_login_cta',
      reviewStatus: this.result()?.mistakePatternStatus ?? '',
      exerciseId: this.exerciseId,
      returnUrl,
    });

    void this.router.navigate(['/auth/login'], {
      queryParams: {
        returnUrl,
        source: 'pro_review_login_cta',
      }
    });
  }

  onProReviewUpgradeToPro(): void {
    const returnUrl = this.getPostLoginReturnUrl();
    this.exerciseSessionTracking.trackEvent('pro_review_cta_clicked', {
      cta_type: 'upgrade_to_pro',
      exercise_id: String(this.exerciseId ?? ''),
      review_status: this.result()?.mistakePatternStatus ?? '',
      return_url_present: 'true',
    });
    this.proCtaTelemetry.trackClicked({
      ctaId: 'pro_review_upgrade_to_pro',
      location: 'listen_write_results_pro_review',
      label: 'Upgrade to Pro',
      destination: '/plans',
      source: 'pro_review_upgrade_cta',
      reviewStatus: this.result()?.mistakePatternStatus ?? '',
      exerciseId: this.exerciseId,
      returnUrl,
    });

    void this.router.navigate(['/plans'], {
      queryParams: {
        source: 'pro_review_upgrade_cta',
        returnUrl,
      }
    });
  }

  onAudioPaused() {
    this.exerciseAudioController.onAudioPaused(this.getAudioControlContext());
  }

  onAudioSeeked() {
    this.exerciseAudioController.onAudioSeeked(this.getAudioControlContext());
  }

  onSaveExerciseState() {
    if (this.exerciseState() !== 'exercise') {
      return;
    }

    const stateKey = this.getExerciseStateKey();
    if (!stateKey) return;
    
    const state = {
      userText: this.exerciseSectionComponent?.text(),
      autoPause: this.exerciseSectionComponent?.selectedAutoPause(),
      pausedTime: this.newsAudioComponent?.audioRef?.nativeElement?.currentTime || 0,
      result: this.result(),
      savedAtUtc: new Date().toISOString(),
    };

    this.browserService.setItem(stateKey, JSON.stringify(state));

    if (this.result() === null) {
      this.exerciseProgressTracking.saveState(this.proposition(), {
        exerciseState: 'exercise',
        userText: state.userText ?? null,
        autoPauseSeconds: state.autoPause ?? null,
        pausedTimeSeconds: state.pausedTime ?? null,
      });
    }
  }

  getProgressSyncNotification(): ProgressSyncNotification | null {
    return this.exerciseProgressTracking.syncNotification();
  }

  dismissProgressSyncNotification(): void {
    this.exerciseProgressTracking.dismissSyncNotification();
  }

  onExerciseTextChanged(text: string) {
    this.exerciseSessionTracking.trackTextChanged(text);
  }

  onMistakePatternActiveComparisonChanged(comparisonIndex: number | null): void {
    this.activeMistakePatternComparisonIndex.set(comparisonIndex);
  }

  onMistakePatternPinnedComparisonChanged(comparisonIndex: number | null): void {
    this.pinnedMistakePatternComparisonIndex.update(current =>
      current === comparisonIndex ? null : comparisonIndex);
  }

  onExerciseTutorialVideoRequested(): void {
    this.openTutorialVideoFromSource('exercise_help_icon');
  }

  onTutorialVideoModalOpened(): void {
    if (!this.tutorialVideoSource) {
      return;
    }

    this.exerciseSessionTracking.trackEvent('tutorial_video_opened', {
      source: this.tutorialVideoSource,
    });
  }

  onTutorialVideoModalClosed(): void {
    if (this.tutorialVideoSource) {
      this.exerciseSessionTracking.trackEvent('tutorial_video_closed', {
        source: this.tutorialVideoSource,
      });
    }

    this.tutorialVideoSource = null;
    this.isTutorialVideoModalOpen.set(false);
  }

  setNewState(state: models.ExerciseState) {
    const previousState = this.exerciseState();

    if (state === 'intro') {
      this.exerciseStartedAtMs = null;
    }

    if (state === 'exercise' && previousState !== 'exercise') {
      this.exerciseStartedAtMs = Date.now();
    }

    if (state !== 'results') {
      this.hasTrackedResultsLoginCtaView = false;
    }

    this.exerciseState.set(state);
    // set local storage state
    const stateKey = this.getStateKey();
    if (stateKey) {
      this.browserService.setItem(stateKey, state);
    }

    if (state === 'results' && this.shouldShowResultsLoginCta() && !this.hasTrackedResultsLoginCtaView) {
      this.exerciseSessionTracking.trackEvent('results_login_cta_viewed', {
        exercise_id: String(this.exerciseId ?? ''),
        source: 'results_inline_cta',
      });
      this.hasTrackedResultsLoginCtaView = true;
    }

    if(this.isFirstTime() && state === 'exercise') {
      const openTutorialVideoFromTour = () => this.openTutorialVideoFromSource('exercise_tour_final_step');
      if (this.isMobileLayout()) {
        this.exerciseTourService.startMobileTour({ onWatchTutorialVideo: openTutorialVideoFromTour });
      } else {
        this.exerciseTourService.startTour({ onWatchTutorialVideo: openTutorialVideoFromTour });
      }
    }
  }

  isFirstTime(): boolean {
    const localTutorialKey = this.browserService.getItem(constants.listenWriteFirstTimeKey);
    const hasLocalDone = localTutorialKey !== null;
    const isAuthenticated = this.authSessionStore.isAuthenticated();
    const hasReliableSessionState = this.authSessionStore.hasReliableSessionState();
    const serverTutorialCompleted = this.authSessionStore.listenWriteTutorialCompleted();
    const userId = this.authSessionStore.userId();

    if (hasLocalDone) {
      this.tryBackfillTutorialCompletionIfNeeded(
        isAuthenticated,
        hasReliableSessionState,
        serverTutorialCompleted,
        userId,
      );
      return false;
    }

    if (!hasReliableSessionState) {
      this.trackTutorialSuppressedForUnreliableSessionState(isAuthenticated);
      return false;
    }

    if (!isAuthenticated) {
      return true;
    }

    return serverTutorialCompleted !== true;
  }

  private tryBackfillTutorialCompletionIfNeeded(
    isAuthenticated: boolean,
    hasReliableSessionState: boolean,
    serverTutorialCompleted: boolean | null,
    userId: string | null,
  ): void {
    if (!isAuthenticated || !hasReliableSessionState || serverTutorialCompleted === true) {
      return;
    }

    const backfillKey = userId ?? '__authenticated_unknown_user__';
    if (this.tutorialBackfillRequestedUsers.has(backfillKey)) {
      return;
    }

    this.tutorialBackfillRequestedUsers.add(backfillKey);
    this.authSessionStore.markListenWriteTutorialCompletedInBackground();
  }

  private trackTutorialSuppressedForUnreliableSessionState(isAuthenticated: boolean): void {
    if (this.hasLoggedTutorialSuppressedException) {
      return;
    }

    this.hasLoggedTutorialSuppressedException = true;
    this.insights?.trackException(
      new Error('Tutorial suppressed because auth session state is unresolved.'),
      {
        properties: {
          component: 'ListenAndWriteComponent',
          tutorial_key_present: 'false',
          has_reliable_session_state: 'false',
          is_authenticated: String(isAuthenticated),
        },
        severityLevel: 1,
      },
    );
  }

  private isMobileLayout(): boolean {
    const width = this.browserService.getWindowWidth();
    return width > 0 && width <= 900;
  }

  private getAudioControlContext() {
    return {
      exerciseState: this.exerciseState(),
      audio: this.newsAudioComponentRef,
      section: this.exerciseSectionComponent ?? null,
      isMobileLayout: this.isMobileLayout(),
      onSaveExerciseState: () => this.onSaveExerciseState(),
      onCancelListenFirstTour: () => this.cancelTour(),
      onFinishExerciseTour: () => this.exerciseTourService.finishTour(),
    };
  }

  onFeedbackDismissed(_reason: 'not_now' | 'close'): void {
    this.exerciseFeedbackFlow.onDismissed(_reason);
  }

  onFeedbackSubmitted(submission: feedbackModal.FeedbackModalSubmission): void {
    this.exerciseFeedbackFlow.onSubmitted(submission, {
      proposition: this.proposition(),
      exerciseId: this.exerciseId,
    });
  }

  onFeedbackInteraction(event: feedbackModal.FeedbackModalInteractionEvent): void {
    this.exerciseFeedbackFlow.onInteraction(event);
  }

  onFeedbackClosedAfterSubmit(): void {
    this.exerciseFeedbackFlow.onClosedAfterSubmit();
  }

  onFeedbackFindAnotherExercise(): void {
    this.exerciseFeedbackFlow.onFindAnotherExercise(() => this.navigateToExercises());
  }

  private attemptLeaveResults(action: () => void): void {
    this.exerciseFeedbackFlow.attemptLeaveResults(
      this.exerciseState(),
      { offerPracticeReminder: this.postCompletionRetention.shouldOfferPracticeReminder() },
      action,
    );
    this.trackPostCompletionModalShownIfNeeded();
  }

  private trackPostCompletionModalShownIfNeeded(): void {
    if (!this.isPracticeReminderModalOpen() || this.hasTrackedPostCompletionExitModalOpen) {
      return;
    }

    this.hasTrackedPostCompletionExitModalOpen = true;
    this.exerciseSessionTracking.trackEvent('post_completion_exit_modal_opened');
    this.postCompletionRetention.recordExitModalShown();
  }

  private resetExerciseForTryAgain(): void {
    const stateKey = this.getExerciseStateKey();
    if (stateKey) {
      this.browserService.removeItem(stateKey);
    }

    this.initialText.set(null);
    this.initialAutoPause.set(null);
    this.result.set(null);
    this.postCompletionRetention.resetResults();
    this.exerciseFeedbackFlow.resetPostCompletionFlow();
    this.hasTrackedPostCompletionExitModalOpen = false;
    this.shouldResetCompletedStateOnNextStart = true;
    if (this.newsAudioComponentRef?.audioRef?.nativeElement) {
      this.newsAudioComponentRef.audioRef.nativeElement.currentTime = 0;
    }
    this.setNewState('intro');
  }

  private navigateToExercises(): void {
    this.exerciseSessionTracking.endSession('navigate_to_exercises');
    this.router.navigate(['/exercises']);
  }

  private getPostLoginReturnUrl(): string {
    if (this.exerciseId) {
      return `/english-writing-exercise/${this.exerciseId}`;
    }

    const currentUrl = this.router.url;
    if (currentUrl.startsWith('/') && !currentUrl.startsWith('//')) {
      return currentUrl;
    }

    return '/exercises';
  }

  private openTutorialVideoFromSource(source: tutorialVideoConfig.TutorialVideoSource): void {
    this.tutorialVideoSource = source;
    this.exerciseSessionTracking.trackEvent('tutorial_video_cta_clicked', {
      source,
    });
    this.isTutorialVideoModalOpen.set(true);
  }
}
