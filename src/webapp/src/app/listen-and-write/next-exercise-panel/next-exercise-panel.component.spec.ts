import { ComponentFixture, TestBed } from '@angular/core/testing';

import { NextExerciseRecommendationResponse } from '../../retention/post-completion-retention.models';
import {
  PracticeReminderModalComponent,
  getDefaultReminderTime,
  getTomorrowAtLocalTime,
} from './next-exercise-panel.component';

describe('PracticeReminderModalComponent', () => {
  let fixture: ComponentFixture<PracticeReminderModalComponent>;

  const recommendation: NextExerciseRecommendationResponse = {
    recommendationId: 'recommendation-1',
    algorithmVersion: 'next-exercise-v1',
    generatedAtUtc: '2026-08-17T12:00:00Z',
    sourceExerciseId: 42,
    reasonCode: 'level_up_new_topic',
    rankingScore: 95,
    candidateCount: 4,
    recommendation: {
      id: 99,
      title: 'Recommended practice',
      topic: 'Science',
      level: 'Intermediate',
      publishedOn: '2026-08-16T12:00:00Z',
      imageFileId: null,
      audioDurationSeconds: 65,
      newsUrl: null,
      requiresPro: false,
    },
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [PracticeReminderModalComponent] })
      .compileComponents();
    fixture = TestBed.createComponent(PracticeReminderModalComponent);
  });

  it('renders the recommendation and emits a selected reminder time', () => {
    const schedule = spyOn(fixture.componentInstance.remindTomorrow, 'emit');
    fixture.componentRef.setInput('recommendation', recommendation);
    fixture.detectChanges();

    const panel: HTMLElement = fixture.nativeElement.querySelector('.next-exercise-panel');
    expect(panel.textContent).toContain('Recommended practice');
    expect(panel.textContent).toContain('Science');
    expect(panel.textContent).toContain('1 min');
    expect(panel.textContent).toContain('Plan tomorrow');

    const time: HTMLInputElement = fixture.nativeElement.querySelector('#next-practice-time');
    time.value = '18:25';
    time.dispatchEvent(new Event('input'));
    fixture.nativeElement.querySelector('#exercise-remind-tomorrow').click();
    expect(schedule).toHaveBeenCalledWith(jasmine.stringMatching(/T/));
  });

  it('keeps scheduling disabled while the recommendation loads', () => {
    fixture.componentRef.setInput('isLoading', true);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Finding the right exercise');
    expect(fixture.nativeElement.querySelector('#exercise-remind-tomorrow').disabled).toBeTrue();
    expect(fixture.nativeElement.querySelector('#exercise-leave-without-reminder')).not.toBeNull();
  });

  it('defaults to roughly ten minutes before the current local time tomorrow', () => {
    const now = new Date(2026, 7, 21, 18, 37);
    expect(getDefaultReminderTime(now)).toBe('18:25');
    expect(getTomorrowAtLocalTime('18:25', now)).toEqual(new Date(2026, 7, 22, 18, 25));
  });
});
