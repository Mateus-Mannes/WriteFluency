using Shouldly;
using WriteFluency.Users.WebApi.PracticeReminders;

namespace WriteFluency.Users.Tests.PracticeReminders;

public sealed class PracticeReminderRetryPolicyTests
{
    private static readonly DateTimeOffset DueAtUtc = new(2026, 8, 5, 12, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData(1, 5)]
    [InlineData(2, 30)]
    public void TemporaryFailure_ShouldUseConfiguredBackoff(int attemptCount, int expectedMinutes)
    {
        var delay = PracticeReminderRetryPolicy.GetRetryDelay(
            attemptCount,
            permanentFailure: false,
            DueAtUtc.AddHours(1),
            DueAtUtc);

        delay.ShouldBe(TimeSpan.FromMinutes(expectedMinutes));
    }

    [Fact]
    public void ThirdAttempt_ShouldNotRetry()
    {
        PracticeReminderRetryPolicy.GetRetryDelay(3, false, DueAtUtc, DueAtUtc).ShouldBeNull();
    }

    [Fact]
    public void PermanentFailure_ShouldNotRetry()
    {
        PracticeReminderRetryPolicy.GetRetryDelay(1, true, DueAtUtc, DueAtUtc).ShouldBeNull();
    }

    [Fact]
    public void RetryBeyondTwentyFourHoursAfterDue_ShouldNotRetry()
    {
        PracticeReminderRetryPolicy.GetRetryDelay(
            1,
            false,
            DueAtUtc.AddHours(24).AddMinutes(-4),
            DueAtUtc).ShouldBeNull();
    }

    [Fact]
    public void RetryLandingExactlyAtTwentyFourHourCutoff_ShouldBeAllowed()
    {
        PracticeReminderRetryPolicy.GetRetryDelay(
            1,
            false,
            DueAtUtc.AddHours(24).AddMinutes(-5),
            DueAtUtc).ShouldBe(TimeSpan.FromMinutes(5));
    }

    [Fact]
    public void ClaimWindow_ShouldIncludeExactCutoffAndExcludeLaterTimes()
    {
        PracticeReminderClaimPolicy.IsWithinClaimWindow(2, DueAtUtc, DueAtUtc.AddHours(24)).ShouldBeTrue();
        PracticeReminderClaimPolicy.IsWithinClaimWindow(2, DueAtUtc, DueAtUtc.AddHours(24).AddTicks(1)).ShouldBeFalse();
    }

    [Fact]
    public void ClaimWindow_ShouldExcludeThirdAttempt()
    {
        PracticeReminderClaimPolicy.IsWithinClaimWindow(3, DueAtUtc, DueAtUtc).ShouldBeFalse();
    }

    [Fact]
    public void ActiveLease_ShouldRequireExpiryStrictlyAfterNow()
    {
        PracticeReminderClaimPolicy.HasActiveLease(DueAtUtc, DueAtUtc).ShouldBeFalse();
        PracticeReminderClaimPolicy.HasActiveLease(DueAtUtc.AddTicks(1), DueAtUtc).ShouldBeTrue();
        PracticeReminderClaimPolicy.HasActiveLease(null, DueAtUtc).ShouldBeFalse();
    }

    [Fact]
    public void SendWindow_ShouldIncludeExactCutoffAndExcludeLaterTimes()
    {
        PracticeReminderClaimPolicy.IsWithinSendWindow(DueAtUtc, DueAtUtc.AddHours(24)).ShouldBeTrue();
        PracticeReminderClaimPolicy.IsWithinSendWindow(DueAtUtc, DueAtUtc.AddHours(24).AddTicks(1)).ShouldBeFalse();
    }
}
