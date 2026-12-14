using FluentResults;
using System.Globalization;
using System.Net;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using WriteFluency.Extensions;
using WriteFluency.Infrastructure.Http.Services;
using WriteFluency.Propositions;

namespace WriteFluency.Infrastructure.ExternalApis;

public class NewsClient : BaseHttpClientService, INewsClient
{
    private readonly NewsOptions _options;
    private readonly string[] _excludedDomains = 
    [
        "yahoo.com",
        "nbcnews.com",
        "michaelwest.com",
        "foxnews.com",
        "benzinga.com",
        "michaelwest.com.au",
        "cnbc.com",
        "cnet.com",
        "espn.co.uk",
        "kiwiblog.co.nz",
        "bbc.com",
        "anglotopia.net",
        "www.iphoneincanada.ca",
        "nypost.com",
        "johnquiggin.com",
        "www.sportsnet.ca",
        "spitalfieldslife.com",
        "www.rte.ie",
        "mumbrella.com.au",
        "deadline.com",
        "thedailyblog.co.nz"
    ];

    public NewsClient(HttpClient httpClient, ILogger<NewsClient> logger, IOptionsMonitor<NewsOptions> options)
        : base(httpClient, logger)
    {
        _options = options.CurrentValue;
    }

    public async Task<Result<IEnumerable<NewsDto>>> GetNewsAsync(
        SubjectEnum subject, DateTime publishedBefore, int quantity, int page, CancellationToken cancellationToken = default)
    {
        var subjectParameter = subject.ToString().ToLowerInvariant();
        var dateParameter = publishedBefore
            .ToUniversalTime()
            .ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture);

        var query = $"api_token={_options.Key}" +
                    $"&published_before={Uri.EscapeDataString(dateParameter)}" +
                    $"&categories={subjectParameter}" +
                    $"&language=en" +
                    $"&locale=au,ca,gb,us,nz,ie" +
                    $"&sort=published_on" +
                    $"&page={page}" +
                    $"&limit={quantity}" +
                    $"&exclude_domains={string.Join(",", _excludedDomains)}";

        var requestUri = $"{_options.Routes.TopStories}?{query}";

        var requestResult = await GetAsync(requestUri, new NewsResponseValidator(), 1, cancellationToken);

        if (requestResult.IsFailed)
        {
            if (requestResult.HasError<HttpResponseError>(error => error.StatusCode == HttpStatusCode.PaymentRequired))
            {
                return Result.Fail(new NewsQuotaExceededError());
            }

            var errorMessage = requestResult.Errors.Message();
            _logger.LogError("Error fetching data from news API: {ErrorMessage}", errorMessage);
            return Result.Fail(new Error($"Error when calling news API. {errorMessage}"));
        }

        var newsArticles = requestResult.Value.Data?
            .Select(article => new NewsDto(
                article.Uuid!,
                article.Title!,
                article.Description!,
                article.Url!,
                article.ImageUrl!,
                subject,
                article.PublishedAt!.Value.ToUniversalTime()
            ))
            .OrderByDescending(article => article.PublishedOn)
            ?? Enumerable.Empty<NewsDto>();

        if (!newsArticles.Any())
        {
            _logger.LogInformation($"No news articles found for subject {subjectParameter}, page {page}, before {dateParameter}");
        }

        return Result.Ok(newsArticles);
    }
}
