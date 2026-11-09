using Azure.Core;
using Azure.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Authentication.MicrosoftAccount;
using Microsoft.AspNetCore.Authentication.OAuth;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection.Extensions;
using WriteFluency.Users.WebApi.Authentication;
using WriteFluency.Users.WebApi.Billing;
using WriteFluency.Users.WebApi.Data;
using WriteFluency.Users.WebApi.Email;
using WriteFluency.Users.WebApi.Options;
using WriteFluency.Users.WebApi.PracticeReminders;
using WriteFluency.Users.WebApi.Support;

namespace WriteFluency.Users.WebApi.Configuration;

public static class UsersServiceCollectionExtensions
{
    private const string UsersConnectionStringName = "wf-users-postgresdb";
    private const string RedisConnectionStringName = "wf-infra-redis";

    public static IServiceCollection AddUsersPersistence(this IServiceCollection services, IConfiguration configuration)
    {
        return AddUsersPersistence(services, configuration, isProduction: false);
    }

    public static IServiceCollection AddUsersPersistence(this IServiceCollection services, IConfiguration configuration, bool isProduction)
    {
        var connectionString = configuration.GetConnectionString(UsersConnectionStringName);
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException($"Connection string '{UsersConnectionStringName}' was not found.");
        }

        var redisConnectionString = configuration.GetConnectionString(RedisConnectionStringName);
        if (string.IsNullOrWhiteSpace(redisConnectionString))
        {
            throw new InvalidOperationException($"Connection string '{RedisConnectionStringName}' was not found.");
        }

        services.AddDbContext<UsersDbContext>(options =>
            options.UseNpgsql(connectionString));

        services.AddOptions<SmtpOptions>()
            .Bind(configuration.GetSection(SmtpOptions.SectionName))
            .Validate(options => !string.IsNullOrWhiteSpace(options.Host), "SMTP host is required")
            .Validate(options => options.Port > 0, "SMTP port must be greater than zero")
            .Validate(options => !string.IsNullOrWhiteSpace(options.FromEmail), "SMTP from email is required")
            .Validate(options => !string.IsNullOrWhiteSpace(options.MessageIdDomain), "SMTP message ID domain is required")
            .ValidateOnStart();

        services.AddOptions<LifecycleSmtpOptions>()
            .Bind(configuration.GetSection(LifecycleSmtpOptions.SectionName))
            .Validate(options => !string.IsNullOrWhiteSpace(options.Host), "Lifecycle SMTP host is required")
            .Validate(options => options.Port > 0, "Lifecycle SMTP port must be greater than zero")
            .Validate(options => !string.IsNullOrWhiteSpace(options.FromEmail), "Lifecycle SMTP from email is required")
            .Validate(options => !string.IsNullOrWhiteSpace(options.MessageIdDomain), "Lifecycle SMTP message ID domain is required")
            .ValidateOnStart();

        services.AddOptions<PracticeReminderOptions>()
            .Bind(configuration.GetSection(PracticeReminderOptions.SectionName))
            .Validate(options => IsAbsoluteHttpUrl(options.WebAppBaseUrl), "Practice reminder web app base URL must be an absolute HTTP(S) URL")
            .Validate(options => IsAbsoluteHttpUrl(options.PublicApiBaseUrl), "Practice reminder public API base URL must be an absolute HTTP(S) URL")
            .Validate(options => options.PollIntervalSeconds > 0, "Practice reminder poll interval must be greater than zero")
            .Validate(options => options.BatchSize is > 0 and <= 500, "Practice reminder batch size must be between 1 and 500")
            .Validate(options => options.LeaseMinutes > 0, "Practice reminder lease duration must be greater than zero")
            .Validate(options => options.LinkLifetimeDays > 0, "Practice reminder link lifetime must be greater than zero")
            .Validate(options => options.UnsubscribeLifetimeDays > 0, "Practice reminder unsubscribe lifetime must be greater than zero")
            .ValidateOnStart();

        services.AddOptions<PasswordlessOtpOptions>()
            .Bind(configuration.GetSection(PasswordlessOtpOptions.SectionName))
            .Validate(options => options.CodeLength is >= 4 and <= 9, "OTP code length must be between 4 and 9")
            .Validate(options => options.TtlMinutes > 0, "OTP TTL must be greater than zero")
            .Validate(options => options.MaxVerifyAttempts > 0, "OTP max verify attempts must be greater than zero")
            .ValidateOnStart();

        services.AddOptions<SupportRequestOptions>()
            .Bind(configuration.GetSection(SupportRequestOptions.SectionName))
            .Validate(options => options.RecipientEmails.Any(email => IsValidEmail(email)), "At least one support recipient email is required")
            .Validate(options => options.RecipientEmails.All(IsValidEmail), "Support recipient emails must be valid")
            .Validate(options => options.MaxRequestsPerWindowPerIp > 0, "Support request IP limit must be greater than zero")
            .Validate(options => options.RequestWindowMinutes > 0, "Support request window must be greater than zero")
            .ValidateOnStart();

        services.AddOptions<ExternalAuthenticationOptions>()
            .Bind(configuration.GetSection(ExternalAuthenticationOptions.SectionName))
            .ValidateDataAnnotations()
            .Validate(options => IsValidConfirmationRedirectUrl(options.ConfirmationRedirectUrl), "Authentication confirmation redirect URL must be an absolute HTTP(S) URL ending in /auth/confirm-email and without a fragment")
            .ValidateOnStart();

        services.AddOptions<SharedAuthCookieOptions>()
            .Bind(configuration.GetSection(SharedAuthCookieOptions.SectionName))
            .Validate(options => string.Equals(options.Scheme, IdentityConstants.ApplicationScheme, StringComparison.Ordinal), $"Shared auth cookie scheme must be {IdentityConstants.ApplicationScheme}")
            .Validate(options => !string.IsNullOrWhiteSpace(options.Scheme), "Shared auth cookie scheme is required")
            .Validate(options => !string.IsNullOrWhiteSpace(options.CookieName), "Shared auth cookie name is required")
            .ValidateOnStart();

        services.AddOptions<SharedDataProtectionOptions>()
            .Bind(configuration.GetSection(SharedDataProtectionOptions.SectionName))
            .Validate(options => !string.IsNullOrWhiteSpace(options.ApplicationName), "Shared data protection application name is required")
            .Validate(options => !isProduction || options.IsConfigured, "SharedDataProtection BlobUri and KeyIdentifier are required in production")
            .ValidateOnStart();

        services.AddOptions<LoginLocationOptions>()
            .Bind(configuration.GetSection(LoginLocationOptions.SectionName))
            .Validate(options =>
                    !options.Enabled
                    || !string.IsNullOrWhiteSpace(options.GeoLite2CityDbPath)
                    || !string.IsNullOrWhiteSpace(options.GeoLite2CityBlobUri),
                "Either LoginLocation:GeoLite2CityDbPath or LoginLocation:GeoLite2CityBlobUri must be configured when login location tracking is enabled")
            .Validate(options =>
                    string.IsNullOrWhiteSpace(options.GeoLite2CityBlobUri)
                    || IsValidGeoLite2BlobUri(options.GeoLite2CityBlobUri),
                "LoginLocation:GeoLite2CityBlobUri must be an absolute HTTPS URI when provided")
            .Validate(options => options.BlobMetadataRefreshMinutes > 0, "LoginLocation:BlobMetadataRefreshMinutes must be greater than zero")
            .ValidateOnStart();

        services.AddOptions<StripeOptions>()
            .Bind(configuration.GetSection(StripeOptions.SectionName))
            .Validate(options => !isProduction || IsStripeConfigured(options), "Stripe SecretKey, ProMonthlyPriceId, SuccessUrl, CancelUrl, PortalConfigurationId, PortalReturnUrl, and WebhookSecret are required in production")
            .Validate(options => IsOptionalAbsoluteHttpUrl(options.SuccessUrl), "Stripe SuccessUrl must be an absolute HTTP(S) URL when configured")
            .Validate(options => IsOptionalAbsoluteHttpUrl(options.CancelUrl), "Stripe CancelUrl must be an absolute HTTP(S) URL when configured")
            .Validate(options => IsOptionalAbsoluteHttpUrl(options.PortalReturnUrl), "Stripe PortalReturnUrl must be an absolute HTTP(S) URL when configured")
            .ValidateOnStart();

        var externalAuthOptions = configuration.GetSection(ExternalAuthenticationOptions.SectionName).Get<ExternalAuthenticationOptions>()
            ?? throw new InvalidOperationException("Authentication configuration section is required.");
        var sharedAuthCookieOptions = configuration.GetSection(SharedAuthCookieOptions.SectionName).Get<SharedAuthCookieOptions>()
            ?? new SharedAuthCookieOptions();
        var tokenCredential = new DefaultAzureCredential(new DefaultAzureCredentialOptions
        {
            ExcludeInteractiveBrowserCredential = true
        });

        var authenticationBuilder = services.AddAuthentication(IdentityConstants.ApplicationScheme);
        authenticationBuilder.AddIdentityCookies();

        AddGoogleProvider(authenticationBuilder, externalAuthOptions.Google);
        AddMicrosoftProvider(authenticationBuilder, externalAuthOptions.Microsoft);

        services.AddAuthorization();

        services.ConfigureApplicationCookie(options =>
        {
            options.Cookie.HttpOnly = true;
            options.Cookie.Name = sharedAuthCookieOptions.CookieName;
            options.Cookie.Domain = isProduction ? sharedAuthCookieOptions.CookieDomain : null;
            options.Cookie.SameSite = isProduction ? SameSiteMode.Lax : SameSiteMode.None;
            options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            options.ExpireTimeSpan = TimeSpan.FromDays(14);
            options.SlidingExpiration = true;
            options.Events = new CookieAuthenticationEvents
            {
                OnRedirectToLogin = context =>
                {
                    if (IsApiRequest(context.Request))
                    {
                        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                        return Task.CompletedTask;
                    }

                    context.Response.Redirect(context.RedirectUri);
                    return Task.CompletedTask;
                },
                OnRedirectToAccessDenied = context =>
                {
                    if (IsApiRequest(context.Request))
                    {
                        context.Response.StatusCode = StatusCodes.Status403Forbidden;
                        return Task.CompletedTask;
                    }

                    context.Response.Redirect(context.RedirectUri);
                    return Task.CompletedTask;
                },
                OnSignedIn = async context =>
                {
                    var recorder = context.HttpContext.RequestServices.GetService<ILoginActivityRecorder>();
                    if (recorder is null)
                    {
                        return;
                    }

                    await recorder.RecordIfApplicableAsync(
                        context.HttpContext,
                        context.Principal,
                        context.HttpContext.RequestAborted);
                }
            };
        });

        ConfigureSharedDataProtection(services, configuration, tokenCredential);

        services.AddIdentityCore<ApplicationUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                options.SignIn.RequireConfirmedEmail = true;
            })
            .AddSignInManager()
            .AddApiEndpoints()
            .AddEntityFrameworkStores<UsersDbContext>();

        services.AddScoped<PasswordlessOtpStore>();
        services.AddScoped<PasswordlessOtpService>();
        services.AddScoped<PasswordSetupService>();
        services.AddScoped<IExternalLoginInfoResolver, DefaultExternalLoginInfoResolver>();
        services.AddScoped<ILoginActivityRecorder, LoginActivityRecorder>();
        services.AddSingleton<IClientIpResolver, ClientIpResolver>();
        services.AddSingleton<SupportRequestRateLimiter>();
        services.AddScoped<IStripeBillingClient, StripeBillingClient>();
        services.AddScoped<BillingSubscriptionSynchronizer>();
        services.AddScoped<StripeWebhookProcessor>();
        services.AddScoped<PracticeReminderDispatchService>();

        services.AddSingleton<ILoginGeoLocationDataSource, MaxMindGeoLocationDataSource>();
        services.AddSingleton<ILoginGeoLookupService, LoginGeoLookupService>();

        services.AddSingleton<IAppEmailSender, SmtpAppEmailSender>();
        services.AddSingleton<IEmailSender<ApplicationUser>, IdentityEmailSender>();
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton<PracticeReminderTokenService>();
        services.AddSingleton<TokenCredential>(_ => tokenCredential);

        return services;
    }

    private static void AddGoogleProvider(AuthenticationBuilder authenticationBuilder, ProviderOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.ClientId) || string.IsNullOrWhiteSpace(options.ClientSecret))
        {
            return;
        }

        authenticationBuilder.AddGoogle(GoogleDefaults.AuthenticationScheme, googleOptions =>
        {
            googleOptions.ClientId = options.ClientId;
            googleOptions.ClientSecret = options.ClientSecret;
            googleOptions.CallbackPath = "/users/signin-google";
            googleOptions.SignInScheme = IdentityConstants.ExternalScheme;
            googleOptions.SaveTokens = true;
            googleOptions.ClaimActions.MapJsonKey("email_verified", "email_verified");
            googleOptions.ClaimActions.MapJsonKey("verified_email", "verified_email");
            googleOptions.Events = BuildOAuthEvents("google");
        });
    }

    private static void AddMicrosoftProvider(AuthenticationBuilder authenticationBuilder, ProviderOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.ClientId) || string.IsNullOrWhiteSpace(options.ClientSecret))
        {
            return;
        }

        authenticationBuilder.AddMicrosoftAccount(MicrosoftAccountDefaults.AuthenticationScheme, microsoftOptions =>
        {
            microsoftOptions.ClientId = options.ClientId;
            microsoftOptions.ClientSecret = options.ClientSecret;
            microsoftOptions.CallbackPath = "/users/signin-microsoft";
            microsoftOptions.SignInScheme = IdentityConstants.ExternalScheme;
            microsoftOptions.SaveTokens = true;
            microsoftOptions.Events = BuildOAuthEvents("microsoft");
        });
    }

    private static OAuthEvents BuildOAuthEvents(string providerId)
    {
        return new OAuthEvents
        {
            OnRemoteFailure = context =>
            {
                context.HandleResponse();

                var target = context.Properties?.RedirectUri ?? $"/users/auth/external/{providerId}/callback";
                target = QueryHelpers.AddQueryString(
                    target,
                    ExternalAuthConstants.CallbackErrorCodeQueryName,
                    MapRemoteFailureCode(context));

                if (!target.Contains("returnUrl=", StringComparison.OrdinalIgnoreCase)
                    && context.Properties?.Items.TryGetValue(ExternalAuthConstants.ReturnUrlItemName, out var returnUrl) == true
                    && !string.IsNullOrWhiteSpace(returnUrl))
                {
                    target = QueryHelpers.AddQueryString(target, "returnUrl", returnUrl);
                }

                context.Response.Redirect(target);
                return Task.CompletedTask;
            }
        };
    }

    private static string MapRemoteFailureCode(RemoteFailureContext context)
    {
        var providerError = context.Request.Query["error"].ToString();
        if (string.Equals(providerError, "access_denied", StringComparison.OrdinalIgnoreCase))
        {
            return "access_denied";
        }

        var message = context.Failure?.Message ?? string.Empty;
        if (message.Contains("correlation", StringComparison.OrdinalIgnoreCase)
            || message.Contains("state", StringComparison.OrdinalIgnoreCase))
        {
            return "invalid_state";
        }

        return "callback_error";
    }

    private static bool IsValidConfirmationRedirectUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
        {
            return false;
        }

        if (!(uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            return false;
        }

        if (!string.IsNullOrEmpty(uri.Fragment))
        {
            return false;
        }

        return string.Equals(uri.AbsolutePath, "/auth/confirm-email", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsApiRequest(HttpRequest request)
    {
        return request.Path.StartsWithSegments("/users", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsValidGeoLite2BlobUri(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
        {
            return false;
        }

        return uri.Scheme == Uri.UriSchemeHttps;
    }

    private static bool IsStripeConfigured(StripeOptions options)
    {
        return !string.IsNullOrWhiteSpace(options.SecretKey)
            && !string.IsNullOrWhiteSpace(options.ProMonthlyPriceId)
            && !string.IsNullOrWhiteSpace(options.SuccessUrl)
            && !string.IsNullOrWhiteSpace(options.CancelUrl)
            && !string.IsNullOrWhiteSpace(options.PortalConfigurationId)
            && !string.IsNullOrWhiteSpace(options.PortalReturnUrl)
            && !string.IsNullOrWhiteSpace(options.WebhookSecret);
    }

    private static bool IsOptionalAbsoluteHttpUrl(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return true;
        }

        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
        {
            return false;
        }

        return (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            && string.IsNullOrEmpty(uri.Fragment);
    }

    private static bool IsAbsoluteHttpUrl(string? value)
    {
        return !string.IsNullOrWhiteSpace(value)
            && Uri.TryCreate(value, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            && string.IsNullOrEmpty(uri.Query)
            && string.IsNullOrEmpty(uri.Fragment);
    }

    private static bool IsValidEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return false;
        }

        var trimmed = email.Trim();
        try
        {
            var address = new System.Net.Mail.MailAddress(trimmed);
            return string.Equals(address.Address, trimmed, StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static void ConfigureSharedDataProtection(
        IServiceCollection services,
        IConfiguration configuration,
        TokenCredential tokenCredential)
    {
        var sharedDataProtectionOptions = configuration.GetSection(SharedDataProtectionOptions.SectionName).Get<SharedDataProtectionOptions>()
            ?? new SharedDataProtectionOptions();

        var dataProtectionBuilder = services.AddDataProtection()
            .SetApplicationName(sharedDataProtectionOptions.ApplicationName);

        if (sharedDataProtectionOptions.IsConfigured)
        {
            dataProtectionBuilder.PersistKeysToAzureBlobStorage(new Uri(sharedDataProtectionOptions.BlobUri), tokenCredential)
                .ProtectKeysWithAzureKeyVault(new Uri(sharedDataProtectionOptions.KeyIdentifier), tokenCredential);
        }
    }
}
