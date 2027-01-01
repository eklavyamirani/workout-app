using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using server.Tests.Fixtures;

namespace server.Tests;

/// <summary>list_notes, get_note and add_note (docs/decisions/0036) against notes the app synced.</summary>
public class McpNotesTests : IClassFixture<McpAppFactory>
{
    private readonly McpAppFactory _factory;

    public McpNotesTests(McpAppFactory factory) => _factory = factory;

    private HttpClient Client(string token)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private HttpClient App(string sub) => Client(_factory.Idp.CreateAccessToken(ContractAppFactory.ClientId, sub));

    private async Task<McpClient> Mcp(string sub)
    {
        _factory.Idp.Groups[sub] = ["platform-admins"];
        var token = _factory.Idp.CreateAccessToken("https://claude.ai/oauth/mcp-oauth-client-metadata", sub, audience: McpAppFactory.Resource);
        return await McpClient.CreateAsync(new HttpClientTransport(new HttpClientTransportOptions
        {
            Endpoint = new Uri(McpAppFactory.Resource),
            TransportMode = HttpTransportMode.StreamableHttp,
        }, Client(token), ownsHttpClient: true));
    }

    private static string Text(CallToolResult result) => ((TextContentBlock)result.Content.First(c => c is TextContentBlock)).Text;

    private static async Task<JsonElement> Call(McpClient mcp, string tool, params (string Key, object? Value)[] args)
    {
        var result = await mcp.CallToolAsync(tool, args.ToDictionary(a => a.Key, a => a.Value));
        Assert.True(result.IsError != true, Text(result));
        return JsonDocument.Parse(Text(result)).RootElement;
    }

    private static async Task PushNote(HttpClient app, string id, string title, string body, string updatedAt, params object[] reflections)
    {
        var response = await app.PostAsJsonAsync("/api/sync/push", new
        {
            changes = new[] { new { key = $"notes:{id}", updatedAt, version = 0,
                value = new { id, title, body, createdAt = "2027-01-01T10:00:00.000Z", updatedAt, reflections } } },
        });
        response.EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task ReadsNotesAndReflections()
    {
        var app = App("notes-reader");
        await PushNote(app, "n1", "Hip flexors", "## Psoas\n[study](https://example.com)", "2027-01-01T10:00:00.000Z");
        await PushNote(app, "n2", "Progression", "GZCLP stalls", "2027-01-02T10:00:00.000Z",
            new { id = "r1", text = "Psoas work first", createdAt = "2027-01-02T10:00:00.000Z" });
        await using var mcp = await Mcp("notes-reader");

        var all = (await Call(mcp, "list_notes")).EnumerateArray().Select(n => n.GetProperty("title").GetString());
        Assert.Equal(["Progression", "Hip flexors"], all);
        var found = (await Call(mcp, "list_notes", ("search", "psoas STUDY"))).EnumerateArray().ToList();
        Assert.Equal("n1", Assert.Single(found).GetProperty("id").GetString());
        Assert.Equal(2, (await Call(mcp, "list_notes", ("search", "psoas"))).GetArrayLength());

        var note = await Call(mcp, "get_note", ("id", "n2"));
        Assert.Equal("GZCLP stalls", note.GetProperty("body").GetString());
        Assert.Equal("Psoas work first", note.GetProperty("reflections")[0].GetProperty("text").GetString());

        // Another user sees none of it
        await using var other = await Mcp("notes-other");
        Assert.Equal(0, (await Call(other, "list_notes")).GetArrayLength());
        Assert.True((await other.CallToolAsync("get_note", new Dictionary<string, object?> { ["id"] = "n2" })).IsError);
    }

    [Fact]
    public async Task AddedNoteReachesTheApp_AndNothingElseChanges()
    {
        var app = App("notes-writer");
        await PushNote(app, "n1", "Mine", "text", "2027-01-01T10:00:00.000Z");
        await using var mcp = await Mcp("notes-writer");

        var id = (await Call(mcp, "add_note", ("title", " Leg height "), ("body", "- **Lift** from the back"))).GetProperty("id").GetString()!;

        var changes = (await app.GetFromJsonAsync<JsonElement>("/api/sync/pull")).GetProperty("changes").EnumerateArray()
            .ToDictionary(c => c.GetProperty("key").GetString()!);
        Assert.Equal(2, changes.Count);
        Assert.Equal(1, changes["notes:n1"].GetProperty("version").GetInt32());
        // The shape of ResearchNote in src/types/index.ts
        var note = changes[$"notes:{id}"].GetProperty("value");
        Assert.Equal(["body", "createdAt", "id", "reflections", "title", "updatedAt"],
            note.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
        Assert.Equal(id, note.GetProperty("id").GetString());
        Assert.Equal("Leg height", note.GetProperty("title").GetString());
        Assert.Equal("- **Lift** from the back", note.GetProperty("body").GetString());
        Assert.Equal(0, note.GetProperty("reflections").GetArrayLength());
        Assert.Matches(@"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$", note.GetProperty("createdAt").GetString());
    }

    [Theory]
    [InlineData("", "text")]
    [InlineData("Title", " ")]
    public async Task AddNote_RejectsEmptyInput(string title, string body)
    {
        await using var mcp = await Mcp("notes-invalid");
        Assert.True((await mcp.CallToolAsync("add_note", new Dictionary<string, object?> { ["title"] = title, ["body"] = body })).IsError);
        Assert.Equal(0, (await Call(mcp, "list_notes")).GetArrayLength());
    }
}
