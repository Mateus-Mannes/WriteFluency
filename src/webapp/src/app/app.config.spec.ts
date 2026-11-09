import { HttpRequest, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PropositionsService } from '../api/listen-and-write/api/propositions.service';
import { TextComparisonsService } from '../api/listen-and-write/api/textComparisons.service';
import { environment } from '../enviroments/enviroment';
import {
  provideListenAndWriteApi,
  shouldTransferCacheRequest,
} from './app.config';

describe('generated API application configuration', () => {
  let http: HttpTestingController;
  let propositions: PropositionsService;
  let textComparisons: TextComparisonsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideListenAndWriteApi(),
      ],
    });

    http = TestBed.inject(HttpTestingController);
    propositions = TestBed.inject(PropositionsService);
    textComparisons = TestBed.inject(TextComparisonsService);
  });

  afterEach(() => http.verify());

  it('should send credentials and disable transfer cache for every generated mutation', () => {
    const assertProtectedPost = (
      path: string,
      issueRequest: () => void,
    ): void => {
      issueRequest();
      const request = http.expectOne(`${environment.apiUrl}${path}`);
      expect(request.request.method).withContext(path).toBe('POST');
      expect(request.request.withCredentials).withContext(path).toBeTrue();
      expect(request.request.transferCache).withContext(path).toBeFalse();
      request.flush({});
    };

    assertProtectedPost('/api/proposition/42/begin', () => {
      propositions.apiPropositionIdBeginPost(42).subscribe();
    });
    assertProtectedPost('/api/proposition/42/preview-access', () => {
      propositions.apiPropositionIdPreviewAccessPost(42).subscribe();
    });
    assertProtectedPost('/api/proposition/42/regenerate', () => {
      propositions.apiPropositionIdRegeneratePost(42).subscribe();
    });
    assertProtectedPost('/api/proposition/recommendations/next', () => {
      propositions.apiPropositionRecommendationsNextPost({
        recentCompletions: [],
        excludedExerciseIds: [42],
        topicMode: 'prefer_same',
      }).subscribe();
    });
    assertProtectedPost('/api/text-comparison/compare-texts', () => {
      textComparisons.apiTextComparisonCompareTextsPost({
        propositionId: 42,
        userText: 'Practice answer',
      }).subscribe();
    });
  });

  it('should exclude every non-read request from the hydration transfer cache', () => {
    expect(shouldTransferCacheRequest(new HttpRequest('GET', '/catalog'))).toBeTrue();
    expect(shouldTransferCacheRequest(new HttpRequest('HEAD', '/catalog'))).toBeTrue();
    expect(shouldTransferCacheRequest(new HttpRequest('POST', '/practice-reminders', {}))).toBeFalse();
    expect(shouldTransferCacheRequest(new HttpRequest('PUT', '/practice-reminders', {}))).toBeFalse();
    expect(shouldTransferCacheRequest(new HttpRequest('DELETE', '/practice-reminders'))).toBeFalse();
  });
});
