using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using server.Tests.Fixtures;

namespace server.Tests;

/// <summary>The API as on the platform with the MCP endpoint configured (docs/decisions/0027).</summary>
public class McpAppFactory : ContractAppFactory
{
    // https, as on the platform; requests reach the API over http from the edge (X-Forwarded-Proto).
    public const string AppUrl = "https://localhost";
    public const string Resource = AppUrl + "/api/mcp";

    protected override IEnumerable<KeyValuePair<string, string>> HostSettings()
    {
        foreach (var setting in base.HostSettings()) yield return setting;
        yield return new("APP_URL", AppUrl);
        yield return new("MCP_ALLOWED_GROUPS", "platform-admins");
    }
}

/// <summary>
/// MCP sign-in and tools through real JWT validation against the stub Pocket ID: tokens must
/// carry the MCP resource as audience, and userinfo must put the user in an allowed group.
/// </summary>
public class McpTests : IClassFixture<McpAppFactory>
{
    private readonly McpAppFactory _factory;

    public McpTests(McpAppFactory factory) => _factory = factory;

    private string McpToken(string subject) =>
        _factory.Idp.CreateAccessToken("https://claude.ai/oauth/mcp-oauth-client-metadata", subject,
            audience: McpAppFactory.Resource);

    private string AppToken(string subject) =>
        _factory.Idp.CreateAccessToken(ContractAppFactory.ClientId, subject);

    private HttpClient Bearer(string token)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private async Task<McpClient> ConnectAsync(string token)
    {
        var transport = new HttpClientTransport(new HttpClientTransportOptions
        {
            Endpoint = new Uri(McpAppFactory.Resource),
            TransportMode = HttpTransportMode.StreamableHttp,
        }, Bearer(token), ownsHttpClient: true);
        return await McpClient.CreateAsync(transport);
    }

    /// <summary>A request as the platform edge forwards it: http, X-Forwarded-Proto https.</summary>
    private HttpClient ViaEdge(HttpClient? client = null)
    {
        client ??= _factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        return client;
    }

    private static async Task<HttpResponseMessage> InitializeAsync(HttpClient client)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/mcp")
        {
            Content = JsonContent.Create(new
            {
                jsonrpc = "2.0", id = 1, method = "initialize",
                @params = new { protocolVersion = "2025-06-18", capabilities = new { }, clientInfo = new { name = "t", version = "1" } },
            }),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        return await client.SendAsync(request);
    }

    private static JsonElement Json(CallToolResult result) =>
        JsonDocument.Parse(((TextContentBlock)result.Content.First(c => c is TextContentBlock)).Text).RootElement;

    [Fact]
    public async Task WithoutToken_401NamesResourceMetadata()
    {
        var response = await InitializeAsync(ViaEdge());

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var challenge = response.Headers.WwwAuthenticate.ToString();
        Assert.Contains("resource_metadata=\"https://localhost/.well-known/oauth-protected-resource/api/mcp\"", challenge);
    }

    [Fact]
    public async Task ResourceMetadata_NamesPocketIdAndTheResource()
    {
        var response = await ViaEdge().GetAsync("/.well-known/oauth-protected-resource/api/mcp");

        response.EnsureSuccessStatusCode();
        var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal(McpAppFactory.Resource, json.GetProperty("resource").GetString());
        Assert.Equal(_factory.Idp.Issuer, json.GetProperty("authorization_servers")[0].GetString());
        Assert.Contains("groups", json.GetProperty("scopes_supported").EnumerateArray().Select(e => e.GetString()));
    }

    [Fact]
    public async Task AppToken_IsRefusedByMcp()
    {
        _factory.Idp.Groups["app-token-user"] = ["platform-admins"];
        var response = await InitializeAsync(Bearer(AppToken("app-token-user")));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task McpToken_IsRefusedBySyncApi()
    {
        _factory.Idp.Groups["mcp-on-sync"] = ["platform-admins"];
        var response = await Bearer(McpToken("mcp-on-sync")).GetAsync("/api/sync/pull");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task UserOutsideAllowedGroups_IsRefused()
    {
        _factory.Idp.Groups["outsider"] = ["platform-users"];
        var response = await InitializeAsync(Bearer(McpToken("outsider")));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task OwnerReadsTheLogAndPlansAWorkout()
    {
        const string sub = "owner";
        _factory.Idp.Groups[sub] = ["platform-users", "platform-admins"];

        // The app has synced a program and a finished workout (same Pocket ID subject).
        var app = Bearer(AppToken(sub));
        var now = DateTime.UtcNow.ToString("o");
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var push = await app.PostAsJsonAsync("/api/sync/push", new
        {
            changes = new object[]
            {
                new { key = "programs:list", value = new[] { "p1" }, updatedAt = now, version = 0 },
                new { key = "programs:p1", value = new { id = "p1", name = "Strength", type = "weightlifting",
                    schedule = new { mode = "weekly", daysOfWeek = new[] { 1, 4 } }, isActive = true, createdAt = now },
                    updatedAt = now, version = 0 },
                new { key = "activities:p1", value = new[] {
                    new { id = "bench_press_1_abc", name = "Bench Press", programId = "p1", trackingType = "sets-reps-weight" },
                    // A GZCLP lift: the program id comes first (GZCLPSetup)
                    new { id = "program_1793_squat", name = "Squat", programId = "p1", trackingType = "sets-reps-weight" } },
                    updatedAt = now, version = 0 },
                new { key = $"sessions:{today}:p1", value = new { id = "s1", programId = "p1", date = today, status = "completed",
                    activities = new[] { new { activityId = "bench_press_1_abc", trackingType = "sets-reps-weight", sets = new[] {
                        new { id = "x1", setNumber = 1, weight = 135, reps = 8, isWarmup = false, timestamp = now },
                        new { id = "x2", setNumber = 2, weight = 145, reps = 6, isWarmup = false, timestamp = now } } } } },
                    updatedAt = now, version = 0 },
            },
        });
        push.EnsureSuccessStatusCode();

        await using var mcp = await ConnectAsync(McpToken(sub));

        var tools = (await mcp.ListToolsAsync()).Select(t => t.Name).ToHashSet();
        Assert.Superset(new HashSet<string> { "list_programs", "get_recent_workouts", "get_exercise_history", "plan_workout" }, tools);

        var recent = Json(await mcp.CallToolAsync("get_recent_workouts", new Dictionary<string, object?>()));
        var workout = recent.EnumerateArray().Single();
        Assert.Equal("Strength", workout.GetProperty("program").GetString());
        var bench = workout.GetProperty("exercises")[0];
        Assert.Equal("Bench Press", bench.GetProperty("exercise").GetString());
        Assert.Equal(145, bench.GetProperty("sets")[1].GetProperty("weight").GetDouble());

        var history = Json(await mcp.CallToolAsync("get_exercise_history",
            new Dictionary<string, object?> { ["exercise"] = "bench" }));
        Assert.Equal(145, history[0].GetProperty("heaviestSet").GetProperty("weight").GetDouble());

        var tomorrow = DateTime.UtcNow.AddDays(1).ToString("yyyy-MM-dd");
        var planned = Json(await mcp.CallToolAsync("plan_workout", new Dictionary<string, object?>
        {
            ["name"] = "Heavy bench",
            ["date"] = tomorrow,
            ["notes"] = "Long rests",
            ["exercises"] = new object[]
            {
                new { name = "bench press", sets = 5, reps = 3, weight = 155 },
                new { name = "Rowing", durationMinutes = 10 },
                new { name = "Squat", sets = 3, reps = 10 },
            },
        }));
        var programId = planned.GetProperty("programId").GetString()!;

        // The app's next pull brings the plan, in the shapes src/types/index.ts expects.
        var pull = await app.GetFromJsonAsync<JsonElement>("/api/sync/pull");
        var changes = pull.GetProperty("changes").EnumerateArray()
            .ToDictionary(c => c.GetProperty("key").GetString()!, c => c.GetProperty("value"));
        Assert.Equal(["p1", programId], changes["programs:list"].EnumerateArray().Select(e => e.GetString()));
        var schedule = changes[$"programs:{programId}"].GetProperty("schedule");
        Assert.Equal("once", schedule.GetProperty("mode").GetString());
        Assert.Equal(tomorrow, schedule.GetProperty("date").GetString());
        var activities = changes[$"activities:{programId}"].EnumerateArray().ToList();
        Assert.StartsWith("bench_press_", activities[0].GetProperty("id").GetString());
        Assert.Equal(155, activities[0].GetProperty("startingWeight").GetDouble());
        Assert.Equal("Workout: Long rests\n\n5 × 3 @ 155 lbs", activities[0].GetProperty("description").GetString());
        Assert.Equal("duration", activities[1].GetProperty("trackingType").GetString());
        Assert.Equal(programId, activities[1].GetProperty("programId").GetString());
        Assert.StartsWith("squat_", activities[2].GetProperty("id").GetString());
    }

    [Fact]
    public async Task OtherUsersDataIsNotVisible()
    {
        _factory.Idp.Groups["admin-two"] = ["platform-admins"];
        await using var mcp = await ConnectAsync(McpToken("admin-two"));
        var recent = Json(await mcp.CallToolAsync("get_recent_workouts", new Dictionary<string, object?>()));
        Assert.Equal(0, recent.GetArrayLength());
    }

    [Fact]
    public async Task PlanWorkout_RejectsBadInput()
    {
        _factory.Idp.Groups["validator"] = ["platform-admins"];
        await using var mcp = await ConnectAsync(McpToken("validator"));
        var result = await mcp.CallToolAsync("plan_workout", new Dictionary<string, object?>
        {
            ["name"] = "x", ["date"] = "2001-01-01", ["exercises"] = new object[] { new { name = "Squat" } },
        });
        Assert.True(result.IsError);
    }
}
