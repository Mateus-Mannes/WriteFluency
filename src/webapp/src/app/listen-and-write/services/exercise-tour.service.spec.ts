import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { ShepherdService } from 'angular-shepherd';
import { BrowserService } from '../../core/services/browser.service';
import { AuthSessionStore } from '../../auth/services/auth-session.store';
import * as constants from '../listen-and-write.constants';
import { ExerciseSessionTrackingService } from './exercise-session-tracking.service';
import { ExerciseTourService } from './exercise-tour.service';

describe('ExerciseTourService', () => {
  let service: ExerciseTourService;
  let shepherdMock: any;
  let browserServiceMock: jasmine.SpyObj<BrowserService>;
  let exerciseSessionTrackingMock: jasmine.SpyObj<ExerciseSessionTrackingService>;
  let authSessionStoreMock: jasmine.SpyObj<AuthSessionStore>;
  let tourCallbacks: Record<string, () => void>;

  beforeEach(() => {
    tourCallbacks = {};
    shepherdMock = {
      isActive: false,
      defaultStepOptions: undefined,
      modal: false,
      keyboardNavigation: true,
      complete: jasmine.createSpy('complete'),
      cancel: jasmine.createSpy('cancel'),
      next: jasmine.createSpy('next'),
      back: jasmine.createSpy('back'),
      addSteps: jasmine.createSpy('addSteps'),
      start: jasmine.createSpy('start'),
      tourObject: {
        on: jasmine.createSpy('on').and.callFake((eventName: string, callback: () => void) => {
          tourCallbacks[eventName] = callback;
        }),
      },
    };

    browserServiceMock = jasmine.createSpyObj<BrowserService>('BrowserService', ['setItem']);
    exerciseSessionTrackingMock = jasmine.createSpyObj<ExerciseSessionTrackingService>('ExerciseSessionTrackingService', ['trackEvent']);
    authSessionStoreMock = jasmine.createSpyObj<AuthSessionStore>('AuthSessionStore', [
      'markListenWriteTutorialCompletedInBackground',
    ]);

    TestBed.configureTestingModule({
      providers: [
        ExerciseTourService,
        { provide: ShepherdService, useValue: shepherdMock },
        { provide: BrowserService, useValue: browserServiceMock },
        { provide: ExerciseSessionTrackingService, useValue: exerciseSessionTrackingMock },
        { provide: AuthSessionStore, useValue: authSessionStoreMock },
      ],
    });

    service = TestBed.inject(ExerciseTourService);
  });

  it('should mark tutorial done locally and sync in background when desktop tour completes', fakeAsync(() => {
    service.startTour();
    tick(51);

    expect(shepherdMock.start).toHaveBeenCalled();
    tourCallbacks['complete']?.();

    expect(browserServiceMock.setItem).toHaveBeenCalledWith(constants.listenWriteFirstTimeKey, 'false');
    expect(authSessionStoreMock.markListenWriteTutorialCompletedInBackground).toHaveBeenCalled();
  }));

  it('should mark tutorial done locally and sync in background when desktop tour is cancelled', fakeAsync(() => {
    service.startTour();
    tick(51);

    tourCallbacks['cancel']?.();

    expect(browserServiceMock.setItem).toHaveBeenCalledWith(constants.listenWriteFirstTimeKey, 'false');
    expect(authSessionStoreMock.markListenWriteTutorialCompletedInBackground).toHaveBeenCalled();
  }));

  it('should mark tutorial done locally and sync in background when mobile tour is cancelled', fakeAsync(() => {
    service.startMobileTour();
    tick(51);

    tourCallbacks['cancel']?.();

    expect(browserServiceMock.setItem).toHaveBeenCalledWith(constants.listenWriteFirstTimeKey, 'false');
    expect(authSessionStoreMock.markListenWriteTutorialCompletedInBackground).toHaveBeenCalled();
  }));

  it('should invoke desktop watch video callback from final tour step', fakeAsync(() => {
    const watchVideoSpy = jasmine.createSpy('watchVideoSpy');
    service.startTour({ onWatchTutorialVideo: watchVideoSpy });
    tick(51);

    const addedSteps = shepherdMock.addSteps.calls.mostRecent().args[0] as Array<any>;
    const finalStep = addedSteps.find((step) => step.id === 'final');
    const watchVideoButton = finalStep.buttons.find((button: any) => button.text === 'Watch video');
    watchVideoButton.action();

    expect(watchVideoSpy).toHaveBeenCalled();
    expect(shepherdMock.complete).toHaveBeenCalled();
  }));

  it('should not show Skip on the desktop final step', fakeAsync(() => {
    service.startTour();
    tick(51);

    const addedSteps = shepherdMock.addSteps.calls.mostRecent().args[0] as Array<any>;
    const finalStep = addedSteps.find((step) => step.id === 'final');

    expect(finalStep.buttons.map((button: any) => button.text)).not.toContain('Skip');
  }));

  it('should invoke mobile watch video callback from final tour step', fakeAsync(() => {
    const watchVideoSpy = jasmine.createSpy('watchVideoSpy');
    service.startMobileTour({ onWatchTutorialVideo: watchVideoSpy });
    tick(51);

    const addedSteps = shepherdMock.addSteps.calls.mostRecent().args[0] as Array<any>;
    const finalStep = addedSteps.find((step) => step.id === 'video-mobile');
    const watchVideoButton = finalStep.buttons.find((button: any) => button.text === 'Watch video');
    watchVideoButton.action();

    expect(watchVideoSpy).toHaveBeenCalled();
    expect(shepherdMock.complete).toHaveBeenCalled();
  }));

  it('should not show Skip on the mobile final step', fakeAsync(() => {
    service.startMobileTour();
    tick(51);

    const addedSteps = shepherdMock.addSteps.calls.mostRecent().args[0] as Array<any>;
    const finalStep = addedSteps.find((step) => step.id === 'video-mobile');

    expect(finalStep.buttons.map((button: any) => button.text)).not.toContain('Skip');
  }));
});
