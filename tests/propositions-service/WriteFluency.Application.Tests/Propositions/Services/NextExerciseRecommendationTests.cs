using Microsoft.EntityFrameworkCore;
using Shouldly;
using WriteFluency.Application;
using WriteFluency.Data;

namespace WriteFluency.Propositions;

public sealed class NextExerciseRecommendationTests : ApplicationTestBase
{
    private readonly IAppDbContext _context;
    private readonly PropositionService _service;

    public NextExerciseRecommendationTests()
    {
        _context = GetService<IAppDbContext>();
        _service = GetService<PropositionService>();
    }

    [Fact]
    public async Task Recommendation_ShouldRankLevelTopicDurationAndRecency()
    {
        var source = CreateProposition(
            "Source",
            SubjectEnum.Business,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 60);
        var best = CreateProposition(
            "Best",
            SubjectEnum.Business,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 50,
            createdAt: DateTime.UtcNow.AddDays(-1));
        var longer = CreateProposition(
            "Longer",
            SubjectEnum.Business,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 90,
            createdAt: DateTime.UtcNow.AddDays(-1));
        var otherTopic = CreateProposition(
            "Other topic",
            SubjectEnum.Science,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 50,
            createdAt: DateTime.UtcNow.AddDays(-1));
        await SeedAsync(source, best, longer, otherTopic);

        var result = await RecommendAsync(source, 0.80);

        result.AlgorithmVersion.ShouldBe("next-exercise-v1");
        result.RecommendationId.ShouldNotBe(Guid.Empty);
        result.SourceExerciseId.ShouldBe(source.Id);
        result.CandidateCount.ShouldBe(3);
        result.RankingScore.ShouldBe(100);
        result.ReasonCode.ShouldBe("same_level_same_topic");
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(best.Id);
        result.Recommendation.RequiresPro.ShouldBeFalse();
    }

    [Fact]
    public async Task Recommendation_WhenScoresTie_ShouldPreferTargetLevelMatch()
    {
        var source = CreateProposition(
            "Source",
            SubjectEnum.Business,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 60);
        var targetLevel = CreateProposition(
            "Target level",
            SubjectEnum.Science,
            ComplexityEnum.Intermediate,
            audioDurationSeconds: 90,
            createdAt: DateTime.UtcNow.AddDays(-40));
        var easierWithBonuses = CreateProposition(
            "Easier with bonuses",
            SubjectEnum.Business,
            ComplexityEnum.Beginner,
            audioDurationSeconds: 50,
            createdAt: DateTime.UtcNow.AddDays(-1));
        await SeedAsync(source, targetLevel, easierWithBonuses);

        var result = await RecommendAsync(source, 0.64);

        result.Recommendation.ShouldNotBeNull();
        result.RankingScore.ShouldBe(50);
        result.Recommendation.Id.ShouldBe(targetLevel.Id);
    }

    [Fact]
    public async Task Recommendation_WhenLevelAndScoreTie_ShouldPreferNewestThenHighestId()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var older = CreateProposition(
            "Older",
            SubjectEnum.Science,
            ComplexityEnum.Beginner,
            createdAt: DateTime.UtcNow.AddDays(-45));
        var tiedLowerId = CreateProposition(
            "Tied lower ID",
            SubjectEnum.Science,
            ComplexityEnum.Beginner,
            createdAt: DateTime.UtcNow.AddDays(-35));
        var tiedHigherId = CreateProposition(
            "Tied higher ID",
            SubjectEnum.Science,
            ComplexityEnum.Beginner,
            createdAt: tiedLowerId.CreatedAt);
        await SeedAsync(source, older, tiedLowerId, tiedHigherId);

        var result = await RecommendAsync(source, 0.80);

        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(tiedHigherId.Id);
    }

    [Fact]
    public async Task Recommendation_WithDifferentTopicMode_ShouldHardExcludeSourceTopic()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var sameTopic = CreateProposition("Same", SubjectEnum.Business, ComplexityEnum.Beginner);
        var differentTopic = CreateProposition("Different", SubjectEnum.Science, ComplexityEnum.Beginner);
        await SeedAsync(source, sameTopic, differentTopic);

        var result = await RecommendAsync(source, 0.80, topicMode: "different_from_source");

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(differentTopic.Id);
        result.ReasonCode.ShouldBe("same_level_new_topic");
    }

    [Fact]
    public async Task Recommendation_BelowSixtyFivePercent_ShouldForbidHarderExercises()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Intermediate);
        var easier = CreateProposition("Easier", SubjectEnum.Business, ComplexityEnum.Beginner);
        var harder = CreateProposition("Harder", SubjectEnum.Business, ComplexityEnum.Advanced);
        await SeedAsync(source, easier, harder);

        var result = await RecommendAsync(source, 0.64);

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(easier.Id);
        result.ReasonCode.ShouldBe("fallback_unseen");
    }

    [Theory]
    [InlineData(0.65)]
    [InlineData(0.90)]
    public async Task Recommendation_AtAccuracyBoundaries_ShouldStayAtCurrentLevel(double accuracy)
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Intermediate);
        var sameLevel = CreateProposition("Same level", SubjectEnum.Science, ComplexityEnum.Intermediate);
        var easier = CreateProposition("Easier", SubjectEnum.Business, ComplexityEnum.Beginner);
        await SeedAsync(source, sameLevel, easier);

        var result = await RecommendAsync(source, accuracy);

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(sameLevel.Id);
    }

    [Fact]
    public async Task Recommendation_AfterTwoDistinctStrongCompletions_ShouldPromoteOneLevel()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var previous = CreateProposition("Previous", SubjectEnum.Science, ComplexityEnum.Beginner);
        var sameLevel = CreateProposition("Stay", SubjectEnum.Business, ComplexityEnum.Beginner);
        var nextLevel = CreateProposition("Level up", SubjectEnum.Business, ComplexityEnum.Intermediate);
        await SeedAsync(source, previous, sameLevel, nextLevel);

        var result = await RecommendAsync(
            source,
            0.91,
            recentCompletions:
            [
                new RecentExerciseCompletionDto(source.Id, 0.91),
                new RecentExerciseCompletionDto(previous.Id, 0.95)
            ]);

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(nextLevel.Id);
        result.ReasonCode.ShouldBe("level_up_same_topic");
    }

    [Fact]
    public async Task Recommendation_RetriesOfSameExercise_ShouldNotCountAsTwoStrongCompletions()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var sameLevel = CreateProposition("Stay", SubjectEnum.Business, ComplexityEnum.Beginner);
        var nextLevel = CreateProposition("Level up", SubjectEnum.Business, ComplexityEnum.Intermediate);
        await SeedAsync(source, sameLevel, nextLevel);

        var result = await RecommendAsync(
            source,
            0.95,
            recentCompletions:
            [
                new RecentExerciseCompletionDto(source.Id, 0.95),
                new RecentExerciseCompletionDto(source.Id, 0.94)
            ]);

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(sameLevel.Id);
        result.ReasonCode.ShouldBe("same_level_same_topic");
    }

    [Fact]
    public async Task Recommendation_WhenPromotedLevelIsUnavailable_ShouldFallBackToCurrentLevel()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var previous = CreateProposition("Previous", SubjectEnum.Science, ComplexityEnum.Beginner);
        var fallback = CreateProposition("Fallback", SubjectEnum.Business, ComplexityEnum.Beginner);
        await SeedAsync(source, previous, fallback);

        var result = await RecommendAsync(
            source,
            0.95,
            recentCompletions:
            [
                new RecentExerciseCompletionDto(source.Id, 0.95),
                new RecentExerciseCompletionDto(previous.Id, 0.96)
            ]);

        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(fallback.Id);
        result.ReasonCode.ShouldBe("same_level_same_topic");
    }

    [Fact]
    public async Task Recommendation_ForAdvancedExercise_ShouldRemainAdvanced()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Advanced);
        var previous = CreateProposition("Previous", SubjectEnum.Science, ComplexityEnum.Advanced);
        var advanced = CreateProposition("Advanced", SubjectEnum.Business, ComplexityEnum.Advanced);
        await SeedAsync(source, previous, advanced);

        var result = await RecommendAsync(
            source,
            0.99,
            recentCompletions:
            [
                new RecentExerciseCompletionDto(source.Id, 0.99),
                new RecentExerciseCompletionDto(previous.Id, 0.99)
            ]);

        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(advanced.Id);
        result.Recommendation.Level.ShouldBe(ComplexityEnum.Advanced);
    }

    [Fact]
    public async Task Recommendation_ShouldExcludeEveryRecentAndExplicitlyExcludedExercise()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        var recent = CreateProposition("Recent", SubjectEnum.Business, ComplexityEnum.Beginner);
        var excluded = CreateProposition("Excluded", SubjectEnum.Business, ComplexityEnum.Beginner);
        var remaining = CreateProposition("Remaining", SubjectEnum.Science, ComplexityEnum.Beginner);
        await SeedAsync(source, recent, excluded, remaining);

        var result = await RecommendAsync(
            source,
            0.80,
            excludedExerciseIds: [excluded.Id],
            recentCompletions:
            [
                new RecentExerciseCompletionDto(source.Id, 0.80),
                new RecentExerciseCompletionDto(recent.Id, 0.70)
            ]);

        result.CandidateCount.ShouldBe(1);
        result.Recommendation.ShouldNotBeNull();
        result.Recommendation.Id.ShouldBe(remaining.Id);
    }

    [Fact]
    public async Task Recommendation_ForFreeUser_ShouldOnlyUseLatestEighteenExercises()
    {
        var baseTime = DateTime.UtcNow.AddDays(-1);
        var restrictedBest = CreateProposition(
            "Restricted best",
            SubjectEnum.Business,
            ComplexityEnum.Beginner,
            createdAt: baseTime);
        var freeAlternative = CreateProposition(
            "Free alternative",
            SubjectEnum.Science,
            ComplexityEnum.Beginner,
            createdAt: baseTime.AddMinutes(18));
        var source = CreateProposition(
            "Source",
            SubjectEnum.Business,
            ComplexityEnum.Beginner,
            createdAt: baseTime.AddMinutes(19));
        var fillers = Enumerable.Range(1, 17)
            .Select(index => CreateProposition(
                $"Filler {index}",
                SubjectEnum.General,
                ComplexityEnum.Beginner,
                createdAt: baseTime.AddMinutes(index)))
            .ToArray();
        await SeedAsync([restrictedBest, .. fillers, freeAlternative, source]);
        var excludedFillers = fillers.Select(proposition => proposition.Id).ToArray();

        var freeResult = await RecommendAsync(
            source,
            0.80,
            isPro: false,
            excludedExerciseIds: excludedFillers);
        var proResult = await RecommendAsync(
            source,
            0.80,
            isPro: true,
            excludedExerciseIds: excludedFillers);

        freeResult.Recommendation.ShouldNotBeNull();
        freeResult.Recommendation.Id.ShouldBe(freeAlternative.Id);
        freeResult.Recommendation.RequiresPro.ShouldBeFalse();
        proResult.Recommendation.ShouldNotBeNull();
        proResult.Recommendation.Id.ShouldBe(restrictedBest.Id);
        proResult.Recommendation.RequiresPro.ShouldBeTrue();
    }

    [Fact]
    public async Task Recommendation_WhenSourceIsDeleted_ShouldReturnSourceUnavailable()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        source.IsDeleted = true;
        source.DeletedAt = DateTime.UtcNow;
        await SeedAsync(source);

        var result = await RecommendAsync(source, 0.80);

        result.ReasonCode.ShouldBe("source_unavailable");
        result.CandidateCount.ShouldBe(0);
        result.RankingScore.ShouldBeNull();
        result.Recommendation.ShouldBeNull();
    }

    [Fact]
    public async Task Recommendation_WhenNoCandidateExists_ShouldReturnEmptyResult()
    {
        var source = CreateProposition("Source", SubjectEnum.Business, ComplexityEnum.Beginner);
        await SeedAsync(source);

        var result = await RecommendAsync(source, 0.80);

        result.ReasonCode.ShouldBe("no_accessible_candidate");
        result.CandidateCount.ShouldBe(0);
        result.RankingScore.ShouldBeNull();
        result.Recommendation.ShouldBeNull();
    }

    private Task<NextExerciseRecommendationDto> RecommendAsync(
        Proposition source,
        double accuracy,
        bool isPro = false,
        IReadOnlyList<int>? excludedExerciseIds = null,
        IReadOnlyList<RecentExerciseCompletionDto>? recentCompletions = null,
        string topicMode = "prefer_same") =>
        _service.GetNextExerciseRecommendationAsync(
            new NextExerciseRecommendationRequestDto(
                recentCompletions ?? [new RecentExerciseCompletionDto(source.Id, accuracy)],
                excludedExerciseIds ?? [],
                topicMode),
            isPro);

    private async Task SeedAsync(params Proposition[] propositions)
    {
        await _context.Propositions.AddRangeAsync(propositions);
        await _context.SaveChangesAsync();
    }

    private static Proposition CreateProposition(
        string title,
        SubjectEnum subject,
        ComplexityEnum complexity,
        int audioDurationSeconds = 60,
        DateTime? createdAt = null)
    {
        var text = "Test proposition text.";
        return new Proposition
        {
            PublishedOn = DateTime.UtcNow.Date,
            SubjectId = subject,
            ComplexityId = complexity,
            AudioFileId = Guid.NewGuid().ToString("N"),
            Voice = "test-voice",
            AudioDurationSeconds = audioDurationSeconds,
            Text = text,
            TextLength = text.Length,
            Title = title,
            CreatedAt = createdAt ?? DateTime.UtcNow.AddDays(-1),
            NewsInfo = new NewsInfo
            {
                Id = Guid.NewGuid().ToString("N"),
                Title = title,
                Description = "Test description.",
                Url = $"https://example.com/{Guid.NewGuid():N}",
                ImageUrl = "https://example.com/image.jpg",
                Text = "Test article text.",
                TextLength = "Test article text.".Length
            }
        };
    }
}
