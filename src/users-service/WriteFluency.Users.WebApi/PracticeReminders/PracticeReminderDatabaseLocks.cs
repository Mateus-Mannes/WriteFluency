using Microsoft.EntityFrameworkCore;
using WriteFluency.Users.WebApi.Data;

namespace WriteFluency.Users.WebApi.PracticeReminders;

internal static class PracticeReminderDatabaseLocks
{
    internal static async Task<ApplicationUser?> LockUserAsync(
        UsersDbContext db,
        string userId,
        CancellationToken cancellationToken)
    {
        var users = await db.Users
            .FromSqlInterpolated($$"""
                SELECT *
                FROM "AspNetUsers"
                WHERE "Id" = {{userId}}
                FOR UPDATE
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);

        var user = users.SingleOrDefault();
        if (user is not null)
        {
            await db.Entry(user).ReloadAsync(cancellationToken);
        }

        return user;
    }

    internal static async Task<PracticeReminderDelivery?> LockDeliveryAsync(
        UsersDbContext db,
        Guid deliveryId,
        CancellationToken cancellationToken)
    {
        var deliveries = await db.PracticeReminderDeliveries
            .FromSqlInterpolated($$"""
                SELECT *
                FROM "PracticeReminderDeliveries"
                WHERE "Id" = {{deliveryId}}
                FOR UPDATE
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);

        var delivery = deliveries.SingleOrDefault();
        if (delivery is not null)
        {
            await db.Entry(delivery).ReloadAsync(cancellationToken);
        }

        return delivery;
    }

    internal static async Task<PracticeReminderCampaign?> LockCampaignAsync(
        UsersDbContext db,
        Guid campaignId,
        CancellationToken cancellationToken)
    {
        var campaigns = await db.PracticeReminderCampaigns
            .FromSqlInterpolated($$"""
                SELECT *
                FROM "PracticeReminderCampaigns"
                WHERE "Id" = {{campaignId}}
                FOR UPDATE
                """)
            .AsTracking()
            .ToListAsync(cancellationToken);

        var campaign = campaigns.SingleOrDefault();
        if (campaign is not null)
        {
            await db.Entry(campaign).ReloadAsync(cancellationToken);
        }

        return campaign;
    }
}
