using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;

namespace server.Mcp;

/// <summary>
/// The second half of MCP token validation. JwtBearer has already checked the signature,
/// issuer, audience (the MCP resource) and expiry. Pocket ID access tokens carry no groups, so
/// this asks the IdP's userinfo endpoint (once per token, cached for five minutes) and admits
/// the token only if userinfo names the same subject and one of <c>MCP_ALLOWED_GROUPS</c>.
/// Any failure refuses the token (docs/decisions/0027; same check as papertrade, record 0192).
/// </summary>
public sealed class McpAccessCheck
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(5);
    private readonly ConcurrentDictionary<string, (DateTimeOffset Until, UserInfoResult Info)> _cache = new();
    private readonly McpSettings _settings;
    private readonly ILogger<McpAccessCheck> _logger;

    public McpAccessCheck(McpSettings settings, ILogger<McpAccessCheck> logger)
    {
        _settings = settings;
        _logger = logger;
    }

    public sealed record UserInfoResult(string? Subject, IReadOnlyList<string> Groups);

    public async Task OnTokenValidated(TokenValidatedContext context)
    {
        var subject = context.Principal?.FindFirstValue("sub");
        var token = context.SecurityToken?.UnsafeToString();
        if (string.IsNullOrEmpty(subject) || string.IsNullOrEmpty(token))
        {
            context.Fail("token has no subject");
            return;
        }

        UserInfoResult info;
        try
        {
            info = await UserInfoAsync(context, token);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "MCP token refused: userinfo failed");
            context.Fail("userinfo failed");
            return;
        }

        if (info.Subject != subject)
        {
            _logger.LogWarning("MCP token refused: userinfo subject differs");
            context.Fail("userinfo subject differs");
            return;
        }
        if (!info.Groups.Intersect(_settings.AllowedGroups, StringComparer.Ordinal).Any())
        {
            _logger.LogInformation("MCP token for {Subject} refused: not in {Groups}",
                subject, string.Join(",", _settings.AllowedGroups));
            context.Fail("not in an allowed group");
            return;
        }

        var identity = (ClaimsIdentity)context.Principal!.Identity!;
        foreach (var group in info.Groups)
        {
            identity.AddClaim(new Claim("groups", group));
        }
    }

    private async Task<UserInfoResult> UserInfoAsync(TokenValidatedContext context, string token)
    {
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        if (_cache.TryGetValue(key, out var hit) && hit.Until > DateTimeOffset.UtcNow)
        {
            return hit.Info;
        }

        var configuration = await context.Options.ConfigurationManager!
            .GetConfigurationAsync(context.HttpContext.RequestAborted);
        if (string.IsNullOrEmpty(configuration.UserInfoEndpoint))
        {
            throw new InvalidOperationException("the issuer publishes no userinfo endpoint");
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, configuration.UserInfoEndpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await context.Options.Backchannel.SendAsync(request, context.HttpContext.RequestAborted);
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(context.HttpContext.RequestAborted));

        var root = json.RootElement;
        var subject = root.TryGetProperty("sub", out var sub) ? sub.GetString() : null;
        var groups = root.TryGetProperty("groups", out var g) && g.ValueKind == JsonValueKind.Array
            ? g.EnumerateArray().Select(e => e.GetString()).OfType<string>().ToList()
            : new List<string>();
        var info = new UserInfoResult(subject, groups);

        if (_cache.Count > 1000)
        {
            _cache.Clear();
        }
        _cache[key] = (DateTimeOffset.UtcNow + CacheFor, info);
        return info;
    }
}
