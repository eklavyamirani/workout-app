/**
 * The exercise an activity or movement id is for, without what makes the id unique:
 * - program_<timestamp>_<exercise>: a GZCLP lift (GZCLPSetup)
 * - <exercise>_<timestamp>_<random>: a ballet movement, or a copy of an exercise
 * The prefix goes first: in program_123_squat, _123_squat looks like the suffix.
 * Same rule as BaseId in server/Mcp/WorkoutTools.cs.
 */
export function getBaseExerciseId(id: string): string {
  return id.replace(/^program_\d+_/, '').replace(/_\d+_[a-z0-9]+$/, '');
}
