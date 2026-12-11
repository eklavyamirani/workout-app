namespace server.Mcp;

/// <summary>
/// Configuration of the MCP endpoint (docs/decisions/0027). The endpoint exists only when all
/// of these are set, so a deployment without them serves no MCP at all:
/// <list type="bullet">
/// <item><c>APP_URL</c>: the app's public URL; the MCP resource is <c>{APP_URL}/api/mcp</c>,
/// the audience Pocket ID puts in Claude's tokens (app-platform record 0193).</item>
/// <item><c>OIDC_ISSUER</c>: the platform IdP (runtime contract).</item>
/// <item><c>MCP_ALLOWED_GROUPS</c>: Pocket ID groups whose members may connect. Any Pocket ID
/// account can get a token for the resource, so this is what limits access.</item>
/// </list>
/// <c>MCP_EXTRA_AUDIENCES</c> (normally empty) accepts other audiences too, in case a Claude
/// surface requests a token without the RFC 8707 resource.
/// </summary>
public sealed record McpSettings(
    string Resource,
    string Issuer,
    IReadOnlyList<string> AllowedGroups,
    IReadOnlyList<string> ExtraAudiences)
{
    public const string Path = "/api/mcp";
    public const string BearerScheme = "McpBearer";
    public const string Policy = "Mcp";

    /// <summary>RFC 9728 metadata URL for the resource (served by the API, routed at the edge).</summary>
    public string ResourceMetadataUrl =>
        new Uri(new Uri(Resource), "/.well-known/oauth-protected-resource" + Path).ToString();

    public IEnumerable<string> Audiences => ExtraAudiences.Prepend(Resource);

    public static McpSettings? FromConfiguration(IConfiguration configuration, string? issuer)
    {
        var appUrl = configuration["APP_URL"] ?? configuration["Mcp:AppUrl"];
        var groups = List(configuration["MCP_ALLOWED_GROUPS"] ?? configuration["Mcp:AllowedGroups"]);
        if (string.IsNullOrWhiteSpace(appUrl) || string.IsNullOrWhiteSpace(issuer) || groups.Count == 0)
        {
            return null;
        }
        return new McpSettings(
            appUrl.TrimEnd('/') + Path,
            issuer,
            groups,
            List(configuration["MCP_EXTRA_AUDIENCES"]));
    }

    private static List<string> List(string? value) =>
        (value ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
}
