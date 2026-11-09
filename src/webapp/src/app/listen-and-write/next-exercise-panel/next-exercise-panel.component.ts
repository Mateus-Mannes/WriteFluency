import { Component, input, output, signal } from '@angular/core';

import { NextExerciseRecommendationResponse } from '../../retention/post-completion-retention.models';
import { PracticeReminderUiState } from '../services/post-completion-retention.facade';

@Component({
  selector: 'app-practice-reminder-modal',
  imports: [],
  templateUrl: './next-exercise-panel.component.html',
  styleUrl: './next-exercise-panel.component.scss',
})
export class PracticeReminderModalComponent {
  readonly recommendation = input<NextExerciseRecommendationResponse | null>(null);
  readonly isLoading = input(false);
  readonly reminderState = input<PracticeReminderUiState>('idle');
  readonly reminderStatusMessage = input<string | null>(null);

  readonly practiceNow = output<void>();
  readonly remindTomorrow = output<string>();
  readonly leaveWithoutReminder = output<void>();

  readonly selectedTime = signal(getDefaultReminderTime());
  readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return 'Short practice';
    }

    if (seconds < 60) {
      return `${Math.round(seconds)} sec`;
    }

    return `${Math.max(1, Math.round(seconds / 60))} min`;
  }

  updateSelectedTime(event: Event): void {
    this.selectedTime.set((event.target as HTMLInputElement).value);
  }

  schedule(): void {
    const dueAtUtc = getTomorrowAtLocalTime(this.selectedTime());
    if (dueAtUtc) {
      this.remindTomorrow.emit(dueAtUtc.toISOString());
    }
  }
}

export function getDefaultReminderTime(now = new Date()): string {
  const reminder = new Date(now);
  reminder.setDate(reminder.getDate() + 1);
  reminder.setMinutes(reminder.getMinutes() - 10, 0, 0);
  reminder.setMinutes(Math.round(reminder.getMinutes() / 5) * 5, 0, 0);
  return `${String(reminder.getHours()).padStart(2, '0')}:${String(reminder.getMinutes()).padStart(2, '0')}`;
}

export function getTomorrowAtLocalTime(value: string, now = new Date()): Date | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return null;
  }

  const due = new Date(now);
  due.setDate(due.getDate() + 1);
  due.setHours(hours, minutes, 0, 0);
  return due;
}
