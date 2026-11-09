using System.Security.Claims;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using WriteFluency.Users.WebApi.Data;

namespace WriteFluency.Users.WebApi.PracticeReminders;

public static class PracticeReminderEndpointExtensions
{
    public static IEndpointRouteBuilder MapPracticeReminderEndpoints(this IEndpointRouteBuilder app)
    {
        var reminders = app.MapGroup("/practice-reminders").WithTags("Practice reminders");
        reminders.MapGet("/current", GetCurrentAsync).RequireAuthorization();
        reminders.MapPut("/current", ScheduleAsync).RequireAuthorization();
        reminders.MapDelete("/current", CancelCurrentAsync).RequireAuthorization();
        reminders.MapPost("/activity", RecordActivityAsync).RequireAuthorization();
        reminders.MapPost("/open", OpenAsync).RequireAuthorization();

        app.MapGet("/email-preferences/practice-reminders", GetPreferencesAsync)
            .WithTags("Practice reminders")
            .RequireAuthorization();
        app.MapPut("/email-preferences/practice-reminders", UpdatePreferencesAsync)
            .WithTags("Practice reminders")
            .RequireAuthorization();
        app.MapGet("/email-preferences/practice-reminders/unsubscribe", GetUnsubscribeConfirmation)
            .WithTags("Practice reminders");
        app.MapPost("/email-preferences/practice-reminders/unsubscribe", UnsubscribeAsync)
            .WithTags("Practice reminders");

        return app;
    }

    private static async Task<IResult> GetCurrentAsync(
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        UsersDbContext db,
        CancellationToken cancellationToken)
    {
        var user = await userManager.GetUserAsync(principal);
        if (user is null || !user.EmailConfirmed)
        {
            return Results.Unauthorized();
        }

        var campaign = await db.PracticeReminderCampaigns
            .AsNoTracking()
            .Where(x => x.UserId == user.Id && x.Status == PracticeReminderCampaignStatuses.Scheduled)
            .OrderByDescending(x => x.CreatedAtUtc)
            .Select(x => new PracticeReminderCurrentResponse(
                x.Id,
                x.Deliveries.OrderBy(d => d.Sequence).Select(d => d.DueAtUtc).First(),
                x.Status,
                x.SourceExerciseId,
                x.RecommendedExerciseId,
                x.RecommendationId,
                x.AlgorithmVersion))
            .SingleOrDefaultAsync(cancellationToken);

        return campaign is null ? Results.NoContent() : Results.Ok(campaign);
    }

    private static async Task<IResult> ScheduleAsync(
        [FromBody] SchedulePracticeReminderRequest? request,
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var validation = ValidateScheduleRequest(request, now);
        if (validation is not null)
        {
            return validation;
        }

        var user = await userManager.GetUserAsync(principal);
        if (user is null || !user.EmailConfirmed || string.IsNullOrWhiteSpace(user.Email))
        {
            return Results.Unauthorized();
        }

        var dueAtUtc = request!.DueAtUtc.ToUniversalTime();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, user.Id, cancellationToken);
        if (lockedUser is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return Results.Unauthorized();
        }

        var replaced = await CancelActiveCampaignsAsync(db, user.Id, "replaced", now, cancellationToken);

        lockedUser.PracticeReminderEmailsEnabled = true;
        lockedUser.PracticeReminderEmailsUpdatedAtUtc = now;

        var campaign = new PracticeReminderCampaign
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            SourceExerciseId = request!.SourceExerciseId,
            RecommendedExerciseId = request.RecommendedExerciseId,
            RecommendationId = request.RecommendationId,
            AlgorithmVersion = request.AlgorithmVersion.Trim(),
            Status = PracticeReminderCampaignStatuses.Scheduled,
            OptedInAtUtc = now,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        campaign.Deliveries.Add(new PracticeReminderDelivery
        {
            Id = Guid.NewGuid(),
            CampaignId = campaign.Id,
            Sequence = 1,
            DueAtUtc = dueAtUtc,
            NextAttemptAtUtc = dueAtUtc,
            Status = PracticeReminderDeliveryStatuses.Pending,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        });

        db.PracticeReminderCampaigns.Add(campaign);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        PracticeReminderMetrics.Scheduled.Add(1);
        if (replaced > 0)
        {
            PracticeReminderMetrics.Cancelled.Add(replaced, new KeyValuePair<string, object?>("reason", "replaced"));
        }

        return Results.Ok(new SchedulePracticeReminderResponse(campaign.Id, dueAtUtc, campaign.Status));
    }

    private static async Task<IResult> CancelCurrentAsync(
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        var user = await userManager.GetUserAsync(principal);
        if (user is null)
        {
            return Results.Unauthorized();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        if (await PracticeReminderDatabaseLocks.LockUserAsync(db, user.Id, cancellationToken) is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return Results.Unauthorized();
        }

        var cancelled = await CancelActiveCampaignsAsync(
            db,
            user.Id,
            "user_cancelled",
            timeProvider.GetUtcNow(),
            cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        if (cancelled > 0)
        {
            PracticeReminderMetrics.Cancelled.Add(cancelled, new KeyValuePair<string, object?>("reason", "user_cancelled"));
        }

        return Results.NoContent();
    }

    private static async Task<IResult> RecordActivityAsync(
        [FromBody] PracticeReminderActivityRequest? request,
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        if (request is null || request.ExerciseId <= 0)
        {
            return Results.BadRequest(new { Error = "invalid_exercise_id" });
        }

        var user = await userManager.GetUserAsync(principal);
        if (user is null)
        {
            return Results.Unauthorized();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        if (await PracticeReminderDatabaseLocks.LockUserAsync(db, user.Id, cancellationToken) is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return Results.Unauthorized();
        }

        var cancelled = await CancelActiveCampaignsAsync(
            db,
            user.Id,
            "exercise_started",
            timeProvider.GetUtcNow(),
            cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        if (cancelled > 0)
        {
            PracticeReminderMetrics.Cancelled.Add(cancelled, new KeyValuePair<string, object?>("reason", "exercise_started"));
        }

        return Results.NoContent();
    }

    private static async Task<IResult> OpenAsync(
        [FromBody] OpenPracticeReminderRequest? request,
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        PracticeReminderTokenService tokenService,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        var token = tokenService.ReadOpenToken(request?.Token);
        if (token.Status == PracticeReminderTokenStatus.Invalid)
        {
            return Results.BadRequest(new { Error = "invalid_reminder_token" });
        }

        if (token.Status == PracticeReminderTokenStatus.Expired)
        {
            return Results.Json(new { Error = "expired_reminder_token" }, statusCode: StatusCodes.Status410Gone);
        }

        var user = await userManager.GetUserAsync(principal);
        if (user is null)
        {
            return Results.Unauthorized();
        }

        if (!string.Equals(user.Id, token.Payload!.UserId, StringComparison.Ordinal))
        {
            return Results.Forbid();
        }

        var campaign = await db.PracticeReminderCampaigns
            .SingleOrDefaultAsync(x => x.Id == token.Payload.CampaignId, cancellationToken);
        if (campaign is null || !string.Equals(campaign.UserId, user.Id, StringComparison.Ordinal))
        {
            return Results.BadRequest(new { Error = "invalid_reminder_token" });
        }

        campaign.ClickedAtUtc ??= timeProvider.GetUtcNow();
        campaign.UpdatedAtUtc = timeProvider.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);

        return Results.Ok(new OpenPracticeReminderResponse(
            campaign.Id,
            campaign.SourceExerciseId,
            campaign.RecommendedExerciseId,
            campaign.RecommendationId,
            campaign.AlgorithmVersion));
    }

    private static async Task<IResult> GetPreferencesAsync(
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager)
    {
        var user = await userManager.GetUserAsync(principal);
        return user is null
            ? Results.Unauthorized()
            : Results.Ok(new PracticeReminderPreferencesResponse(
                user.PracticeReminderEmailsEnabled,
                user.PracticeReminderEmailsUpdatedAtUtc));
    }

    private static async Task<IResult> UpdatePreferencesAsync(
        [FromBody] UpdatePracticeReminderPreferencesRequest? request,
        ClaimsPrincipal principal,
        UserManager<ApplicationUser> userManager,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        if (request is null)
        {
            return Results.BadRequest(new { Error = "invalid_preferences" });
        }

        var user = await userManager.GetUserAsync(principal);
        if (user is null)
        {
            return Results.Unauthorized();
        }

        var now = timeProvider.GetUtcNow();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var lockedUser = await PracticeReminderDatabaseLocks.LockUserAsync(db, user.Id, cancellationToken);
        if (lockedUser is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return Results.Unauthorized();
        }

        lockedUser.PracticeReminderEmailsEnabled = request.Enabled;
        lockedUser.PracticeReminderEmailsUpdatedAtUtc = now;

        var cancelled = 0;
        if (!request.Enabled)
        {
            cancelled = await CancelActiveCampaignsAsync(db, user.Id, "preference_disabled", now, cancellationToken);
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        if (cancelled > 0)
        {
            PracticeReminderMetrics.Cancelled.Add(cancelled, new KeyValuePair<string, object?>("reason", "preference_disabled"));
        }

        return Results.Ok(new PracticeReminderPreferencesResponse(request.Enabled, now));
    }

    private static async Task<IResult> UnsubscribeAsync(
        [FromQuery] string? token,
        HttpResponse response,
        PracticeReminderTokenService tokenService,
        UsersDbContext db,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        SetSensitiveTokenResponseHeaders(response);
        var tokenResult = tokenService.ReadUnsubscribeToken(token);
        if (tokenResult.Status == PracticeReminderTokenStatus.Invalid)
        {
            return Results.BadRequest(new { Error = "invalid_unsubscribe_token" });
        }

        if (tokenResult.Status == PracticeReminderTokenStatus.Expired)
        {
            return Results.Json(new { Error = "expired_unsubscribe_token" }, statusCode: StatusCodes.Status410Gone);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var user = await PracticeReminderDatabaseLocks.LockUserAsync(db, tokenResult.Payload!.UserId, cancellationToken);
        if (user is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return Results.BadRequest(new { Error = "invalid_unsubscribe_token" });
        }

        var now = timeProvider.GetUtcNow();
        user.PracticeReminderEmailsEnabled = false;
        user.PracticeReminderEmailsUpdatedAtUtc = now;
        var cancelled = await CancelActiveCampaignsAsync(db, user.Id, "unsubscribed", now, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        PracticeReminderMetrics.Unsubscribed.Add(1);
        if (cancelled > 0)
        {
            PracticeReminderMetrics.Cancelled.Add(cancelled, new KeyValuePair<string, object?>("reason", "unsubscribed"));
        }

        return Results.Ok(new { Unsubscribed = true });
    }

    private static IResult GetUnsubscribeConfirmation(
        [FromQuery] string? token,
        HttpResponse response,
        PracticeReminderTokenService tokenService)
    {
        SetSensitiveTokenResponseHeaders(response);
        var tokenResult = tokenService.ReadUnsubscribeToken(token);
        if (tokenResult.Status == PracticeReminderTokenStatus.Invalid)
        {
            return Results.BadRequest(new { Error = "invalid_unsubscribe_token" });
        }

        if (tokenResult.Status == PracticeReminderTokenStatus.Expired)
        {
            return Results.Json(new { Error = "expired_unsubscribe_token" }, statusCode: StatusCodes.Status410Gone);
        }

        var encodedToken = System.Net.WebUtility.HtmlEncode(token ?? string.Empty);
        var html = $$"""
                     <!doctype html>
                     <html lang="en">
                     <head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Practice reminder preferences</title></head>
                     <body style="font-family:system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;line-height:1.5">
                       <h1>Stop practice reminders?</h1>
                       <p>You will no longer receive WriteFluency practice reminder emails.</p>
                       <form method="post" action="/users/email-preferences/practice-reminders/unsubscribe?token={{encodedToken}}">
                         <button type="submit" style="padding:10px 16px">Unsubscribe</button>
                       </form>
                     </body>
                     </html>
                     """;
        return Results.Content(html, "text/html; charset=utf-8");
    }

    private static void SetSensitiveTokenResponseHeaders(HttpResponse response)
    {
        response.Headers.CacheControl = "no-store";
        response.Headers["Referrer-Policy"] = "no-referrer";
    }

    private static IResult? ValidateScheduleRequest(
        SchedulePracticeReminderRequest? request,
        DateTimeOffset now)
    {
        if (request is null
            || request.SourceExerciseId <= 0
            || request.RecommendedExerciseId <= 0
            || request.RecommendationId == Guid.Empty
            || string.IsNullOrWhiteSpace(request.AlgorithmVersion)
            || request.AlgorithmVersion.Trim().Length > 100
            || request.DueAtUtc < now.AddMinutes(5)
            || request.DueAtUtc > now.AddHours(48))
        {
            return Results.BadRequest(new { Error = "invalid_practice_reminder" });
        }

        return null;
    }

    internal static async Task<int> CancelActiveCampaignsAsync(
        UsersDbContext db,
        string userId,
        string reason,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var campaigns = await db.PracticeReminderCampaigns
            .Include(x => x.Deliveries)
            .Where(x => x.UserId == userId && x.Status == PracticeReminderCampaignStatuses.Scheduled)
            .ToListAsync(cancellationToken);

        var cancelledCount = 0;
        foreach (var campaign in campaigns.OrderBy(x => x.Id))
        {
            var lockedDeliveries = new List<PracticeReminderDelivery>(campaign.Deliveries.Count);
            foreach (var delivery in campaign.Deliveries.OrderBy(x => x.Id))
            {
                var lockedDelivery = await PracticeReminderDatabaseLocks.LockDeliveryAsync(
                    db,
                    delivery.Id,
                    cancellationToken);
                if (lockedDelivery is not null)
                {
                    lockedDeliveries.Add(lockedDelivery);
                }
            }

            var lockedCampaign = await PracticeReminderDatabaseLocks.LockCampaignAsync(
                db,
                campaign.Id,
                cancellationToken);
            if (lockedCampaign is null
                || lockedCampaign.Status != PracticeReminderCampaignStatuses.Scheduled)
            {
                continue;
            }

            lockedCampaign.Status = PracticeReminderCampaignStatuses.Cancelled;
            lockedCampaign.CancelledAtUtc = now;
            lockedCampaign.CancellationReason = reason;
            lockedCampaign.UpdatedAtUtc = now;
            cancelledCount++;

            foreach (var delivery in lockedDeliveries.Where(x =>
                         x.Status is PracticeReminderDeliveryStatuses.Pending or PracticeReminderDeliveryStatuses.Processing))
            {
                delivery.Status = PracticeReminderDeliveryStatuses.Cancelled;
                delivery.ProcessingLeaseToken = null;
                delivery.ProcessingLeaseUntilUtc = null;
                delivery.UpdatedAtUtc = now;
            }
        }

        return cancelledCount;
    }

}

public sealed record SchedulePracticeReminderRequest(
    long SourceExerciseId,
    long RecommendedExerciseId,
    Guid RecommendationId,
    string AlgorithmVersion,
    DateTimeOffset DueAtUtc);

public sealed record SchedulePracticeReminderResponse(Guid ReminderId, DateTimeOffset DueAtUtc, string Status);

public sealed record PracticeReminderCurrentResponse(
    Guid ReminderId,
    DateTimeOffset DueAtUtc,
    string Status,
    long SourceExerciseId,
    long RecommendedExerciseId,
    Guid RecommendationId,
    string AlgorithmVersion);

public sealed record PracticeReminderActivityRequest(long ExerciseId);

public sealed record OpenPracticeReminderRequest(string Token);

public sealed record OpenPracticeReminderResponse(
    Guid ReminderId,
    long SourceExerciseId,
    long RecommendedExerciseId,
    Guid RecommendationId,
    string AlgorithmVersion);

public sealed record UpdatePracticeReminderPreferencesRequest(bool Enabled);

public sealed record PracticeReminderPreferencesResponse(bool Enabled, DateTimeOffset? UpdatedAtUtc);
