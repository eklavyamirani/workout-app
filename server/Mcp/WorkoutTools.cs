using System.ComponentModel;
using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>
/// MCP tools over the user's workout log (docs/decisions/0027). Weights are in lbs, as the app
/// shows them; weight 0 is a bodyweight set (record 0011). Dates are the app's local dates.
/// </summary>
[McpServerToolType]
public sealed partial class WorkoutTools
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
        double? StartingWeight, int? TargetSets, int? TargetReps, double? TargetMinutes, string? Plan);
    /// <summary>One of a program's workouts that take turns; <paramref name="Next"/> = the one up next.</summary>
    public sealed record ProgramWorkout(string Name, IReadOnlyList<string> Exercises, bool Next);
    public sealed record ProgramInfo(string Id, string Name, string Type, string Schedule, bool Active,
        IReadOnlyList<ExerciseInfo> Exercises, IReadOnlyList<ProgramWorkout>? Workouts);
    public sealed record SetInfo(int Set, double Weight, int Reps, bool Warmup, bool? Amrap, double? Rpe);
    public sealed record ExerciseLog(string Exercise, IReadOnlyList<SetInfo> Sets, double? Minutes,
        bool? Completed, bool? Skipped, string? Notes);
    public sealed record WorkoutInfo(string Date, string ProgramId, string Program, string Status,
        string? StartTime, string? EndTime, double? DurationMinutes, IReadOnlyList<ExerciseLog> Exercises,
        string? Notes, string? NoteForNextWorkout, string? LastActivityAt, string? Workout);
    public sealed record ExerciseHistory(string Exercise, string? Cues, IReadOnlyList<ExerciseHistoryEntry> Sessions,
        SetInfo? HeaviestSet);
    public sealed record ExerciseHistoryEntry(string Date, string Program, IReadOnlyList<SetInfo> Sets, string? Notes);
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
     Description("Lists the user's training programs with their schedule and exercises (ids, names, tiers, targets, starting weights in lbs). A program with several workouts that take turns lists them in order, the next one marked; active = false means archived.")]
    public Task<IReadOnlyList<ProgramInfo>> ListPrograms(CancellationToken cancellationToken) =>
        _store.RunAsync<IReadOnlyList<ProgramInfo>>(User, forUpdate: false, (s, _) => (OrderedPrograms(s).Select(p => ToProgram(s, p)).ToList(),
            Array.Empty<WorkoutStore.Write>()), cancellationToken);

    [McpServerTool(Name = "get_recent_workouts", ReadOnly = true, Idempotent = true, OpenWorld = false),
     Description("Recent workouts, newest first: date, programId, program, status (completed, partial = ended early, in-progress, skipped), start/end time, duration in minutes, last activity time, and every exercise with its logged sets (weight in lbs × reps), plus notes. Use date + programId with end_workout.")]
    public Task<IReadOnlyList<WorkoutInfo>> GetRecentWorkouts(
        [Description("How many days back to look (default 30)")] int days = 30,
        [Description("At most this many workouts (default 20)")] int limit = 20,
        [Description("Only this program (id from list_programs)")] string? programId = null,
        [Description("Include skipped days (default false)")] bool includeSkipped = false,
        CancellationToken cancellationToken = default)
    {
        var cutoff = DateTime.UtcNow.Date.AddDays(-Math.Clamp(days, 1, 3650) - 1).ToString("yyyy-MM-dd");
        return _store.RunAsync<IReadOnlyList<WorkoutInfo>>(User, forUpdate: false, (s, _) =>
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
     Description("Logged sets and notes of one exercise across all programs, newest first, its standing cues, and the heaviest working set. Matches the exercise by id or by name (spelling variants and partial names work).")]
    public Task<IReadOnlyList<ExerciseHistory>> GetExerciseHistory(
        [Description("Exercise name or id, e.g. \"squat\" or \"Bench Press\"")] string exercise,
        [Description("At most this many sessions per exercise (default 10)")] int limit = 10,
        CancellationToken cancellationToken = default) =>
        _store.RunAsync<IReadOnlyList<ExerciseHistory>>(User, forUpdate: false, (s, _) =>
        {
            var wanted = exercise.Trim();
            var all = new Exercises(s).All;
            var exact = all.Where(e => e.Ids.Contains(Exercises.BaseId(wanted))
                || (Exercises.Key(wanted) is { Length: > 0 } key && Exercises.Key(e.Name) == key)).ToList();
            var matches = exact.Count > 0 ? exact
                : all.Where(e => e.Name.Contains(wanted, StringComparison.OrdinalIgnoreCase)).ToList();

            var result = matches
                .Select(e =>
                {
                    var entries = s.Sessions
                        .Where(x => Str(x, "status") != "skipped")
                        .SelectMany(x => (x["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
                            .Where(log => e.Ids.Contains(Exercises.BaseId(Str(log, "activityId") ?? "")))
                            .Select(log => new ExerciseHistoryEntry(Str(x, "date") ?? "",
                                ProgramName(s, Str(x, "programId")), Sets(log), Str(log, "notes"))))
                        .Where(x => x.Sets.Count > 0 || !string.IsNullOrWhiteSpace(x.Notes))
                        .OrderByDescending(x => x.Date, StringComparer.Ordinal)
                        .ToList();
                    var heaviest = entries.SelectMany(x => x.Sets).Where(x => !x.Warmup)
                        .OrderByDescending(x => x.Weight).ThenByDescending(x => x.Reps).FirstOrDefault();
                    return new ExerciseHistory(e.Name, e.Cues, entries.Take(Math.Clamp(limit, 1, 100)).ToList(), heaviest);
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
        name = ValidName(name);
        ValidPlanDate(date);
        ValidExercises(exercises);

        return _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var programId = $"program_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Suffix()}";
            var (activities, infos) = BuildActivities(s, programId, exercises, notes, reuse: null);

            var program = NewProgram(programId, name, activities, new JsonObject { ["mode"] = "once", ["date"] = date });
            var result = new PlanResult(programId, name, date, infos,
                $"Open the workout app: \"{name}\" is on the calendar on {date}; tap it and Start. Until that day it is also under New workout.");
            return (result, NewProgramWrites(s, versions, program, activities));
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
            Bool(p, "isActive") ?? true, exercises, Workouts(p, exercises));
    }

    private static ExerciseInfo ToExercise(JsonObject a) => new(
        Str(a, "id") ?? "", Str(a, "name") ?? "", Str(a, "trackingType") ?? "", Str(a, "tier"),
        Num(a, "startingWeight"), Target(a, "sets"), Target(a, "reps"), Num(a, "targetDuration"), Str(a, "description"));

    private static int? Target(JsonObject a, string field) =>
        a["target"] is JsonObject t && Num(t, field) is { } n ? (int)n : null;

    private static string ScheduleText(JsonObject? schedule)
    {
        if (schedule is null) return "none";
        var mode = Str(schedule, "mode") ?? "flexible";
        var text = mode switch
        {
            "weekly" => "weekly on " + string.Join(", ", (schedule["daysOfWeek"] as JsonArray ?? new JsonArray())
                .Select(d => CultureInfo.InvariantCulture.DateTimeFormat.GetDayName((DayOfWeek)(d?.GetValue<int>() ?? 0)))),
            "interval" => $"every {Num(schedule, "intervalDays") ?? 1} days",
            "rotation" => "any day",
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
            Str(x, "startTime"), Str(x, "endTime"), Num(x, "duration"), logs, Str(x, "notes"), Str(x, "practiceNext"),
            LastActivity(x), WorkoutName(s.Programs.GetValueOrDefault(programId), x));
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
