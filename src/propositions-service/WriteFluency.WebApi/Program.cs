using System.Net.Http.Headers;
using System.Diagnostics;
using Microsoft.Extensions.Configuration.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Options;
using WriteFluency.Common;
using WriteFluency.Data;
using WriteFluency.Infrastructure.ExternalApis;
using WriteFluency.Infrastructure.FileStorage;
using WriteFluency.Infrastructure.TextComparisons;
using WriteFluency.Propositions;
using WriteFluency.TextComparisons;
using WriteFluency.WebApi;
using WriteFluency.WebApi.Users;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration.Sources.Insert(0, CreateSharedAppSettingsSource(builder.Environment.ContentRootPath));

builder.AddServiceDefaults();

builder.Services.AddEndpointsApiExplorer();

builder.Services.AddAppSwagger();

// Options configuration
builder.Services.AddOptions<OpenAIOptions>().Bind(builder.Configuration.GetSection(OpenAIOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<PropositionOptions>().Bind(builder.Configuration.GetSection(PropositionOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<UsersServiceOptions>()
    .Bind(builder.Configuration.GetSection(UsersServiceOptions.Section))
    .Validate(options => options.HasValidBaseUrl(), "UsersService:BaseUrl must be an absolute HTTP(S) URL.")
    .ValidateOnStart();

builder.Services.AddOptions<TextToSpeechOptions>().Bind(builder.Configuration.GetSection(TextToSpeechOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<TextComparisonRefinementValidationOptions>()
    .Bind(builder.Configuration.GetSection(TextComparisonRefinementValidationOptions.Section))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddOptions<MistakePatternClassificationOptions>()
    .Bind(builder.Configuration.GetSection(MistakePatternClassificationOptions.Section))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddOptions<AiUsageOptions>()
    .Bind(builder.Configuration.GetSection(AiUsageOptions.Section))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddOptions<ProReviewTeaserOptions>()
    .Bind(builder.Configuration.GetSection(ProReviewTeaserOptions.Section))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddOptions<CatalogAccessTeaserOptions>()
    .Bind(builder.Configuration.GetSection(CatalogAccessTeaserOptions.Section))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddScoped<ITextToSpeechClient, TextToSpeechClient>();

// Adds the database context
builder.Services.AddDbContext<AppDbContext>(opts => opts.UseNpgsql(builder.Configuration.GetConnectionString("wf-propositions-postgresdb")));
builder.Services.AddScoped<IAppDbContext>(serviceProvider => serviceProvider.GetRequiredService<AppDbContext>());

builder.EnrichNpgsqlDbContext<AppDbContext>(
    configureSettings: settings =>
    {
        settings.DisableRetry = false;
        settings.DisableHealthChecks = true;
        settings.CommandTimeout = 30;
    });

builder.Services.AddTransient<IFileService, FileService>();
builder.Services.AddTransient<LevenshteinDistanceService>();
builder.Services.AddTransient<TokenAlignmentService>();
builder.Services.AddTransient<TokenizeTextService>();
builder.Services.AddTransient<NeedlemanWunschAlignmentService>();
builder.Services.AddTransient<TextComparisonService>();
builder.Services.AddTransient<EnglishNumberNormalizer>();
builder.Services.AddTransient<DeterministicTextEquivalenceService>();
builder.Services.AddTransient<DeterministicTextComparisonRefiner>();
builder.Services.AddTransient<IMistakePatternClassifier, OpenAiMistakePatternClassifier>();
builder.Services.AddTransient<IAiUsageLimiter, EfAiUsageLimiter>();
builder.Services.AddTransient<ProReviewEligibilityService>();
builder.Services.AddTransient<AnonymousProReviewFingerprintService>();
builder.Services.AddTransient<CatalogAccessTeaserService>();
builder.Services.AddTransient<AnonymousCatalogAccessFingerprintService>();
builder.Services.AddTransient<CorrectionOrchestrationService>();
builder.Services.AddTransient<TextAlignmentService>();
builder.Services.AddTransient<TokenComparisonService>();
builder.Services.AddTransient<PropositionService>();

// Adding http clients
var openAIOptions = builder.Configuration.GetSection(OpenAIOptions.Section).Get<OpenAIOptions>();
ArgumentNullException.ThrowIfNull(openAIOptions);

builder.Services.AddHttpClient<IGenerativeAIClient, OpenAIClient>(client =>
{
    client.BaseAddress = new Uri(openAIOptions.BaseAddress);
    client.DefaultRequestHeaders.Accept.Clear();
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", openAIOptions.Key);
});

builder.Services.AddHttpClient<IUsersSessionClient, UsersSessionClient>((serviceProvider, client) =>
{
    var options = serviceProvider.GetRequiredService<IOptions<UsersServiceOptions>>().Value;
    var baseUrl = options.BaseUrl.TrimEnd('/') + "/";
    client.BaseAddress = new Uri(baseUrl);
    client.DefaultRequestHeaders.Accept.Clear();
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
});

// Using new microsoft AI abstraction
builder.Services.AddChatClient(services =>
{
    return new ChatClientBuilder(new OpenAI.OpenAIClient(openAIOptions.Key).GetChatClient(openAIOptions.ParagraphGenerationModel).AsIChatClient())
        .UseFunctionInvocation()
        // TODO: Add logging and telemetry
        .Build();
}, ServiceLifetime.Scoped);

builder.Services.AddCors();

builder.AddMinioClient("wf-infra-minio", configureSettings: options =>
{
    if (options.Endpoint is null)
    {
        return;
    }

    var endpoint = options.Endpoint;
    if (string.Equals(endpoint.Host, "localhost", StringComparison.OrdinalIgnoreCase))
    {
        endpoint = new UriBuilder(endpoint)
        {
            Host = "127.0.0.1"
        }.Uri;
    }

    options.Endpoint = endpoint;
    options.UseSsl = string.Equals(endpoint.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
});
builder.AddMinioHealthChecks();

builder.Services.AddRequestTimeouts();
builder.Services.AddOutputCache();

var app = builder.Build();

var clients = app.Configuration.GetValue<string>("AllowedClients")?.Split(',');
app.UseCors(opts =>
{
    if (clients![0] != "*")
        opts.WithOrigins(clients)
        .AllowAnyMethod()
        .AllowAnyHeader()
        .AllowCredentials();
    else opts.AllowAnyOrigin()
        .AllowAnyMethod()
        .AllowAnyHeader();
});

app.Use(async (context, next) =>
{
    var sessionId = context.Request.Headers["x-wf-session-id"].ToString();
    var operationId = context.Request.Headers["x-wf-operation-id"].ToString();

    static void EnrichActivity(Activity? activity, string session, string operation)
    {
        if (activity is null)
        {
            return;
        }

        if (!string.IsNullOrWhiteSpace(session))
        {
            activity.SetTag("wf.session_id", session);
            activity.AddBaggage("wf.session_id", session);
        }

        if (!string.IsNullOrWhiteSpace(operation))
        {
            activity.SetTag("wf.operation_id", operation);
            activity.AddBaggage("wf.operation_id", operation);
        }
    }

    EnrichActivity(Activity.Current, sessionId, operationId);
    await next();
    EnrichActivity(Activity.Current, sessionId, operationId);
});

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseRequestTimeouts();
app.UseOutputCache();
app.MapDefaultEndpoints();

app.UseEndpoints();

app.Run();

static JsonConfigurationSource CreateSharedAppSettingsSource(string contentRootPath)
{
    var sharedAppSettingsPath = ResolveSharedAppSettingsPath(contentRootPath);
    return new JsonConfigurationSource
    {
        FileProvider = new PhysicalFileProvider(Path.GetDirectoryName(sharedAppSettingsPath)!),
        Path = Path.GetFileName(sharedAppSettingsPath),
        Optional = false,
        ReloadOnChange = true
    };
}

static string ResolveSharedAppSettingsPath(string contentRootPath)
{
    var publishedPath = Path.Combine(contentRootPath, "appsettings.shared.json");
    if (File.Exists(publishedPath))
        return publishedPath;

    return Path.GetFullPath(Path.Combine(contentRootPath, "..", "appsettings.json"));
}

public partial class Program;
