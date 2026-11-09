namespace WriteFluency.Users.WebApi.Email;

public interface IAppEmailSender
{
    Task SendAsync(
        string toEmail,
        string subject,
        string htmlBody,
        string textBody,
        CancellationToken cancellationToken = default);

    Task SendAsync(AppEmailMessage message, CancellationToken cancellationToken = default)
    {
        return SendAsync(
            message.ToEmail,
            message.Subject,
            message.HtmlBody,
            message.TextBody,
            cancellationToken);
    }
}

public sealed record AppEmailMessage(
    string ToEmail,
    string Subject,
    string HtmlBody,
    string TextBody,
    string Category,
    string? StableMessageIdKey = null,
    IReadOnlyDictionary<string, string>? Headers = null);

public static class AppEmailCategories
{
    public const string PracticeReminder = "practice_reminder";
}
