import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../enviroments/enviroment';
import {
  CurrentPracticeReminderResponse,
  OpenPracticeReminderResponse,
  PracticeReminderEmailPreference,
  PracticeReminderScheduleResponse,
  SchedulePracticeReminderRequest,
} from './post-completion-retention.models';

@Injectable({ providedIn: 'root' })
export class PracticeReminderApiService {
  private static readonly requestTimeoutMs = 15_000;
  private readonly usersApiUrl = environment.usersApiUrl.replace(/\/$/, '');
  private readonly reminderEndpoint = `${this.usersApiUrl}/users/practice-reminders`;
  private readonly preferenceEndpoint = `${this.usersApiUrl}/users/email-preferences/practice-reminders`;

  constructor(private readonly http: HttpClient) {}

  current(): Observable<CurrentPracticeReminderResponse | null> {
    return this.withTimeout(this.http.get<CurrentPracticeReminderResponse | null>(
      `${this.reminderEndpoint}/current`,
      { withCredentials: true },
    ));
  }

  schedule(request: SchedulePracticeReminderRequest): Observable<PracticeReminderScheduleResponse> {
    return this.withTimeout(this.http.put<PracticeReminderScheduleResponse>(
      `${this.reminderEndpoint}/current`,
      request,
      { withCredentials: true },
    ));
  }

  cancel(): Observable<void> {
    return this.withTimeout(this.http.delete<void>(`${this.reminderEndpoint}/current`, {
      withCredentials: true,
    }));
  }

  recordExerciseActivity(exerciseId: number): Observable<void> {
    return this.withTimeout(this.http.post<void>(`${this.reminderEndpoint}/activity`, {
      exerciseId,
    }, {
      withCredentials: true,
    }));
  }

  open(token: string): Observable<OpenPracticeReminderResponse> {
    return this.withTimeout(this.http.post<OpenPracticeReminderResponse>(
      `${this.reminderEndpoint}/open`,
      { token },
      { withCredentials: true },
    ));
  }

  emailPreference(): Observable<PracticeReminderEmailPreference> {
    return this.withTimeout(this.http.get<PracticeReminderEmailPreference>(this.preferenceEndpoint, {
      withCredentials: true,
    }));
  }

  updateEmailPreference(enabled: boolean): Observable<PracticeReminderEmailPreference> {
    return this.withTimeout(this.http.put<PracticeReminderEmailPreference>(this.preferenceEndpoint, {
      enabled,
    }, {
      withCredentials: true,
    }));
  }

  private withTimeout<T>(request: Observable<T>): Observable<T> {
    return request.pipe(timeout({ first: PracticeReminderApiService.requestTimeoutMs }));
  }
}
