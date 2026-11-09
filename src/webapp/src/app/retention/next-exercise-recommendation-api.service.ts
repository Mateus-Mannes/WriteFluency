import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../enviroments/enviroment';
import {
  NextExerciseRecommendationRequest,
  NextExerciseRecommendationResponse,
} from './post-completion-retention.models';

@Injectable({ providedIn: 'root' })
export class NextExerciseRecommendationApiService {
  private static readonly requestTimeoutMs = 15_000;
  private readonly apiUrl = environment.apiUrl.replace(/\/$/, '');
  private readonly endpoint = `${this.apiUrl}/api/proposition/recommendations/next`;

  constructor(private readonly http: HttpClient) {}

  next(request: NextExerciseRecommendationRequest): Observable<NextExerciseRecommendationResponse> {
    return this.http.post<NextExerciseRecommendationResponse>(this.endpoint, request, {
      withCredentials: true,
    }).pipe(timeout({ first: NextExerciseRecommendationApiService.requestTimeoutMs }));
  }
}
