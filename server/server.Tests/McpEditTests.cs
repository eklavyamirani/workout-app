using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using server.Tests.Fixtures;

namespace server.Tests;

/// <summary>
/// update_planned_workout, delete_planned_workout and end_workout (docs/decisions/0028), checked
/// through what the app pulls afterwards. Each test is its own Pocket ID user.
/// </summary>
public class McpEditTests : IClassFixture<McpAppFactory>
{
    private readonly McpAppFactory _factory;

    public McpEditTests(McpAppFactory factory) => _factory = factory;

    // ------------------------------------------------------------------ harness

    private HttpClient App(string sub)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            _factory.Idp.CreateAccessToken(ContractAppFactory.ClientId, sub));
        return client;
    }

    private async Task<McpClient> Mcp(string sub)
    {
        _factory.Idp.Groups[sub] = ["platform-admins"];
        var http = _factory.CreateClient();
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            _factory.Idp.CreateAccessToken("https://claude.ai/oauth/mcp-oauth-client-metadata", sub, audience: McpAppFactory.Resource));
        return await McpClient.CreateAsync(new HttpClientTransport(new HttpClientTransportOptions
        {
            Endpoint = new Uri(McpAppFactory.Resource),
            TransportMode = HttpTransportMode.StreamableHttp,
        }, http, ownsHttpClient: true));
    }

    private static async Task Push(HttpClient app, params (string Key, object Value)[] changes)
    {
        // Current versions, so a push can also update existing keys.
        var versions = (await Pull(app)).ToDictionary(c => c.Key, c => c.Value.Version);
        var now = DateTime.UtcNow.ToString("o");
        var response = await app.PostAsJsonAsync("/api/sync/push", new
        {
            changes = changes.Select(c => new { key = c.Key, value = c.Value, updatedAt = now, version = versions.GetValueOrDefault(c.Key) }),
        });
        response.EnsureSuccessStatusCode();
        var results = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("results");
        Assert.All(results.EnumerateArray(), r => Assert.Equal("ok", r.GetProperty("status").GetString()));
    }

    private sealed record Row(JsonElement Value, int Version, bool Deleted);

    private static async Task<Dictionary<string, Row>> Pull(HttpClient app)
    {
        var pull = await app.GetFromJsonAsync<JsonElement>("/api/sync/pull");
        return pull.GetProperty("changes").EnumerateArray().ToDictionary(
            c => c.GetProperty("key").GetString()!,
            c => new Row(c.GetProperty("value"), c.GetProperty("version").GetInt32(), c.GetProperty("deleted").GetBoolean()));
    }

    private static JsonElement Json(CallToolResult result)
    {
        Assert.True(result.IsError != true, Text(result));
        return JsonDocument.Parse(Text(result)).RootElement;
    }

    private static string Text(CallToolResult result) =>
        ((TextContentBlock)result.Content.First(c => c is TextContentBlock)).Text;

    private static string Tomorrow => DateTime.UtcNow.AddDays(1).ToString("yyyy-MM-dd");
    private static string InDays(int n) => DateTime.UtcNow.AddDays(n).ToString("yyyy-MM-dd");

    private static async Task<string> Plan(McpClient mcp, string date)
    {
        var planned = Json(await mcp.CallToolAsync("plan_workout", new Dictionary<string, object?>
        {
            ["name"] = "Heavy day",
            ["date"] = date,
            ["notes"] = "Long rests",
            ["exercises"] = new object[]
            {
                new { name = "Squat", sets = 5, reps = 3, weight = 225, notes = "Belt on" },
                new { name = "Pull-up", sets = 3, reps = 8, weight = 0 },
                new { name = "Bike", durationMinutes = 10 },
            },
        }));
        return planned.GetProperty("programId").GetString()!;
    }

    // -------------------------------------------------------------------- tools

    [Fact]
    public async Task ListsAllTools()
    {
        await using var mcp = await Mcp("lists-tools");
        var tools = (await mcp.ListToolsAsync()).Select(t => t.Name).ToHashSet();
        Assert.Equal(new HashSet<string> { "list_programs", "get_recent_workouts", "get_exercise_history", "plan_workout",
            "update_planned_workout", "delete_planned_workout", "end_workout" }, tools);
    }

    [Fact]
    public async Task UpdateDateAndNotes_KeepsExercisesAndTheirIds()
    {
        const string sub = "update-date";
        await using var mcp = await Mcp(sub);
        var id = await Plan(mcp, Tomorrow);
        var before = (await Pull(App(sub)))[$"activities:{id}"].Value.EnumerateArray().Select(a => a.GetProperty("id").GetString()).ToList();

        var updated = Json(await mcp.CallToolAsync("update_planned_workout", new Dictionary<string, object?>
        {
            ["programId"] = id, ["date"] = InDays(3), ["notes"] = "Short rests", ["name"] = "Moved day",
        }));
        Assert.Equal(InDays(3), updated.GetProperty("date").GetString());

        var rows = await Pull(App(sub));
        var program = rows[$"programs:{id}"].Value;
        Assert.Equal("Moved day", program.GetProperty("name").GetString());
        Assert.Equal(InDays(3), program.GetProperty("schedule").GetProperty("date").GetString());
        var acts = rows[$"activities:{id}"].Value.EnumerateArray().ToList();
        Assert.Equal(before, acts.Select(a => a.GetProperty("id").GetString()));
        Assert.Equal("Workout: Short rests\n\n5 × 3 @ 225 lbs\nBelt on", acts[0].GetProperty("description").GetString());
        Assert.Equal("3 × 8 bodyweight", acts[1].GetProperty("description").GetString());
        Assert.Equal(0, acts[1].GetProperty("startingWeight").GetDouble());
        Assert.Equal("10 min", acts[2].GetProperty("description").GetString());
        Assert.Equal("duration", acts[2].GetProperty("trackingType").GetString());

        // Removing the notes
        Json(await mcp.CallToolAsync("update_planned_workout", new Dictionary<string, object?> { ["programId"] = id, ["notes"] = "" }));
        acts = (await Pull(App(sub)))[$"activities:{id}"].Value.EnumerateArray().ToList();
        Assert.Equal("5 × 3 @ 225 lbs\nBelt on", acts[0].GetProperty("description").GetString());
    }

    [Fact]
    public async Task UpdateExercises_ReplacesTheList()
    {
        const string sub = "update-exercises";
        await using var mcp = await Mcp(sub);
        var id = await Plan(mcp, Tomorrow);
        var squatId = (await Pull(App(sub)))[$"activities:{id}"].Value[0].GetProperty("id").GetString();

        Json(await mcp.CallToolAsync("update_planned_workout", new Dictionary<string, object?>
        {
            ["programId"] = id,
            ["exercises"] = new object[] { new { name = "Deadlift", sets = 1, reps = 5, weight = 315 }, new { name = "squat", sets = 3, reps = 5, weight = 205 } },
        }));

        var acts = (await Pull(App(sub)))[$"activities:{id}"].Value.EnumerateArray().ToList();
        Assert.Equal(["Deadlift", "squat"], acts.Select(a => a.GetProperty("name").GetString()));
        Assert.Equal(squatId, acts[1].GetProperty("id").GetString());  // same exercise keeps its id
        Assert.Equal("Workout: Long rests\n\n1 × 5 @ 315 lbs", acts[0].GetProperty("description").GetString());
        Assert.Equal(315, acts[0].GetProperty("startingWeight").GetDouble());
    }

    [Fact]
    public async Task Delete_RemovesItAsTheAppDoes()
    {
        const string sub = "delete-plan";
        var app = App(sub);
        await Push(app, ("programs:list", new[] { "p1" }));
        await using var mcp = await Mcp(sub);
        var id = await Plan(mcp, Tomorrow);
        // A skipped day logs nothing and goes with the plan.
        await Push(app, ($"sessions:{Tomorrow}:{id}", new { id = "s", programId = id, date = Tomorrow, status = "skipped", activities = Array.Empty<object>() }));

        var deleted = Json(await mcp.CallToolAsync("delete_planned_workout", new Dictionary<string, object?> { ["programId"] = id }));
        Assert.Equal("Heavy day", deleted.GetProperty("name").GetString());

        var rows = await Pull(app);
        Assert.Equal(["p1"], rows["programs:list"].Value.EnumerateArray().Select(e => e.GetString()));
        Assert.True(rows[$"programs:{id}"].Deleted);
        Assert.True(rows[$"activities:{id}"].Deleted);
        Assert.True(rows[$"sessions:{Tomorrow}:{id}"].Deleted);
        var programs = Json(await mcp.CallToolAsync("list_programs", new Dictionary<string, object?>()));
        Assert.DoesNotContain(programs.EnumerateArray(), p => p.GetProperty("id").GetString() == id);
    }

    [Fact]
    public async Task StartedOrRecurringPrograms_AreRefused()
    {
        const string sub = "refuse-started";
        var app = App(sub);
        await using var mcp = await Mcp(sub);
        var id = await Plan(mcp, Tomorrow);
        await Push(app,
            ($"sessions:{Tomorrow}:{id}", new { id = "s", programId = id, date = Tomorrow, status = "in-progress", startTime = DateTime.UtcNow.ToString("o"), activities = Array.Empty<object>() }),
            ("programs:weekly", new { id = "weekly", name = "Weekly", type = "custom", schedule = new { mode = "weekly", daysOfWeek = new[] { 1 } }, isActive = true, createdAt = DateTime.UtcNow.ToString("o") }));

        var update = await mcp.CallToolAsync("update_planned_workout", new Dictionary<string, object?> { ["programId"] = id, ["name"] = "x" });
        Assert.True(update.IsError);
        Assert.Contains("already started", Text(update));
        var delete = await mcp.CallToolAsync("delete_planned_workout", new Dictionary<string, object?> { ["programId"] = id });
        Assert.Contains("already started", Text(delete));
        var weekly = await mcp.CallToolAsync("delete_planned_workout", new Dictionary<string, object?> { ["programId"] = "weekly" });
        Assert.Contains("not a planned workout", Text(weekly));
        Assert.False((await Pull(app))["programs:weekly"].Deleted);
    }

    // ------------------------------------------------------------- end_workout

    private static object Session(string programId, string date, string status, DateTime start, DateTime? lastSet,
        double? duration = null, string? end = null, int? workoutDay = null) => new Dictionary<string, object?>
    {
        ["id"] = $"s_{programId}", ["programId"] = programId, ["date"] = date, ["status"] = status,
        ["startTime"] = start.ToString("o"), ["endTime"] = end, ["duration"] = duration, ["workoutDay"] = workoutDay,
        ["activities"] = lastSet is null ? Array.Empty<object>() : new object[]
        {
            new { activityId = "squat", trackingType = "sets-reps-weight", sets = new[] {
                new { id = "x", setNumber = 1, weight = 135, reps = 5, isWarmup = false, timestamp = lastSet.Value.ToString("o") } } },
        },
        ["lastActivityAt"] = lastSet?.ToString("o"),
    };

    [Fact]
    public async Task EndInProgress_DefaultsToTheLastActivity_AndAdvancesGzclp()
    {
        const string sub = "end-default";
        var app = App(sub);
        var start = DateTime.UtcNow.AddHours(-30);
        var date = start.ToString("yyyy-MM-dd");
        await Push(app,
            ("programs:g", new { id = "g", name = "GZCLP", type = "gzclp", schedule = new { mode = "rotation" }, isActive = true, createdAt = start.ToString("o"), lastWorkoutDay = 2 }),
            ($"sessions:{date}:g", Session("g", date, "in-progress", start, start.AddMinutes(52), workoutDay: 3)));
        await using var mcp = await Mcp(sub);

        var ended = Json(await mcp.CallToolAsync("end_workout", new Dictionary<string, object?> { ["date"] = date, ["programId"] = "g" }));
        Assert.Equal("partial", ended.GetProperty("workout").GetProperty("status").GetString());
        Assert.Equal(52, ended.GetProperty("workout").GetProperty("durationMinutes").GetDouble());

        var rows = await Pull(app);
        var session = rows[$"sessions:{date}:g"].Value;
        Assert.Equal("partial", session.GetProperty("status").GetString());
        Assert.Equal(52, session.GetProperty("duration").GetDouble());
        Assert.Equal(start.AddMinutes(52), session.GetProperty("endTime").GetDateTime().ToUniversalTime(), TimeSpan.FromMilliseconds(1));
        Assert.False(session.TryGetProperty("__key", out _));
        Assert.Equal(3, rows["programs:g"].Value.GetProperty("lastWorkoutDay").GetInt32());
    }

    [Fact]
    public async Task EndInProgress_WithEndTimeAndCompleted()
    {
        const string sub = "end-explicit";
        var app = App(sub);
        var start = new DateTimeOffset(DateTime.UtcNow.AddDays(-2).Date.AddHours(17), TimeSpan.Zero);
        var date = start.ToString("yyyy-MM-dd");
        await Push(app, ($"sessions:{date}:p", Session("p", date, "in-progress", start.UtcDateTime, start.UtcDateTime.AddMinutes(40))));
        await using var mcp = await Mcp(sub);

        // 18:15 at UTC-08:00 is 02:15 UTC the next day: a wrong offset would be refused as too long.
        var endLocal = start.AddMinutes(75).ToOffset(TimeSpan.FromHours(-8)).ToString("yyyy-MM-dd'T'HH:mm:sszzz");
        var ended = Json(await mcp.CallToolAsync("end_workout", new Dictionary<string, object?>
        {
            ["date"] = date, ["programId"] = "p", ["endTime"] = endLocal, ["status"] = "completed",
        }));
        Assert.Equal("completed", ended.GetProperty("workout").GetProperty("status").GetString());
        Assert.Equal(75, ended.GetProperty("workout").GetProperty("durationMinutes").GetDouble());
    }

    [Fact]
    public async Task CorrectsAFinishedWorkoutClosedLate()
    {
        const string sub = "end-correct";
        var app = App(sub);
        var start = DateTime.UtcNow.AddDays(-4);
        var date = start.ToString("yyyy-MM-dd");
        await Push(app, ($"sessions:{date}:p", Session("p", date, "completed", start, start.AddMinutes(30), duration: 2931,
            end: start.AddMinutes(2931).ToString("o"))));
        await using var mcp = await Mcp(sub);

        var fixedUp = Json(await mcp.CallToolAsync("end_workout", new Dictionary<string, object?>
        {
            ["date"] = date, ["programId"] = "p", ["endTime"] = new DateTimeOffset(start.AddMinutes(45), TimeSpan.Zero).ToString("o"),
        }));
        Assert.Equal(2931, fixedUp.GetProperty("previousDurationMinutes").GetDouble());
        Assert.Equal(45, fixedUp.GetProperty("workout").GetProperty("durationMinutes").GetDouble());
        Assert.Equal("completed", fixedUp.GetProperty("workout").GetProperty("status").GetString());

        // A corrected start (the 2-minute case: started late)
        var later = Json(await mcp.CallToolAsync("end_workout", new Dictionary<string, object?>
        {
            ["date"] = date, ["programId"] = "p", ["startTime"] = new DateTimeOffset(start.AddMinutes(-20), TimeSpan.Zero).ToString("o"),
        }));
        Assert.Equal(65, later.GetProperty("workout").GetProperty("durationMinutes").GetDouble());
    }

    [Fact]
    public async Task EndWorkout_Refusals()
    {
        const string sub = "end-refuse";
        var app = App(sub);
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var start = DateTime.UtcNow.AddMinutes(-40);
        await Push(app,
            ($"sessions:{today}:active", Session("active", today, "in-progress", start, DateTime.UtcNow.AddMinutes(-3))),
            ($"sessions:{today}:skip", new { id = "k", programId = "skip", date = today, status = "skipped", activities = Array.Empty<object>() }),
            ($"sessions:{today}:old", Session("old", today, "in-progress", start, start.AddMinutes(5))));
        await using var mcp = await Mcp(sub);

        async Task<string> Refused(Dictionary<string, object?> args)
        {
            var result = await mcp.CallToolAsync("end_workout", args);
            Assert.True(result.IsError);
            return Text(result);
        }

        Assert.Contains("still be open in the app", await Refused(new() { ["date"] = today, ["programId"] = "active" }));
        Assert.Contains("skipped", await Refused(new() { ["date"] = today, ["programId"] = "skip" }));
        Assert.Contains("no workout", await Refused(new() { ["date"] = today, ["programId"] = "nope" }));
        Assert.Contains("UTC offset", await Refused(new() { ["date"] = today, ["programId"] = "old", ["endTime"] = "2026-12-09T18:45:00" }));
        Assert.Contains("before the start", await Refused(new() { ["date"] = today, ["programId"] = "old", ["endTime"] = start.AddMinutes(-1).ToString("o") }));
        Assert.Contains("future", await Refused(new() { ["date"] = today, ["programId"] = "old", ["endTime"] = DateTime.UtcNow.AddHours(1).ToString("o") }));
        Assert.Equal("in-progress", (await Pull(app))[$"sessions:{today}:old"].Value.GetProperty("status").GetString());
    }
}
