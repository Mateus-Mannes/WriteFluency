import {
  provideClientHydration,
  withEventReplay,
  withHttpTransferCacheOptions,
} from '@angular/platform-browser';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import {
  HTTP_INTERCEPTORS,
  HttpRequest,
  provideHttpClient,
  withFetch,
  withInterceptorsFromDi,
} from '@angular/common/http';
import {
  ApplicationConfig,
  EnvironmentProviders,
  importProvidersFrom,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { environment } from '../enviroments/enviroment';
import { InsightsModule } from '../telemetry/insights.module';
import { appRoutes } from './app.routes';
import { provideApi } from 'src/api/listen-and-write/provide-api';
import { shouldUseAppInsights } from 'src/telemetry/insights.check';
import { SessionCorrelationInterceptor } from './core/interceptors/session-correlation.interceptor';
import { AuthSessionStore } from './auth/services/auth-session.store';

export function provideListenAndWriteApi(): EnvironmentProviders {
  return provideApi({
    basePath: environment.apiUrl,
    withCredentials: true,
  });
}

export function shouldTransferCacheRequest(request: HttpRequest<unknown>): boolean {
  return request.method === 'GET' || request.method === 'HEAD';
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(appRoutes,
      withInMemoryScrolling({ scrollPositionRestoration: 'disabled' })
    ),
    provideHttpClient(withInterceptorsFromDi(), withFetch()),
    { provide: HTTP_INTERCEPTORS, useClass: SessionCorrelationInterceptor, multi: true },
    provideAppInitializer(() => {
      const authSessionStore = inject(AuthSessionStore);
      return authSessionStore.initialize();
    }),
    provideListenAndWriteApi(),
    provideZoneChangeDetection(),
    ...(shouldUseAppInsights() && typeof window !== 'undefined'
      ? [importProvidersFrom(InsightsModule)]
      : []),
    provideClientHydration(
      withEventReplay(),
      withHttpTransferCacheOptions({
        // Generated clients can opt POSTs into transferCache. Keep every
        // mutation and user-specific response out of the serialized HTML.
        filter: shouldTransferCacheRequest,
      }),
    ),
  ],
};
