using System.ComponentModel;
using System.Globalization;
using System.Text.Json.Nodes;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>Joining two names of one exercise (docs/decisions/0034).</summary>
public sealed partial class WorkoutTools
{
    public sealed record MergeResult(string Exercise, int Workouts, IReadOnlyList<string> RenamedIn, string? Cues);

    [McpServerTool(Name = "merge_exercises", Destructive = true, Idempotent = false, OpenWorld = false),
     Description("Merges two exercises that are the same movement under different names: their workouts, notes and cues become one exercise, called what `into` is called, in every program. Logged sets and notes are not changed. THERE IS NO UNDO: call it only for a pair the user has confirmed by name in this conversation, one pair per call; never on a guess (e.g. barbell and dumbbell versions, or grips, are often kept apart on purpose). Refused while a workout may be open in the app.")]
    public Task<MergeResult> MergeExercises(
        [Description("The exercise whose name goes away: full name or id, from list_programs")] string from,
        [Description("The exercise it becomes part of, whose name stays: full name or id")] string into,
        CancellationToken cancellationToken = default) =>
        _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var exercises = new Exercises(s);
            Exercises.Exercise Named(string value) =>
                exercises.All.FirstOrDefault(e => e.Ids.Contains(Exercises.BaseId(value.Trim()))) ?? exercises.ByName(value)
                ?? throw new McpException($"no exercise '{value}'; give the full name or id from list_programs");
            var (gone, kept) = (Named(from), Named(into));
            if (gone == kept) throw new McpException($"'{from}' and '{into}' are already one exercise");

            // The app saves a program's exercises whole; the server's copy would win over what it saves next.
            var now = DateTimeOffset.UtcNow;
            if (s.Sessions.Any(x => Str(x, "status") == "in-progress" && (LastActivity(x) ?? Str(x, "startTime")) is { } t
                    && now - DateTimeOffset.Parse(t, CultureInfo.InvariantCulture) < ActiveWindow))
                throw new McpException("a workout was active less than 15 minutes ago and may still be open in the app; merge after it is finished");

            // As the app's renameExercise (src/utils/exercises.ts)
            var writes = new List<WorkoutStore.Write>();
            var renamedIn = new List<string>();
            foreach (var (programId, activities) in s.Activities)
            {
                if (s.Programs.TryGetValue(programId, out var p) && Str(p, "type") == "ballet") continue;
                var renamed = (JsonArray)activities.DeepClone();
                var changed = false;
                foreach (var a in renamed.OfType<JsonObject>())
                {
                    if (Str(a, "name") == kept.Name || exercises.Of(a) is not { } e || (e != gone && e != kept)) continue;
                    a["name"] = kept.Name;
                    changed = true;
                }
                if (!changed) continue;
                writes.Add(new($"activities:{programId}", renamed, versions[$"activities:{programId}"]));
                renamedIn.Add(ProgramName(s, programId));
            }

            var ids = kept.Ids.Union(gone.Ids).ToHashSet();
            var cues = string.Join("\n", new[] { kept.Cues, gone.Cues }.Where(c => !string.IsNullOrEmpty(c)));
            var record = new JsonObject
            {
                ["id"] = kept.Id,
                ["name"] = kept.Name,
                ["ids"] = new JsonArray(ids.Select(i => (JsonNode)JsonValue.Create(i)!).ToArray()),
            };
            if (cues.Length > 0) record["cues"] = cues;
            writes.Add(new($"exercises:{kept.Id}", record, versions.GetValueOrDefault($"exercises:{kept.Id}")));
            if (s.Exercises.FirstOrDefault(e => Str(e, "id") == gone.Id) is { } stored)
                writes.Add(new($"exercises:{gone.Id}", stored, versions[$"exercises:{gone.Id}"], Deleted: true));

            var workouts = s.Sessions.Count(x => Str(x, "status") != "skipped"
                && (x["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
                    .Any(log => ids.Contains(Exercises.BaseId(Str(log, "activityId") ?? ""))));
            return (new MergeResult(kept.Name, workouts, renamedIn, cues.Length > 0 ? cues : null),
                (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);
}
