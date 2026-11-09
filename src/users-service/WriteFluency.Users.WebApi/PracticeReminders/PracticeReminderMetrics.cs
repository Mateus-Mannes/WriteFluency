using System.Diagnostics.Metrics;

namespace WriteFluency.Users.WebApi.PracticeReminders;

internal static class PracticeReminderMetrics
{
    private static readonly Meter Meter = new("WriteFluency.Users.PracticeReminders", "1.0.0");

    internal static readonly Counter<long> Scheduled = Meter.CreateCounter<long>("wf_practice_reminder_scheduled_total");
    internal static readonly Counter<long> Cancelled = Meter.CreateCounter<long>("wf_practice_reminder_cancelled_total");
    internal static readonly Counter<long> DispatchAttempts = Meter.CreateCounter<long>("wf_practice_reminder_dispatch_attempts_total");
    internal static readonly Counter<long> Sent = Meter.CreateCounter<long>("wf_practice_reminder_sent_total");
    internal static readonly Counter<long> Failed = Meter.CreateCounter<long>("wf_practice_reminder_failed_total");
    internal static readonly Counter<long> Unsubscribed = Meter.CreateCounter<long>("wf_practice_reminder_unsubscribed_total");
}
