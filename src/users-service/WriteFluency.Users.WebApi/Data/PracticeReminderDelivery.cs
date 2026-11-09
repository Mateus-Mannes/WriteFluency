namespace WriteFluency.Users.WebApi.Data;

public sealed class PracticeReminderDelivery
{
    public Guid Id { get; set; }

    public Guid CampaignId { get; set; }

    public int Sequence { get; set; }

    public DateTimeOffset DueAtUtc { get; set; }

    public string Status { get; set; } = PracticeReminderDeliveryStatuses.Pending;

    public int AttemptCount { get; set; }

    public DateTimeOffset NextAttemptAtUtc { get; set; }

    public Guid? ProcessingLeaseToken { get; set; }

    public DateTimeOffset? ProcessingLeaseUntilUtc { get; set; }

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }

    public DateTimeOffset? SentAtUtc { get; set; }

    public DateTimeOffset? FailedAtUtc { get; set; }

    public string? LastError { get; set; }

    public PracticeReminderCampaign Campaign { get; set; } = null!;
}

public static class PracticeReminderDeliveryStatuses
{
    public const string Pending = "pending";
    public const string Processing = "processing";
    public const string Sent = "sent";
    public const string Cancelled = "cancelled";
    public const string Failed = "failed";
}
