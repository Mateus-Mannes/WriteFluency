import { TestBed } from '@angular/core/testing';
import { GuestExerciseProgressTransferService } from './guest-exercise-progress-transfer.service';

describe('GuestExerciseProgressTransferService', () => {
  let service: GuestExerciseProgressTransferService;

  beforeEach(() => {
    window.sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(GuestExerciseProgressTransferService);
  });

  it('should authorize a guest result for a new account from the results CTA', () => {
    service.request(17);
    service.resolveSuccessfulLogin('results_save_cta', 'new-user');

    expect(service.consumeAuthorizedTransfer(17, 'new-user')).toBeTrue();
    expect(service.consumeAuthorizedTransfer(17, 'new-user')).toBeFalse();
  });

  it('should authorize a guest result for an existing account from the results CTA', () => {
    service.request(17);
    service.resolveSuccessfulLogin('results_save_cta', 'existing-user');

    expect(service.consumeAuthorizedTransfer(17, 'existing-user')).toBeTrue();
  });

  it('should reject a transfer for another user or exercise', () => {
    service.request(17);
    service.resolveSuccessfulLogin('results_save_cta', 'new-user');

    expect(service.consumeAuthorizedTransfer(18, 'new-user')).toBeFalse();
    expect(service.consumeAuthorizedTransfer(17, 'other-user')).toBeFalse();
  });

  it('should reject a new account created outside the results save flow', () => {
    service.request(17);
    service.resolveSuccessfulLogin('direct', 'new-user');

    expect(service.consumeAuthorizedTransfer(17, 'new-user')).toBeFalse();
  });

  it('should authorize an active exercise for an existing account from the begin modal', () => {
    service.requestActiveExercise(17);
    service.resolveSuccessfulLogin('begin_exercise_modal', 'existing-user');

    expect(service.consumeAuthorizedTransfer(17, 'existing-user')).toBeFalse();
    expect(service.consumeAuthorizedActiveExerciseTransfer(17, 'existing-user')).toBeTrue();
  });

  it('should reject an active exercise handoff from another login source', () => {
    service.requestActiveExercise(17);
    service.resolveSuccessfulLogin('direct', 'existing-user');

    expect(service.consumeAuthorizedActiveExerciseTransfer(17, 'existing-user')).toBeFalse();
  });
});
