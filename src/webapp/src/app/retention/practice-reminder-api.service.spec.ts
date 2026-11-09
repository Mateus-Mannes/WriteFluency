import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../enviroments/enviroment';
import { PracticeReminderApiService } from './practice-reminder-api.service';

describe('PracticeReminderApiService', () => {
  let service: PracticeReminderApiService;
  let http: HttpTestingController;
  const baseUrl = `${environment.usersApiUrl.replace(/\/$/, '')}/users/practice-reminders`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        PracticeReminderApiService,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(PracticeReminderApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('should schedule the displayed recommendation with credentials', () => {
    const request = {
      sourceExerciseId: 42,
      recommendedExerciseId: 99,
      recommendationId: '9637185a-c027-40fa-ac73-23c34445220b',
      algorithmVersion: 'next-exercise-v1',
      dueAtUtc: '2026-08-06T11:50:00Z',
    };

    service.schedule(request).subscribe();

    const httpRequest = http.expectOne(`${baseUrl}/current`);
    expect(httpRequest.request.method).toBe('PUT');
    expect(httpRequest.request.withCredentials).toBeTrue();
    expect(httpRequest.request.body).toEqual(request);
    httpRequest.flush({
      reminderId: 'e6602167-e68b-4ff0-8c1f-70e35b5cd75d',
      dueAtUtc: '2026-08-06T12:00:00Z',
      status: 'scheduled',
    });
  });

  it('should keep the reminder token in the authenticated open request body', () => {
    service.open('signed-token').subscribe();

    const httpRequest = http.expectOne(`${baseUrl}/open`);
    expect(httpRequest.request.method).toBe('POST');
    expect(httpRequest.request.body).toEqual({ token: 'signed-token' });
    expect(httpRequest.request.withCredentials).toBeTrue();
    httpRequest.flush({});
  });
});
