namespace WriteFluency.Users.WebApi.Data;

public sealed class PracticeReminderCampaign
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = string.Empty;

    public long SourceExerciseId { get; set; }

    public long RecommendedExerciseId { get; set; }

    public Guid RecommendationId { get; set; }

    public string AlgorithmVersion { get; set; } = string.Empty;

    public string Status { get; set; } = PracticeReminderCampaignStatuses.Scheduled;

    public DateTimeOffset OptedInAtUtc { get; set; }

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset UpdatedAtUtc { get; set; }

    public DateTimeOffset? CancelledAtUtc { get; set; }

    public string? CancellationReason { get; set; }

    public DateTimeOffset? ClickedAtUtc { get; set; }

    public ApplicationUser User { get; set; } = null!;

    public ICollection<PracticeReminderDelivery> Deliveries { get; set; } = [];
}

public static class PracticeReminderCampaignStatuses
{
    public const string Scheduled = "scheduled";
    public const string Sent = "sent";
    public const string Cancelled = "cancelled";
    public const string Failed = "failed";
}
