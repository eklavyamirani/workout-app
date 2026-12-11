using System.Security.Claims;
using Npgsql;
using server.Data;
using server.Models;

namespace server.Middleware;

public class UserResolverMiddleware
{
    private readonly RequestDelegate _next;

    public UserResolverMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, AppDb db)
    {
        // Identity is the token's (iss, sub). Pocket ID access tokens (RFC 9068 profile) carry no
        // email claim, and email is mutable, so it is only informational (docs/decisions/0004).
        var subjectClaim = context.User.FindFirst("sub");
        var subject = subjectClaim?.Value;
        var issuer = context.User.FindFirstValue("iss") ?? subjectClaim?.Issuer;
        var email = context.User.FindFirstValue("email");

        if (string.IsNullOrEmpty(subject) || string.IsNullOrEmpty(issuer))
        {
            context.Response.StatusCode = 401;
            return;
        }

        await using var conn = await db.OpenConnectionAsync();

        // Find or create user (autocommit, before the user scope: 'users' has no RLS)
        var userId = await UserDirectory.FindOrCreateAsync(conn, issuer, subject, email);

        // The whole request runs in one transaction carrying the RLS user id (see UserScope).
        // Endpoints that write commit it before responding; anything left uncommitted is
        // rolled back when the transaction is disposed.
        await using var transaction = await UserScope.BeginAsync(conn, userId);

        context.Items["User"] = new UserInfo(userId, issuer, subject, email);
        context.Items["DbConnection"] = conn;
        context.Items["DbTransaction"] = transaction;

        await _next(context);
    }
}
