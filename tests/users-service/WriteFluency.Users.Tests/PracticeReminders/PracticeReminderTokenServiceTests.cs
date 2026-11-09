using Microsoft.AspNetCore.DataProtection;
using Shouldly;
using WriteFluency.Users.WebApi.PracticeReminders;

namespace WriteFluency.Users.Tests.PracticeReminders;

public sealed class PracticeReminderTokenServiceTests
{
    [Fact]
    public void OpenToken_ShouldRoundTripAndBePurposeBound()
    {
        var time = new TestTimeProvider(new DateTimeOffset(2026, 8, 5, 12, 0, 0, TimeSpan.Zero));
        var service = new PracticeReminderTokenService(new EphemeralDataProtectionProvider(), time);
        var campaignId = Guid.NewGuid();

        var token = service.CreateOpenToken("user-1", campaignId, TimeSpan.FromDays(14));

        var open = service.ReadOpenToken(token);
        open.Status.ShouldBe(PracticeReminderTokenStatus.Valid);
        open.Payload!.UserId.ShouldBe("user-1");
        open.Payload.CampaignId.ShouldBe(campaignId);
        service.ReadUnsubscribeToken(token).Status.ShouldBe(PracticeReminderTokenStatus.Invalid);
    }

    [Fact]
    public void Token_WhenLifetimeHasElapsed_ShouldReturnExpired()
    {
        var time = new TestTimeProvider(new DateTimeOffset(2026, 8, 5, 12, 0, 0, TimeSpan.Zero));
        var service = new PracticeReminderTokenService(new EphemeralDataProtectionProvider(), time);
        var token = service.CreateUnsubscribeToken("user-1", TimeSpan.FromDays(1));

        time.Advance(TimeSpan.FromDays(2));

        service.ReadUnsubscribeToken(token).Status.ShouldBe(PracticeReminderTokenStatus.Expired);
    }

    [Fact]
    public void Token_WhenTamperedWith_ShouldReturnInvalid()
    {
        var time = new TestTimeProvider(DateTimeOffset.UtcNow);
        var service = new PracticeReminderTokenService(new EphemeralDataProtectionProvider(), time);
        var token = service.CreateOpenToken("user-1", Guid.NewGuid(), TimeSpan.FromDays(14));

        service.ReadOpenToken(token + "tampered").Status.ShouldBe(PracticeReminderTokenStatus.Invalid);
    }

    private sealed class TestTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _utcNow = utcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;

        public void Advance(TimeSpan value) => _utcNow = _utcNow.Add(value);
    }
}
