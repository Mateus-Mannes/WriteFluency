using FluentResults;
using Microsoft.AspNetCore.Http.HttpResults;
using WriteFluency.Endpoints;
using WriteFluency.WebApi.Users;

namespace WriteFluency.Propositions;

public class PropositionEndpointGroup : IEndpointMapper
{
    private const string NoStoreCacheControl = "no-store";

    public void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("proposition").WithTags("Propositions");
        group.MapGet("/{id}", GetPropositionAsync)
            .Produces<PropositionMetadataDto>();
        group.MapPost("/{id}/begin", BeginExerciseAsync)
            .Produces<BeginExerciseResultDto>();
        group.MapPost("/{id}/preview-access", PreviewExerciseAccessAsync)
            .Produces<PreviewExerciseAccessResultDto>();
        group.MapGet("/exercises", GetExercisesAsync)
            .Produces<PagedResultDto<ExerciseListItemDto>>();
        group.MapPost("/recommendations/next", GetNextExerciseRecommendationAsync)
            .Produces<NextExerciseRecommendationDto>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status401Unauthorized);
        
        // Regenerate endpoint only available in Development
        var env = endpoints.ServiceProvider.GetRequiredService<IHostEnvironment>();
        if (env.IsDevelopment())
        {
            group.MapPost("/{id}/regenerate", RegeneratePropositionAsync)
                .WithDescription("Development only: Regenerate proposition from existing data");
        }
        
        group.MapGet("/topics", GetTopics).Produces<Result<TopicsDto>>();
    }

    public async Task<Results<Ok<PropositionMetadataDto>, InternalServerError<string>, NotFound<string>>> GetPropositionAsync(
        int id,
        PropositionService propositionService,
        ILogger<PropositionEndpointGroup> logger,
        CancellationToken cancellationToken)
    {
        try
        {
            var proposition = await propositionService.GetMetadataAsync(id, cancellationToken);

            if (proposition is null)
            {
                return TypedResults.NotFound("Proposition not found");
            }

            return TypedResults.Ok(proposition);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error retrieving proposition");
            return TypedResults.InternalServerError("Unable to retrieve proposition");
        }
    }

    public async Task<Results<Ok<BeginExerciseResultDto>, InternalServerError<string>, NotFound<string>>> BeginExerciseAsync(
        int id,
        HttpRequest request,
        HttpResponse response,
        PropositionService propositionService,
        IUsersSessionClient usersSessionClient,
        AnonymousCatalogAccessFingerprintService anonymousFingerprintService,
        ILogger<PropositionEndpointGroup> logger,
        CancellationToken cancellationToken)
    {
        response.Headers.CacheControl = NoStoreCacheControl;

        try
        {
            var session = await usersSessionClient.GetSessionAsync(request, cancellationToken);
            var accessContext = CreateAccessContext(session, request, anonymousFingerprintService);
            var result = await propositionService.BeginExerciseAsync(id, accessContext, cancellationToken);

            if (result is null)
            {
                return TypedResults.NotFound("Proposition not found");
            }

            return TypedResults.Ok(result);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error beginning proposition {PropositionId}", id);
            return TypedResults.InternalServerError("Unable to begin exercise");
        }
    }

    public async Task<Results<Ok<PreviewExerciseAccessResultDto>, InternalServerError<string>, NotFound<string>>> PreviewExerciseAccessAsync(
        int id,
        HttpRequest request,
        HttpResponse response,
        PropositionService propositionService,
        IUsersSessionClient usersSessionClient,
        AnonymousCatalogAccessFingerprintService anonymousFingerprintService,
        ILogger<PropositionEndpointGroup> logger,
        CancellationToken cancellationToken)
    {
        response.Headers.CacheControl = NoStoreCacheControl;

        try
        {
            var session = await usersSessionClient.GetSessionAsync(request, cancellationToken);
            var accessContext = CreateAccessContext(session, request, anonymousFingerprintService);
            var result = await propositionService.PreviewExerciseAccessAsync(id, accessContext, cancellationToken);

            if (result is null)
            {
                return TypedResults.NotFound("Proposition not found");
            }

            return TypedResults.Ok(result);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error previewing proposition access {PropositionId}", id);
            return TypedResults.InternalServerError("Unable to preview exercise access");
        }
    }

    public IResult GetTopics()
    {
        return Results.Ok(new TopicsDto(
            Enum.GetNames(typeof(ComplexityEnum)),
            Enum.GetNames(typeof(SubjectEnum))));
    }

    public async Task<Results<Ok<Proposition>, InternalServerError<string>, NotFound<string>, BadRequest<string>>> RegeneratePropositionAsync(
        int id,
        PropositionService propositionService,
        ILogger<PropositionEndpointGroup> logger)
    {
        try
        {
            var result = await propositionService.RegeneratePropositionAsync(id);

            if (result.IsFailed)
            {
                var errorMessage = string.Join(", ", result.Errors.Select(e => e.Message));
                
                if (errorMessage.Contains("not found"))
                {
                    return TypedResults.NotFound(errorMessage);
                }
                
                return TypedResults.BadRequest(errorMessage);
            }

            return TypedResults.Ok(result.Value);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error regenerating proposition");
            return TypedResults.InternalServerError("Unable to regenerate proposition");
        }
    }

    public async Task<Results<Ok<PagedResultDto<ExerciseListItemDto>>, InternalServerError<string>>> 
        GetExercisesAsync(
            [AsParameters] ExerciseFilterDto filter,
            PropositionService propositionService,
            ILogger<PropositionEndpointGroup> logger,
            CancellationToken cancellationToken)
    {
        try
        {
            var result = await propositionService.GetExercisesAsync(filter, cancellationToken);
            return TypedResults.Ok(result);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error retrieving exercises list");
            return TypedResults.InternalServerError("Unable to retrieve exercises");
        }
    }

    public async Task<Results<
        Ok<NextExerciseRecommendationDto>,
        BadRequest<string>,
        UnauthorizedHttpResult,
        InternalServerError<string>>> GetNextExerciseRecommendationAsync(
            NextExerciseRecommendationRequestDto requestDto,
            HttpRequest request,
            HttpResponse response,
            PropositionService propositionService,
            IUsersSessionClient usersSessionClient,
            ILogger<PropositionEndpointGroup> logger,
            CancellationToken cancellationToken)
    {
        response.Headers.CacheControl = NoStoreCacheControl;

        try
        {
            var session = await usersSessionClient.GetSessionAsync(request, cancellationToken);
            if (!session.IsAuthenticated
                || !session.EmailConfirmed
                || string.IsNullOrWhiteSpace(session.UserId))
            {
                return TypedResults.Unauthorized();
            }

            var validationError = ValidateRecommendationRequest(requestDto);
            if (validationError is not null)
            {
                return TypedResults.BadRequest(validationError);
            }

            var result = await propositionService.GetNextExerciseRecommendationAsync(
                requestDto,
                session.IsPro,
                cancellationToken);
            return TypedResults.Ok(result);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Error generating a next-exercise recommendation");
            return TypedResults.InternalServerError("Unable to recommend an exercise");
        }
    }

    private static string? ValidateRecommendationRequest(NextExerciseRecommendationRequestDto request)
    {
        if (request.RecentCompletions is null || request.RecentCompletions.Count == 0)
        {
            return "At least one recent completion is required.";
        }

        if (request.RecentCompletions.Count > 10)
        {
            return "RecentCompletions cannot contain more than 10 items.";
        }

        if (request.RecentCompletions.Any(completion =>
                completion is null
                || completion.ExerciseId <= 0
                || !double.IsFinite(completion.AccuracyPercentage)
                || completion.AccuracyPercentage is < 0 or > 1))
        {
            return "Each recent completion must have a positive exerciseId and accuracyPercentage from 0 to 1.";
        }

        if (request.ExcludedExerciseIds is null)
        {
            return "ExcludedExerciseIds is required.";
        }

        if (request.ExcludedExerciseIds.Count > 300)
        {
            return "ExcludedExerciseIds cannot contain more than 300 items.";
        }

        if (request.ExcludedExerciseIds.Any(exerciseId => exerciseId <= 0)
            || request.ExcludedExerciseIds.Distinct().Count() != request.ExcludedExerciseIds.Count)
        {
            return "ExcludedExerciseIds must contain distinct positive exercise IDs.";
        }

        if (!string.Equals(request.TopicMode, "prefer_same", StringComparison.Ordinal)
            && !string.Equals(request.TopicMode, "different_from_source", StringComparison.Ordinal))
        {
            return "TopicMode must be either 'prefer_same' or 'different_from_source'.";
        }

        return null;
    }

    private static PropositionAccessContext CreateAccessContext(
        UsersSession session,
        HttpRequest request,
        AnonymousCatalogAccessFingerprintService anonymousFingerprintService)
    {
        var anonymousFingerprint = session.IsAuthenticated
            ? null
            : anonymousFingerprintService.CreateFingerprint(request);

        return new PropositionAccessContext(
            session.IsAuthenticated,
            session.IsPro,
            session.UserId,
            anonymousFingerprint?.Hash,
            anonymousFingerprint?.IpAddress);
    }
}
