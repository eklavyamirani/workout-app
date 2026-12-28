using System.Text.Json;
using server.Mcp;

namespace server.Tests;

/// <summary>
/// The cases in Fixtures/exercise-rules.json, which src/utils/__tests__/exerciseCatalog.test.ts
/// runs too: the server's rules and the app's must agree (docs/decisions/0033).
/// </summary>
public class ExercisesTests
{
    private static readonly Dictionary<string, string[][]> Rules = JsonSerializer.Deserialize<Dictionary<string, string[][]>>(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "exercise-rules.json")))!;

    public static IEnumerable<object[]> Cases(string kind) => Rules[kind];

    [Theory]
    [MemberData(nameof(Cases), "sameName")]
    public void SameName(string a, string b) => Assert.Equal(Exercises.Key(a), Exercises.Key(b));

    [Theory]
    [MemberData(nameof(Cases), "otherName")]
    public void OtherName(string a, string b) => Assert.NotEqual(Exercises.Key(a), Exercises.Key(b));

    [Theory]
    [MemberData(nameof(Cases), "baseIds")]
    public void BaseId(string id, string expected) => Assert.Equal(expected, Exercises.BaseId(id));
}
