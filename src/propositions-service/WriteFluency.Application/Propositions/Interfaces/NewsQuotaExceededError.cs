using FluentResults;

namespace WriteFluency.Propositions;

public sealed class NewsQuotaExceededError() : Error("The news provider's daily request quota has been reached.");
