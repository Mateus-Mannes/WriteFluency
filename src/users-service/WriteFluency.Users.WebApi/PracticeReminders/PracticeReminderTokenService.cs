using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;

namespace WriteFluency.Users.WebApi.PracticeReminders;

public sealed class PracticeReminderTokenService
{
    private readonly IDataProtector _openProtector;
    private readonly IDataProtector _unsubscribeProtector;
    private readonly TimeProvider _timeProvider;

    public PracticeReminderTokenService(IDataProtectionProvider provider, TimeProvider timeProvider)
    {
        _openProtector = provider.CreateProtector("WriteFluency.PracticeReminder.Open.v1");
        _unsubscribeProtector = provider.CreateProtector("WriteFluency.PracticeReminder.Unsubscribe.v1");
        _timeProvider = timeProvider;
    }

    public string CreateOpenToken(string userId, Guid campaignId, TimeSpan lifetime)
    {
        return Protect(_openProtector, new PracticeReminderTokenPayload(
            userId,
            campaignId,
            _timeProvider.GetUtcNow().Add(lifetime)));
    }

    public string CreateUnsubscribeToken(string userId, TimeSpan lifetime)
    {
        return Protect(_unsubscribeProtector, new PracticeReminderTokenPayload(
            userId,
            null,
            _timeProvider.GetUtcNow().Add(lifetime)));
    }

    public PracticeReminderTokenReadResult ReadOpenToken(string? token)
    {
        return Read(_openProtector, token, requireCampaign: true);
    }

    public PracticeReminderTokenReadResult ReadUnsubscribeToken(string? token)
    {
        return Read(_unsubscribeProtector, token, requireCampaign: false);
    }

    private static string Protect(IDataProtector protector, PracticeReminderTokenPayload payload)
    {
        return protector.Protect(JsonSerializer.Serialize(payload));
    }

    private PracticeReminderTokenReadResult Read(IDataProtector protector, string? token, bool requireCampaign)
    {
        if (string.IsNullOrWhiteSpace(token))
        {
            return PracticeReminderTokenReadResult.Invalid;
        }

        try
        {
            var json = protector.Unprotect(token);
            var payload = JsonSerializer.Deserialize<PracticeReminderTokenPayload>(json);
            if (payload is null
                || string.IsNullOrWhiteSpace(payload.UserId)
                || (requireCampaign && payload.CampaignId is null))
            {
                return PracticeReminderTokenReadResult.Invalid;
            }

            if (payload.ExpiresAtUtc <= _timeProvider.GetUtcNow())
            {
                return new PracticeReminderTokenReadResult(PracticeReminderTokenStatus.Expired, payload);
            }

            return new PracticeReminderTokenReadResult(PracticeReminderTokenStatus.Valid, payload);
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException)
        {
            return PracticeReminderTokenReadResult.Invalid;
        }
    }
}

public sealed record PracticeReminderTokenPayload(
    string UserId,
    Guid? CampaignId,
    DateTimeOffset ExpiresAtUtc);

public enum PracticeReminderTokenStatus
{
    Invalid,
    Expired,
    Valid
}

public sealed record PracticeReminderTokenReadResult(
    PracticeReminderTokenStatus Status,
    PracticeReminderTokenPayload? Payload)
{
    public static PracticeReminderTokenReadResult Invalid { get; } = new(PracticeReminderTokenStatus.Invalid, null);
}
