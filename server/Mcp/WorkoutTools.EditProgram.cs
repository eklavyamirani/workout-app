using System.ComponentModel;
using System.Globalization;
using System.Text.Json.Nodes;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>
/// Changing a recurring program in place (docs/decisions/0037), as the app's editor does
/// (src/components/EditProgram.tsx, App.tsx handleSaveProgram). Sessions are never written.
/// </summary>
public sealed partial class WorkoutTools
{
    public sealed record ExerciseChange(
        [property: Description("Id of the exercise in this program, from list_programs. The same exercise in another workout of the program has its own id")] string ExerciseId,
        [property: Description("Swap it for this exercise (name), in the same place. The new exercise gets only the sets, reps, weight and notes given here; nothing is copied from the old one")] string? ReplaceWith = null,
        [property: Description("Number of working sets")] int? Sets = null,
        [property: Description("Reps per set")] int? Reps = null,
        [property: Description("Starting weight in lbs; 0 = bodyweight. The app uses it only until the exercise is logged; after that it suggests the last logged weight")] double? Weight = null,
        [property: Description("For timed work: minutes")] double? DurationMinutes = null,
        [property: Description("Cues or instructions; replaces the whole text, empty string removes it")] string? Notes = null,
        [property: Description("Take the exercise out of the program")] bool Remove = false);
    public sealed record AddedExercise(
        [property: Description("The exercise")] PlannedExercise Exercise,
        [property: Description("Name of the workout it goes in; needed if the program has several")] string? Workout = null,
        [property: Description("Put it after this exercise id; default: at the end")] string? AfterExerciseId = null);
    public sealed record UpdateProgramResult(string ProgramId, string Name, IReadOnlyList<ExerciseInfo> Changed,
        IReadOnlyList<string> Removed, IReadOnlyList<ProgramWorkout>? Workouts, string Message);

    /// <summary>Sets and reps a GZCLP tier stands for (GZCLP_CONFIGS in src/types/index.ts).</summary>
    private static readonly Dictionary<string, (int Sets, int Reps)> TierTargets = new()
    {
        ["T1"] = (5, 3), ["T2"] = (3, 10), ["T3"] = (3, 15),
    };

    [McpServerTool(Name = "update_program", Destructive = true, Idempotent = false, OpenWorld = false),
     Description("Changes a recurring program in place: its name, and its exercises (targets, notes, swap, remove, add). Use this instead of creating a new version of a program. Pass only what changes; everything else stays, including logged workouts, weights and which workout is next. All changes are saved together or not at all. Get ids and the current notes from list_programs first. An exercise swapped out or removed stays in past workouts. Schedule and workout order are changed in the app; for a planned one-off use update_planned_workout. Refused while a workout of the program may be open in the app.")]
    public Task<UpdateProgramResult> UpdateProgram(
        [Description("The program's id, from list_programs")] string programId,
        [Description("New program name")] string? name = null,
        [Description("Changes to exercises in the program, each exercise at most once")] IReadOnlyList<ExerciseChange>? changes = null,
        [Description("Exercises to add, in order")] IReadOnlyList<AddedExercise>? add = null,
        CancellationToken cancellationToken = default)
    {
        changes ??= [];
        add ??= [];
        if (name is null && changes.Count == 0 && add.Count == 0)
            throw new McpException("nothing to change: give name, changes or add");
        if (name is not null) name = ValidName(name);
        foreach (var c in changes)
        {
            var hasValues = (c.Sets ?? c.Reps) is not null || (c.Weight ?? c.DurationMinutes) is not null || c.Notes is not null;
            if (c.Remove && (hasValues || c.ReplaceWith is not null))
                throw new McpException($"'{c.ExerciseId}': remove goes without other changes");
            if (!c.Remove && !hasValues && c.ReplaceWith is null)
                throw new McpException($"'{c.ExerciseId}': nothing to change");
            ValidExercises([Planned(c, c.ReplaceWith ?? c.ExerciseId)]);
        }
        if (changes.Select(c => c.ExerciseId).Distinct().Count() < changes.Count)
            throw new McpException("give each exercise once in changes");
        if (add.Count > 0) ValidExercises(add.Select(a => a.Exercise).ToList());

        return _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var program = EditableProgram(s, programId, movesExercises: add.Count > 0 || changes.Any(c => c.Remove || c.ReplaceWith is not null));
            var updated = (JsonObject)program.DeepClone();
            if (name is not null) updated["name"] = name;
            var activities = s.Activities.TryGetValue(programId, out var stored)
                ? stored.Select(a => (JsonObject)a!.DeepClone()).ToList() : new List<JsonObject>();
            var workouts = (updated["workouts"] as JsonArray)?.OfType<JsonObject>().ToList() ?? [];

            // Logged exercises stay outside the plan (adhoc) so past workouts keep their names
            var logged = s.Sessions.Where(x => Str(x, "programId") == programId)
                .SelectMany(x => (x["activities"] as JsonArray ?? []).OfType<JsonObject>())
                .Select(log => Str(log, "activityId")).ToHashSet();
            var exercises = new Exercises(s);
            var changed = new List<string>();
            var removed = new List<string>();

            int IndexOf(string id)
            {
                var i = activities.FindIndex(a => Str(a, "id") == id && Bool(a, "adhoc") != true);
                return i >= 0 ? i : throw new McpException($"no exercise '{id}' in '{Str(program, "name")}'; take the id from list_programs");
            }
            JsonObject Build(PlannedExercise e) =>
                (JsonObject)BuildActivities(s, programId, [e], notes: null, reuse: null, recurring: true).Activities[0]!.DeepClone();
            void TakeOut(JsonObject old)
            {
                removed.Add(Str(old, "name") ?? "");
                activities.Remove(old);
                if (!logged.Contains(Str(old, "id"))) return;
                old["adhoc"] = true;
                activities.Add(old);
            }

            foreach (var c in changes)
            {
                var index = IndexOf(c.ExerciseId);
                var old = activities[index];
                if (c.Remove)
                {
                    foreach (var w in workouts) SetIds(w, Ids(w).Where(id => id != c.ExerciseId));
                    TakeOut(old);
                }
                else if (c.ReplaceWith is { } newName)
                {
                    if (exercises.ByName(newName) is { } same && same == exercises.Of(old))
                        throw new McpException($"'{newName}' is the exercise already there; leave replaceWith out to change its targets or notes");
                    var added = Build(Planned(c, newName));
                    if (Str(old, "tier") is { } tier) added["tier"] = tier;  // the place in the plan has the tier
                    var newId = Str(added, "id")!;
                    activities.Insert(index, added);
                    foreach (var w in workouts) SetIds(w, Ids(w).Select(id => id == c.ExerciseId ? newId : id));
                    TakeOut(old);
                    changed.Add(newId);
                }
                else
                {
                    Apply(old, c);
                    changed.Add(c.ExerciseId);
                }
            }

            foreach (var a in add)
            {
                var workout = workouts.Count == 0 ? null : WorkoutNamed(workouts, a.Workout);
                if (workout is null && a.Workout is not null)
                    throw new McpException("the program has one workout; leave workout out");
                var added = Build(a.Exercise);
                var newId = Str(added, "id")!;
                var at = a.AfterExerciseId is { } after ? IndexOf(after) + 1 : activities.Count;
                if (workout is not null)
                {
                    var ids = Ids(workout);
                    var place = a.AfterExerciseId is null ? ids.Count : ids.IndexOf(a.AfterExerciseId) + 1;
                    if (place == 0 && a.AfterExerciseId is not null)
                        throw new McpException($"'{a.AfterExerciseId}' is not in workout '{Str(workout, "name")}'");
                    ids.Insert(place, newId);
                    SetIds(workout, ids);
                }
                activities.Insert(at, added);
                changed.Add(newId);
            }

            var planned = activities.Count(a => Bool(a, "adhoc") != true);
            if (workouts.Count > 0 ? workouts.Any(w => Ids(w).Count is 0 or > 30) : changes.Count + add.Count > 0 && planned is 0 or > 30)
                throw new McpException("a workout must keep 1–30 exercises");

            var writes = new List<WorkoutStore.Write>();
            if (changes.Count + add.Count > 0)
            {
                // Parsed again, so that numbers read back the same as from the database
                var list = (JsonArray)JsonNode.Parse(new JsonArray(activities.ToArray<JsonNode?>()).ToJsonString())!;
                s.Activities[programId] = list;  // for ToProgram
                writes.Add(new($"activities:{programId}", list, versions.GetValueOrDefault($"activities:{programId}")));
            }
            // Only when it changed: a write here can win over the app saving which workout was done last
            if (!JsonNode.DeepEquals(program, updated))
                writes.Add(new($"programs:{programId}", updated, versions[$"programs:{programId}"]));

            var info = ToProgram(s, updated);
            return (new UpdateProgramResult(programId, info.Name, info.Exercises.Where(e => changed.Contains(e.Id)).ToList(),
                    removed, info.Workouts, "Saved; the app shows it after its next sync."),
                (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);
    }

    /// <summary>The program, if it can be changed here and no workout of it may be open in the app.</summary>
    private static JsonObject EditableProgram(WorkoutStore.Snapshot s, string programId, bool movesExercises)
    {
        if (!s.Programs.TryGetValue(programId, out var program))
            throw new McpException($"no program '{programId}'");
        var (name, type) = (Str(program, "name"), Str(program, "type"));
        if (program["schedule"] is JsonObject schedule && Str(schedule, "mode") == "once")
            throw new McpException($"'{name}' is a planned workout; use update_planned_workout");
        if (type == "ballet") throw new McpException($"'{name}' is a ballet class; its routines are edited in the app");
        if (type == "gzclp" && movesExercises)
            throw new McpException($"'{name}' is an old GZCLP program: only its name, targets and notes can be changed");

        // The app saves a program's exercises whole; an edit under an open workout could be lost or undo its changes.
        var now = DateTimeOffset.UtcNow;
        if (s.Sessions.Any(x => Str(x, "programId") == programId && Str(x, "status") == "in-progress"
                && (LastActivity(x) ?? Str(x, "startTime")) is { } t
                && now - DateTimeOffset.Parse(t, CultureInfo.InvariantCulture) < ActiveWindow))
            throw new McpException($"a workout of '{name}' was active less than 15 minutes ago and may still be open in the app; change the program after it is finished");
        return program;
    }

    private static PlannedExercise Planned(ExerciseChange c, string name) =>
        new(name, c.Sets, c.Reps, c.Weight, c.DurationMinutes, c.Notes);

    private static void Apply(JsonObject activity, ExerciseChange c)
    {
        var timed = Str(activity, "trackingType") != "sets-reps-weight";
        if (timed && ((c.Sets ?? c.Reps) is not null || c.Weight is not null))
            throw new McpException($"'{Str(activity, "name")}' is not logged in sets; it has no sets, reps or weight");
        if ((c.Sets ?? c.Reps) is not null)
        {
            // As the app's editor: what is not given stays, else comes from the tier
            (int Sets, int Reps)? tier = Str(activity, "tier") is { } t && TierTargets.TryGetValue(t, out var found) ? found : null;
            var hasOwn = activity["target"] is JsonObject;
            var target = new JsonObject();
            if ((c.Sets ?? (hasOwn ? Target(activity, "sets") : tier?.Sets)) is { } sets) target["sets"] = sets;
            if ((c.Reps ?? (hasOwn ? Target(activity, "reps") : tier?.Reps)) is { } reps) target["reps"] = reps;
            activity["target"] = target;
        }
        if (c.Weight is not null) activity["startingWeight"] = c.Weight;
        if (c.DurationMinutes is not null) activity["targetDuration"] = c.DurationMinutes;
        if (c.Notes is not null)
        {
            if (c.Notes.Trim() is { Length: > 0 } text) activity["description"] = text;
            else activity.Remove("description");
        }
    }

    private static JsonObject WorkoutNamed(List<JsonObject> workouts, string? name)
    {
        var found = workouts.Where(w => string.Equals(Str(w, "name"), name?.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
        return found.Count == 1 ? found[0]
            : throw new McpException($"say which workout to add to: {string.Join(", ", workouts.Select(w => $"\"{Str(w, "name")}\""))}"
                + (found.Count > 1 ? " (two have that name; rename one in the app)" : ""));
    }

    private static List<string> Ids(JsonObject workout) =>
        (workout["activityIds"] as JsonArray ?? []).Select(id => (string?)id).OfType<string>().ToList();

    private static void SetIds(JsonObject workout, IEnumerable<string> ids) =>
        workout["activityIds"] = new JsonArray(ids.Select(id => (JsonNode)JsonValue.Create(id)!).ToArray());
}
