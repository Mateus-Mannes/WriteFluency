using System.Net.Http.Headers;
using Minio;
using WriteFluency.Common;
using WriteFluency.Application.Propositions.Interfaces;
using WriteFluency.Infrastructure.ExternalApis;
using WriteFluency.Infrastructure.FileStorage;
using WriteFluency.Infrastructure.Http;
using WriteFluency.NewsWorker;
using WriteFluency.Propositions;
using WriteFluency.TextComparisons;
using Microsoft.EntityFrameworkCore;
using WriteFluency.Data;
using Microsoft.Extensions.AI;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration.Json;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Http.Resilience;
using Microsoft.Extensions.Logging;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration.Sources.Insert(0, CreateSharedAppSettingsSource(builder.Environment.ContentRootPath));

builder.AddServiceDefaults();
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);
builder.Logging.AddFilter("WriteFluency.Propositions.DailyPropositionGenerator", LogLevel.Warning);
builder.Logging.AddFilter("Polly", LogLevel.None);

builder.Services.AddDbContext<IAppDbContext, AppDbContext>(opts =>
    opts.UseNpgsql(builder.Configuration.GetConnectionString("wf-propositions-postgresdb")));

builder.EnrichNpgsqlDbContext<AppDbContext>(
    configureSettings: settings =>
    {
        settings.DisableRetry = false;
        settings.DisableHealthChecks = true;
        settings.CommandTimeout = 30;
    });

builder.Services.AddOptions<NewsOptions>().Bind(builder.Configuration.GetSection(NewsOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<PropositionOptions>().Bind(builder.Configuration.GetSection(PropositionOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<OpenAIOptions>().Bind(builder.Configuration.GetSection(OpenAIOptions.Section)).ValidateOnStart();
builder.Services.AddOptions<CloudflareOptions>().Bind(builder.Configuration.GetSection(CloudflareOptions.Section));

builder.Services.AddOptions<TextToSpeechOptions>().Bind(builder.Configuration.GetSection(TextToSpeechOptions.Section)).ValidateOnStart();
builder.Services.AddScoped<ITextToSpeechClient, TextToSpeechClient>();

builder.Services.AddHttpClient<INewsClient, NewsClient>(client =>
{
    var options = builder.Configuration.GetSection(NewsOptions.Section).Get<NewsOptions>();
    ArgumentNullException.ThrowIfNull(options);
    client.BaseAddress = new Uri(options.BaseAddress);
    client.DefaultRequestHeaders.Accept.Clear();
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
});

builder.Services.Configure<HttpStandardResilienceOptions>("INewsClient-standard", options =>
{
    var newsOptions = builder.Configuration.GetSection(NewsOptions.Section).Get<NewsOptions>();
    ArgumentNullException.ThrowIfNull(newsOptions);

    options.AttemptTimeout.Timeout = TimeSpan.FromSeconds(Math.Clamp(newsOptions.AttemptTimeoutSeconds, 10, 120));
    options.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(Math.Clamp(newsOptions.TotalRequestTimeoutSeconds, 30, 300));
});

var openAIOptions = builder.Configuration.GetSection(OpenAIOptions.Section).Get<OpenAIOptions>();
ArgumentNullException.ThrowIfNull(openAIOptions);

builder.Services.AddHttpClient<IGenerativeAIClient, OpenAIClient>(client =>
{
    client.BaseAddress = new Uri(openAIOptions.BaseAddress);
    client.DefaultRequestHeaders.Accept.Clear();
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", openAIOptions.Key);
});

builder.Services.AddHttpClient<ICloudflareCachePurgeClient, CloudflareCachePurgeClient>(client =>
{
    var options = builder.Configuration.GetSection(CloudflareOptions.Section).Get<CloudflareOptions>() ?? new CloudflareOptions();
    var baseAddress = options.BaseAddress?.Trim();

    if (!string.IsNullOrWhiteSpace(baseAddress) && !baseAddress.EndsWith('/'))
    {
        baseAddress += "/";
    }

    if (Uri.TryCreate(baseAddress, UriKind.Absolute, out var baseUri))
    {
        client.BaseAddress = baseUri;
    }
    else
    {
        client.BaseAddress = new Uri("https://api.cloudflare.com/client/v4/");
    }

    client.DefaultRequestHeaders.Accept.Clear();
    client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
});

builder.Services.AddHttpClient("cache-warmup", client =>
{
    client.DefaultRequestHeaders.UserAgent.ParseAdd("WriteFluency-NewsWorker/1.0");
});

// Using new microsoft AI abstraction
builder.Services.AddChatClient(services =>
{
    return new ChatClientBuilder(new OpenAI.OpenAIClient(openAIOptions.Key).GetChatClient(openAIOptions.ParagraphGenerationModel).AsIChatClient())
        .UseFunctionInvocation()
        // TODO: Add logging and telemetry
        .Build();
}, ServiceLifetime.Scoped);

builder.Services.AddTransient<IArticleExtractor, ArticleExtractor>();
builder.Services.AddTransient<IArticleContentPolicyValidator, ArticleContentPolicyValidator>();
builder.Services.AddTransient<IFileService, FileService>();
builder.Services.AddTransient<IPropositionImageService, PropositionImageService>();
builder.Services.AddTransient<CreatePropositionService>();
builder.Services.AddTransient<DailyPropositionGenerator>();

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

builder.Services.AddHostedService<NewsWorker>();

builder.Services.AddRequestTimeouts();
builder.Services.AddOutputCache();

var host = builder.Build();

host.UseRequestTimeouts();
host.UseOutputCache();
host.MapDefaultEndpoints();

host.Run();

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
