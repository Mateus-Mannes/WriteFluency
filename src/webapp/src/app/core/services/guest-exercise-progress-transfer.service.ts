import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';

const transferStorageKey = 'wf.auth.post-login-exercise-transfer.v3';
const resultsSaveSource = 'results_save_cta';
const activeExerciseSource = 'begin_exercise_modal';
const transferLifetimeMs = 60 * 60 * 1000;

type GuestExerciseTransferKind = 'completed_result' | 'active_exercise';

interface GuestExerciseProgressTransfer {
  exerciseId: number;
  kind: GuestExerciseTransferKind;
  requestedAtUtc: string;
  authorizedUserId: string | null;
}

@Injectable({ providedIn: 'root' })
export class GuestExerciseProgressTransferService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  request(exerciseId: number | null): void {
    this.requestTransfer(exerciseId, 'completed_result');
  }

  requestActiveExercise(exerciseId: number | null): void {
    this.requestTransfer(exerciseId, 'active_exercise');
  }

  private requestTransfer(exerciseId: number | null, kind: GuestExerciseTransferKind): void {
    if (!exerciseId) {
      return;
    }

    this.write({
      exerciseId,
      kind,
      requestedAtUtc: new Date().toISOString(),
      authorizedUserId: null,
    });
  }

  resolveSuccessfulLogin(source: string, userId: string | null): void {
    const transfer = this.read();
    if (!transfer) {
      return;
    }

    const canTransfer = Boolean(userId) && (
      transfer.kind === 'active_exercise'
        ? source === activeExerciseSource
        : source === resultsSaveSource
    );

    if (!canTransfer) {
      this.clear();
      return;
    }

    this.write({
      ...transfer,
      authorizedUserId: userId,
    });
  }

  consumeAuthorizedTransfer(exerciseId: number, userId: string | null): boolean {
    return this.consumeAuthorizedTransferOfKind(exerciseId, userId, 'completed_result');
  }

  consumeAuthorizedActiveExerciseTransfer(exerciseId: number, userId: string | null): boolean {
    return this.consumeAuthorizedTransferOfKind(exerciseId, userId, 'active_exercise');
  }

  private consumeAuthorizedTransferOfKind(
    exerciseId: number,
    userId: string | null,
    kind: GuestExerciseTransferKind,
  ): boolean {
    const transfer = this.read();
    if (
      !transfer
      || !userId
      || transfer.exerciseId !== exerciseId
      || transfer.kind !== kind
      || transfer.authorizedUserId !== userId
    ) {
      return false;
    }

    this.clear();
    return true;
  }

  clear(): void {
    if (!this.isBrowser) {
      return;
    }

    try {
      window.sessionStorage.removeItem(transferStorageKey);
    } catch {
      // Session storage is optional for this handoff.
    }
  }

  private read(): GuestExerciseProgressTransfer | null {
    if (!this.isBrowser) {
      return null;
    }

    try {
      const rawValue = window.sessionStorage.getItem(transferStorageKey);
      if (!rawValue) {
        return null;
      }

      const parsed = JSON.parse(rawValue) as Partial<GuestExerciseProgressTransfer>;
      if (
        typeof parsed.exerciseId !== 'number'
        || !Number.isFinite(parsed.exerciseId)
        || typeof parsed.requestedAtUtc !== 'string'
      ) {
        this.clear();
        return null;
      }

      const requestedAtMs = Date.parse(parsed.requestedAtUtc);
      if (!Number.isFinite(requestedAtMs) || Date.now() - requestedAtMs > transferLifetimeMs) {
        this.clear();
        return null;
      }

      return {
        exerciseId: parsed.exerciseId,
        kind: parsed.kind === 'active_exercise' ? 'active_exercise' : 'completed_result',
        requestedAtUtc: parsed.requestedAtUtc,
        authorizedUserId: typeof parsed.authorizedUserId === 'string'
          ? parsed.authorizedUserId
          : null,
      };
    } catch {
      this.clear();
      return null;
    }
  }

  private write(transfer: GuestExerciseProgressTransfer): void {
    if (!this.isBrowser) {
      return;
    }

    try {
      window.sessionStorage.setItem(transferStorageKey, JSON.stringify(transfer));
    } catch {
      // Session storage is optional for this handoff.
    }
  }
}
