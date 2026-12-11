using System.ComponentModel;
using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>
/// MCP tools over the user's workout log (docs/decisions/0027). Weights are in lbs, as the app
/// shows them; weight 0 is a bodyweight set (record 0011). Dates are the app's local dates.
/// </summary>
[McpServerToolType]
public sealed class WorkoutTools
{
    private readonly WorkoutStore _store;
    private readonly IHttpContextAccessor _http;

    public WorkoutTools(WorkoutStore store, IHttpContextAccessor http)
    {
        _store = store;
        _http = http;
    }

    private ClaimsPrincipal User =>
        _http.HttpContext?.User ?? throw new UnauthorizedAccessException("no signed-in user");

    // ----------------------------------------------------------------- results

    public sealed record ExerciseInfo(string Id, string Name, string TrackingType, string? Tier,
        double? StartingWeight, double? TargetMinutes, string? Plan);
    public sealed record ProgramInfo(string Id, string Name, string Type, string Schedule, bool Active,
        IReadOnlyList<ExerciseInfo> Exercises);
    public sealed record SetInfo(int Set, double Weight, int Reps, bool Warmup, bool? Amrap, double? Rpe);
    public sealed record ExerciseLog(string Exercise, IReadOnlyList<SetInfo> Sets, double? Minutes,
        bool? Completed, bool? Skipped, string? Notes);
    public sealed record WorkoutInfo(string Date, string ProgramId, string Program, string Status,
        string? StartTime, string? EndTime, double? DurationMinutes, IReadOnlyList<ExerciseLog> Exercises,
        string? Notes, string? NoteForNextWorkout);
    public sealed record ExerciseHistory(string Exercise, IReadOnlyList<ExerciseHistoryEntry> Sessions,
        SetInfo? HeaviestSet);
    public sealed record ExerciseHistoryEntry(string Date, string Program, IReadOnlyList<SetInfo> Sets);
    public sealed record PlannedExercise(
        [property: Description("Exercise name, e.g. \"Bench Press\"")] string Name,
        [property: Description("Number of working sets")] int? Sets = null,
        [property: Description("Reps per set")] int? Reps = null,
        [property: Description("Weight in lbs; 0 = bodyweight")] double? Weight = null,
        [property: Description("For timed work instead of sets: minutes")] double? DurationMinutes = null,
        [property: Description("Cues or instructions shown with the exercise")] string? Notes = null);
    public sealed record PlanResult(string ProgramId, string Name, string Date, IReadOnlyList<ExerciseInfo> Exercises,
        string HowToStart);

    // ------------------------------------------------------------------- tools

    [McpServerTool(Name = "list_programs", ReadOnly = true, Idempotent = true, OpenWorld = false),
     Description("Lists the user's training programs with their schedule and exercises (ids, names, tiers, starting weights in lbs).")]
    public Task<IReadOnlyList<ProgramInfo>> ListPrograms(CancellationToken cancellationToken) =>
        _store.RunAsync<IReadOnlyList<ProgramInfo>>(User, (s, _) => (OrderedPrograms(s).Select(p => ToProgram(s, p)).ToList(),
            Array.Empty<WorkoutStore.Write>()), cancellationToken);

    [McpServerTool(Name = "get_recent_workouts", ReadOnly = true, Idempotent = true, OpenWorld = false),
     Description("Recent workouts, newest first: date, program, status (completed, partial = ended early, in-progress, skipped), duration, and every exercise with its logged sets (weight in lbs × reps), plus notes.")]
    public Task<IReadOnlyList<WorkoutInfo>> GetRecentWorkouts(
        [Description("How many days back to look (default 30)")] int days = 30,
        [Description("At most this many workouts (default 20)")] int limit = 20,
        [Description("Only this program (id from list_programs)")] string? programId = null,
        [Description("Include skipped days (default false)")] bool includeSkipped = false,
        CancellationToken cancellationToken = default)
    {
        var cutoff = DateTime.UtcNow.Date.AddDays(-Math.Clamp(days, 1, 3650) - 1).ToString("yyyy-MM-dd");
        return _store.RunAsync<IReadOnlyList<WorkoutInfo>>(User, (s, _) =>
        {
            var result = s.Sessions
                .Where(x => Str(x, "date") is { } d && string.CompareOrdinal(d, cutoff) >= 0)
                .Where(x => programId is null || Str(x, "programId") == programId)
                .Where(x => includeSkipped || Str(x, "status") != "skipped")
                .OrderByDescending(x => Str(x, "date"), StringComparer.Ordinal)
                .ThenByDescending(x => Str(x, "startTime") ?? "", StringComparer.Ordinal)
                .Take(Math.Clamp(limit, 1, 200))
                .Select(x => ToWorkout(s, x))
                .ToList();
            return (result, Array.Empty<WorkoutStore.Write>());
        }, cancellationToken);
    }

    [McpServerTool(Name = "get_exercise_history", ReadOnly = true, Idempotent = true, OpenWorld = false),
     Description("Logged sets of one exercise across all programs, newest first, and the heaviest working set. Matches the exercise by id or by name (case-insensitive; a partial name works).")]
    public Task<IReadOnlyList<ExerciseHistory>> GetExerciseHistory(
        [Description("Exercise name or id, e.g. \"squat\" or \"Bench Press\"")] string exercise,
        [Description("At most this many sessions per exercise (default 10)")] int limit = 10,
        CancellationToken cancellationToken = default) =>
        _store.RunAsync<IReadOnlyList<ExerciseHistory>>(User, (s, _) =>
        {
            var wanted = exercise.Trim();
            var all = s.Activities.SelectMany(kv => kv.Value.OfType<JsonObject>()
                .Select(a => (ProgramId: kv.Key, Id: Str(a, "id") ?? "", Name: Str(a, "name") ?? ""))).ToList();
            var exact = all.Where(a => a.Id.Equals(wanted, StringComparison.OrdinalIgnoreCase)
                                       || a.Name.Equals(wanted, StringComparison.OrdinalIgnoreCase)).ToList();
            var matches = exact.Count > 0 ? exact
                : all.Where(a => a.Name.Contains(wanted, StringComparison.OrdinalIgnoreCase)).ToList();

            var result = matches
                .GroupBy(a => a.Name, StringComparer.OrdinalIgnoreCase)
                .Select(group =>
                {
                    var ids = group.Select(a => (a.ProgramId, a.Id)).ToHashSet();
                    var entries = s.Sessions
                        .Where(x => Str(x, "status") != "skipped")
                        .SelectMany(x => (x["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
                            .Where(log => ids.Contains((Str(x, "programId") ?? "", Str(log, "activityId") ?? "")))
                            .Select(log => new ExerciseHistoryEntry(Str(x, "date") ?? "",
                                ProgramName(s, Str(x, "programId")), Sets(log))))
                        .Where(e => e.Sets.Count > 0)
                        .OrderByDescending(e => e.Date, StringComparer.Ordinal)
                        .ToList();
                    var heaviest = entries.SelectMany(e => e.Sets).Where(x => !x.Warmup)
                        .OrderByDescending(x => x.Weight).ThenByDescending(x => x.Reps).FirstOrDefault();
                    return new ExerciseHistory(group.First().Name, entries.Take(Math.Clamp(limit, 1, 100)).ToList(), heaviest);
                })
                .ToList();
            return (result, Array.Empty<WorkoutStore.Write>());
        }, cancellationToken);

    [McpServerTool(Name = "plan_workout", Destructive = false, Idempotent = false, OpenWorld = false),
     Description("Adds a planned workout for the user to start in the app: a one-off program that appears on the app's calendar on the given date (and under New workout until that day has passed). Each exercise shows its plan (sets × reps @ weight, notes) while the user logs it, and the weight field starts at the planned weight. Weights are in lbs; 0 = bodyweight.")]
    public Task<PlanResult> PlanWorkout(
        [Description("Workout name, e.g. \"Upper body — heavy\"")] string name,
        [Description("Local date to do it, YYYY-MM-DD (today or later)")] string date,
        [Description("Exercises in order")] IReadOnlyList<PlannedExercise> exercises,
        [Description("Notes for the whole workout (shown with the first exercise)")] string? notes = null,
        CancellationToken cancellationToken = default)
    {
        name = name.Trim();
        if (name.Length is 0 or > 100) throw new ArgumentException("name must be 1–100 characters");
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day))
            throw new ArgumentException("date must be YYYY-MM-DD");
        // The server doesn't know the user's time zone: allow anything from yesterday in UTC.
        if (day < DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1))
            throw new ArgumentException("date is in the past");
        if (exercises.Count is 0 or > 30) throw new ArgumentException("give 1–30 exercises");
        foreach (var e in exercises)
        {
            if (string.IsNullOrWhiteSpace(e.Name) || e.Name.Length > 100) throw new ArgumentException("each exercise needs a name (≤ 100 characters)");
            if (e.Sets is < 1 or > 20 || e.Reps is < 1 or > 200 || e.Weight is < 0 or > 2000 || e.DurationMinutes is <= 0 or > 600)
                throw new ArgumentException($"'{e.Name}': sets 1–20, reps 1–200, weight 0–2000 lbs, minutes 1–600");
        }

        return _store.RunAsync(User, (s, versions) =>
        {
            var now = DateTime.UtcNow;
            var programId = $"program_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Suffix()}";
            var known = s.Activities.Values.SelectMany(a => a.OfType<JsonObject>())
                .Select(a => (Name: Str(a, "name") ?? "", Id: Str(a, "id") ?? ""))
                .Where(a => a.Name.Length > 0 && a.Id.Length > 0)
                .GroupBy(a => a.Name, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => BaseId(g.First().Id), StringComparer.OrdinalIgnoreCase);

            var activities = new JsonArray();
            var infos = new List<ExerciseInfo>();
            for (var i = 0; i < exercises.Count; i++)
            {
                var e = exercises[i];
                var exerciseName = e.Name.Trim();
                var timed = e.DurationMinutes is not null && e.Sets is null && e.Reps is null && e.Weight is null;
                // Same base id as the exercise elsewhere, so its references (videos) carry over.
                var baseId = known.TryGetValue(exerciseName, out var existing) ? existing : Slug(exerciseName);
                var plan = PlanText(e, i == 0 ? notes : null);
                var activity = new JsonObject
                {
                    ["id"] = $"{baseId}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + i}_{Suffix()}",
                    ["name"] = exerciseName,
                    ["programId"] = programId,
                    ["trackingType"] = timed ? "duration" : "sets-reps-weight",
                };
                if (!timed && e.Weight is not null) activity["startingWeight"] = e.Weight;
                if (e.DurationMinutes is not null) activity["targetDuration"] = e.DurationMinutes;
                if (plan is not null) activity["description"] = plan;
                activities.Add(activity);
                infos.Add(ToExercise(activity));
            }

            var program = new JsonObject
            {
                ["id"] = programId,
                ["name"] = name,
                ["type"] = activities.OfType<JsonObject>().Any(a => Str(a, "trackingType") == "sets-reps-weight") ? "weightlifting" : "custom",
                ["schedule"] = new JsonObject { ["mode"] = "once", ["date"] = date },
                ["isActive"] = true,
                ["createdAt"] = now.ToString("o"),
            };
            var list = new JsonArray(s.ProgramOrder.Append(programId).Select(id => (JsonNode)JsonValue.Create(id)!).ToArray());

            var writes = new List<WorkoutStore.Write>
            {
                new($"activities:{programId}", activities, 0),
                new($"programs:{programId}", program, 0),
                new("programs:list", list, versions.GetValueOrDefault("programs:list")),
            };
            var result = new PlanResult(programId, name, date, infos,
                $"Open the workout app: \"{name}\" is on the calendar on {date}; tap it and Start. Until that day it is also under New workout.");
            return (result, (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);
    }

    // ----------------------------------------------------------------- helpers

    private static IEnumerable<JsonObject> OrderedPrograms(WorkoutStore.Snapshot s) =>
        s.ProgramOrder.Where(s.Programs.ContainsKey).Select(id => s.Programs[id])
            .Concat(s.Programs.Where(kv => !s.ProgramOrder.Contains(kv.Key)).Select(kv => kv.Value));

    private static ProgramInfo ToProgram(WorkoutStore.Snapshot s, JsonObject p)
    {
        var id = Str(p, "id") ?? "";
        var exercises = s.Activities.TryGetValue(id, out var acts)
            ? acts.OfType<JsonObject>().Where(a => Bool(a, "adhoc") != true).Select(ToExercise).ToList()
            : new List<ExerciseInfo>();
        return new ProgramInfo(id, Str(p, "name") ?? "", Str(p, "type") ?? "", ScheduleText(p["schedule"] as JsonObject),
            Bool(p, "isActive") ?? true, exercises);
    }

    private static ExerciseInfo ToExercise(JsonObject a) => new(
        Str(a, "id") ?? "", Str(a, "name") ?? "", Str(a, "trackingType") ?? "", Str(a, "tier"),
        Num(a, "startingWeight"), Num(a, "targetDuration"), Str(a, "description"));

    private static string ScheduleText(JsonObject? schedule)
    {
        if (schedule is null) return "none";
        var mode = Str(schedule, "mode") ?? "flexible";
        var text = mode switch
        {
            "weekly" => "weekly on " + string.Join(", ", (schedule["daysOfWeek"] as JsonArray ?? new JsonArray())
                .Select(d => CultureInfo.InvariantCulture.DateTimeFormat.GetDayName((DayOfWeek)(d?.GetValue<int>() ?? 0)))),
            "interval" => $"every {Num(schedule, "intervalDays") ?? 1} days",
            "rotation" => "GZCLP rotation (any day)",
            "once" => $"planned for {Str(schedule, "date")}",
            _ => "flexible (started from New workout)",
        };
        return Str(schedule, "until") is { } until ? $"{text}; stopped after {until}" : text;
    }

    private static WorkoutInfo ToWorkout(WorkoutStore.Snapshot s, JsonObject x)
    {
        var programId = Str(x, "programId") ?? "";
        var names = s.Activities.TryGetValue(programId, out var acts)
            ? acts.OfType<JsonObject>().ToDictionary(a => Str(a, "id") ?? "", a => Str(a, "name") ?? "")
            : new Dictionary<string, string>();
        var logs = (x["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
            .Select(log => new ExerciseLog(
                names.GetValueOrDefault(Str(log, "activityId") ?? "") ?? Str(log, "activityId") ?? "",
                Sets(log), Num(log, "duration"), Bool(log, "completed"), Bool(log, "skipped"), Str(log, "notes")))
            .ToList();
        return new WorkoutInfo(Str(x, "date") ?? "", programId, ProgramName(s, programId), Str(x, "status") ?? "",
            Str(x, "startTime"), Str(x, "endTime"), Num(x, "duration"), logs, Str(x, "notes"), Str(x, "practiceNext"));
    }

    private static string ProgramName(WorkoutStore.Snapshot s, string? programId) =>
        programId is not null && s.Programs.TryGetValue(programId, out var p) ? Str(p, "name") ?? programId : programId ?? "";

    private static IReadOnlyList<SetInfo> Sets(JsonObject log) =>
        (log["sets"] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
            .Select(set => new SetInfo((int)(Num(set, "setNumber") ?? 0), Num(set, "weight") ?? 0, (int)(Num(set, "reps") ?? 0),
                Bool(set, "isWarmup") ?? false, Bool(set, "isAmrap"), Num(set, "rpe")))
            .ToList();

    private static string? PlanText(PlannedExercise e, string? workoutNotes)
    {
        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(workoutNotes)) sb.AppendLine($"Workout: {workoutNotes.Trim()}").AppendLine();
        var target = new List<string>();
        if (e.Sets is not null || e.Reps is not null) target.Add($"{e.Sets?.ToString() ?? "?"} × {e.Reps?.ToString() ?? "?"}");
        if (e.Weight is not null) target.Add(e.Weight == 0 ? "bodyweight" : $"@ {e.Weight.Value.ToString(CultureInfo.InvariantCulture)} lbs");
        if (e.DurationMinutes is not null) target.Add($"{e.DurationMinutes.Value.ToString(CultureInfo.InvariantCulture)} min");
        if (target.Count > 0) sb.AppendLine(string.Join(" ", target));
        if (!string.IsNullOrWhiteSpace(e.Notes)) sb.AppendLine(e.Notes.Trim());
        var text = sb.ToString().Trim();
        return text.Length == 0 ? null : text;
    }

    // src/utils/exerciseId.ts getBaseExerciseId
    private static string BaseId(string id) => Regex.Replace(id, @"_\d+_[a-z0-9]+$", "");

    private static string Slug(string name)
    {
        var slug = Regex.Replace(name.ToLowerInvariant(), "[^a-z0-9]+", "_").Trim('_');
        return slug.Length == 0 ? "exercise" : slug;
    }

    private static string Suffix() => Guid.NewGuid().ToString("N")[..6];

    private static string? Str(JsonObject o, string key) =>
        o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static double? Num(JsonObject o, string key) =>
        o[key] is JsonValue v && v.TryGetValue<double>(out var d) ? d : null;

    private static bool? Bool(JsonObject o, string key) =>
        o[key] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : null;
}
