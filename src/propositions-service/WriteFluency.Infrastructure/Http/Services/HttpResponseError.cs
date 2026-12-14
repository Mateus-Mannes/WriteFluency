using System.Net;
using FluentResults;

namespace WriteFluency.Infrastructure.Http.Services;

internal sealed class HttpResponseError(HttpStatusCode statusCode, string message) : Error(message)
{
    public HttpStatusCode StatusCode { get; } = statusCode;
}
