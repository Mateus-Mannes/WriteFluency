using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Net;
using System.Net.Mail;
using System.Net.Mime;
using System.Text;
using Microsoft.Extensions.Options;
using WriteFluency.Users.WebApi.Options;

namespace WriteFluency.Users.WebApi.Email;

public class SmtpAppEmailSender : IAppEmailSender
{
    private static readonly Meter EmailMeter = new("WriteFluency.Users.Email", "1.0.0");
    private static readonly Counter<long> SendAttemptsCounter = EmailMeter.CreateCounter<long>("wf_email_send_attempts_total");
    private static readonly Counter<long> SendSucceededCounter = EmailMeter.CreateCounter<long>("wf_email_send_succeeded_total");
    private static readonly Counter<long> SendFailedCounter = EmailMeter.CreateCounter<long>("wf_email_send_failed_total");

    private readonly SmtpOptions _smtpOptions;
    private readonly LifecycleSmtpOptions _lifecycleSmtpOptions;
    private readonly ILogger<SmtpAppEmailSender> _logger;

    public SmtpAppEmailSender(IOptions<SmtpOptions> smtpOptions, ILogger<SmtpAppEmailSender> logger)
        : this(smtpOptions, Microsoft.Extensions.Options.Options.Create(CopyAsLifecycleOptions(smtpOptions.Value)), logger)
    {
    }

    public SmtpAppEmailSender(
        IOptions<SmtpOptions> smtpOptions,
        IOptions<LifecycleSmtpOptions> lifecycleSmtpOptions,
        ILogger<SmtpAppEmailSender> logger)
    {
        _smtpOptions = smtpOptions.Value;
        _lifecycleSmtpOptions = lifecycleSmtpOptions.Value;
        _logger = logger;
    }

    public async Task SendAsync(string toEmail, string subject, string htmlBody, string textBody, CancellationToken cancellationToken = default)
    {
        await SendCoreAsync(
            new AppEmailMessage(toEmail, subject, htmlBody, textBody, ResolveEmailType(subject)),
            _smtpOptions,
            cancellationToken);
    }

    public async Task SendAsync(AppEmailMessage message, CancellationToken cancellationToken = default)
    {
        var options = string.Equals(message.Category, AppEmailCategories.PracticeReminder, StringComparison.Ordinal)
            ? _lifecycleSmtpOptions
            : _smtpOptions;

        await SendCoreAsync(message, options, cancellationToken);
    }

    private async Task SendCoreAsync(
        AppEmailMessage email,
        SmtpOptions smtpOptions,
        CancellationToken cancellationToken)
    {
        var emailType = string.IsNullOrWhiteSpace(email.Category) ? "other" : email.Category;
        var tags = new TagList
        {
            { "email_type", emailType }
        };

        SendAttemptsCounter.Add(1, tags);

        using var client = new SmtpClient(smtpOptions.Host, smtpOptions.Port)
        {
            EnableSsl = smtpOptions.EnableSsl,
            DeliveryMethod = SmtpDeliveryMethod.Network,
            UseDefaultCredentials = string.IsNullOrWhiteSpace(smtpOptions.Username)
        };

        if (!string.IsNullOrWhiteSpace(smtpOptions.Username))
        {
            client.Credentials = new NetworkCredential(smtpOptions.Username, smtpOptions.Password);
        }

        using var message = BuildMailMessage(email, smtpOptions);

        _logger.LogInformation(
            "Sending {EmailType} email via SMTP host {Host}:{Port}",
            emailType,
            smtpOptions.Host,
            smtpOptions.Port);

        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            await client.SendMailAsync(message, cancellationToken);
            SendSucceededCounter.Add(1, tags);
        }
        catch (SmtpException ex)
        {
            var failureType = ResolveFailureType(ex.StatusCode);
            SendFailedCounter.Add(1, new TagList
            {
                { "email_type", emailType },
                { "failure_type", failureType }
            });

            _logger.LogWarning(
                "SMTP send failed for {EmailType} email. StatusCode={StatusCode}, FailureType={FailureType}",
                emailType,
                ex.StatusCode,
                failureType);

            throw;
        }
        catch (Exception ex)
        {
            SendFailedCounter.Add(1, new TagList
            {
                { "email_type", emailType },
                { "failure_type", "unknown" }
            });

            _logger.LogError(
                "Email send failed unexpectedly for {EmailType} email. ExceptionType={ExceptionType}",
                emailType,
                ex.GetType().Name);
            throw;
        }
    }

    internal MailMessage BuildMailMessage(string toEmail, string subject, string htmlBody, string textBody)
    {
        return BuildMailMessage(
            new AppEmailMessage(toEmail, subject, htmlBody, textBody, ResolveEmailType(subject)),
            _smtpOptions);
    }

    internal MailMessage BuildMailMessage(AppEmailMessage email, bool useLifecycleOptions)
    {
        return BuildMailMessage(email, useLifecycleOptions ? _lifecycleSmtpOptions : _smtpOptions);
    }

    private static MailMessage BuildMailMessage(AppEmailMessage email, SmtpOptions smtpOptions)
    {
        var plainTextBody = string.IsNullOrWhiteSpace(email.TextBody)
            ? BuildFallbackTextBody(email.HtmlBody)
            : email.TextBody;

        var message = new MailMessage
        {
            From = new MailAddress(smtpOptions.FromEmail, smtpOptions.FromName),
            Subject = email.Subject,
            SubjectEncoding = Encoding.UTF8,
            BodyEncoding = Encoding.UTF8,
            HeadersEncoding = Encoding.UTF8,
            IsBodyHtml = false,
            Body = plainTextBody
        };

        message.To.Add(email.ToEmail);

        if (!string.IsNullOrWhiteSpace(smtpOptions.ReplyToEmail))
        {
            message.ReplyToList.Add(new MailAddress(smtpOptions.ReplyToEmail));
        }

        if (!string.IsNullOrWhiteSpace(smtpOptions.EnvelopeFrom))
        {
            message.Sender = new MailAddress(smtpOptions.EnvelopeFrom, smtpOptions.FromName);
        }

        var messageIdDomain = smtpOptions.MessageIdDomain.Trim();
        if (!string.IsNullOrWhiteSpace(messageIdDomain))
        {
            var localPart = string.IsNullOrWhiteSpace(email.StableMessageIdKey)
                ? Guid.NewGuid().ToString("N")
                : email.StableMessageIdKey.Trim();
            message.Headers.Add("Message-ID", $"<{localPart}@{messageIdDomain}>");
        }

        if (email.Headers is not null)
        {
            foreach (var header in email.Headers)
            {
                if (!string.IsNullOrWhiteSpace(header.Key) && !string.IsNullOrWhiteSpace(header.Value))
                {
                    message.Headers[header.Key] = header.Value;
                }
            }
        }

        message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(plainTextBody, Encoding.UTF8, MediaTypeNames.Text.Plain));
        message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(email.HtmlBody, Encoding.UTF8, MediaTypeNames.Text.Html));

        return message;
    }

    private static string ResolveEmailType(string subject)
    {
        if (subject.Contains("sign-in code", StringComparison.OrdinalIgnoreCase))
        {
            return "otp";
        }

        if (subject.Contains("confirm", StringComparison.OrdinalIgnoreCase))
        {
            return "confirmation";
        }

        if (subject.Contains("reset", StringComparison.OrdinalIgnoreCase))
        {
            return "password_reset";
        }

        return "other";
    }

    private static string ResolveFailureType(SmtpStatusCode statusCode)
    {
        var numericCode = (int)statusCode;

        if (numericCode is >= 400 and < 500)
        {
            return "temporary";
        }

        if (numericCode is >= 500 and < 600)
        {
            return "permanent";
        }

        return "unknown";
    }

    private static string BuildFallbackTextBody(string htmlBody)
    {
        return string.IsNullOrWhiteSpace(htmlBody)
            ? string.Empty
            : System.Text.RegularExpressions.Regex.Replace(htmlBody, "<[^>]+>", " ").Trim();
    }

    private static LifecycleSmtpOptions CopyAsLifecycleOptions(SmtpOptions options)
    {
        return new LifecycleSmtpOptions
        {
            Host = options.Host,
            Port = options.Port,
            Username = options.Username,
            Password = options.Password,
            FromEmail = options.FromEmail,
            FromName = options.FromName,
            ReplyToEmail = options.ReplyToEmail,
            EnvelopeFrom = options.EnvelopeFrom,
            MessageIdDomain = options.MessageIdDomain,
            EnableSsl = options.EnableSsl
        };
    }
}
