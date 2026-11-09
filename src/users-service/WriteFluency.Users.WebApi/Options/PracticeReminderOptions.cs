namespace WriteFluency.Users.WebApi.Options;

public sealed class PracticeReminderOptions
{
    public const string SectionName = "PracticeReminders";

    public string WebAppBaseUrl { get; init; } = "http://localhost:4200";

    public string PublicApiBaseUrl { get; init; } = "https://localhost:7237";

    public int PollIntervalSeconds { get; init; } = 60;

    public int BatchSize { get; init; } = 50;

    public int LeaseMinutes { get; init; } = 5;

    public int LinkLifetimeDays { get; init; } = 14;

    public int UnsubscribeLifetimeDays { get; init; } = 365;
}
