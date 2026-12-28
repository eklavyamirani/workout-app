using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace server.Mcp;

/// <summary>
/// Which activities are the same exercise, by the app's rules (src/utils/exerciseCatalog.ts and
/// exercises.ts, records 0029 and 0030): by base id, else by name. Both are tested with Fixtures/exercise-rules.json.
/// </summary>
public sealed class Exercises
{
    public sealed record Exercise(string Id, string Name, HashSet<string> Ids, string? Cues);

    private static readonly Dictionary<string, string> WordAliases = new()
    {
        ["db"] = "dumbbell", ["dumbell"] = "dumbbell", ["bb"] = "barbell", ["kb"] = "kettlebell",
    };

    private readonly List<Exercise> _all = new();

    /// <summary>The stored exercises, then those only the activities tell of (listExercises).</summary>
    public Exercises(WorkoutStore.Snapshot s)
    {
        foreach (var e in s.Exercises)
        {
            _all.Add(new((string?)e["id"] ?? "", (string?)e["name"] ?? "",
                (e["ids"] as JsonArray ?? new JsonArray()).Select(i => (string?)i ?? "").ToHashSet(), (string?)e["cues"]));
        }
        foreach (var programId in s.ProgramOrder.Concat(s.Activities.Keys.Except(s.ProgramOrder)))
        {
            if (!s.Activities.TryGetValue(programId, out var activities)
                || (s.Programs.TryGetValue(programId, out var p) && (string?)p["type"] == "ballet")) continue;
            foreach (var a in activities.OfType<JsonObject>())
            {
                var (id, name) = (BaseId((string?)a["id"] ?? ""), (string?)a["name"] ?? "");
                var known = Find(id, name);
                if (known is null) _all.Add(new(id, name, [id], null));
                else known.Ids.Add(id);
            }
        }
    }

    public IReadOnlyList<Exercise> All => _all;

    public Exercise? ByName(string name) =>
        Key(name) is { Length: > 0 } key ? _all.Find(e => Key(e.Name) == key) : null;

    /// <summary>The exercise an activity is a slot for (findExercise).</summary>
    public Exercise? Of(JsonObject activity) => Find(BaseId((string?)activity["id"] ?? ""), (string?)activity["name"] ?? "");

    private Exercise? Find(string baseId, string name) => _all.Find(e => e.Ids.Contains(baseId)) ?? ByName(name);

    /// <summary>exerciseBaseId: the id without what makes it unique to a program.</summary>
    public static string BaseId(string id)
    {
        if (Regex.IsMatch(id, "^activity_[0-9]+_[0-9]+$")) return id;  // imported: no suffix
        return Regex.Replace(Regex.Replace(id, "^program_[0-9]+_", ""), "_[0-9]+_[a-z0-9]+$", "");
    }

    /// <summary>exerciseKey: "Pull-ups", "pull up" and "Pullups" share a key.</summary>
    public static string Key(string name)
    {
        var plain = Regex.Replace(name.Normalize(NormalizationForm.FormD), "[\u0300-\u036f'\u2019]", "")
            .ToLower(CultureInfo.InvariantCulture);
        return string.Concat(Regex.Split(plain, @"[^\p{L}\p{N}]+").Where(w => w.Length > 0)
            .Select(w => WordAliases.GetValueOrDefault(w) ?? WordAliases.GetValueOrDefault(Singular(w)) ?? Singular(w)));
    }

    private static string Singular(string word)
    {
        if (Regex.IsMatch(word, "(ch|sh|ss|x)es$")) return word[..^2];
        if (Regex.IsMatch(word, "[^aeiou]ies$")) return word[..^3] + "y";
        return word.Length > 2 && Regex.IsMatch(word, "[^s]s$") ? word[..^1] : word;
    }
}
