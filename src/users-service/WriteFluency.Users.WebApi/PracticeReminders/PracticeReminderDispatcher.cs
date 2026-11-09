using System.Net.Mail;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using WriteFluency.Users.WebApi.Data;
using WriteFluency.Users.WebApi.Email;
using WriteFluency.Users.WebApi.Options;

namespace WriteFluency.Users.WebApi.PracticeReminders;

public sealed class PracticeReminderDispatcher(
    IServiceScopeFactory scopeFactory,
    IOptions<PracticeReminderOptions> options,
    ILogger<PracticeReminderDispatcher> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var pollInterval = TimeSpan.FromSeconds(options.Value.PollIntervalSeconds);
        using var timer = new PeriodicTimer(pollInterval);

        do
        {
            try
            {
                await DispatchOnceAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(
                    "Practice reminder dispatch cycle failed. ExceptionType={ExceptionType}",
                    ex.GetType().Name);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    internal async Task DispatchOnceAsync(CancellationToken cancellationToken)
    {
        for (var index = 0; index < options.Value.BatchSize; index++)
        {
            ClaimedPracticeReminderDelivery? claim;
            using (var claimScope = scopeFactory.CreateScope())
            {
                var claimService = claimScope.ServiceProvider.GetRequiredService<PracticeReminderDispatchService>();
                claim = await claimService.ClaimNextDueAsync(cancellationToken);
            }

            if (claim is null)
            {
                break;
            }

            using var processScope = scopeFactory.CreateScope();
            var processService = processScope.ServiceProvider.GetRequiredService<PracticeReminderDispatchService>();
            await processService.ProcessClaimAsync(claim, cancellationToken);
        }
    }
}

public sealed class PracticeReminderDispatchService(
    UsersDbContext db,
    IAppEmailSender emailSender,
    PracticeReminderTokenService tokenService,
    IOptions<PracticeReminderOptions> options,
    TimeProvider timeProvider,
    ILogger<PracticeReminderDispatchService> logger)
{
    private const string RetryAttemptsExhaustedError = "retry_attempts_exhausted";
    private const string DeliveryExpiredError = "delivery_expired";

    public async Task<ClaimedPracticeReminderDelivery?> ClaimNextDueAsync(CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        var terminalCandidates = await db.PracticeReminderDeliveries
            .FromSqlInterpolated($$"""
                SELECT d.*
                FROM "PracticeReminderDeliveries" AS d
                WHERE (
                    (
                        d."Status" = {{PracticeReminderDeliveryStatuses.Pending}}
                        AND d."DueAtUtc" <= {{now}}
                        AND d."NextAttemptAtUtc" <= {{now}}
                    ) OR (
                        d."Status" = {{PracticeReminderDeliveryStatuses.Processing}}
                        AND (
                            d."ProcessingLeaseUntilUtc" IS NULL
                            OR d."ProcessingLeaseUntilUtc" <= {{now}}
                        )
                    )
                ) AND (
                    d."AttemptCount" >= 3
                    OR d."DueAtUtc" + INTERVAL '24 hours' < {{now}}
                )
                ORDER BY d."NextAttemptAtUtc", d."DueAtUtc", d."Id"
                LIMIT {{options.Value.BatchSize}}
                """)
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        var exhaustedCount = 0;
        var expiredCount = 0;
        if (terminalCandidates.Count > 0)
        {
            var campaignIds = terminalCandidates.Select(x => x.CampaignId).Distinct().ToArray();
            var campaigns = await db.PracticeReminderCampaigns
                .AsNoTracking()
                .Where(x => campaignIds.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, cancellationToken);

            var orderedCandidates = terminalCandidates
                .Where(x => campaigns.ContainsKey(x.CampaignId))
                .OrderBy(x => campaigns[x.CampaignId].UserId, StringComparer.Ordinal)
                .ThenBy(x => x.Id)
                .ToArray();
            foreach (var candidate in orderedCandidates)
            {
                var candidateCampaign = campaigns[candidate.CampaignId];
                if (await PracticeReminderDatabaseLocks.LockUserAsync(
                        db,
                        candidateCampaign.UserId,
                        cancellationToken) is null)
                {
                    continue;
                }

                var stranded = await PracticeReminderDatabaseLocks.LockDeliveryAsync(
                    db,
                    candidate.Id,
                    cancellationToken);
                var campaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(
                    db,
                    candidate.CampaignId,
                    cancellationToken);
                if (stranded is null
                    || campaign is null
                    || !IsReadyForTerminalization(stranded, now))
                {
                    continue;
                }

                var exhausted = stranded.AttemptCount >= 3;
                stranded.Status = PracticeReminderDeliveryStatuses.Failed;
                stranded.FailedAtUtc = now;
                stranded.UpdatedAtUtc = now;
                stranded.ProcessingLeaseToken = null;
                stranded.ProcessingLeaseUntilUtc = null;
                stranded.LastError = exhausted ? RetryAttemptsExhaustedError : DeliveryExpiredError;

                if (campaign.Status == PracticeReminderCampaignStatuses.Scheduled)
                {
                    campaign.Status = PracticeReminderCampaignStatuses.Failed;
                    campaign.UpdatedAtUtc = now;
                }

                if (exhausted)
                {
                    exhaustedCount++;
                }
                else
                {
                    expiredCount++;
                }
            }

            await db.SaveChangesAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        RecordTerminalMetrics(exhaustedCount, expiredCount);

        now = timeProvider.GetUtcNow();
        var leaseUntil = now.AddMinutes(options.Value.LeaseMinutes);
        await using var claimTransaction = await db.Database.BeginTransactionAsync(cancellationToken);

        var due = await db.PracticeReminderDeliveries
            .FromSqlInterpolated($$"""
                SELECT *
                FROM "PracticeReminderDeliveries"
                WHERE (
                    (
                        "Status" = {{PracticeReminderDeliveryStatuses.Pending}}
                        AND "DueAtUtc" <= {{now}}
                        AND "NextAttemptAtUtc" <= {{now}}
                    ) OR (
                        "Status" = {{PracticeReminderDeliveryStatuses.Processing}}
                        AND (
                            "ProcessingLeaseUntilUtc" IS NULL
                            OR "ProcessingLeaseUntilUtc" <= {{now}}
                        )
                    )
                )
                AND "AttemptCount" < 3
                AND "DueAtUtc" + INTERVAL '24 hours' >= {{now}}
                ORDER BY "NextAttemptAtUtc", "DueAtUtc", "Id"
                LIMIT 1
                FOR UPDATE SKIP LOCKED
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);

        var delivery = due.SingleOrDefault();
        if (delivery is null || !PracticeReminderClaimPolicy.IsWithinClaimWindow(
                delivery.AttemptCount,
                delivery.DueAtUtc,
                now))
        {
            await claimTransaction.CommitAsync(cancellationToken);
            return null;
        }

        var leaseToken = Guid.NewGuid();
        delivery.Status = PracticeReminderDeliveryStatuses.Processing;
        delivery.ProcessingLeaseToken = leaseToken;
        delivery.ProcessingLeaseUntilUtc = leaseUntil;
        delivery.AttemptCount++;
        delivery.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        await claimTransaction.CommitAsync(cancellationToken);
        return new ClaimedPracticeReminderDelivery(delivery.Id, leaseToken);
    }

    public async Task ProcessClaimAsync(
        ClaimedPracticeReminderDelivery claim,
        CancellationToken cancellationToken)
    {
        var delivery = await db.PracticeReminderDeliveries
            .Include(x => x.Campaign)
            .ThenInclude(x => x.User)
            .SingleOrDefaultAsync(x => x.Id == claim.DeliveryId, cancellationToken);

        var now = timeProvider.GetUtcNow();
        if (delivery is null
            || delivery.Status != PracticeReminderDeliveryStatuses.Processing
            || delivery.ProcessingLeaseToken != claim.LeaseToken)
        {
            return;
        }

        if (!PracticeReminderClaimPolicy.IsWithinSendWindow(delivery.DueAtUtc, now))
        {
            await ExpireClaimAsync(delivery, claim, now, cancellationToken);
            return;
        }

        if (!PracticeReminderClaimPolicy.HasActiveLease(delivery.ProcessingLeaseUntilUtc, now))
        {
            return;
        }

        var campaign = delivery.Campaign;
        var user = campaign.User;
        if (campaign.Status != PracticeReminderCampaignStatuses.Scheduled
            || !user.PracticeReminderEmailsEnabled
            || !user.EmailConfirmed
            || string.IsNullOrWhiteSpace(user.Email))
        {
            await CancelIneligibleAsync(delivery, claim, now, cancellationToken);
            return;
        }

        PracticeReminderMetrics.DispatchAttempts.Add(1);
        var openToken = tokenService.CreateOpenToken(
            user.Id,
            campaign.Id,
            TimeSpan.FromDays(options.Value.LinkLifetimeDays));
        var unsubscribeToken = tokenService.CreateUnsubscribeToken(
            user.Id,
            TimeSpan.FromDays(options.Value.UnsubscribeLifetimeDays));
        var practiceUrl = BuildUrl($"/practice/next/{Uri.EscapeDataString(openToken)}");
        var unsubscribeUrl = QueryHelpers.AddQueryString(
            BuildUrl(options.Value.PublicApiBaseUrl, "/users/email-preferences/practice-reminders/unsubscribe"),
            "token",
            unsubscribeToken);
        var content = EmailTemplateBuilder.BuildPracticeReminderEmail(practiceUrl, unsubscribeUrl);
        var message = new AppEmailMessage(
            user.Email,
            "Your next WriteFluency exercise is ready",
            content.HtmlBody,
            content.TextBody,
            AppEmailCategories.PracticeReminder,
            StableMessageIdKey: $"practice-reminder-{delivery.Id:N}",
            Headers: new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["List-Unsubscribe"] = $"<{unsubscribeUrl}>",
                ["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
            });

        try
        {
            await db.Entry(delivery).ReloadAsync(cancellationToken);
            await db.Entry(campaign).ReloadAsync(cancellationToken);
            await db.Entry(user).ReloadAsync(cancellationToken);
            var preSendNow = timeProvider.GetUtcNow();
            if (delivery.Status != PracticeReminderDeliveryStatuses.Processing
                || delivery.ProcessingLeaseToken != claim.LeaseToken)
            {
                return;
            }

            if (!PracticeReminderClaimPolicy.IsWithinSendWindow(delivery.DueAtUtc, preSendNow))
            {
                await ExpireClaimAsync(delivery, claim, preSendNow, cancellationToken);
                return;
            }

            if (!PracticeReminderClaimPolicy.HasActiveLease(delivery.ProcessingLeaseUntilUtc, preSendNow))
            {
                return;
            }

            if (campaign.Status != PracticeReminderCampaignStatuses.Scheduled
                || !user.PracticeReminderEmailsEnabled
                || !user.EmailConfirmed
                || string.IsNullOrWhiteSpace(user.Email))
            {
                await CancelIneligibleAsync(delivery, claim, timeProvider.GetUtcNow(), cancellationToken);
                return;
            }

            message = message with { ToEmail = user.Email };
            await emailSender.SendAsync(message, cancellationToken);

            await using var finalTransaction = await db.Database.BeginTransactionAsync(cancellationToken);
            var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, campaign.UserId, cancellationToken);
            var lockedDelivery = await PracticeReminderDatabaseLocks.LockDeliveryAsync(db, delivery.Id, cancellationToken);
            var lockedCampaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(db, campaign.Id, cancellationToken);
            if (lockedUser is null || lockedDelivery is null || lockedCampaign is null)
            {
                await finalTransaction.RollbackAsync(cancellationToken);
                return;
            }

            if (lockedDelivery.Status != PracticeReminderDeliveryStatuses.Processing
                || lockedDelivery.ProcessingLeaseToken != claim.LeaseToken
                || lockedCampaign.Status != PracticeReminderCampaignStatuses.Scheduled
                || !lockedUser.PracticeReminderEmailsEnabled)
            {
                await finalTransaction.CommitAsync(cancellationToken);
                logger.LogInformation(
                    "Practice reminder delivery {DeliveryId} completed after its claim was cancelled or replaced; preserving current database state",
                    delivery.Id);
                return;
            }

            now = timeProvider.GetUtcNow();
            lockedDelivery.Status = PracticeReminderDeliveryStatuses.Sent;
            lockedDelivery.SentAtUtc = now;
            lockedDelivery.UpdatedAtUtc = now;
            lockedDelivery.ProcessingLeaseToken = null;
            lockedDelivery.ProcessingLeaseUntilUtc = null;
            lockedDelivery.LastError = null;
            lockedCampaign.Status = PracticeReminderCampaignStatuses.Sent;
            lockedCampaign.UpdatedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            await finalTransaction.CommitAsync(cancellationToken);
            PracticeReminderMetrics.Sent.Add(1);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            await RecordFailureAsync(delivery, claim, ex, cancellationToken);
        }
    }

    private async Task RecordFailureAsync(
        PracticeReminderDelivery delivery,
        ClaimedPracticeReminderDelivery claim,
        Exception exception,
        CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var campaign = delivery.Campaign;
        var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, campaign.UserId, cancellationToken);
        var lockedDelivery = await PracticeReminderDatabaseLocks.LockDeliveryAsync(db, delivery.Id, cancellationToken);
        var lockedCampaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(db, campaign.Id, cancellationToken);
        if (lockedUser is null || lockedDelivery is null || lockedCampaign is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return;
        }

        if (lockedDelivery.Status != PracticeReminderDeliveryStatuses.Processing
            || lockedDelivery.ProcessingLeaseToken != claim.LeaseToken
            || lockedCampaign.Status != PracticeReminderCampaignStatuses.Scheduled)
        {
            await transaction.CommitAsync(cancellationToken);
            return;
        }

        var now = timeProvider.GetUtcNow();
        var permanent = exception is SmtpException smtpException
            && (int)smtpException.StatusCode is >= 500 and < 600;
        var retryDelay = PracticeReminderRetryPolicy.GetRetryDelay(
            lockedDelivery.AttemptCount,
            permanent,
            now,
            lockedDelivery.DueAtUtc);

        lockedDelivery.LastError = Truncate(ResolveSafeFailureType(exception), 2000);
        lockedDelivery.ProcessingLeaseToken = null;
        lockedDelivery.ProcessingLeaseUntilUtc = null;
        lockedDelivery.UpdatedAtUtc = now;

        if (retryDelay is not null)
        {
            var nextAttempt = now.Add(retryDelay.Value);
            lockedDelivery.Status = PracticeReminderDeliveryStatuses.Pending;
            lockedDelivery.NextAttemptAtUtc = nextAttempt;
            logger.LogWarning(
                "Practice reminder delivery {DeliveryId} failed on attempt {Attempt}; retry scheduled for {NextAttemptAtUtc}. FailureType={FailureType}",
                lockedDelivery.Id,
                lockedDelivery.AttemptCount,
                nextAttempt,
                ResolveSafeFailureType(exception));
        }
        else
        {
            lockedDelivery.Status = PracticeReminderDeliveryStatuses.Failed;
            lockedDelivery.FailedAtUtc = now;
            lockedCampaign.Status = PracticeReminderCampaignStatuses.Failed;
            lockedCampaign.UpdatedAtUtc = now;
            logger.LogError(
                "Practice reminder delivery {DeliveryId} failed permanently after {AttemptCount} attempts. FailureType={FailureType}",
                lockedDelivery.Id,
                lockedDelivery.AttemptCount,
                permanent ? "smtp_permanent" : "exhausted");
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        if (retryDelay is null)
        {
            PracticeReminderMetrics.Failed.Add(1, new KeyValuePair<string, object?>(
                "failure_type",
                permanent ? "permanent" : "exhausted"));
        }
    }

    private static void RecordTerminalMetrics(int exhaustedCount, int expiredCount)
    {
        if (exhaustedCount > 0)
        {
            PracticeReminderMetrics.Failed.Add(
                exhaustedCount,
                new KeyValuePair<string, object?>("failure_type", "exhausted"));
        }

        if (expiredCount > 0)
        {
            PracticeReminderMetrics.Failed.Add(
                expiredCount,
                new KeyValuePair<string, object?>("failure_type", "expired"));
        }
    }

    private static bool IsReadyForTerminalization(
        PracticeReminderDelivery delivery,
        DateTimeOffset now)
    {
        var isAvailableForRecovery = delivery.Status switch
        {
            PracticeReminderDeliveryStatuses.Pending =>
                delivery.DueAtUtc <= now && delivery.NextAttemptAtUtc <= now,
            PracticeReminderDeliveryStatuses.Processing =>
                delivery.ProcessingLeaseUntilUtc is null || delivery.ProcessingLeaseUntilUtc <= now,
            _ => false
        };

        return isAvailableForRecovery
            && (delivery.AttemptCount >= 3 || delivery.DueAtUtc.AddHours(24) < now);
    }

    private async Task CancelIneligibleAsync(
        PracticeReminderDelivery delivery,
        ClaimedPracticeReminderDelivery claim,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var campaign = delivery.Campaign;
        var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, campaign.UserId, cancellationToken);
        var lockedDelivery = await PracticeReminderDatabaseLocks.LockDeliveryAsync(db, delivery.Id, cancellationToken);
        var lockedCampaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(db, campaign.Id, cancellationToken);
        if (lockedUser is null
            || lockedDelivery is null
            || lockedCampaign is null
            || lockedDelivery.Status != PracticeReminderDeliveryStatuses.Processing
            || lockedDelivery.ProcessingLeaseToken != claim.LeaseToken
            || lockedCampaign.Status != PracticeReminderCampaignStatuses.Scheduled)
        {
            await transaction.CommitAsync(cancellationToken);
            return;
        }

        lockedDelivery.Status = PracticeReminderDeliveryStatuses.Cancelled;
        lockedDelivery.ProcessingLeaseToken = null;
        lockedDelivery.ProcessingLeaseUntilUtc = null;
        lockedDelivery.UpdatedAtUtc = now;
        lockedCampaign.Status = PracticeReminderCampaignStatuses.Cancelled;
        lockedCampaign.CancelledAtUtc = now;
        lockedCampaign.CancellationReason = "not_eligible";
        lockedCampaign.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        PracticeReminderMetrics.Cancelled.Add(1, new KeyValuePair<string, object?>("reason", "not_eligible"));
    }

    private async Task ExpireClaimAsync(
        PracticeReminderDelivery delivery,
        ClaimedPracticeReminderDelivery claim,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var campaign = delivery.Campaign;
        var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, campaign.UserId, cancellationToken);
        var lockedDelivery = await PracticeReminderDatabaseLocks.LockDeliveryAsync(db, delivery.Id, cancellationToken);
        var lockedCampaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(db, campaign.Id, cancellationToken);
        if (lockedUser is null
            || lockedDelivery is null
            || lockedCampaign is null
            || lockedDelivery.Status != PracticeReminderDeliveryStatuses.Processing
            || lockedDelivery.ProcessingLeaseToken != claim.LeaseToken
            || lockedCampaign.Status != PracticeReminderCampaignStatuses.Scheduled
            || PracticeReminderClaimPolicy.IsWithinSendWindow(lockedDelivery.DueAtUtc, now))
        {
            await transaction.CommitAsync(cancellationToken);
            return;
        }

        lockedDelivery.Status = PracticeReminderDeliveryStatuses.Failed;
        lockedDelivery.FailedAtUtc = now;
        lockedDelivery.UpdatedAtUtc = now;
        lockedDelivery.ProcessingLeaseToken = null;
        lockedDelivery.ProcessingLeaseUntilUtc = null;
        lockedDelivery.LastError = DeliveryExpiredError;
        lockedCampaign.Status = PracticeReminderCampaignStatuses.Failed;
        lockedCampaign.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        PracticeReminderMetrics.Failed.Add(
            1,
            new KeyValuePair<string, object?>("failure_type", "expired"));
    }

    private string BuildUrl(string path)
    {
        return BuildUrl(options.Value.WebAppBaseUrl, path);
    }

    private static string BuildUrl(string baseUrl, string path)
    {
        return $"{baseUrl.TrimEnd('/')}/{path.TrimStart('/')}";
    }

    private static string Truncate(string value, int maxLength)
    {
        return value.Length <= maxLength ? value : value[..maxLength];
    }

    private static string ResolveSafeFailureType(Exception exception)
    {
        if (exception is SmtpException smtpException)
        {
            var code = (int)smtpException.StatusCode;
            var classification = code switch
            {
                >= 400 and < 500 => "temporary",
                >= 500 and < 600 => "permanent",
                _ => "unknown"
            };
            return $"smtp_{classification}_{code}";
        }

        return exception.GetType().Name;
    }
}

public sealed record ClaimedPracticeReminderDelivery(Guid DeliveryId, Guid LeaseToken);

internal static class PracticeReminderRetryPolicy
{
    internal static TimeSpan? GetRetryDelay(
        int attemptCount,
        bool permanentFailure,
        DateTimeOffset now,
        DateTimeOffset dueAtUtc)
    {
        if (permanentFailure)
        {
            return null;
        }

        var delay = attemptCount switch
        {
            1 => TimeSpan.FromMinutes(5),
            2 => TimeSpan.FromMinutes(30),
            _ => (TimeSpan?)null
        };

        return delay is not null && now.Add(delay.Value) <= dueAtUtc.AddHours(24)
            ? delay
            : null;
    }
}

internal static class PracticeReminderClaimPolicy
{
    internal static bool IsWithinClaimWindow(
        int attemptCount,
        DateTimeOffset dueAtUtc,
        DateTimeOffset now)
    {
        return attemptCount < 3 && IsWithinSendWindow(dueAtUtc, now);
    }

    internal static bool HasActiveLease(DateTimeOffset? leaseUntilUtc, DateTimeOffset now)
    {
        return leaseUntilUtc is not null && leaseUntilUtc > now;
    }

    internal static bool IsWithinSendWindow(DateTimeOffset dueAtUtc, DateTimeOffset now)
    {
        return now <= dueAtUtc.AddHours(24);
    }
}
