using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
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
            "create_program", "update_program",
            "merge_exercises", "update_planned_workout", "delete_planned_workout", "end_workout",
            "list_notes", "get_note", "add_note" }, tools);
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

    // ---------------------------------------------- exercises and create_program

    private static object Lift(string id, string name, string programId) =>
        new { id, name, programId, trackingType = "sets-reps-weight" };

    private static object Logged(string id, string programId, string date, string activityId, int weight, string? notes = null) => new
    {
        id, programId, date, status = "completed",
        activities = new[] { new { activityId, trackingType = "sets-reps-weight", notes, sets = new[] {
            new { id = "x", setNumber = 1, weight, reps = 8, isWarmup = false, timestamp = $"{date}T18:00:00Z" } } } },
    };

    [Fact]
    public async Task History_FollowsTheExerciseAcrossProgramsNamesAndDeletedPrograms()
    {
        const string sub = "exercise-identity";
        var app = App(sub);
        await Push(app,
            ("programs:list", new[] { "a", "b" }),
            ("programs:a", new { id = "a", name = "Upper", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
            ("programs:b", new { id = "b", name = "Arms", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
            ("activities:a", new[] { Lift("activity_1", "Lateral raise", "a"), Lift("activity_9_0", "Row", "a"), Lift("activity_9_1", "Dips", "a") }),
            ("activities:b", new[] { Lift("activity_2", "Lateral raises", "b") }),
            // Merged in the app: activity_3 belonged to a program that is gone
            ("exercises:activity_1", new { id = "activity_1", name = "Lateral raise", ids = new[] { "activity_1", "activity_3" }, cues = "Pause at the top" }),
            ("sessions:2026-11-01:a", Logged("s1", "a", "2026-11-01", "activity_1", 15)),
            ("sessions:2026-11-02:b", Logged("s2", "b", "2026-11-02", "activity_2", 20, "Shoulder fine")),
            ("sessions:2026-11-03:gone", Logged("s3", "gone", "2026-11-03", "activity_3", 25)),
            ("sessions:2026-11-04:a", Logged("s4", "a", "2026-11-04", "activity_9_0", 95)));
        await using var mcp = await Mcp(sub);

        var history = Json(await mcp.CallToolAsync("get_exercise_history", new Dictionary<string, object?> { ["exercise"] = "lateral raises" }));
        var raise = Assert.Single(history.EnumerateArray());
        Assert.Equal("Pause at the top", raise.GetProperty("cues").GetString());
        Assert.Equal(["2026-11-03", "2026-11-02", "2026-11-01"],
            raise.GetProperty("sessions").EnumerateArray().Select(x => x.GetProperty("date").GetString()));
        Assert.Equal("Shoulder fine", raise.GetProperty("sessions")[1].GetProperty("notes").GetString());

        // Imported exercises are not taken for each other
        var dips = Json(await mcp.CallToolAsync("get_exercise_history", new Dictionary<string, object?> { ["exercise"] = "Dips" }));
        Assert.Equal(0, dips[0].GetProperty("sessions").GetArrayLength());
    }

    [Fact]
    public async Task MergeExercises_JoinsTwoNamesInEveryProgram()
    {
        const string sub = "merge";
        var app = App(sub);
        await Push(app,
            ("programs:list", new[] { "a", "b" }),
            ("programs:a", new { id = "a", name = "Arms", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
            ("programs:b", new { id = "b", name = "Upper", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
            ("activities:a", new[] { Lift("activity_1", "Bicep curls", "a") }),
            ("activities:b", new[] { Lift("activity_2", "Dumbell bicep curl", "b"), Lift("activity_3", "Row", "b") }),
            ("exercises:activity_1", new { id = "activity_1", name = "Bicep curls", ids = new[] { "activity_1" }, cues = "Slow down" }),
            ("exercises:activity_2", new { id = "activity_2", name = "Dumbell bicep curl", ids = new[] { "activity_2" }, cues = "No swinging" }),
            ("sessions:2026-11-01:a", Logged("s1", "a", "2026-11-01", "activity_1", 20)),
            ("sessions:2026-11-02:b", Logged("s2", "b", "2026-11-02", "activity_2", 25)));
        await using var mcp = await Mcp(sub);
        Task<CallToolResult> Merge(string from, string into) => mcp.CallToolAsync("merge_exercises",
            new Dictionary<string, object?> { ["from"] = from, ["into"] = into }).AsTask();

        // Only exact exercises, and not while a workout may be open in the app
        Assert.Contains("no exercise 'curl'", Text(await Merge("curl", "Bicep curls")));
        Assert.Contains("already one exercise", Text(await Merge("bicep curl", "Bicep curls")));
        var now = DateTime.UtcNow;
        var today = now.ToString("yyyy-MM-dd");
        await Push(app, ($"sessions:{today}:b", Session("b", today, "in-progress", now, null)));
        Assert.Contains("open in the app", Text(await Merge("Bicep curls", "Dumbell bicep curl")));
        await Push(app, ($"sessions:{today}:b", Session("b", today, "completed", now, null)));
        Assert.Equal("Bicep curls", (await Pull(app))["activities:a"].Value[0].GetProperty("name").GetString());

        var merged = Json(await Merge("Bicep curls", "Dumbell bicep curl"));
        Assert.Equal(2, merged.GetProperty("workouts").GetInt32());
        Assert.Equal(["Arms"], merged.GetProperty("renamedIn").EnumerateArray().Select(p => p.GetString()));

        var rows = await Pull(app);
        Assert.Equal("Dumbell bicep curl", rows["activities:a"].Value[0].GetProperty("name").GetString());
        Assert.Equal(1, rows["activities:b"].Version);  // nothing to rename there
        Assert.True(rows["exercises:activity_1"].Deleted);
        var record = rows["exercises:activity_2"].Value;
        Assert.Equal(["activity_2", "activity_1"], record.GetProperty("ids").EnumerateArray().Select(i => i.GetString()));
        Assert.Equal("No swinging\nSlow down", record.GetProperty("cues").GetString());
        Assert.Equal(1, rows["sessions:2026-11-01:a"].Version);

        var history = Json(await mcp.CallToolAsync("get_exercise_history", new Dictionary<string, object?> { ["exercise"] = "Dumbell bicep curl" }));
        Assert.Equal(2, Assert.Single(history.EnumerateArray()).GetProperty("sessions").GetArrayLength());
    }

    [Fact]
    public async Task CreateProgram_MakesWorkoutsThatTakeTurns()
    {
        const string sub = "create-program";
        var app = App(sub);
        await Push(app,
            ("programs:list", new[] { "a" }),
            ("programs:a", new { id = "a", name = "Upper", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
            ("activities:a", new[] { Lift("activity_1", "Bench presses", "a") }));
        await using var mcp = await Mcp(sub);

        var created = Json(await mcp.CallToolAsync("create_program", new Dictionary<string, object?>
        {
            ["name"] = "Winter",
            ["daysOfWeek"] = new[] { "Thursday", "Monday" },
            ["workouts"] = new object[]
            {
                new { name = "Push", exercises = new object[] { new { name = "Bench Press", sets = 3, reps = 8, weight = 135, notes = "Elbows in" } } },
                new { name = "Heavy", exercises = new object[] { new { name = "Bench Press", sets = 5, reps = 3 }, new { name = "Bike", durationMinutes = 10 } } },
            },
        })).GetProperty("program");
        var id = created.GetProperty("id").GetString()!;
        Assert.Equal("weekly on Monday, Thursday", created.GetProperty("schedule").GetString());

        // In the shapes src/types/index.ts expects
        var rows = await Pull(app);
        Assert.Equal(["a", id], rows["programs:list"].Value.EnumerateArray().Select(e => e.GetString()));
        var activities = rows[$"activities:{id}"].Value.EnumerateArray().ToList();
        var ids = activities.Select(a => a.GetProperty("id").GetString()!).ToList();
        Assert.Equal(3, ids.Distinct().Count());
        Assert.All(ids.Take(2), x => Assert.StartsWith("activity_1_", x));
        Assert.Equal(135, activities[0].GetProperty("startingWeight").GetDouble());
        Assert.Equal(8, activities[0].GetProperty("target").GetProperty("reps").GetInt32());
        Assert.Equal("Elbows in", activities[0].GetProperty("description").GetString());
        Assert.False(activities[1].TryGetProperty("startingWeight", out _));
        var workouts = rows[$"programs:{id}"].Value.GetProperty("workouts");
        Assert.Equal([1, 2], workouts.EnumerateArray().Select(w => w.GetProperty("number").GetInt32()));
        Assert.Equal(ids.Skip(1), workouts[1].GetProperty("activityIds").EnumerateArray().Select(x => x.GetString()!));

        // e2e/mcp-program.spec.ts opens exactly this in the app
        var written = new JsonObject
        {
            [$"programs:{id}"] = JsonNode.Parse(rows[$"programs:{id}"].Value.GetRawText()),
            [$"activities:{id}"] = JsonNode.Parse(rows[$"activities:{id}"].Value.GetRawText()),
        };
        written[$"programs:{id}"]!["createdAt"] = "2027-01-01T00:00:00Z";
        var text = written.ToJsonString().Replace(id, "program_1_mcp");
        for (var i = 0; i < ids.Count; i++) text = text.Replace(ids[i], Regex.Replace(ids[i], "_[0-9]+_[a-z0-9]+$", $"_1_mcp{i}"));
        var fixture = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "mcp-program.json"));
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(fixture), JsonNode.Parse(text)),
            $"create_program writes something else now; update Fixtures/mcp-program.json:\n{text}");

        // After the first workout the second is next
        var program = JsonSerializer.Deserialize<Dictionary<string, object>>(rows[$"programs:{id}"].Value.GetRawText())!;
        program["lastWorkoutDay"] = 1;
        await Push(app, ($"programs:{id}", program));
        var listed = Json(await mcp.CallToolAsync("list_programs")).EnumerateArray().Last().GetProperty("workouts");
        Assert.Equal([false, true], listed.EnumerateArray().Select(w => w.GetProperty("next").GetBoolean()));
        Assert.Equal(["Bench Press", "Bike"], listed[1].GetProperty("exercises").EnumerateArray().Select(e => e.GetString()));

        var both = await mcp.CallToolAsync("create_program", new Dictionary<string, object?>
        {
            ["name"] = "x", ["daysOfWeek"] = new[] { "Monday" }, ["everyDays"] = 2,
            ["workouts"] = new object[] { new { name = "A", exercises = new object[] { new { name = "Squat" } } } },
        });
        Assert.Contains("not both", Text(both));
    }

    // ---------------------------------------------------------- update_program

    /// <summary>Two workouts that take turns; "Day 1" was done on 2026-12-31, so "Day 2" is next.</summary>
    private static Task PushRolling(HttpClient app, string type = "weightlifting") => Push(app,
        ("programs:list", new[] { "r", "other" }),
        ("programs:r", new { id = "r", name = "Rolling", type, schedule = new { mode = "flexible" }, isActive = true,
            createdAt = "2026-12-30T00:00:00Z", lastWorkoutDay = 1, workouts = new[] {
                new { number = 1, name = "Day 1", activityIds = new[] { "squat_1_aaaaaa", "knee_raise_1_aaaaaa" } },
                new { number = 2, name = "Day 2", activityIds = new[] { "sldl_1_bbbbbb", "knee_raise_1_bbbbbb" } } } }),
        ("programs:other", new { id = "other", name = "Core", type = "weightlifting", schedule = new { mode = "flexible" }, isActive = true, createdAt = "" }),
        ("activities:r", new object[] {
            new { id = "squat_1_aaaaaa", name = "Squats", programId = "r", trackingType = "sets-reps-weight", startingWeight = 185, tier = "T1", muscleGroups = new[] { "Quads" } },
            new { id = "knee_raise_1_aaaaaa", name = "Banded knee raise", programId = "r", trackingType = "sets-reps-weight", startingWeight = 0, target = new { sets = 2, reps = 8 }, description = "Band on both feet" },
            new { id = "sldl_1_bbbbbb", name = "Stiff-legged deadlift", programId = "r", trackingType = "sets-reps-weight", startingWeight = 115, target = new { sets = 3, reps = 10 }, description = "Rest 2 min" },
            new { id = "knee_raise_1_bbbbbb", name = "Banded knee raise", programId = "r", trackingType = "sets-reps-weight", startingWeight = 0, target = new { sets = 2, reps = 8 }, description = "Band on both feet" } }),
        ("activities:other", new[] { Lift("activity_7", "Straight leg holds", "other") }),
        ("sessions:2026-12-31:r", new { id = "s", programId = "r", date = "2026-12-31", status = "completed", workoutDay = 1,
            startTime = "2026-12-31T18:00:00Z", activities = new[] {
                LogOf("squat_1_aaaaaa", 185, 3), LogOf("knee_raise_1_aaaaaa", 0, 12) } }));

    private static object LogOf(string activityId, int weight, int reps) => new
    {
        activityId, trackingType = "sets-reps-weight", completed = true, sets = new[] {
            new { id = "x", setNumber = 1, weight, reps, isWarmup = false, timestamp = "2026-12-31T18:10:00Z" } },
    };

    private static async Task<CallToolResult> UpdateProgram(McpClient mcp, object? changes = null, object? add = null, string? name = null, string programId = "r")
    {
        var args = new Dictionary<string, object?> { ["programId"] = programId };
        if (changes is not null) args["changes"] = changes;
        if (add is not null) args["add"] = add;
        if (name is not null) args["name"] = name;
        return await mcp.CallToolAsync("update_program", args);
    }

    [Fact]
    public async Task UpdateProgram_SwapsAndEditsInPlace_KeepingHistoryWeightsAndRotation()
    {
        const string sub = "update-program";
        var app = App(sub);
        await PushRolling(app);
        await using var mcp = await Mcp(sub);

        var hold = new { replaceWith = "Straight-leg hold", sets = 5, reps = 1, weight = 0, notes = "5-10 sec each" };
        var result = Json(await UpdateProgram(mcp, new object[]
        {
            new { exerciseId = "knee_raise_1_aaaaaa", hold.replaceWith, hold.sets, hold.reps, hold.weight, hold.notes },
            new { exerciseId = "knee_raise_1_bbbbbb", hold.replaceWith, hold.sets, hold.reps, hold.weight, hold.notes },
            new { exerciseId = "sldl_1_bbbbbb", notes = "Lower for 3-4 sec. Rest 2 min" },
        }));
        Assert.Equal(3, result.GetProperty("changed").GetArrayLength());
        Assert.Equal(5, result.GetProperty("changed")[0].GetProperty("targetSets").GetInt32());
        Assert.Equal([false, true], result.GetProperty("workouts").EnumerateArray().Select(w => w.GetProperty("next").GetBoolean()));

        var rows = await Pull(app);
        var program = rows["programs:r"].Value;
        Assert.Equal(1, program.GetProperty("lastWorkoutDay").GetInt32());
        var ids = program.GetProperty("workouts").EnumerateArray()
            .Select(w => w.GetProperty("activityIds").EnumerateArray().Select(x => x.GetString()!).ToList()).ToList();
        Assert.Equal("squat_1_aaaaaa", ids[0][0]);
        Assert.Equal("sldl_1_bbbbbb", ids[1][0]);
        Assert.NotEqual(ids[0][1], ids[1][1]);
        Assert.All(ids, w => Assert.StartsWith("activity_7_", w[1]));  // the user's own exercise, other spelling

        var activities = rows["activities:r"].Value.EnumerateArray().ToDictionary(a => a.GetProperty("id").GetString()!);
        Assert.Equal(185, activities["squat_1_aaaaaa"].GetProperty("startingWeight").GetDouble());
        Assert.Equal("Quads", activities["squat_1_aaaaaa"].GetProperty("muscleGroups")[0].GetString());
        var deadlift = activities["sldl_1_bbbbbb"];
        Assert.Equal("Lower for 3-4 sec. Rest 2 min", deadlift.GetProperty("description").GetString());
        Assert.Equal(115, deadlift.GetProperty("startingWeight").GetDouble());
        Assert.Equal(10, deadlift.GetProperty("target").GetProperty("reps").GetInt32());
        // The logged one stays outside the plan for the past workout; the other one is gone
        Assert.True(activities["knee_raise_1_aaaaaa"].GetProperty("adhoc").GetBoolean());
        Assert.False(activities.ContainsKey("knee_raise_1_bbbbbb"));
        Assert.Equal(1, rows["sessions:2026-12-31:r"].Version);
        var past = Json(await mcp.CallToolAsync("get_recent_workouts", new Dictionary<string, object?> { ["programId"] = "r", ["days"] = 3650 }));
        Assert.Equal(["Squats", "Banded knee raise"],
            past[0].GetProperty("exercises").EnumerateArray().Select(e => e.GetProperty("exercise").GetString()));

        // e2e/mcp-program.spec.ts opens exactly this in the app
        var text = new JsonObject
        {
            ["programs:r"] = JsonNode.Parse(program.GetRawText()),
            ["activities:r"] = JsonNode.Parse(rows["activities:r"].Value.GetRawText()),
            ["sessions:2026-12-31:r"] = JsonNode.Parse(rows["sessions:2026-12-31:r"].Value.GetRawText()),
        }.ToJsonString().Replace(ids[0][1], "activity_7_1_mcp0").Replace(ids[1][1], "activity_7_1_mcp1");
        var fixture = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "mcp-program-edited.json"));
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(fixture), JsonNode.Parse(text)),
            $"update_program writes something else now; update Fixtures/mcp-program-edited.json:\n{text}");
    }

    [Fact]
    public async Task UpdateProgram_TargetsOnly_LeaveTheProgramRowAlone()
    {
        const string sub = "update-program-targets";
        var app = App(sub);
        await PushRolling(app);
        await using var mcp = await Mcp(sub);

        Json(await UpdateProgram(mcp, new object[]
        {
            new { exerciseId = "squat_1_aaaaaa", sets = 6 },  // reps stay the tier's
            new { exerciseId = "sldl_1_bbbbbb", reps = 8, notes = "" },
        }));
        var rows = await Pull(app);
        Assert.Equal(1, rows["programs:r"].Version);
        var activities = rows["activities:r"].Value;
        Assert.Equal("""{"reps":3,"sets":6}""", Compact(activities[0].GetProperty("target")));
        Assert.Equal("""{"reps":8,"sets":3}""", Compact(activities[2].GetProperty("target")));
        Assert.False(activities[2].TryGetProperty("description", out _));

        static string Compact(JsonElement e) => JsonSerializer.Serialize(
            new SortedDictionary<string, int>(e.Deserialize<Dictionary<string, int>>()!));
    }

    [Fact]
    public async Task UpdateProgram_AddsRemovesAndRenames()
    {
        const string sub = "update-program-add";
        var app = App(sub);
        await PushRolling(app);
        await using var mcp = await Mcp(sub);

        var result = Json(await UpdateProgram(mcp,
            new object[] { new { exerciseId = "knee_raise_1_aaaaaa", remove = true } },
            new object[] { new { workout = "day 2", afterExerciseId = "sldl_1_bbbbbb", exercise = new { name = "Pull ups", sets = 4, reps = 4 } } },
            "Rolling, lighter"));
        Assert.Equal("Rolling, lighter", result.GetProperty("name").GetString());
        Assert.Equal(["Banded knee raise"], result.GetProperty("removed").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal(["Squats"], Names(0));
        Assert.Equal(["Stiff-legged deadlift", "Pull ups", "Banded knee raise"], Names(1));
        Assert.Equal(["r", "other"], (await Pull(app))["programs:list"].Value.EnumerateArray().Select(x => x.GetString()));

        IEnumerable<string?> Names(int i) =>
            result.GetProperty("workouts")[i].GetProperty("exercises").EnumerateArray().Select(x => x.GetString());
    }

    [Fact]
    public async Task UpdateProgram_Refusals_SaveNothing()
    {
        const string sub = "update-program-refuse";
        var app = App(sub);
        await PushRolling(app);
        await using var mcp = await Mcp(sub);
        async Task Refused(string because, object? changes = null, object? add = null, string programId = "r")
        {
            var result = await UpdateProgram(mcp, changes, add, programId: programId);
            Assert.True(result.IsError);
            Assert.Contains(because, Text(result));
        }

        await Refused("nothing to change");
        await Refused("no program", new[] { new { exerciseId = "x", sets = 3 } }, programId: "nope");
        // The first change is fine, the second is not: neither is saved
        await Refused("no exercise 'x'", new[] { new { exerciseId = "squat_1_aaaaaa", sets = 3 }, new { exerciseId = "x", sets = 3 } });
        await Refused("once in changes", new[] { new { exerciseId = "squat_1_aaaaaa", sets = 3 }, new { exerciseId = "squat_1_aaaaaa", sets = 4 } });
        await Refused("already there", new[] { new { exerciseId = "squat_1_aaaaaa", replaceWith = "squat" } });
        await Refused("without other changes", new[] { new { exerciseId = "squat_1_aaaaaa", remove = true, sets = 3 } });
        await Refused("must keep", new[] { new { exerciseId = "squat_1_aaaaaa", remove = true }, new { exerciseId = "knee_raise_1_aaaaaa", remove = true } });
        await Refused("which workout", add: new[] { new { exercise = new { name = "Row" } } });
        await Refused("not in workout", add: new[] { new { workout = "Day 2", afterExerciseId = "squat_1_aaaaaa", exercise = new { name = "Row" } } });
        var planned = await Plan(mcp, Tomorrow);
        await Refused("update_planned_workout", new[] { new { exerciseId = "x", sets = 3 } }, programId: planned);

        var today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        await Push(app, ($"sessions:{today}:r", Session("r", today, "in-progress", DateTime.UtcNow.AddMinutes(-20), DateTime.UtcNow.AddMinutes(-3))));
        await Refused("open in the app", new[] { new { exerciseId = "squat_1_aaaaaa", sets = 3 } });

        var rows = await Pull(app);
        Assert.Equal(1, rows["programs:r"].Version);
        Assert.Equal(1, rows["activities:r"].Version);

        const string old = "update-program-gzclp";
        await PushRolling(App(old), type: "gzclp");
        await using var oldMcp = await Mcp(old);
        Assert.Contains("old GZCLP", Text(await UpdateProgram(oldMcp, new[] { new { exerciseId = "squat_1_aaaaaa", remove = true } })));
        Json(await UpdateProgram(oldMcp, new[] { new { exerciseId = "squat_1_aaaaaa", notes = "Brace" } }));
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
