using System.ComponentModel;
using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace server.Mcp;

/// <summary>
/// Ending a workout left open, and correcting the times of one closed late (docs/decisions/0028).
/// Same rules as the app's End (src/utils/session.ts endSession, record 0026): duration =
/// whole minutes from start to end; an ended in-progress workout is 'partial' unless told it
/// was completed; a GZCLP day that logged something advances the rotation.
/// </summary>
public sealed partial class WorkoutTools
{
    /// <summary>A workout touched this recently may still be open in the app; ending it from
    /// here could lose what the app saves next (the server's copy wins a sync conflict).</summary>
    private static readonly TimeSpan ActiveWindow = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan MaxDuration = TimeSpan.FromHours(12);

    public sealed record EndResult(WorkoutInfo Workout, double? PreviousDurationMinutes, string? PreviousEndTime,
        string? PreviousStatus, string Message);

    [McpServerTool(Name = "end_workout", Destructive = false, Idempotent = true, OpenWorld = false),
     Description("Ends a workout left in progress, or corrects the start/end time of a finished one that was closed late, so its duration is right. Identify it by date and programId (from get_recent_workouts). Times are ISO 8601 with a UTC offset, e.g. 2026-12-09T18:45:00-08:00. Without endTime an in-progress workout ends at its last logged activity (as the app's End does). An in-progress workout ends as 'partial' (ended early) unless status 'completed' is given. Refused for a workout with activity in the last 15 minutes (it may still be open in the app).")]
    public Task<EndResult> EndWorkout(
        [Description("The workout's local date, YYYY-MM-DD")] string date,
        [Description("The workout's programId")] string programId,
        [Description("When it ended, ISO 8601 with offset; default: its last logged activity")] string? endTime = null,
        [Description("Corrected start, ISO 8601 with offset; default: unchanged")] string? startTime = null,
        [Description("For an in-progress workout: 'partial' (default, ended early) or 'completed'")] string? status = null,
        CancellationToken cancellationToken = default)
    {
        var end = endTime is null ? (DateTimeOffset?)null : ParseTime(endTime, nameof(endTime));
        var start = startTime is null ? (DateTimeOffset?)null : ParseTime(startTime, nameof(startTime));
        if (status is not null && status is not ("partial" or "completed"))
            throw new McpException("status must be 'partial' or 'completed'");

        return _store.RunAsync(User, forUpdate: true, (s, versions) =>
        {
            var key = $"sessions:{date}:{programId}";
            var session = s.Sessions.FirstOrDefault(x => Str(x, WorkoutStore.SessionKeyProperty) == key)
                ?? throw new McpException($"no workout of program '{programId}' on {date}");
            var previousStatus = Str(session, "status");
            var now = DateTimeOffset.UtcNow;

            if (previousStatus == "skipped")
                throw new McpException("that day was skipped; there is nothing to end");
            var inProgress = previousStatus == "in-progress";
            if (!inProgress && status is not null)
                throw new McpException($"the workout is already {previousStatus}; only its times can be corrected");
            if (!inProgress && end is null && start is null)
                throw new McpException("the workout is already finished: give endTime and/or startTime to correct it");

            var lastActivity = LastActivity(session) is { } la ? DateTimeOffset.Parse(la, CultureInfo.InvariantCulture) : (DateTimeOffset?)null;
            if (inProgress && lastActivity is { } recent && now - recent < ActiveWindow)
                throw new McpException($"the workout logged something at {recent:O}, less than 15 minutes ago; it may still be open in the app. Finish or End it there.");

            var startAt = start ?? (Str(session, "startTime") is { } st
                ? DateTimeOffset.Parse(st, CultureInfo.InvariantCulture)
                : throw new McpException("the workout has no start time; give startTime"));
            var endAt = end
                ?? (inProgress
                    // The app's End: the last logged activity, never before the start.
                    ? (lastActivity is { } l && l > startAt ? l : startAt)
                    : (Str(session, "endTime") is { } et ? DateTimeOffset.Parse(et, CultureInfo.InvariantCulture)
                        : throw new McpException("the workout has no end time; give endTime")));

            if (endAt < startAt) throw new McpException("the end is before the start");
            if (endAt > now + TimeSpan.FromMinutes(5)) throw new McpException("the end is in the future");
            if (endAt - startAt > MaxDuration) throw new McpException("that would be longer than 12 hours; check the times");

            var updated = (JsonObject)session.DeepClone();
            updated.Remove(WorkoutStore.SessionKeyProperty);
            if (start is not null) updated["startTime"] = startAt.UtcDateTime.ToString("o");
            updated["endTime"] = endAt.UtcDateTime.ToString("o");
            updated["duration"] = Math.Floor((endAt - startAt).TotalMinutes);
            if (inProgress) updated["status"] = status ?? "partial";

            var writes = new List<WorkoutStore.Write> { new(key, updated, versions[key]) };

            // As the app's End and Finish: a GZCLP day that logged something counts for the rotation.
            if (inProgress && Num(session, "workoutDay") is { } day
                && s.Programs.TryGetValue(programId, out var program)
                && (session["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().Any(HasResult))
            {
                var advanced = (JsonObject)program.DeepClone();
                advanced["lastWorkoutDay"] = (int)day;
                writes.Add(new($"programs:{programId}", advanced, versions[$"programs:{programId}"]));
            }

            var info = ToWorkout(s, updated);  // reads; the written value never carries the key
            var message = inProgress
                ? $"Ended as {updated["status"]}: {updated["duration"]} min."
                : $"Times corrected: {Num(session, "duration")?.ToString(CultureInfo.InvariantCulture) ?? "?"} → {updated["duration"]} min.";
            return (new EndResult(info, Num(session, "duration"), Str(session, "endTime"), previousStatus, message),
                (IReadOnlyList<WorkoutStore.Write>)writes);
        }, cancellationToken);
    }

    // src/utils/session.ts lastActivityTime: lastActivityAt, or the latest set.
    private static string? LastActivity(JsonObject session)
    {
        var latest = Str(session, "lastActivityAt");
        foreach (var log in (session["activities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
        {
            foreach (var set in (log["sets"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
            {
                if (Str(set, "timestamp") is { } t && (latest is null || string.CompareOrdinal(t, latest) > 0)) latest = t;
            }
        }
        return latest;
    }

    // src/utils/session.ts hasResult
    private static bool HasResult(JsonObject log) =>
        (log["sets"] as JsonArray)?.Count > 0 || Bool(log, "completed") == true;

    private static readonly Regex Offset = new(@"(Z|[+-]\d{2}:?\d{2})$", RegexOptions.IgnoreCase);

    private static DateTimeOffset ParseTime(string value, string name)
    {
        if (!Offset.IsMatch(value.Trim())
            || !DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
            throw new McpException($"{name} must be ISO 8601 with a UTC offset, e.g. 2026-12-09T18:45:00-08:00");
        return parsed;
    }
}
