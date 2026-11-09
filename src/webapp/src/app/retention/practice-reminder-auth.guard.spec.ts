import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { AuthSessionStore } from '../auth/services/auth-session.store';
import { practiceReminderAuthGuard } from './practice-reminder-auth.guard';

describe('practiceReminderAuthGuard', () => {
  let authSessionStore: jasmine.SpyObj<AuthSessionStore>;
  let router: Router;

  beforeEach(() => {
    window.sessionStorage.removeItem('wf.auth.post-login-return-url.v1');
    authSessionStore = jasmine.createSpyObj<AuthSessionStore>(
      'AuthSessionStore',
      ['isAuthenticated', 'hasReliableSessionState', 'refreshSession'],
    );
    authSessionStore.hasReliableSessionState.and.returnValue(true);
    authSessionStore.refreshSession.and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthSessionStore, useValue: authSessionStore },
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
    router = TestBed.inject(Router);
  });

  it('should preserve the reminder path in session storage without putting the token in the login URL', async () => {
    authSessionStore.isAuthenticated.and.returnValues(false, false);

    const result = await TestBed.runInInjectionContext(() => practiceReminderAuthGuard(
      {} as never,
      { url: '/practice/next/signed-token' } as never,
    ));

    expect(result instanceof UrlTree).toBeTrue();
    expect(router.serializeUrl(result as UrlTree)).toBe(
      '/auth/login?source=practice_reminder',
    );
    expect(window.sessionStorage.getItem('wf.auth.post-login-return-url.v1'))
      .toBe('/practice/next/signed-token');
  });

  it('should refresh an unreliable authenticated snapshot and redirect to login when the session expired', async () => {
    authSessionStore.isAuthenticated.and.returnValues(true, false);
    authSessionStore.hasReliableSessionState.and.returnValue(false);

    const result = await TestBed.runInInjectionContext(() => practiceReminderAuthGuard(
      {} as never,
      { url: '/practice/next/stale-snapshot-token' } as never,
    ));

    expect(authSessionStore.refreshSession).toHaveBeenCalledTimes(1);
    expect(result instanceof UrlTree).toBeTrue();
    expect(router.serializeUrl(result as UrlTree)).toBe(
      '/auth/login?source=practice_reminder',
    );
    expect(window.sessionStorage.getItem('wf.auth.post-login-return-url.v1'))
      .toBe('/practice/next/stale-snapshot-token');
  });

  it('should accept a reliable authenticated session without refreshing it', async () => {
    authSessionStore.isAuthenticated.and.returnValue(true);
    authSessionStore.hasReliableSessionState.and.returnValue(true);

    const result = await TestBed.runInInjectionContext(() => practiceReminderAuthGuard(
      {} as never,
      { url: '/practice/next/signed-token' } as never,
    ));

    expect(result).toBeTrue();
    expect(authSessionStore.refreshSession).not.toHaveBeenCalled();
  });
});
