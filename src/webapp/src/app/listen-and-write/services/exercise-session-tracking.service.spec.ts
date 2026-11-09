import { TestBed } from '@angular/core/testing';
import { Insights } from '../../../telemetry/insights.service';
import { BrowserService } from '../../core/services/browser.service';
import { ExerciseSessionTrackingService } from './exercise-session-tracking.service';

describe('ExerciseSessionTrackingService', () => {
  it('should attach recommendation and reminder attribution to every target-session event', () => {
    const browserService = jasmine.createSpyObj<BrowserService>('BrowserService', ['isBrowserEnvironment']);
    const insights = jasmine.createSpyObj<Insights>('Insights', ['trackEvent']);
    browserService.isBrowserEnvironment.and.returnValue(true);
    TestBed.configureTestingModule({
      providers: [
        ExerciseSessionTrackingService,
        { provide: BrowserService, useValue: browserService },
        { provide: Insights, useValue: insights },
      ],
    });
    const service = TestBed.inject(ExerciseSessionTrackingService);

    service.startSession({
      exerciseId: 99,
      attribution: {
        targetExerciseId: 99,
        entrySource: 'practice_reminder',
        recommendationId: 'aa768737-72bb-4a3f-8fa1-03d79c10d33b',
        recommendationAlgorithmVersion: 'next-exercise-v1',
        sourceExerciseId: 42,
        reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      },
    });
    service.trackEvent('exercise_content_loaded');

    expect(insights.trackEvent).toHaveBeenCalledWith(
      'exercise_content_loaded',
      jasmine.objectContaining({
        wf_entry_source: 'practice_reminder',
        wf_recommendation_id: 'aa768737-72bb-4a3f-8fa1-03d79c10d33b',
        wf_recommendation_algorithm_version: 'next-exercise-v1',
        wf_source_exercise_id: '42',
        wf_reminder_id: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      }),
      jasmine.any(Object),
    );
  });
});
