namespace WriteFluency.Propositions;

public sealed record NextExerciseRecommendationDto(
    Guid RecommendationId,
    string AlgorithmVersion,
    DateTimeOffset GeneratedAtUtc,
    int SourceExerciseId,
    string ReasonCode,
    int? RankingScore,
    int CandidateCount,
    ExerciseListItemDto? Recommendation);
