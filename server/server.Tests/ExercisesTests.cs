using server.Mcp;

namespace server.Tests;

/// <summary>The same cases as src/utils/__tests__/exerciseCatalog.test.ts: the rules must agree.</summary>
public class ExercisesTests
{
    [Theory]
    [InlineData("Cable crunch", "Cable crunches")]
    [InlineData("Pull ups", "Pull-ups")]
    [InlineData("Pullups", "pull up")]
    [InlineData("Close-Grip Bench Press", "Close grip bench press")]
    [InlineData("Dumbell bicep curl", "DB Bicep Curls")]
    [InlineData("Cable Fly", "Cable flies")]
    [InlineData("Développé", "developpe")]
    public void SameName(string a, string b) => Assert.Equal(Exercises.Key(a), Exercises.Key(b));

    [Theory]
    [InlineData("Bench press", "Close grip bench press")]
    [InlineData("Bicep curls", "Dumbbell bicep curl")]
    [InlineData("Leg press", "Leg curl")]
    public void OtherName(string a, string b) => Assert.NotEqual(Exercises.Key(a), Exercises.Key(b));

    [Theory]
    [InlineData("activity_1793", "activity_1793")]
    [InlineData("activity_1793_1797_ab12cd", "activity_1793")]
    [InlineData("activity_1793_0", "activity_1793_0")]
    [InlineData("activity_1793_0_1797_ab12cd", "activity_1793_0")]
    [InlineData("program_1793_squat", "squat")]
    [InlineData("squat_1797_ab12cd", "squat")]
    public void BaseId(string id, string expected) => Assert.Equal(expected, Exercises.BaseId(id));
}
