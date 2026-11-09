using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Shouldly;
using WriteFluency.Users.WebApi.Email;
using WriteFluency.Users.WebApi.Options;

namespace WriteFluency.Users.Tests.Email;

public class SmtpAppEmailSenderTests
{
    [Fact]
    public void BuildMailMessage_ShouldCreateMultipartMessageWithStableHeaders()
    {
        var sender = CreateSender(new SmtpOptions
        {
            Host = "smtp.local",
            Port = 2525,
            FromEmail = "noreply@writefluency.com",
            FromName = "WriteFluency",
            ReplyToEmail = "support@writefluency.com",
            EnvelopeFrom = "bounce@writefluency.com",
            MessageIdDomain = "writefluency.com"
        });

        using var message = sender.BuildMailMessage(
            "user@writefluency.com",
            "Your WriteFluency sign-in code",
            "<p>Hello <strong>123456</strong></p>",
            "Hello 123456");

        message.AlternateViews.Count.ShouldBe(2);
        message.AlternateViews.Any(v => v.ContentType.MediaType == "text/plain").ShouldBeTrue();
        message.AlternateViews.Any(v => v.ContentType.MediaType == "text/html").ShouldBeTrue();
        message.ReplyToList.Single().Address.ShouldBe("support@writefluency.com");
        message.Sender.ShouldNotBeNull();
        message.Sender.Address.ShouldBe("bounce@writefluency.com");
        message.Headers["Message-ID"].ShouldNotBeNullOrWhiteSpace();
        message.Headers["Message-ID"]!.ShouldContain("@writefluency.com>");
    }

    [Fact]
    public void BuildMailMessage_WhenTextBodyIsEmpty_ShouldFallbackToStrippedHtml()
    {
        var sender = CreateSender(new SmtpOptions
        {
            Host = "smtp.local",
            Port = 2525,
            FromEmail = "noreply@writefluency.com",
            FromName = "WriteFluency",
            MessageIdDomain = "writefluency.com"
        });

        using var message = sender.BuildMailMessage(
            "user@writefluency.com",
            "Confirm your WriteFluency email",
            "<p>Confirm your email now</p>",
            string.Empty);

        message.Body.ShouldContain("Confirm your email now");
        message.AlternateViews.Count.ShouldBe(2);
    }

    [Fact]
    public void BuildMailMessage_ForPracticeReminder_ShouldUseStableMessageIdAndUnsubscribeHeaders()
    {
        var options = new SmtpOptions
        {
            Host = "smtp.local",
            Port = 2525,
            FromEmail = "practice@writefluency.com",
            FromName = "WriteFluency",
            MessageIdDomain = "writefluency.com"
        };
        var sender = CreateSender(options);
        const string unsubscribeUrl = "https://api.writefluency.com/users/email-preferences/practice-reminders/unsubscribe?token=abc";

        using var message = sender.BuildMailMessage(
            new AppEmailMessage(
                "user@writefluency.com",
                "Your next exercise is ready",
                "<p>Ready</p>",
                "Ready",
                AppEmailCategories.PracticeReminder,
                "practice-reminder-delivery-1",
                new Dictionary<string, string>
                {
                    ["List-Unsubscribe"] = $"<{unsubscribeUrl}>",
                    ["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
                }),
            useLifecycleOptions: true);

        message.Headers["Message-ID"].ShouldBe("<practice-reminder-delivery-1@writefluency.com>");
        message.Headers["List-Unsubscribe"].ShouldBe($"<{unsubscribeUrl}>");
        message.Headers["List-Unsubscribe-Post"].ShouldBe("List-Unsubscribe=One-Click");
    }

    private static SmtpAppEmailSender CreateSender(SmtpOptions options)
    {
        return new SmtpAppEmailSender(Options.Create(options), NullLogger<SmtpAppEmailSender>.Instance);
    }
}
