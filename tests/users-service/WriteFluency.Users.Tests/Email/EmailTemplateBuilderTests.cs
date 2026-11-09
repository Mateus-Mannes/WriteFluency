using Shouldly;
using WriteFluency.Users.WebApi.Email;

namespace WriteFluency.Users.Tests.Email;

public class EmailTemplateBuilderTests
{
    [Fact]
    public void BuildPracticeReminderEmail_ShouldIncludePracticeAndUnsubscribeLinksInBothBodies()
    {
        const string practiceLink = "https://writefluency.com/practice/next/open-token";
        const string unsubscribeLink = "https://api.writefluency.com/users/email-preferences/practice-reminders/unsubscribe?token=unsubscribe-token";

        var content = EmailTemplateBuilder.BuildPracticeReminderEmail(practiceLink, unsubscribeLink);

        content.HtmlBody.ShouldContain(practiceLink);
        content.HtmlBody.ShouldContain(unsubscribeLink.Replace("&", "&amp;"));
        content.TextBody.ShouldContain(practiceLink);
        content.TextBody.ShouldContain(unsubscribeLink);
        content.TextBody.ShouldContain("You asked us to send this practice reminder");
    }

    [Fact]
    public void BuildConfirmationEmail_ShouldContainLinkInHtmlAndTextBodies()
    {
        const string link = "https://writefluency.com/auth/confirm-email?code=abc";

        var content = EmailTemplateBuilder.BuildConfirmationEmail(link);

        content.HtmlBody.ShouldContain(link);
        content.TextBody.ShouldContain(link);
        content.TextBody.ShouldContain("Confirm your email");
    }

    [Fact]
    public void BuildPasswordlessOtpEmail_ShouldContainCodeInHtmlAndTextBodies()
    {
        const string code = "123456";

        var content = EmailTemplateBuilder.BuildPasswordlessOtpEmail(code);

        content.HtmlBody.ShouldContain(code);
        content.TextBody.ShouldContain(code);
        content.TextBody.ShouldContain("expires in 10 minutes");
    }

    [Fact]
    public void BuildPasswordSetupLinkEmail_ShouldUseSetupLanguage()
    {
        const string link = "https://writefluency.com/auth/confirm-email?passwordSetupToken=abc";

        var content = EmailTemplateBuilder.BuildPasswordSetupLinkEmail(link);

        content.HtmlBody.ShouldContain(link);
        content.TextBody.ShouldContain(link);
        content.HtmlBody.ShouldContain("If the button does not work");
        content.TextBody.ShouldContain("Confirm and add password");
        content.TextBody.ShouldContain("account already exists");
        content.TextBody.ShouldNotContain("Reset your password", Case.Insensitive);
    }
}
