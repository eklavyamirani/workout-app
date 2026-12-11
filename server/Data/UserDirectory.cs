using Npgsql;

namespace server.Data;

/// <summary>
/// Maps a token identity (iss, sub) to the app's user row. Shared by the sync API and the MCP
/// endpoint: Pocket ID gives a user the same (iss, sub) whichever client the token is for, so
/// Claude sees the same data as the app (docs/decisions/0004, 0027).
/// </summary>
public static class UserDirectory
{
    public static async Task<Guid> FindOrCreateAsync(
        NpgsqlConnection conn, string issuer, string subject, string? email)
    {
        await using var findCmd = new NpgsqlCommand(
            "SELECT id FROM users WHERE issuer = @issuer AND subject = @subject", conn);
        findCmd.Parameters.AddWithValue("issuer", issuer);
        findCmd.Parameters.AddWithValue("subject", subject);
        if (await findCmd.ExecuteScalarAsync() is Guid existingId)
            return existingId;

        // One-time bridge: a row created when users were keyed by email (and not yet linked to
        // an identity) is claimed by the first identity presenting that email.
        if (!string.IsNullOrEmpty(email))
        {
            await using var linkCmd = new NpgsqlCommand(
                @"UPDATE users SET issuer = @issuer, subject = @subject
                  WHERE id = (SELECT id FROM users WHERE subject IS NULL AND email = @email LIMIT 1)
                    AND subject IS NULL -- re-checked after a concurrent link: first one wins
                  RETURNING id", conn);
            linkCmd.Parameters.AddWithValue("issuer", issuer);
            linkCmd.Parameters.AddWithValue("subject", subject);
            linkCmd.Parameters.AddWithValue("email", email);
            if (await linkCmd.ExecuteScalarAsync() is Guid linkedId)
                return linkedId;
        }

        // ON CONFLICT covers two first requests racing for the same identity.
        await using var createCmd = new NpgsqlCommand(
            @"INSERT INTO users (issuer, subject, email) VALUES (@issuer, @subject, @email)
              ON CONFLICT (issuer, subject) DO UPDATE SET email = coalesce(EXCLUDED.email, users.email)
              RETURNING id", conn);
        createCmd.Parameters.AddWithValue("issuer", issuer);
        createCmd.Parameters.AddWithValue("subject", subject);
        createCmd.Parameters.AddWithValue("email", (object?)email ?? DBNull.Value);

        return (Guid)(await createCmd.ExecuteScalarAsync())!;
    }
}
