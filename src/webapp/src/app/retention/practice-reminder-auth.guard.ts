import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthSessionStore } from '../auth/services/auth-session.store';

const postLoginReturnUrlStorageKey = 'wf.auth.post-login-return-url.v1';

export const practiceReminderAuthGuard: CanActivateFn = async (_route, state) => {
  const authSessionStore = inject(AuthSessionStore);
  const router = inject(Router);
  const platformId = inject(PLATFORM_ID);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (authSessionStore.isAuthenticated() && authSessionStore.hasReliableSessionState()) {
    return true;
  }

  try {
    await authSessionStore.refreshSession();
  } catch {
    // A failed refresh is treated as signed out so the reminder URL is preserved.
  }
  if (authSessionStore.isAuthenticated() && authSessionStore.hasReliableSessionState()) {
    return true;
  }

  try {
    window.sessionStorage.setItem(postLoginReturnUrlStorageKey, state.url);
  } catch {
    // Session storage can be unavailable in hardened browser contexts.
  }

  return router.createUrlTree(['/auth/login'], {
    queryParams: {
      source: 'practice_reminder',
    },
  });
};
