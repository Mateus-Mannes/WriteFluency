namespace WriteFluency.Propositions;

public sealed record NextExerciseRecommendationRequestDto(
    IReadOnlyList<RecentExerciseCompletionDto> RecentCompletions,
    IReadOnlyList<int> ExcludedExerciseIds,
    string TopicMode);
