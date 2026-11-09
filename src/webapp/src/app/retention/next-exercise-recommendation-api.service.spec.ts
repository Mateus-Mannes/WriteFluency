import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../enviroments/enviroment';
import { NextExerciseRecommendationApiService } from './next-exercise-recommendation-api.service';

describe('NextExerciseRecommendationApiService', () => {
  let service: NextExerciseRecommendationApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        NextExerciseRecommendationApiService,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(NextExerciseRecommendationApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('should request a no-store server recommendation with credentials', () => {
    const request = {
      recentCompletions: [{ exerciseId: 42, accuracyPercentage: 0.9 }],
      excludedExerciseIds: [42, 7],
      topicMode: 'prefer_same' as const,
    };

    service.next(request).subscribe();

    const httpRequest = http.expectOne(
      `${environment.apiUrl.replace(/\/$/, '')}/api/proposition/recommendations/next`,
    );
    expect(httpRequest.request.method).toBe('POST');
    expect(httpRequest.request.withCredentials).toBeTrue();
    expect(httpRequest.request.transferCache).not.toBeTrue();
    expect(httpRequest.request.body).toEqual(request);
    httpRequest.flush({ recommendation: null });
  });
});
