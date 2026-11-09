using System.Collections.Concurrent;
using WriteFluency.Users.WebApi.Email;

namespace WriteFluency.Users.IntegrationTests.Infrastructure;

public sealed class TestEmailSender : IAppEmailSender
{
    private readonly ConcurrentQueue<TestEmailMessage> _messages = new();
    private readonly object _blockingSendLock = new();
    private TaskCompletionSource<bool>? _blockingSendStarted;
    private TaskCompletionSource<bool>? _blockingSendRelease;

    public Task SendAsync(string toEmail, string subject, string htmlBody, string textBody, CancellationToken cancellationToken = default)
    {
        _messages.Enqueue(new TestEmailMessage(toEmail, subject, htmlBody, textBody, null, null, null));
        return Task.CompletedTask;
    }

    public async Task SendAsync(AppEmailMessage message, CancellationToken cancellationToken = default)
    {
        TaskCompletionSource<bool>? started;
        TaskCompletionSource<bool>? release;
        lock (_blockingSendLock)
        {
            started = _blockingSendStarted;
            release = _blockingSendRelease;
        }

        if (started is not null && release is not null)
        {
            started.TrySetResult(true);
            await release.Task.WaitAsync(cancellationToken);
            lock (_blockingSendLock)
            {
                if (ReferenceEquals(_blockingSendRelease, release))
                {
                    _blockingSendStarted = null;
                    _blockingSendRelease = null;
                }
            }
        }

        _messages.Enqueue(new TestEmailMessage(
            message.ToEmail,
            message.Subject,
            message.HtmlBody,
            message.TextBody,
            message.Category,
            message.StableMessageIdKey,
            message.Headers));
    }

    public void BlockNextStructuredSend()
    {
        lock (_blockingSendLock)
        {
            _blockingSendStarted = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _blockingSendRelease = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        }
    }

    public Task WaitForBlockedSendAsync(CancellationToken cancellationToken = default)
    {
        lock (_blockingSendLock)
        {
            return (_blockingSendStarted
                ?? throw new InvalidOperationException("No structured email send is blocked."))
                .Task
                .WaitAsync(cancellationToken);
        }
    }

    public void ReleaseBlockedSend()
    {
        lock (_blockingSendLock)
        {
            _blockingSendRelease?.TrySetResult(true);
        }
    }

    public IReadOnlyList<TestEmailMessage> Messages => _messages.ToArray();

    public TestEmailMessage? FindLastBySubjectContains(string subjectPart)
    {
        return _messages.ToArray().LastOrDefault(m =>
            m.Subject.Contains(subjectPart, StringComparison.OrdinalIgnoreCase));
    }

    public void Clear()
    {
        lock (_blockingSendLock)
        {
            _blockingSendRelease?.TrySetResult(true);
            _blockingSendStarted = null;
            _blockingSendRelease = null;
        }

        while (_messages.TryDequeue(out _))
        {
        }
    }
}

public sealed record TestEmailMessage(
    string ToEmail,
    string Subject,
    string HtmlBody,
    string TextBody,
    string? Category,
    string? StableMessageIdKey,
    IReadOnlyDictionary<string, string>? Headers);
