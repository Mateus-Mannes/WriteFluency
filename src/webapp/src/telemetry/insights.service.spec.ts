import { redactSensitiveTelemetryText } from './insights.service';

describe('redactSensitiveTelemetryText', () => {
  it('should redact raw reminder route tokens while preserving other query data', () => {
    expect(redactSensitiveTelemetryText(
      'https://writefluency.com/practice/next/secret-token?source=email',
    )).toBe('https://writefluency.com/practice/next/[redacted]?source=email');
  });

  it('should redact encoded reminder return URLs from login page telemetry', () => {
    expect(redactSensitiveTelemetryText(
      '/auth/login?returnUrl=%2Fpractice%2Fnext%2Fsecret-token&source=practice_reminder',
    )).toBe(
      '/auth/login?returnUrl=%2Fpractice%2Fnext%2F%5Bredacted%5D&source=practice_reminder',
    );
  });
});
