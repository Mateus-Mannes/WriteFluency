using System.Net;
using System.Net.Http.Json;
using Shouldly;
using WriteFluency.Propositions;
using WriteFluency.WebApi.Users;

namespace WriteFluency.Infrastructure.Tests.WebApi;

public sealed class NextExerciseRecommendationEndpointIntegrationTests :
    IClassFixture<PropositionsApiIntegrationFixture>
{
    private readonly PropositionsApiIntegrationFixture _fixture;

    public NextExerciseRecommendationEndpointIntegrationTests(PropositionsApiIntegrationFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public async Task RecommendationEndpoint_WhenAnonymous_ShouldReturnUnauthorizedAndNoStore()
    {
        if (!_fixture.IsAvailable)
        {
            return;
        }

        await _fixture.ResetAsync();
        _fixture.UsersSessionClient.Session = UsersSession.Anonymous;
        var propositions = await _fixture.SeedCatalogPropositionsAsync(2);
        using var client = _fixture.CreateClient();

        using var response = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            Request(propositions[1].Id));

        response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        response.Headers.CacheControl.ShouldNotBeNull();
        response.Headers.CacheControl.NoStore.ShouldBeTrue();
    }

    [Fact]
    public async Task RecommendationEndpoint_WhenSignedIn_ShouldReturnRecommendationAndNoStore()
    {
        if (!_fixture.IsAvailable)
        {
            return;
        }

        await _fixture.ResetAsync();
        _fixture.UsersSessionClient.Session = SignedInSession(isPro: false);
        var propositions = await _fixture.SeedCatalogPropositionsAsync(3);
        using var client = _fixture.CreateClient();

        using var response = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            Request(propositions[2].Id));

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        response.Headers.CacheControl.ShouldNotBeNull();
        response.Headers.CacheControl.NoStore.ShouldBeTrue();
        var payload = await response.Content.ReadFromJsonAsync<NextExerciseRecommendationDto>();
        payload.ShouldNotBeNull();
        payload.RecommendationId.ShouldNotBe(Guid.Empty);
        payload.AlgorithmVersion.ShouldBe("next-exercise-v1");
        payload.SourceExerciseId.ShouldBe(propositions[2].Id);
        payload.Recommendation.ShouldNotBeNull();
        payload.Recommendation.Id.ShouldBe(propositions[1].Id);
        payload.Recommendation.RequiresPro.ShouldBeFalse();
    }

    [Fact]
    public async Task RecommendationEndpoint_WhenEmailIsUnconfirmed_ShouldReturnUnauthorized()
    {
        if (!_fixture.IsAvailable)
        {
            return;
        }

        await _fixture.ResetAsync();
        _fixture.UsersSessionClient.Session = SignedInSession(isPro: false) with { EmailConfirmed = false };
        var propositions = await _fixture.SeedCatalogPropositionsAsync(2);
        using var client = _fixture.CreateClient();

        using var response = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            Request(propositions[1].Id));

        response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task RecommendationEndpoint_WhenRequestIsInvalid_ShouldReturnBadRequest()
    {
        if (!_fixture.IsAvailable)
        {
            return;
        }

        await _fixture.ResetAsync();
        _fixture.UsersSessionClient.Session = SignedInSession(isPro: false);
        var propositions = await _fixture.SeedCatalogPropositionsAsync(1);
        using var client = _fixture.CreateClient();
        var invalidRequest = new NextExerciseRecommendationRequestDto(
            [new RecentExerciseCompletionDto(propositions[0].Id, 1.01)],
            [1, 1],
            "not_a_topic_mode");

        using var response = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            invalidRequest);

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task RecommendationEndpoint_ShouldFilterRestrictedCandidatesForFreeUsers()
    {
        if (!_fixture.IsAvailable)
        {
            return;
        }

        await _fixture.ResetAsync();
        var propositions = await _fixture.SeedCatalogPropositionsAsync(20);
        var source = propositions[19];
        var freeExerciseIdsToExclude = propositions.Skip(2).Take(17).Select(item => item.Id).ToArray();
        var request = Request(source.Id, freeExerciseIdsToExclude);
        using var client = _fixture.CreateClient();

        _fixture.UsersSessionClient.Session = SignedInSession(isPro: false);
        using var freeResponse = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            request);
        var freePayload = await freeResponse.Content.ReadFromJsonAsync<NextExerciseRecommendationDto>();

        _fixture.UsersSessionClient.Session = SignedInSession(isPro: true);
        using var proResponse = await client.PostAsJsonAsync(
            "/api/proposition/recommendations/next",
            request);
        var proPayload = await proResponse.Content.ReadFromJsonAsync<NextExerciseRecommendationDto>();

        freeResponse.StatusCode.ShouldBe(HttpStatusCode.OK);
        freePayload.ShouldNotBeNull();
        freePayload.Recommendation.ShouldBeNull();
        freePayload.ReasonCode.ShouldBe("no_accessible_candidate");
        proResponse.StatusCode.ShouldBe(HttpStatusCode.OK);
        proPayload.ShouldNotBeNull();
        proPayload.Recommendation.ShouldNotBeNull();
        proPayload.Recommendation.Id.ShouldBe(propositions[1].Id);
        proPayload.Recommendation.RequiresPro.ShouldBeTrue();
    }

    private static NextExerciseRecommendationRequestDto Request(
        int sourceExerciseId,
        IReadOnlyList<int>? excludedExerciseIds = null) =>
        new(
            [new RecentExerciseCompletionDto(sourceExerciseId, 0.80)],
            excludedExerciseIds ?? [],
            "prefer_same");

    private static UsersSession SignedInSession(bool isPro) =>
        new(
            UserId: "user-1",
            IsAuthenticated: true,
            IsPro: isPro,
            CurrentPeriodEndUtc: null,
            EmailConfirmed: true);
}
