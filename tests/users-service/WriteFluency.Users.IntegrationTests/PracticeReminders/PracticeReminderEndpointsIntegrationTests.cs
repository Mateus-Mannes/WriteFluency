using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Shouldly;
using WriteFluency.Users.IntegrationTests.Infrastructure;
using WriteFluency.Users.WebApi.Data;
using WriteFluency.Users.WebApi.Email;
using WriteFluency.Users.WebApi.Options;
using WriteFluency.Users.WebApi.PracticeReminders;

namespace WriteFluency.Users.IntegrationTests.PracticeReminders;

public sealed class PracticeReminderEndpointsIntegrationTests : IClassFixture<UsersApiIntegrationFixture>
{
    private readonly UsersApiIntegrationFixture _fixture;

    public PracticeReminderEndpointsIntegrationTests(UsersApiIntegrationFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public async Task Schedule_WhenAuthenticated_ShouldOptInAndReplaceCurrentReminder()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-schedule-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);

        var firstId = Guid.NewGuid();
        var firstDueAtUtc = DateTimeOffset.UtcNow.AddHours(23).AddMinutes(50);
        var first = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 102, firstId, firstDueAtUtc));
        first.StatusCode.ShouldBe(HttpStatusCode.OK);
        var firstResponse = await first.Content.ReadFromJsonAsync<SchedulePracticeReminderResponse>();
        firstResponse.ShouldNotBeNull();
        firstResponse!.Status.ShouldBe(PracticeReminderCampaignStatuses.Scheduled);
        firstResponse.DueAtUtc.ShouldBe(firstDueAtUtc, TimeSpan.FromMilliseconds(1));

        var second = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 103, Guid.NewGuid()));
        second.StatusCode.ShouldBe(HttpStatusCode.OK);

        await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var user = await db.Users.SingleAsync(x => x.Email == email);
        user.PracticeReminderEmailsEnabled.ShouldBeTrue();
        var campaigns = await db.PracticeReminderCampaigns
            .Where(x => x.UserId == user.Id)
            .OrderBy(x => x.CreatedAtUtc)
            .ToListAsync();
        campaigns.Count.ShouldBe(2);
        campaigns[0].Status.ShouldBe(PracticeReminderCampaignStatuses.Cancelled);
        campaigns[0].CancellationReason.ShouldBe("replaced");
        campaigns[1].Status.ShouldBe(PracticeReminderCampaignStatuses.Scheduled);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(49)]
    public async Task Schedule_WhenSelectedTimeIsOutsideAllowedWindow_ShouldReject(int hoursFromNow)
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-invalid-time-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);

        var response = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 102, Guid.NewGuid(), DateTimeOffset.UtcNow.AddHours(hoursFromNow)));

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Activity_ShouldCancelPendingReminder()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-activity-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        var response = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/practice-reminders/activity",
            new { ExerciseId = 999L });

        response.StatusCode.ShouldBe(HttpStatusCode.NoContent);
        var campaign = await GetLatestCampaignAsync(email);
        campaign.Status.ShouldBe(PracticeReminderCampaignStatuses.Cancelled);
        campaign.CancellationReason.ShouldBe("exercise_started");
    }

    [Fact]
    public async Task ConcurrentSchedules_ShouldBothSucceedAndLeaveOneActiveReminder()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-concurrent-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);

        var firstTask = SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 102, Guid.NewGuid()));
        var secondTask = SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 103, Guid.NewGuid()));

        var responses = await Task.WhenAll(firstTask, secondTask);

        responses.All(x => x.IsSuccessStatusCode).ShouldBeTrue();
        await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var user = await db.Users.SingleAsync(x => x.Email == email);
        var campaigns = await db.PracticeReminderCampaigns.Where(x => x.UserId == user.Id).ToListAsync();
        campaigns.Count.ShouldBe(2);
        campaigns.Count(x => x.Status == PracticeReminderCampaignStatuses.Scheduled).ShouldBe(1);
        campaigns.Count(x => x.Status == PracticeReminderCampaignStatuses.Cancelled).ShouldBe(1);
    }

    [Fact]
    public async Task ConcurrentScheduleAndPreferenceDisable_ShouldLeaveConsistentState()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-concurrent-disable-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);

        for (var iteration = 0; iteration < 5; iteration++)
        {
            var scheduleTask = SendJsonWithAllowedOriginAsync(
                client,
                HttpMethod.Put,
                "/users/practice-reminders/current",
                SchedulePayload(101, 200 + iteration, Guid.NewGuid()));
            var disableTask = SendJsonWithAllowedOriginAsync(
                client,
                HttpMethod.Put,
                "/users/email-preferences/practice-reminders",
                new { Enabled = false });

            var responses = await Task.WhenAll(scheduleTask, disableTask);
            responses.All(x => x.IsSuccessStatusCode).ShouldBeTrue();

            await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var user = await db.Users.AsNoTracking().SingleAsync(x => x.Email == email);
            var activeCampaignCount = await db.PracticeReminderCampaigns.CountAsync(x =>
                x.UserId == user.Id && x.Status == PracticeReminderCampaignStatuses.Scheduled);

            activeCampaignCount.ShouldBe(user.PracticeReminderEmailsEnabled ? 1 : 0);
        }
    }

    [Fact]
    public async Task Unsubscribe_ShouldRequireSignedTokenButNotOriginHeader()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-unsubscribe-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        string token;
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var user = await db.Users.SingleAsync(x => x.Email == email);
            var tokenService = scope.ServiceProvider.GetRequiredService<PracticeReminderTokenService>();
            token = tokenService.CreateUnsubscribeToken(user.Id, TimeSpan.FromDays(365));
        }

        var get = await client.GetAsync(QueryHelpers.AddQueryString(
            "/users/email-preferences/practice-reminders/unsubscribe",
            "token",
            token));
        get.StatusCode.ShouldBe(HttpStatusCode.OK);
        get.Headers.CacheControl!.NoStore.ShouldBeTrue();
        get.Headers.GetValues("Referrer-Policy").Single().ShouldBe("no-referrer");
        (await GetLatestCampaignAsync(email)).Status.ShouldBe(PracticeReminderCampaignStatuses.Scheduled);

        var unsubscribeUri = QueryHelpers.AddQueryString(
            "/users/email-preferences/practice-reminders/unsubscribe",
            "token",
            token);
        using var request = new HttpRequestMessage(HttpMethod.Post, unsubscribeUri)
        {
            Content = new StringContent(string.Empty)
        };
        var response = await client.SendAsync(request);

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        response.Headers.CacheControl!.NoStore.ShouldBeTrue();
        response.Headers.GetValues("Referrer-Policy").Single().ShouldBe("no-referrer");
        var campaign = await GetLatestCampaignAsync(email);
        campaign.Status.ShouldBe(PracticeReminderCampaignStatuses.Cancelled);
        campaign.CancellationReason.ShouldBe("unsubscribed");
        await using var verificationScope = _fixture.Factory.Services.CreateAsyncScope();
        var verificationDb = verificationScope.ServiceProvider.GetRequiredService<UsersDbContext>();
        (await verificationDb.Users.SingleAsync(x => x.Email == email)).PracticeReminderEmailsEnabled.ShouldBeFalse();
    }

    [Fact]
    public async Task Dispatcher_ShouldClaimDueDeliveryOnceAndSendLifecycleEmail()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-dispatch-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries
                .OrderByDescending(x => x.CreatedAtUtc)
                .FirstAsync();
            delivery.DueAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            delivery.NextAttemptAtUtc = delivery.DueAtUtc;
            await db.SaveChangesAsync();
        }

        ClaimedPracticeReminderDelivery claim;
        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            var dispatcher = scope.ServiceProvider.GetRequiredService<PracticeReminderDispatchService>();
            var nextClaim = await dispatcher.ClaimNextDueAsync(CancellationToken.None);
            nextClaim.ShouldNotBeNull();
            claim = nextClaim!;
        }

        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            var dispatcher = scope.ServiceProvider.GetRequiredService<PracticeReminderDispatchService>();
            await dispatcher.ProcessClaimAsync(claim, CancellationToken.None);
        }

        var emailMessage = _fixture.EmailSender.FindLastBySubjectContains("next WriteFluency exercise");
        emailMessage.ShouldNotBeNull();
        emailMessage!.Category.ShouldBe("practice_reminder");
        emailMessage.StableMessageIdKey.ShouldStartWith("practice-reminder-");
        emailMessage.Headers!["List-Unsubscribe"].ShouldContain("https://localhost:7237/users/");
        emailMessage.Headers["List-Unsubscribe-Post"].ShouldBe("List-Unsubscribe=One-Click");

        await using var verificationScope = _fixture.Factory.Services.CreateAsyncScope();
        var verificationDb = verificationScope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var sent = await verificationDb.PracticeReminderDeliveries.SingleAsync(x => x.Id == claim.DeliveryId);
        sent.Status.ShouldBe(PracticeReminderDeliveryStatuses.Sent);
        sent.AttemptCount.ShouldBe(1);
    }

    [Fact]
    public async Task Dispatcher_ClaimAfterCleanup_ShouldUseRefreshedTimeForFullLease()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-refreshed-lease-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var campaign = await GetLatestCampaignAsync(email);

        var initialNow = new DateTimeOffset(2026, 8, 5, 12, 0, 0, TimeSpan.Zero);
        var claimNow = initialNow.AddMinutes(10);
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries.SingleAsync(x => x.CampaignId == campaign.Id);
            delivery.DueAtUtc = claimNow.AddMinutes(-1);
            delivery.NextAttemptAtUtc = delivery.DueAtUtc;
            await db.SaveChangesAsync();
        }

        ClaimedPracticeReminderDelivery? claim;
        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            var timeProvider = new SequenceTimeProvider(initialNow, claimNow);
            claim = await CreateDispatcher(scope.ServiceProvider, timeProvider)
                .ClaimNextDueAsync(CancellationToken.None);
        }

        claim.ShouldNotBeNull();
        await using (var verificationScope = _fixture.Factory.Services.CreateAsyncScope())
        {
            var verificationDb = verificationScope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var claimed = await verificationDb.PracticeReminderDeliveries.SingleAsync(x => x.Id == claim!.DeliveryId);
            claimed.ProcessingLeaseUntilUtc.ShouldBe(claimNow.AddMinutes(5));
            claimed.UpdatedAtUtc.ShouldBe(claimNow);
        }

        var activity = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/practice-reminders/activity",
            new { ExerciseId = 999L });
        activity.StatusCode.ShouldBe(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Dispatcher_ProcessClaimAfterSendCutoff_ShouldExpireWithoutSending()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-expired-before-process-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var campaign = await GetLatestCampaignAsync(email);

        var cutoff = new DateTimeOffset(2026, 8, 5, 12, 0, 0, TimeSpan.Zero);
        var claim = await SetProcessingDeliveryAsync(campaign.Id, cutoff);

        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var timeProvider = new SequenceTimeProvider(cutoff.AddTicks(1));
            await CreateDispatcher(scope.ServiceProvider, timeProvider)
                .ProcessClaimAsync(claim, CancellationToken.None);
        }

        _fixture.EmailSender.FindLastBySubjectContains("next WriteFluency exercise").ShouldBeNull();
        await AssertTerminalDeliveryAsync(claim.DeliveryId, "delivery_expired");
    }

    [Fact]
    public async Task Dispatcher_WhenSendCutoffPassesBeforeFinalCheck_ShouldExpireWithoutSending()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-expired-before-send-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var campaign = await GetLatestCampaignAsync(email);

        var cutoff = new DateTimeOffset(2026, 8, 5, 13, 0, 0, TimeSpan.Zero);
        var claim = await SetProcessingDeliveryAsync(campaign.Id, cutoff);

        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var timeProvider = new SequenceTimeProvider(
                cutoff,
                cutoff,
                cutoff,
                cutoff.AddTicks(1));
            await CreateDispatcher(scope.ServiceProvider, timeProvider)
                .ProcessClaimAsync(claim, CancellationToken.None);
        }

        _fixture.EmailSender.FindLastBySubjectContains("next WriteFluency exercise").ShouldBeNull();
        await AssertTerminalDeliveryAsync(claim.DeliveryId, "delivery_expired");
    }

    [Fact]
    public async Task Dispatcher_ShouldReclaimOnlyAnExpiredLease()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-expired-lease-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        Guid deliveryId;
        var originalLease = Guid.NewGuid();
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries
                .OrderByDescending(x => x.CreatedAtUtc)
                .FirstAsync();
            deliveryId = delivery.Id;
            delivery.Status = PracticeReminderDeliveryStatuses.Processing;
            delivery.AttemptCount = 1;
            delivery.ProcessingLeaseToken = originalLease;
            delivery.ProcessingLeaseUntilUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        }

        ClaimedPracticeReminderDelivery? claim;
        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            claim = await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ClaimNextDueAsync(CancellationToken.None);
        }

        claim.ShouldNotBeNull();
        claim!.DeliveryId.ShouldBe(deliveryId);
        claim.LeaseToken.ShouldNotBe(originalLease);
        await using var verificationScope = _fixture.Factory.Services.CreateAsyncScope();
        var verificationDb = verificationScope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var reclaimed = await verificationDb.PracticeReminderDeliveries.SingleAsync(x => x.Id == deliveryId);
        reclaimed.AttemptCount.ShouldBe(2);
        reclaimed.ProcessingLeaseUntilUtc.ShouldNotBeNull();
        reclaimed.ProcessingLeaseUntilUtc.Value.ShouldBeGreaterThan(DateTimeOffset.UtcNow);
    }

    [Fact]
    public async Task Dispatcher_ConcurrentWorkers_ShouldClaimSingleDueDeliveryOnlyOnce()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-concurrent-claim-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries
                .OrderByDescending(x => x.CreatedAtUtc)
                .FirstAsync();
            delivery.DueAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            delivery.NextAttemptAtUtc = delivery.DueAtUtc;
            await db.SaveChangesAsync();
        }

        var start = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task<ClaimedPracticeReminderDelivery?> ClaimAsync()
        {
            await start.Task;
            await using var scope = _fixture.Factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ClaimNextDueAsync(CancellationToken.None);
        }

        var first = ClaimAsync();
        var second = ClaimAsync();
        start.SetResult(true);
        var claims = await Task.WhenAll(first, second);

        claims.Count(x => x is not null).ShouldBe(1);
        claims.Single(x => x is not null)!.LeaseToken.ShouldNotBe(Guid.Empty);
    }

    [Fact]
    public async Task Dispatcher_ShouldTerminalizeExhaustedAndExpiredDeliveries()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-terminal-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var exhaustedCampaign = await GetLatestCampaignAsync(email);

        Guid exhaustedDeliveryId;
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries.SingleAsync(x => x.CampaignId == exhaustedCampaign.Id);
            exhaustedDeliveryId = delivery.Id;
            delivery.Status = PracticeReminderDeliveryStatuses.Processing;
            delivery.AttemptCount = 3;
            delivery.ProcessingLeaseToken = Guid.NewGuid();
            delivery.ProcessingLeaseUntilUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        }

        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            (await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ClaimNextDueAsync(CancellationToken.None)).ShouldBeNull();
        }

        await AssertTerminalDeliveryAsync(exhaustedDeliveryId, "retry_attempts_exhausted");

        await ScheduleAsync(client);
        var expiredCampaign = await GetLatestCampaignAsync(email);
        Guid expiredDeliveryId;
        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries.SingleAsync(x => x.CampaignId == expiredCampaign.Id);
            expiredDeliveryId = delivery.Id;
            delivery.DueAtUtc = DateTimeOffset.UtcNow.AddHours(-25);
            delivery.NextAttemptAtUtc = delivery.DueAtUtc;
            await db.SaveChangesAsync();
        }

        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            (await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ClaimNextDueAsync(CancellationToken.None)).ShouldBeNull();
        }

        await AssertTerminalDeliveryAsync(expiredDeliveryId, "delivery_expired");
    }

    [Fact]
    public async Task Dispatcher_WhenActivityCancelsDuringSmtp_ShouldPreserveCancelledState()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-cancel-during-send-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);

        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var delivery = await db.PracticeReminderDeliveries
                .OrderByDescending(x => x.CreatedAtUtc)
                .FirstAsync();
            delivery.DueAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            delivery.NextAttemptAtUtc = delivery.DueAtUtc;
            await db.SaveChangesAsync();
        }

        ClaimedPracticeReminderDelivery claim;
        await using (var scope = _fixture.Factory.Services.CreateAsyncScope())
        {
            claim = (await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ClaimNextDueAsync(CancellationToken.None))!;
            claim.ShouldNotBeNull();
        }

        async Task ProcessAsync()
        {
            await using var scope = _fixture.Factory.Services.CreateAsyncScope();
            await scope.ServiceProvider
                .GetRequiredService<PracticeReminderDispatchService>()
                .ProcessClaimAsync(claim, CancellationToken.None);
        }

        _fixture.EmailSender.BlockNextStructuredSend();
        var processTask = ProcessAsync();
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await _fixture.EmailSender.WaitForBlockedSendAsync(timeout.Token);
            var activity = await SendJsonWithAllowedOriginAsync(
                client,
                HttpMethod.Post,
                "/users/practice-reminders/activity",
                new { ExerciseId = 999L });
            activity.StatusCode.ShouldBe(HttpStatusCode.NoContent);
        }
        finally
        {
            _fixture.EmailSender.ReleaseBlockedSend();
        }

        await processTask;
        await using var verificationScope = _fixture.Factory.Services.CreateAsyncScope();
        var verificationDb = verificationScope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var deliveryAfterSend = await verificationDb.PracticeReminderDeliveries.SingleAsync(x => x.Id == claim.DeliveryId);
        var campaignAfterSend = await verificationDb.PracticeReminderCampaigns.SingleAsync(x => x.Id == deliveryAfterSend.CampaignId);
        deliveryAfterSend.Status.ShouldBe(PracticeReminderDeliveryStatuses.Cancelled);
        deliveryAfterSend.SentAtUtc.ShouldBeNull();
        campaignAfterSend.Status.ShouldBe(PracticeReminderCampaignStatuses.Cancelled);
        campaignAfterSend.CancellationReason.ShouldBe("exercise_started");
    }

    [Fact]
    public async Task Open_ShouldRejectTokenBelongingToAnotherAccount()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var firstClient = _fixture.CreateClient();
        var firstEmail = $"reminder-open-owner-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(firstClient, firstEmail);
        await ScheduleAsync(firstClient);
        var campaign = await GetLatestCampaignAsync(firstEmail);

        string token;
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var user = await db.Users.SingleAsync(x => x.Email == firstEmail);
            token = scope.ServiceProvider.GetRequiredService<PracticeReminderTokenService>()
                .CreateOpenToken(user.Id, campaign.Id, TimeSpan.FromDays(14));
        }

        using var secondClient = _fixture.CreateClient();
        await RegisterConfirmAndLoginAsync(
            secondClient,
            $"reminder-open-other-{Guid.NewGuid():N}@writefluency.test");
        var response = await SendJsonWithAllowedOriginAsync(
            secondClient,
            HttpMethod.Post,
            "/users/practice-reminders/open",
            new { Token = token });

        response.StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Open_WithValidToken_ShouldReturnReminderContextAndRecordClick()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-open-valid-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var campaign = await GetLatestCampaignAsync(email);

        string token;
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var user = await db.Users.SingleAsync(x => x.Email == email);
            token = scope.ServiceProvider.GetRequiredService<PracticeReminderTokenService>()
                .CreateOpenToken(user.Id, campaign.Id, TimeSpan.FromDays(14));
        }

        var response = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/practice-reminders/open",
            new { Token = token });

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        var context = await response.Content.ReadFromJsonAsync<OpenPracticeReminderResponse>();
        context.ShouldNotBeNull();
        context!.ReminderId.ShouldBe(campaign.Id);
        context.SourceExerciseId.ShouldBe(campaign.SourceExerciseId);
        context.RecommendedExerciseId.ShouldBe(campaign.RecommendedExerciseId);
        (await GetLatestCampaignAsync(email)).ClickedAtUtc.ShouldNotBeNull();
    }

    [Fact]
    public async Task Open_WithExpiredToken_ShouldReturnGone()
    {
        if (!_fixture.IsAvailable) return;
        await _fixture.ResetAsync();
        using var client = _fixture.CreateClient();
        var email = $"reminder-open-expired-{Guid.NewGuid():N}@writefluency.test";
        await RegisterConfirmAndLoginAsync(client, email);
        await ScheduleAsync(client);
        var campaign = await GetLatestCampaignAsync(email);

        string token;
        await using (var scope = _fixture.Factory!.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
            var user = await db.Users.SingleAsync(x => x.Email == email);
            token = scope.ServiceProvider.GetRequiredService<PracticeReminderTokenService>()
                .CreateOpenToken(user.Id, campaign.Id, TimeSpan.FromSeconds(-1));
        }

        var response = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/practice-reminders/open",
            new { Token = token });

        response.StatusCode.ShouldBe(HttpStatusCode.Gone);
    }

    private async Task ScheduleAsync(HttpClient client)
    {
        var response = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Put,
            "/users/practice-reminders/current",
            SchedulePayload(101, 102, Guid.NewGuid()));
        response.EnsureSuccessStatusCode();
    }

    private async Task<PracticeReminderCampaign> GetLatestCampaignAsync(string email)
    {
        await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var user = await db.Users.SingleAsync(x => x.Email == email);
        return await db.PracticeReminderCampaigns
            .AsNoTracking()
            .Where(x => x.UserId == user.Id)
            .OrderByDescending(x => x.CreatedAtUtc)
            .FirstAsync();
    }

    private async Task AssertTerminalDeliveryAsync(Guid deliveryId, string expectedError)
    {
        await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var delivery = await db.PracticeReminderDeliveries
            .Include(x => x.Campaign)
            .SingleAsync(x => x.Id == deliveryId);
        delivery.Status.ShouldBe(PracticeReminderDeliveryStatuses.Failed);
        delivery.LastError.ShouldBe(expectedError);
        delivery.ProcessingLeaseToken.ShouldBeNull();
        delivery.ProcessingLeaseUntilUtc.ShouldBeNull();
        delivery.Campaign.Status.ShouldBe(PracticeReminderCampaignStatuses.Failed);
    }

    private async Task<ClaimedPracticeReminderDelivery> SetProcessingDeliveryAsync(
        Guid campaignId,
        DateTimeOffset cutoff)
    {
        await using var scope = _fixture.Factory!.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<UsersDbContext>();
        var delivery = await db.PracticeReminderDeliveries.SingleAsync(x => x.CampaignId == campaignId);
        var leaseToken = Guid.NewGuid();
        delivery.DueAtUtc = cutoff.AddHours(-24);
        delivery.NextAttemptAtUtc = delivery.DueAtUtc;
        delivery.Status = PracticeReminderDeliveryStatuses.Processing;
        delivery.AttemptCount = 1;
        delivery.ProcessingLeaseToken = leaseToken;
        delivery.ProcessingLeaseUntilUtc = cutoff.AddMinutes(5);
        await db.SaveChangesAsync();
        return new ClaimedPracticeReminderDelivery(delivery.Id, leaseToken);
    }

    private static PracticeReminderDispatchService CreateDispatcher(
        IServiceProvider services,
        TimeProvider timeProvider)
    {
        return new PracticeReminderDispatchService(
            services.GetRequiredService<UsersDbContext>(),
            services.GetRequiredService<IAppEmailSender>(),
            new PracticeReminderTokenService(
                services.GetRequiredService<IDataProtectionProvider>(),
                timeProvider),
            services.GetRequiredService<IOptions<PracticeReminderOptions>>(),
            timeProvider,
            NullLogger<PracticeReminderDispatchService>.Instance);
    }

    private async Task RegisterConfirmAndLoginAsync(HttpClient client, string email)
    {
        const string password = "Passw0rd!123";
        var register = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/auth/register",
            new { Email = email, Password = password });
        register.EnsureSuccessStatusCode();

        var confirmationEmail = _fixture.EmailSender.FindLastBySubjectContains("Confirm your WriteFluency email");
        confirmationEmail.ShouldNotBeNull();
        var confirmationUri = new Uri(ExtractHref(confirmationEmail!.HtmlBody), UriKind.Absolute);
        var query = QueryHelpers.ParseQuery(confirmationUri.Query);
        var confirmUrl = QueryHelpers.AddQueryString("/users/auth/confirmEmail", new Dictionary<string, string?>
        {
            ["userId"] = query["userId"].ToString(),
            ["code"] = query["code"].ToString()
        });
        (await client.GetAsync(confirmUrl)).EnsureSuccessStatusCode();

        var login = await SendJsonWithAllowedOriginAsync(
            client,
            HttpMethod.Post,
            "/users/auth/login?useCookies=true",
            new { Email = email, Password = password });
        login.EnsureSuccessStatusCode();
    }

    private static object SchedulePayload(
        long sourceId,
        long recommendedId,
        Guid recommendationId,
        DateTimeOffset? dueAtUtc = null) => new
    {
        SourceExerciseId = sourceId,
        RecommendedExerciseId = recommendedId,
        RecommendationId = recommendationId,
        AlgorithmVersion = "next-exercise-v1",
        DueAtUtc = dueAtUtc ?? DateTimeOffset.UtcNow.AddHours(23).AddMinutes(50)
    };

    private static async Task<HttpResponseMessage> SendJsonWithAllowedOriginAsync(
        HttpClient client,
        HttpMethod method,
        string requestUri,
        object payload)
    {
        using var request = new HttpRequestMessage(method, requestUri)
        {
            Content = JsonContent.Create(payload)
        };
        request.Headers.TryAddWithoutValidation("Origin", "http://localhost:4200");
        return await client.SendAsync(request);
    }

    private static string ExtractHref(string html)
    {
        var match = Regex.Match(html, "href=\"([^\"]+)\"", RegexOptions.IgnoreCase);
        match.Success.ShouldBeTrue("Expected a confirmation link in the email body");
        return WebUtility.HtmlDecode(match.Groups[1].Value);
    }

    private sealed class SequenceTimeProvider(params DateTimeOffset[] utcNowValues) : TimeProvider
    {
        private readonly Queue<DateTimeOffset> _utcNowValues = new(utcNowValues);
        private DateTimeOffset _lastValue = utcNowValues.Last();

        public override DateTimeOffset GetUtcNow()
        {
            if (_utcNowValues.Count > 0)
            {
                _lastValue = _utcNowValues.Dequeue();
            }

            return _lastValue;
        }
    }
}
