using System.ComponentModel;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>
/// Planned workouts (plan_workout's one-off programs, <c>schedule.mode = 'once'</c>): change or
/// delete one that has not been started (docs/decisions/0028). "Started" = any session of the
/// program other than a skipped one; a skipped day logged nothing and goes with the plan.
/// </summary>
public sealed partial class WorkoutTools
{
    public sealed record DeleteResult(string ProgramId, string Name, string Date, string Message);

    [McpServerTool(Name = "update_planned_workout", Destructive = false, Idempotent = false, OpenWorld = false),
     Description("Changes a planned workout made by plan_workout that has not been started: its date, name, notes or exercises. Pass only what changes; exercises, when given, replace the whole list. Find programId with list_programs (schedule \"planned for …\").")]
    public Task<PlanResult> UpdatePlannedWorkout(
        [Description("The planned workout's programId")] string programId,
        [Description("New name")] string? name = null,
        [Description("New local date, YYYY-MM-DD (today or later)")] string? date = null,
        [Description("New notes for the whole workout; empty string removes them")] string? notes = null,
        [Description("New exercises in order (replaces the list)")] IReadOnlyList<PlannedExercise>? exercises = null,
        CancellationToken cancellationToken = default)
    {
        if (name is null && date is null && notes is null && exercises is null)
            throw new McpException("nothing to change: give name, date, notes or exercises");
        if (name is not null) name = ValidName(name);
        if (date is not null) ValidPlanDate(date);
        if (exercises is not null) ValidExercises(exercises);

        return _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var program = PlannedNotStarted(s, programId);
            var writes = new List<WorkoutStore.Write>();
            var oldDate = Str((JsonObject)program["schedule"]!, "date") ?? "";
            var newDate = date ?? oldDate;
            var newName = name ?? Str(program, "name") ?? "";

            var updated = (JsonObject)program.DeepClone();
            updated["name"] = newName;
            ((JsonObject)updated["schedule"]!)["date"] = newDate;

            var current = s.Activities.TryGetValue(programId, out var acts) ? acts : new JsonArray();
            IReadOnlyList<ExerciseInfo> infos = current.OfType<JsonObject>().Select(ToExercise).ToList();
            if (exercises is not null || notes is not null)
            {
                var (oldNotes, oldExercises) = ParsePlan(current);
                var (activities, built) = BuildActivities(s, programId, exercises ?? oldExercises,
                    notes is null ? oldNotes : (notes.Trim().Length == 0 ? null : notes), reuse: current);
                infos = built;
                updated["type"] = activities.OfType<JsonObject>().Any(a => Str(a, "trackingType") == "sets-reps-weight")
                    ? "weightlifting" : "custom";
                writes.Add(new($"activities:{programId}", activities, versions.GetValueOrDefault($"activities:{programId}")));
            }
            writes.Add(new($"programs:{programId}", updated, versions[$"programs:{programId}"]));
            if (newDate != oldDate)
            {
                // A skipped day stays keyed to its date and would keep the card there.
                writes.AddRange(SkippedSessions(s, programId, versions));
            }

            var result = new PlanResult(programId, newName, newDate, infos,
                $"Updated. \"{newName}\" is on the app's calendar on {newDate}.");
            return (result, (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);
    }

    [McpServerTool(Name = "delete_planned_workout", Destructive = true, Idempotent = false, OpenWorld = false),
     Description("Deletes a planned workout made by plan_workout that has not been started. Find programId with list_programs (schedule \"planned for …\").")]
    public Task<DeleteResult> DeletePlannedWorkout(
        [Description("The planned workout's programId")] string programId,
        CancellationToken cancellationToken = default) =>
        _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var program = PlannedNotStarted(s, programId);
            var ids = s.ProgramOrder.Where(id => id != programId).Select(id => (JsonNode)JsonValue.Create(id)!).ToArray();
            // Deleted the way the app deletes a program (programStorage.delete).
            var writes = new List<WorkoutStore.Write>
            {
                new("programs:list", new JsonArray(ids), versions.GetValueOrDefault("programs:list")),
                new($"programs:{programId}", program, versions[$"programs:{programId}"], Deleted: true),
            };
            if (s.Activities.TryGetValue(programId, out var acts))
            {
                writes.Add(new($"activities:{programId}", acts, versions[$"activities:{programId}"], Deleted: true));
            }
            writes.AddRange(SkippedSessions(s, programId, versions));

            var date = Str((JsonObject)program["schedule"]!, "date") ?? "";
            var result = new DeleteResult(programId, Str(program, "name") ?? "", date,
                "Deleted; it leaves the app's calendar at the next sync.");
            return (result, (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);

    // ----------------------------------------------------------------- helpers

    /// <summary>The program, if it is a planned ('once') workout with no session but skipped ones.</summary>
    private static JsonObject PlannedNotStarted(WorkoutStore.Snapshot s, string programId)
    {
        if (!s.Programs.TryGetValue(programId, out var program))
            throw new McpException($"no program '{programId}'");
        if (program["schedule"] is not JsonObject schedule || Str(schedule, "mode") != "once")
            throw new McpException($"'{Str(program, "name")}' is not a planned workout (only workouts made by plan_workout can be changed here)");
        var started = s.Sessions.FirstOrDefault(x => Str(x, "programId") == programId && Str(x, "status") != "skipped");
        if (started is not null)
            throw new McpException($"'{Str(program, "name")}' was already started on {Str(started, "date")} ({Str(started, "status")}); it can no longer be changed or deleted here");
        return program;
    }

    private static IEnumerable<WorkoutStore.Write> SkippedSessions(
        WorkoutStore.Snapshot s, string programId, Dictionary<string, int> versions) =>
        s.Sessions.Where(x => Str(x, "programId") == programId && Str(x, "status") == "skipped")
            .Select(x =>
            {
                var key = Str(x, WorkoutStore.SessionKeyProperty)!;
                var value = (JsonObject)x.DeepClone();
                value.Remove(WorkoutStore.SessionKeyProperty);
                return new WorkoutStore.Write(key, value, versions[key], Deleted: true);
            });

    private static string ValidName(string name)
    {
        name = name.Trim();
        if (name.Length is 0 or > 100) throw new McpException("name must be 1–100 characters");
        return name;
    }

    private static void ValidPlanDate(string date)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day))
            throw new McpException("date must be YYYY-MM-DD");
        // The server doesn't know the user's time zone: allow anything from yesterday in UTC.
        if (day < DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1))
            throw new McpException("date is in the past");
    }

    private static void ValidExercises(IReadOnlyList<PlannedExercise> exercises)
    {
        if (exercises.Count is 0 or > 30) throw new McpException("give 1–30 exercises");
        foreach (var e in exercises)
        {
            if (string.IsNullOrWhiteSpace(e.Name) || e.Name.Length > 100)
                throw new McpException("each exercise needs a name (≤ 100 characters)");
            if (e.Sets is < 1 or > 20 || e.Reps is < 1 or > 200 || e.Weight is < 0 or > 2000 || e.DurationMinutes is <= 0 or > 600)
                throw new McpException($"'{e.Name}': sets 1–20, reps 1–200, weight 0–2000 lbs, minutes 1–600");
        }
    }

    /// <summary>
    /// The program's activities for a plan. Exercise ids: the same base id as the exercise
    /// elsewhere (references carry over); with <paramref name="reuse"/>, an exercise already in
    /// the plan keeps its id. A <paramref name="recurring"/> plan's weight is only a start, so
    /// its text leaves out the numbers the app shows itself.
    /// </summary>
    private static (JsonArray Activities, List<ExerciseInfo> Infos) BuildActivities(
        WorkoutStore.Snapshot s, string programId, IReadOnlyList<PlannedExercise> exercises, string? notes,
        JsonArray? reuse, bool recurring = false)
    {
        var known = new Exercises(s);
        var reusable = (reuse ?? new JsonArray()).OfType<JsonObject>()
            .Select(a => (Name: Str(a, "name") ?? "", Id: Str(a, "id") ?? ""))
            .Where(a => a.Id.Length > 0)
            .ToList();

        var activities = new JsonArray();
        var infos = new List<ExerciseInfo>();
        for (var i = 0; i < exercises.Count; i++)
        {
            var e = exercises[i];
            var exerciseName = e.Name.Trim();
            var timed = e.DurationMinutes is not null && e.Sets is null && e.Reps is null && e.Weight is null;
            var kept = reusable.FindIndex(a => a.Name.Equals(exerciseName, StringComparison.OrdinalIgnoreCase));
            string id;
            if (kept >= 0)
            {
                id = reusable[kept].Id;
                reusable.RemoveAt(kept);  // a name twice in the plan gets a new id the second time
            }
            else
            {
                var baseId = known.ByName(exerciseName)?.Ids.FirstOrDefault() ?? Slug(exerciseName);
                id = $"{baseId}_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + i}_{Suffix()}";
            }
            var plan = recurring ? e.Notes?.Trim() is { Length: > 0 } text ? text : null : PlanText(e, i == 0 ? notes : null);
            var activity = new JsonObject
            {
                ["id"] = id,
                ["name"] = exerciseName,
                ["programId"] = programId,
                ["trackingType"] = timed ? "duration" : "sets-reps-weight",
            };
            if (!timed && e.Weight is not null) activity["startingWeight"] = e.Weight;
            if (!timed && (e.Sets ?? e.Reps) is not null)
            {
                var target = new JsonObject();
                if (e.Sets is not null) target["sets"] = e.Sets;
                if (e.Reps is not null) target["reps"] = e.Reps;
                activity["target"] = target;
            }
            if (e.DurationMinutes is not null) activity["targetDuration"] = e.DurationMinutes;
            if (plan is not null) activity["description"] = plan;
            activities.Add(activity);
            infos.Add(ToExercise(activity));
        }
        return (activities, infos);
    }

    private static readonly Regex TargetLine = new(
        @"^(?:(?<sets>\d+|\?) × (?<reps>\d+|\?))?\s*(?:@ (?<weight>[\d.]+) lbs|(?<bw>bodyweight))?\s*(?:(?<min>[\d.]+) min)?$",
        RegexOptions.CultureInvariant);

    /// <summary>
    /// Reads a plan back from its activities: the inverse of <see cref="PlanText"/> (the
    /// description is the only place plan_workout keeps sets, reps and notes).
    /// </summary>
    private static (string? Notes, List<PlannedExercise> Exercises) ParsePlan(JsonArray activities)
    {
        string? workoutNotes = null;
        var exercises = new List<PlannedExercise>();
        foreach (var a in activities.OfType<JsonObject>())
        {
            var lines = (Str(a, "description") ?? "").Replace("\r", "").Split('\n').ToList();
            if (exercises.Count == 0 && lines.Count > 0 && lines[0].StartsWith("Workout: "))
            {
                var blank = lines.IndexOf("");
                var end = blank < 0 ? lines.Count : blank;
                workoutNotes = string.Join("\n", lines.Take(end)).Substring("Workout: ".Length);
                lines = lines.Skip(end).SkipWhile(l => l.Length == 0).ToList();
            }

            int? sets = null, reps = null;
            double? weight = Num(a, "startingWeight"), minutes = Num(a, "targetDuration");
            var m = lines.Count > 0 && lines[0].Length > 0 ? TargetLine.Match(lines[0]) : Match.Empty;
            if (m.Success)
            {
                if (int.TryParse(m.Groups["sets"].Value, out var st)) sets = st;
                if (int.TryParse(m.Groups["reps"].Value, out var rp)) reps = rp;
                if (m.Groups["bw"].Success) weight = 0;
                else if (double.TryParse(m.Groups["weight"].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var w)) weight = w;
                if (double.TryParse(m.Groups["min"].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var mn)) minutes = mn;
                lines = lines.Skip(1).ToList();
            }
            var exerciseNotes = string.Join("\n", lines).Trim();
            var timed = Str(a, "trackingType") == "duration";
            exercises.Add(new PlannedExercise(Str(a, "name") ?? "Exercise", sets, reps, timed ? null : weight,
                minutes, exerciseNotes.Length == 0 ? null : exerciseNotes));
        }
        return (workoutNotes, exercises);
    }
}
