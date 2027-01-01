using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using server.Data;

namespace server.Mcp;

/// <summary>
/// The signed-in user's workout data for the MCP tools. The app is local-first: it syncs
/// JSON values under these keys (src/storage/adapter.ts), and this reads and writes the same
/// rows the sync API does, in one transaction carrying the RLS user id (UserScope):
/// <c>programs:list</c> (program ids), <c>programs:{id}</c>, <c>activities:{programId}</c>,
/// <c>sessions:{date}:{programId}</c>, <c>exercises:{id}</c>,
/// <c>notes:{id}</c>. Rows written here get a new version and
/// <c>updated_at = now()</c>, so the app's next pull picks them up.
/// </summary>
public sealed class WorkoutStore
{
    private readonly AppDb _db;

    public WorkoutStore(AppDb db) => _db = db;

    /// <summary>Property set on each loaded session (never written back) holding its row key.</summary>
    public const string SessionKeyProperty = "__key";

    public sealed class Snapshot
    {
        public Dictionary<string, JsonObject> Programs { get; } = new();
        public List<string> ProgramOrder { get; } = new();
        public Dictionary<string, JsonArray> Activities { get; } = new();
        public List<JsonObject> Sessions { get; } = new();
        /// <summary>Stored exercises (record 0030); most are only told of by the activities, see <see cref="Exercises"/>.</summary>
        public List<JsonObject> Exercises { get; } = new();
        /// <summary>Research notes (record 0036).</summary>
        public List<JsonObject> Notes { get; } = new();
    }

    /// <summary>A write made by a tool: key, value and the version it was read at (0 = new).
    /// <paramref name="Deleted"/> marks the key deleted, as the app's own deletes do.</summary>
    public sealed record Write(string Key, JsonNode Value, int ExpectedVersion, bool Deleted = false);

    /// <summary>
    /// Runs <paramref name="work"/> on a snapshot of the user's data and applies its writes, all in
    /// one transaction. <paramref name="forUpdate"/> locks the rows read (tools that write), so a
    /// concurrent write waits instead of being lost. A transient database error (e.g. a pooled
    /// connection that went stale while idle) reruns the whole transaction once: nothing was
    /// committed, and <paramref name="work"/> only computes.
    /// </summary>
    public async Task<T> RunAsync<T>(
        ClaimsPrincipal user,
        bool forUpdate,
        Func<Snapshot, Dictionary<string, int>, (T Result, IReadOnlyList<Write> Writes)> work,
        CancellationToken cancellationToken)
    {
        try
        {
            return await RunOnceAsync(user, forUpdate, work, cancellationToken);
        }
        catch (NpgsqlException ex) when (ex.IsTransient && !cancellationToken.IsCancellationRequested)
        {
            return await RunOnceAsync(user, forUpdate, work, cancellationToken);
        }
    }

    private async Task<T> RunOnceAsync<T>(
        ClaimsPrincipal user,
        bool forUpdate,
        Func<Snapshot, Dictionary<string, int>, (T Result, IReadOnlyList<Write> Writes)> work,
        CancellationToken cancellationToken)
    {
        var subject = user.FindFirstValue("sub") ?? throw new UnauthorizedAccessException("no subject");
        var issuer = user.FindFirstValue("iss") ?? throw new UnauthorizedAccessException("no issuer");

        await using var conn = await _db.OpenConnectionAsync(cancellationToken);
        var userId = await UserDirectory.FindOrCreateAsync(conn, issuer, subject, user.FindFirstValue("email"));
        await using var transaction = await UserScope.BeginAsync(conn, userId, cancellationToken);

        var (snapshot, versions) = await LoadAsync(conn, transaction, userId, forUpdate, cancellationToken);
        var (result, writes) = work(snapshot, versions);

        foreach (var write in writes)
        {
            if (!await WriteAsync(conn, transaction, userId, write, cancellationToken))
            {
                throw new ModelContextProtocol.McpException(
                    $"'{write.Key}' changed meanwhile (the app synced); nothing was saved, try again");
            }
        }
        await transaction.CommitAsync(cancellationToken);
        return result;
    }

    private static async Task<(Snapshot, Dictionary<string, int>)> LoadAsync(
        NpgsqlConnection conn, NpgsqlTransaction transaction, Guid userId, bool forUpdate,
        CancellationToken cancellationToken)
    {
        var snapshot = new Snapshot();
        var versions = new Dictionary<string, int>();

        await using var cmd = new NpgsqlCommand(@"
            SELECT key, value, version, deleted FROM user_data
            WHERE user_id = @userId
              AND (key LIKE 'programs:%' OR key LIKE 'activities:%' OR key LIKE 'sessions:%' OR key LIKE 'exercises:%'
                   OR key LIKE 'notes:%')
            ORDER BY key COLLATE ""C"""
            + (forUpdate ? " FOR UPDATE" : ""), conn, transaction);
        cmd.Parameters.AddWithValue("userId", userId);

        await using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                var key = reader.GetString(0);
                versions[key] = reader.GetInt32(2);
                if (reader.GetBoolean(3)) continue;
                var value = JsonNode.Parse(reader.GetString(1));
                if (key.StartsWith("sessions:") && value is JsonObject keyed)
                {
                    keyed[SessionKeyProperty] = key;  // not stored; lets tools address the row
                }

                if (key == "programs:list" && value is JsonArray ids)
                {
                    snapshot.ProgramOrder.AddRange(ids.Select(i => i?.GetValue<string>()).OfType<string>());
                }
                else if (key.StartsWith("programs:") && value is JsonObject program)
                {
                    snapshot.Programs[key["programs:".Length..]] = program;
                }
                else if (key.StartsWith("activities:") && value is JsonArray activities)
                {
                    snapshot.Activities[key["activities:".Length..]] = activities;
                }
                else if (key.StartsWith("sessions:") && value is JsonObject session)
                {
                    snapshot.Sessions.Add(session);
                }
                else if (key.StartsWith("exercises:") && value is JsonObject exercise)
                {
                    snapshot.Exercises.Add(exercise);
                }
                else if (key.StartsWith("notes:") && value is JsonObject note)
                {
                    snapshot.Notes.Add(note);
                }
            }
        }
        return (snapshot, versions);
    }

    private static async Task<bool> WriteAsync(
        NpgsqlConnection conn, NpgsqlTransaction transaction, Guid userId, Write write,
        CancellationToken cancellationToken)
    {
        if (write.Value is JsonObject o && o.ContainsKey(SessionKeyProperty))
        {
            throw new InvalidOperationException($"'{write.Key}': the loader's {SessionKeyProperty} must not be stored");
        }
        var json = write.Value.ToJsonString();
        // Same row shape as SyncEndpoints: version bumps, server-side updated_at.
        await using var cmd = write.ExpectedVersion == 0
            ? new NpgsqlCommand(@"
                INSERT INTO user_data (user_id, key, value, version, updated_at, client_updated_at, deleted)
                VALUES (@userId, @key, @value::jsonb, 1, now(), now(), false)
                ON CONFLICT (user_id, key) DO NOTHING", conn, transaction)
            : new NpgsqlCommand(@"
                UPDATE user_data
                SET value = @value::jsonb, version = version + 1, updated_at = now(),
                    client_updated_at = now(), deleted = @deleted
                WHERE user_id = @userId AND key = @key AND version = @version", conn, transaction);
        cmd.Parameters.AddWithValue("userId", userId);
        cmd.Parameters.AddWithValue("key", write.Key);
        cmd.Parameters.AddWithValue("value", json);
        cmd.Parameters.AddWithValue("version", write.ExpectedVersion);
        cmd.Parameters.AddWithValue("deleted", write.Deleted);
        return await cmd.ExecuteNonQueryAsync(cancellationToken) == 1;
    }
}
