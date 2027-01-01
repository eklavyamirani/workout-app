using System.ComponentModel;
using System.Text.Json.Nodes;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>Programs of one or more workouts that take turns (docs/decisions/0031, 0033).</summary>
public sealed partial class WorkoutTools
{
    public sealed record PlannedWorkout(
        [property: Description("Workout name, e.g. \"Upper\"")] string Name,
        [property: Description("Exercises in order")] IReadOnlyList<PlannedExercise> Exercises);
    public sealed record CreateProgramResult(ProgramInfo Program, string HowToStart);

    [McpServerTool(Name = "create_program", Destructive = false, Idempotent = false, OpenWorld = false),
     Description("Creates a recurring program of one or more workouts that take turns in the given order (e.g. Upper, Legs; or a 4-day split). For a single workout on one date use plan_workout. Schedule: daysOfWeek, or everyDays, or neither (the user starts the next workout when they like). Weight is a starting weight: once the exercise is logged in that rep range the app suggests the last weight. Leave it out to start from the user's history. Use the user's own exercise names (list_programs) so weights and notes carry over. To change an existing program use update_program, not a new copy.")]
    public Task<CreateProgramResult> CreateProgram(
        [Description("Program name, e.g. \"Winter strength\"")] string name,
        [Description("The workouts, in the order they take turns")] IReadOnlyList<PlannedWorkout> workouts,
        [Description("Training days, e.g. [\"Monday\", \"Thursday\"]")] IReadOnlyList<DayOfWeek>? daysOfWeek = null,
        [Description("Or: a workout every this many days (1–14)")] int? everyDays = null,
        CancellationToken cancellationToken = default)
    {
        name = ValidName(name);
        if (workouts.Count is 0 or > 14) throw new McpException("give 1–14 workouts");
        var names = workouts.Select(w => ValidName(w.Name)).ToList();
        foreach (var w in workouts) ValidExercises(w.Exercises);
        if (daysOfWeek is { Count: > 0 } && everyDays is not null) throw new McpException("give daysOfWeek or everyDays, not both");
        if (everyDays is < 1 or > 14) throw new McpException("everyDays must be 1–14");

        var schedule = daysOfWeek is { Count: > 0 }
            ? new JsonObject
            {
                ["mode"] = "weekly",
                ["daysOfWeek"] = new JsonArray(daysOfWeek.Distinct().Order().Select(d => (JsonNode)JsonValue.Create((int)d)!).ToArray()),
            }
            : everyDays is { } n
                ? new JsonObject { ["mode"] = "interval", ["intervalDays"] = n }
                : new JsonObject { ["mode"] = "flexible" };

        return _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var programId = $"program_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Suffix()}";
            var activities = new JsonArray();
            var stored = new JsonArray();
            for (var i = 0; i < workouts.Count; i++)
            {
                var (built, _) = BuildActivities(s, programId, workouts[i].Exercises, notes: null, reuse: null, recurring: true);
                stored.Add(new JsonObject
                {
                    ["number"] = i + 1,
                    ["name"] = names[i],
                    ["activityIds"] = new JsonArray(built.OfType<JsonObject>().Select(a => (JsonNode)JsonValue.Create(Str(a, "id"))!).ToArray()),
                });
                foreach (var a in built) activities.Add(a!.DeepClone());
            }
            var program = NewProgram(programId, name, activities, schedule);
            if (workouts.Count > 1) program["workouts"] = stored;  // one workout is just the activities

            s.Activities[programId] = activities;  // for ToProgram
            return (new CreateProgramResult(ToProgram(s, program),
                    $"\"{name}\" is in the app after its next sync: on the calendar on its days, and under New workout any time."),
                NewProgramWrites(s, versions, program, activities));
        }, cancellationToken);
    }

    private static JsonObject NewProgram(string id, string name, JsonArray activities, JsonObject schedule) => new()
    {
        ["id"] = id,
        ["name"] = name,
        ["type"] = activities.OfType<JsonObject>().Any(a => Str(a, "trackingType") == "sets-reps-weight") ? "weightlifting" : "custom",
        ["schedule"] = schedule,
        ["isActive"] = true,
        ["createdAt"] = DateTime.UtcNow.ToString("o"),
    };

    private static IReadOnlyList<WorkoutStore.Write> NewProgramWrites(
        WorkoutStore.Snapshot s, Dictionary<string, int> versions, JsonObject program, JsonArray activities)
    {
        var id = Str(program, "id")!;
        var list = new JsonArray(s.ProgramOrder.Append(id).Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());
        return
        [
            new($"activities:{id}", activities, 0),
            new($"programs:{id}", program, 0),
            new("programs:list", list, versions.GetValueOrDefault("programs:list")),
        ];
    }

    /// <summary>The program's workouts, the next one marked (src/utils/workouts.ts nextWorkout); null for one.</summary>
    private static List<ProgramWorkout>? Workouts(JsonObject program, IReadOnlyList<ExerciseInfo> exercises)
    {
        if (program["workouts"] is not JsonArray { Count: > 0 } stored) return null;
        var workouts = stored.OfType<JsonObject>().ToList();
        var last = Num(program, "lastWorkoutDay");
        var next = (workouts.FindIndex(w => Num(w, "number") is { } n && n == last) + 1) % workouts.Count;
        return workouts.Select((w, i) => new ProgramWorkout(Str(w, "name") ?? "",
            (w["activityIds"] as JsonArray ?? new JsonArray())
                .Select(id => exercises.FirstOrDefault(e => e.Id == (string?)id)?.Name).OfType<string>().ToList(),
            i == next)).ToList();
    }

    private static string? WorkoutName(JsonObject? program, JsonObject session) =>
        (program?["workouts"] as JsonArray)?.OfType<JsonObject>()
            .FirstOrDefault(w => Num(w, "number") is { } n && n == Num(session, "workoutDay")) is { } found ? Str(found, "name") : null;
}
